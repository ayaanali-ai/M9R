import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createTestFixtureRoot,removeTestFixtureRoot} from "./test-fixture-temp";
import {reflexSchema} from "../src/lib/native/eyes";
import {receipt} from "../src/lib/native/speculative-runner";
import {compileTrace,matchRoutine,routineDispatch,settleRoutine} from "../src/lib/native/jit-skills";

test("Cut9 cold verified trace binds a new query once and demotes after two failed checks",async()=>{
 const root=createTestFixtureRoot("jit-general-");
 try{
   const target={pid:44,windowId:"771",processGeneration:"9"};
   const context={root,sessionId:"s1",handle:"codex",taskId:"T1",goal:"Look up indigo",target,appWindowHandle:"11111111-1111-4111-8111-111111111111"};
   const url="https://example.org/items?q=indigo";
   const plan=reflexSchema.parse({operationId:"cold",appId:"browser",steps:[{navigate:url},{waitForUrlMatch:url}]});
   const proof=await receipt({ok:true,sent:2,transport:"win32",timings:{steps:[{effect:"dispatched"},{effect:"verified"}]}},undefined,target,2);
   assert.ok(await compileTrace(context,plan,proof));
   const disk=await readFile(root+"/skills.json","utf8");
   assert.ok(disk.includes("{{query}}")&&!disk.includes("indigo")&&!disk.includes("11111111"));
   const next={...context,goal:"Look up teal"};
   const begin=performance.now();
   const hit=await matchRoutine(next,target);
   assert.ok(hit?.skillHit);
   assert.deepEqual(hit.plan.steps,[{navigate:"https://example.org/items?q=teal"},{waitForUrlMatch:"https://example.org/items?q=teal"}]);
   console.log("JIT match + bind ms",performance.now()-begin);
   const calls:string[]=[];
   const run=routineDispatch(root,()=>target,id=>id==="T1",async(token,id,batch)=>{
     assert.deepEqual(batch.steps,hit.plan.steps);calls.push(id);return proof;
   });
   const started=performance.now();
   const result=await run({...next,taskId:"T2",token:"fixture",current:()=>true,begin:async()=>{calls.push("accepted");}});
   console.log("JIT local replay ms",performance.now()-started);
   assert.ok(result?.verified&&result.skillHit);
   assert.deepEqual(calls,["accepted","T2"]);
   assert.equal(await run({...next,taskId:"T3",token:"fixture",current:()=>false,begin:async()=>assert.fail()}),undefined);
   assert.equal(await matchRoutine(next,{...target,windowId:"999"}),undefined);
   for(let i=0;i<2;i++){
     const replay=await matchRoutine(next,target);assert.ok(replay);
     const failure=await receipt({ok:false,error:"layout changed",sent:1,timings:{inlineDelta:{windowAlive:true}}},undefined,target,2);
     assert.equal(failure.failedStepIndex,1);
     assert.equal(failure.inlineDelta.windowAlive,true);
     await settleRoutine(replay,false,25);
   }
   assert.equal(await matchRoutine(next,target),undefined);
   for(const step of [{click:[3,4]},{uiaInvoke:{role:"button",name:"Send"}},{hotkey:["win","r"]},{navigate:"https://example.org/login?q=indigo"}]){
     const unsafe=reflexSchema.parse({...plan,steps:[step,plan.steps[1]]});
     assert.equal(await compileTrace(context,unsafe,proof),undefined);
   }
 }finally{removeTestFixtureRoot(root);}
});
