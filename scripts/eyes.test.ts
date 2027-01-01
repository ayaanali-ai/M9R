import test from "node:test";
import assert from "node:assert/strict";
import { LiveWorld, reflexSchema } from "../src/lib/native/eyes";

test("two peer waits wake on a changed region, static state stays quiet", async () => {
  const world=new LiveWorld();
  world.publish({window:{title:"Editor",foreground:true},controls:[{role:"button",name:"OK"}]});
  world.publish({tasks:[{agent:"codex",id:"T1"},{agent:"claude",id:"T2"}]});
  world.cursor("codex",[5,7]);
  world.cursor("claude",[10,9]);
  const state=await world.read();
  assert.deepEqual(state.cursors,{codex:[5,7],claude:[10,9]});
  const waits=[world.read(state.version,500),world.read(state.version,500)];
  world.cursor("claude",[10,9]);
  const start=performance.now();
  world.publish({dirty:[6,4,1,1]});
  const peers=await Promise.all(waits);
  const latency=performance.now()-start;
  console.log("local publish to two waiters ms",latency);
  assert.ok(latency<100);
  for(const update of peers)assert.deepEqual(update,{version:state.version+1,dirty:[6,4,1,1]});
  assert.deepEqual(await world.read(peers[0].version,5),{version:peers[0].version});
  world.publish({dirty:[6,4,1,1]});
  assert.equal((await world.read()).version,peers[0].version+1,"same rect can have new pixels");
});
test("marker start is separate from subsequent targets and total clicks stay exact",()=>{
 const base={area:[0,100,900,520],color:"#fcfbff",diameter:86};
 const plan=(counts:object)=>({operationId:"moving",appWindowHandle:crypto.randomUUID(),steps:[{followMarker:{...base,...counts}}]});
 for(const n of [1,17,30,63]){
   const v=reflexSchema.parse({...plan({}),steps:[{startAndFollowMarker:{...base,targets:n}}]});
   assert.deepEqual(v.steps,[{followMarker:{...base,count:n+1}}]);
   assert.deepEqual(reflexSchema.parse(v),v);
   assert.deepEqual(reflexSchema.parse(plan({count:n})).steps,[{followMarker:{...base,count:n}}]);
 }
 for(const counts of [{},{count:1,targetsAfterStart:2},{targetsAfterStart:0},{targetsAfterStart:64}])
   assert.equal(reflexSchema.safeParse(plan(counts)).success,false);
 for(const targets of [0,64]){
   assert.equal(reflexSchema.safeParse({...plan({}),steps:[{startAndFollowMarker:{...base,targets}}]}).success,false);
 }
});
test("12 moving markers require one bounded visual plan with an explicit region and appearance",()=>{
 const followMarker={area:[10,100,1100,490],color:"#fcfbff",diameter:86,count:24};
 const batch={operationId:"visual-12",appWindowHandle:crypto.randomUUID(),steps:[{followMarker,timeoutMs:8500}]};
 assert.ok(reflexSchema.safeParse(batch).success);
 for(const override of [{area:[0,-1,500,500]},{diameter:1},{count:0},{count:65},{color:"any"}])
   assert.ok(!reflexSchema.safeParse({...batch,steps:[{followMarker:{...followMarker,...override}}]}).success);
 assert.ok(!reflexSchema.safeParse({...batch,steps:[...batch.steps,{key:"Enter"}]}).success);
});

test("reflex schema rejects ambiguous watches, unknown steps and oversized batches",()=>{
 const batch={operationId:"test-001",steps:[{click:[10,20]}],pixel:[0,0,100,100,"#ff0000"]};
 assert.ok(reflexSchema.safeParse(batch).success);
 for(const bad of [{control:"OK"},{steps:[{shell:"open"}]},{steps:Array(33).fill({key:"Enter"})},{pixel:[0,0,-1,20,"#fff"]}])
   assert.equal(reflexSchema.safeParse({...batch,...bad}).success,false);
});

import { createLocalStore } from "@/lib/native/local-store";
import { createTestFixtureRoot,removeTestFixtureRoot } from "./test-fixture-temp.ts";
import { createEyesHost } from "../src/lib/native/eyes-host";
import { eyesDispatch } from "../src/lib/native/eyes-dispatch";
import { createMultiplayerDispatchFence } from "../src/lib/native/multiplayer-dispatch-fence";
import { createWebBrokerClient } from "../src/lib/native/web-broker-client";
import { startWebBroker } from "../src/lib/native/web-broker-server";
import { ownerPipePath,brokerKeyPath } from "../src/lib/native/web-broker-paths";
import { spawn } from "node:child_process";

