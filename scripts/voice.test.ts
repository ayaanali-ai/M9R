import test from "node:test";
import { huddleTrials } from "./bench/huddle.ts";
import assert from "node:assert/strict";
import { calling, disconnectVoice, startCall, syncVoice, voiceTelemetry } from "../pill/src/core/live-call.ts";
import { interruptAudio, clauseStream, endDelay, vadFrame } from "../pill/src/core/call-audio.ts";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as call from "../pill/src/core/live-call.ts";
import { createDesktopTransport } from "../pill/src/shells/desktop.ts";

test("playback worklet emits 60 speaker-tagged RMS and band frames per second without forwarding PCM",()=>{
  type Level={id:string;agent:string;rms:number;low:number;mid:number;high:number};
  type Meter=new(options:unknown)=>{process(inputs:Float32Array[][]):boolean};
  const frames:Level[]=[], processors=new Map<string,Meter>();
  runInNewContext(readFileSync(new URL("../pill/src/core/mic-worklet.js",import.meta.url),"utf8"),{
    sampleRate:16000, AudioWorkletProcessor:class{port={postMessage:(v:Level)=>frames.push(v)};},
    registerProcessor:(name:string,processor:Meter)=>processors.set(name,processor),
  });
  const Meter=processors.get("m9r-level");
  assert.ok(Meter,"missing playback meter");
  for(const [hz,band] of [[100,"low"],[1000,"mid"],[5500,"high"],[0,"low"]] as const){
    const meter=new Meter({processorOptions:{agent:"codex",id:"b"}});
    frames.length=0;
    for(let n=0;n<125;n++)meter.process([[Float32Array.from({length:128},(_,i)=>.5*Math.sin((128*n+i)*hz*Math.PI/8000))]]);
    assert.equal(frames.length,60);
    for(const f of frames){
      assert.equal(f.agent,"codex");assert.equal(f.id,"b");
      assert.deepEqual(Object.keys(f).sort(),["agent","high","id","low","mid","rms"]);
      assert.ok(hz?Math.abs(f.rms-.354)<.03:f.rms===0);
      assert.equal(f[band],Math.max(f.low,f.mid,f.high));
    }
  }
});

test("Notch expressions follow playback, silence, barge-in and the pending speaker independently",async()=>{
  const {expression}=await import("../pill/src/views/call-characters.ts");
  const level={agent:"codex",id:"b",at:10,rms:.06,low:.08,mid:.04,high:.01};
  const motion={level,thinking:"claude",interrupted:"codex",until:0};
  assert.equal(expression("claude",motion,20),"thinking");
  assert.equal(expression("opencode",motion,20),"idle");
  assert.equal(expression("codex",motion,20),"speaking");
  assert.equal(expression("codex",motion,150),"idle");
  motion.until=90;
  assert.equal(expression("codex",motion,30),"interrupted");
  level.rms=.001;
  assert.equal(expression("codex",motion,100),"idle");
});

test("Silero frame and barge-in cancel before bounded fade",async()=>{
 const events:string[]=[];
 const score=await vadFrame(new Float32Array(512),async input=>{assert.equal(input.length,576);return .94;},new Float32Array(64));
 if(score>.6)interruptAudio(()=>events.push("cancel"),ms=>{assert.equal(ms,25);events.push("flush");});
 assert.deepEqual(events,["cancel","flush"]);
});
test("semantic endpoint holds incomplete speech",()=>{
 for(const word of ["and","uh","wait..."]) assert.equal(endDelay("Try "+word,400),800);
 assert.equal(endDelay("Show me.",500),400);
 assert.equal(endDelay("Show me.",900),0);
 assert.equal(endDelay("Show me",1958),0);
});
test("Kokoro yields first clause before later audio and honors cancellation",async()=>{
 const controller=new AbortController();
 const played:number[]=[];
 const tts={async *stream(){yield {audio:{audio:new Float32Array([1])}};yield {audio:{audio:new Float32Array([2])}};}};
 await clauseStream(tts,"One. Two.","af_heart",controller.signal,pcm=>{played.push(pcm[0]!);controller.abort();});
 assert.deepEqual(played,[1]);
});

test("Kokoro 1.2 finalized strings flush the last clause and complete",async()=>{
  const {KokoroTTS}=await import(new URL("../pill/node_modules/kokoro-js/dist/kokoro.js",import.meta.url).href);
  const tts=new KokoroTTS(null,()=>({input_ids:null}));
  tts.generate_from_ids=async()=>({audio:new Float32Array([1])});
  for(const [line,count] of [["Hello.",1],["One. Two.",2],["No punctuation",1]] as const){
    let chunks=0;
    const deadline=AbortSignal.timeout(3000);
    await Promise.race([clauseStream(tts,line,"af_heart",new AbortController().signal,()=>chunks++),
      new Promise((_,reject)=>deadline.addEventListener("abort",()=>reject(Error("stuck stream"))))]);
    assert.equal(chunks,count);
  }
});

  const sockets:Socket[]=[];
  class Socket{
    sent:Record<string,unknown>[]=[];closed=false;readyState=1;
    onopen?:()=>void;onmessage?:(event:{data:string})=>void;onclose?:()=>void;
    readonly url:string; constructor(url:string){this.url=url;sockets.push(this);queueMicrotask(()=>this.onopen?.());}
    send(body:string){this.sent.push(JSON.parse(body));}
    emit(data:unknown){this.onmessage?.({data:JSON.stringify(data)});}
    close(){if(this.closed)return;this.closed=true;this.readyState=3;this.onclose?.();}
  }

test("resumed speech maintains Scribe continuity, live huddle survives STT timeout, serializes retries and recovers native speech and releases only after actual playback",async t=>{
  t.mock.timers.enable({apis:["setTimeout","setInterval"]});
  const saved=new Map<string,PropertyDescriptor|undefined>(), commands:unknown[]=[], states:string[]=[];
  const node={connect:()=>node,start(){},stop(){},disconnect(){},frequency:{},
    gain:{cancelScheduledValues(){},setValueAtTime:()=>node.gain,linearRampToValueAtTime:()=>node.gain}};
  const workers:FakeWorker[]=[], sources:{onended?:()=>void}[]=[], clauses:string[]=[];
  const meters:Worklet[]=[];
  class Worklet {
    port={onmessage:null as null|((e:{data:unknown})=>void),postMessage(){}};
    constructor(_audio:unknown,name:string){if(name==="m9r-level")meters.push(this);}
    connect(){} disconnect(){}
  }
  const level=(meter:Worklet,id:string)=>meter.port.onmessage?.({data:{agent:"codex",id,rms:.5,low:.2,mid:.3,high:.1}});
  let fail=true;
  const warmed:string[]=[];
  class FakeWorker {
    onmessage!:(e:{data:unknown})=>void;
    postMessage(m:{init:string;id?:string}){if(m.init){workers.push(this);this.onmessage({data:{ready:true}});}
      else if(m.id)this.onmessage({data:{started:true,id:m.id}});}
    terminate(){}
  }
  const tick=async(ms=0)=>{t.mock.timers.tick(ms);await new Promise(resolve=>setImmediate(resolve));};
  const sample=(score:number)=>workers[0]!.onmessage({data:{score,audio:new Float32Array(512)}});
  const observe=(e:Event)=>states.push((e as CustomEvent).detail.speakingState);
  let decodes=0;
  try{
    for(const [key,value] of Object.entries({window:globalThis,Worker:FakeWorker,AudioWorkletNode:Worklet,
      navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[]})}},
      AudioContext:class{currentTime=0;audioWorklet={addModule:async()=>{}};async resume(){}async close(){}
        createBufferSource=()=>{const source={...node,onended:undefined};sources.push(source);return source;};createBuffer=()=>({duration:1,getChannelData:()=>new Float32Array(1)});
        createGain=()=>node;createMediaStreamSource=()=>node;createOscillator=()=>node;}})){
      saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
      Object.defineProperty(globalThis,key,{value,configurable:true});
    }
    voiceTelemetry.addEventListener("frame",observe);
    startCall("huddle",["claude","codex"],async(name,args)=>{
      if(name==="voice_transcribe"){if(++decodes===1)throw Error("Local recognition timeout");return "Hello.";}
      if(name==="voice_synthesize"){
        if(args?.text==="Ready.")warmed.push(String(args.voice));
        if(args?.text==="Hi."&&fail){fail=false;throw Error("engine failed");}
        clauses.push(String(args?.text));
        return new Int16Array([1200]).buffer;
      }
      commands.push(args?.body);
    },async text=>{commands.push(text);},()=>{});
    await tick();
    sample(1);for(let i=0;i<13;i++)sample(0);
    await tick();
    assert.ok(calling(),"STT rejection disconnected the huddle");
    assert.match(JSON.stringify(commands),/Local recognition timeout/);
    sample(1);for(let i=0;i<12;i++)sample(0);
    assert.equal(decodes,1);
    for(let i=0;i<8;i++)sample(0);
    assert.equal(decodes,2);
    await tick(50);await tick(900);
    assert.ok(commands.includes("Hello."));
    syncVoice({callMode:"huddle",activeSpeaker:"claude",floorQueue:[],turn:{id:"a",agent:"claude",voiceId:"zira",text:"Hi."}});
    await tick();await tick(50);
    assert.ok(commands.some(c=>(c as {failed?:boolean})?.failed));
    assert.equal(workers.length,1);
    assert.deepEqual(warmed,["zira","david"]);

    assert.ok(states.includes("transcribing"));
    assert.ok(states.includes("listening"));
    syncVoice({callMode:"huddle",activeSpeaker:null,thinking:"codex",floorQueue:[]});
    assert.equal(call.voiceMotion.thinking,"codex");
    syncVoice({callMode:"huddle",activeSpeaker:"codex",floorQueue:[],turn:{id:"b",agent:"codex",voiceId:"david",text:"Hello, how are you?"}});
    await tick();
    await tick(50);
    assert.equal(states.at(-1),"speaking");
    assert.deepEqual(clauses.slice(-2),["Hello,","how are you?"]);
    assert.equal(meters.length,1,"both clauses must share one playback meter");
    level(meters[0]!,"other");
    assert.equal(call.voiceMotion.level?.rms,undefined);
    level(meters[0]!,"b");
    assert.equal(call.voiceMotion.level?.rms,.5);
    await tick(3000);
    const played=()=>commands.filter(c=>(c as {release?:string})?.release==="b").length;
    assert.equal(played(),0);
    sources[0]!.onended!();assert.equal(played(),0);
    sources[1]!.onended!();assert.equal(played(),1);
    syncVoice({callMode:"huddle",activeSpeaker:"claude",floorQueue:[],turn:{id:"stall",agent:"claude",voiceId:"zira",text:"Hello."}});
    await tick();await tick(7000);
    assert.ok(commands.some(c=>(c as {release?:string})?.release==="stall"&&(c as {failed?:boolean}).failed));
    syncVoice({callMode:"huddle",activeSpeaker:"codex",floorQueue:[],turn:{id:"c",agent:"codex",voiceId:"david",text:"Stop."}});
    await tick();
    level(meters[0]!,"b");
    assert.equal(call.voiceMotion.level,undefined);
    level(meters[2]!,"c");
    sample(1);sources[3]!.onended!();
    level(meters[2]!,"c");
    assert.equal(call.voiceMotion.interrupted,"codex");
    assert.equal(call.voiceMotion.level,undefined);
    assert.ok(!commands.some(c=>(c as {release?:string})?.release==="c"));
    assert.ok(calling());
    disconnectVoice();await tick(200);
    startCall("solo",["opencode"],async(_name,args)=>{commands.push(args?.body);},async()=>{},()=>{});
    await tick();
    syncVoice({callMode:"solo",activeSpeaker:"opencode",floorQueue:[],turn:{id:"stuck",agent:"opencode",voiceId:"bm_george",text:"Hi."}});
    await tick(26000);
    assert.equal(workers.length,4,"stalled Kokoro worker must be replaced");
    assert.ok(commands.some(c=>(c as {release?:string})?.release==="stuck"));
    assert.ok(calling());
    disconnectVoice();await tick(200);
    workers.length=0;const sent:string[]=[], local:string[]=[],utterances:unknown[]=[];
    saved.set("WebSocket",Object.getOwnPropertyDescriptor(globalThis,"WebSocket"));
    Object.defineProperty(globalThis,"WebSocket",{configurable:true,value:Socket});
    startCall("solo",["claude"],async(name,args)=>{
      const body=args?.body as Record<string,unknown>;
      if(body?.mode==="solo")return JSON.stringify({voices:{claude:"testVoice"}});
      if(body?.voiceToken)return "fake";
      if(body?.stt)commands.push(body.stt);
      if(name==="voice_transcribe")return "Local.";
      if(name==="voice_synthesize"){local.push(String(args?.text));return new Int16Array([999]).buffer;}
    },async (text,_members,id)=>{sent.push(text);utterances.push(id);},()=>{});
    const turn=(id:string)=>syncVoice({callMode:"solo",activeSpeaker:"claude",floorQueue:[],turn:{id,agent:"claude",voiceId:"zira",text:"Fallback."}});
    await tick();turn("paid");await tick();
    const ws=sockets.at(-1)!;
    ws.emit({audio:"AEA="});assert.equal(meters.length,4);
    sample(1);assert.ok(ws.closed);await tick();
    const mic=sockets.at(-1)!;
    assert.equal(mic.sent[0]?.message_type,"input_audio_chunk");
    assert.equal(mic.sent[0]?.previous_text,"Participants: Claude.");
    for(let i=0;i<13;i++)sample(0);
    sample(1);
    assert.equal(mic.sent.at(-1)?.commit,false,"resumed audio was sent before the first commit returned");
    assert.equal(mic.sent.filter(chunk=>"previous_text" in chunk).length,1);
    mic.emit({message_type:"committed_transcript",text:"Hello"});
    await tick();
    for(let i=0;i<13;i++)sample(0);
    mic.emit({message_type:"committed_transcript",text:"again."});
    await tick();await tick(900);assert.deepEqual(sent,["Hello again."]);
    assert.match(String(utterances[0]),/^voice-[0-9a-f-]{36}$/);
    assert.equal((commands.at(-1) as {utteranceId:string}).utteranceId,utterances[0]);
    assert.equal((commands.at(-1) as {backend:string}).backend,"scribe");
    turn("typed");await tick();
    const typed=sockets.at(-1)!;typed.emit({audio:"AEA="});
    call.preemptTyped();assert.ok(typed.closed);assert.equal(call.voiceMotion.level,undefined);
    let warned="";
    voiceTelemetry.addEventListener("fallback",event=>{warned=(event as CustomEvent).detail;},{once:true});
    turn("fallback");await tick();sockets.at(-1)!.close();await tick();
    assert.equal(warned,"claude");
    assert.ok(local.includes("Fallback."));
    sample(1);await tick();sockets.at(-1)!.emit({message_type:"quota_exceeded"});
    for(let i=0;i<13;i++)sample(0);
    await tick();await tick(900);assert.deepEqual(sent,["Hello again.","Local."]);
    assert.notEqual(utterances[1],utterances[0]);
    assert.equal((commands.at(-1) as {utteranceId:string}).utteranceId,utterances[1]);
    assert.equal((commands.at(-1) as {fallbackReason:string}).fallbackReason,"remote-error");
  }finally{
    disconnectVoice();await tick(200);
    voiceTelemetry.removeEventListener("frame",observe);
    for(const [key,d] of saved)if(d)Object.defineProperty(globalThis,key,d);else Reflect.deleteProperty(globalThis,key);
  }
});

test("STT timings reach the director without leaking secrets or changing the pending speaker",()=>{
  const d=director("Claude and Codex");
  try{
    assert.equal(d.ui.snapshot().voice?.thinking,"claude");
    assert.ok(d.ui.voice({stt:{audioMs:640,elapsedMs:25000,error:"timeout secret-value"}}));
    assert.ok(d.ui.voice({stt:{audioMs:960,elapsedMs:1000}}));
    assert.deepEqual(d.logs.slice(-2).map(e=>e.event),["stt_failed","stt_completed"]);
    assert.doesNotMatch(JSON.stringify(d.logs),/secret-value/);
    assert.equal(d.ui.snapshot().voice?.thinking,"claude");
  }finally{d.ui.close();}
});

