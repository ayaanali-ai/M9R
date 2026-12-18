import test from "node:test";
import assert from "node:assert/strict";
import { interruptAudio, clauseStream, endDelay, vadFrame } from "../pill/src/core/call-audio.ts";
test("Silero frame and barge-in cancel before bounded fade",async()=>{
 const events:string[]=[];
 const score=await vadFrame(new Float32Array(512),async input=>{assert.equal(input.length,576);return .94;},new Float32Array(64));
 if(score>.6)interruptAudio(()=>events.push("cancel"),ms=>{assert.ok(ms>=30&&ms<=50);events.push("flush");});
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

test("voice worker enables only installed models from the pill origin",async()=>{
  const audio=await import("../pill/src/core/call-audio.ts");
  const env={allowLocalModels:false,allowRemoteModels:true,localModelPath:"/models/"};
  audio.configureLocalVoice(env,"http://tauri.localhost");
  assert.deepEqual(env,{allowLocalModels:true,allowRemoteModels:false,localModelPath:"http://tauri.localhost/voice/"});
});

import {createWebUiBridge, type SessionsPort} from "../src/lib/native/web-ui-bridge.ts";

function director(text:string, roster=["claude","codex","opencode"]){
  const calls:string[]=[], logs:Record<string,unknown>[]=[], canceled:string[]=[];
  const ui=createWebUiBridge({voiceLog:(line:string)=>{
    assert.ok(line.startsWith("[voice-director] "));
    logs.push(JSON.parse(line.slice(17)));
  }});
  ui.attachSessions({
    handles:()=>roster, snapshot:()=>[], secrets:()=>["secret-value"],
    cancelOwnerTurn:(_agent:string,id:string)=>{canceled.push(id);return true;},
    deliverOwnerTurn:({handle}:{handle:string})=>{
      calls.push(handle);return {ok:true,mode:"started",taskId:"T"+calls.length};
    },
  } as unknown as SessionsPort);
  ui.voice({mode:"huddle",members:roster});
  ui.handleExtensionMessage({type:"ui-command",text,context:{},recipients:roster});
  function finish(line:string,agent=calls.at(-1)!){
    ui.onSessionEvent({kind:"result",handle:agent,provider:agent,text:line,isError:false,runId:String(calls.length),sourceTaskId:"T"+calls.length});
    return ui.snapshot().voice?.turn;
  }
  return {ui,calls,logs,canceled,finish};
}

test("director scopes Cloud and Codex and alternates ten distinct voices",()=>{
  const d=director("Cloud and Codex, talk");
  try{
    for(let i=0;i<10;i++){
      assert.equal(d.calls[i],i%2?"codex":"claude");
      const turn=d.finish("Your turn")!;
      assert.equal(turn.voiceId,i%2?"am_adam":"af_heart");
      assert.ok(d.ui.voice({release:turn.id}));
    }
    assert.equal(d.calls.length,10);
    assert.equal(d.ui.snapshot().voice?.activeSpeaker,null);
    assert.ok(!d.calls.includes("opencode"));
  }finally{d.ui.close();}
});

test("director honors mid-sentence peers, STT boundaries and three-way rotation",()=>{
  const d=director("Let's play",["claude","opencode","codex"]);
  try{
    for(const line of ["I'm in, Codex. I'm throwing rock","cloudy codexical","Hello there","Go ahead @Claude!","Next up, code x.","Try Open Code.","Hey Clawed.","Now Kodex.","Back to the user."]){
      d.ui.voice({release:d.finish(line)!.id});
    }
    assert.deepEqual(d.calls,["claude","codex","claude","opencode","claude","codex","opencode","claude","codex"]);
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

test("director times out stalled playback and pending generation without closing the call",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const d=director("Cloud and Kodex, talk");
  try{
    const first=d.finish("Hello")!;
    const second=d.finish("Hi");
    await new Promise(resolve=>setImmediate(resolve));
    t.mock.timers.tick(30000);
    assert.equal(d.ui.snapshot().voice?.activeSpeaker,"codex");
    assert.equal(d.ui.voice({release:first.id}),false);
    assert.equal(second?.id,first.id);
    t.mock.timers.tick(30000);
    t.mock.timers.tick(30000);
    assert.deepEqual(d.canceled,["T3"]);
    assert.equal(d.ui.snapshot().voice?.activeSpeaker,null);
    assert.equal(d.logs.filter(l=>l.event==="timeout").length,3);
  }finally{d.ui.close();}
});

test("Pill rejects blank, unknown and mismatched voices before synthesis",async()=>{
  const {playbackVoice}=await import("../pill/src/core/live-call.ts");
  assert.equal(playbackVoice("claude","af_heart"),"af_heart");
  assert.equal(playbackVoice("codex","am_adam"),"am_adam");
  assert.equal(playbackVoice("opencode","bm_george"),"bm_george");
  for(const agent of [""," ",undefined,"unknown","toString","codex"])
    assert.equal(playbackVoice(agent,"af_heart"),undefined);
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