test("T1121 routes only complete owner commands to the warm host without a provider turn",async()=>{
  const root=createTestFixtureRoot("m9r-local-"),store=createLocalStore(root);
  const host=createEyesHost("fixture",store,args=>{
    assert.deepEqual(args,["--eyes-foreground"]);
    return spawn(process.execPath,["-e",`
      require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
        const {id,command}=JSON.parse(line);
        console.log(JSON.stringify({id,ok:["skip ad","volume up"].includes(command)}));
      })`],{windowsHide:true});
  });
  const events:Record<string,unknown>[]=[];
  const {createWebUiBridge}=await import("../src/lib/native/web-ui-bridge");
  const ui=createWebUiBridge({localCommand:c=>host.local(c),voiceLog:s=>events.push(JSON.parse(s.slice(17)))});
  try{
    ui.attachSessions({handles:()=>["claude"],snapshot:()=>[],secrets:()=>[]} as never);
    host.follow();ui.voice({mode:"solo",members:["claude"]});
    for(const transcript of ["delete","buy","send","skip ad and buy","Codex, pause","don't close tab","All right, skip the ad.","Volume up!"]){
      ui.voice({user:true});
      const local=["All right, skip the ad.","Volume up!"].includes(transcript);
      assert.equal(ui.voice({user:false,transcript,speechEnd:Date.now()-416}),local?"handled":true);
      if(local)for(let i=0;i<100&&!events.some(e=>e.command===(transcript.startsWith("All")?"skip ad":"volume up"));i++)await new Promise(r=>setTimeout(r,10));
    }
    assert.deepEqual(events.filter(e=>e.event==="local_command").map(e=>[e.command,e.ok]),[["skip ad",true],["volume up",true]]);
    assert.ok(events.some(e=>e.event==="local_command" && Number(e.endToEndMs)>=416));
    assert.equal(events.some(e=>e.event==="director_route"),false);
  }finally{ui.close();host.close();store.close();removeTestFixtureRoot(root);}
});

test("Cut 3 warm local reflexes target one window, miss cleanly and acknowledge in under 100ms",async()=>{
  const root=createTestFixtureRoot("cut3-reflex-"),store=createLocalStore(root);
  const host=createEyesHost("fixture",store,()=>spawn(process.execPath,["-e",`
    console.log(JSON.stringify({window:{pid:11,windowId:'22',title:'test',bounds:[0,0,400,300]},controls:[]}));
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {id,pid,windowId,command}=JSON.parse(line);
      console.log(JSON.stringify({id,ok:pid===11 && windowId==='22' && command!=='skip_ad'}));
    })`],{windowsHide:true}));
  try{
    const batch={appId:"chrome",operationId:"instant",steps:[{reflex:"play_pause"}]};
    assert.ok(reflexSchema.safeParse(batch).success);
    for(const steps of [[{reflex:"send"}],[...batch.steps,{key:"invalid"}]])
      assert.equal(reflexSchema.safeParse({...batch,steps}).success,false);
    const {dispatchLocalReflex}=await import("../src/lib/native/local-reflexes");
    host.follow();
    for(let n=0;!host.foreground.snapshot().window && n<200;n++)await new Promise(r=>setTimeout(r,10));
    for(const command of ["play_pause","mute_toggle","nav_back","nav_forward","tab_close","tab_refresh","skip_ad"] as const){
      const reply=await dispatchLocalReflex(host,{pid:11,windowId:"0x16"},command);
      assert.ok(reply.ok && reply.hit===(command!=="skip_ad") && reply.dispatchMs<100,JSON.stringify(reply));
    }
    assert.equal((await dispatchLocalReflex(host,{pid:12,windowId:"22"},"nav_back")).hit,false);
  }finally{host.close();store.close();removeTestFixtureRoot(root);}
});

test("T1182 bounds all operations equally",()=>{
 const plan={appId:"chrome",operationId:"watch",timeoutMs:30000,steps:[{navigate:"https://www.youtube.com/results?search_query=Creator"},{playFirstVideo:true}]};
 assert.ok(reflexSchema.safeParse(plan).success);
 assert.ok(!reflexSchema.safeParse({...plan,timeoutMs:30001}).success);
 assert.ok(reflexSchema.safeParse({...plan,steps:[{key:"Enter"}]}).success);
});

test("Cut 4 preserves ordinary deadlines and allows a verified channel round trip",()=>{
 const plan={appId:"chrome",operationId:"watch",timeoutMs:18000};
 assert.ok(reflexSchema.safeParse({...plan,steps:[{navigate:"https://www.youtube.com/results?search_query=Creator"},{playFirstVideo:true}]}).success);
 assert.equal(reflexSchema.safeParse({...plan,steps:[{key:"Enter"}]}).success,true);
});

test("Cut 4 refreshes a transient numbered control only on the same foreground HWND",async()=>{
 const root=createTestFixtureRoot("cut4-rebind-"),store=createLocalStore(root);
 const win={windowId:"22",pid:7,bounds:[0,0,1280,720],title:"Player"};
 const rows=Array.from({length:28},(_,i)=>({key:"["+i+"]",name:i===7?"Theater mode (t)":"Button "+i,role:"button",focus:false,rect:{x:10+i*40,y:200,width:36,height:32}}));
 const host=createEyesHost("fixture",store,()=>spawn(process.execPath,["-e",`
   const data=${JSON.stringify({window:win,controls:rows})};
   console.log(JSON.stringify(data));
   require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
     if(!JSON.parse(line).prep)return;
     if(data.refreshed)data.controls.push({...data.controls[7],key:"[108]"});
     data.controls[7].key="[100,7]";data.refreshed=true;
     console.log(JSON.stringify(data));
   })`],{windowsHide:true}));
 try{
   host.follow();
   for(let i=0;i<150&&!host.foreground.snapshot().window;i++)await new Promise(r=>setTimeout(r,10));
   host.foreground.update({window:win,controls:rows.filter((_,i)=>i!==7)});
   assert.throws(()=>host.foreground.control(8,win));
   const target=await host.resolveControl(8,win,false,1000);
   assert.equal(target.key,"[100,7]");
   await assert.rejects(host.resolveControl(8,{...win,windowId:"23"},false,300));
   host.foreground.update({window:win,controls:rows.filter((_,i)=>i!==7)});
   host.foreground.update({window:win,controls:[...rows,{...rows[7]!,key:"[108]"}]});
   await assert.rejects(host.resolveControl(8,win,false,900));
 }finally{host.close();store.close();removeTestFixtureRoot(root);}
});