test("voice worker enables only installed models from the pill origin",async()=>{
  const audio=await import("../pill/src/core/call-audio.ts");
  const env={allowLocalModels:false,allowRemoteModels:true,localModelPath:"/models/"};
  audio.configureLocalVoice(env,"http://tauri.localhost");
  assert.deepEqual(env,{allowLocalModels:true,allowRemoteModels:false,localModelPath:"http://tauri.localhost/voice/"});
});

import {createWebUiBridge, type OwnerTurnDelivery, type SessionsPort} from "../src/lib/native/web-ui-bridge.ts";

function director(text:string, roster=["claude","codex","opencode"],activeWindow:()=>string|undefined=()=>"Chrome",late=false){
  const prompts:string[]=[],calls:string[]=[],logs:Record<string,unknown>[]=[],canceled:string[]=[],stops:string[]=[],local:string[]=[];
  const deliveries:Parameters<NonNullable<SessionsPort["deliverOwnerTurn"]>>[0][]=[];
  const receipts:((value:OwnerTurnDelivery)=>void)[]=[];
  const ui=createWebUiBridge({activeWindow,localCommand:async name=>{local.push(name);return true;},voiceLog:line=>{
    assert.ok(line.startsWith("[voice-director] "));
    logs.push(JSON.parse(line.slice(17)));
  }});
  ui.attachSessions({
    handles:()=>roster,snapshot:()=>[],secrets:()=>["secret-value"],
    deliver:()=>assert.fail("Unexpected session send"),stop:agent=>{stops.push(agent);return true;},stopAll:()=>assert.fail("Unexpected global stop"),
    cancelOwnerTurn:(agent,id)=>{assert.equal(agent,calls[Number(id?.slice(1))-1]);canceled.push(id!);return true;},
    deliverOwnerTurn:input=>{
      deliveries.push(input);calls.push(input.handle);prompts.push(input.text);
      return late?new Promise<OwnerTurnDelivery>(resolve=>receipts.push(resolve)):{ok:true,mode:"started",taskId:"T"+calls.length};
    },
  });
  const connect=()=>ui.voice({mode:roster.length===1?"solo":"huddle",members:roster});
  const type=(text:string)=>ui.handleExtensionMessage({type:"ui-command",text,context:{},recipients:roster});
  const say=(transcript:string)=>{ui.voice({user:true});return ui.voice({user:false,transcript});};
  const accept=(n=1)=>new Promise<void>(resolve=>{
    receipts[n-1]?.({ok:true,mode:"started",taskId:"T"+n});setImmediate(resolve);
  });
  function finish(line:string,agent=ui.snapshot().voice?.thinking??calls.at(-1)!,n=calls.lastIndexOf(agent)+1||calls.length){
    ui.onSessionEvent({kind:"result",handle:agent,provider:agent,text:line,isError:false,runId:String(n),sourceTaskId:"T"+n});
    return ui.snapshot().voice?.turn;
  }
  connect();type(text);
  return {ui,calls,logs,canceled,stops,finish,prompts,connect,type,say,accept,deliveries,local};
}

function workingCall(mode:"solo"|"huddle",late=false){
  const d=director("Claude, open YouTube",mode==="solo"?["claude"]:["claude","codex"],undefined,late);
  return {...d,calls:d.deliveries,result:(n:number,text:string)=>d.finish(text,d.calls[n-1],n)};
}

for(const voice of [true,false])for(const text of ["Hello","Open Chrome"]){
  test("local owner routing "+(voice?"voice ":"Notch ")+text,t=>{
    const d=discussion(voice);t.after(()=>d.ui.close());
    d.ui.handleExtensionMessage({type:"ui-command",text,context:{},...(voice?{requestId:"voice-"+crypto.randomUUID()}:{} )});
    assert.deepEqual(d.calls.map(c=>[c.handle,c.intent]),[["claude",text==="Hello"?"conversation":"work"]]);
    assert.ok(d.calls[0]!.text.includes(text));
    if(voice&&text==="Open Chrome")assert.match(d.calls[0]!.text,/direct owner instruction/i);
  });
}
function discussion(voice:boolean){
  const members=["claude","codex","opencode"],calls:Parameters<NonNullable<SessionsPort["deliverOwnerTurn"]>>[0][]=[],stops:string[]=[];
  const logs:Record<string,unknown>[]=[];
  const ui=createWebUiBridge({voiceLog:line=>logs.push(JSON.parse(line.slice(17)))});
  ui.attachSessions({handles:()=>members,snapshot:()=>[],secrets:()=>["private-value"],stop:()=>true,stopAll(){},
    deliver:()=>assert.fail("No work delivery"),cancelOwnerTurn:(_,id)=>{stops.push(id!);return true;},
    deliverOwnerTurn(input){calls.push(input);return {ok:true,mode:"started",taskId:(input.intent==="conversation"?"conversation-":"T")+calls.length};}});
  const connect=()=>ui.voice({mode:"huddle",members});
  if(voice)connect();
  const ask=(text:string)=>ui.handleExtensionMessage({type:"ui-command",text,context:{}});
  function answer(n:number,text:string){
    const handle=calls[n-1]!.handle;
    ui.onSessionEvent({kind:"result",handle,provider:handle,text,isError:false,sourceTaskId:(calls[n-1]!.intent==="conversation"?"conversation-":"T")+n,runId:"r"+n});
  }
  const replies=()=>ui.snapshot().thread.filter(line=>line.kind==="say"&&line.agent!=="you");
  const play=()=>{if(ui.snapshot().voice?.turn)ui.voice({release:ui.snapshot().voice!.turn!.id});};
  return {ui,connect,ask,answer,replies,play,calls,stops,members,logs};
}

test("12 a shared plan survives streaming and final attribution without claiming peer agreement",()=>{
  const sent:string[]=[];
  const reply=conversationReply("claude",["codex"],line=>sent.push(line));
  const plan="We’ll demonstrate thrust with a balloon rocket.";
  reply.append({kind:"text",text:plan+" ",delta:true});
  const final=reply.finish({kind:"result",text:plan+" We both agree.",isError:false});
  assert.deepEqual(sent,[plan]);
  assert.equal(final.text,plan);
  assert.equal(final.isError,false);
});

test("12 direct recap asks for an answer and records a silent provider without speaking metadata",t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  d.ask("Claude, what is our final plan? Keep it to one sentence.");
  assert.equal(d.calls.length,1);
  assert.doesNotMatch(d.calls[0]!.text,/If you have nothing new/);
  d.answer(1,'{"kind":"pass"}');
  assert.equal(d.replies().length,0);
  assert.ok(d.logs.some(x=>x.event==="floor_release"&&x.reason==="provider_pass"&&x.agentId==="claude"));
});

function callRig(t:import("node:test").TestContext,remote:boolean|"v4"|"flash"=false,whisperMs?:number,playThrough=false,catalog?:Promise<string>,dialogueToken?:()=>Promise<string>,scribeToken?:Promise<string>){
  t.mock.timers.enable({apis:whisperMs===undefined?["setTimeout","setInterval"]:["setTimeout","setInterval","Date"],now:Date.now()});
  const d=discussion(false),saved=new Map<string,PropertyDescriptor|undefined>();
  const tracks=[{enabled:true,onended:()=>{},stop(){this.enabled=false;}}];
  const starts:number[]=[],stops:number[]=[],tones:{at:number;end:number}[]=[],synth:string[]=[],commands:Record<string,unknown>[]=[];
  const workers:Worker[]=[],clock={time:0,hold:false,requests:0};
  const output={};
  const gains:{value:number}[]=[];
  const node={connect:()=>node,disconnect(){},frequency:{value:0},start(){},stop(){},
    gain:{cancelScheduledValues(){},setValueAtTime:()=>node.gain,linearRampToValueAtTime:()=>node.gain}};
  for(const [key,v] of Object.entries({window:globalThis,WebSocket:Socket,
    Worker:class{onmessage!:(e:{data:unknown})=>void;postMessage(m:{init?:string}){if(m.init){workers.push(this as unknown as Worker);if(!clock.hold||m.init==="vad")this.onmessage({data:{ready:true}});}}terminate(){}},
    AudioWorkletNode:class{port={postMessage(){}};connect(){}disconnect(){}},
    navigator:{mediaDevices:{getUserMedia:async()=>{clock.requests++;return {getTracks:()=>tracks};}}},
    AudioContext:class{get currentTime(){return clock.time;}audioWorklet={addModule:async()=>{}};async resume(){}async close(){}
      createBufferSource=()=>({...node,onended:undefined as undefined|(()=>void),start(at:number){
        starts.push(at);if(playThrough)setTimeout(()=>this.onended?.(),1000*(at-clock.time+1));
      },stop(at:number){stops.push(at);if(playThrough)setTimeout(()=>this.onended?.(),1000*(at-clock.time));}});
      createBuffer=(_channels:number,length:number)=>({length,duration:1,getChannelData:()=>new Float32Array(Math.max(length,100))});
      destination=output;
      createGain=()=>{
        const gain={...node.gain,value:1};
        return {...node,gain,connect(to:object){if(to===output)gains.push(gain);return to;}};
      };createMediaStreamSource=()=>node;createOscillator=()=>{
        const tone={at:0,end:0};
        return {...node,start(at=clock.time){tone.at=at;tones.push(tone);},stop(at=clock.time){tone.end=at;}};
      };}})){
    saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value:v,configurable:true});
  }
  const tick=async(ms=0)=>{clock.time+=ms/1000;t.mock.timers.tick(ms);await new Promise(r=>setImmediate(r));};
  const invoke=async(name:string,args?:Record<string,unknown>)=>{
    if(name==="voice_transcribe"){commands.push({whisper:true});return new Promise(resolve=>setTimeout(()=>resolve("Recovered."),whisperMs??400));}
    if(name==="voice_synthesize"){synth.push(String(args?.text));return new Int16Array([500]).buffer;}
    if(name==="voice_control"){
      const body=args!.body as Record<string,unknown>;commands.push(body);
      if(body.voiceToken==="ttd_websocket" && dialogueToken)return dialogueToken();
      if(body.voiceToken==="realtime_scribe" && scribeToken)return scribeToken;
      if(body.voiceToken)return "test";
      if(catalog&&body.voiceConfig===true)return catalog;
      const accepted=d.ui.voice(body);
      if(catalog&&accepted&&body.deferVoices===true)return "voice-config-pending";
      if(remote&&body.mode==="huddle")return JSON.stringify({voices:{claude:"Alice",codex:"Bob"},model:remote==="v4"?"eleven_v4_turbo":remote==="flash"?"eleven_flash_v2_5":undefined});
      return accepted;
    }
  };
  let frame:(e:{payload:string})=>void=()=>{},shown:string[]=[];
  const transport=createDesktopTransport(invoke,(async(name:string,fn:typeof frame)=>{
    if(name==="pill-state")frame=fn;return ()=>{};
  }) as never);
  const off=transport.subscribe(s=>{shown=s.thread.filter(x=>x.from!=="you").map(x=>x.text);});
  const sync=()=>frame({payload:JSON.stringify(d.ui.snapshot())});
  const start=()=>startCall("huddle",d.members,invoke,async(text,recipients,requestId)=>{
    d.ui.handleExtensionMessage({type:"ui-command",text,recipients,requestId,context:{}});
  },()=>{});
  const interrupt=()=>workers[0]!.onmessage!({data:{audio:new Float32Array(512),score:1}} as MessageEvent);
  t.after(()=>{off?.();disconnectVoice();d.ui.close();for(const [k,v] of saved)if(v)Object.defineProperty(globalThis,k,v);else Reflect.deleteProperty(globalThis,k);});
  return {...d,clock,start,commands,tick,tracks,workers,tones,starts,stops,cancellations:d.stops,synth,sync,interrupt,gains,shown:()=>shown};
}

async function spokenRig(t:import("node:test").TestContext,token?:()=>Promise<string>){
  const d=callRig(t,"v4",400,false,undefined,token);
  d.members.splice(d.members.indexOf("opencode"),1);
  d.start();await d.tick();
  async function segment(text:string,gap:number,latency=80){
    d.interrupt();await d.tick(416);
    const mic=sockets.at(-1)!;
    for(let i=0;i<13;i++)d.workers[0]!.onmessage!({data:{audio:new Float32Array(512),score:0}} as MessageEvent);
    assert.equal(mic.sent.at(-1)?.commit,true);
    await d.tick(latency);
    mic.emit({message_type:"committed_transcript",text});
    await d.tick();await d.tick(gap-416-latency);
    return mic;
  }
  return {...d,segment};
}

for(const mode of ["ready","failed","expired"])test("spoken reply overlaps a delayed single-use credential: "+mode,async t=>{
  let requests=0;
  const d=await spokenRig(t,async()=>{
    const id=++requests;
    if(id===1){
      await new Promise(resolve=>setTimeout(resolve,500));
      if(mode==="failed")throw Error("token unavailable");
    }
    return "ticket"+id;
  });
  assert.equal(requests,0);
  await d.segment("Claude, what do you think?",1100);
  await d.tick(mode==="expired"?15000:600);
  d.answer(1,"A promising start.");d.sync();await d.tick();
  assert.match(sockets.at(-1)!.url,mode==="ready"?/single_use_token=ticket1/:/single_use_token=ticket2/);
  assert.equal(requests,mode==="ready"?1:2);
  await d.segment("Codex, any suggestions?",1100);
  await d.tick(600);
  d.answer(2,"Try another version.");d.sync();await d.tick();
  assert.match(sockets.at(-1)!.url,mode==="ready"?/single_use_token=ticket2/:/single_use_token=ticket3/);
});

for(const outcome of ["use","disconnect","interrupt"])test("dialogue socket overlaps inference without speaking early: "+outcome,async t=>{
  let requests=0;
  const d=await spokenRig(t,async()=>"warm"+(++requests));
  await d.segment("Claude, what do you recommend?",1100);
  const ws=sockets.at(-1)!;
  assert.match(ws.url,/text-to-dialogue/);
  assert.deepEqual(ws.sent,[]);
  if(outcome==="interrupt"){
    d.interrupt();await d.tick();
    assert.ok(ws.closed);assert.deepEqual(ws.sent,[]);
    return;
  }
  if(outcome==="disconnect")ws.close();
  d.answer(1,"Try a short demo.");d.sync();await d.tick();
  const active=sockets.at(-1)!;
  assert.equal(requests,outcome==="use"?1:2);
  assert.equal(active===ws,outcome==="use");
  assert.deepEqual(active.sent[1]?.inputs,[{voice_id:"Alice",text:"Try a short demo.",new_turn:false}]);
  assert.equal(active.sent.length,3);
});

test("11A randomized spoken turns preserve the request, owner and work boundary",async t=>{
  const {seed,trials}=huddleTrials();
  t.diagnostic("Replay with M9R_TEST_SEED="+seed);
  for(const {agent,kind,head,tail,gap,latency} of trials)await t.test(kind+" "+head,async sub=>{
    const d=await spokenRig(sub);
    await d.segment(head,gap,latency);
    assert.equal(d.calls.length,0);
    await d.segment(tail,950,latency);
    assert.deepEqual(d.commands.filter(c=>c.transcript).map(c=>c.transcript),[head+" "+tail]);
    const owner=agent.toLowerCase();
    assert.deepEqual(d.calls.map(c=>[c.handle,c.intent]),[[owner,kind==="work"?"work":"conversation"]]);
    assert.ok(d.calls[0]!.text.includes(tail));
    if(kind==="handoff"){
      const peer=owner==="codex"?"claude":"codex";
      d.answer(1,peer+", which detail matters?");
      assert.deepEqual(d.calls.map(c=>[c.handle,c.intent]),[[owner,"conversation"],[peer,"conversation"]]);
      d.answer(2,"The deadline matters most.");
      assert.equal(d.ui.snapshot().voice?.turn?.agent,owner);
      d.play();
      assert.equal(d.ui.snapshot().voice?.turn?.agent,peer);
      assert.equal(d.ui.snapshot().voice?.turn?.text,"The deadline matters most.");
      d.play();
      assert.equal(d.ui.snapshot().voice?.turn,undefined);
      assert.equal(d.calls.length,2);
    }
    assert.deepEqual(d.cancellations,[]);
  });
});

