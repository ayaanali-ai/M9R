import test from "node:test";
import assert from "node:assert/strict";
import { calling, disconnectVoice, startCall, syncVoice, voiceTelemetry } from "../pill/src/core/live-call.ts";
import { interruptAudio, clauseStream, endDelay, vadFrame } from "../pill/src/core/call-audio.ts";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as call from "../pill/src/core/live-call.ts";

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
 for(const word of ["and","uh","wait..."]) assert.equal(endDelay("Try "+word),800);
 assert.equal(endDelay("Show me."),0);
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
    close(){this.closed=true;this.onclose?.();}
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
    await tick(50);await tick();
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
    workers.length=0;const sent:string[]=[], local:string[]=[];
    saved.set("WebSocket",Object.getOwnPropertyDescriptor(globalThis,"WebSocket"));
    Object.defineProperty(globalThis,"WebSocket",{configurable:true,value:Socket});
    startCall("solo",["claude"],async(name,args)=>{
      const body=args?.body as Record<string,unknown>;
      if(body?.mode==="solo")return JSON.stringify({voices:{claude:"testVoice"}});
      if(body?.voiceToken)return "fake";
      if(body?.stt)commands.push(body.stt);
      if(name==="voice_transcribe")return "Local.";
      if(name==="voice_synthesize"){local.push(String(args?.text));return new Int16Array([999]).buffer;}
    },async text=>{sent.push(text);},()=>{});
    const turn=(id:string)=>syncVoice({callMode:"solo",activeSpeaker:"claude",floorQueue:[],turn:{id,agent:"claude",voiceId:"zira",text:"Fallback."}});
    await tick();turn("paid");await tick();
    const ws=sockets.at(-1)!;
    ws.emit({audio:"AEA="});assert.equal(meters.length,4);
    sample(1);assert.ok(ws.closed);await tick();
    const mic=sockets.at(-1)!;
    assert.equal(mic.sent[0]?.message_type,"input_audio_chunk");
    for(let i=0;i<13;i++)sample(0);
    sample(1);
    assert.equal(mic.sent.at(-1)?.commit,false,"resumed audio was sent before the first commit returned");
    mic.emit({message_type:"committed_transcript",text:"Hello"});
    await tick();
    for(let i=0;i<13;i++)sample(0);
    mic.emit({message_type:"committed_transcript",text:"again."});
    await tick();await tick();assert.deepEqual(sent,["Hello again."]);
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
    await tick();await tick();assert.deepEqual(sent,["Hello again.","Local."]);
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

import {createWebUiBridge, type SessionsPort} from "../src/lib/native/web-ui-bridge.ts";

function director(text:string, roster=["claude","codex","opencode"],activeWindow:()=>string|undefined=()=>"Chrome"){
  const prompts:string[]=[], calls:string[]=[], logs:Record<string,unknown>[]=[], canceled:string[]=[];
  const ui=createWebUiBridge({activeWindow,voiceLog:(line:string)=>{
    assert.ok(line.startsWith("[voice-director] "));
    logs.push(JSON.parse(line.slice(17)));
  }});
  ui.attachSessions({
    handles:()=>roster, snapshot:()=>[],stop:()=>true, secrets:()=>["secret-value"],
    cancelOwnerTurn:(_agent:string,id:string)=>{canceled.push(id);return true;},
    deliverOwnerTurn:({handle,text}:{handle:string;text:string})=>{
      prompts.push(text);
      calls.push(handle);return {ok:true,mode:"started",taskId:"T"+calls.length};
    },
  } as unknown as SessionsPort);
  ui.voice({mode:"huddle",members:roster});
  ui.handleExtensionMessage({type:"ui-command",text,context:{},recipients:roster});
  function finish(line:string,agent=calls.at(-1)!){
    ui.onSessionEvent({kind:"result",handle:agent,provider:agent,text:line,isError:false,runId:String(calls.length),sourceTaskId:"T"+calls.length});
    return ui.snapshot().voice?.turn;
  }
  return {ui,calls,logs,canceled,finish,prompts};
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
    ["Codex.",4000,"Gorut YouTube.","claude"],["Codex.",1000,"OpenCode, go.","opencode"]] as const){
    const d=director(first);
    try{
      assert.deepEqual(d.calls,[]);
      t.mock.timers.tick(gap);d.ui.voice({user:true});
      const say=(text:string)=>d.ui.handleExtensionMessage({type:"ui-command",text,context:{},recipients:["claude","codex","opencode"]});
      say(next);assert.deepEqual(d.calls,[who]);
      say("Next.");assert.equal(d.calls.at(-1),"claude");
    }finally{d.ui.close();}
  }
});

