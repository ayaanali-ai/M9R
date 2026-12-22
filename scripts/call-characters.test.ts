import assert from "node:assert/strict";
import test from "node:test";
import {CallCaptions} from "../pill/src/core/call-captions.ts";
import * as characters from "../pill/src/views/call-characters.ts";
import { callCharacters } from "../pill/src/views/call-characters.ts";

test("8E the call canvas requests one 3D context and survives unavailable graphics", async t=>{
  const contexts:string[]=[];
  const canvas=Object.assign(new EventTarget(),{style:{},setAttribute(){},getContext(kind:string){contexts.push(kind);return null;}});
  for(const [key,value] of Object.entries({document:{createElement:()=>canvas},devicePixelRatio:1,matchMedia:()=>({matches:false}),
    requestAnimationFrame:(fn:FrameRequestCallback)=>{queueMicrotask(()=>fn(0));return 1;},cancelAnimationFrame:()=>{}})){
    const saved=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>{if(saved)Object.defineProperty(globalThis,key,saved);else Reflect.deleteProperty(globalThis,key);});
  }
  const cast=callCharacters(["claude"],{until:0});
  await Promise.resolve();
  cast.stop();
  assert.deepEqual(contexts,["webgl2"]);
});

const members=["claude","codex","opencode"];
const level=(agent:string,at:number,id="one")=>({agent,at,id,rms:.101,low:.077,mid:.049,high:.013});
test("8E a single quiet meter frame softens the jaw without snapping shut or leaking across turns",()=>{
  const cast=characters.createCast(members);
  const jaw=(ms:number,id:string,rms:number)=>cast.frame({until:0,level:{...level("claude",ms,id),rms}},ms,false)[0]!.pose.jaw;
  const open=jaw(10,"a",.1),quiet=jaw(27,"a",0);
  assert.ok(quiet>.3*open&&quiet<open);
  assert.equal(jaw(44,"b",0),0);
});
test("8E the timed lip shape follows scheduled sound, never a prepared turn or silence",()=>{
  const cc=new CallCaptions("one","Moo bee");
  cc.schedule(2,.65,undefined,{chars:[..."Moo bee"],charStartTimesMs:[0,75,117,190,305,385,454]});
  assert.equal(cc.letter(1.99),undefined);
  const cast=characters.createCast(members);
  const frame=(ms:number)=>cast.frame({until:0,level:{...level("codex",ms),letter:cc.letter(ms/1000)}},ms,false)[1]!.pose;
  assert.ok(frame(2079).jaw>.35);
  assert.ok(frame(2320).jaw<.06);
  assert.ok(frame(2420).width>.4);
  assert.equal(cc.letter(3),undefined);
  assert.equal(cast.frame({until:0},2600,false)[1]!.pose.jaw,0);
});

test("8E a huddle glances only at sustained speech, cuts on handoff and freezes gestures with reduced motion",()=>{
  const cast=characters.createCast([...members,"gemini","hermes"]);
  const speak=(ms:number)=>cast.frame({level:level("codex",ms),until:0},ms,false);
  assert.equal(new Set(speak(1).map(p=>p.paint)).size,3);
  assert.ok(Math.abs(speak(120)[0]!.pose.yaw)<.05);
  for(let ms=130;ms<1100;ms+=16)speak(ms);
  const [a,b,c]=speak(1100);
  assert.ok(a!.pose.yaw>.075 && c!.pose.yaw<-.075);
  const switched=cast.frame({level:level("claude",1116,"two"),interrupted:"codex",until:1260},1116,false);
  assert.equal(b!.pose.jaw,0);assert.ok(switched[0]!.pose.jaw>0);
  const still=cast.frame({level:level("claude",1140),until:0},1140,true);
  assert.equal(still[2]!.pose.yaw,0);assert.equal(still[2]!.pose.breath,0);
  assert.ok(still[0]!.pose.jaw>0);
  assert.deepEqual(cast.frame({until:0,level:level("hermes",1400)},1400,false).map(p=>p.pose.jaw),[0,0,0]);
});

test("8E task gestures require the matching agent and completion receipt",()=>{
  const cast=characters.createCast(members);
  const work=[{name:"opencode",activeTaskId:"T12",runState:"working"}];
  cast.activity(work,[],0);
  assert.ok(cast.frame({until:0},200,false)[2]!.pose.nod>.02);
  cast.activity([],[{from:"codex",completedTaskId:"T12"}],300);
  assert.equal(cast.frame({until:0},410,false)[2]!.pose.lift,0);
  cast.activity([],[{from:"opencode",completedTaskId:"T12"}],450);
  assert.ok(cast.frame({until:0},650,false)[2]!.pose.lift>.025);
  cast.activity([],[{from:"opencode",completedTaskId:"T12"}],2400);
  assert.equal(cast.frame({until:0},2650,false)[2]!.pose.lift,0);
});

test("8E a delayed task snapshot cannot restart a completed pose or move the next speaker's lips",()=>{
  const cast=characters.createCast(members);
  const tasks=[{name:"opencode",activeTaskId:"T7",runState:"working"}];
  const receipts=[{from:"opencode",completedTaskId:"T7"}];
  cast.activity(tasks,[],0);
  cast.activity(tasks,receipts,10);
  cast.activity(tasks,receipts,1200);
  assert.equal(cast.people[2]!.working,false);
  for(let i=0;i<18;i++){
    const at=1500+31*i,agent=members[i%3]!;
    const now=cast.frame({level:level(agent,at,String(i)),until:0},at,false);
    assert.deepEqual(now.filter(p=>p.pose.jaw>.01).map(p=>p.agent),[agent]);
  }
});