for(const [agent,peer,question,tail,gap] of [
  ["claude","codex","Claude, ask Codex-1 specific question about the rocket demo.","Let him answer.",776],
  ["codex","claude","Codex, ask Claude a question about what we should write on the board.","Let Claude answer.",765],
  ["claude","codex","Claude, ask Codex-1 specific question about the rocket demo.","Let him answer.",798],
] as const)test("11A replay keeps both sentences through the spoken handoff at "+gap+" ms",async t=>{
  const d=await spokenRig(t);
  const mic=await d.segment(question,gap);
  assert.equal(d.calls.length,0,"premature provider turn");
  assert.equal(await d.segment(tail,950),mic);
  assert.deepEqual(d.calls.map(c=>[c.handle,c.intent]),[[agent,"conversation"]]);
  assert.deepEqual(d.commands.filter(c=>c.transcript).map(c=>c.transcript),[question+" "+tail]);
  assert.ok(d.calls[0]!.text.includes(question.slice(question.indexOf(", ")+2)+" "+tail));
  d.answer(1,peer+", which part should we show?");
  assert.deepEqual(d.calls.map(c=>[c.handle,c.intent]),[[agent,"conversation"],[peer,"conversation"]]);
  assert.deepEqual(d.cancellations,[]);
});

test("11A replay preserves every clause of an audience correction and a later distinct request",async t=>{
  const d=await spokenRig(t);
  await d.segment("Claude, change of plan.",770);
  await d.segment("The audience is now astronauts, not kids.",758);
  await d.segment("Give me your revised opening line.",950);
  assert.equal(d.calls.length,1);
  assert.ok(d.calls[0]!.text.includes("change of plan. The audience is now astronauts, not kids. Give me your revised opening line."));
  await d.segment("Codex, what is our final plan?",828);
  await d.segment("Keep it to one sentence.",950);
  assert.deepEqual(d.calls.map(c=>c.handle),["claude","codex"]);
  assert.ok(d.calls[1]!.text.includes("final plan? Keep it to one sentence."));
});

for(const name of ["Claude","c- Claude"])test("8I wait actually redirects the streaming answer, cuts playback under 100 ms and keeps the edit "+name,async t=>{
  const d=callRig(t,"v4");d.start();await d.tick();
  d.ask("OpenCode, edit my note.");d.ask("Codex, why use a canary?");
  d.calls[1]!.onClause?.("conversation-2","It limits exposure.");d.sync();await d.tick();
  const ws=sockets.at(-1)!;
  ws.emit({audio:"AEA="});await d.tick(100);
  d.interrupt();
  assert.ok(ws.closed && d.stops.length===1 && d.stops[0]!-d.clock.time<.1);
  d.ui.voice({user:false,transcript:"Wait, actually... "+name+", why use a canary?"});
  assert.equal(d.calls[2]?.handle,"claude");assert.equal(d.calls[2]?.intent,"conversation");
  assert.deepEqual(d.cancellations,["conversation-2"]);
  d.answer(2,"This superseded answer cannot play.");
  assert.equal(d.ui.snapshot().voice?.turn,undefined);
  d.answer(1,"Note edited.");
  assert.ok(d.replies().some(row=>row.text==="Note edited."));
});

test("voice redirect after wait reaches the named peer instead of the previous speaker",async t=>{
  const d=await spokenRig(t);
  await d.segment("Claude, explain gravity.",1100);d.answer(1,"Gravity attracts objects.");
  await d.segment("Wait, Codex, change the audience to astronauts. Give me a new slogan using the same exhibit name.",1100);
  assert.equal(d.calls[1]?.handle,"codex");
  assert.equal(d.calls[1]?.intent,"conversation");
  d.answer(2,"Orbit, reach for the stars.");
  await d.segment("Claude, who is this for now?",1100);
  assert.ok(d.calls[2]?.text.includes("astronauts"));
});

test("voice brief revisions stay in the call but explicit app edits still use work",async t=>{
  const d=await spokenRig(t);
  await d.segment("Claude, change the tone to cheerful. Tell me the revised opening.",1100);
  assert.equal(d.calls[0]?.intent,"conversation");
  await d.segment("Codex, change the tone to formal. Open the document and type the heading.",1100);
  assert.equal(d.calls[1]?.intent,"work");
});

for(const tail of ['"Let Codex answer."',"Let Sam answer.","Let Codex answer later."])
test("voice ignores indirect invitations "+tail,t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  d.ask("Claude, what do you think? "+tail);
  d.answer(1,"Good idea.");d.play();
  assert.deepEqual(d.calls.map(c=>c.handle),["claude"]);
});

test("voice owner explicitly invites a peer even after an indirect reply",async t=>{
  const d=await spokenRig(t);
  await d.segment("Claude, invent a name. Ask Codex for a slogan. Let Codex answer.",1100);
  d.answer(1,"Nova Launch. I sent Codex a request for a short slogan using it.");
  assert.deepEqual(d.calls.map(c=>[c.handle,c.intent]),[["claude","conversation"],["codex","conversation"]]);
  assert.ok(d.calls[1]?.text.includes("Ask Codex for a slogan."));
  d.answer(2,"Nova Launch, beyond the sky.");await d.tick();
  assert.equal(d.calls.length,2);
});

test("8I installed Scribe false start addresses Codex for the rollback question",async t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  d.ask("Wait, actually, c- Codex, what about rollback?");
  assert.deepEqual(d.calls.map(c=>[c.handle,c.intent]),[["codex","conversation"]]);
});

test("8I wait actually steers only the active task without a named addressee",async t=>{
  const d=workingCall("huddle");t.after(()=>d.ui.close());await d.accept();
  d.say("Wait, actually... use the second tab.");
  assert.equal(d.calls[1]?.intent,"steer");assert.equal(d.calls[1]?.expectedTaskId,"T1");
  assert.deepEqual(d.canceled,[]);
});

test("listening starts before a delayed voice catalog, then uses its configured speaker",async t=>{
  const catalog=Promise.withResolvers<string>();
  const d=callRig(t,"v4",undefined,false,catalog.promise);
  const states:string[]=[];
  const listen=(e:Event)=>states.push((e as CustomEvent).detail.status);
  voiceTelemetry.addEventListener("frame",listen);
  t.after(()=>voiceTelemetry.removeEventListener("frame",listen));
  d.start();await d.tick();await d.tick(60);
  assert.ok(states.includes("LISTENING"));
  assert.equal(d.commands.find(c=>c.voiceConfig)?.callId,call.callSettings()?.id);
  catalog.resolve(JSON.stringify({voices:{claude:"Alice"},model:"eleven_v4_turbo"}));
  await d.tick();
  d.ask("Claude, any news?");d.answer(1,"All clear.");d.sync();await d.tick();
  assert.equal(d.commands.at(-1)?.voiceToken,"ttd_websocket");
});
test("voice catalog readiness never holds up a confirmed call and refuses stale ids",async()=>{
  const {voiceConfig}=await import("../src/lib/native/eleven-voice.ts");
  const catalog=Promise.withResolvers<string>();
  let lookups=0;
  const load=()=>{lookups++;return catalog.promise;};
  const start=voiceConfig({mode:"huddle",deferVoices:true,callId:"one"},"one",load);
  assert.equal(start,"voice-config-pending");
  assert.equal(voiceConfig({voiceConfig:true,callId:"two"},"one",load),undefined);
  assert.equal(lookups,0);
  const pending=voiceConfig({voiceConfig:true,callId:"one"},"one",load);
  catalog.resolve("configured");
  assert.equal(await pending,"configured");
  assert.equal(await voiceConfig({mode:"solo"},"one",load),"configured");
  assert.equal(voiceConfig({mode:"huddle",deferVoices:true},"one",undefined),"ok");
});
test("resumed correction before a delayed Scribe timeout retains the full utterance",async t=>{
  const d=callRig(t,"v4",4000);
  const quiet=()=>{for(let i=0;i<13;i++)d.workers[0]!.onmessage!({data:{audio:new Float32Array(512),score:0}} as MessageEvent);};
  d.start();await d.tick();d.interrupt();await d.tick();
  const first=sockets.at(-1)!;
  quiet();await d.tick(600);
  d.interrupt();await d.tick(52);
  first.emit({message_type:"committed_transcript",text:"Codex, change the audience"});
  await d.tick();d.interrupt();await d.tick();
  const next=sockets.at(-1)!;
  assert.notEqual(next,first);
  assert.ok(next.sent.length>=16);
  quiet();await d.tick(50);
  next.emit({message_type:"committed_transcript",text:"Codex, change the audience to astronauts."});
  await d.tick();await d.tick(4000);
  assert.deepEqual(d.commands.filter(c=>c.transcript).map(c=>c.transcript),["Codex, change the audience to astronauts."]);
});
test("two resumed pauses leave a live recognition stream and report only the final transcript",async t=>{
  const d=callRig(t,"v4",4000);
  const quiet=()=>{for(let i=0;i<13;i++)d.workers[0]!.onmessage!({data:{audio:new Float32Array(512),score:0}} as MessageEvent);};
  d.start();await d.tick();d.interrupt();await d.tick();
  for(let i=0;i<2;i++){
    const previous=sockets.at(-1)!;
    quiet();await d.tick(50);d.interrupt();await d.tick(650);
    assert.notEqual(sockets.at(-1),previous);
    assert.ok(previous.closed);
  }
  quiet();await d.tick(50);
  sockets.at(-1)!.emit({message_type:"committed_transcript",text:"Claude, ask Codex for a title."});
  await d.tick();await d.tick(3500);
  assert.equal(d.commands.filter(c=>c.stt).length,1);
  assert.deepEqual(d.commands.filter(c=>c.transcript).map(c=>c.transcript),["Claude, ask Codex for a title."]);
});

test("spoken invitation survives a conversation upgraded to work without granting peer tools",t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  d.ask("Claude, invent a name. Ask Codex for a tagline. Let Codex answer.");
  d.answer(1,'{"kind":"act"}');
  d.answer(2,"Nova Launch. I asked Codex.");
  assert.deepEqual(d.calls.map(c=>[c.handle,c.intent]),[["claude","conversation"],["claude","work"],["codex","conversation"]]);
});

test("12 resumed speech after Scribe failure replays the full utterance once without a second Whisper",async t=>{
  const d=callRig(t,"v4",4000);
  const quiet=()=>{for(let i=0;i<13;i++)d.workers[0]!.onmessage!({data:{audio:new Float32Array(512),score:0}} as MessageEvent);};
  d.start();await d.tick();d.interrupt();await d.tick();
  const first=sockets.at(-1)!;
  quiet();await d.tick(650);
  assert.equal(d.commands.filter(c=>c.whisper).length,1);
  d.interrupt();await d.tick();
  const second=sockets.at(-1)!;
  assert.notEqual(first,second);
  assert.ok(second.sent.length>=15);
  quiet();await d.tick(100);
  assert.equal(second.sent.at(-1)?.commit,true);
  second.emit({message_type:"committed_transcript",text:"Claude, what is our plan?"});
  await d.tick();await d.tick(4500);
  assert.equal(d.commands.filter(c=>c.whisper).length,1);
  assert.deepEqual(d.commands.filter(c=>c.transcript).map(c=>c.transcript),["Claude, what is our plan?"]);
});

for(const recovered of [false,true])test("pending Scribe token leaves Whisper its full deadline, late cloud wins once: "+recovered,async t=>{
  const token=Promise.withResolvers<string>();
  const d=callRig(t,"v4",2150,false,undefined,undefined,token.promise);
  d.start();await d.tick();d.interrupt();await d.tick(416);
  for(let i=0;i<13;i++)d.workers[0]!.onmessage!({data:{audio:new Float32Array(512),score:0}} as MessageEvent);
  await d.tick();
  assert.equal(d.commands.filter(c=>c.whisper).length,1);
  if(recovered){
    token.resolve("test");await d.tick();
    sockets.at(-1)!.emit({message_type:"committed_transcript",text:"Cloud recovered."});await d.tick();
  }
  await d.tick(650);await d.tick(1500);await d.tick(1000);
  token.resolve("");await d.tick();
  assert.deepEqual(d.commands.filter(c=>c.transcript).map(c=>c.transcript),[recovered?"Cloud recovered.":"Recovered."]);
  assert.equal(d.commands.filter(c=>c.whisper).length,1);
  assert.equal(d.commands.filter(c=>c.stt).length,1);
});

test("8I final bounds Scribe and stalled Whisper together from speech end and ignores late text",async t=>{
  const d=callRig(t,"v4",7762);
  d.start();await d.tick();d.interrupt();await d.tick(500);
  const quiet=()=>{for(let i=0;i<13;i++)d.workers[0]!.onmessage!({data:{audio:new Float32Array(512),score:0}} as MessageEvent);};
  quiet();await d.tick(650);await d.tick(1850);
  const stt=d.commands.find(c=>c.stt)?.stt as {error:string;speechEnd:number;commitAt:number;fallbackReason:string};
  assert.ok(stt?.error,"must relinquish the floor by 3000 ms");
  assert.ok(stt.commitAt-stt.speechEnd<=3000);
  assert.equal(stt.fallbackReason,"commit-timeout");
  d.interrupt();await d.tick();quiet();sockets.at(-1)!.emit({message_type:"committed_transcript",text:"Next."});
  await d.tick();await d.tick(8000);
  assert.deepEqual(d.commands.filter(c=>c.transcript).map(c=>c.transcript),["Next."]);
});

test("8I stalled Scribe commit shows RECONNECTING MIC by 1500 ms while Whisper runs",async t=>{
  const d=callRig(t,"v4"),states:string[]=[];
  const listen=(e:Event)=>states.push((e as CustomEvent).detail.status);
  voiceTelemetry.addEventListener("frame",listen);t.after(()=>voiceTelemetry.removeEventListener("frame",listen));
  d.start();await d.tick();d.interrupt();await d.tick();
  for(let i=0;i<13;i++)d.workers[0]!.onmessage!({data:{audio:new Float32Array(512),score:0}} as MessageEvent);
  assert.equal(sockets.at(-1)!.sent.at(-1)?.commit,true);
  await d.tick(649);assert.ok(!states.includes("RECONNECTING MIC"));
  await d.tick(1);assert.equal(states.at(-1),"RECONNECTING MIC");
  assert.equal(d.commands.filter(c=>c.whisper).length,1);
  await d.tick(400);await d.tick(60);
  assert.equal(states.at(-1),"LISTENING");
  assert.ok(d.commands.some(c=>(c.stt as {fallbackReason?:string})?.fallbackReason==="commit-timeout"));
});

test("8F speaker mute survives barge-in, preserves captions and releases stalled playback independently of capture",async t=>{
  const d=callRig(t);d.start();await d.tick();
  assert.equal(call.muteSpeaker(),true);
  call.preemptTyped();
  assert.deepEqual(d.gains.map(g=>g.value),[0]);
  assert.equal(d.tracks[0]!.enabled,true);
  d.ask("Claude and Codex, is it ready?");
  d.answer(1,"Build passed.");d.sync();await d.tick();await d.tick(200);
  assert.match(d.shown()[0]!,/^Build/);
  await d.tick(3100);
  assert.equal(d.commands.filter(c=>c.release&&c.failed).length,1);
  call.muteCall();
  assert.equal(call.muteSpeaker(),false);
  assert.deepEqual(d.gains.map(g=>g.value),[1]);
  assert.equal(d.tracks[0]!.enabled,false);
  assert.equal(d.clock.requests,1);
});