test("bounded spoken prefixes route codecs without recruiting incidental mentions",()=>{
  for(const [text,recipient] of [["No, no, no, don't worry about that. Okay, codecs, open Gemini then open code.","codex"],
    ["Okay, Code X, go.","codex"],["What do you think of codecs?","claude"],["No, no, no, no, Codex","claude"]] as const){
    const d=director(text);
    try{assert.deepEqual(d.calls,[recipient]);}finally{d.ui.close();}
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
        assert.equal(d.calls.at(-1),agent);
        const turn=d.finish("Hello there!")!;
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
      const turn=d.finish(i%2?"Your turn, Claude":"Your turn, Codex")!;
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
test("one prepared peer at a time and no automatic repeat after a greeting",()=>{
  const d=director("Claude, Codex and Open Code, say hi");
  try{
    const first=d.finish("Hello")!;
    d.finish("Hi there!");
    assert.deepEqual(d.calls,["claude","codex"]);
    d.ui.voice({release:first.id});
    assert.deepEqual(d.calls,["claude","codex","opencode"]);
    d.finish("I agree with Claude.");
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
test("a failed result before its delivery receipt clears the requested speaker",async()=>{
  const d=director("Claude and Codex");
  try{
    d.ui.onSessionEvent({kind:"result",handle:"claude",provider:"claude",text:"",isError:true,sourceTaskId:"T1"});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(d.ui.snapshot().voice?.thinking,undefined);
  }finally{d.ui.close();}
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
  const {flash,scribe}=await import("../pill/src/core/eleven.ts");
  sockets.length=0;
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const saved=Object.getOwnPropertyDescriptor(globalThis,"WebSocket")!;
  Object.defineProperty(globalThis,"WebSocket",{configurable:true,value:Socket});
  try{
    const pcm:number[]=[];
    const token=async()=>"fake";
    const abort=new AbortController();
    const playing=flash(token,"testVoice","Hello.",abort.signal,b=>pcm.push(...b));
    await tick();
    const a=sockets[0]!;
    assert.match(a.url,/testVoice\/stream-input\?model_id=eleven_flash_v2_5&output_format=pcm_24000/);
    assert.equal(a.sent[1]?.text,"Hello. ");
    a.emit({audio:"AEA="});
    assert.deepEqual(pcm,[.5]);
    abort.abort();assert.ok(a.closed);a.emit({audio:"AEA="});await playing;
    assert.deepEqual(pcm,[.5]);
    let prepared=0;const mic=scribe(token,()=>{prepared++;});
    mic.push(new Float32Array(512).fill(.25));
    await tick();
    const s=sockets[1]!;
    assert.match(s.url,/scribe_v2_realtime/);
    assert.equal(s.sent[0]?.message_type,"input_audio_chunk");
    assert.equal(Buffer.from(String(s.sent[0]?.audio_base_64),"base64").readInt16LE(),8191);
    s.emit({message_type:"partial_transcript",text:"wrong"});
    assert.equal(prepared,0);
    for(const text of ["go to YouTube","go to YouTube now"])s.emit({message_type:"partial_transcript",text});
    assert.equal(prepared,1);
    const final=mic.finish();
    assert.equal(s.sent.at(-1)?.commit,true);
    s.emit({message_type:"committed_transcript",text:"Codex"});
    assert.equal(await final,"Codex");assert.ok(!s.closed);mic.close();assert.ok(s.closed);
    const fail=scribe(token);await tick();sockets[2]!.emit({message_type:"quota_exceeded"});
    assert.equal(await fail.finish(),undefined);
    const bad=flash(token,"voice","Hi",new AbortController().signal,()=>assert.fail());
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
    assert.deepEqual(d.calls,["claude"]);
  }finally{d.ui.close();}
});
