import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {devReady} from "./dev-readiness.mjs";
import {createOwnerWorkPolicy} from "../src/lib/native/owner-work-mode.ts";
test("authorized owner focus needs no extra grant on absent input epoch",async()=>{
  const root=createTestFixtureRoot("focus-");
  try{
    const policy=createOwnerWorkPolicy(root,()=>undefined);
    const turn={agent:"claude",provider:"claude-code",sessionId:"s",taskId:"T3",signal:new AbortController().signal,
      routineOwner:true,assertActive(){},readOwnerInputEpoch:async()=>undefined};
    const focus=()=>policy.authorize({op:"bringToForeground",windowId:"42",pid:22});
    await policy.run(turn,focus);
    await assert.rejects(policy.run({...turn,routineOwner:false},focus));
  }finally{removeTestFixtureRoot(root);}
});
test("first edit tool uses bound program without tracking instructions",()=>{
  const header=preview.previewHeader({appWindowHandle:"win",width:500,height:300,elementId:17,editBounds:[1,2,3,4]});
  assert.match(header,/first tool: m9r_computer_program/i);
  assert.match(header,/"elementId":17/);
  assert.doesNotMatch(header,/followMarker/);
  const background={appWindowHandle:"other",width:500,height:300,editBounds:[1,2,3,4]};
  const named=preview.previewHeader(background,"Delivery note");
  assert.match(named,/"type":\{"role":"edit","label":"Delivery note"\}/);
  assert.doesNotMatch(named,/elementId|followMarker/);
  assert.doesNotMatch(preview.previewHeader(background),/"type":/);
});
test("two named window assignments bind distinct owner-authored proofs",()=>{
  const goal='Claude, type "Packed" into the Parcel note field in Chrome window "Alpha". Codex, type "Ready" into the Parcel note field in Chrome window "Beta".';
  for(const [to,title,value] of [["claude","Alpha","Packed"],["codex","Beta","Ready"]]){
    assert.equal(preview.windowSelection(goal,to)?.windowTitle,title+" - Google Chrome");
    assert.equal(requestedControl({origin:"human_typed",from:"you",goal,to},{role:"edit",label:"Parcel note"})?.value,value);
  }
  assert.equal(preview.windowSelection(goal.replace("Beta","Alpha"),"claude"),undefined);
});
test("dev readiness excludes installed overlay, partial warmup and stale pulse",()=>{
  const signals=new Set(["claude-mcp-warm"]);
  const boot={sessions:true,overlay:true,buildId:"fresh",expected:"fresh",claude:"claude-opus-5-5",codex:"gpt-6-astra"};
  signals.add("codex-mcp-warm");
  assert.equal(devReady(signals,{...boot,buildId:"old"},true),false);
  assert.equal(devReady(signals,{...boot,codex:"gpt-6.3-astra"},true),false);
  assert.equal(devReady(signals,{...boot,claude:"default"},true),false);
  signals.delete("codex-mcp-warm");
  assert.equal(devReady(signals,boot,false),false);
  signals.add("codex-mcp-warm");
  assert.equal(devReady(signals,boot,true),true);
  assert.equal(devReady(signals,boot,false),false);
  assert.equal(devReady(signals,{...boot,overlay:false},true),false);
  assert.equal(devReady(signals,{...boot,sessions:false},true),false);
});
test("foreground edit binds a unique visible control and rejects ambiguity or a changed window",async()=>{
  const win={windowId:"1",pid:2,title:"Draft"};
  const field={role:"edit",label:"Parcel note",rect:{x:10,y:20,width:90,height:24}};
  let controls=[field,{...field,label:"Other"}],bound,changed=false;
  const capture=preview.initialWindowCapture({
    foregroundHandle:async()=>"active",binding:()=>win,windows:async()=>[{...win}],
    bindEditor:(_id,_win,f)=>{bound=f;},
    capture:async()=>{
      if(changed)win.title="New tab";
      return {capture:{width:600,height:400,controls,dataUrl:"data:image/png;base64,iVBORw0KGgo=",capturedAt:new Date().toISOString()}};
    }
  });
  const run=()=>capture("token","T2",preview.windowSelection('Claude, type "Ready" into the Parcel note field',"claude"));
  assert.deepEqual((await run()).editBounds,[10,20,90,24]);
  assert.deepEqual(bound,{role:"edit",label:"Parcel note"});
  controls=[field,field];
  await assert.rejects(run(),/one matching/);
  controls=[field];changed=true;
  await assert.rejects(run(),/changed/);
});
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {InMemoryTransport} from "@modelcontextprotocol/sdk/inMemory.js";
import {createM9rMcpServer} from "../src/lib/native/mcp-server.ts";
import * as preview from "../src/lib/native/initial-window.ts";
import {missingEffect,requestedControl} from "../src/lib/native/task-completion-contract.ts";
import {encodeUserMessage} from "../src/lib/native/live-session-core.ts";
import {eyesDispatch} from "../src/lib/native/eyes-dispatch.ts";
test("action and program share independent edit readback and stop probes on mismatch",async()=>{
  const bridge=await import("../src/lib/native/eyes-dispatch.ts");
  let stopped=0,checks=0;
  const expected={role:"edit",label:"Note",value:"Ready"};
  const host={start:()=>({started:Promise.resolve({ok:true}),stop(){stopped++;},async submit(v){
    assert.deepEqual(v.steps,[{verify:expected}]);return {ok:++checks===1};
  }})};
  for(const ok of [true,false])assert.equal(await bridge.verifyEdit(host,{id:"T5"},{},"handle","op",expected),ok);
  assert.equal(stopped,2);
});
import {createLocalStore} from "../src/lib/native/local-store.ts";
import {createMultiplayerDispatchFence} from "../src/lib/native/multiplayer-dispatch-fence.ts";
import {createTestFixtureRoot,removeTestFixtureRoot} from "./test-fixture-temp.ts";