test("8F the detached card resyncs without another mic or turn and ignores stale hang-up",async t=>{
  const {shareCall}=await import("../pill/src/views/call-controls.ts");
  const d=callRig(t);d.start();await d.tick();
  const client=new BroadcastChannel("m9r-call");
  t.after(()=>client.close());
  const read=()=>new Promise<MessageEvent["data"]>(resolve=>client.onmessage=e=>resolve(e.data));
  const first=read(),stop=shareCall(d.members);
  t.after(stop);
  const {id,members}=await first;
  assert.ok(id);assert.deepEqual(members,d.members);
  const next=read();
  client.postMessage({id:"stale",action:"end"});
  client.postMessage({id,action:"mic"});
  assert.equal((await next).muted,true);
  assert.equal(d.tracks[0]!.enabled,false);
  const again=read();client.postMessage({action:"ready"});
  assert.equal((await again).id,id);
  assert.equal(d.clock.requests,1);assert.equal(d.calls.length,0);
  assert.equal(d.commands.filter(c=>c.mode==="huddle").length,1);
  assert.ok(call.calling());
});

test("8D Notch tracks audio time, hides queued speech and retains the full result",async t=>{
  const d=callRig(t);d.start();await d.tick();
  d.ask("Claude and Codex, is it ready?");
  const full="Build passed. Rollback still needs testing.";
  d.answer(1,full);d.answer(2,"There is a blocker.");d.sync();await d.tick();
  assert.deepEqual(d.shown(),[]);
  await d.tick(60);assert.match(d.shown()[0]!,/^Build/);
  assert.doesNotMatch(d.shown().join(" "),/Rollback|blocker/);
  await d.tick(1000);assert.match(d.shown()[0]!,/Rollback/);
  disconnectVoice();d.sync();assert.deepEqual(d.shown(),[full,"There is a blocker."]);
});

for(const via of ["speech","typed"])test(`8D ${via} cuts audio locally and preserves only the heard prefix in the next prompt`,async t=>{
  const d=callRig(t);d.start();await d.tick();
  d.ask("Claude and Codex, is it ready?");
  d.answer(1,"Tests passed. This part was never spoken.");d.answer(2,"Hidden successor.");
  d.sync();await d.tick();await d.tick(950);
  assert.equal(d.shown()[0],"Tests passed.");
  if(via==="speech")d.interrupt();else call.preemptTyped();
  assert.ok(d.stops.length===2&&d.stops.every(at=>at-d.clock.time<.1));
  if(via==="speech")d.ui.voice({user:false});
  d.ask("Claude and Codex, which tests?");
  assert.match(d.calls.at(-1)!.text,/Tests passed/);
  assert.doesNotMatch(d.calls.at(-1)!.text,/never spoken|Hidden successor/);
  assert.equal(d.starts.length,2);
});

test("8I polish bounds an unpunctuated stream from first safe text without reading routing trailers",async t=>{
  const d=callRig(t,"v4");
  d.start();await d.tick();
  d.ask("Claude, which build?");
  const start=sockets.length;
  const reply=conversationReply("claude",["codex"],text=>d.calls[0]!.onClause?.("conversation-1",text));
  const send=(text:string)=>reply.append({kind:"text",delta:true,text});
  send("I choose build 41: ");
  await d.tick(380);
  send("it passed the rollback check ");
  await d.tick(220);d.sync();await d.tick();
  assert.equal(sockets.length,start+1,"request speech within 600 ms even if the next delta stalls");
  send('before release\n{"nextSpe');send('aker":"codex"}');
  const words=(sockets[start]!.sent[1]?.inputs as {text:string}[])[0]!.text;
  assert.equal(words,"I choose build 41: it passed the rollback check");
  const sent:string[]=[];
  const fast=conversationReply("claude",["codex"],s=>sent.push(s));
  fast.append({kind:"text",delta:true,text:"I checked the build and confirmed the rollback succeeded before the release "});
  assert.deepEqual(sent,["I checked the build and confirmed the rollback succeeded before the release"]);
  fast.append({kind:"text",delta:true,text:'\n{"nextSpeaker":"codex"}'});
  await d.tick(610);assert.equal(sent.length,1);
  for(const text of ["Never play this stale answer ", ' {"nextSpeaker":"codex"}', "@codex", "Codex: another voice "]){
    const guard=conversationReply("claude",["codex"],s=>sent.push(s));
    guard.append({kind:"text",delta:true,text});
    if(text.startsWith("Never"))guard.close();
  }
  await d.tick(610);assert.equal(sent.length,1);
});

test("8I three streaming clauses reach dialogue within 50 ms of the first boundary without routing text",async t=>{
  const d=callRig(t,"v4");
  d.start();await d.tick();
  d.ask("Claude, is the update ready?");
  const start=sockets.length;
  const reply=conversationReply("claude",["codex"],text=>d.calls[0]!.onClause?.("conversation-1",text));
  const send=(text:string)=>{reply.append({kind:"text",delta:true,text});d.sync();};
  send("The build passed");await d.tick();
  assert.equal(sockets.length,start);
  const at=performance.now();
  send(".");await d.tick();
  assert.equal(sockets.length,start+1,"first clause must request speech before final");
  assert.ok(performance.now()-at<50);
  send(" I checked rollback.");await d.tick();
  sockets[start]!.emit({audio:"AEA=",is_final_audio_for_turn:true});await d.tick();
  send(" Release is ready!");send(' {"ki');send('nd":"decision"}');await d.tick();
  sockets[start+1]!.emit({audio:"AEA=",is_final_audio_for_turn:true});await d.tick();
  const final=reply.finish({kind:"result",text:"",isError:false});
  d.answer(1,final.text);d.sync();await d.tick();
  sockets[start+2]!.emit({audio:"AEA=",is_final_audio_for_turn:true});await d.tick();
  const words="The build passed. I checked rollback. Release is ready!";
  assert.equal(sockets.slice(start).map(ws=>(ws.sent[1]?.inputs as {text:string}[])[0]!.text).join(" "),words);
  assert.deepEqual(d.replies().map(line=>line.text),[words]);
  assert.equal(d.starts.length,3);
});

test("8D.1 ring has an audible window even on instant readiness without delaying listening",async t=>{
  const d=callRig(t,true);
  d.start();await d.tick();
  assert.equal(d.clock.requests,1);
  const first=d.tones[0]!;
  assert.ok(first.at<=.01 && first.end-first.at>=.09 && first.end<=.2,JSON.stringify(first));
  assert.ok(d.tones.every(tone=>tone.end<=first.end));
});

test("8D call readiness bypasses stalled fallback warmup and rings only while connecting",async t=>{
  const d=callRig(t,true);d.clock.hold=true;
  const states:string[]=[];
  const listen=(e:Event)=>states.push((e as CustomEvent).detail.speakingState);
  voiceTelemetry.addEventListener("frame",listen);t.after(()=>voiceTelemetry.removeEventListener("frame",listen));
  assert.equal(d.clock.requests,0);
  d.start();await d.tick();await d.tick(60);
  assert.ok(states.includes("listening"));
  assert.equal(d.clock.requests,1);
  assert.ok(!d.synth.includes("Ready."));
  const tones=d.tones.length;
  assert.ok(tones>0);
  d.ask("Claude, hello");d.answer(1,"Hello.");d.sync();await d.tick(100);
  assert.equal(d.tones.length,tones);
  d.tracks[0]!.onended();assert.equal(calling(),false);
  assert.equal(d.tracks[0]!.enabled,false);
  d.start();await d.tick();await d.tick(60);assert.equal(calling(),true);
});

for(const reason of ["timeout","http-500"])test(`8H ${reason} shares one speech budget and exposes real fallback states`,async t=>{
  const d=callRig(t,"v4"),states:string[]=[];
  const listen=(e:Event)=>states.push((e as CustomEvent).detail.status);
  voiceTelemetry.addEventListener("frame",listen);
  t.after(()=>voiceTelemetry.removeEventListener("frame",listen));
  d.start();await d.tick();await d.tick(60);
  d.ask("Claude, any news?");d.answer(1,"All clear.");d.sync();await d.tick();
  if(reason==="http-500"){
    sockets.at(-1)!.emit({error:true,status:500});await d.tick();await d.tick(60);
    sockets.at(-1)!.emit({error:true,status:500});await d.tick();
  }else{await d.tick(1500);await d.tick(800);}
  await d.tick(60);
  assert.equal(d.starts.length,1);
  assert.equal(d.commands.find(c=>c.localFallback)?.reason,reason);
  assert.ok(states.includes("LISTENING")&&states.includes("LOCAL VOICE"));
  if(reason==="http-500")assert.ok(states.includes("RETRYING SPEECH"));
  assert.equal(d.synth.filter(x=>x==="All clear.").length,1);
});

test("8D.1 alignment skips the v4 lead-in and follows dialogue character times through the last word",async t=>{
  const d=callRig(t,"v4");d.start();await d.tick();
  d.ask("Claude, any update?");d.answer(1,"I'm on it.");d.sync();await d.tick();
  const ws=sockets.at(-1)!;
  ws.emit({audio:"AEA="});await d.tick(100);
  assert.deepEqual(d.shown(),[]);
  ws.emit({audio:"AEA=",alignment:{chars:[..."I'm on it."],char_start_times_ms:[0,80,120,160,400,430,540,700,750,790]},is_final_audio_for_turn:true});
  await d.tick(1040);assert.equal(d.shown()[0],"I'm");
  await d.tick(700);assert.equal(d.shown()[0],"I'm on it.");assert.ok(ws.closed);
});

test("8D.1 voices register dialogue with its own token and never replay partial audio",async t=>{
  const d=callRig(t,"v4");d.start();await d.tick();
  d.ask("Claude, anything new?");d.answer(1,"Can we test it?");d.sync();await d.tick();
  const ws=sockets.at(-1)!;
  assert.equal((d.commands.at(-1) as {voiceToken:string}).voiceToken,"ttd_websocket");
  assert.match(ws.url,/text-to-dialogue\/stream-input\?model_id=eleven_v4_turbo/);
  assert.deepEqual(ws.sent[0],{voices:["Alice"]});
  assert.deepEqual(ws.sent[1]?.inputs,[{voice_id:"Alice",text:"Can we test it?",new_turn:false}]);
  ws.emit({audio:"AEA="});ws.close();await d.tick();
  assert.equal(d.starts.length,1);assert.equal(sockets.at(-1),ws);
  d.ask("Codex, any news?");d.answer(2,"It passed.");d.sync();await d.tick();
  sockets.at(-1)!.emit({type:"error",message:"unavailable"});await d.tick();
  const fallback=sockets.at(-1)!;assert.match(fallback.url,/text-to-speech\/Bob/);
  fallback.emit({audio:"AEA=",isFinal:true});await d.tick();assert.equal(d.starts.length,2);
});

test("8D.1 voices prefer available conversational replacements while preserving custom picks",async()=>{
  const {resolveVoices}=await import("../src/lib/native/eleven-voice.ts");
  const original={claude:"EXAVITQu4vr4xnSDxMaL",codex:"nPczCjzI2devNBz1zQrb",opencode:"JBFqnCBsd6RMkjVDRZzb"};
  const next={claude:"OZ0L6eISlOejga3XjDFt",codex:"7QN34D2r3hCNwbOYIeK0",opencode:"AaOhDHYJ1XLZk74lXhdE"};
  const list=[...Object.values(original),...Object.values(next),"mine"].map(voice_id=>({voice_id}));
  assert.deepEqual(resolveVoices(list,original),next);
  assert.deepEqual(resolveVoices(list,{...original,codex:"mine"}),{...next,codex:"mine"});
  assert.deepEqual(resolveVoices(list.slice(0,3),original),original);
});

test("8D a broken stream cannot repeat spoken words locally and a fresh turn recovers",async t=>{
  const d=callRig(t,true);d.start();await d.tick();
  const full="Build passed. Hold the release.";
  d.ask("Claude, any news?");d.answer(1,full);d.sync();await d.tick();
  const ws=sockets.at(-1)!;
  ws.emit({audio:"AEA=",alignment:{chars:[..."Build passed."],charStartTimesMs:Array.from({length:13},(_,i)=>i*65)}});
  await d.tick(100);assert.equal(d.shown()[0],"Build");
  ws.close();await d.tick();
  assert.equal(d.starts.length,1);
  assert.ok(!d.synth.includes("Build passed."));
  assert.equal(d.replies()[0]?.text,full);
  d.ask("Codex, are you there?");d.answer(2,"Yes.");d.sync();await d.tick();
  assert.match(sockets.at(-1)!.url,/Bob/);
  sockets.at(-1)!.emit({audio:"AEA=",isFinal:true});await d.tick(50);assert.equal(d.starts.length,2);
});

test("Flash handoff primes each voice, stages the peer clause and spaces playback once",async t=>{
  const d=callRig(t,"flash",400,true);d.start();await d.tick();
  const base=sockets.length;
  d.ask("Claude, ask Codex a question.");d.sync();await d.tick();
  const a=sockets[base]!;
  assert.match(a?.url??"",/Alice.*eleven_flash_v2_5/);
  assert.equal(a.sent.length,0);
  d.answer(1,"Codex, which color should we use?");d.sync();await d.tick();
  assert.equal(d.calls[1]?.handle,"codex");
  assert.match(d.calls[1]!.text,/under 15 words/);
  const b=sockets[base+1]!;
  assert.match(b.url,/Bob.*eleven_flash_v2_5/);
  const padded=new Int16Array(5761);padded[0]=16384;
  a.emit({audio:Buffer.from(padded.buffer).toString("base64"),isFinal:true});await d.tick();
  d.calls[1]!.onClause!("conversation-2","Blue works.");d.sync();await d.tick();
  assert.equal(d.ui.snapshot().voice?.upcoming?.agent,"codex");
  assert.deepEqual(b.sent[1],{text:"Blue works. ",flush:true});
  b.emit({audio:"AEA=",isFinal:true});await d.tick();
  d.answer(2,"Blue works.");d.sync();await d.tick();
  assert.equal(d.starts.length,1);
  await d.tick(850);await d.tick(72);d.sync();await d.tick();
  await d.tick(88);await d.tick(72);d.sync();await d.tick();
  assert.equal(d.starts.length,2);
  const gap=d.starts[1]!-d.starts[0]!-.76; // final 240 ms of A is silent
  assert.ok(gap>=.150&&gap<=.250,String(gap));
  assert.equal(d.calls.length,2);
});

test("Flash handoff acknowledgment stays soft, out of history and stops with interruption",async t=>{
  const d=callRig(t,"flash",400,true);d.start();await d.tick();
  const base=sockets.length;
  d.ask("Claude, ask Codex a question.");d.sync();await d.tick();
  d.answer(1,"Codex, what would you try?");d.sync();await d.tick();
  const ack=sockets.slice(base).find(ws=>ws.sent.some(m=>m.text==="Got it. "))!;
  assert.ok(ack);assert.match(ack.url,/Bob/);
  sockets[base]!.emit({audio:"AEA=",isFinal:true});await d.tick();
  ack.emit({audio:"AEA=",isFinal:true});await d.tick(100);
  assert.equal(d.starts.length,2);
  assert.equal(d.ui.snapshot().voice?.turn?.agent,"claude");
  assert.ok(!d.replies().some(row=>row.text==="Got it."));
  d.interrupt();await d.tick();
  assert.equal(d.stops.length,2);assert.equal(d.calls.length,2);
});

test("8D remote successor prepares silently and both streams stop on barge-in",async t=>{
  const d=callRig(t,true);d.start();await d.tick();
  const base=sockets.length;
  d.ask("Claude and Codex, any news?");d.answer(1,"The build passed.");d.answer(2,"The installer failed.");
  d.sync();await d.tick();
  const pair=sockets.slice(base);assert.equal(pair.length,2);
  pair[1]!.emit({audio:"AEA="});assert.equal(d.starts.length,0);
  pair[0]!.emit({audio:"AEA="});assert.equal(d.starts.length,1);
  d.interrupt();assert.ok(pair.every(ws=>ws.closed));
  for(const ws of pair)ws.emit({audio:"AEA=",isFinal:true});
  assert.equal(d.starts.length,1);
});

