import test from "node:test";
import assert from "node:assert/strict";
import { LiveWorld } from "../src/lib/native/eyes";
import { computerUseResultSchema } from "../src/lib/native/computer-use-contract";
const target={windowId:"123",pid:45,processGeneration:"a",handle:"task-window"};
const read={kind:"read_structure",view:"app",preferStructureOnly:true};
test("Cut9 live world caches only exact scoped observations and returns immediate effect deltas",async()=>{
 const w=new LiveWorld();
 let reads=0;
 const observe=()=>w.stage(target,read,async()=>({status:"complete",elements:[{role:"button",label:"ok",ref:String(++reads)}]}));
 const visual={frameSeq:1,dirtyRects:[[0,0,10,10]],lastChangeAtMs:1};
 w.event({...target,visual});
 const first=await observe();
 const started=performance.now();
 assert.deepEqual(await observe(),first);
 console.log("cached read ms",performance.now()-started);
 assert.equal(reads,1);
 w.event({...target,visual:{...visual,frameSeq:2}});
 await observe();assert.equal(reads,2);
 w.event({invalidate:"123"});
 await observe();assert.equal(reads,3);
 const after=await w.stage(target,{kind:"click",view:"app"},async()=>({capture:{structure:{elements:[{role:"button",label:"done"}]}}}));
 assert.equal((after.inlineDelta as {changedControls:{label:string}[]}).changedControls[0]?.label,"done");
 assert.equal(reads,3);
 const receipt=computerUseResultSchema.parse({operationId:"op",targetId:"target",dispatchStatus:"dispatched",effectStatus:"verified",windowClosed:true,
   observation:{revision:"closed-123",observedAt:Date.now(),evidenceRef:"close-proof"},inlineDelta:after.inlineDelta});
 assert.ok(receipt.windowClosed && receipt.inlineDelta);
});
test("Cut9 world versions are monotonic, bounded and unchanged reads are empty",async()=>{
 const w=new LiveWorld();
 w.event({inventory:Array.from({length:800},(_,i)=>({windowId:String(i),pid:i+1,title:"App"})),foregroundHwnd:"2"});
 const snapshot=await w.read();
 assert.ok(Object.keys(snapshot.windows as object).length<=256);
 assert.deepEqual(await w.read(snapshot.version),{version:snapshot.version});
 w.event({inventory:[],foregroundHwnd:null});
 assert.ok((await w.read(snapshot.version)).version>snapshot.version);
});