test("Cut 5 Notch pulses and Cut 4 ambient owner commands bypass cloud during a pending native plan, steer, pivot and cancel",async()=>{
 const root=createTestFixtureRoot("cut4-ambient-"),store=createLocalStore(root);
 const host=createEyesHost("fixture",store,()=>spawn(process.execPath,["-e",`
   console.log(JSON.stringify({window:{pid:7,windowId:'22',title:'YouTube',bounds:[0,0,800,600]},controls:[]}));
   require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
     const {id,command}=JSON.parse(line);
     if(command)console.log(JSON.stringify({id,ok:['skip ad','skip_ad','theater_mode'].includes(command)}));
   })`],{windowsHide:true}));
 const {createWebUiBridge}=await import("../src/lib/native/web-ui-bridge");
 const calls:{text:string;intent:string;expectedTaskId?:string}[]=[],canceled:string[]=[],acks:boolean[]=[];
 const {ownerReflex}=await import("../src/lib/native/local-reflexes");
 const ui=createWebUiBridge({localCommand:async command=>{const ok=await ownerReflex(host,command);acks.push(ok);return ok;}});
 ui.attachSessions({handles:()=>["codex"],snapshot:()=>[],secrets:()=>[],cancelOwnerTurn:(_:string,id:string)=>{canceled.push(id);return true;},
   deliverOwnerTurn:(input:typeof calls[number])=>{calls.push(input);return {ok:true,mode:"started",taskId:"T"+calls.length};}} as never);
 const say=(transcript:string)=>{ui.voice({user:true});return ui.voice({user:false,transcript});};
 const type=(text:string)=>ui.handleExtensionMessage({type:"ui-command",text,context:{}});
 try{
   host.follow();ui.voice({mode:"solo",members:["codex"]});type("Open YouTube");
   const live=host.start({id:"T1"} as never,{pid:7,windowId:"22",processGeneration:"1"},"app",true);
   await live.started;ui.stageProgress("T1",true);
   for(let n=0;n<100&&!host.foreground.snapshot().window;n++)await new Promise(r=>setTimeout(r,10));
   const running=live.submit(reflexSchema.parse({steps:[{key:"Space"}],operationId:"hold",timeoutMs:5000}),"T1");
   for(const fn of [()=>say("skip the ad"),()=>type("theater mode")]){
     const start=performance.now(),prior=acks.length;
     fn();
     while(acks.length===prior && performance.now()-start<150)await new Promise(r=>setTimeout(r,2));
     assert.ok(acks[prior] && performance.now()-start<100);
   }
   const {fromUiState}=await import("../pill/src/shells/convert");
   const tags=()=>fromUiState(ui.snapshot() as Parameters<typeof fromUiState>[0]).emergences?.map(e=>e.tag);
   assert.deepEqual(tags(),["SKIP AD","THEATER"]);
   assert.equal(calls.length,1);assert.deepEqual(canceled,[]);
   live.stop();await running;
   say("No, the latest one");await new Promise(r=>setImmediate(r));
   assert.equal(calls[1]?.intent,"steer");assert.equal(calls[1]?.expectedTaskId,"T1");
   assert.equal(tags()?.at(-1),"STEER");
   type("also put it in theater mode");await new Promise(r=>setImmediate(r));
   assert.equal(calls[2]?.intent,"steer");assert.equal(calls[2]?.expectedTaskId,"T2");
   assert.deepEqual(canceled,[]);
   say("Open Notepad");await new Promise(r=>setImmediate(r));
   assert.equal(calls[3]?.intent,"work");assert.deepEqual(canceled,["T3"]);
   ui.stageProgress("T4",true);say("Cancel.");
   assert.deepEqual(canceled,["T3","T4"]);
 }finally{ui.close();host.close();store.close();removeTestFixtureRoot(root);}
});

const proof={ok:true,watchUrl:"https://www.youtube.com/watch?v=12345678901",
  timings:{selectedId:"12345678901",expectedTitle:"First upload",title:"First upload",publishedAge:"2 hours ago",
    expectedChannel:"https://www.youtube.com/@creator",channel:"https://www.youtube.com/@creator",mismatches:0,theaterMode:false}};