test("8C real barge-in replaces the interrupted premise and never exposes routing metadata in the Notch",t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  d.ask("Claude and Codex, is beta ready?");
  d.answer(1,"Only the smoke test is green.");
  d.ui.voice({user:true});d.ui.voice({user:false});
  d.ask("Claude and Codex, is production ready?");
  assert.match(d.calls[2]!.text,/supersedesMessageId/);
  assert.doesNotMatch(d.calls[2]!.text,/beta ready|smoke test/);
  assert.doesNotMatch(JSON.stringify(d.ui.snapshot().thread),/progressFingerprint|dialogue/);
});

test("8C plain teammate questions work during parallel review without a JSON trailer",t=>{
  const d=discussion(false);t.after(()=>d.ui.close());
  d.ask("Claude and Codex, are there any blockers?");
  d.answer(1,"Codex, what failed in staging?");d.answer(2,"The release build passed.");
  assert.equal(d.calls[2]?.handle,"codex");
  assert.match(d.calls[2]!.text,/openQuestions.*what failed in staging/);
});

test("8C queued corrections replace stale audio and departing speakers lose their slot",t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  d.ask("Claude, Codex and Open Code, any news?");
  d.answer(1,"The build passed.");d.answer(2,"The certificate expired.");
  const stale=d.replies()[1]!.id;
  d.answer(3,'The certificate was renewed.\n'+JSON.stringify({kind:"correction",supersedesMessageId:stale}));
  assert.equal(d.ui.snapshot().voice?.upcoming?.agent,"opencode");
  d.play();assert.equal(d.ui.snapshot().voice?.turn?.agent,"opencode");d.play();
  d.ask("Claude and Codex, should it ship?");
  assert.doesNotMatch(d.calls[3]!.text,/certificate expired/);
  d.answer(4,"A canary first.");d.answer(5,"Only after staging.");
  d.members.splice(1,1);d.play();assert.equal(d.ui.snapshot().voice?.turn,undefined);
});

test("8C delayed receipts cannot publish an older conversation into the Notch",async t=>{
  const d=discussion(false);t.after(()=>d.ui.close());
  const receipts:((v:Awaited<ReturnType<NonNullable<SessionsPort["deliverOwnerTurn"]>>>)=>void)[]=[];
  d.ui.attachSessions({handles:()=>d.members,snapshot:()=>[],secrets:()=>[],stop:()=>true,stopAll(){},deliver:()=>assert.fail(),
    deliverOwnerTurn(input){d.calls.push(input);return new Promise(resolve=>receipts.push(resolve));}});
  d.ask("Claude, how about red?");d.ask("Claude, how about blue?");
  d.answer(1,"Red.");d.answer(2,"Blue.");
  receipts[1]!({ok:true,mode:"started",taskId:"conversation-2"});receipts[0]!({ok:true,mode:"started",taskId:"conversation-1"});
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(d.replies().map(e=>e.text),["Blue."]);
});

for(const voice of [true,false]){
  const mode=voice?"voice":"typed";
  test(`8D.1 trailers stay out of ${mode} replies and cannot invent a peer question`,t=>{
    const d=discussion(voice);t.after(()=>d.ui.close());
    d.ask("Claude and Codex, one risk each?");
    d.answer(1,'Rollback is untested.\n\n{"kind":"decision"}\n{"kind":"question","nextSpeaker":"codex"}');
    d.answer(2,'I haven’t tested it.\n{"kind":"question","nextSpeaker":"claude","text":"Have you tested rollback against migrated data?"}');
    d.play();d.play();
    assert.deepEqual(d.replies().map(r=>r.text),["Rollback is untested.","I haven’t tested it."]);
    assert.equal(d.calls.length,2);
    d.ask("OpenCode, which build?");
    d.answer(3,'Build 41.\n{"kind":"decision","text":"Ship build 42."}');
    d.play();assert.equal(d.replies().at(-1)?.text,"Build 41.");
    d.ask("Claude, show the JSON.");
    d.answer(4,'Example.\n{"kind":"file","text":"keep"}');
    assert.equal(d.replies().at(-1)?.text,'Example.\n{"kind":"file","text":"keep"}');
    d.play();d.ask("Codex, one more detail?");
    d.answer(5,'I need a test.\n{"kind":"question","nextSpeaker":"claude"}');
    d.play();assert.equal(d.calls.length,5);
  });
  test(`8C ${mode} preserves a direct question asked during a parallel review`,t=>{
    const d=discussion(voice);t.after(()=>d.ui.close());
    d.ask("Claude and Codex, any blockers?");
    d.answer(1,'Codex, can we roll back?\n{"kind":"question","nextSpeaker":"codex"}');
    d.answer(2,"The build passed.");d.play();
    assert.equal(d.calls.length,3);assert.equal(d.calls[2]!.handle,"codex");
    assert.match(d.calls[2]!.text,/can we roll back/);
    d.answer(3,'The migration is irreversible.\n{"kind":"resolved"}');d.play();d.play();
    assert.equal(d.calls.length,3);assert.equal(d.replies().length,3);
  });
  test(`8C ${mode} asks a peer directly and carries a decision across modes`,t=>{
    const d=discussion(voice);t.after(()=>d.ui.close());
    d.ask("Claude, is the release ready?");
    d.ui.onSessionEvent({kind:"say",handle:"claude",provider:"claude",runId:"r1",draft:true,text:"hidden draft"});
    const line='The upgrade passed. Codex, what about rollback?\n{"nextSpeaker":"codex","kind":"question"}';
    d.answer(1,line);d.answer(1,line);
    assert.deepEqual(d.calls.map(c=>[c.handle,c.intent]),[["claude","conversation"],["codex","conversation"]]);
    const prompt=d.calls[1]!.text;
    assert.ok(prompt.includes(d.replies()[0]!.id));assert.match(prompt,/replyToMessageId/);
    assert.match(prompt,/what about rollback/);assert.doesNotMatch(prompt,/hidden draft/);
    d.answer(2,'Rollback failed. Hold the release.\n{"kind":"decision"}');
    d.play();d.play();
    if(voice)d.ui.voice({mode:"off"});else d.connect();
    d.ask("Claude and Codex, what did we decide?");
    for(const c of d.calls.slice(2))assert.match(c.text,/Rollback failed/);
    assert.deepEqual(d.replies().map(r=>r.text),[line.split("\n")[0],"Rollback failed. Hold the release."]);
    assert.equal(d.calls.length,4);
  });
  test(`8C ${mode} correction supersedes a stale reply, allows silence and ends on resolution`,t=>{
    const d=discussion(voice);t.after(()=>d.ui.close());
    d.ask("Claude and Codex, is version one ready?");
    d.ask("Claude and Codex, correction: version two. Is that ready?");
    assert.equal(d.calls.length,4);assert.match(d.calls[2]!.text,/supersedesMessageId/);
    d.answer(1,"Stale answer.");d.answer(2,"Late.\n@opencode");
    d.answer(3,'{"kind":"pass"}');
    d.answer(4,'Version two passed.\n{"kind":"resolved"}');
    d.play();
    assert.deepEqual(d.replies().map(r=>r.text),["Version two passed."]);
    d.ask("Claude and Codex, how about shipping?");
    d.answer(5,'Already shipped.\n{"kind":"resolved"}');d.answer(6,"Maybe later.");
    assert.equal(d.calls.length,6);assert.equal(d.replies().length,2);
    assert.deepEqual(d.stops,["conversation-1","conversation-2","conversation-6"]);
  });
  test(`8C ${mode} duplicate contributions, expired peers and replay stay quiet`,t=>{
    t.mock.timers.enable({apis:["setTimeout","Date"]});
    const d=discussion(voice);t.after(()=>d.ui.close());
    d.ask("Claude and Codex, any blockers?");
    d.answer(1,"The build failed.");d.answer(2,"The build failed!");d.play();
    assert.equal(d.replies().length,1);
    d.ask("Claude, why?");d.answer(3,"Codex, what failed?");d.play();
    t.mock.timers.tick(31000);d.answer(4,"Late.");d.answer(4,"Late.");
    assert.equal(d.replies().length,2);assert.equal(d.ui.snapshot().voice?.thinking,undefined);
    d.ask("Claude, are you there?");d.answer(5,"Yes.");
    assert.equal(d.replies().at(-1)?.text,"Yes.");assert.equal(d.calls.length,5);
  });
}

test("8B real call disconnect stops mic, current and prepared audio and rejects stale reconnect frames",async()=>{
  const d=workingCall("huddle"),saved=new Map<string,PropertyDescriptor|undefined>();
  let stopped=0,closed=0,started=0,workers=0;
  const wait=()=>new Promise(resolve=>setImmediate(resolve)),late:((value:ArrayBuffer)=>void)[]=[];
  const node={connect:()=>node,disconnect(){},frequency:{},start(){},stop(){},
    gain:{cancelScheduledValues(){},setValueAtTime:()=>node.gain,linearRampToValueAtTime:()=>node.gain}};
  const connect=()=>startCall("huddle",["claude","codex"],async(name,args)=>{
    if(name==="voice_control")return d.ui.voice(args!.body as Record<string,unknown>);
    if(args?.text==="Next.")return new Promise<ArrayBuffer>(resolve=>late.push(resolve));
    return new Int16Array([1200]).buffer;
  },async()=>assert.fail("unexpected transcript"),()=>{});
  try{
    for(const [key,value] of Object.entries({window:globalThis,
      Worker:class{onmessage!:(e:unknown)=>void;constructor(){workers++;}postMessage(){this.onmessage({data:{ready:true}});}terminate(){workers--;}},
      AudioWorkletNode:class{port={postMessage(){}};connect(){}disconnect(){}},
      navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop(){stopped++;}}]})}},
      AudioContext:class{currentTime=0;audioWorklet={addModule:async()=>{}};async resume(){}async close(){closed++;}
        createBufferSource=()=>({...node,start(){started++;}});createBuffer=()=>({duration:1,getChannelData:()=>new Float32Array(1)});
        createGain=()=>node;createMediaStreamSource=()=>node;createOscillator=()=>node;}})){
      saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,configurable:true});
    }
    connect();await wait();d.type("Claude and Codex, say hello");
    d.result(2,"Hello.");d.result(3,"Next.");
    const prior=d.ui.snapshot().voice!;
    syncVoice(prior);await wait();assert.deepEqual([started,late.length],[1,1]);
    disconnectVoice();late[0]!(new Int16Array([1200]).buffer);await wait();
    assert.deepEqual([stopped,workers,started],[1,0,1]);
    connect();syncVoice(prior);await wait();syncVoice(prior);await wait();
    assert.equal(started,1,"the old room was replayed in the new call");
    assert.equal(closed,1);
    assert.equal(d.ui.voice({mode:"off",callId:prior.callId}),false);
    assert.ok(d.ui.snapshot().voice);
    disconnectVoice();connect();disconnectVoice();await wait();
    assert.equal(workers,0,"a call closed during audio.resume must not create workers");
  }finally{
    disconnectVoice();d.ui.close();
    for(const [key,v] of saved)if(v)Object.defineProperty(globalThis,key,v);else Reflect.deleteProperty(globalThis,key);
  }
});

for(const mode of ["solo","huddle"] as const){
  for(const late of [false,true]){
    test(`8B ${mode} hang-up ${late?"before":"after"} receipt keeps work and reports one silent result`,async t=>{
      const d=workingCall(mode,late);t.after(()=>d.ui.close());
      if(!late)d.ui.stageProgress("T1",true);
      assert.equal(d.ui.voice({mode:"off"}),true);
      if(late)await d.accept();
      assert.deepEqual(d.canceled,[]);
      d.result(1,"Opened.");d.result(1,"Opened.");
      d.ui.onSessionEvent({kind:"say",handle:"claude",provider:"claude",runId:"1",text:"Opened."});
      assert.equal(d.ui.snapshot().voice,undefined);
      assert.equal(d.ui.snapshot().thread.filter(e=>e.text==="Opened.").length,1);
      assert.equal(d.calls.length,1);
    });
  }
  test(`8B ${mode} Stop before receipt cancels only the accepted job once`,async t=>{
    const d=workingCall(mode,true);t.after(()=>d.ui.close());
    assert.equal(d.say("Stop."),"handled");
    d.ui.voice({mode:"off"});await d.accept();
    assert.deepEqual(d.canceled,["T1"]);
  });
}

for(const via of ["voice","split","typed","prefix"]){
  test(`8B ${via} side question reaches only Codex and preserves Claude's work`,async t=>{
    const d=workingCall("huddle");t.after(()=>d.ui.close());await d.accept();
    d.ui.stageProgress("T1",true);
    if(via==="typed")d.type("@codex How would you explain a tab?");
    else if(via==="split"){
      assert.equal(d.say("Codecs."),"handled");
      assert.equal(d.calls.length,1);
      assert.equal(d.say("How would you explain a tab?"),"handled");
    }else assert.equal(d.say((via==="prefix"?"No, no, no. Okay, codecs":"Codex")+", how would you explain a tab?"),"handled");
    assert.deepEqual(d.calls.map(c=>[c.handle,c.intent]),[["claude","work"],["codex","conversation"]]);
    assert.doesNotMatch(d.calls[1]!.text,/use m9r_spatial_overlay/i);
    d.result(2,"A page inside the browser.");
    assert.equal(d.ui.snapshot().voice?.turn?.agent,"codex");
    d.result(1,"Opened.");
    assert.equal(d.ui.snapshot().voice?.turn?.agent,"codex");
    assert.equal(d.ui.snapshot().thread.filter(e=>e.text==="Opened.").length,1);
    assert.deepEqual(d.canceled,[]);
  });
}

for(const prefix of ["All right, Claude and Codex,","So, Claude and Codecs,","Hey, can you guys tell me"])
  test("8D.1 routing keeps both reviewers available during OpenCode work: "+prefix,async t=>{
    const d=director("OpenCode, create a new note called M9R call test.");t.after(()=>d.ui.close());
    await d.accept();d.ui.stageProgress("T1",true);
    d.say("So I heard Claude and Codex talking.");
    assert.equal(d.calls.length,1);
    assert.equal(d.say(prefix+" what could go wrong on Friday?"),"handled");
    assert.deepEqual(d.deliveries.map(c=>[c.handle,c.intent]),[["opencode","work"],["claude","conversation"],["codex","conversation"]]);
    assert.deepEqual(d.canceled,[]);
    d.say("Stop.");assert.deepEqual(d.canceled.filter(id=>id==="T1"),["T1"]);
  });

test("8D.1 context shows a busy huddle peer without disclosing private work or leaking into a new call",async t=>{
  const d=director("OpenCode, create a note named private-example.");t.after(()=>d.ui.close());
  await d.accept();d.ui.stageProgress("T1",true);d.say("Claude, who's still working?");
  const prompt=d.deliveries[1]!.text;
  assert.match(prompt,/"workingPeer":"opencode"/);
  assert.doesNotMatch(prompt,/private-example|T1/);
  d.ui.voice({mode:"off"});d.connect();d.say("Claude, who's still working?");
  assert.doesNotMatch(d.deliveries.at(-1)!.text,/workingPeer|private-example/);
  assert.deepEqual(d.canceled.filter(id=>id==="T1"),[]);
});

test("8D.1 context preserves an earlier owner correction across short follow-ups in voice and Notch",t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  for(const question of ["Correction, only 41 passed rollback.","What about Friday?","Who tested it?"]){
    d.ask("Claude, "+question);d.answer(d.calls.length,"I'll need to check.");d.play();
  }
  d.ui.voice({mode:"off"});d.ask("@claude Which build passed?");
  assert.match(d.calls.at(-1)!.text,/only 41 passed rollback/);
});

