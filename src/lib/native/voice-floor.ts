import { spoken, voiceFor, reviewPlayback, publishPlayback, streamingIndex, takeStreaming, type Turn, type Queued } from "./voice-identity";
import {assignments,address,discussion,floorPrompt,replyTarget,readReply,workLead,type Reply} from "./conversation-reply";
import {localIntent} from "./local-reflexes";
import {logRecognition,speechId} from "./latency-telemetry";
const maxTurns=1+4; // owner reply, then at most four passes
type Pending={agent:string;parent:string;huddle?:string[];ack?:string;stages?:number;taskId?:string;earlyFailure?:string;canceled?:boolean;early?:Map<string,()=>void>;report?:Queued};
type Handoff=(agent:string,text:string,accepted:(id?:string)=>void,route:"owner"|"peer"|"work",current:()=>boolean)=>Promise<void>;
export function createVoiceFloor(changed:()=>void, cancel:(agent:string,id:string)=>void,
  log:(event:string,data:Record<string,unknown>)=>void, activeWindow?:()=>string|undefined, local?:(command:string)=>Promise<boolean>,closeAsides?:()=>void){
  let mode:"off"|"solo"|"huddle"="off";
  let callId:string|undefined;
  let members:string[]=[];
  let user=false, muted=false;
  let vocative:{agent:string;until:number;started?:boolean}|undefined;
  const queue:Queued[]=[];
  let room:(ReturnType<typeof discussion>&{utteranceId?:string})|undefined;
  let party:string[]|undefined, send:Handoff|undefined;
  const jobs=new Map<string,Pending>();
  const first=()=>jobs.values().next().value;
  const workItems=new Set<Pending>();
  const activeWork=(agent=[...workItems].at(-1)?.agent)=>[...workItems].find(j=>j.agent===agent);
  let next:{agent:string;parent:string}|undefined;
  let count=0,limit=0,deadline=Infinity,timer:ReturnType<typeof setTimeout>|undefined;
  function watch(){
    clearTimeout(timer);
    const pending=first(), owner=queue[0]??pending;
    if(!owner||!queue.length&&pending&&workItems.has(pending)&&activeWork(pending.agent)!==pending)return;
    timer=setTimeout(()=>{
      if(owner!==(queue[0]??first()))return;
      log("timeout",{agentId:owner.agent,taskId:owner.taskId,phase:queue.length?"playback":"generation"});
      interrupt("timeout",!queue.length);
      changed();
    // A native stage call has its own bounded broker deadline (up to 70s).
    },Math.min(deadline-Date.now(),!queue.length && pending?.stages ? 75000 : 30000));
    timer.unref?.();
  }
  function release(reason:string){
    const prior=queue.shift()!;
    room?.played(prior.id,members);
    log("floor_release",{id:prior.id,agentId:prior.agent,reason});
    reviewPlayback(queue,0,room);
    prepare();
    watch();
  }
  function cancelJob(job:Pending){
    workItems.delete(job);
    job.canceled=true;
    if(job.taskId)cancel(job.agent,job.taskId);
  }
  function interrupt(reason:string,cancelWork:boolean|string[]=false){
    clearTimeout(timer);
    const pending=first();
    if(queue[0]||pending)log("floor_release",{id:queue[0]?.id,agentId:queue[0]?.agent??pending?.agent,reason});
    queue.length=0;
    endReplies(cancelWork);
    count=0;
  }
  function endReplies(cancelWork:boolean|string[]=false){
    for(const job of jobs.values())if(cancelWork===true||(cancelWork&&cancelWork.includes(job.agent))||!workItems.has(job))cancelJob(job);
    jobs.clear();send=undefined;next=undefined;
  }
  function disconnect(){
    interrupt("disconnected");
    closeAsides?.();
    vocative=party=room=undefined;
    mode="off";callId=undefined;members=[];user=muted=false;
  }
  function prepare(){
    if(queue.length>=2||!next)return;
    const busy=jobs.get(next.agent);
    if(busy&&!workItems.has(busy))return;
    if(busy)jobs.delete(next.agent);
    const {agent,parent}=next;next=undefined;
    if(!room?.roster().includes(agent)||!room.current(parent))return;
    room?.invite(agent);
    wake(agent,"Answer the teammate’s specific question in your own words.",false,parent);
  }
  const publishReport=(report?:Queued)=>{
    if(report&&!user&&members.includes(report.agent))publishPlayback(queue,report,log,watch);
  };
  function reject(agent:string,taskId?:string){
    for(const job of workItems)if(taskId&&job.agent===agent&&job.taskId===taskId)workItems.delete(job);
    const pending=jobs.get(agent);
    if(!taskId||!pending)return;
    if(!pending.taskId){pending.earlyFailure=taskId;return;}
    if(pending.taskId!==taskId)return watch();
    takeStreaming(queue,taskId);
    log("floor_release",{agentId:agent,taskId,reason:"generation_failed"});
    jobs.delete(agent);
    publishReport(pending.report);
    if(!queue.length)watch();
    changed();
  }
  function wake(agent:string,text:string,work=false,parent?:string){
    if(!send||count>=maxTurns||jobs.has(agent)||Date.now()>=deadline)return;
    count++;
    const job:Pending={agent,parent:parent??room!.owner.id};
    if(work){deadline=Infinity;workItems.add(job);if(mode==="huddle")job.huddle=members;}
    jobs.set(agent,job);
    if(!queue.length&&first()===job)watch();
    void send(agent,text,id=>{
      job.taskId=id;
      if(job.canceled&&id)cancel(agent,id);
      else if(id){
        if(jobs.get(agent)===job)job.early?.get(id)?.();
        if(job.earlyFailure===id)reject(agent,id);
      }
      job.early=undefined;
    },work?"work":parent?"peer":"owner",()=>jobs.get(agent)===job&&!!room?.roster().includes(agent)&&room.current(job.parent)&&Date.now()<deadline).catch(()=>{
      workItems.delete(job);
      if(jobs.get(agent)===job){jobs.delete(agent);publishReport(job.report);if(!queue.length)watch();changed();}
    });
  }
 function runLocal(text:string,speechEnd?:unknown,utteranceId?:string){
   const name=localIntent(text);
   if(!local || !name)return false;
   const start=performance.now();
   void local(name).catch(()=>false).then(ok=>log("local_command",{command:name,ok,utteranceId,speechEnd,
     endToEndMs:typeof speechEnd==="number"?Date.now()-speechEnd:null,elapsedMs:Math.round(performance.now()-start),turns:0})).catch(()=>undefined);
   return true;
 }
  function command(body:Record<string,unknown>, roster:string[]){
    if(body.callId!==undefined){
      if(typeof body.callId!=="string"||!body.callId||body.callId.length>64)return false;
      if(body.mode!=="solo"&&body.mode!=="huddle"&&body.callId!==callId)return false;
    }
    if(body.mode==="off"){
      disconnect();
    }else if(body.mode==="solo"||body.mode==="huddle"){
      if(!Array.isArray(body.members)||!body.members.length||body.members.length>16)return false;
      for(const agentId of body.members){
        if(typeof agentId!=="string"||!roster.includes(agentId)){
          log("identity_rejected",{agentId:typeof agentId==="string"?agentId.slice(0,40):null,reason:"not_on_roster"});
          return false;
        }
      }
      const selected=[...new Set<string>(body.members)].filter(agentId=>{
        if(voiceFor(agentId))return true;
        log("identity_rejected",{agentId,reason:"unknown_voice"});
        return false;
      });
      if(body.mode==="solo" ? selected.length!==1 : selected.length<2)return false;
      disconnect();members=selected;mode=body.mode;callId=body.callId;
      log("call_start",{callMode:mode,party:members});
    }else if(mode==="off")return false;
    else if(body.prep===true && Object.keys(body).every(key=>key==="prep"||key==="callId")){
      if(user && !muted)void local?.("prep").catch(()=>{});
      return true;
    }
    else if(typeof body.localFallback==="string" && members.includes(body.localFallback)){
      log("tts_fallback",{agentId:body.localFallback,reason:typeof body.reason==="string"&&/^[a-z0-9-]{1,40}$/.test(body.reason)?body.reason:"unavailable"});
      return true;
    }
    else if(body.feedback==="audio"||body.feedback==="caption"){
      const current=queue[0];
      if(!current||body.id!==current.id||!Number.isSafeInteger(body.at))return false;
      log("utterance_timing",{stage:body.feedback,utteranceId:current.utteranceId,taskId:current.taskId,clientAt:body.at});
      return true;
    }
    else if(body.stt && typeof body.stt==="object"){
      return logRecognition(body.stt as Record<string,unknown>,log);
    }
    else if(typeof body.muted==="boolean"){muted=body.muted;if(muted){user=false;vocative=undefined;}}
    else if(typeof body.user==="boolean"||typeof body.heardId==="string"){
      if(body.user && muted)return false;
      const turn=queue[0];
      if(turn&&body.heardId===turn.id&&typeof body.heardChars==="number"&&Number.isSafeInteger(body.heardChars)
        &&body.heardChars>0&&body.heardChars<=turn.text.length)room?.played(turn.id,members,body.heardChars);
      if(typeof body.user!=="boolean"){
        if(!turn||body.heardId!==turn.id)return false;
        room?.interrupted();interrupt("typed");changed();return true;
      }
      // The hold bounds the gap to speech onset. The pill can record 900 frames before commit.
      if(body.user && !user && vocative) {
        if(Date.now()>=vocative.until || vocative.started)vocative=undefined;
        else vocative={...vocative,started:true,until:Date.now()+32000};
      }
      if(!body.user && !body.transcript && vocative?.started)vocative=undefined;
      if(user && !body.user && !muted && !vocative && typeof body.transcript==="string" && runLocal(body.transcript,body.speechEnd,speechId(body.utteranceId))){
        user=false;changed();return "handled" as const;
      }
      user=body.user;
      const pending=first();
      if(user && (queue.length||pending)){
        log("barge_in",{agentId:queue[0]?.agent??pending?.agent});
        if(!pending||!workItems.has(pending)){room?.interrupted();interrupt("barge_in");}
        else if(queue.length){queue.length=0;next=undefined;watch();}
      }
    }else if(typeof body.release==="string" && queue[0]?.id===body.release){
      if(body.rejected===true)log("identity_rejected",{id:queue[0].id,agentId:queue[0].agent,reason:"playback_mismatch"});
      if(body.failed===true||body.rejected===true)interrupt(body.failed?"synthesis_failed":"identity_rejected");
      else release("played");
    }else return false;
    changed();return true;
  }
  return {
    command,runLocal,
    ignored(requestId?:string){log("speech_ignored",{utteranceId:speechId(requestId),reason:"unaddressed"});},
    active(agent?:string){const job=activeWork(agent);return job&&{agent:job.agent,taskId:job.taskId};},
    redirected(agent:string,previous:string,next:string){
      const ownerWork=activeWork(agent);if(ownerWork?.taskId!==previous)return;
      ownerWork.taskId=next;ownerWork.ack=ownerWork.stages=undefined;
      if(jobs.get(agent)===ownerWork){watch();changed();}
    },
    stopWork(agent?:string){const ownerWork=activeWork(agent);
      if(!ownerWork)return;
      if(jobs.get(ownerWork.agent)===ownerWork)interrupt("explicit_stop",[ownerWork.agent]);
      else cancelJob(ownerWork);
      changed();
    },
    acknowledge(agent:string,taskId:string,line:string){
      const pending=jobs.get(agent),voiceId=voiceFor(agent);
      if(!voiceId||user||queue.length||!pending||!workItems.has(pending)||pending.taskId!==taskId||pending.ack)return;
      const text=spoken(line).split(/(?<=[.!?])\s/)[0];
      if(!text || text.length>160 || !/[.!?]$/.test(text))return;
      pending.ack=text;
      const id=taskId+"-ack";
      queue.push({agent,id,text,voiceId,taskId,utteranceId:room?.utteranceId});
      log("turn_queued",{id,agentId:agent,voiceId,text,taskId});
      watch();changed();
    },
    streaming:(id:string)=>streamingIndex(queue,id)>=0,
    clause(agent:string,id:string,text:string){
      const job=jobs.get(agent),voiceId=voiceFor(agent),head=queue[0];
      if(mode==="off"||user||!members.includes(agent)||!voiceId||!room||!job||workItems.has(job)||(!head&&first()!==job)||
        job.taskId!==id||!id.startsWith("conversation-")||!room.allow({text},job.parent))return;
      const current=queue[streamingIndex(queue,id)];
      if(current){
        if(text.startsWith(current.text))current.text=text;
      }else{
        if(head && (queue.length>1||head.id!==job.parent||head.agent===agent))return;
        queue.push({agent,id,taskId:id,voiceId,text,streaming:true,utteranceId:room.utteranceId});
        log("turn_queued",{id,agentId:agent,voiceId,text,taskId:id,streaming:true});
      }
      watch();changed();
    },
    defer(agent:string,id:string|undefined,resume:()=>void){
      const job=jobs.get(agent);
      if(!id?.startsWith("conversation-"))return false;
      if(!job||workItems.has(job)||job.taskId)return !job||job.taskId!==id;
      (job.early??=new Map()).set(id,resume);
      return true;
    },
    reply(agent:string,id:string|undefined,raw:string){
      const job=jobs.get(agent);
      if(!job||!room||id&&job.taskId&&id!==job.taskId)return id?.startsWith("conversation-")?undefined:{text:raw};
      const reply=readReply(raw);
      if(workItems.has(job))return reply.kind==="act"?{text:""}:reply;
      if(reply.kind!=="act"&&room.roster().includes(agent)&&room.allow(reply,job.parent))return reply;
      if(reply.kind!=="act")log("floor_release",{agentId:agent,taskId:id,utteranceId:room.utteranceId,
        reason:reply.kind==="pass"?"provider_pass":!reply.text?"empty_reply":"reply_filtered"});
      takeStreaming(queue,id);
      jobs.delete(agent);
      publishReport(job.report);
      if(reply.kind==="act"&&id===job.taskId&&id?.startsWith("conversation-")&&job.parent===room.owner.id&&party?.includes(agent)&&room.roster().includes(agent))
        {party=[agent];wake(agent,room.owner.text,true);} // One responder claims the owner request, even in a shared question.
      prepare();if(!queue.length)watch();changed();
    },
    progress(taskId:string,running?:boolean){
      const pending=[...workItems].find(j=>j.taskId===taskId);if(!pending)return;
      if(running!==undefined)pending.stages=Math.max(0,(pending.stages??0)+(running?1:-1));
      if(!queue.length)watch();
    },
    close:disconnect,
    instruction:(text:string)=>mode!=="off"?address(text,members).instruction:undefined,
    duringWork(text:string,busy?:string){
      const {names,groupQuestion}=address(text,members);
      if(names.length)return names;
      if(busy&&mode==="huddle"&&groupQuestion)return members.filter(h=>h!==busy);
      if(vocative && Date.now()<vocative.until)return [vocative.agent];
    },
    participants(text:string,selected:string[],known:string[],work=false){
      if(mode==="off")return;
      log("user_utterance",{text:text.slice(0,1200)});
      const {names:named,rest,groupQuestion}=address(text,known);
      const held=vocative;
      vocative=undefined;
      const split=mode==="huddle"?assignments(text,members):undefined;
      if(split)return {active:[...split.keys()],addressed:true,discussion:false,split};
      if(!named.length && held && Date.now()<held.until && known.includes(held.agent)
        && (!selected.length||selected.includes(held.agent)))named.push(held.agent);
      const prior=work && members.length>1 && !groupQuestion?workLead(text,members,party):members;
      const active=(named.length?named:(selected.length===1||(!work&&selected.length))?selected:prior).filter(h=>members.includes(h));
      if(!rest && active.length===1 && named.length===1 && mode==="huddle"){
        vocative={agent:active[0]!,until:Date.now()+3500};
        user=false;changed();
        return {active,addressed:true,discussion:false,held:true};
      }
      if(mode==="solo"&&!active.length)return;
      const discussion=["talk","discuss","debate","play"].includes(rest.split(" ")[0]!)||rest==="let's play";
      return {active, addressed:named.length>0||groupQuestion,discussion};
    },
    start({active,addressed,discussion:debate,held,split}:{active:string[];addressed:boolean;discussion:boolean;held?:boolean;split?:Map<string,string>},text:string,deliver:Handoff,work:boolean,source:{thread:Turn[];owner:Turn;roster:()=>string[];board:(id:string,party:string[])=>unknown},requestId?:string){
      if(held)return;
      room=discussion(source.thread,source.owner,active,source.roster,jobs.size>0||queue.length>0,work?undefined:source.board,
        !work&&mode==="huddle"&&speechId(requestId)?members:undefined);
      room.utteranceId=speechId(requestId);
      if(work)for(const prior of workItems)if(active.includes(prior.agent)&&prior!==jobs.get(prior.agent))cancelJob(prior);
      interrupt("floor.preempt",work && active);
      user=false;party=active;send=deliver;
      deadline=Date.now()+75000;
      limit=debate?maxTurns:addressed?active.length:2;
      const invited=split||addressed&&!work?active:active.slice(0,1);
      log("director_route",{nextSpeaker:active[0],party,reason:"user_selection",utteranceId:speechId(requestId),intent:work?"work":"conversation"});
      for(const agent of invited)wake(agent,split?.get(agent)??text,work);
      changed();
    },
    reject,
    withdraw(agent?:string,taskId?:string){
      vocative=undefined;
      const matches=(turn:Pending|Queued)=>turn.agent===agent&&(!taskId||turn.taskId===taskId);
      for(const job of workItems)if(!agent||matches(job))workItems.delete(job);
      if(agent&&!queue.some(matches)&&![...jobs.values()].some(matches))return;
      for(const job of jobs.values())if(!agent||matches(job))jobs.delete(job.agent);
      interrupt("withdrawn");changed();
    },
    finish(turn:Turn,taskId:string|undefined,reply:Reply){
      const work=taskId&&[...workItems].find(j=>j.agent===turn.agent&&j.taskId===taskId);
      if(work && work!==jobs.get(turn.agent)){
        workItems.delete(work);
        const voiceId=voiceFor(turn.agent),text=spoken(reply.text,2);
        if(work.huddle===members && voiceId && text && !user && room?.roster().includes(turn.agent)){
          const question=jobs.get(turn.agent),report:Queued={...turn,text,voiceId,taskId};
          if(question && !workItems.has(question) && !question.report)question.report=report;
          else publishReport(report);
          changed();
        }
        return watch();
      }
      const voiceId=voiceFor(turn.agent),audio=mode!=="off";
      if(audio&&!voiceId){log("identity_rejected",{id:turn.id,agentId:turn.agent,reason:"unknown_voice"});return;}
      const pending=jobs.get(turn.agent);
      if(!room||!party||!pending||audio&&!members.includes(turn.agent))return;
      if(taskId && !pending.taskId){
        // A previous call and a new request can finish before the new receipt.
        (pending.early??=new Map()).set(taskId,()=>this.finish(turn,taskId,reply));
        return;
      }
      if(taskId && taskId!==pending.taskId)return;
      taskId??=pending.taskId;
      const wasWork=workItems.delete(pending);
      if(pending.ack && turn.text.startsWith(pending.ack))turn={...turn,text:turn.text.slice(pending.ack.length).trim()};
      jobs.delete(turn.agent);
      const prefix=takeStreaming(queue,taskId);
      const item={id:turn.id,agent:turn.agent,text:spoken(turn.text,prefix>=0?Infinity:2)};
      if(audio&&!item.text){publishReport(pending.report);watch();changed();return;}
      const roster=party.length===1?(audio?members:room.roster()):party;
      const peers=roster.filter(h=>h!==item.agent&&room!.roster().includes(h));
      // A question in metadata alone leaves the peer with nothing to answer.
      if(reply.kind==="question"&&reply.nextSpeaker!=="user"&&!/[?？؟]/.test(audio?item.text:turn.text)){
        const {names,rest}=address(audio?item.text:turn.text,peers);
        if(!rest||names.length!==1||names[0]!==reply.nextSpeaker)reply={...reply,kind:"answer",nextSpeaker:undefined};
      }
      const direct=mode==="huddle" && party.length===1 && count===(wasWork?2:1) && pending.parent===room.owner.id;
      const {target,nextSpeaker}=replyTarget(reply,item.text,peers,direct?room.owner.text:undefined);
      if(nextSpeaker && target!=="user")limit=maxTurns;
      // A natural question on an independent review earns one answer. Its answer cannot extend the chain.
      else if(target&&pending.parent===room.owner.id&&(direct||count===1||reply.kind==="question"))limit=Math.max(limit,count+1);
      if(next?.agent===turn.agent&&target)next=undefined;
      room.commit(turn,pending.parent,reply,!audio);
      if(voiceId&&audio){
        reviewPlayback(queue,1,room);
        if(reply.kind==="resolved")queue.splice(1);
        const priority=room.priority(item.id);
        const index=queue.findIndex((q,i)=>i>0&&room!.priority(q.id)>priority);
        queue.splice(prefix>=0?prefix:index<0?queue.length:index,0,{...item,voiceId,taskId,utteranceId:room.utteranceId});
        if(prefix<0)log("turn_queued",{id:item.id,agentId:item.agent,voiceId,text:item.text,taskId:taskId??null});
      }
      publishReport(pending.report);
      const stop=target==="user"?"user_handoff":count>=limit?"turn_limit":undefined;
      if(target==="user")endReplies();
      else if(stop)next=undefined;
      else if(target&&(!jobs.has(target)||reply.kind==="question")){
        log("floor.pass",{agentId:item.agent,nextSpeaker:target,taskId});
        next={agent:target,parent:item.id};
      }
      log("director_route",{nextSpeaker:next?.agent??first()?.agent??null,party,reason:stop??(target?"ask_peer":jobs.size?"user_addressed":"complete")});
      prepare();if(queue.length<2)watch();changed();
    },
    snapshot(){
      if(mode==="off")return;
      return {callId,callMode:mode,pendingIds:queue.map(t=>t.id),activeSpeaker:user?"you":queue[0]?.agent??null,thinking:first()?.agent,handoff:queue[0]&&first()?.parent===queue[0].id?first()?.agent:undefined,
        upcoming:!user&&queue[1]?{...queue[1]}:undefined,floorQueue:queue.slice(1,2).map(t=>t.agent),turn:!user&&queue[0]?{...queue[0]}:undefined,muted,members:[...members]};
    },
    prompt(text:string,agent:string|string[],conversation=false){
      const shared=Array.isArray(agent);
      if(mode==="off"&&!conversation)return text;
      const job=!shared?jobs.get(agent):undefined;
      const context=room?.context(job?.parent??room.owner.id,queue[0]?.id);
      const live=mode!=="off";
      const ownerWork=[...workItems].find(j=>j.agent!==agent);
      const workingPeer=conversation&&ownerWork?.huddle===members&&ownerWork.taskId&&ownerWork.agent!==agent&&
        members.includes(ownerWork.agent)&&!context?.workspace?ownerWork.agent:undefined;
      const info={floorHolder:agent,...context,workingPeer,activeWindow:live?activeWindow?.()?.slice(0,96)??null:undefined};
      const peers=(party && party.length>1?party:live?members:room?.roster()??[]).filter(h=>h!==agent);
      return floorPrompt(text,agent,live,mode,conversation,peers,info,party?.length===1&&job?.parent===room?.owner.id);
    }
  };
}
export type VoiceSnapshot=ReturnType<ReturnType<typeof createVoiceFloor>["snapshot"]>;
