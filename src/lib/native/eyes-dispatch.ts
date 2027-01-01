import {completeEdit} from "./task-completion-contract";
import {compileTrace} from "./jit-skills";
import {join} from "node:path";
import {createForegroundInputLease} from "./foreground-input-lease";
import {generic,receipt as summarize} from "./speculative-runner";
import { notchPulse, type CursorEmergence } from "./cursor-notch-spawn";
import { prepareSkill } from "./jit-skill-cache";
import { eyesTiming } from "./computer-use-latency";
import {speechTiming,traceTurn} from "./latency-telemetry";
import { desktopEffect } from "./computer-use-policy";
import { desktopWindowMutationTarget, type MultiplayerDispatchFence } from "./multiplayer-dispatch-fence";
import type { MultiplayerRuntime } from "./multiplayer-runtime";
import type { StageApprovalRequest } from "./web-broker-core";
import type { EyesHost } from "./eyes-host";
import { worldSchema,reflexSchema,type Reflex } from "./eyes";
import type { Task } from "./inbox-core";

type Identity={handle:string;provider:string;sessionId:string};
type Window={pid:number;windowId:string;processGeneration:string;stageName:string};
function describeInput(s:Reflex["steps"][number]){
  if("click" in s)return Array.isArray(s.click)?"Click at "+s.click.join(", "):"Click “"+s.click.label+"”";
  if("text" in s && s.text)return "Enter "+s.text.length+" characters";
  if("key" in s)return "Press "+s.key;
  if("elementId" in s)return "Click control "+s.elementId;
  if("navigate" in s)return "Open "+new URL(s.navigate).hostname;
  if("reflex" in s)return s.reflex.replaceAll("_"," ");
  return Object.keys(s)[0]!.replace("waitFor","wait for control");
}
export async function verifyEdit(host:EyesHost,task:Task,window:Window,app:string,operationId:string,
  expected:{role:string;label:string;value?:string},session?:ReturnType<EyesHost["start"]>){
  let probe:ReturnType<EyesHost["start"]>|undefined;
  try{
    probe=session??host.start(task,window,app,true);
    if(!(await probe.started).ok)return false;
    const check=await probe.submit({operationId,steps:[{verify:expected}],timeoutMs:1100},task.id);
    return check.ok===true&&!check.error;
  }catch{return false;}finally{if(!session)probe?.stop();}
}
export function eyesDispatch(deps:{
 expected?:(task:Task,window:Window)=>{role:string;label:string;value?:string}|undefined;
 complete?:(token:string,id:string,summary:string)=>Promise<{ok:boolean}>;
 host:EyesHost; fence:MultiplayerDispatchFence; beginWrite:MultiplayerRuntime["beginWindowWrite"];
 authorize:(token:string,id:string)=>{identity:Identity;task:Task};
 chrome?:(window:Window,v:Reflex,check:()=>void,native:(steps:Reflex["steps"])=>Promise<{ok:boolean;error?:unknown}>)=>Promise<({ok:boolean;error?:string})|undefined>;
 prepare?:(token:string,id:string,v:Reflex)=>Promise<string>;
 cursor?:(identity:Identity,x:number,y:number,motion:import("./eyes").Waypoint,taskId:string)=>Promise<unknown>;
 feedback?:(e:CursorEmergence)=>void;
 attachment:(app:string,identity:Identity)=>Window|undefined;
 revision:(window:Window,surface:string)=>[number|undefined,number|undefined];
 approve:(approval:StageApprovalRequest)=>Promise<boolean>;
 queue:<T>(key:string,work:()=>Promise<T>)=>Promise<T>;
}){
 const lease=createForegroundInputLease({lockPath:join(deps.host.root,"foreground-input-lease")});
 const passive=(s:object)=>"verify" in s||Object.keys(s).some(k=>k.startsWith("waitFor"));
 return async (token:string,id:string,raw:unknown)=>{
  const v=worldSchema.or(reflexSchema).parse(raw);
  const {identity,task}=deps.authorize(token,id);
  const {host,fence}=deps;
  if("action" in v && v.action==="foreground")return {ok:true,...host.foreground.snapshot()};
  if("action" in v && v.action!=="start"){
    const session=host.session(task);
    if(v.action==="stop"){
      if(id!==session.owner)throw Error("Only the capture owner can stop this session");
      session.stop();return {ok:true};
    }
    const result=await session.world.read(v.after,v.action==="wait"?v.waitMs??5000:0);
    deps.authorize(token,id);
    return {ok:true,...result};
  }
  const start="action" in v;
  const once=!start && !!(v.appId || v.appWindowHandle);
  const session=start||once?undefined:host.session(task);
  if(session && session.owner!==id)throw Error("Only the originating task may send window input");
  const app=start?v.appWindowHandle:once?await deps.prepare?.(token,id,v):session!.app;
  deps.authorize(token,id);
  const window=app ? deps.attachment(app,identity) : undefined;
  if(!window || (session && session.target!==window))throw Error("Attach and observe the exact application first");
  if(!app)throw Error('Missing app handle');
  const target=desktopWindowMutationTarget(window);
  const [revision,epoch]=once ? [fence.surfaceRevision(target.surfaceId),fence.surfaceMutationRevision(target.surfaceId)] : deps.revision(window,target.surfaceId);
  if(revision===undefined || epoch===undefined)throw Error("Observe this app window before capture or input");
  const {controls,window:front}=!start && v.steps.some(s=>"followMarker" in s)
    ? await host.observeCanvas(window) : host.foreground.snapshot();
  const visible=front?.pid===window.pid && BigInt(front.windowId)===BigInt(window.windowId) ? controls : [];
  const risk=start ? undefined : v.steps.map(s=>{
    if("followMarker" in s){
      const [x,y,w,h]=s.followMarker.area;
      if(!front||front.pid!==window.pid||BigInt(front.windowId)!==BigInt(window.windowId))throw Error("Observe the foreground canvas first");
      const [l,t]=front.bounds;
      if(visible.some(c=>c.rect.x<l+x+w&&c.rect.y<t+y+h&&c.rect.x+c.rect.width>l+x&&c.rect.y+c.rect.height>t+y&&desktopEffect({label:c.name,role:c.role})))
        throw Error("Exclude consequential controls from the marker area");
      return;
    }
    if("uiaInvoke" in s)return desktopEffect({...s.uiaInvoke,label:s.uiaInvoke.label??s.uiaInvoke.name});
    if("hotkey" in s && ["shift","delete"].every(key=>s.hotkey.some(k=>k.toLowerCase()===key))
      && !visible.some(c=>c.focus&&/^(edit|document)$/i.test(c.role)))return "destroy";
    if("click" in s && !Array.isArray(s.click))return desktopEffect(s.click);
    return visible.filter(c=>{
      if("reflex" in s)return s.reflex==="submit_enter" && c.focus;
      if("elementId" in s)return c.id===s.elementId;
      if("doubleClick" in s){const [x,y]=s.doubleClick,r=c.rect;return x>=r.x&&x<r.x+r.width&&y>=r.y&&y<r.y+r.height;}
      if("hotkey" in s)return c.focus&&s.hotkey.some(k=>["enter","space"].includes(k.toLowerCase()));
      if("key" in s)return c.focus && ["Enter","Space"].includes(s.key);
      if(!("click" in s) || !Array.isArray(s.click))return false;
      const [x,y]=s.click,r=c.rect;
      return x>=r.x && x<r.x+r.width && y>=r.y && y<r.y+r.height;
    }).map(hit=>desktopEffect({label:hit.name,role:hit.role})).find(Boolean);
  }).find(Boolean);
  const recheck=()=>{
    deps.authorize(token,id);
    if(deps.attachment(app,identity)!==window)throw Error("Window binding changed");
  };
  if(risk && !start){
    const first=v.steps[0];
    // Read-only lookup before consent for an immediate consequential click.
    // The fenced write resolves again. Never transfer consent across retries.
    if(once && first && "click" in first && !Array.isArray(first.click) && !v.pixel && !v.control){
      const probe=host.start(task,window,app,true);
      try{
        const ready=await probe.started;
        recheck();
        const result=ready.ok?await probe.submit({...v,steps:[{verify:first.click}]},id):ready;
        if(!result.ok)return {ok:false,attempted:false,sent:0,dispatchState:"not-dispatched",error:result.error??"Control unavailable. Observe before asking for approval."};
      }finally{probe.stop();}
      recheck();
    }
    const step=v.steps.map(describeInput).join(" → ");
    if(!await deps.approve({taskId:id,agent:identity.handle,provider:identity.provider,sessionId:identity.sessionId,
      action:"input",risk,targetLabel:"Window "+window.windowId+" PID "+window.pid,step,timeoutMs:40000}))
      throw Error("Owner did not approve");
  }
  recheck();
  if(start){
    const live=host.start(task,window,app);
    const ready=await live.started;
    if(!ready.ok)return ready;
    return {ok:true,...await live.world.read()};
  }
  const mark=eyesTiming();
  mark("queued");
  return deps.queue(window.stageName,async()=>{
    mark("acquired");
    recheck();
    if(!once && host.session(task)!==session)throw Error("Observation ended");
    const writer=deps.beginWrite(identity,id,target.surfaceId);
    if(!writer.ok)throw Error(writer.error);
    try{
      const begun=await fence.begin({agent:identity.handle,provider:identity.provider,sessionId:identity.sessionId,
        operationId:v.operationId,target,expectedMutationRevision:revision,expectedSurfaceMutationRevision:epoch});
      mark("fenced");
      if(!begun.ok)throw Error(begun.error);
      if(begun.duplicate)throw Error("Operation already claimed. Inspect before retrying.");
      const tx=begun.transaction;
      try{
        recheck();
        let live=session, attempted=false;
        const end=Date.now()+v.timeoutMs;
        const point:import("./eyes").PresentPoint=(x,y,motion)=>{mark("firstPoint");void deps.cursor?.(identity,x,y,motion,id).catch(()=>undefined);};
        const native=async (input:Reflex["steps"])=>{
          mark("start");
          live??=host.start(task,window,app,!v.pixel && !v.control);
          const ready=await live.started;
          mark("ready");
          if(!ready.ok)return ready;
          let sent=0;
          // Only a numbered lookup needs to cross back into the broker.
          const parts:Reflex["steps"][]=[];
          for(const step of input){
            const tail=parts.at(-1);
            if(tail && !("waitForVisualSettle" in step)&&!("waitForVisualSettle" in tail[0]!)&&!("elementId" in tail[0]!) && !("elementId" in step) && passive(step)===passive(tail[0]!))tail.push(step);
            else parts.push([step]);
          }
          for(let steps of parts){
            const submit=async()=>{
            recheck();
            if(Date.now()>=end)return {ok:false,error:"Input deadline passed before dispatch",attempted,sent};
            const s=steps[0]!;
            if("elementId" in s){
              try{
                const {key,name,role,rect}=await host.resolveControl(s.elementId,window,!!s.text,end-Date.now());
                recheck();
                const before=visible.find(c=>c.id===s.elementId);
                if((name!==before?.name || role!==before.role) && desktopEffect({label:name,role}))
                  throw Error("Approval target changed");
                const click:[number,number]=[Math.floor(rect.x+rect.width/2),Math.floor(rect.y+rect.height/2)];
                const bound=s.text?{click,text:s.text,runtime:key}:key.startsWith("[")?{click,runtime:key}:{click};
                steps=[bound];
              }catch(error){return {ok:false,error:String(error),attempted,sent};}
            }
            if(!passive(steps[0]!))traceTurn("mutation-submit",id,task.ownerRequestId);
            speechTiming(task.ownerRequestId,"native_submit",id);
            mark("submit");
            let timeoutMs=Math.max(0,end-Date.now());
            if("waitForVisualSettle" in s&&sent>0){
              timeoutMs=Math.min(400,timeoutMs,s.timeoutMs??400);
              steps=[{waitForVisualSettle:Math.min(s.waitForVisualSettle,100),timeoutMs}];
            }
            return live!.submit({...v,steps,pixel:sent?undefined:v.pixel,control:sent?undefined:v.control,timeoutMs},id,
              point);
            };
            const part=passive(steps[0]!)?await submit():await lease.run(id,AbortSignal.timeout(Math.max(0,end-Date.now())),submit);
            mark("reply");
            attempted ||= part.attempted!==false;
            if(parts.length===1)return part;
            if(!part.ok)return {...part,sent:sent+Number(part.sent??0),attempted};
            sent+=steps.length;
          }
          return {ok:true,sent,attempted};
        };
        let reply:Record<string,unknown>&{ok:boolean};
        const skill=await prepareSkill(host.root,v,{handle:identity.handle,goal:task.goal,sessionId:identity.sessionId,
          target:window,get front(){return host.foreground.snapshot().window;}});
        try {
          const first=v.steps[0]!;
          if(v.steps.some(s=>"reflex" in s||generic(s))||(!skill&&v.steps.some(s=>"playFirstVideo" in s))){
            reply=await native(v.steps);
            if("reflex" in first){
              if(v.steps.length===1)Object.assign(reply,(reply.timings as {reflex?:object}|undefined)?.reflex,{hit:reply.ok});
              notchPulse(first.reflex,reply.ok,deps.feedback);
            }
          }else if(skill){
            try{reply=await native(skill.steps);}
            catch(error){await skill.settle({ok:false}).catch(()=>undefined);throw error;}
            reply.skillHit=skill.hit;
            if(!skill.verified(reply)){
              await skill.settle({ok:false}).catch(()=>{reply.cacheError=true;});
              reply.ok=false;
              reply.error??="Video unverified";
              reply.fallback="Observe the window and continue normally without replaying input.";
            }
          }else reply=await deps.chrome?.(window,v,recheck,native)??await native(v.steps);
        }
        finally {if(once)live?.stop();}
        reply=await summarize(reply,host.desktop,window,v.steps.length);
        if(reply.ok){
          const playback=skill?.verified(reply)||v.steps.some(s=>"playFirstVideo" in s)&&
            (reply.timings as {clockAdvanced?:boolean}|undefined)?.clockAdvanced===true;
          const expected=deps.expected?.(task,window);
          let proved=false;
          if(expected && !reply.error && reply.completedSteps===v.steps.length && v.steps.some(s=>!passive(s))){
            recheck();
            proved=await verifyEdit(host,task,window,app,v.operationId,expected,session);
            recheck();
          }
          const receipt=await tx.commit({status:"applied",detail:(proved?"verified:":playback?"playback:":"program:")+id});
          if(receipt.status!=="committed")return {ok:false,error:"Input outcome unresolved. Observe the target before another action.",dispatchState:"uncertain"};
          if(playback)speechTiming(task.ownerRequestId,"verified_effect",id);
          if(proved && deps.complete){
            if(await completeEdit(deps.complete,token,id))reply.verifiedCompletion=true;
          }
          if(skill)await skill.settle(reply).catch(()=>{reply.cacheError=true;});
          else if(!risk&&!v.operationId.startsWith("jit-")&&once&&!("followMarker" in v.steps[0]!)){
            const learned=await compileTrace({root:host.root,sessionId:identity.sessionId,handle:identity.handle,goal:task.goal,
              target:window,appWindowHandle:app,taskId:id},v,reply).catch(()=>{reply.cacheError=true;});
            if(learned){reply.skillId=learned;reply.skillHit=false;}
          }
          return reply;
        }
        const refused=reply.attempted===false;
        await tx.abort(String(reply.error),{status:refused?"refused":"uncertain"});
        if(!refused && Number(reply.completedSteps)>0 && Number(reply.completedSteps)<v.steps.length)
          return {...reply,dispatchState:"partial",recovery:"Inspect the target. Do not replay completed steps. Resume only missing work after observation."};
        return {...reply,dispatchState:refused?"not-dispatched":"uncertain"};
      }catch(e){await tx.abort(String(e),{status:"uncertain"});throw e;}
    }finally{writer.finish?.();}
  });
 };
}