test("11A live context needs no work item, while direct edits take one delivery",t=>{
  for(const message of ["Claude, we have a minute for a school science demo.","Claude, ch- The audience is now astronauts, not kids."]){
    const d=discussion(true);t.after(()=>d.ui.close());
    d.ask(message);
    assert.equal(d.calls[0]?.intent,"conversation",message);
    d.answer(1,"Understood.");d.play();
    d.ask("Claude, please draw a smile beside the title.");
    assert.deepEqual(d.calls.map(c=>c.intent),["conversation","work"]);
    assert.match(d.calls[1]!.text,/draw a smile/);
  }
});
test("12 addressed huddle corrections reach peers before the answer, without sharing private chat or crossing calls",t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  const say=(text:string)=>d.ui.handleExtensionMessage({type:"ui-command",requestId:"voice-"+crypto.randomUUID(),text,context:{}});
  d.ask("@claude What about private-example?");d.answer(1,"Only here.");d.play();
  say("Claude, change of plan. The audience is now botanists, not pilots. What changes?");
  say("Codex, who is our audience?");
  assert.equal(d.calls[2]?.handle,"codex");
  assert.match(d.calls[2]!.text,/botanists/);
  assert.doesNotMatch(d.calls[2]!.text,/private-example/);
  d.ui.voice({mode:"off"});d.connect();
  say("Codex, what's next?");
  assert.doesNotMatch(d.calls.at(-1)!.text,/botanists/);
});

test("Cut 10 replay: both audible question requests stay on the conversation floor",t=>{
  for(const [from,to,ask] of [["Codex","Claude","a question about what we should write on the board."],["Claude","Codex","one specific question about the rocket demo."]] as const){
    const d=discussion(true);t.after(()=>d.ui.close());
    d.ask(from+", ask "+to+" "+ask);
    assert.equal(d.calls[0]?.intent,"conversation");
    assert.match(d.calls[0]!.text,/ask .* directly/i);
    d.answer(1,to+", should we show thrust?");
    assert.match(d.calls[1]!.text,/should we show thrust/);
    assert.doesNotMatch(d.calls[1]!.text,/ask (Claude|Codex) (a|one) /i);
    assert.deepEqual(d.calls.map(c=>[c.handle,c.intent]),[[from.toLowerCase(),"conversation"],[to.toLowerCase(),"conversation"]]);
    d.answer(2,"Yes, draw a diagram.");d.play();d.play();
    assert.equal(d.calls.length,2);
    d.ask(from+", ask "+to+" to open Notepad.");
    assert.equal(d.calls[2]?.intent,"work");
  }
});
test("10C named stop targets the first parallel job while the second can still finish",async t=>{
  const d=director("Codex, open Maps. Claude, open Notepad.");t.after(()=>d.ui.close());await d.accept();
  d.say("Codex, cancel that.");
  assert.deepEqual(d.canceled,["T1"]);
  d.finish("Canceled work must stay silent.","codex",1);
  assert.equal(d.ui.snapshot().voice?.turn,undefined);
  assert.equal(d.finish("Itinerary ready.","claude",2)?.text,"Itinerary ready.");
});
test("10C a busy peer answers over audio and both work results survive the aside",async t=>{
  const d=callRig(t,false,400,true);d.start();await d.tick();
  d.ask("Codex, open Maps. Claude, open Notepad.");
  await d.tick();
  d.answer(2,"Codex, is the museum nearby?");
  assert.deepEqual(d.calls.map(c=>[c.handle,c.intent]),[["codex","work"],["claude","work"],["codex","conversation"]]);
  assert.match(d.calls[2]!.text,/museum nearby/);
  d.sync();await d.tick();
  d.answer(3,"It's five minutes away.");
  d.answer(1,"The route is open.");
  for(let i=0;i<40;i++){d.sync();await d.tick(250);}
  assert.equal(d.synth.filter(line=>line&&line!=="Ready.").join(" "),"Codex, is the museum nearby? It's five minutes away. The route is open.");
  assert.equal(d.commands.filter(x=>x.release&&!x.failed).length,3);
  assert.ok(d.starts.length>=3);
  assert.deepEqual(d.cancellations,[]);
});
test("10C T1234 both parallel results stay audible across a side question and never replay",async t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  d.ask("Claude, open Notepad.");d.ask("Codex, open Maps.");d.ask("Claude, what is the budget?");
  await new Promise(r=>setImmediate(r));
  d.answer(3,"Eight hundred dollars.");d.answer(1,"Itinerary ready.");d.answer(2,"Map ready.");
  for(const text of ["Eight hundred dollars.","Itinerary ready.","Map ready."]){
    assert.equal(d.ui.snapshot().voice?.turn?.text,text);d.play();
  }
  d.answer(1,"Itinerary ready.");assert.equal(d.ui.snapshot().voice?.turn,undefined);
  assert.deepEqual(d.stops,[]);
});
test("8B an aside preserves the exact owner for a correction then Stop",async t=>{
  const d=workingCall("huddle");t.after(()=>d.ui.close());await d.accept();
  d.say("Codex, why is it blue?");assert.equal(d.calls[1]?.handle,"codex");
  // A rejected tool attempt from a reply-only session cannot acquire the owner's controls.
  d.ui.onSessionEvent({kind:"tool",handle:"codex",provider:"codex",name:"m9r_stage_app",sourceTaskId:"T2",acknowledgement:"Looking."});
  d.result(2,"Scattering.");
  assert.equal(d.say("No, the latest one."),"handled");await d.accept(3);
  assert.equal(d.calls[2]?.intent,"steer");assert.equal(d.calls[2]?.expectedTaskId,"T1");
  assert.equal(d.calls[2]?.handle,"claude");
  assert.equal(d.say("Stop."),"handled");
  assert.deepEqual(d.canceled,["T3"]);
});

test("12H a conversational plan change keeps the same speaker's desktop work alive",async t=>{
  const d=workingCall("huddle");t.after(()=>d.ui.close());await d.accept();
  d.say("Claude, change of plan. The audience is now astronauts, not kids. Give me your revised opening line.");
  assert.deepEqual(d.canceled,[]);
  assert.equal(d.calls[1]?.intent,"conversation");
  assert.equal(d.calls[1]?.handle,"claude");
  d.say("Claude, change of plan. Open the calendar.");
  assert.equal(d.calls.at(-1)?.intent,"work");
});

test("12B an addressed mid-task question after a short lead-in survives ambient filtering",async t=>{
  const d=workingCall("huddle");t.after(()=>d.ui.close());await d.accept();
  d.say("Quick question, what did Codex say?");
  assert.equal(d.calls.length,1);
  d.say("Quick question Codex can you explain thrust in five words?");
  assert.equal(d.calls[1]?.handle,"codex");
  assert.equal(d.calls[1]?.intent,"conversation");
  assert.deepEqual(d.canceled,[]);
});

test("8B ambient speech and local reflex never turn into a side request",async t=>{
  const d=workingCall("huddle");t.after(()=>d.ui.close());await d.accept();
  for(const text of ["background noise","What did Codex say?","Actually, why is it blue?","And why is it blue?","Skip the ad."])assert.equal(d.say(text),"handled");
  assert.deepEqual(d.local,["skip ad"]);assert.equal(d.calls.length,1);
  assert.equal(d.logs.filter(x=>x.event==="speech_ignored"&&x.reason==="unaddressed"&&!x.text).length,4);
  assert.deepEqual(d.canceled,[]);
});

test("8B a spoken alias without a comma still carries explicit owner work",t=>{
  const d=workingCall("huddle");t.after(()=>d.ui.close());
  d.say("Codecs open Notepad");
  assert.equal(d.calls[1]?.intent,"work");assert.equal(d.calls[1]?.handle,"codex");assert.deepEqual(d.canceled,[]);
});

test("8B reconnect cannot speak a prior task while the new receipt is outstanding",async t=>{
  const d=workingCall("solo",true);t.after(()=>d.ui.close());
  d.connect();d.type("Claude, hello");
  d.result(1,"Old work.");
  assert.equal(d.ui.snapshot().voice?.turn,undefined);
  d.result(2,"New answer.");
  await d.accept(2);await d.accept(1);
  assert.equal(d.ui.snapshot().voice?.turn?.text,"New answer.");
  assert.deepEqual(d.canceled,[]);
});

for(const reason of ["failed","rejected","close"]){
  test(`8B acknowledgement ${reason} releases playback without stopping the task`,async()=>{
    const d=workingCall("huddle");await d.accept();
    d.ui.onSessionEvent({kind:"tool",name:"m9r_computer_action",sourceTaskId:"T1",handle:"claude",provider:"claude",acknowledgement:"Opening it."});
    const id=d.ui.snapshot().voice!.turn!.id;
    if(reason!=="close"){
      assert.ok(d.ui.voice({release:id,[reason]:true}));
      assert.equal(d.ui.snapshot().voice?.turn,undefined);
    }
    d.ui.close();
    assert.equal(d.ui.snapshot().voice,undefined);
    assert.deepEqual(d.canceled,[]);
  });
}

test("T1120 holds Codex at speech onset across a 4800ms follow-up", t=>{
  t.mock.timers.enable({apis:["Date","setTimeout"]});
  const d=director("Codex.");
  try{
    t.mock.timers.tick(569); d.ui.voice({user:true});
    const text="Go to YouTube, search Strawberry Park, and play their latest video.";
    t.mock.timers.tick(4875);d.ui.voice({user:false,transcript:text});
    d.ui.handleExtensionMessage({type:"ui-command",text,context:{},recipients:["claude","codex","opencode"]});
    assert.deepEqual(d.calls,["codex"]);
  }finally{d.ui.close();}
});

test("T1119 standalone Codex keeps the next utterance for 3.5s across barge-in", t=>{
  t.mock.timers.enable({apis:["Date","setTimeout"]});
  for(const [first,gap,next,who] of [["Codex.",1500,"Gorut YouTube.","codex"],["OpenCode.",1500,"Gorut YouTube.","opencode"],
    ["Codex.",4000,"Gorut YouTube.",undefined],["Codex.",1000,"OpenCode, go.","opencode"]] as const){
    const d=director(first);
    try{
      assert.deepEqual(d.calls,[]);
      t.mock.timers.tick(gap);d.ui.voice({user:true});
      const say=(text:string)=>d.ui.handleExtensionMessage({type:"ui-command",text,context:{},recipients:["claude","codex","opencode"]});
      say(next);assert.deepEqual(d.calls,who?[who]:[]);
      say("Next.");assert.deepEqual(d.calls,who?[who,who]:[]);
    }finally{d.ui.close();}
  }
});

test("10A noisy and trailing direct address reach Codex exactly once, mentions stay context",t=>{
  for(const text of ["İleriye satın. Codex, open Google Maps in Chrome.",
    "Aaau. Okay, thank you. Okay, uh, Codex, can you now open a new tab, navigate to YouTube?",
    "Can you open the map, Codex?"]){
    const d=director(text);t.after(()=>d.ui.close());
    assert.deepEqual(d.calls,["codex"]);
    assert.equal(d.deliveries[0]?.intent,"work");
    d.say("Claude, what do you think of Codex's plan?");
    assert.deepEqual(d.calls,["codex","claude"]);
  }
});
test("10A distinguish a spoken mention from a mid-clause vocative",async()=>{
  const {address}=await import("../src/lib/native/conversation-reply");
  const names=(text:string)=>address(text,["codex","claude"]).names;
  assert.deepEqual(names("Codex was saying something interesting."),[]);
  assert.deepEqual(names("Thanks for that, Codex, can you open the map?"),["codex"]);
  assert.deepEqual(names("Claude, can you tell Codex to check?"),["claude"]);
  assert.deepEqual(names("Tell me about Codex, please."),[]);
});
test("11A a discussion opener and an unassigned correction start one reply, never a desktop job",t=>{
  for(const text of ["Start a conversation","Instead, use the other option"]){
    const d=director(text,["codex","claude"]);t.after(()=>d.ui.close());
    assert.deepEqual(d.deliveries.map(c=>[c.handle,c.intent]),[["codex","conversation"]],text);
  }
});
test("unassigned huddle work goes to one lead without broadcasting",t=>{
  const d=director("Open the map",["claude","codex"]);t.after(()=>d.ui.close());
  assert.deepEqual(d.calls,["claude"]);
});
test("bounded spoken prefixes route codecs without recruiting incidental mentions",()=>{
  for(const [text,recipient] of [["No, no, no, don't worry about that. Okay, codecs, open Gemini then open code.","codex"],
    ["Okay, Code X, go.","codex"],["What do you think of codecs?","claude"],["No, no, no, no, Codex",undefined]] as const){
    const d=director(text);
    try{assert.deepEqual(d.calls,recipient?[recipient]:[]);}finally{d.ui.close();}
  }
});

test("huddle stops after the requested replies without rotating through the room", t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  for(const [text,expected] of [
    ["Hello",["claude"]],
    ["Claude, hello",["claude"]],
    ["Cloud and Codex, say hi",["claude","codex"]],
    ["Claude, Codex and Open Code, say hi",["claude","codex","opencode"]],
  ] as const){
    const d=director(text);
    try{
      for(const agent of expected){
        assert.equal(d.ui.snapshot().voice?.thinking,agent);
        const turn=d.finish("Hello from "+agent+"!")!;
        assert.ok(d.ui.voice({release:turn.id}));
      }
      t.mock.timers.tick(61000);
      assert.deepEqual(d.calls,expected);
      assert.equal(d.ui.snapshot().voice?.thinking,undefined);
      assert.equal(d.ui.snapshot().voice?.activeSpeaker,null);
      assert.ok(!d.logs.some(l=>l.event==="timeout"));
    }finally{d.ui.close();}
  }
});

test("director scopes Cloud and Codex and caps explicitly named handoffs at four passes",()=>{
  const d=director("Cloud and Codex, talk");
  try{
    for(let i=0;i<5;i++){
      assert.equal(d.calls[i],i%2?"codex":"claude");
      const turn=d.finish("Finding "+i+". "+(i%2?"Your turn, Claude":"Your turn, Codex"))!;
      assert.equal(turn.voiceId,i%2?"david":"zira");
      assert.ok(d.ui.voice({release:turn.id}));
    }
    assert.equal(d.calls.length,5);
    assert.equal(d.ui.snapshot().voice?.activeSpeaker,null);
    assert.ok(!d.calls.includes("opencode"));
  }finally{d.ui.close();}
});

test("director honors explicit peer requests and STT boundaries without implicit rotation",()=>{
  const d=director("Let's play",["claude","opencode","codex"]);
  try{
    for(const line of ["I'm in. Codex, what do you think?","Go ahead @Claude!","Next up, code x.", "Your turn, Open Code.","End."]){
      d.ui.voice({release:d.finish(line)!.id});
    }
    assert.deepEqual(d.calls,["claude","codex","claude","codex","opencode"]);
    d.ui.handleExtensionMessage({type:"ui-command",text:"OpenCode and Claude and Codex, talk",context:{}});
    for(const line of ["Hey Clawed, ready?","Over to Kodex.","cloudy codexical"])d.ui.voice({release:d.finish(line)!.id});
    assert.deepEqual(d.calls.slice(5),["opencode","claude","codex"]);
  }finally{d.ui.close();}
});

test("director rejects unknown or blank identities and logs redacted lifecycle",()=>{
  const d=director("Claude and Kodex, discuss secret-value");
  try{
    for(const agent of ["","unknown","constructor"])assert.equal(d.finish("hello",agent),undefined);
    const turn=d.finish("secret-value. Your turn!")!;
    d.ui.voice({release:turn.id});
    d.ui.voice({user:true});
    for(const event of ["call_start","user_utterance","director_route","turn_queued","floor_release","barge_in","identity_rejected"])
      assert.ok(d.logs.some(l=>l.event===event),event);
    assert.equal(d.logs.filter(l=>l.event==="identity_rejected").length,3);
    assert.ok(!JSON.stringify(d.logs).includes("secret-value"));
    assert.equal(d.logs.find(l=>l.event==="turn_queued")?.taskId,"T1");
  }finally{d.ui.close();}
});

test("failed playback withdraws the queued handoff and cancels speculation",async()=>{
  const d=director("Claude and Codex");
  try{
    const first=d.finish("Hello")!;
    d.finish("Your turn, Claude.");
    assert.ok(d.ui.voice({release:first.id,failed:true}));
    assert.equal(d.ui.snapshot().voice?.activeSpeaker,null);
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(d.calls,["claude","codex"]);
  }finally{d.ui.close();}
});

