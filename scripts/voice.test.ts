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