test("Cut 4 isolates latest and theater, rejects poisoned results and invalidates corrections in session",async()=>{
 const root=createTestFixtureRoot("cut4-video-");
 try{
   const {prepareSkill,correctVideo}=await import("../src/lib/native/jit-skill-cache");
   const batch=reflexSchema.parse({appId:"chrome",operationId:"video",steps:[
    {navigate:"https://www.youtube.com/results?search_query=Strawberry+Park"},{playFirstVideo:true}]});
   const lookup=(goal:string)=>prepareSkill(root,batch,{goal,handle:"codex"});
   const normal=await lookup("play Strawberry Park");
   await normal!.settle(proof);
   assert.ok((await lookup("play Strawberry Park"))?.hit);
   const latest=await lookup("play their latest video");
   assert.equal(latest?.hit,false);
   const evidence={...proof.timings,latest:true};
   for(const mismatch of [{publishedAge:"1 year ago"},{title:"Wrong"},{channel:"other"},{mismatches:1},{latest:false},{publishedAge:""}]){
     await latest!.settle({...proof,timings:{...evidence,...mismatch}});
     assert.equal((await lookup("newest upload"))?.hit,false);
   }
   await latest!.settle({...proof,timings:evidence});
   assert.ok((await lookup("newest upload"))?.hit);
   assert.equal((await lookup("latest video in theater mode"))?.hit,false);
   await correctVideo(root,"claude");
   assert.ok((await lookup("latest"))?.hit);
   await correctVideo(root,"codex");
   assert.equal((await lookup("latest"))?.hit,false);
   assert.ok((await lookup("play Strawberry Park"))?.hit);
   const pending=lookup("play Strawberry Park");
   await correctVideo(root,"codex");
   assert.equal((await pending)?.hit,false);
   assert.equal((await lookup("play Strawberry Park"))?.hit,false);
   const active=await lookup("recent upload");
   await correctVideo(root,"codex");
   await active!.settle({...proof,timings:evidence});
   assert.equal((await lookup("new upload"))?.hit,false);
 }finally{removeTestFixtureRoot(root);}
});

test("Cut 3 verified search compiles a parameterized skill, drops the home detour and evicts a failed replay",async()=>{
  const root=createTestFixtureRoot("cut3-skill-");
  try {
    const batch=(q:string)=>reflexSchema.parse({appId:"chrome",operationId:"search",steps:[
      {navigate:"https://www.youtube.com/"},{navigate:"https://www.youtube.com/results?search_query="+encodeURIComponent(q)},{playFirstVideo:true}]});
    const first=batch("private phrase");
    const {prepareSkill}=await import("../src/lib/native/jit-skill-cache");
    const {readFile,writeFile}=await import("node:fs/promises");
    const cold=await prepareSkill(root,first);
    assert.ok(cold && !cold.hit);
    assert.equal((await prepareSkill(root,first))?.hit,false);
    await cold.settle(proof);
    const file=root+"/skills.json",saved=await readFile(file,"utf8");
    assert.ok(saved.includes("{query}") && !saved.includes("private"));
    const warm=await prepareSkill(root,batch("salt & pepper"));
    assert.ok(warm?.hit);
    assert.deepEqual(warm.steps,[{navigate:"https://www.youtube.com/results?search_query=salt+%26+pepper"},{playFirstVideo:true}]);
    await warm.settle({ok:false});
    assert.equal((await prepareSkill(root,first))?.hit,false);
    await writeFile(file,saved.replace("playFirstVideo","send"));
    assert.equal((await prepareSkill(root,first))?.hit,false);
    for(const label of ["Delete","Pay","Send"])
      assert.equal(await prepareSkill(root,{...first,steps:[{click:{role:"button",label}}]}),undefined);
    assert.ok(reflexSchema.safeParse({...first,steps:[{navigate:"https://example.org/"},{playFirstVideo:true}]}).success);
  }finally{removeTestFixtureRoot(root);}
});