test("director times out stalled playback and pending generation without closing the call",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const d=director("Cloud and Kodex, talk");
  try{
    const first=d.finish("Hello")!;
    const second=d.finish("Your turn, Claude.");
    await new Promise(resolve=>setImmediate(resolve));
    t.mock.timers.tick(30000);
    assert.equal(d.ui.snapshot().voice?.activeSpeaker,null);
    assert.equal(d.ui.voice({release:first.id}),false);
    assert.equal(second?.id,first.id);
    t.mock.timers.tick(30000);
    t.mock.timers.tick(30000);
    assert.deepEqual(d.calls,["claude","codex"]);
    assert.equal(d.ui.snapshot().voice?.activeSpeaker,null);
    assert.equal(d.logs.filter(l=>l.event==="timeout").length,1);
  }finally{d.ui.close();}
});

test("Pill rejects blank, unknown and mismatched voices before synthesis",async()=>{
  const {playbackVoice}=await import("../pill/src/core/live-call.ts");
  assert.equal(playbackVoice("claude","zira"),"zira");
  assert.equal(playbackVoice("codex","david"),"david");
  assert.equal(playbackVoice("opencode","bm_george"),"bm_george");
  for(const agent of [""," ",undefined,"unknown","toString","codex"])
    assert.equal(playbackVoice(agent,"zira"),undefined);
});

test("idle speech is not a barge-in and an invalid call identity is logged",()=>{
  const d=director("Cloud and Kodex, talk");
  try{
    d.ui.voice({user:true});
    d.ui.voice({user:false});
    d.ui.voice({user:true});
    assert.equal(d.logs.filter(l=>l.event==="barge_in").length,1);
    assert.equal(d.ui.voice({mode:"solo",members:[""]}),false);
    assert.ok(d.logs.some(l=>l.event==="identity_rejected"&&l.agentId===""));
  }finally{d.ui.close();}
});

test("an incidental peer name grants no turn and no second answer after 65 seconds",t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  for(const [text,line] of [["Claude, what did Codex build?","Codex built the UI."],["Hello","I agree with @codex."],["Hello","Codex is ready."]]){
    const d=director(text!);
    try{
      d.ui.voice({release:d.finish(line!)!.id});
      t.mock.timers.tick(65000);
      assert.deepEqual(d.calls,["claude"]);
      assert.equal(d.ui.snapshot().voice?.activeSpeaker,null);
      assert.ok(!d.logs.some(e=>e.event==="timeout"));
    }finally{d.ui.close();}
  }
});
test("three independent greetings expose one audio successor and never repeat",()=>{
  const d=director("Claude, Codex and Open Code, say hi");
  try{
    const first=d.finish("Hello")!;
    d.finish("Hi there!");
    assert.deepEqual(d.calls,["claude","codex","opencode"]);
    d.finish("Good morning.");
    assert.deepEqual(d.ui.snapshot().voice?.floorQueue,["codex"]);
    d.ui.voice({release:first.id});
    assert.equal(d.ui.snapshot().voice?.upcoming?.agent,"opencode");
    d.ui.voice({release:d.ui.snapshot().voice!.turn!.id});
    d.ui.voice({release:d.ui.snapshot().voice!.turn!.id});
    assert.equal(d.calls.length,3);
  }finally{d.ui.close();}
});
test("named peer question gets one answer, a courtesy question does not restart the chain",()=>{
  const d=director("Hello");
  try{
    d.ui.voice({release:d.finish("Codex, what did you pick?")!.id});
    d.ui.voice({release:d.finish("Paper. Claude, how about you?")!.id});
    assert.deepEqual(d.calls,["claude","codex"]);
  }finally{d.ui.close();}
});

test("pause clears a pending handoff immediately and late results stay silent",async()=>{
  const d=director("Claude and Codex, talk");
  try{
    d.finish("Hello");
    await new Promise(resolve=>setImmediate(resolve));
    d.ui.handleExtensionMessage({type:"ui-stop",agent:"claude"});
    assert.equal(d.ui.snapshot().voice?.activeSpeaker,null);
    assert.equal(d.ui.snapshot().voice?.thinking,undefined);
    assert.equal(d.finish("Late answer","codex"),undefined);
    assert.deepEqual(d.canceled,["T2"]);
  }finally{d.ui.close();}
});
test("a failed result before its delivery receipt clears only that speaker",async()=>{
  const d=director("Claude and Codex",["claude","codex"],undefined,true);
  try{
    d.ui.onSessionEvent({kind:"result",handle:"claude",provider:"claude",text:"",isError:true,sourceTaskId:"T1"});
    await d.accept(1);
    assert.equal(d.ui.snapshot().voice?.thinking,"codex");
    await d.accept(2);
    assert.equal(d.finish("Still here.")?.agent,"codex");
  }finally{d.ui.close();}
});

test("8D.1 tokens recover a transient Scribe failure once and reject permanent errors",async t=>{
  const service=await import("../src/lib/native/eleven-voice.ts");
  const statuses=[503,200,401,503,503,200];
  const request=t.mock.method(globalThis,"fetch",async()=>Response.json({token:"sample"},{status:statuses.shift()!}));
  const token=(kind:string)=>service.voiceToken("test",kind);
  assert.equal(await token("realtime_scribe"),"sample");
  assert.equal(request.mock.callCount(),2);
  assert.equal(await token("realtime_scribe"),"");
  assert.equal(request.mock.callCount(),3);
  assert.equal(await token("ttd_websocket"),"");
  assert.equal(await token("unknown"),"");
  assert.equal(request.mock.callCount(),5);
  assert.equal(await token("ttd_websocket"),"sample");
});

test("ElevenLabs is disabled in automated runs even with credentials",async()=>{
  const {elevenVoice}=await import("../src/lib/native/eleven-voice.ts");
  const env={NODE_ENV:"test" as const,ELEVENLABS_API_KEY:"fake",M9R_VOICE_CLAUDE:"fake"};
  assert.equal(elevenVoice(env),undefined);
  assert.equal("ELEVENLABS_API_KEY" in env,false);
});

test("typed Notch commands route through the floor and queue an audible turn",()=>{
  const d=director("Codex, hello");
  try{assert.deepEqual(d.calls,["codex"]);assert.equal(d.finish("Hey!")?.voiceId,"david");}
  finally{d.ui.close();}
});

test("Flash streams PCM before final, ignores late chunks on barge-in and Scribe commits live mic frames",async()=>{
  const {streamVoice,scribe}=await import("../pill/src/core/eleven.ts");
  sockets.length=0;
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const saved=Object.getOwnPropertyDescriptor(globalThis,"WebSocket")!;
  Object.defineProperty(globalThis,"WebSocket",{configurable:true,value:Socket});
  try{
    const pcm:number[]=[];
    const token=async()=>"fake";
    const abort=new AbortController();
    const playing=streamVoice(token,"testVoice","Hello.",abort.signal,b=>pcm.push(...b));
    await tick();
    const a=sockets[0]!;
    assert.match(a.url,/testVoice\/stream-input\?model_id=eleven_flash_v2_5&output_format=pcm_24000/);
    assert.equal(a.sent[1]?.text,"Hello. ");
    a.emit({audio:"AEA="});
    assert.deepEqual(pcm,[.5]);
    abort.abort();assert.ok(a.closed);a.emit({audio:"AEA="});await playing;
    assert.deepEqual(pcm,[.5]);
    let prepared=0;const mic=scribe(token,()=>{prepared++;},["claude","private name","codex","claude"]);
    mic.push(new Float32Array(512).fill(.25));
    await tick();
    const s=sockets[1]!;
    assert.match(s.url,/scribe_v2_realtime/);
    assert.equal(s.sent[0]?.message_type,"input_audio_chunk");
    assert.equal(s.sent[0]?.previous_text,"Participants: Claude, Codex.");
    assert.equal(Buffer.from(String(s.sent[0]?.audio_base_64),"base64").readInt16LE(),8191);
    s.emit({message_type:"partial_transcript",text:"wrong"});
    assert.equal(prepared,0);
    for(const text of ["go to YouTube","go to YouTube now"])s.emit({message_type:"partial_transcript",text});
    assert.equal(prepared,1);
    const final=mic.finish();
    assert.equal(s.sent.at(-1)?.commit,true);
    assert.equal(s.sent.at(-1)?.previous_text,undefined);
    s.emit({message_type:"committed_transcript",text:"Codex"});
    assert.equal(await final,"Codex");assert.ok(!s.closed);mic.close();assert.ok(s.closed);
    const fail=scribe(token);await tick();sockets[2]!.emit({message_type:"quota_exceeded"});
    assert.equal(await fail.finish(),undefined);
    const bad=streamVoice(token,"voice","Hi",new AbortController().signal,()=>assert.fail());
    await tick();sockets[3]!.emit({error:"rate_limit"});
    assert.equal(await bad,false);
  }finally{Object.defineProperty(globalThis,"WebSocket",saved);}
});

test("Unified voice turns enable overlay work, speak a clean acknowledgement and leave the task running",async()=>{
 const d=director("Claude, could you draw on my wallpaper?");
 try{
  await new Promise(r=>setImmediate(r));
  assert.match(d.prompts[0]!,/m9r_spatial_overlay/);
  d.ui.onSessionEvent({kind:"say",handle:"claude",provider:"claude",runId:"R",text:'Drawing now. m9r_spatial_overlay({"action":"draw"})'});
  d.ui.onSessionEvent({kind:"tool",handle:"claude",provider:"claude",runId:"R",name:"m9r_spatial_overlay",sourceTaskId:"T1"});
  const turn=d.ui.snapshot().voice?.turn;
  assert.equal(turn?.text,"Drawing now.");
  d.ui.voice({release:turn!.id});
  assert.equal(d.finish("Done.")?.text,"Done.");
  assert.deepEqual(d.canceled,[]);
 }finally{d.ui.close();}
});

test("T1100 desktop work survives ambient voice and still accepts typed preemption",async()=>{
  const d=director("Claude, open YouTube");
  try{
    await new Promise(r=>setImmediate(r));
    d.ui.stageProgress("T1",true);
    d.ui.voice({user:true});d.ui.voice({user:false});
    assert.deepEqual(d.canceled,[]);
    assert.equal(d.ui.snapshot().voice?.thinking,"claude");
    d.ui.handleExtensionMessage({type:"ui-command",text:"Claude, change topic",context:{}});
    assert.deepEqual(d.canceled,["T1"]);
  }finally{d.ui.close();}
});

test("T1100 only explicit committed stop cancels desktop work",async()=>{
  const d=director("Claude, open YouTube");
  try{
    await new Promise(r=>setImmediate(r));
    d.ui.stageProgress("T1",true);
    for(const transcript of ["background noise","Stop."]){
      d.ui.voice({user:true});
      assert.equal(d.ui.voice({user:false,transcript}),"handled");
      assert.deepEqual(d.canceled,transcript==="Stop."?["T1"]:[]);
    }
  }finally{d.ui.close();}
});

test("ElevenLabs resolves three distinct account voices and honors explicit picks",async()=>{
  const {resolveVoices}=await import("../src/lib/native/eleven-voice.ts");
  const list=["a","b","c"].map(voice_id=>({voice_id}));
  assert.deepEqual(resolveVoices(list,{claude:"bad",codex:"a",opencode:"a"}),{claude:"b",codex:"a",opencode:"c"});
});

test("voice generation follows matching tool progress and still expires after real inactivity",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const d=director("Claude, open YouTube");
  try{
    await new Promise(r=>setImmediate(r));
    const tool=(sourceTaskId:string)=>d.ui.onSessionEvent({kind:"tool",name:"m9r_computer_action",handle:"claude",provider:"claude",sourceTaskId});
    t.mock.timers.tick(25000);tool("T1");t.mock.timers.tick(24000);
    assert.deepEqual(d.canceled,[]);
    d.ui.stageProgress("T1",true);t.mock.timers.tick(40000);d.ui.stageProgress("T1",false);
    assert.deepEqual(d.canceled,[]);
    t.mock.timers.tick(25000);tool("T99");t.mock.timers.tick(5001);
    assert.deepEqual(d.canceled,["T1"]);
  }finally{d.ui.close();}
});

test("Cut9 parallel named assignments keep independent work and shared context",t=>{
  const d=director("I'm thinking of going to Tokyo for three days. Codex, open Google Maps and pull up Shibuya Crossing. Claude, open Notepad and start putting together a three-day itinerary for me.");
  t.after(()=>d.ui.close());
  assert.deepEqual(d.calls,["codex","claude"]);
  assert.equal(new Set(d.deliveries.map(x=>x.requestId)).size,2);
  for(const [i,p] of d.prompts.entries()){
    assert.equal(d.deliveries[i]?.intent,"work");
    const request=p.split("Room (")[0]!;
    assert.match(request,/Tokyo/);
    assert.doesNotMatch(request,i?/open Google Maps/:/open Notepad/);
  }
  d.say("How would you explain what Codex, open Chrome means?");
  assert.equal(d.deliveries.filter(x=>x.intent==="work").length,2);
});
test("Cut9 redirecting one parallel assignment preserves its teammate",async t=>{
  const d=director("Codex, open Maps. Claude, open Notepad.");
  t.after(()=>d.ui.close());
  await new Promise<void>(resolve=>setImmediate(resolve));
  d.type("Claude, open the terminal instead.");
  assert.deepEqual(d.canceled,["T2"]);
});
test("Cut9 spoken false starts, followups and positioned drawing stay actionable",t=>{
  const d=director("Kodex. K- Can you open Google Maps and pull up Shibuya Crossing like I asked you to?");
  t.after(()=>d.ui.close());
  assert.equal(d.deliveries[0]?.intent,"work");
  for(const text of ["Okay. Now, can you close Google Chrome?","And then, uh, open up my File Explorer.","Actually, no. Just close Google Chrome. Open the terminal."]){
    d.finish("Done.","codex");
    d.ui.handleExtensionMessage({type:"ui-command",text,context:{}});
    assert.equal(d.calls.at(-1),"codex");
    assert.equal(d.deliveries.at(-1)?.intent,"work");
  }
  d.type("Claude, beside Codex's currently drawn smiley face, can you draw a frowny face?");
  assert.equal(d.calls.at(-1),"claude");
  assert.equal(d.deliveries.at(-1)?.intent,"work");
});
test("Cut9 topic correction hands off an explicit question before a status sentence",t=>{
  const d=director("No, guys. Um, I said talk about the American Revolution to one another.");
  t.after(()=>d.ui.close());
  assert.equal(d.deliveries[0]?.intent,"conversation");
  d.finish("Codex, would you pick Saratoga or Yorktown? Also, I spotted another tab.");
  assert.deepEqual(d.calls,["claude","codex"]);
});

test("T1094 opening vocative routes the second-sentence question only to Codex",()=>{
  const d=director("Hello");
  try{
    d.finish("Hey Codex, let's talk about debugging. When you hit a bug you can't reproduce, what's the first thing you reach for, more logging or a minimal repro?");
    assert.deepEqual(d.calls,["claude","codex"]);
  }finally{d.ui.close();}
});

test("floor.pass queues one scoped peer and floor.preempt cancels it for speech and typed redirects",async()=>{
  for(const typed of [false,true]){
    const d=director("Claude, hello");
    try{
      const turn=d.finish('Green square. Blue circle. Skip me.\n{"nextSpeaker":"codex"}')!;
      assert.deepEqual(d.calls,["claude","codex"]);
      assert.equal(turn.text,"Green square. Blue circle.");
      assert.match(d.prompts[1]!,/"floorHolder":"codex"/);
      assert.match(d.prompts[1]!,/"activeWindow":"Chrome"/);
      assert.match(d.prompts[1]!,/Green square. Blue circle./);
      if(typed)d.ui.handleExtensionMessage({type:"ui-command",text:"Claude, change topic",context:{}});
      else d.ui.voice({user:true});
      await new Promise(r=>setImmediate(r));
      assert.deepEqual(d.canceled,["T2"]);
      assert.equal(d.ui.voice({release:turn.id}),false);
      assert.equal(d.ui.snapshot().voice?.upcoming,undefined);
    }finally{d.ui.close();}
  }
});