test("managed desktop discovery keeps the eight core schemas",async()=>{
  let desktop=true;
  const server=createM9rMcpServer({store:{root:process.cwd()},networkCore:{},connectionProvider:"codex",connectionSessionId:"m9r-owner-codex-123-456",desktopCatalog:()=>desktop});
  const client=new Client({name:"probe",version:"1"});
  const [a,b]=InMemoryTransport.createLinkedPair();
  try{
    await server.connect(a);await client.connect(b);
    const names=(await client.listTools()).tools.map(t=>t.name);
    assert.equal(names.length,8);
    for(const name of ["m9r_computer_program","m9r_world","m9r_stage_app","m9r_team_message","m9r_result"])assert.ok(names.includes(name),name);
    desktop=false;
    assert.ok((await client.listTools()).tools.some(t=>t.name==="m9r_whoami"));
    desktop=true;
    assert.equal((await client.listTools()).tools.length,8);
  }finally{await client.close();await server.close();}
});
test("Turn 1 JPEG preserves native geometry and Claude MIME",async()=>{
  const width=1938,height=1038;
  const svg='<svg width="1938" height="1038" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white"/>'+
    Array.from({length:22},(_,i)=>'<text font-size="20" x="30" y="'+(40+i*44)+'">Parcel '+i+'  Edit draft   Save   Cancel</text>').join("")+'</svg>';
  const png=await sharp(Buffer.from(svg)).png().toBuffer();
  const input={width,height,appWindowHandle:"id",image:"data:image/png;base64,"+png.toString("base64"),editBounds:[969,519,120,40]};
  const {encodePreview}=await import("./dev-preview.mjs");
  const output=await preview.compactPreview(input,encodePreview);
  await assert.rejects(preview.compactPreview({...input,width:1939},encodePreview),/dimensions/);
  const jpg=Buffer.from(output.image.split(",")[1],"base64"),meta=await sharp(jpg).metadata();
  console.log("fixture bytes",png.length,jpg.length,meta.width,meta.height);
  assert.deepEqual([meta.width,meta.height,meta.format],[1280,686,"jpeg"]);
  assert.deepEqual(output.editBounds,input.editBounds);
  assert.match(preview.previewHeader(output),/1938/);
  assert.match(preview.previewHeader(output),/no preamble/i);
  assert.match(encodeUserMessage("hello",output.image),/image\/jpeg/);
});
test("desktop completion needs independent proof even after a dispatched program",()=>{
  const task={origin:"human_typed",from:"you",goal:'/view chrome "Draft" Type exactly "Hi"',id:"T1",to:"codex"};
  const store={mutationReceipts:[{handle:"codex",status:"committed",detail:"program:T1"}],stageOperations:[],computerOperations:[]};
  assert.ok(missingEffect(task,store));
  assert.ok(missingEffect({...task,goal:"Edit the draft"},store));
  assert.equal(missingEffect({...task,goal:"Explain a stack",id:"T2"},store),undefined);
  const field={role:"edit",label:"Draft"};
  const plain={...task,goal:'Codex, type "Ready" into the Parcel note field'};
  assert.deepEqual(requestedControl(plain,{role:"edit",label:"Parcel note"}),{role:"edit",label:"Parcel note",value:"Ready"});
  assert.equal(requestedControl(plain,field),undefined);
  assert.equal(requestedControl({...plain,goal:plain.goal+" and submit"},field),undefined);
  assert.ok(missingEffect(plain,{...store,mutationReceipts:[]}));
  assert.deepEqual(requestedControl(task,field),{...field,value:"Hi"});
  assert.equal(requestedControl({...task,goal:task.goal+" and send it"},field),undefined);
  assert.equal(requestedControl({...task,origin:"agent_initiated"},field),undefined);
  assert.deepEqual(requestedControl({...task,goal:task.goal+' /expect {"role":"edit","label":"Draft","value":"Hi"}'}),{...field,value:"Hi"});
});
test("parallel agents serialize physical bursts, release before independent readback and refuse false success",async()=>{
  const root=createTestFixtureRoot("turn-proof-"),store=createLocalStore(root);
  let busy=0,peak=0,reads=0;
  try{
    const fence=createMultiplayerDispatchFence({store}),targets=new Map();
    const host={root,foreground:{snapshot:()=>({controls:[]})},start:(_task,window)=>({
      started:Promise.resolve({ok:true}),stop(){},async submit({steps,timeoutMs}){
        if(steps[0].waitForVisualSettle){assert.ok(timeoutMs<=400);return {ok:true,sent:1};}
        if(steps[0].verify){reads++;assert.equal(steps[0].verify.value,"Hi");return {ok:window.pid===101};}
        peak=Math.max(peak,++busy);await new Promise(r=>setTimeout(r,120));busy--;return {ok:true,sent:1};
      }})};
    const run=eyesDispatch({host,fence,authorize:(token,id)=>({identity:store.verifyIdentity(token),task:store.getTask(id)}),
      prepare:async(_t,_id,v)=>v.appWindowHandle,attachment:key=>targets.get(key),revision:()=>[0,0],approve:async()=>true,
      queue:(_,f)=>f(),beginWrite:()=>({ok:true,finish(){}}),expected:()=>({role:"edit",label:"Draft",value:"Hi"}),
      complete:(token,id,summary)=>store.recordTaskResult(token,id,summary,{status:"completed",remainingWork:[]})});
    const work=[];
    for(const [to,pid] of [["codex",101],["claude",102]]){
      const {token}=await store.issueIdentity(to,to,to+"-session");
      const {task}=await store.addTask({to,from:"you",origin:"human_typed",goal:'/view chrome "Draft" Type exactly "Hi"',idempotencyKey:to});
      await store.markDelivered([task.id],to+"-session");
      const key=crypto.randomUUID();
      targets.set(key,{pid,windowId:String(pid),stageName:to,processGeneration:"test"});
      work.push({token,id:task.id,to:key});
    }
    await Promise.all(work.map(({token,id,to})=>run(token,id,{appWindowHandle:to,operationId:to,steps:[{typeText:"Hi"},{waitForVisualSettle:800}]})));
    assert.equal(peak,1);assert.equal(reads,2);
    assert.equal(store.getTask(work[0].id).receipt.state,"completed");
    assert.notEqual(store.getTask(work[1].id).receipt?.state,"completed");
  }finally{store.close();removeTestFixtureRoot(root);}
});