import {traceMcpCall,currentMcpCallId} from "../src/lib/native/computer-use-latency";
test("owner pipe publishes peer cursor, isolates rooms, fences retries and stops on cancellation",async context=>{
  const root=createTestFixtureRoot("m9r-eyes-");
  const store=createLocalStore(root);
  let approved=false, prompts=0;
  const summaries:string[]=[];
  const host=createEyesHost("fixture",store,()=>spawn(process.execPath,["-e",`
    let typed=false;
    console.log(JSON.stringify({window:{title:'fixture'}}));
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {id,pixel,steps}=JSON.parse(line);
      if(steps[0]?.waitForUrlMatch)return console.log(JSON.stringify({id,ok:false,sent:0,attempted:false,error:"plan expired",timings:{steps:[{effect:"failed"}]}}));
      if(steps[0].navigate)return console.log(JSON.stringify({id,ok:steps.length===1,sent:1}));
      if(steps[0].waitFor)return console.log(JSON.stringify({id,ok:steps.length===1&&steps[0].waitFor.label==="Search",sent:1}));
      if(steps[0].type){typed=steps.length===1&&steps[0].text==="mars";return console.log(JSON.stringify({id,ok:typed,sent:1}));}
      if(steps[0].verify)return console.log(JSON.stringify({id,ok:steps[0].verify.label!=="Send message"&&(!typed||steps[0].verify.value==="mars"),sent:0,attempted:false}));
      console.log(JSON.stringify({id,ok:pixel ? pixel[4]===255 : steps[0].click.join(",")==="25,20",sent:steps.length}));
    })`],{windowsHide:true}));
  const target={pid:100,windowId:"100",stageName:"app",processGeneration:"test"};
  const fence=createMultiplayerDispatchFence({store});
  const eyes=eyesDispatch({host,fence,prepare:async()=>"test",authorize(token,id){
    const identity=store.verifyIdentity(token),task=store.getTask(id);
    if(!identity || !task || task.to!==identity.handle)throw Error("invalid");
    return {identity,task};
  },attachment:()=>target,revision:(_,surface)=>[fence.surfaceRevision(surface),fence.surfaceMutationRevision(surface)],approve:async request=>{summaries.push(request.step);prompts++;return approved;},
    queue:(_,run)=>run(),beginWrite:()=>({ok:true,finish(){}})});
  let broker:Awaited<ReturnType<typeof startWebBroker>>|undefined;
  try{
    const add=async(to:string,ownerRequestId:string)=>{
      const {token}=await store.issueIdentity(to,to,to+"-session");
      const {task}=await store.addTask({to,from:"you",origin:"human_typed",goal:"observe",idempotencyKey:to,ownerRequestId});
      await store.markDelivered([task.id],to+"-session");
      return {token,id:task.id};
    };
    const a=await add("codex","r1"),b=await add("claude","r1"),c=await add("opencode","r2");
    broker=await startWebBroker({key:"a".repeat(64),port:0,ownerPipePath:ownerPipePath(root),eyes});
    const call=createWebBrokerClient({keyPath:brokerKeyPath(root),ownerPipePath:ownerPipePath(root)}).eyes!;
    const start=()=>call(a.token,a.id,{action:"start",appWindowHandle:"test"});
    const search={role:"edit",label:"Search"};
    const plan=()=>call(a.token,a.id,{appId:"chrome",operationId:"one",timeoutMs:4800,
      steps:[{navigate:"https://www.youtube.com/"},{waitFor:search},{type:search,text:"mars"},{verify:{...search,value:"mars"}}]});
    for(const label of ["Send","Delete","Buy","Place your order"]){
      const refused=await call(a.token,a.id,{appId:"chrome",operationId:label.replaceAll(" ","-"),timeoutMs:500,steps:[{click:{role:"button",label}}]});
      assert.match(JSON.stringify(refused),/Owner did not approve/);
    }
    const stale=await call(a.token,a.id,{appId:"chrome",operationId:"t1155-send",timeoutMs:1500,steps:[{click:{role:"button",label:"Send message"}}]});
    assert.equal(Reflect.get(stale,"dispatchState"),"not-dispatched","T1155 missing Send must fail before prompting");
    assert.equal(prompts,4);
    assert.match(summaries[0]!,/Send/);
    assert.doesNotMatch(summaries.join(" "),/operationId|appWindowHandle|\{"|PID /);
    const missing=await call(a.token,a.id,{appId:"chrome",operationId:"absent",timeoutMs:500,steps:[{elementId:99}]});
    assert.equal(Reflect.get(missing,"dispatchState"),"not-dispatched",JSON.stringify(missing));
    const expired=await call(a.token,a.id,{appId:"chrome",operationId:"expired-before-send",timeoutMs:50,steps:[{elementId:99}]});
    assert.equal(Reflect.get(expired,"dispatchState"),"not-dispatched",JSON.stringify(expired));
    const writes=context.mock.method(process.stderr,"write");
    const result=await traceMcpCall("m9r_computer_program",{},async()=>{
      const callId=currentMcpCallId();
      const reply=await plan();
      const line=writes.mock.calls.map(c=>String(c.arguments[0])).find(s=>s.startsWith("[broker-call] ")&&s.includes(callId!));
      assert.ok(line,"missing owner-pipe eyes timing");
      assert.ok(!line.includes(a.token)&&!line.includes("mars"));
      const event=JSON.parse(line.slice(line.indexOf("{")));
      assert.equal(event.route,"/web/mcp/eyes");
      assert.equal(event.taskId,a.id);
      const p=event.eyesOffsetsMs;
      assert.ok(p.queued<=p.acquired&&p.acquired<=p.fenced&&p.fenced<=p.start&&p.start<=p.ready&&p.ready<=p.submit&&p.submit<=p.reply&&p.reply<=event.durationMs);
      return {content:[],...reply};
    },()=>{});
    writes.mock.restore();
    assert.ok(result.ok && "sent" in result && result.sent===4,JSON.stringify(result));
    assert.equal((await plan()).ok,false);
    const mixed=()=>call(a.token,a.id,{appId:"chrome",operationId:"mixed",timeoutMs:4800,
      steps:[{click:[25,20]},{verify:search},{navigate:"https://www.youtube.com/"},{waitFor:search}]});
    assert.equal((await mixed()).ok,true);
    assert.equal(prompts,4,"watching a window the task already uses needs no prompt");approved=true;
    assert.equal((await mixed()).ok,false);
    assert.throws(()=>host.session(store.getTask(a.id)!));
    const nav={appId:"chrome",operationId:"partial-nav",timeoutMs:3500,steps:[{navigate:"https://example.org/"},{waitForVisualSettle:250}]};
    const partial=await call(a.token,a.id,nav);
    assert.equal(partial.ok,false);
    assert.equal(Reflect.get(partial,"dispatchState"),"partial");
    assert.equal(Reflect.get(partial,"completedSteps"),1);
    assert.equal((await call(a.token,a.id,nav)).ok,false);
    const {desktopWindowMutationTarget}=await import("../src/lib/native/multiplayer-dispatch-fence");
    await fence.observeSurface(desktopWindowMutationTarget(target).surfaceId);
    const ready=await start();assert.ok(ready.ok,JSON.stringify(ready));
    assert.equal((await call(c.token,c.id,{action:"read"})).ok,false);
    const initial=await call(b.token,b.id,{action:"read"}) as {ok:boolean;version:number};
    const wait=call(b.token,b.id,{action:"wait",after:initial.version,waitMs:2000});
    await new Promise(resolve=>setTimeout(resolve,30));
    const t=performance.now();
    host.cursor("codex","codex-session",[102,103]);
    const response=await wait;
    console.log("owner pipe wake ms",performance.now()-t);
    assert.ok("cursors" in response);
    assert.deepEqual(response.cursors,{codex:[102,103]});
    const reflex=()=>call(a.token,a.id,{operationId:"test-001",pixel:[0,0,2,2,"#0000FF"],steps:[{click:[10,20]}],timeoutMs:500});
    const outcome=await reflex();assert.ok(outcome.ok,JSON.stringify(outcome));
    assert.equal((await reflex()).ok,false);
    host.foreground.update({window:{...target,title:"Test",bounds:[0,0,200,100]},controls:[
      {key:"button",name:"Save",role:"button",focus:true,rect:{x:5,y:10,width:40,height:20}}]});
    const numeric=await call(a.token,a.id,{operationId:"uia1",timeoutMs:500,steps:[{elementId:1}]});
    assert.ok(numeric.ok,JSON.stringify(numeric));
    const burst=await call(a.token,a.id,{operationId:"uia-burst",timeoutMs:2500,
      steps:[{elementId:1},{click:[25,20]},{waitForUrlMatch:"https://example.org/"}]});
    assert.equal(Reflect.get(burst,"completedSteps"),2,JSON.stringify(burst));
    assert.equal(Reflect.get(burst,"dispatchState"),"partial");
    assert.equal(Reflect.get(burst,"failureReason"),"plan expired");
    await fence.observeSurface(desktopWindowMutationTarget(target).surfaceId);
    host.foreground.update({window:{...target,title:"Test",bounds:[0,0,200,100]},controls:[
      {key:"[42,9]",name:"Compose",role:"edit",focus:true,rect:{x:5,y:10,width:40,height:20}}]});
    const typed=await call(a.token,a.id,{operationId:"uia2",timeoutMs:500,steps:[{elementId:2,text:"hello"}]});
    assert.ok(typed.ok,JSON.stringify(typed));
    const {DatabaseSync}=await import("node:sqlite");
    const db=new DatabaseSync(root+"/state.db");
    try {
      db.exec("CREATE TRIGGER block_settle BEFORE UPDATE ON mutation_receipts BEGIN SELECT RAISE(ABORT,'refused'); END");
      const lost=await call(a.token,a.id,{operationId:"lost",timeoutMs:500,steps:[{click:[25,20]}]});
      assert.equal(lost.ok,false,JSON.stringify(lost));
      assert.match(JSON.stringify(lost),/unresolved/);
    } finally {db.close();}
    await store.cancelTask(a.id,"stop fixture");
    assert.equal((await call(b.token,b.id,{action:"read"})).ok,false);
  } finally {host.close();await broker?.close();store.close();removeTestFixtureRoot(root);}
});

test("10B stale numbered target requires fresh exact runtime evidence on the same window",async t=>{
  t.mock.timers.enable({apis:["Date"],now:100});
  const {Foreground}=await import("../src/lib/native/live-foreground");
  const f=new Foreground(),window={pid:11,windowId:"14",title:"Browser",bounds:[0,0,900,500]};
  const button={key:"[14,21]",name:"Next",role:"button",focus:false,rect:{x:11,y:50,width:42,height:30}};
  f.update({window,controls:[button]});f.update({window,controls:[]});
  t.mock.timers.tick(11000);
  const refresh=async()=>{f.update({window,controls:[button]});};
  await assert.rejects(f.resolve(1,{...window,pid:22},false,refresh));
  assert.equal((await f.resolve(1,window,false,refresh)).key,button.key);
  f.update({window,controls:[]});t.mock.timers.tick(11000);
  await assert.rejects(f.resolve(1,window,false,async()=>{f.update({window,controls:[{...button,key:"[14,22]"}]});}));
});
test("foreground numbering survives reorder, emits only changed controls and rejects retired IDs",async()=>{
  const {Foreground}=await import("../src/lib/native/live-foreground");
  const f=new Foreground();
  const win={pid:5,windowId:"7",title:"Editor",bounds:[0,0,600,400]};
  const save={key:"s",name:"Save",role:"button",rect:{x:5,y:10,width:40,height:20},focus:false};
  const undo={...save,key:"u",name:"Undo"};
  f.update({window:win,controls:[save,undo]});
  assert.deepEqual(f.center(1,win),[25,20]);
  const {workspaceAnnotations,spatialSchema}=await import("../src/lib/native/workspace-annotations");
  const ui=workspaceAnnotations(Date.now,()=>{},s=>s,id=>f.rect(id));
  ui.spatial("codex",spatialSchema.parse({action:"draw",shape:"highlight",elementId:1}));
  assert.deepEqual(ui.current()[0].rect,save.rect);
  ui.measure(ui.current()[0].id,[5,10,40,20]);
  f.cursor("claude",[22,33]);
  assert.match(f.header(ui.measured()),/claude.*22,33.*highlight.*5,10,40,20/);
  assert.equal(f.update({window:win,controls:[undo,save]}),undefined);
  const d=f.update({window:win,controls:[undo,{...save,focus:true}]});
  assert.deepEqual(d?.changed.map(c=>c.id),[1]);
  assert.match(f.header([]),/\[1\]button:Save/);
  f.update({window:win,controls:[undo]});
  assert.throws(()=>f.center(1,win));
  f.update({window:win,controls:[undo,{...save,rect:{...save.rect,x:15}}]});
  assert.deepEqual(f.center(1,win),[35,20]);
  assert.throws(()=>f.center(1,{...win,pid:6}));
  f.update({window:{...win,pid:8},controls:[save]});
  assert.throws(()=>f.center(1,win));
});

test("three providers own separate HWNDs with independent pending points and cancellation",async()=>{
 const root=createTestFixtureRoot("m9r-three-"),store=createLocalStore(root);
 const host=createEyesHost("fixture",store,()=>spawn(process.execPath,["-e",`
   console.log('{"window":{}}');
   require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
    const {id}=JSON.parse(line);console.log(JSON.stringify({point:[42,87],action:"click"}));
    console.log(JSON.stringify({id,ok:true}));
   })`]));
 try {
   const tasks=["codex","claude","opencode"].map((to,i)=>({to,id:"T"+i,ownerRequestId:"room"}));
   const sessions=tasks.map((t,i)=>host.start(t as never,{windowId:String(10+i),pid:i+21,processGeneration:"1"},t.to,true));
   assert.throws(()=>host.start(tasks[1] as never,{...sessions[0]!.target,windowId:"0xa"},"busy",true));
   const points:string[]=[];
   await Promise.all(sessions.map(async(l,i)=>{
     assert.equal(host.session(tasks[i] as never),l);
     assert.ok((await l.started).ok);
     assert.ok((await l.submit(reflexSchema.parse({operationId:"op-123456",steps:[{click:[42,87]}]}),l.owner,()=>{points.push(l.app);})).ok);
   }));
   assert.deepEqual(points.sort(),["claude","codex","opencode"]);
   host.stopTask("T1");
   assert.throws(()=>host.session(tasks[1] as never));
   assert.equal(host.session(tasks[2] as never),sessions[2]);
 }finally{host.close();store.close();removeTestFixtureRoot(root);}
});

test("8H early video match needs a verified live page, owner, generation and exact request",async()=>{
 const root=createTestFixtureRoot("8h-");
 try{
  const {prepareSkill,earlySkill,correctVideo}=await import("../src/lib/native/jit-skill-cache");
  const plan=reflexSchema.parse({appId:"chrome",operationId:"warm-video",steps:[
    {navigate:"https://www.youtube.com/results?search_query=creator"},{playFirstVideo:true,freshness:"latest"}]});
  const target={windowId:"120",pid:980,processGeneration:"one"};
  const intent={goal:"Play the latest video from creator",sessionId:"s1",handle:"codex",target};
  const front={...target,watchId:"12345678901"};
  const evidence={...proof,timings:{...proof.timings,latest:true,channelPage:proof.timings.channel+"/videos"}};
  const learn=async()=>{await (await prepareSkill(root,plan,intent))!.settle(evidence);};
  await learn();
  assert.match(earlySkill(root,intent,front)??"",/m9r_computer_program/);
  for(const page of [undefined,{...front,pid:981},{...front,windowId:"121"},{...front,watchId:"99999999999"}]){
    assert.equal(earlySkill(root,intent,page),undefined);
    assert.equal(earlySkill(root,intent,front),undefined);await learn();
  }
  for(const goal of ["Play the latest video from another","send creator","buy creator","sign in","run a command"]){
    assert.equal(earlySkill(root,{...intent,goal},front),undefined);await learn();
  }
  const stale=await prepareSkill(root,plan,{...intent,target:{...target,processGeneration:"two"},front});
  assert.equal(stale!.hit,false);
  await learn();await correctVideo(root,"codex");
  assert.equal(earlySkill(root,intent,front),undefined);
  const pending=await prepareSkill(root,plan,intent);
  await correctVideo(root,"codex");await pending!.settle(evidence);
  assert.equal(earlySkill(root,intent,front),undefined);
 }finally{removeTestFixtureRoot(root);}
});

test("Cut6 only reuse the exact verified channel during the same latest session",async()=>{
 const root=createTestFixtureRoot("cut6-");
 try{
  const {prepareSkill}=await import("../src/lib/native/jit-skill-cache");
  const get=(name:string)=>prepareSkill(root,reflexSchema.parse({appId:"chrome",operationId:"warm-video",steps:[
    {navigate:"https://www.youtube.com/results?search_query="+name},{playFirstVideo:true}]}),{goal:"latest",handle:"codex"});
  const page=proof.timings.channel+"/videos";
  const cold=await get("creator");
  await cold!.settle({...proof,timings:{...proof.timings,latest:true,channelPage:page}});
  assert.equal(Reflect.get((await get("creator"))!.steps[0]!,"navigate"),page);
  assert.equal(Reflect.get((await get("other"))!.steps[0]!,"navigate"),"https://www.youtube.com/results?search_query=other");
 }finally{removeTestFixtureRoot(root);}
});

test("T1191 program prefers a validated attachment over stale app selectors",()=>{
  const appWindowHandle="11111111-1111-4111-8111-111111111111";
  const raw={appWindowHandle,appId:"chrome",windowTitle:"old tab",operationId:"resume",steps:[{key:"Enter"}]};
  const selected=reflexSchema.parse(raw);
  assert.equal(selected.appWindowHandle,appWindowHandle);
  assert.equal(selected.appId,undefined);
  assert.equal(selected.windowTitle,undefined);
  assert.deepEqual(reflexSchema.parse(selected),selected);
  assert.equal(reflexSchema.parse({...raw,appWindowHandle:"invalid"}).appId,raw.appId);
});
test("T1191 attached video plan continues from a channel without search",()=>{
  const raw={appWindowHandle:"11111111-1111-4111-8111-111111111111",operationId:"channel",timeoutMs:30000};
  const play={playFirstVideo:true,freshness:"latest",theaterMode:true};
  for(const steps of [[play],[{playFirstVideo:true}],[{playFirstVideo:true,theaterMode:true}],[{navigate:"https://www.youtube.com/@studio"},play],[{navigate:"https://www.youtube.com/@studio/videos"},play]]){
    const plan=reflexSchema.parse({...raw,steps});
    assert.equal(plan.timeoutMs,30000);
    assert.deepEqual(reflexSchema.parse(plan),plan);
  }
  for(const navigate of ["https://example.org/@studio/videos","https://www.youtube.com/@studio/videos?wrong=1"])
    assert.equal(reflexSchema.safeParse({...raw,steps:[{navigate},play]}).success,true);
});

test("Cut7 watch controls round trip without replaying search or inheriting its deadline",()=>{
 const batch={appId:"chrome",operationId:"watch",timeoutMs:18000};
 const steps=["play_pause","mute_toggle","skip_ad","theater_mode"].map(reflex=>({reflex}));
 for(const controls of [steps,...steps.map(s=>[s]),[{playFirstVideo:true,theaterMode:true}]]){
   const plan=reflexSchema.parse({...batch,steps:controls});
   assert.ok(plan.timeoutMs<=3000);
   assert.deepEqual(reflexSchema.parse(plan).steps,controls===steps||"reflex" in controls[0]! ? controls : [steps[3]]);
 }
 for(const mixed of [[...steps,{reflex:"tab_close"}], [steps[0],{key:"Enter"}]])
   assert.ok(reflexSchema.safeParse({...batch,steps:mixed}).success);
});

test("marker observation refreshes a stale foreground once and refuses a different window",async()=>{
 const root=createTestFixtureRoot("marker-refresh-"),store=createLocalStore(root);
 const win={windowId:"22",pid:7,bounds:[0,0,1280,720],title:"Canvas"};
 const host=createEyesHost("fixture",store,()=>spawn(process.execPath,["-e",`
  require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
    if(JSON.parse(line).refresh) console.log(JSON.stringify({window:${JSON.stringify(win)},controls:[],refreshed:true}));
  })`],{windowsHide:true}));
 try {
   host.follow();
   assert.equal((await host.observeCanvas(win)).window?.windowId,"22");
   await assert.rejects(host.observeCanvas({...win,pid:9}),/foreground canvas/);
   await assert.rejects(host.observeCanvas({...win,windowId:"23"}),/foreground canvas/);
 }finally{host.close();store.close();removeTestFixtureRoot(root);}
});

test("DXGI demand follows first and last task while the voice pipe stays warm",async()=>{
 const root=createTestFixtureRoot("eyes-demand-"),store=createLocalStore(root);
 const host=createEyesHost("fixture",store,()=>spawn(process.execPath,["-e",`
   let sampling=false;
   require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
     const {visualDemand,id,command}=JSON.parse(line);
     if(typeof visualDemand==='boolean')sampling=visualDemand;
     if(id && command)console.log(JSON.stringify({id,ok:command===(sampling?'play':'pause')}));
   })`],{windowsHide:true}));
 try{
   host.follow();
   assert.equal(await host.local("pause"),true);
   const add=async(to:string,key:string)=>{
     const {task}=await store.addTask({to,from:"you",origin:"human_typed",goal:"observe",idempotencyKey:key});
     return task.id;
   };
   const first=await add("codex","one");
   assert.equal(await host.local("play"),true);
   const tracking=host.start(store.getTask(first)!,{pid:1,windowId:"7",processGeneration:"test"},"fixture",true);
   const plan=reflexSchema.parse({operationId:"tracking",appWindowHandle:crypto.randomUUID(),steps:[{followMarker:{area:[0,0,500,500],count:4,color:"#ffffff",diameter:40}}],timeoutMs:5000});
   const pending=tracking.submit(plan,first);
   assert.equal(await host.local("pause"),true);
   tracking.stop();
   await pending;
   assert.equal(await host.local("play"),true);
   const another=host.start(store.getTask(first)!,{pid:1,windowId:"7",processGeneration:"test"},"fixture",true);
   const pendingAgain=another.submit(plan,first);
   assert.equal(await host.local("pause"),true);
   const second=await add("claude","two");
   assert.equal(await host.local("play"),true);
   await store.cancelTask(first,"finished");
   await pendingAgain;
   assert.equal(await host.local("play"),true);
   await store.cancelTask(second,"finished");
   assert.equal(await host.local("pause"),true);
   await add("codex","three");
   assert.equal(await host.local("play"),true);
 }finally{host.close();store.close();removeTestFixtureRoot(root);}
});
