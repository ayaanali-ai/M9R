import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import { createLocalStore } from "@/lib/native/local-store";
import { createTestFixtureRoot,removeTestFixtureRoot } from "./test-fixture-temp.ts";
import { createEyesHost } from "../src/lib/native/eyes-host";
import { eyesDispatch } from "../src/lib/native/eyes-dispatch";
import { createMultiplayerDispatchFence } from "../src/lib/native/multiplayer-dispatch-fence";
const proof={ok:true,watchUrl:"https://www.youtube.com/watch?v=12345678901",
  timings:{latest:true,channelPage:"https://www.youtube.com/@creator/videos",selectedId:"12345678901",expectedTitle:"First upload",title:"First upload",publishedAge:"2 hours ago",
    expectedChannel:"https://www.youtube.com/@creator",channel:"https://www.youtube.com/@creator",mismatches:0,theaterMode:false}};
test("Cut 5 broker forwards real target bounds for native edits and cold and warm video plans",async()=>{
 const root=createTestFixtureRoot("cut5-waypoint-"),store=createLocalStore(root);
 const host=createEyesHost("fixture",store,()=>spawn(process.execPath,["-e",`
   console.log(JSON.stringify({window:{title:'fixture'}}));
   require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
     const {id,steps}=JSON.parse(line);
     const actions=steps.at(-1).playFirstVideo?['type','hover','click']:['type','scroll'];
     for(const action of actions) console.log(JSON.stringify({point:[50,42],action,rect:{x:10,y:32,width:80,height:20},secret:'not a waypoint'}));
     console.log(JSON.stringify({id,sent:steps.length,...${JSON.stringify(proof)}}));
   })`],{windowsHide:true}));
 const target={pid:52,windowId:"103",stageName:"app",processGeneration:"test"};
 const fence=createMultiplayerDispatchFence({store});
 const events:unknown[]=[];
 try{
   const {token}=await store.issueIdentity("codex","codex","codex-session");
   const {task}=await store.addTask({to:"codex",from:"you",origin:"human_typed",goal:"play Strawberry Park",idempotencyKey:"cut5"});
   await store.markDelivered([task.id],"codex-session");
   const run=eyesDispatch({host,fence,prepare:async()=>"app",authorize:()=>({identity:store.verifyIdentity(token)!,task:store.getTask(task.id)!}),
     attachment:()=>target,revision:()=>[0,0],approve:async()=>true,queue:(_,f)=>f(),beginWrite:()=>({ok:true,finish(){}}),
     cursor:async(identity,x,y,point)=>{events.push([identity.handle,x,y,point]);}});
   const steps=[{navigate:"https://www.youtube.com/results?search_query=Strawberry+Park"},{playFirstVideo:true,freshness:"latest"}];
   const execute=(op:string,s:object[])=>run(token,task.id,{steps:s,operationId:op,appId:"chrome",timeoutMs:3000});
   const cold=await execute("cold",steps);assert.ok("skillHit" in cold && cold.skillHit===false);
   host.foreground.update({window:{...target,title:"First upload",bounds:[0,0,800,600],watchId:proof.timings.selectedId},controls:[]});
   const warm=await execute("warm",steps);assert.ok("skillHit" in warm && warm.skillHit===true);
   const control={role:"edit",label:"Editor"};
   assert.ok((await execute("native",[{type:control,text:"apple"},{scroll:control,lines:3}])).ok);
   assert.deepEqual(events,["type","hover","click","type","hover","click","type","scroll"].map(action=>
     ["codex",50,42,{action,rect:{x:10,y:32,width:80,height:20}}]));
   assert.ok((await execute("single",[{reflex:"new_tab"}])).ok);
   assert.ok((await execute("mixed",[{reflex:"focus_window"},{key:"Tab"},{reflex:"dismiss_escape"}])).ok);
   await assert.rejects(execute("mixed",[{reflex:"new_tab"}]),/already claimed|duplicate|operation/i);
 }finally{host.close();store.close();removeTestFixtureRoot(root);}
});