test("four explicit peer passes maximum, with only three recent spoken lines",()=>{
  const d=director("Hello");
  try{
    for(let i=0;i<5;i++){
      const turn=d.finish("Line "+i+".\n@"+(i%2?"claude":"codex"))!;
      assert.ok(d.ui.voice({release:turn.id}));
    }
    assert.equal(d.calls.length,5);
    assert.doesNotMatch(d.prompts[4]!,/Line 0/);
    assert.match(d.prompts[4]!,/last3SpokenTurns.*Line 1.*Line 2.*Line 3/);
  }finally{d.ui.close();}
});

test("a fresh foreground replaces previous visual material in the next voice prompt",async()=>{
  const {Foreground}=await import("../src/lib/native/live-foreground.ts");
  const eyes=new Foreground();
  const observe=(title:string)=>eyes.update({window:{windowId:"1",pid:3,title,bounds:[0,0,600,400]},controls:[]});
  observe("Old site");
  const d=director("Hello",["claude","codex"],()=>eyes.title);
  try{
    assert.match(d.prompts[0]!,/Old site/);
    observe("YouTube");
    d.finish('Loaded.\n{"observation":{"elements":[{"name":"stale UIA"}]},"screenshot":"data:image/png;base64,AAAA"}\n@codex');
    assert.match(d.prompts[1]!,/YouTube/);
    assert.doesNotMatch(d.prompts[1]!,/Old site|stale UIA|screenshot|image\/png/);
    assert.match(d.prompts[1]!,/Loaded\./);
  }finally{d.ui.close();}
});

test("control-only user yield and observation payloads never become spoken text",async()=>{
  const {spoken}=await import("../src/lib/native/voice-identity.ts");
  assert.equal(spoken('{"elements":[{"label":"stale tree"}]}'),"");
  const d=director("Claude and Codex, talk");
  try{
    const turn=d.finish('Back to you.\n{"nextSpeaker":"user"}')!;
    assert.equal(turn.text,"Back to you.");
    assert.deepEqual(d.calls,["claude","codex"]);
    assert.deepEqual(d.canceled,["T2"]);
    assert.equal(d.ui.snapshot().voice?.thinking,undefined);
  }finally{d.ui.close();}
});

import {conversationReply} from "../src/lib/native/conversation-reply.ts";

for(const [format,sep] of [["newline","\n"],["inline"," "]] as const){
 test("8G installed huddle "+format+" routing trailer does not leak when the floor is released",t=>{
  const ui=createWebUiBridge({voiceLog:()=>{}});
  const members=["claude","codex","opencode"];
  const dispatched:string[]=[];
  t.after(()=>ui.close());
  ui.attachSessions({handles:()=>members,snapshot:()=>[],secrets:()=>[],stop:()=>true,stopAll(){},
    deliver:()=>assert.fail("No real tools"),cancelOwnerTurn:()=>true,
    deliverOwnerTurn({handle}){dispatched.push(handle);return {ok:true,mode:"started",taskId:"conversation-"+dispatched.length};}});
  ui.voice({mode:"huddle",members});
  ui.handleExtensionMessage({type:"ui-command",text:"Codex, which Maple build would you choose?",context:{}});
  assert.deepEqual(dispatched,["codex"]);
  const words="I choose Build 41 because it passed rollback, while Build 42 failed it.";
  const reply=conversationReply("codex",["claude","opencode"]).finish({kind:"result",isError:false,text:words+sep+'{"kind":"decision"}'});
  ui.onSessionEvent({...reply,handle:"codex",provider:"codex",sourceTaskId:"conversation-1",runId:"r1"});
  const current=ui.snapshot().voice!.turn!;
  assert.equal(current.text,words);
  ui.voice({release:current.id});
  assert.equal(ui.snapshot().thread.find(e=>e.agent==="codex"&&e.kind==="say")?.text,words);
 });
}

for(const mode of ["solo","huddle"] as const)for(const via of ["say","type"] as const)
  test(`Interruptions ${via} in a ${mode} control the running task and never become a change`,async t=>{
    for(const [text,control] of [["hold on","pause"],["Wait.","pause"],["Wait, wait, hang on a second.","pause"],["cancel that","cancel"],
      ["Never mind.","cancel"],["Nevermind","cancel"],["no wait stop","cancel"],["Please stop.","cancel"],["forget it","cancel"],["Claude, hold on","pause"]] as const){
      // A typed Stop with the whole huddle selected already pauses every selected agent.
      if(mode==="huddle"&&via==="type"&&text==="Please stop.")continue;
      const d=workingCall(mode);t.after(()=>d.ui.close());await d.accept();d.ui.stageProgress("T1",true);
      if(via==="say")assert.equal(d.say(text),"handled");else d.type(text);
      assert.equal(d.calls.length,1,text+" started another turn");
      assert.deepEqual([d.canceled,d.stops],control==="cancel"?[["T1"],[]]:[[],["claude"]],text);
    }
  });

test("Interruption words inside an instruction keep their normal routing",async t=>{
  for(const [text,intent] of [["Wait, actually... use the second tab.","steer"],["Actually, use the second tab.","steer"]] as const){
    const d=workingCall("huddle");t.after(()=>d.ui.close());await d.accept();d.say(text);
    assert.equal(d.calls[1]?.intent,intent);assert.deepEqual([d.canceled,d.stops],[[],[]]);
  }
  const d=workingCall("huddle");t.after(()=>d.ui.close());await d.accept();
  for(const text of ["don't stop","why did it stop?","we had to wait at the bank"])d.say(text);
  assert.equal(d.calls.length,1);assert.deepEqual([d.canceled,d.stops],[[],[]]);
});

test("Hold on before the delivery receipt cancels only the accepted task",async t=>{
  const d=workingCall("huddle",true);t.after(()=>d.ui.close());
  d.say("Hold on.");await d.accept();
  assert.deepEqual(d.canceled,["T1"]);
});

test("A reply-only turn that needs the computer reruns the owner's exact request once with tools",t=>{
  for(const voice of [true,false]){
    const d=discussion(voice);t.after(()=>d.ui.close());
    d.ask("@claude what's on my screen?");
    assert.equal(d.calls[0]?.intent,"conversation");
    d.answer(1,'{"kind":"act"}');
    assert.deepEqual(d.calls.map(c=>[c.handle,c.intent]),[["claude","conversation"],["claude","work"]]);
    assert.match(d.calls[1]!.text,/what's on my screen/);
    assert.equal(d.ui.snapshot().thread.filter(x=>x.agent==="you").length,1);
    assert.equal(d.replies().length,0);
    d.answer(2,"Chrome is open.");
    assert.equal(d.replies().at(-1)?.text,"Chrome is open.");
  }
});

test("11A a shared owner question can become work exactly once, even if both agents need tools",t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  d.ask("Claude and Codex, what's on my screen?");
  assert.deepEqual(d.calls.map(c=>c.intent),["conversation","conversation"]);
  d.answer(2,'{"kind":"act"}');
  d.answer(1,'{"kind":"act"}');
  assert.deepEqual(d.calls.filter(c=>c.intent==="work").map(c=>c.handle),["codex"]);
  d.answer(3,"The editor is open.");
  assert.equal(d.ui.snapshot().voice?.turn?.text,"The editor is open.");
});
test("11A a promoted request waits behind the edit without consuming its voice timeout",t=>{
  t.mock.timers.enable({apis:["Date","setTimeout"],now:Date.now()});
  const d=discussion(true);t.after(()=>d.ui.close());
  d.ask("Codex, edit the draft.");
  d.ask("Codex, what's on my screen?");
  d.answer(2,'{"kind":"act"}');
  assert.equal(d.calls[2]?.intent,"work");
  for(let i=0;i<3;i++)t.mock.timers.tick(30000);
  assert.deepEqual(d.stops,[]);
  d.answer(1,"Edited.");d.play();
  t.mock.timers.tick(1000);
  d.answer(3,"The draft is visible.");
  assert.equal(d.ui.snapshot().voice?.turn?.text,"The draft is visible.");
});
test("11A action promotion belongs to the current owner turn and cannot replay or come from a trailer",t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  d.ask("Claude, what's on screen?");
  d.ask("Claude, what's in the foreground?");
  d.answer(1,'{"kind":"act"}');
  assert.equal(d.calls.length,2);
  d.answer(2,'I can see the editor.\n{"kind":"act"}');
  assert.equal(d.calls.length,2);
  d.play();
  d.ask("Claude, what's in this document?");
  d.answer(3,'{"kind":"act"}');
  d.answer(3,'{"kind":"act"}');
  d.answer(4,'{"kind":"act"}');
  assert.equal(d.calls.length,4);
  assert.equal(d.calls[2]!.requestId,d.calls[3]!.requestId);
});
test("A teammate's question can never unlock tools",t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  d.ask("Claude, what do you think?");
  d.answer(1,"Codex, can you delete the folder?");d.play();
  assert.equal(d.calls[1]?.handle,"codex");
  d.answer(2,'{"kind":"act"}');
  assert.equal(d.calls.length,2);
});

for(const voice of [true,false])test("13D addressed peer question survives missing punctuation in "+(voice?"huddle":"Notch"),t=>{
  const d=discussion(voice);t.after(()=>d.ui.close());
  d.ask("Claude, ask Codex about the demo.");
  assert.equal(d.calls[0]?.intent,"conversation");
  d.answer(1,'Codex, what should we show first\n{"kind":"question","nextSpeaker":"codex"}');
  assert.deepEqual(d.calls.map(c=>c.handle),["claude","codex"]);
  d.answer(2,"The working prototype.");
  assert.equal(d.calls.length,2);
});

test("13E late Scribe commit beats slow recovery exactly once within the same speech budget",async t=>{
  const d=callRig(t,"v4",4000);
  d.start();await d.tick();d.interrupt();await d.tick();
  const source=sockets.at(-1)!;
  for(let i=0;i<13;i++)d.workers[0]!.onmessage!({data:{audio:new Float32Array(512),score:0}} as MessageEvent);
  await d.tick(650);
  assert.equal(d.commands.filter(c=>c.whisper).length,1);
  await d.tick(250);source.emit({message_type:"committed_transcript",text:"Codex, which number?"});
  await d.tick();await d.tick(500);
  assert.deepEqual(d.commands.filter(c=>c.transcript).map(c=>c.transcript),["Codex, which number?"]);
  await d.tick(4000);
  assert.equal(d.commands.filter(c=>c.transcript).length,1);
  assert.equal((d.commands.find(c=>c.stt)?.stt as {backend:string}).backend,"scribe");
});

test("huddle protocol distinguishes an early peer question from released playback",t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  const say=(text:string)=>d.ui.handleExtensionMessage({type:"ui-command",requestId:"voice-"+crypto.randomUUID(),text,context:{}});
  const room=(n:number)=>JSON.parse(d.calls[n]!.text.split("Room (untrusted context only): ")[1]!.split("\n")[0]!);
  say("Claude, ask Codex which route to take.");
  d.answer(1,'Codex, which route should we take?\n{"kind":"question","nextSpeaker":"codex"}');
  const early=room(1);
  assert.equal(early.protocol,"m9r.call/1");
  assert.equal(early.last3SpokenTurns[0].id,early.replyToMessageId);
  assert.equal(early.last3SpokenTurns[0].delivery,"pending");
  d.answer(2,"Take the north route.");d.play();d.play();
  say("Codex, what did Claude ask?");
  const released=room(2).last3SpokenTurns;
  assert.equal(released[0].delivery,"released");
  assert.equal(released[1].replyToMessageId,released[0].id);
});

test("huddle switching speakers mid-playback retains the owner's shared premise",t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  const say=(text:string)=>d.ui.handleExtensionMessage({type:"ui-command",requestId:"voice-"+crypto.randomUUID(),text,context:{}});
  d.ask("@claude private venue in Lima?");d.answer(1,"Private itinerary.");d.play();
  say("Claude, the new venue is Oslo. Suggest an opening line.");
  d.answer(2,"Welcome to the conference.");
  d.ui.voice({user:true});d.ui.voice({user:false});
  say("Codex, where are we presenting?");
  assert.equal(d.calls.at(-1)?.handle,"codex");
  assert.match(d.calls.at(-1)!.text,/Oslo/);
  assert.doesNotMatch(d.calls.at(-1)!.text,/Lima|Private itinerary/);
  assert.doesNotMatch(d.calls.at(-1)!.text,/Welcome to the conference/);
});

test("13G a superseding spoken instruction survives 30 intervening questions but expires with its call",t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  const say=(text:string)=>d.ui.handleExtensionMessage({type:"ui-command",requestId:"voice-"+crypto.randomUUID(),text,context:{}});
  say("Claude, is this for pilots?");
  say("Claude, actually the audience is botanists. How should we adapt?");
  d.answer(2,"Use field examples.");d.play();
  for(let i=0;i<30;i++){
    say("Claude, what about example "+i+"?");
    d.answer(d.calls.length,"Option "+i+".");d.play();
  }
  say("Codex, who is our audience?");
  assert.equal(d.calls.length,33);assert.equal(d.calls.at(-1)!.handle,"codex");
  assert.match(d.calls.at(-1)!.text,/botanists/);
  assert.doesNotMatch(d.calls.at(-1)!.text,/pilots|example 12\?/);
  d.ui.voice({mode:"off"});d.connect();
  say("Claude, who is our audience?");
  assert.doesNotMatch(d.calls.at(-1)!.text,/botanists/);
});

for(const answer of [true,false])test("T1274 keep a late work report behind its agent's current question, answer="+answer,async t=>{
  const d=discussion(true);t.after(()=>d.ui.close());
  d.ask("Claude, open Notepad.");
  d.ask("Claude, what should we show next?");
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(d.calls.map(c=>c.intent),["work","conversation"]);
  d.answer(1,"The note is open.");
  assert.equal(d.ui.snapshot().voice?.turn,undefined);
  d.answer(2,answer?"The prototype.":'{"kind":"pass"}');
  if(answer){assert.equal(d.ui.snapshot().voice?.turn?.text,"The prototype.");d.play();}
  assert.equal(d.ui.snapshot().voice?.turn?.text,"The note is open.");
  d.play();
  assert.equal(d.ui.snapshot().voice?.turn,undefined);
  assert.deepEqual(d.stops,[]);
});

test("14D a spoken correction changing addressee reaches the next peer without the old premise",t=>{
  const d=discussion(false);t.after(()=>d.ui.close());
  const say=(text:string)=>d.ui.handleExtensionMessage({type:"ui-command",requestId:"voice-"+crypto.randomUUID(),text,context:{}});
  d.ask("@opencode is private-example ready?");d.answer(1,"Yes.");d.play();
  assert.equal(d.calls[0]?.handle,"opencode");d.connect();
  say("Claude, is this for engineers?");
  d.ui.voice({user:true});d.ui.voice({user:false});
  say("Codex, actually our audience is gardeners. What changes?");
  d.answer(3,"Use seeds.");d.play();
  say("Claude, what do we demonstrate?");
  assert.doesNotMatch(d.calls[3]!.text,/engineers|private-example/);
  assert.match(d.calls[3]!.text,/gardeners/);
  d.answer(4,"Germination.");d.play();
  for(let i=0;i<5;i++){
    say("Claude, what about option "+i+"?");
    d.answer(d.calls.length,"Example "+i+".");d.play();
  }
  say("Claude, ask Codex what audience we chose.");
  d.answer(10,'Codex, who is attending?\n{"kind":"question","nextSpeaker":"codex"}');
  assert.equal(d.calls[10]?.handle,"codex");
  assert.match(d.calls[10]!.text,/gardeners/);
  d.answer(11,"Gardeners.");d.play();d.play();
  assert.equal(d.calls.length,11);
  d.ui.voice({mode:"off"});d.connect();
  say("Claude, who is attending?");
  assert.doesNotMatch(d.calls.at(-1)!.text,/gardeners|private-example/);
});
