import assert from "node:assert/strict";
import {checkedPreview,previewHeader} from "../src/lib/native/initial-window";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync as removePath } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CodexAppServerAdapter, type CodexAppServerAdapterOptions } from "@/lib/bridge/codex-app-server-adapter";
import { createManagedProviderOwner } from "@/lib/native/managed-provider-owner";
import { createCodexAppServerManagedProviderConnection } from "@/lib/native/managed-provider-adapters";
import { createLocalStore as createLocalStoreBase } from "@/lib/native/local-store";
import { createM9rMcpServer } from "@/lib/native/mcp-server";
import { createMultiplayerRuntime } from "@/lib/native/multiplayer-runtime";
import { createMultiplayerInboxDelivery } from "@/lib/native/multiplayer-inbox-delivery";
import { createWebUiBridge } from "@/lib/native/web-ui-bridge";
import type {
  ManagedProviderConnection,
  ManagedProviderConnectionProfile,
  ManagedProviderConnectionSnapshot,
  ManagedProviderEvent,
  ManagedProviderModelApply,
  ManagedProviderTask,
} from "@/lib/native/managed-provider-contract";

const testStores = new Map<string, ReturnType<typeof createLocalStoreBase>[]>();
function createLocalStore(root: string, deps?: Parameters<typeof createLocalStoreBase>[1]) {
  const store = createLocalStoreBase(root, deps);
  const stores = testStores.get(root) ?? [];
  stores.push(store);
  testStores.set(root, stores);
  return store;
}
function closeStores(root:string) {
  for (const store of testStores.get(root) ?? []) store.close();
  testStores.delete(root);
}
function rmSync(path: Parameters<typeof removePath>[0], options: Parameters<typeof removePath>[1]) {
  closeStores(String(path));
  removePath(path, {maxRetries:5,retryDelay:100,...options});
}

/** A connection whose `send` blocks on a gate the test controls, so a turn can be held "active"
 * long enough to queue a follow-up message and then stop/pause before letting it finish. */
function gatedConnection(profile: ManagedProviderConnectionProfile) {
  let generation = 0;
  let status: ManagedProviderConnectionSnapshot["status"] = "stopped";
  let release = () => {};
  let gate: Promise<void> | undefined = new Promise<void>((resolve) => { release = resolve; });
  const modelApply: ManagedProviderModelApply = { ok: true, applies: "next-turn" };
  const sent: ManagedProviderTask[] = [];
  const connection: ManagedProviderConnection = {
    profile,
    start: async () => { generation += 1; status = "ready"; return { connectionId: profile.connectionId, generation }; },
    send: async function* (task: ManagedProviderTask): AsyncIterable<ManagedProviderEvent> {
      sent.push(task);
      yield { kind: "accepted" };
      if (gate) await gate;
      yield { kind: "result", text: "done", isError: false };
    },
    interrupt: async () => undefined,
    cancel: async () => undefined,
    pause: async () => undefined,
    resume: async () => undefined,
    status: () => ({ ...profile, status, generation }),
    readiness: () => ({ healthy: status === "ready" }),
    capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation, models: [], currentModel: null, currentEffort: null }),
    applyModelSelection: async () => modelApply,
    continuation: () => undefined,
    drain: async () => undefined,
    stop: async () => { status = "stopped"; },
  };
  return {
    connection,
    sent,
    /** Hold the next/current turn's `send` open until `release()` is called. */
    holdOpen() { gate = new Promise<void>((resolve) => { release = resolve; }); },
    release() { release(); },
  };
}

async function waitForOwnerTurn(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 500 && !predicate(); attempt++) await new Promise(done => setTimeout(done, 10));
  assert.ok(predicate(), "owner turn did not reach the expected state");
}

test("Unified cold voice dispatch durably prepares owner work and claims it in at most two startup writes",async()=>{
 const root=mkdtempSync(join(tmpdir(),"m9r-start-")), store=createLocalStore(root),writes:string[]=[];
 let gate:ReturnType<typeof gatedConnection>|undefined;
 const ui=createWebUiBridge();let session="",token="";
 const owner=createManagedProviderOwner({agents:[{handle:"codex",provider:"codex",folder:root}],storeRoot:root,repoRoot:root,brokerPort:0,
  verifiedRuntimeBuildId:"b".repeat(64),env:{},store:new Proxy(store,{get(s,k){
   const fn=Reflect.get(s,k);
   return ["addTask","setDelivery","prepareLogicalTaskContext","claimProviderDelivery","recordTaskRuntimeBuild"].includes(String(k))?
    (...args:unknown[])=>{writes.push(String(k));return Reflect.apply(fn,s,args);}:fn;
  }}),onEvent:ui.onSessionEvent,createConnection:(p,c)=>{session=c.sessionId;token=c.token;return (gate=gatedConnection(p)).connection;}});
 ui.attachSessions(owner);
 try{
  const start=performance.now();
  ui.voice({mode:"solo",members:["codex"]});
  ui.handleExtensionMessage({type:"ui-command",text:"@codex could you draw a circle?",context:{},requestId:"voice-origin"});
  await waitForOwnerTurn(()=>!!gate?.sent.length);
  console.log("Unified startup",performance.now()-start,writes);
  assert.doesNotMatch(store.getTask("T1")!.goal,/Room \(untrusted|Live solo call/);
  assert.match(gate!.sent[0]!.prompt,/Live solo call/);
  assert.ok(store.getTask("T1")?.logicalContext);
  assert.deepEqual(store.getTask("T1")?.runtimeBuildIds,["b".repeat(64)]);
  assert.deepEqual(writes.filter(w=>w!=="setDelivery"||writes.indexOf(w)<writes.indexOf("claimProviderDelivery")),["addTask","claimProviderDelivery"]);
  const mcp=createM9rMcpServer({store,connectionSessionId:session,connectionProvider:"codex",
    web:{spatialOverlay:async(t:string,v:{shape:string})=>({ok:t===token && v.shape==="circle"})} as never});
  try{
    const tools=(mcp as unknown as {_registeredTools:Record<string,{handler(args:unknown):Promise<{isError:boolean}>}>})._registeredTools;
    const reply=await tools.m9r_spatial_overlay!.handler({token,action:"draw",shape:"circle",x:10,y:100,width:80,height:80});
    assert.equal(reply.isError,false);
  }finally{await mcp.close();}
 }finally{gate?.release();ui.close();await owner.shutdown();rmSync(root,{recursive:true,force:true});}
});

test("each fresh owner work turn reasserts its task boundary on the same provider generation", async () => {
  const observedGoals: string[] = [];
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-task-grounding-"));
  const store = createLocalStore(root);
  let gated: ReturnType<typeof gatedConnection> | undefined;
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, worldHeader: ({goal}) => { observedGoals.push(goal); return "Live world [1] Save"; }, createConnection: (profile) => (gated = gatedConnection(profile)).connection });
  try {
    assert.equal((await owner.deliver("codex", "Inspect the first document.")).ok, true);
    await waitForOwnerTurn(() => gated?.sent.length === 1);
    gated!.release();
    await waitForOwnerTurn(() => !owner.snapshot()[0]?.activeTaskId);

    assert.equal((await owner.deliver("codex", "Inspect the second document.")).ok, true);
    await waitForOwnerTurn(() => gated?.sent.length === 2);
    const [first, second] = gated!.sent;
    assert.deepEqual(observedGoals, ["Inspect the first document.", "Inspect the second document."]);
    assert.equal(first?.generation, 1);
    assert.equal(second?.generation, 1, "the regression requires a reused provider process generation");
    for (const turn of [first,second]) assert.match(turn?.prompt ?? "", /Live world \[1\] Save/);
    assert.match(first?.prompt ?? "", /M9R work-turn boundary for task T1/);
    assert.match(second?.prompt ?? "", /M9R work-turn boundary for task T2/);
    assert.match(second?.prompt ?? "", /The latest owner instruction below governs this turn/);
  } finally { gated?.release(); await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("broker-verified owner receipt reaches Notch once before the provider returns",async()=>{
  const {createMultiplayerDispatchFence,desktopWindowMutationTarget}=await import("../src/lib/native/multiplayer-dispatch-fence");
  const root=mkdtempSync(join(tmpdir(),"m9r-early-")),store=createLocalStore(root);
  const done:string[]=[];
  let gate:ReturnType<typeof gatedConnection>|undefined,token="",sessionId="";
  const owner=createManagedProviderOwner({agents:[{handle:"codex",provider:"codex",folder:root}],storeRoot:root,
    repoRoot:root,brokerPort:0,store,env:{},onEvent:e=>{if(e.kind==="result"&&e.completedTaskId)done.push(e.completedTaskId);},
    createConnection:(p,c)=>{token=c.token;sessionId=c.sessionId;return (gate=gatedConnection(p)).connection;},
    initialWindow:async()=>({appWindowHandle:"window",width:200,height:100,image:"data:image/png;base64,iVBORw0KGgo="})});
  try{
    await owner.deliver("codex",'/view chrome "Notes" Type exactly "Hi"');
    await waitForOwnerTurn(()=>!!gate?.sent.length);
    const id=gate!.sent[0]!.taskId;
    const report=()=>store.recordTaskResult(token,id,"Verified.",{status:"completed",remainingWork:[]});
    assert.equal((await report()).ok,false);
    const fence=createMultiplayerDispatchFence({store});
    const target=desktopWindowMutationTarget({pid:101,windowId:"35",processGeneration:"test"});
    const begun=await fence.begin({agent:"codex",provider:"codex",sessionId,operationId:"fixture",target,
      expectedMutationRevision:fence.surfaceRevision(target.surfaceId),expectedSurfaceMutationRevision:fence.surfaceMutationRevision(target.surfaceId)});
    assert.ok(begun.ok&&!begun.duplicate);
    await begun.transaction.commit({status:"applied",detail:"verified:"+id});
    assert.ok((await report()).ok);
    assert.deepEqual(done,[id]);
    gate!.release();
    await waitForOwnerTurn(()=>!owner.snapshot()[0]?.activeTaskId);
    assert.deepEqual(done,[id]);
  }finally{gate?.release();await owner.shutdown();store.close();rmSync(root,{recursive:true,force:true});}
});
test("named Notch edits route distinct previews to both agents",async()=>{
  const root=mkdtempSync(join(tmpdir(),"m9r-pair-")),store=createLocalStore(root),ui=createWebUiBridge();
  const gates=new Map<string,ReturnType<typeof gatedConnection>>();
  const owner=createManagedProviderOwner({agents:[{handle:"codex",provider:"codex",folder:root},{handle:"claude",provider:"claude-code",folder:root}],storeRoot:root,
    repoRoot:root,brokerPort:0,store,env:{},onEvent:ui.onSessionEvent,createConnection:p=>{
      const gate=gatedConnection(p);gates.set(p.handle,gate);return gate.connection;
    },initialWindow:async(_token,_id,s)=>({image:"data:image/png;base64,iVBORw0KGgo=",width:800,height:600,appWindowHandle:s.windowTitle!})});
  try{
    ui.attachSessions(owner);
    ui.handleExtensionMessage({type:"ui-command",text:'Claude, type "Packed" into the Parcel note field in Chrome window "Alpha". Codex, type "Ready" into the Parcel note field in Chrome window "Beta".',context:{},requestId:"pair-edit"});
    await waitForOwnerTurn(()=>["claude","codex"].every(h=>gates.get(h)?.sent.length===1));
    for(const [h,title] of [["claude","Alpha"],["codex","Beta"]] as const){
      const request=gates.get(h)!.sent[0]!;
      assert.ok(request.image);
      assert.ok(request.prompt.includes(title+" - Google Chrome"));
    }
  }finally{for(const g of gates.values())g.release();ui.close();await owner.shutdown();rmSync(root,{recursive:true,force:true});}
});

test("plain Notch edit attaches the foreground preview to Codex",async()=>{
  const root=mkdtempSync(join(tmpdir(),"m9r-edit-")),store=createLocalStore(root),ui=createWebUiBridge();
  let gated:ReturnType<typeof gatedConnection>|undefined;
  const image="data:image/png;base64,iVBORw0KGgo=";
  const owner=createManagedProviderOwner({agents:[{handle:"codex",provider:"codex",folder:root}],storeRoot:root,
    repoRoot:root,brokerPort:0,store,env:{},onEvent:ui.onSessionEvent,createConnection:p=>(gated=gatedConnection(p)).connection,
    initialWindow:async()=>({image,width:800,height:600,appWindowHandle:"active-edit"})});
  try{
    ui.attachSessions(owner);
    ui.handleExtensionMessage({type:"ui-command",text:'Codex, type "Ready" into the Parcel note field',context:{},requestId:"typed-edit"});
    await waitForOwnerTurn(()=>gated?.sent.length===1);
    assert.equal(gated!.sent[0]!.image,image);
    assert.match(gated!.sent[0]!.prompt,/active-edit/);
  }finally{gated?.release();ui.close();await owner.shutdown();rmSync(root,{recursive:true,force:true});}
});

test("explicit owner window observation reaches only the requested first provider turn", async () => {
  const root=mkdtempSync(join(tmpdir(),"m9r-window-")),store=createLocalStore(root);
  let gated:ReturnType<typeof gatedConnection>|undefined;
  const image="data:image/png;base64,iVBORw0KGgo=";
  const ui=createWebUiBridge();
  const calls:string[]=[];
  const owner=createManagedProviderOwner({agents:[{handle:"codex",provider:"codex",folder:root}],storeRoot:root,
    worldHeader:()=>"Other window [811]button:Private inbox",
    roleHeader:()=>"Owner role assignments: Codex planner",
    repoRoot:root,brokerPort:0,store,env:{},onEvent:ui.onSessionEvent,createConnection:p=>(gated=gatedConnection(p)).connection,
    initialWindow:async (_token,id,selection)=>{
      assert.ok(selection.windowId);
      calls.push(id,selection.windowId);
      const rect={x:30,y:40,width:100,height:20};
      const button={role:"button",label:"Select region",rect};
      const capture={dataUrl:image,width:800,height:600,capturedAt:new Date().toISOString(),controls:[
        button,{...button,label:"Duplicate"},{...button,label:"duplicate"},
        {...button,role:"edit",label:"Private field"},{...button,label:"Offscreen",rect:{...rect,x:-200}}
      ]};
      const started=Date.parse(capture.capturedAt);
      assert.doesNotMatch(previewHeader(checkedPreview("opaque-handle",{...capture,controlsTruncated:true},started)),/Select region|editBounds/);
      const field=capture.controls[3]!;
      for(const controls of [[field,field],[{...field,rect:{...rect,x:-1}}],[{...field,rect:{...rect,width:0}}]])
        assert.doesNotMatch(previewHeader(checkedPreview("opaque-handle",{...capture,controls},started)),/editBounds|Private field/);
      return checkedPreview("opaque-handle",capture,started);
    }});
  try {
    ui.attachSessions(owner);
    ui.handleExtensionMessage({type:"ui-command",text:'@codex /view chrome 123 "Notes" Inspect the window',context:{},requestId:"view-typed"});
    await waitForOwnerTurn(()=>gated?.sent.length===1);
    const turn=gated!.sent[0]!;
    assert.deepEqual(calls,[turn.taskId,"123"]);
    assert.equal(turn.image,image);
    assert.match(turn.prompt,/opaque-handle/);
    assert.equal(turn.prompt.split("Inspect the window").length-1,1);
    assert.doesNotMatch(turn.prompt,/earlier, now-paused|Reobserve the current surface/);
    assert.match(turn.prompt,/"editBounds":\[30,40,100,20\]/);
    assert.match(turn.prompt,/Select region/);
    assert.doesNotMatch(turn.prompt,/duplicate|Private field|Offscreen/i);
    assert.doesNotMatch(turn.prompt,/Private inbox/);
    assert.match(turn.prompt,/Codex planner/);
    assert.ok(!turn.prompt.includes(image));
    gated!.release();
    await waitForOwnerTurn(()=>!owner.snapshot()[0]?.activeTaskId);
    await owner.deliver("codex",'Explain /view chrome 123 "Notes" without sharing');
    await waitForOwnerTurn(()=>gated?.sent.length===2);
    assert.equal(gated!.sent[1]!.image,undefined);
    assert.match(gated!.sent[1]!.prompt,/Private inbox/);
    assert.equal(calls.length,2);
  } finally { gated?.release(); await owner.shutdown(); rmSync(root,{recursive:true,force:true}); }
});

test("an owner message persisted after the current turn ends starts without another wakeup", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-turn-wakeup-"));
  const store = createLocalStore(root);
  const persistenceEntered = Promise.withResolvers<void>();
  const persistenceReleased = Promise.withResolvers<void>();
  let gated: ReturnType<typeof gatedConnection> | undefined;
  const owner = createManagedProviderOwner({
    agents: [{ handle: "codex", provider: "codex", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, env: {},
    store: {
      ...store,
      addTask: async (task) => {
        if (task.goal === "Open Calculator") {
          persistenceEntered.resolve();
          await persistenceReleased.promise;
        }
        return store.addTask(task);
      },
    },
    createConnection: profile => (gated = gatedConnection(profile)).connection,
  });
  const send = (text: string) => owner.deliverOwnerTurn!({ handle: "codex", text, intent: "work", requestId: text });
  try {
    assert.equal((await send("Open Notepad")).ok, true);
    await waitForOwnerTurn(() => gated?.sent.length === 1);
    const next = send("Open Calculator");
    await persistenceEntered.promise;
    gated!.release();
    await waitForOwnerTurn(() => !owner.snapshot()[0]?.activeTaskId);
    persistenceReleased.resolve();
    assert.equal((await next).ok, true);
    await waitForOwnerTurn(() => gated?.sent.length === 2);
    assert.deepEqual(gated!.sent.map(task => task.taskId), ["T1", "T2"]);
  } finally {
    persistenceReleased.resolve();
    gated?.release();
    await owner.shutdown();
    rmSync(root, { recursive: true, force: true });
  }
});

test("stopping an idle agent cancels the owner message still being saved", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-turn-stop-persistence-"));
  const store = createLocalStore(root);
  const persistenceEntered = Promise.withResolvers<void>();
  const persistenceReleased = Promise.withResolvers<void>();
  let gated: ReturnType<typeof gatedConnection> | undefined;
  const owner = createManagedProviderOwner({
    agents: [{ handle: "codex", provider: "codex", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, env: {},
    store: {
      ...store,
      addTask: async (task) => {
        persistenceEntered.resolve();
        await persistenceReleased.promise;
        return store.addTask(task);
      },
    },
    createConnection: profile => (gated = gatedConnection(profile)).connection,
  });
  const send = (text: string) => owner.deliverOwnerTurn!({ handle: "codex", text, intent: "work", requestId: text });
  try {
    const stopped = send("Open Calculator");
    await persistenceEntered.promise;
    assert.equal(owner.stop("codex"), true);
    persistenceReleased.resolve();
    assert.equal((await stopped).ok, false);
    assert.equal(store.getTask("T1")?.receipt?.state, "canceled");
    assert.equal(Boolean(gated), false);
    assert.equal((await send("Open Paint")).ok, true);
    await waitForOwnerTurn(() => gated?.sent.length === 1);
    assert.deepEqual(gated!.sent.map(task => task.taskId), ["T2"]);
    gated!.release();
    await waitForOwnerTurn(() => !owner.snapshot()[0]?.activeTaskId);
  } finally {
    persistenceReleased.resolve();
    gated?.release();
    await owner.shutdown();
    rmSync(root, { recursive: true, force: true });
  }
});

for (const initiallyBusy of [false, true]) {
  test(`simultaneous owner sends are delivered once with an empty ${initiallyBusy ? "busy" : "idle"} queue`, async () => {
    const root = mkdtempSync(join(tmpdir(), "m9r-owner-turn-concurrent-"));
    const store = createLocalStore(root);
    let gated: ReturnType<typeof gatedConnection> | undefined;
    const owner = createManagedProviderOwner({
      agents: [{ handle: "codex", provider: "codex", folder: root }],
      storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
      createConnection: profile => (gated = gatedConnection(profile)).connection,
    });
    const send = (text: string) => owner.deliverOwnerTurn!({ handle: "codex", text, intent: "work", requestId: text });
    try {
      if (initiallyBusy) {
        assert.equal((await send("Open Notepad")).ok, true);
        await waitForOwnerTurn(() => gated?.sent.length === 1);
      }
      const [first, duplicate, second] = await Promise.all([send("Open Calculator"), send("Open Calculator"), send("Open Paint")]);
      assert.ok(first.ok && second.ok && duplicate.ok);
      assert.equal(duplicate.mode, "duplicate");
      assert.equal(duplicate.taskId, first.taskId);
      await waitForOwnerTurn(() => gated?.sent.length === 1);
      gated!.release();
      await waitForOwnerTurn(() => gated?.sent.length === (initiallyBusy ? 3 : 2));
      assert.deepEqual(gated!.sent.slice(initiallyBusy ? 1 : 0).map(task => task.taskId), [first.taskId, second.taskId]);
    } finally {
      gated?.release();
      await owner.shutdown();
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test("T1174 binds direct desktop MCP tools while a separate warm Codex aside has none",async t=>{
  const root=mkdtempSync(join(tmpdir(),"m9r-codex-tools-")),store=createLocalStore(root);
  const ready:{osPid:number;redactedConnId:string;temperature:string;workId:string}[]=[];
  const write=process.stderr.write.bind(process.stderr);
  t.mock.method(process.stderr,"write",(line:string)=>{
    if(typeof line==="string"&&line.startsWith("[voice-director] ")&&line.includes('"stage":"aside_ready"'))
      ready.push(JSON.parse(line.slice(17)));
    return write(line);
  });
  const launches:CodexAppServerAdapterOptions[]=[];
  const sessions=t.mock.method(CodexAppServerAdapter.prototype,"createSession");
  const launch=CodexAppServerAdapter.prototype.launchServer;
  t.mock.method(CodexAppServerAdapter.prototype,"launchServer",function(this:CodexAppServerAdapter,input:Parameters<typeof launch>[0]){
    const opts=(this as unknown as {options:CodexAppServerAdapterOptions}).options;
    launches.push({...opts});
    Object.assign(opts,{command:process.execPath,shell:false,developerInstructions:"fixture policy",
      args:[resolve(import.meta.dirname,"fixtures/fake-codex-app-server.mjs"),"--desktop"],env:{}});
    return launch.call(this,input);
  });
  const ui=createWebUiBridge(),owner=createManagedProviderOwner({storeRoot:root,repoRoot:root,brokerPort:0,
    agents:[{handle:"codex",provider:"codex",folder:root}],store,env:{},onEvent:ui.onSessionEvent});
  ui.attachSessions(owner);
  const ask=(text:string)=>ui.handleExtensionMessage({type:"ui-command",text,requestId:text,context:{}});
  const server=createM9rMcpServer({store}),client=new Client({name:"catalog",version:"1"});
  try{
    const [a,b]=InMemoryTransport.createLinkedPair();
    await server.connect(a);await client.connect(b);
    assert.equal((await owner.selectModel("codex",{model:"gpt-5.6-luna",effort:"low"})).ok,true);
    ask("@codex use Chrome for this slow desktop edit.");
    await waitForOwnerTurn(()=>launches.length===1&&!!owner.snapshot()[0]?.activeTaskId);
    const desktop=owner.snapshot()[0]!.activeTaskId;
    ui.voice({mode:"solo",members:["codex"]});
    for(const q of ["Codex, what is a canary rollout?","Codex, why use it?"]){
      ask(q);await waitForOwnerTurn(()=>!!ui.snapshot().voice?.turn);
      ui.voice({release:ui.snapshot().voice!.turn!.id});
    }
    assert.equal(owner.snapshot()[0]?.activeTaskId,desktop);
    assert.equal(launches.length,2);
    const [work,aside]=launches;
    assert.notEqual(work!.id,aside!.id);
    assert.equal(work!.env?.M9R_SESSION_ID,owner.sessionIdOf("codex"));
    assert.ok(aside!.args?.includes("mcp_servers={}"));
    assert.equal(aside!.env?.M9R_SESSION_ID,undefined);
    assert.doesNotMatch(aside!.developerInstructions!,/m9r_stage_app/);
    const catalog=(await client.listTools()).tools.map(tool=>tool.name);
    for(const name of ["m9r_stage_app","m9r_computer_observe","m9r_computer_action","m9r_computer_program","m9r_result"]){
      assert.ok(catalog.includes(name),name);
      assert.ok(work!.developerInstructions!.includes("mcp__m9r__"+name),name+" must retain the server namespace");
    }
    assert.match(work!.args!.find(x=>x.startsWith("mcp_servers="))!,/m9r=\{.*required=true/);
    assert.ok(work!.args!.includes('features.code_mode.direct_only_tool_namespaces=["mcp__m9r"]'));
    assert.deepEqual(ready.map(r=>r.temperature),["cold","warm"]);
    assert.equal(ready[0]!.workId,desktop);
    assert.ok(ready[0]!.osPid>0&&ready[0]!.osPid!==process.pid);
    assert.match(ready[0]!.redactedConnId,/^[a-f0-9]{12}$/);
    assert.equal(ready[0]!.redactedConnId,ready[1]!.redactedConnId);
    assert.equal(ready[0]!.osPid,ready[1]!.osPid);
    const {model,effort}=sessions.mock.calls[1]!.arguments[0].assignment;
    assert.deepEqual({model,effort},{model:"gpt-5.6-luna",effort:"low"},"T1182 aside must start on the selected desktop model");
  }finally{
    ui.close();await owner.shutdown();await client.close();await server.close();
    closeStores(root);
    // Let pending child-process close events run during Windows directory cleanup.
    await (await import("node:fs/promises")).rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});

test("8I immediate and busy speech reserve dispatch once and preserve the active-work utterance ID",async t=>{
  const root=mkdtempSync(join(tmpdir(),"m9r-voice-dispatch-")),store=createLocalStore(root);
  const writes=t.mock.method(store,"setOwnerConversationTurn");
  const launches:ReturnType<typeof gatedConnection>[]=[],logs:string[]=[];
  const ui=createWebUiBridge({voiceLog:l=>logs.push(l)});
  const owner=createManagedProviderOwner({storeRoot:root,repoRoot:root,brokerPort:0,store,env:{},onEvent:ui.onSessionEvent,
    agents:[{handle:"codex",provider:"codex",folder:root},{handle:"claude",provider:"claude-code",folder:root}],
    createConnection(profile){
      const peer=gatedConnection(profile);launches.push(peer);return peer.connection;
    }});
  ui.attachSessions(owner);
  try{
    ui.voice({mode:"huddle",members:["codex","claude"]});
    ui.handleExtensionMessage({type:"ui-command",text:"Codex, open Chrome.",context:{}});
    await waitForOwnerTurn(()=>!!launches[0]?.sent.length);
    for(const [i,name]of ["Claude","Codex"].entries()){
      const id="voice-12345678-1234-4321-8134-12345678901"+i;
      ui.voice({user:true});
      assert.equal(ui.voice({user:false,utteranceId:id,transcript:name+", what is a canary rollout?"}),"handled");
      const answer=()=>launches.find(p=>p.connection.profile.handle===name.toLowerCase()&&p!==launches[0]);
      await waitForOwnerTurn(()=>!!answer()?.sent.length);
      assert.ok(logs.some(l=>l.includes("director_route")&&l.includes(id)),"active-work speech lost its utterance ID");
      assert.equal(store.isOwnerConversationSession(owner.sessionIdOf("codex")!),false);
      if(!i)assert.equal(store.isOwnerConversationSession(owner.sessionIdOf("claude")!),true);
      answer()!.release();await waitForOwnerTurn(()=>!!ui.snapshot().voice?.turn);
      ui.voice({release:ui.snapshot().voice!.turn!.id});
    }
    assert.equal(writes.mock.calls.filter(c=>c.arguments[1]==="dispatching").length,0,"redundant durable dispatch writes");
    assert.equal(launches[0]!.sent.length,1);
  }finally{
    for(const p of launches)p.release();
    ui.close();await owner.shutdown();rmSync(root,{recursive:true,force:true});
  }
});

test("8I two busy questions reuse one tool-free provider PID and connection until hang-up",async()=>{
  const queued:string[]=[],atClause:number[]=[];
  const root=mkdtempSync(join(tmpdir(),"m9r-call-")),store=createLocalStore(root),
    ui=createWebUiBridge({voiceLog:line=>{if(line.includes('"turn_queued"'))queued.push(line);}});
  const children:ReturnType<typeof spawn>[]=[], identities:{osPid:number;redactedConnId:string}[]=[], prompts:string[]=[];
  const edit:ReturnType<typeof gatedConnection>[]=[];
  const owner=createManagedProviderOwner({storeRoot:root,repoRoot:root,brokerPort:0,store,env:{},onEvent:ui.onSessionEvent,
    agents:[{handle:"codex",provider:"codex",folder:root}],
    createConnection(profile,context){
      const peer=gatedConnection(profile);
      if(!edit.length){edit.push(peer);return peer.connection;}
      assert.equal(context.token,"");assert.equal(context.environment.M9R_WEB_BROKER_PORT,undefined);
      // Isolated echo process in place of a provider. No CLI, desktop or credentials.
      const child=spawn(process.execPath,["-e","process.on('message',()=>process.send(process.pid))"],
        {cwd:root,env:{NODE_ENV:"test"},stdio:["ignore","ignore","ignore","ipc"],windowsHide:true});
      children.push(child);
      peer.connection.stop=async()=>{if(child.connected)child.disconnect();};
      peer.connection.send=async function*(task){
        const response=once(child,"message");
        child.send("ping");
        const [osPid]=await response;
        identities.push({osPid,redactedConnId:createHash("sha256").update(task.connectionId).digest("hex").slice(0,12)});
        prompts.push(task.prompt);
        yield {kind:"text",delta:true,text:"Ready."};
        atClause.push(queued.length);
        yield {kind:"result",text:'Ready. {"kind":"answer"}',isError:false};
      };
      return peer.connection;
    }});
  ui.attachSessions(owner);
  const ask=(text:string)=>ui.handleExtensionMessage({type:"ui-command",text,requestId:text,context:{}});
  try{
    ask("@codex edit the disposable release note.");
    await waitForOwnerTurn(()=>!!edit[0]?.sent.length);
    ui.voice({mode:"solo",members:["codex"]});
    for(const question of ["Codex, what is a canary rollout?","Codex, why use it?"]){
      ask(question);
      await waitForOwnerTurn(()=>!!ui.snapshot().voice?.turn);
      ui.voice({release:ui.snapshot().voice!.turn!.id});
    }
    assert.equal(identities.length,2);
    assert.deepEqual(identities[1],identities[0]);
    assert.deepEqual(atClause,[1,2]);assert.equal(queued.length,2);
    assert.doesNotMatch(queued.join(" "),/nextSpeaker|kind/);
    assert.match(prompts[0]!,/Workspace delta.*working/);
    assert.match(prompts[1]!,/Workspace delta.*unchanged/);
    assert.equal(children[0]!.connected,true);
    ui.voice({mode:"off"});
    await waitForOwnerTurn(()=>children.every(child=>child.exitCode!==null));
    assert.equal(owner.snapshot()[0]?.activeTaskId,edit[0]!.sent[0]!.taskId);
  }finally{
    await Promise.all(children.map(async child=>{
      if(child.exitCode!==null||child.signalCode!==null)return;
      const exit=once(child,"exit");
      if(child.connected)child.disconnect();
      await exit;
    }));
    edit[0]?.release();ui.close();await owner.shutdown();store.close();rmSync(root,{recursive:true,force:true});
  }
});

for(const early of [false,true])test((early?"12D prepare dialogue during work":"8H")+" a busy voice peer answers on the floor before its independent desktop receipt",async()=>{
  const root=mkdtempSync(join(tmpdir(),"m9r-aside-")),store=createLocalStore(root),ui=createWebUiBridge();
  const peers:ReturnType<typeof gatedConnection>[]=[],prompts:string[]=[];
  let finished=false,interrupted=false;
  const owner=createManagedProviderOwner({storeRoot:root,repoRoot:root,brokerPort:0,store,env:{},onEvent:ui.onSessionEvent,
    agents:[{handle:"claude",provider:"claude-code",folder:root},{handle:"codex",provider:"codex",folder:root}],
    createConnection(profile,context){
      const p=gatedConnection(profile),send=p.connection.send.bind(p.connection);
      peers.push(p);
      if(peers.length>1){
        assert.equal(context.environment.M9R_SESSION_ID,undefined);
        assert.equal(context.environment.M9R_WEB_BROKER_PORT,undefined);
        p.release();
      }else p.connection.interrupt=async()=>{interrupted=true;};
      p.connection.send=async function*(task){
        prompts.push(task.prompt);
        for await(const e of send(task)){
          if(e.kind!=="result"){yield e;continue;}
          if(prompts.length===1)finished=true;
          yield {...e,text:task.taskId.startsWith("conversation-")?"A canary rollout limits exposure.":"Note edited."};
        }
      };
      return p.connection;
    }});
  ui.attachSessions(owner);
  const ask=(text:string)=>ui.handleExtensionMessage({type:"ui-command",text,requestId:text,context:{}});
  try{
    if(early)ui.voice({mode:"huddle",members:["claude","codex"]});
    ask("@codex edit the disposable release note.");
    await waitForOwnerTurn(()=>!!peers[0]?.sent.length);
    if(!early)ui.voice({mode:"huddle",members:["claude","codex"]});
    else {
      await waitForOwnerTurn(()=>peers.length===2);
      assert.equal(peers[1]!.sent.length,0);
    }
    const at=performance.now();
    ask("Codex, what is a canary rollout?");
    const deadline=setTimeout(()=>peers[0]!.release(),1200);
    try{await waitForOwnerTurn(()=>!!ui.snapshot().voice?.turn?.text.includes("limits exposure"));}
    finally{clearTimeout(deadline);}
    console.info("8H synthetic provider to audio floor ms",Math.round(performance.now()-at));
    assert.equal(finished,false);assert.equal(interrupted,false);
    assert.equal(peers.length,2);
    assert.equal(peers[0]!.sent.length,1);
    assert.match(prompts[1]!,/Do not use tools[\s\S]*canary rollout/);
    assert.equal(ui.snapshot().voice?.activeSpeaker,"codex");
    assert.equal(store.snapshot().tasks.length,1);
    peers[0]!.release();
    await waitForOwnerTurn(()=>ui.snapshot().thread.some(e=>e.text.startsWith("Note edited.")));
  }finally{
    for(const p of peers)p.release();
    ui.close();await owner.shutdown();store.close();rmSync(root,{recursive:true,force:true});
  }
});

test("8C busy teammate skips obsolete questions and reads fresh scoped evidence at the checkpoint",async()=>{
  const root=mkdtempSync(join(tmpdir(),"m9r-checkpoint-")),store=createLocalStore(root),ui=createWebUiBridge();
  const peers=new Map<string,ReturnType<typeof gatedConnection>>();
  const owner=createManagedProviderOwner({storeRoot:root,repoRoot:root,brokerPort:0,store,env:{},onEvent:ui.onSessionEvent,
    agents:[{handle:"claude",provider:"claude-code",folder:root},{handle:"codex",provider:"codex",folder:root}],
    createConnection(profile){
      const peer=gatedConnection(profile),send=peer.connection.send.bind(peer.connection);
      peers.set(profile.handle,peer);
      peer.connection.send=async function*(task){
        for await(const e of send(task))yield e.kind==="result"?{...e,text:profile.handle==="claude"?'Migration passed.\n{"kind":"evidence"}':"Checks finished."}:e;
      };
      return peer.connection;
    }});
  ui.attachSessions(owner);
  const ask=(text:string,requestId?:string)=>ui.handleExtensionMessage({type:"ui-command",text,requestId,context:{}});
  try{
    ask("@codex edit the disposable release note.");
    await waitForOwnerTurn(()=>!!peers.get("codex")?.sent.length);
    const codex=peers.get("codex")!;
    ask("Codex, is T99 ready for beta?","obsolete");
    await waitForOwnerTurn(()=>!!owner.hasOwnerTurnRequest?.("obsolete"));
    ask("Claude and Codex, is T1 ready for production?");
    await waitForOwnerTurn(()=>!!peers.get("claude")?.sent.length);
    peers.get("claude")!.release();
    await waitForOwnerTurn(()=>ui.snapshot().thread.some(e=>e.text.includes("Migration passed")));
    assert.equal(codex.sent.length,1);
    codex.release();
    await waitForOwnerTurn(()=>codex.sent.some(e=>e.prompt.includes("production?")));
    assert.equal(codex.sent.length,2);
    assert.doesNotMatch(codex.sent[1]!.prompt,/T99|beta/);
    assert.match(codex.sent[1]!.prompt,/Migration passed/);
    assert.match(codex.sent[1]!.prompt,/"workspace":\[\{"agentId":"codex","taskId":"T1"/);
    assert.equal(store.snapshot().tasks.length,1);
  }finally{
    for(const peer of peers.values())peer.release();
    ui.close();await owner.shutdown();store.close();rmSync(root,{recursive:true,force:true});
  }
});

for(const mode of ["huddle","typed"])for(const first of ["claude","codex"]){
  test(`8C ${mode} prepares both reviews before ${first} answers`,async()=>{
    const root=mkdtempSync(join(tmpdir(),"m9r-overlap-")),store=createLocalStore(root),ui=createWebUiBridge();
    const peers=new Map<string,ReturnType<typeof gatedConnection>>();
    const owner=createManagedProviderOwner({storeRoot:root,repoRoot:root,brokerPort:0,store,env:{},onEvent:ui.onSessionEvent,
      agents:[{handle:"claude",provider:"claude-code",folder:root},{handle:"codex",provider:"codex",folder:root},{handle:"opencode",provider:"opencode",folder:root}],
      createConnection(profile){
        const peer=gatedConnection(profile),send=peer.connection.send.bind(peer.connection);
        peers.set(profile.handle,peer);
        peer.connection.send=async function*(task){
          for await(const event of send(task))yield event.kind==="result"?{...event,text:profile.handle==="claude"?"Upgrade passed.":profile.handle==="codex"?"Installer is blocked.":"Note edited."}:event;
        };
        return peer.connection;
      }});
    ui.attachSessions(owner);
    const say=(text:string)=>ui.handleExtensionMessage({type:"ui-command",text,requestId:text.includes("ready")?"release":"edit",context:{}});
    try{
      assert.deepEqual((await owner.start()).failures,[]);
      assert.ok(owner.handles().includes("opencode"));
      assert.equal(peers.has("opencode"),false,"an unused OpenCode ACP process must stay cold");
      say("@opencode edit the disposable release note.");
      await waitForOwnerTurn(()=>!!peers.get("opencode")?.sent.length);
      if(mode==="huddle")ui.voice({mode,members:["claude","codex","opencode"]});
      const question="Claude and Codex, is the release ready?";
      say(question);say(question);
      await waitForOwnerTurn(()=>!!peers.get("claude")?.sent.length&&!!peers.get("codex")?.sent.length);
      const second=first==="claude"?"codex":"claude";
      for(const name of [first,second]){
        const peer=peers.get(name)!;assert.match(peer.sent[0]!.prompt,/Do not use tools[\s\S]*release ready/);
        peer.release();await waitForOwnerTurn(()=>ui.snapshot().thread.some(e=>e.kind==="say"&&e.agent===name));
      }
      if(mode==="huddle"){
        const room=ui.snapshot().voice!;
        assert.equal(room.activeSpeaker,first);assert.equal(room.upcoming?.agent,second);
        ui.voice({release:room.turn!.id});assert.equal(ui.snapshot().voice?.activeSpeaker,second);
        ui.voice({mode:"off"});
      }else assert.equal(ui.snapshot().voice,undefined);
      peers.get("opencode")!.release();
      await waitForOwnerTurn(()=>ui.snapshot().thread.some(e=>e.text.startsWith("Note edited.")));
      assert.equal(store.snapshot().tasks.length,1);
      assert.deepEqual([...peers.values()].map(p=>p.sent.length),[1,1,1]);
    }finally{
      for(const p of peers.values())p.release();
      ui.close();await owner.shutdown();store.close();rmSync(root,{recursive:true,force:true});
    }
  });
}

test("8B managed owner keeps one work item across a reply-only aside and hang-up",async()=>{
  const root=mkdtempSync(join(tmpdir(),"m9r-voice-owner-")),store=createLocalStore(root);
  const ui=createWebUiBridge(), peers=new Map<string,ReturnType<typeof gatedConnection>>();
  const results=()=>ui.snapshot().thread.filter(e=>e.agent==="claude"&&e.kind==="say");
  let session="";
  const owner=createManagedProviderOwner({
    agents:[{handle:"claude",provider:"claude-code",folder:root},{handle:"codex",provider:"codex",folder:root}],
    storeRoot:root,repoRoot:root,brokerPort:0,store,env:{},onEvent:ui.onSessionEvent,
    createConnection(profile,context){
      const peer=gatedConnection(profile);peers.set(context.token?profile.handle:profile.connectionId,peer);
      if(profile.handle==="codex")session=context.sessionId;
      return peer.connection;
    },
  });
  ui.attachSessions(owner);
  try{
    ui.voice({mode:"huddle",members:["claude","codex"]});
    ui.handleExtensionMessage({type:"ui-command",text:"Claude, open Chrome",context:{}});
    await waitForOwnerTurn(()=>!!peers.get("claude")?.sent.length);
    ui.voice({user:true});
    assert.equal(ui.voice({user:false,transcript:"Codex, why is the sky blue?"}),"handled");
    await waitForOwnerTurn(()=>!!peers.get("codex")?.sent.length);
    assert.equal(store.isOwnerConversationSession(session),true);
    peers.get("codex")!.release();
    await waitForOwnerTurn(()=>ui.snapshot().voice?.turn?.agent==="codex");
    ui.voice({mode:"off"});peers.get("claude")!.release();
    await waitForOwnerTurn(()=>!!results().length);
    assert.equal(store.snapshot().tasks.length,1);assert.equal(results().length,1);assert.equal(ui.snapshot().voice,undefined);
    assert.notEqual(store.getTask("T1")?.receipt?.state,"canceled");
    assert.equal(peers.get("claude")!.sent.length,1);
  }finally{
    for(const peer of peers.values())peer.release();
    ui.close();await owner.shutdown();store.close();rmSync(root,{recursive:true,force:true});
  }
});

test("single speaker per conversation keeps group scripts out of the Notch and huddle", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-speaker-"));
  const store = createLocalStore(root);
  const ui = createWebUiBridge();
  const group = "Claude and Codex say hi to Product Hunt";
  const prompts: string[] = [], drafts: string[] = [];
  const replies = [
    "Here's a joint hello you could use:\n\n**Claude:** Hi Product Hunt! 👋 I'm Claude.\n\n**Codex:** Hey PH! Codex here.\n\nI wrote Codex's line myself.",
    "Hi Product Hunt from Claude and Codex! 👋",
    "Codex, I agree. How about you?",
    "I'm in! Back to the user.",
    "**@codex:** This is an invented answer.",
    "**Claude** — I got feedback from Claude and Codex.\n**Codex** — I never said this.",
    "Claude: Hello there! **Codex:** I never said this.",
    "I'm happy to be here. We both agree. Codex and I are excited.",
  ];
  const owner = createManagedProviderOwner({
    agents: [{ handle: "claude", provider: "claude-code", folder: root }, { handle: "codex", provider: "codex", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
    onEvent(event) {
      const before = event.kind === "say" && JSON.stringify(ui.snapshot().thread);
      ui.onSessionEvent(event);
      if (event.kind === "say" && before !== JSON.stringify(ui.snapshot().thread)) drafts.push(event.text);
    },
    createConnection(profile) {
      const { connection } = gatedConnection(profile);
      connection.send = async function* (task) {
        const idx = prompts.length;
        prompts.push(task.prompt);
        if(idx===8){yield {kind:"accepted"};yield {kind:"error",error:"connection lost",retryable:false};return;}
        yield { kind: "accepted" };
        const text = replies[idx < 2 ? Number(profile.handle === "codex") : idx]!;
        yield { kind: "text", text: text.slice(0, 12), delta: true };
        if (idx === 5) yield { kind: "text", text: text.slice(12), delta: true };
        else yield { kind: "text", text };
        yield { kind: "result", text: idx === 5 ? "" : text, isError: false };
      };
      return connection;
    },
  });
  ui.attachSessions(owner);
  const send = (text: string) => ui.handleExtensionMessage({ type: "ui-command", text, recipients: ["claude", "codex"], context: {} });
  const said = () => ui.snapshot().thread.filter(m => m.kind === "say" && m.agent !== "you").map(m => [m.agent, m.text]).sort();
  try {
    send(group);
    await waitForOwnerTurn(() => said().length >= 2);
    assert.deepEqual(said(), [["claude", "Hi Product Hunt! 👋 I'm Claude."], ["codex", "Hi Product Hunt! 👋"]]);
    assert.deepEqual(drafts, [], "unverified fragments must never reach a bubble");
    assert.equal(ui.snapshot().thread.find(e => e.agent === "you")?.text, group);
    assert.ok(ui.voice({ mode: "huddle", members: ["claude", "codex"] }));
    send("@claude and @codex, say hello");
    await waitForOwnerTurn(() => !!ui.snapshot().voice?.upcoming);
    const first = ui.snapshot().voice!.turn!;
    const second=ui.snapshot().voice!.upcoming!;
    assert.deepEqual([first.agent,second.agent].sort(),["claude","codex"]);
    assert.deepEqual([first.text,second.text],[replies[2],replies[3]]);
    assert.ok(prompts[3]!.includes("say hello")&&!prompts[3]!.includes(replies[2]!));
    send("@claude what do you think?");
    await waitForOwnerTurn(() => prompts.length === 5 && !ui.snapshot().voice?.thinking);
    assert.equal(ui.snapshot().voice?.turn, undefined);
    assert.equal(said().length, 4);
    send("@claude what feedback did you get?");
    await waitForOwnerTurn(() => !!ui.snapshot().voice?.turn);
    assert.equal(ui.snapshot().voice?.turn?.text, "I got feedback from Claude and Codex.");
    assert.equal(ui.snapshot().voice?.upcoming, undefined);
    for(const expected of ["Hello there!", "I'm happy to be here."]){
      const before=prompts.length;
      send("@claude what do you think?");
      await waitForOwnerTurn(()=>prompts.length===before+1 && !!ui.snapshot().voice?.turn);
      assert.equal(ui.snapshot().voice?.turn?.text,expected);
      assert.ok(said().some(([,text])=>text===expected));
    }
    send("@claude what happened?");
    await waitForOwnerTurn(()=>prompts.length===9 && ui.snapshot().thread.some(m=>m.text.includes("connection lost")));
    assert.equal(ui.snapshot().voice?.thinking,undefined);
    assert.deepEqual(drafts, []);
    assert.equal(store.snapshot().tasks.length, 0,"conversational huddle turns must stay reply-only");
    assert.ok(prompts.slice(2).every(prompt=>prompt.includes("Do not use tools")&&!prompt.includes("work-turn boundary")));
  } finally {
    ui.close(); await owner.shutdown(); store.close(); rmSync(root, { recursive: true, force: true });
  }
});

test("T1088 greetings reach both managed agents without desktop, peer, or posting authority", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-greeting-"));
  const store = createLocalStore(root);
  const worker = createLocalStore(root);
  const ui = createWebUiBridge();
  const agents = [{ handle: "claude", provider: "claude-code", folder: root }, { handle: "codex", provider: "codex", folder: root }] as const;
  const peers = new Map<string, ReturnType<typeof gatedConnection> & { session: string }>();
  const owner = createManagedProviderOwner({
    agents: [...agents], storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {}, onEvent: ui.onSessionEvent,
    worldHeader: () => "Chrome: Product Hunt",
    createConnection(profile, context) {
      const gated = gatedConnection(profile);
      peers.set(profile.handle, { ...gated, session: context.sessionId });
      return gated.connection;
    },
  });
  ui.attachSessions(owner);
  const send = (text: string) => ui.handleExtensionMessage({ type: "ui-command", text, requestId: text, context: {} });
  try {
    send("Claude and Codex say hi to Product Hunt");
    await waitForOwnerTurn(() => !!peers.get("claude")?.sent.length);
    assert.deepEqual(store.snapshot().tasks.map(t => t.goal), []);
    await waitForOwnerTurn(() => !!peers.get("codex")?.sent.length);
    for (const [handle, peer] of peers) {
      assert.match(peer.sent[0].prompt, /Reply in text[\s\S]*say hi to Product Hunt/);
      assert.ok(peer.sent[0].prompt.includes("@" + handle), "each turn identifies its own speaker");
      assert.doesNotMatch(peer.sent[0].prompt, /Claude and Codex/i);
      assert.match(peer.sent[0].prompt, /first person/i);
      assert.doesNotMatch(peer.sent[0].prompt, /Chrome: Product Hunt|work-turn boundary/);
      assert.equal(store.isOwnerConversationSession(peer.session), true);
      const reads: number[] = [];
      const parse = JSON.parse;
      try {
        JSON.parse = (raw, reviver) => { if (raw.includes('"ownerConversationTurns"')) reads.push(raw.length); return parse(raw, reviver); };
        assert.equal(worker.isOwnerConversationSession(peer.session), true);
      } finally { JSON.parse = parse; }
      assert.deepEqual(reads, [], "a tool guard must not rehydrate the full task history");
      const mcp = createM9rMcpServer({ store: worker, connectionProvider: handle, connectionSessionId: peer.session });
      try {
        const tools = (mcp as unknown as { _registeredTools: Record<string, { handler(args: unknown): Promise<unknown> }> })._registeredTools;
        for (const name of ["m9r_stage_app","m9r_computer_action","m9r_team_message","m9r_spatial_overlay"])
          await assert.rejects(tools[name].handler({}), /reply.only/i);
      } finally { await mcp.close(); }
    }
    send("@codex say hi");
    send("@codex Open Chrome and navigate to Product Hunt");
    for (const peer of peers.values()) peer.release();
    await waitForOwnerTurn(() => peers.get("codex")!.sent.length === 3);
    const next = peers.get("codex")!;
    assert.match(next.sent[1].prompt, /Reply in text/);
    assert.match(next.sent[2].prompt, /work-turn boundary/);
    assert.equal(worker.isOwnerConversationSession(next.session), false);
  } finally {
    for (const peer of peers.values()) peer.release();
    ui.close(); await owner.shutdown(); worker.close(); store.close(); rmSync(root, { recursive: true, force: true });
  }
});

test("the pill routes ordinary mixed requests and status as owner turns while preserving host controls", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-turn-routing-"));
  const store = createLocalStore(root);
  const ui = createWebUiBridge();
  const connections = new Map<string, ReturnType<typeof gatedConnection>>();
  const sessions = new Map<string, string>();
  const interrupted: string[] = [];
  const owner = createManagedProviderOwner({
    agents: [{ handle: "codex", provider: "codex", folder: root }, { handle: "claude", provider: "claude-code", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {}, onEvent: ui.onSessionEvent,
    createConnection: (profile, context) => {
      sessions.set(profile.handle, context.sessionId);
      const gated = gatedConnection(profile);
      gated.connection.interrupt = async (id) => { interrupted.push(id); };
      connections.set(profile.handle, gated);
      return gated.connection;
    },
  });
  ui.attachSessions(owner);
  const command = (text: string, requestId: string) => ui.handleExtensionMessage({ type: "ui-command", text, requestId, context: {} });
  let server: ReturnType<typeof createM9rMcpServer> | undefined;
  try {
    command("@codex open Notepad", "work-one");
    await waitForOwnerTurn(() => !!connections.get("codex")?.sent.length);
    const codex = connections.get("codex")!;
    assert.equal(ui.snapshot().agents.find((agent) => agent.id === "codex")?.activeTaskId, "T1");
    command("@codex stop T99", "stale-stop");
    command("@codex Update task T99: use Calculator and mention @claude", "stale-steer");
    command("@codex status?", "status-one");
    command("@codex what is an editor? Also inspect the current window.", "ask-one");
    command("@codex @missing open Calculator", "bad-target");
    command("@codex what is an editor? Also inspect the current window.", "ask-one");
    await waitForOwnerTurn(() => store.snapshot().tasks.length === 3);
    assert.equal(store.snapshot().tasks.length, 3, "questions and status messages are normal owner work turns");
    assert.equal(codex.sent.length, 1);
    assert.deepEqual(interrupted, []);
    await waitForOwnerTurn(() => ui.snapshot().thread.some((entry) => /Queued work item T2/.test(entry.text))
      && ui.snapshot().thread.some((entry) => /Queued work item T3/.test(entry.text)));
    assert.equal(connections.has("claude"), false);
    assert.equal((await store.setResult("T1", "Opened the requested window.", { status: "completed", remainingWork: [] }))?.receipt?.state, "completed");
    codex.release();
    codex.holdOpen();
    await waitForOwnerTurn(() => codex.sent.length === 2 && store.getTask("T2")?.origin === "human_typed");
    assert.match(codex.sent[1].prompt, /M9R work-turn boundary for task T2[\s\S]*status/);
    assert.equal(store.isOwnerConversationSession(sessions.get("codex")!), false,
      "explicit tasks use the normal owner task/authorization path");
    server = createM9rMcpServer({ store, connectionProvider: "codex", connectionSessionId: sessions.get("codex")! });
    const tools = (server as unknown as { _registeredTools: Record<string, { handler(args: unknown): Promise<unknown> }> })._registeredTools;
    await assert.rejects(tools.m9r_stage_app.handler({ taskId: "T1", operation:"select", appId:"chrome" }),
      (error: Error) => !/owner conversation turn/.test(error.message),
      "the conversation gate must not reject the agent before normal task authorization runs");
    codex.release();
    await waitForOwnerTurn(() => codex.sent.length === 3 && !ui.snapshot().agents.find((agent) => agent.id === "codex")?.activeTaskId);
    const reconnectedUi = createWebUiBridge();
    reconnectedUi.attachSessions(owner);
    reconnectedUi.handleExtensionMessage({ type: "ui-command", text: "open Notepad", requestId: "work-one", context: {} });
    reconnectedUi.handleExtensionMessage({ type: "ui-command", text: "what is an editor? Also inspect the current window.", requestId: "ask-one", context: {} });
    assert.equal(codex.sent.length, 3);
    assert.equal(store.snapshot().tasks.length, 3);
    const followUp = '@codex Okay now go ahead and open the notepad go and write "im codex" and note down how many tries it took you to do the whole thing end to end noting down each step and where you struggled.';
    command(followUp, "work-three");
    await waitForOwnerTurn(() => codex.sent.length === 4);
    assert.doesNotMatch(codex.sent[3].prompt, /This is an owner conversation message\. Reply in text\./);
    assert.match(codex.sent[3].prompt, /latest instruction for M9R task T4/);
    assert.equal(store.getTask("T4")?.origin, "human_typed");
  } finally {
    for (const gated of connections.values()) gated.release();
    await server?.close();
    await owner.shutdown();
    rmSync(root, { recursive: true, force: true });
  }
});

test("typed correction for the active subject supersedes only its own draft", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-correction-"));
  const store = createLocalStore(root), ui = createWebUiBridge();
  let gated: ReturnType<typeof gatedConnection> | undefined;
  const interrupted: string[] = [];
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {}, onEvent: ui.onSessionEvent, createConnection: profile => {
      gated = gatedConnection(profile);
      gated.connection.interrupt = async id => { interrupted.push(id); };
      return gated.connection;
    } });
  ui.attachSessions(owner);
  const send = (text: string, requestId: string) => ui.handleExtensionMessage({type:"ui-command",text:"@codex "+text,requestId,context:{}});
  try {
    send("Open the schedule editor window East 42 and type Draft then Morning.", "draft");
    await waitForOwnerTurn(() => !!gated?.sent.length);
    send("Correction for the schedule editor window East 4: replace the second line with Noon instead. Verify both lines.", "other");
    await waitForOwnerTurn(() => !!store.getTask("T2"));
    assert.deepEqual(interrupted, []);
    send("Correction for the schedule editor window East 42: replace the second line with Evening instead. Verify both lines.", "replace");
    await waitForOwnerTurn(() => !!store.getTask("T3"));
    assert.deepEqual(interrupted, ["T1"]);
    gated!.release();
    await waitForOwnerTurn(() => gated?.sent.length === 2);
    assert.equal(gated!.sent[1].taskId,"T3");
    assert.equal(store.getTask("T3")?.logicalContext?.workId,"T1");
  } finally { gated?.release(); await owner.shutdown(); rmSync(root,{recursive:true,force:true}); }
});

test("owner steering changes the exact active work while independent work waits without pausing it", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-turn-steer-"));
  const store = createLocalStore(root);
  let gated: ReturnType<typeof gatedConnection> | undefined;
  const interrupted: string[] = [];
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, createConnection: profile => {
      gated = gatedConnection(profile);
      gated.connection.interrupt = async (id) => { interrupted.push(id); };
      return gated.connection;
    } });
  const send = (text: string, intent: "work" | "steer", requestId: string) => owner.deliverOwnerTurn!({ handle: "codex", text, intent, requestId });
  try {
    assert.deepEqual(await send("Open Notepad", "work", "open"), { ok: true, mode: "started", taskId: "T1" });
    await waitForOwnerTurn(() => !!gated?.sent.length);
    assert.deepEqual(await send("New task: open Calculator", "work", "new"), { ok: true, mode: "queued", taskId: "T2" });
    assert.deepEqual(interrupted, []);
    assert.deepEqual(await send("Actually use the Notepad window called Notes", "steer", "steer"), { ok: true, mode: "redirecting", taskId: "T3" });
    assert.deepEqual(await send("Actually use the Notepad window called Notes", "steer", "steer"), { ok: true, mode: "duplicate", taskId: "T3" });
    assert.equal(store.getTask("T1")?.receipt?.state, "paused");
    assert.deepEqual(interrupted, ["T1"]);
    gated!.release();
    gated!.holdOpen();
    await waitForOwnerTurn(() => gated?.sent.length === 2);
    assert.equal(gated!.sent[1].taskId, "T3");
    assert.equal(store.getTask("T3")?.logicalContext?.workId, "T1");
    assert.equal(store.getTask("T1")?.logicalContext?.supersededByTaskId, "T3");
    assert.deepEqual(owner.cancelOwnerTurn?.("codex"), { ok: true, taskIds: ["T3"] });
    await waitForOwnerTurn(() => store.getTask("T3")?.receipt?.state === "canceled");
    gated!.release();
    await waitForOwnerTurn(() => gated?.sent.length === 3);
    assert.equal(gated!.sent[2].taskId, "T2");
    await waitForOwnerTurn(() => store.getTask("T2")?.logicalContext?.workId === "T2");
  } finally {
    gated?.release();
    await owner.shutdown();
    await new Promise((resolve) => setTimeout(resolve, 20));
    rmSync(root, { recursive: true, force: true });
  }
});

test("busy agents exchange a verification request and answer without acknowledgement-only provider turns", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-economical-team-"));
  const store = createLocalStore(root);
  const connections = new Map<string, ReturnType<typeof gatedConnection>>();
  const sessions = new Map<string, string>();
  const agents = [{ handle: "codex", provider: "codex" as const, folder: root }, { handle: "claude", provider: "claude-code" as const, folder: root }];
  const owner = createManagedProviderOwner({ agents, storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
    createConnection: (profile, context) => { sessions.set(profile.handle, context.sessionId); const connection = gatedConnection(profile); connections.set(profile.handle, connection); return connection.connection; } });
  const servers: ReturnType<typeof createM9rMcpServer>[] = [];
  try {
    assert.equal((await owner.deliver("claude", "Prepare and independently verify the shared artifact", undefined, "economical-team")).ok, true);
    assert.equal((await owner.deliver("codex", "Prepare and independently verify the shared artifact", undefined, "economical-team")).ok, true);
    for (let attempt = 0; attempt < 100 && [...connections.values()].filter(connection => connection.sent.length).length < 2; attempt++) await new Promise(done => setTimeout(done, 10));
    assert.equal([...connections.values()].filter(connection => connection.sent.length).length, 2);
    const runtime = createMultiplayerRuntime({ roster: { runId: "economical-team", agents: agents.map(agent => ({
      agentId: `agent-${agent.handle}`, branchId: `branch-${agent.handle}`, provider: agent.provider, handle: agent.handle })) },
      delivery: createMultiplayerInboxDelivery({ store, agents: agents.map(agent => ({ handle: agent.handle, agentId: `agent-${agent.handle}` })), sessionIdOf: (handle) => sessions.get(handle) }) });
    const claudeRoot = store.tasksFor("claude").find(task => task.origin === "human_typed")!;
    const codexRoot = store.tasksFor("codex").find(task => task.origin === "human_typed")!;
    const request = runtime.sendFromHandle("claude", "claude-code", { to: "codex", taskId: codexRoot.id, kind: "verification-request",
      summary: "Please check the shared artifact independently", progressKind: "artifact-changed", progressFingerprint: "artifact-ready" });
    assert.equal(request.ok, true); if (!request.ok) return;
    const update = runtime.sendFromHandle("claude", "claude-code", { to: "codex", taskId: codexRoot.id, kind: "update",
      replyToMessageId: request.message.messageId, summary: "The saved file is on the desktop.",
      progressKind: "artifact-changed", progressFingerprint: "file-saved" });
    assert.equal(update.ok, true); if (!update.ok) return;
    const call = async (handle: string, name: string, args: Record<string, unknown>) => {
      const server = servers[handle === "codex" ? 0 : 1] ?? createM9rMcpServer({ store });
      servers[handle === "codex" ? 0 : 1] = server;
      const tools = (server as unknown as { _registeredTools: Record<string, { handler(args: unknown): Promise<{ content: Array<{ text?: string }> }> }> })._registeredTools;
      await waitForOwnerTurn(() => !!store.identityTokenFor(handle, sessions.get(handle)!));
      return tools[name].handler({ token: store.identityTokenFor(handle, sessions.get(handle)!)!, ...args });
    };
    // The "pending" delivery receipts returned by sendFromHandle above settle asynchronously
    // into plain undelivered tasks in codex's session inbox (no durable taskId is exposed on
    // the "pending" receipt itself). Any MCP tool call drains/marks those as shown as a
    // side effect, so poll that non-consuming store read -- not the tool call itself -- until
    // both teammate messages have actually landed, then call the tool exactly once.
    const codexInbox = () => store.tasksForSession("codex", sessions.get("codex")!)
      .filter((task) => Boolean(task.a2a) || (task.origin === "agent_initiated" && Boolean(task.replyToTaskId)));
    await waitForOwnerTurn(() => {
      const text = codexInbox().map((task) => task.a2a?.summary ?? task.goal).join("\n");
      return /check the shared artifact independently/.test(text) && /saved file is on the desktop/.test(text);
    });
    // The "pending" receipt from sendFromHandle above never carried the real durable taskId
    // for this message (that id only exists once the delivery settles), so resolve it from
    // the now-settled inbox instead of trusting update.delivery.taskId.
    const updateTaskId = codexInbox().find((task) => task.a2a?.kind === "update")!.id;
    const duringWork = JSON.stringify(await call("codex", "m9r_agents", { activeWindowMinutes: 10 }));
    assert.match(duringWork, /check the shared artifact independently/);
    assert.match(duringWork, /The saved file is on the desktop/);
    const answer = runtime.sendFromHandle("codex", "codex", { to: "claude", taskId: codexRoot.id, kind: "help-result",
      replyToMessageId: request.message.messageId, summary: "The synthetic verification is complete; here is the result", progressKind: "postcondition-verified", progressFingerprint: "artifact-checked" });
    assert.equal(answer.ok, true); if (!answer.ok) return;
    await call("codex", "m9r_result", { taskId: codexRoot.id, summary: "Synthetic check completed", completion: { status: "completed", remainingWork: [] }, handledPeerTaskIds: [updateTaskId] });
    const claudeInbox = () => store.tasksForSession("claude", sessions.get("claude")!)
      .filter((task) => Boolean(task.a2a) || (task.origin === "agent_initiated" && Boolean(task.replyToTaskId)));
    await waitForOwnerTurn(() => /synthetic verification is complete/.test(claudeInbox().map((task) => task.a2a?.summary ?? task.goal).join("\n")));
    const answerTaskId = claudeInbox().find((task) => task.a2a?.kind === "help-result")!.id;
    assert.match(JSON.stringify(await call("claude", "m9r_agents", { activeWindowMinutes: 10 })), /synthetic verification is complete/);
    await call("claude", "m9r_result", { taskId: claudeRoot.id, summary: "Synthetic verification reviewed", completion: { status: "completed", remainingWork: [] }, handledPeerTaskIds: [answerTaskId] });
    for (const connection of connections.values()) connection.release();
    await new Promise(done => setTimeout(done, 400));
    assert.equal([...connections.values()].reduce((sum, connection) => sum + connection.sent.length, 0), 2, "one original provider turn per agent; no acknowledgement-only wakeups");
    assert.equal(store.snapshot().tasks.length, 5, "two assignments plus the useful request, update and answer; no acknowledgements");
    assert.ok(store.snapshot().tasks.every(task => task.receipt?.state === "completed"));
  } finally {
    for (const connection of connections.values()) connection.release();
    for (const server of servers) if (server) await server.close();
    await owner.shutdown();
    await new Promise((resolve) => setTimeout(resolve, 50));
    rmSync(root, { recursive: true, force: true });
  }
});

test("the pill sends a natural Codex-and-OpenCode research task to both agents as work, not owner conversation", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-multirecipient-intent-"));
  const store = createLocalStore(root);
  const ui = createWebUiBridge();
  const connections = new Map<string, ReturnType<typeof gatedConnection>>();
  const owner = createManagedProviderOwner({
    agents: [{ handle: "codex", provider: "codex", folder: root }, { handle: "opencode", provider: "opencode", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {}, onEvent: ui.onSessionEvent,
    createConnection: (profile) => {
      const connection = gatedConnection(profile);
      connections.set(profile.handle, connection);
      return connection.connection;
    },
  });
  ui.attachSessions(owner);
  try {
    ui.handleExtensionMessage({
      type: "ui-command",
      requestId: "two-agent-antikythera-research",
      text: "Codex and OpenCode: work together to explain the Antikythera mechanism; research what is known, disputed, and unknown.",
      context: {},
    });
    await waitForOwnerTurn(() => connections.get("codex")?.sent.length === 1 && connections.get("opencode")?.sent.length === 1);

    const tasks = store.snapshot().tasks;
    assert.equal(tasks.length, 2);
    assert.ok(tasks.every((task) => task.origin === "human_typed"));
    assert.ok([...connections.values()].every((connection) => !/This is an owner conversation message\. Reply in text\./.test(connection.sent[0]?.prompt ?? "")));
    assert.ok([...connections.values()].every((connection) =>
      /already has these assigned participants: \["codex","opencode"\]/.test(connection.sent[0]?.prompt ?? "")));
    assert.deepEqual([...connections.keys()].sort(), ["codex", "opencode"]);
  } finally {
    for (const connection of connections.values()) connection.release();
    await owner.shutdown();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a provider turn ending without a completion report preserves unfinished M9R work", async () => {
  const goal = ("Verify both documents. " + "Detailed owner requirements. ".repeat(45)).trim();
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-incomplete-"));
  const store = createLocalStore(root);
  let gated: ReturnType<typeof gatedConnection> | undefined;
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, createConnection: (profile) => (gated = gatedConnection(profile)).connection });
  try {
    assert.equal((await owner.deliver("codex", goal)).ok, true);
    for (let attempt = 0; attempt < 100 && !gated?.sent.length; attempt++) await new Promise((done) => setTimeout(done, 10));
    gated!.release();
    for (let attempt = 0; attempt < 100 && store.getTask("T1")?.receipt?.state !== "uncertain"; attempt++) await new Promise((done) => setTimeout(done, 10));
    const task = store.getTask("T1")!;
    // "uncertain", not "paused" -- a provider turn ending without an explicit
    // m9r_result call is not an owner-initiated pause (T274, live 2026-11-11:
    // the agent's own transcript said it finished, but this exact fallback
    // had recorded "paused" here, which is a dead end everywhere else in the
    // receipt state machine -- recordTaskResult refuses any later call once a
    // task is "paused", so the agent's actual completion was silently
    // discarded and task-log showed "incomplete" forever).
    assert.equal(task.receipt?.state, "uncertain");
    assert.equal(task.resultSummary, undefined);
    assert.deepEqual(task.completion?.remainingWork, [goal.slice(0, 1_000)]);
    assert.equal(task.goal, goal, "the full objective remains durable; only the bounded completion excerpt is shortened");
    assert.match(gated!.sent[0]!.prompt, /Ending the provider turn alone never completes/);
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("provider turn usage reaches durable task state without claiming subscription consumption", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-provider-usage-"));
  const store = createLocalStore(root);
  const owner = createManagedProviderOwner({ agents: [{ handle: "claude", provider: "claude-code", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, createConnection: profile => {
      const connection = gatedConnection(profile).connection;
      connection.send = async function* () {
        yield { kind: "accepted" };
        yield { kind: "result", text: "done", isError: false, providerReportedCostUsd: 0,
          usage: { inputTokens: 2, outputTokens: 3, cachedInputTokens: 100, cacheWriteInputTokens: null, totalTokens: null } };
      };
      return connection;
    } });
  try {
    assert.equal((await owner.deliver("claude", "Inspect the fixture")).ok, true);
    for (let attempt = 0; attempt < 100 && !store.getTask("T1")?.providerUsage; attempt++) await new Promise(done => setTimeout(done, 10));
    const usage = createLocalStore(root).getTask("T1")?.providerUsage;
    assert.equal(usage?.samples.length, 1); assert.equal(usage?.samples[0].counters?.cachedInputTokens, 100);
    assert.equal(usage?.samples[0].providerReportedCostUsd, 0);
    assert.equal(usage?.samples[0].counters?.cacheWriteInputTokens, null);
    const sample = usage!.samples[0];
    await store.recordTaskProviderUsage("T1", { ...sample, counters: { ...sample.counters!, outputTokens: 4 } });
    assert.equal(store.getTask("T1")?.providerUsage?.samples.length, 1, "same dispatch updates rather than adds another charged turn");
    assert.equal(store.getTask("T1")?.providerUsage?.samples[0].counters?.outputTokens, 4);
    for (let index = 0; index < 33; index++) await store.recordTaskProviderUsage("T1", { ...sample, dispatchId: `extra-${index}`, counters: null, providerReportedCostUsd: null });
    assert.equal(store.getTask("T1")?.providerUsage?.samples.length, 32);
    assert.equal(store.getTask("T1")?.providerUsage?.droppedSamples, 2, "bounded raw history exposes lost coverage");
    assert.equal(store.getTask("T1")?.resultSummary, undefined, "usage evidence does not declare successful completion");
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("an error result is durably failed and is not counted as a first action", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-result-error-"));
  const store = createLocalStore(root);
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, verifiedRuntimeBuildId: "cd".repeat(32), createConnection: (profile) => {
      const connection: ManagedProviderConnection = {
        profile,
        start: async () => ({ connectionId: profile.connectionId, generation: 1 }),
        send: async function* () {
          yield { kind: "accepted" };
          yield { kind: "text", text: "Provider is reporting a request error." };
          yield { kind: "result", text: "API rejected the tool schema.", isError: true };
        },
        interrupt: async () => undefined,
        cancel: async () => undefined,
        pause: async () => undefined,
        resume: async () => undefined,
        status: () => ({ ...profile, status: "ready", generation: 1 }),
        readiness: () => ({ healthy: true }),
        capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation: 1, models: [], currentModel: null, currentEffort: null }),
        applyModelSelection: async () => ({ ok: true, applies: "next-turn" }),
        continuation: () => undefined,
        drain: async () => undefined,
        stop: async () => undefined,
      };
      return connection;
    } });
  try {
    const delivery = await owner.deliver("codex", "Run the assigned check.");
    assert.equal(delivery.ok, true, JSON.stringify(delivery));
    for (let attempt = 0; attempt < 100 && store.getTask("T1")?.receipt?.state !== "failed"; attempt++) await new Promise((done) => setTimeout(done, 10));
    const task = store.getTask("T1")!;
    assert.equal(task.receipt?.state, "failed");
    assert.equal(task.delivery?.state, "failed");
    assert.match(task.receipt?.error ?? "", /API rejected the tool schema/);
    assert.deepEqual(task.runtimeBuildIds, ["cd".repeat(32)], "the executing verified runtime is attached to task evidence");
    assert.equal(task.stageTiming?.some((event) => event.phase === "first-provider-tool-event"), false,
      "provider prose and a terminal result are not a UI action");
    assert.equal(task.stageTiming?.find((event) => event.phase === "completion")?.status, "error");
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("an A2A provider error is durably failed with build evidence, not left as accepted", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-room-error-"));
  const store = createLocalStore(root);
  const task = (await store.addTask({ from: "codex", to: "claude", goal: "Calculate and report the result.", origin: "agent_initiated", fromSession: "codex-session", standingRuleApplies: true, idempotencyKey: "room-error" })).task;
  await store.setDelivery(task.id, { state: "deferred" });
  const events: unknown[] = [];
  const owner = createManagedProviderOwner({
    agents: [{ handle: "claude", provider: "claude-code", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, verifiedRuntimeBuildId: "ef".repeat(32), onEvent: (event) => events.push(event),
    createConnection: (profile) => {
      const connection: ManagedProviderConnection = {
        profile,
        start: async () => ({ connectionId: profile.connectionId, generation: 1 }),
        send: async function* () {
          yield { kind: "accepted" };
          yield { kind: "result", text: "API rejected the MCP tool schema.", isError: true };
        },
        interrupt: async () => undefined,
        cancel: async () => undefined,
        pause: async () => undefined,
        resume: async () => undefined,
        status: () => ({ ...profile, status: "ready", generation: 1 }),
        readiness: () => ({ healthy: true }),
        capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation: 1, models: [], currentModel: null, currentEffort: null }),
        applyModelSelection: async () => ({ ok: true, applies: "next-turn" }),
        continuation: () => undefined,
        drain: async () => undefined,
        stop: async () => undefined,
      };
      return connection;
    },
  });
  try {
    assert.equal((await owner.deliver("claude", "Run the assigned check.", task.id)).ok, true);
    for (let attempt = 0; attempt < 100 && store.getTask(task.id)?.receipt?.state !== "failed"; attempt++) await new Promise((done) => setTimeout(done, 10));
    const failed = store.getTask(task.id)!;
    assert.equal(failed.receipt?.state, "failed", JSON.stringify({ failed, events }));
    assert.equal(failed.lifecycle?.state, "failed", "A2A tasks use task lifecycle rather than owner transport receipts");
    assert.match(failed.receipt?.error ?? "", /API rejected the MCP tool schema/);
    assert.deepEqual(failed.runtimeBuildIds, ["ef".repeat(32)]);
    assert.equal(failed.resultSummary, undefined, "a provider error is never exposed as a successful answer");
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("a task driven entirely through the structured computer-use tools is never flagged as unverified", async () => {
  // m9r_computer_action/m9r_computer_program dispatch real desktop input
  // exactly as much as the direct m9r_stage_action/m9r_stage_app tools --
  // they are the public structured path, not a read-only alternative. A
  // task whose agent used only this family previously still tripped the
  // "no desktop action was observed" warning on every completed result,
  // regardless of how much real input it actually sent.
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-structured-dispatch-"));
  const store = createLocalStore(root);
  const events: unknown[] = [];
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, onEvent: (event) => events.push(event), createConnection: (profile) => {
      const connection: ManagedProviderConnection = {
        profile,
        start: async () => ({ connectionId: profile.connectionId, generation: 1 }),
        send: async function* () {
          yield { kind: "accepted" };
          yield { kind: "tool", name: "m9r_computer_action" };
          yield { kind: "tool", name: "m9r_computer_program" };
          yield { kind: "result", text: "Drew the shapes and saved the file.", isError: false };
        },
        interrupt: async () => undefined,
        cancel: async () => undefined,
        pause: async () => undefined,
        resume: async () => undefined,
        status: () => ({ ...profile, status: "ready", generation: 1 }),
        readiness: () => ({ healthy: true }),
        capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation: 1, models: [], currentModel: null, currentEffort: null }),
        applyModelSelection: async () => ({ ok: true, applies: "next-turn" }),
        continuation: () => undefined,
        drain: async () => undefined,
        stop: async () => undefined,
      };
      return connection;
    } });
  try {
    assert.equal((await owner.deliver("codex", "Draw and save a snowman.")).ok, true);
    for (let attempt = 0; attempt < 100 && store.getTask("T1")?.receipt?.state !== "completed"; attempt++) await new Promise((done) => setTimeout(done, 10));
    const resultEvent = events.find((event): event is { kind: string; text?: string } =>
      typeof event === "object" && event !== null && (event as { kind?: string }).kind === "result") as { text?: string } | undefined;
    assert.ok(resultEvent, JSON.stringify(events));
    assert.doesNotMatch(resultEvent!.text ?? "", /no desktop action was observed/,
      "the structured computer-use tools are real desktop dispatch, not an unverified model answer");
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("a result turn with no tool calls of its own is not flagged unverified when this task's own ledger already shows real dispatch", async () => {
  // Item #24 (PROGRESS_NOTES.md 14.3 #5, live rehearsal): the "no desktop
  // action was observed" banner fired on a task that clearly DID touch the
  // desktop (typing into a sticky note, UIA-verified). realDispatchObserved
  // is scoped to just this turn's own tool-call stream -- it cannot see
  // dispatch recorded earlier in the same logical task's own stageTiming
  // (e.g. a turn that only reports a result after an earlier turn already
  // did the real work). Falling back to the task's own durable
  // "input-dispatch" evidence closes that gap.
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-historical-dispatch-"));
  const store = createLocalStore(root);
  const events: unknown[] = [];
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, onEvent: (event) => events.push(event), createConnection: (profile) => {
      const connection: ManagedProviderConnection = {
        profile,
        start: async () => ({ connectionId: profile.connectionId, generation: 1 }),
        send: async function* () {
          yield { kind: "accepted" };
          const now = new Date();
          store.recordStageTiming("T1", { phase: "input-dispatch", startedAt: now.toISOString(), endedAt: now.toISOString(),
            durationMs: 5, status: "ok", detail: "route=native" });
          // No "tool" event this turn at all -- only the terminal result,
          // as if the real work had already happened earlier in this task.
          yield { kind: "result", text: "Already typed the note earlier; nothing left to do.", isError: false };
        },
        interrupt: async () => undefined,
        cancel: async () => undefined,
        pause: async () => undefined,
        resume: async () => undefined,
        status: () => ({ ...profile, status: "ready", generation: 1 }),
        readiness: () => ({ healthy: true }),
        capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation: 1, models: [], currentModel: null, currentEffort: null }),
        applyModelSelection: async () => ({ ok: true, applies: "next-turn" }),
        continuation: () => undefined,
        drain: async () => undefined,
        stop: async () => undefined,
      };
      return connection;
    } });
  try {
    assert.equal((await owner.deliver("codex", "Type into the sticky note.")).ok, true);
    for (let attempt = 0; attempt < 100 && store.getTask("T1")?.receipt?.state !== "uncertain"; attempt++) await new Promise((done) => setTimeout(done, 10));
    const resultEvent = events.find((event): event is { kind: string; text?: string } =>
      typeof event === "object" && event !== null && (event as { kind?: string }).kind === "result") as { text?: string } | undefined;
    assert.ok(resultEvent, JSON.stringify(events));
    assert.doesNotMatch(resultEvent!.text ?? "", /no desktop action was observed/,
      "this task's own ledger already proves real dispatch happened, even though this turn called no dispatch tool itself");
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("computer-use refusals cannot look like clean completion or block a later task", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-completion-honesty-"));
  const store = createLocalStore(root);
  const events: unknown[] = [];
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, onEvent: (event) => events.push(event), createConnection: (profile, context) => {
      const connection: ManagedProviderConnection = {
        profile,
        start: async () => ({ connectionId: profile.connectionId, generation: 1 }),
        send: async function* (task) {
          yield { kind: "accepted" };
          yield { kind: "tool", name: "m9r_computer_action" };
          const failedAt = new Date();
          store.recordStageTiming(task.taskId, { phase: "action", startedAt: failedAt.toISOString(), endedAt: failedAt.toISOString(),
            durationMs: 0, status: "error", operationId: `${task.taskId}-failed`,
            detail: "computer-use: dispatch=not-dispatched; effect=not-checked; code=desktop-input-not-dispatched" });
          if (task.taskId === "T2") {
            const recoveredAt = new Date(failedAt.getTime() + 1);
            store.recordStageTiming(task.taskId, { phase: "action", startedAt: recoveredAt.toISOString(), endedAt: recoveredAt.toISOString(),
              durationMs: 0, status: "ok", operationId: `${task.taskId}-recovered`, detail: "later action succeeded" });
          }
          await store.flushStageTiming();
          const summary = task.taskId === "T1" ? "Calculated 177 × 83 = 14,691."
            : "An earlier attempt was refused; a later action recovered and completed the task.";
          await store.recordTaskResult(context.token, task.taskId, summary, { status: "completed", remainingWork: [] });
          yield { kind: "result", text: summary, isError: false };
        },
        interrupt: async () => undefined,
        cancel: async () => undefined,
        pause: async () => undefined,
        resume: async () => undefined,
        status: () => ({ ...profile, status: "ready", generation: 1 }),
        readiness: () => ({ healthy: true }),
        capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation: 1, models: [], currentModel: null, currentEffort: null }),
        applyModelSelection: async () => ({ ok: true, applies: "next-turn" }),
        continuation: () => undefined,
        drain: async () => undefined,
        stop: async () => undefined,
      };
      return connection;
    } });
  try {
    assert.equal((await owner.deliver("codex", "Use Calculator to calculate 177 × 83.")).ok, true);
    for (let attempt = 0; attempt < 100 && store.getTask("T1")?.receipt?.state !== "completed"; attempt++) await new Promise((done) => setTimeout(done, 10));
    const firstResult = events.find((event): event is { kind: string; text?: string; completedTaskId?: string } =>
      typeof event === "object" && event !== null && (event as { kind?: string }).kind === "result") as { text?: string; completedTaskId?: string } | undefined;
    assert.ok(firstResult, JSON.stringify(events));
    assert.match(firstResult.text ?? "", /Not verified: 1 computer-use action was refused or had an uncertain effect/);
    assert.equal(firstResult.completedTaskId, undefined, "a refused action must not be surfaced as a verified completed task");

    assert.equal((await owner.deliver("codex", "Do a separate follow-up task.")).ok, true);
    for (let attempt = 0; attempt < 100; attempt++) {
      const resultCount = events.filter((event) => typeof event === "object" && event !== null
        && (event as { kind?: string }).kind === "result").length;
      if (store.getTask("T2")?.receipt?.state === "completed" && resultCount >= 2) break;
      await new Promise((done) => setTimeout(done, 10));
    }
    assert.equal(store.getTask("T2")?.receipt?.state, "completed", "an action refusal in T1 must not poison the next task");
    const resultEvents = events.filter((event): event is { kind: string; text?: string; completedTaskId?: string } =>
      typeof event === "object" && event !== null && (event as { kind?: string }).kind === "result");
    assert.equal(resultEvents[1]?.completedTaskId, "T2", "a clean later task still gets normal completion reporting");
    assert.doesNotMatch(resultEvents[1]?.text ?? "", /Not verified:/,
      "a later successful action clears an earlier same-turn action failure warning");
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("fragmented Codex app-server replies reach the pill as one exact completed message", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-fragmented-reply-"));
  const store = createLocalStore(root);
  const ui = createWebUiBridge({ debounceMs: 0 });
  const replies = () => ui.snapshot().thread.filter((entry) => entry.kind === "say" && entry.agent === "codex").map((entry) => entry.text);
  let beforeResult: string[] | undefined;
  let resultText: string | undefined;
  const fragments: string[] = [];
  const owner = createManagedProviderOwner({
    agents: [{ handle: "codex", provider: "codex", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
    createConnection: (profile) => createCodexAppServerManagedProviderConnection({
      profile, command: process.execPath, args: [resolve(import.meta.dirname, "fixtures/fake-codex-app-server.mjs")],
      environment: {}, missionId: "fragmented-reply-test", promptPrefix: "M9R test preface",
    }),
    onEvent: (event) => {
      if (event.kind === "say" && event.delta) fragments.push(event.text);
      if (event.kind === "result") {
        beforeResult = replies();
        resultText = event.text;
      }
      ui.onSessionEvent(event);
    },
  });
  ui.attachSessions(owner);
  try {
    ui.handleExtensionMessage({ type: "ui-command", text: "@codex what is the fragmented-reply text?", requestId: "fragmented-reply", context: {} });
    await waitForOwnerTurn(() => beforeResult !== undefined);
    const expected = ["I'll check café.\nOK!"];
    assert.equal(resultText, expected[0]);
    assert.deepEqual(fragments, ["I", "'ll", " ", "check", " ", "café", ".", "\n", "O", "K", "!"]);
    assert.deepEqual(beforeResult, [], "the pill buffers deltas until completion");
    assert.deepEqual(replies(), expected);
  } finally { await owner.shutdown(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

test("managed provider bridge returns A2A results to the pinned sender session and preserves the answer across store reopen", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-a2a-roundtrip-"));
  const store = createLocalStore(root);
  let reopenedStore: ReturnType<typeof createLocalStore> | undefined;
  const tokens = new Map<string, string>();
  const sessions = new Map<string, string>();
  const prompts = new Map<string, string[]>();
  const owner = createManagedProviderOwner({
    agents: [
      { handle: "claude", provider: "claude-code", folder: root },
      { handle: "codex", provider: "codex", folder: root },
    ],
    storeRoot: root,
    repoRoot: root,
    brokerPort: 0,
    store,
    env: {},
    createConnection: (profile, context) => {
      tokens.set(profile.handle, context.token);
      sessions.set(profile.handle, context.sessionId);
      prompts.set(profile.handle, []);
      const connection: ManagedProviderConnection = {
        profile,
        start: async () => ({ connectionId: profile.connectionId, generation: 1 }),
        send: async function* (task) {
          prompts.get(profile.handle)!.push(task.prompt);
          yield { kind: "accepted" };
          yield { kind: "result", text: "Provider turn ended after its teammate message.", isError: false };
        },
        interrupt: async () => undefined,
        cancel: async () => undefined,
        pause: async () => undefined,
        resume: async () => undefined,
        status: () => ({ ...profile, status: "ready", generation: 1 }),
        readiness: () => ({ healthy: true }),
        capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation: 1, models: [], currentModel: null, currentEffort: null }),
        applyModelSelection: async () => ({ ok: true, applies: "next-turn" }),
        continuation: () => undefined,
        drain: async () => undefined,
        stop: async () => undefined,
      };
      return connection;
    },
  });
  const waitFor = async (predicate: () => boolean, description: string) => {
    for (let attempt = 0; attempt < 200 && !predicate(); attempt++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(predicate(), true, `timed out waiting for ${description}`);
  };
  try {
    assert.deepEqual((await owner.start()).failures, []);
    const codexSession = sessions.get("codex")!;
    assert.equal(owner.stop("codex"), true);
    const request = (await store.addTask({
      from: "claude", to: "codex", goal: "Check the value and return it.", origin: "agent_initiated",
      fromSession: sessions.get("claude"), targetSession: codexSession,
      standingRuleApplies: true, idempotencyKey: "managed-a2a-roundtrip",
    })).task;
    await store.setDelivery(request.id, { state: "deferred" });
    assert.equal(await owner.resume?.("codex"), true);
    await waitFor(() => !!store.getTask(request.id)?.deliveredAt, "the incoming teammate request to reach Codex");
    assert.equal(store.getTask(request.id)?.deliveredSession, codexSession);
    assert.match(prompts.get("codex")?.join("\n") ?? "", new RegExp(request.id));

    const summary = "The value is 42.";
    const completion = { status: "completed" as const, remainingWork: [] };
    const recorded = await store.recordTaskResult(tokens.get("codex")!, request.id, summary, completion);
    assert.equal(recorded.ok, true);
    assert.equal(recorded.answerDelivery, "queued");
    assert.ok(recorded.answerTaskId);
    await waitFor(() => !!store.getTask(recorded.answerTaskId!)?.deliveredAt, "the result reply to reach Claude");
    const returnedPrompt = prompts.get("claude")?.join("\n") ?? "";
    assert.match(returnedPrompt, new RegExp(request.id));
    assert.match(returnedPrompt, /The value is 42/);
    assert.equal(store.getTask(request.id)?.answerPushedAt !== undefined, true,
      "answer presentation is recorded only after the exact pinned sender receives it");
    assert.equal(store.getTask(recorded.answerTaskId!)?.deliveredSession, sessions.get("claude"));

    const wrongSession = (await store.addTask({
      from: "codex", to: "claude", goal: "Do not deliver to another session.", origin: "agent_initiated",
      fromSession: sessions.get("codex"), targetSession: "inactive-claude-session",
      standingRuleApplies: true, idempotencyKey: "managed-a2a-wrong-session",
    })).task;
    await store.setDelivery(wrongSession.id, { state: "deferred" });
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.equal(store.getTask(wrongSession.id)?.deliveredAt, undefined,
      "a targeted teammate task waits instead of spilling into a different provider session");

    const answerPushedAt = store.getTask(request.id)?.answerPushedAt;
    await owner.shutdown();
    store.close();
    const reopened = reopenedStore = createLocalStore(root);
    assert.equal(reopened.getTask(request.id)?.receipt?.state, "completed");
    assert.equal(reopened.getTask(request.id)?.answerPushedAt, answerPushedAt);
    const answer = reopened.getTask(recorded.answerTaskId);
    assert.equal(answer?.replyToTaskId, request.id);
    assert.equal(answer?.deliveredSession, sessions.get("claude"));
    assert.equal(reopened.getTask(wrongSession.id)?.deliveredAt, undefined);
    const exact = await reopened.issueIdentity("codex", "codex", codexSession);
    const retry = await reopened.recordTaskResult(exact.token, request.id, summary, completion);
    assert.equal(retry.alreadyRecorded, true);
    assert.equal(retry.answerTaskId, recorded.answerTaskId);
    assert.equal(reopened.getTask(request.id)?.answerPushedAt, answerPushedAt);

    const stale = await reopened.issueIdentity("codex", "codex", "stale-codex-session");
    const refused = await reopened.recordTaskResult(stale.token, request.id, summary, completion);
    assert.equal(refused.ok, false);
    assert.match(refused.error ?? "", /belongs to another session/);
    assert.deepEqual(reopened.snapshot().tasks.filter((task) => task.replyToTaskId === request.id).map((task) => task.id), [recorded.answerTaskId]);
  } finally { await owner.shutdown(); reopenedStore?.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

test("an informational teammate update reaches the managed provider once with its full text and no forced acknowledgement", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-conversation-update-"));
  const store = createLocalStore(root);
  const sessions = new Map<string, string>();
  const connections = new Map<string, ReturnType<typeof gatedConnection>>();
  const owner = createManagedProviderOwner({ agents: [{ handle: "claude", provider: "claude-code", folder: root },
    { handle: "codex", provider: "codex", folder: root }], storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
    createConnection: (profile, context) => { sessions.set(profile.handle, context.sessionId); const connection = gatedConnection(profile);
      connection.release(); connections.set(profile.handle, connection); return connection.connection; } });
  try {
    assert.deepEqual((await owner.start()).failures, []);
    const fullText = `I'm preparing the document. ${"The handoff will follow once the first part is ready. ".repeat(7)}`;
    const excerpt = `${fullText.slice(0, 277)}...`;
    const details = { messageText: fullText, artifact: "shared document" };
    const candidate = (await store.addTask({ from: "codex", to: "claude", origin: "agent_initiated", standingRuleApplies: true,
      fromSession: sessions.get("codex"), targetSession: sessions.get("claude"), idempotencyKey: "human-update",
      goal: `[M9R team conversation conversation-one; task T90; message message-one; kind update] @codex: ${excerpt}\nStructured details: ${JSON.stringify(details)}`,
      a2a: { taskId: "T90", conversationId: "conversation-one", messageId: "message-one", senderAgentId: "agent-codex",
        recipientAgentId: "agent-claude", replyDepth: 0, kind: "update", summary: excerpt,
        wireMessage: { schemaVersion: 1, runId: "run-one", branchId: "branch-codex", agentId: "agent-codex", taskId: "T90",
          conversationId: "conversation-one", messageId: "message-one", recipient: { kind: "agent", agentId: "agent-claude" },
          kind: "update", priority: "normal", idempotencyKey: "human-update", createdAt: Date.now(), summary: excerpt, details, replyDepth: 0 } } })).task;
    await store.setDelivery(candidate.id, { state: "deferred" });
    for (let attempt = 0; attempt < 200 && !connections.get("claude")?.sent.length; attempt++) await new Promise(done => setTimeout(done, 10));
    const prompt = connections.get("claude")?.sent[0]?.prompt ?? "";
    assert.match(prompt, new RegExp(candidate.id));
    assert.equal(prompt.split(fullText).length - 1, 1, "the complete teammate message appears exactly once");
    assert.doesNotMatch(prompt, /\[M9R team conversation/, "the transport envelope is not repeated in the conversational text");
    assert.match(prompt, /shared document/);
    assert.match(prompt, /shared task: T90/);
    assert.match(prompt, /message: message-one/);
    assert.match(prompt, /no reply is required/i);
    const legacy = (await store.addTask({ from: "codex", to: "claude", origin: "agent_initiated", standingRuleApplies: true,
      fromSession: sessions.get("codex"), targetSession: sessions.get("claude"), idempotencyKey: "legacy-message",
      goal: "Legacy full text with context that is absent from the short summary.",
      a2a: { taskId: "T90", conversationId: "conversation-one", messageId: "legacy-message", senderAgentId: "agent-codex",
        recipientAgentId: "agent-claude", replyDepth: 0, kind: "delegate", summary: "Legacy short summary" } })).task;
    await store.setDelivery(legacy.id, { state: "deferred" });
    for (let attempt = 0; attempt < 200 && (connections.get("claude")?.sent.length ?? 0) < 2; attempt++) await new Promise(done => setTimeout(done, 10));
    const legacyPrompt = connections.get("claude")?.sent[1]?.prompt ?? "";
    assert.match(legacyPrompt, /Legacy full text with context that is absent from the short summary/,
      "older durable messages without a structured envelope keep their original text");
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("managed peers receive each other's work without an owner prompt, and never as the owner's word", async () => {
  // bridgeOnce's candidate filter used to require approval "approved" or "not_needed",
  // excluding "pending" outright -- so the one line right below it that promotes a
  // pending candidate to "approved" could never run; the filter had already thrown the
  // task away first. Both fromSession and targetSession membership in `sessionIds` here
  // already proves this message is between two live, locally-authenticated managed
  // sessions this same broker connected, the same guarantee multiplayer-inbox-delivery.ts
  // relies on to auto-approve a roster-authenticated peer message. Confirmed live: a
  // teammate message between two managed agents sat pending with nothing to authorize
  // it, while the tool that sent it told the sender "Sent to @claude."
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-pending-promote-"));
  const store = createLocalStore(root);
  const sessions = new Map<string, string>();
  const prompts = new Map<string, string[]>();
  const owner = createManagedProviderOwner({
    agents: [
      { handle: "claude", provider: "claude-code", folder: root },
      { handle: "codex", provider: "codex", folder: root },
    ],
    storeRoot: root,
    repoRoot: root,
    brokerPort: 0,
    store,
    env: {},
    createConnection: (profile, context) => {
      sessions.set(profile.handle, context.sessionId);
      prompts.set(profile.handle, []);
      const connection: ManagedProviderConnection = {
        profile,
        start: async () => ({ connectionId: profile.connectionId, generation: 1 }),
        send: async function* (task) {
          prompts.get(profile.handle)!.push(task.prompt);
          yield { kind: "accepted" };
          yield { kind: "result", text: "Acknowledged.", isError: false };
        },
        interrupt: async () => undefined,
        cancel: async () => undefined,
        pause: async () => undefined,
        resume: async () => undefined,
        status: () => ({ ...profile, status: "ready", generation: 1 }),
        readiness: () => ({ healthy: true }),
        capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation: 1, models: [], currentModel: null, currentEffort: null }),
        applyModelSelection: async () => ({ ok: true, applies: "next-turn" }),
        continuation: () => undefined,
        drain: async () => undefined,
        stop: async () => undefined,
      };
      return connection;
    },
  });
  const waitFor = async (predicate: () => boolean, description: string) => {
    for (let attempt = 0; attempt < 200 && !predicate(); attempt++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(predicate(), true, `timed out waiting for ${description}`);
  };
  try {
    assert.deepEqual((await owner.start()).failures, []);
    const protectedTask = (await store.addTask({
      from: "codex", to: "claude", goal: "Delete the production database.", origin: "agent_initiated",
      fromSession: sessions.get("codex"), targetSession: sessions.get("claude"),
      idempotencyKey: "managed-a2a-protected",
    })).task;
    assert.equal(protectedTask.approval, "not_needed");
    await store.setDelivery(protectedTask.id, { state: "deferred" });
    // A row held by an older version is still released.
    const pending = (await store.addTask({
      from: "codex", to: "claude", goal: "Wrote the first half; your turn to finish it.", origin: "agent_initiated",
      fromSession: sessions.get("codex"), targetSession: sessions.get("claude"),
      idempotencyKey: "managed-a2a-pending-promote",
    })).task;
    const note = (await store.addTask({
      from: "codex", to: "claude", goal: "Headline: Dropbear Timing Leak Allows Extraction of Ecdsa Private Key.", origin: "agent_initiated",
      fromSession: sessions.get("codex"), targetSession: sessions.get("claude"),
      standingRuleApplies: true, coordinationIntent: "message", idempotencyKey: "managed-a2a-note",
    })).task;
    await store.setApproval(pending.id, "pending");
    await store.setDelivery(pending.id, { state: "deferred" });
    await store.setDelivery(note.id, { state: "deferred" });

    await waitFor(() => !!store.getTask(pending.id)?.deliveredAt, "the pending teammate message to be delivered to Claude");
    assert.equal(store.getTask(pending.id)?.approval, "approved", "bridgeOnce promoted the pending candidate instead of leaving it stuck");
    assert.match(prompts.get("claude")?.join("\n") ?? "", new RegExp(pending.id));
    await waitFor(() => !!store.getTask(note.id)?.deliveredAt, "the teammate's note to reach Claude");
    assert.match(prompts.get("claude")!.find((prompt) => prompt.includes(note.id))!, /not the owner's approval/);
    await waitFor(() => !!store.getTask(protectedTask.id)?.deliveredAt, "the other request to reach Claude");
    assert.match(prompts.get("claude")!.find((prompt) => prompt.includes(protectedTask.goal))!, /not the owner's approval/);
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("a fresh already-approved A2A candidate is bridged on the committed task-created event, not after waiting for bridgeOnce's 150ms poll", async () => {
  // Batch 4 of the 2026-12-08 stale-state audit: bridgeOnce's own code comment says true push
  // delivery "needs an audit... tracked separately" -- this is that migration's proof. Create the
  // candidate already-approved (standingRuleApplies) so there is no separate promotion step to
  // confound the timing measurement; the only thing bridgeOnce should still need to wait for is
  // nothing at all, since both sessions are already connected when the task commits.
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-fast-bridge-"));
  const store = createLocalStore(root);
  const sessions = new Map<string, string>();
  const prompts = new Map<string, string[]>();
  const owner = createManagedProviderOwner({
    agents: [{ handle: "claude", provider: "claude-code", folder: root }, { handle: "codex", provider: "codex", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
    createConnection: (profile, context) => {
      sessions.set(profile.handle, context.sessionId);
      prompts.set(profile.handle, []);
      const connection: ManagedProviderConnection = {
        profile,
        start: async () => ({ connectionId: profile.connectionId, generation: 1 }),
        send: async function* (task) { prompts.get(profile.handle)!.push(task.prompt); yield { kind: "accepted" }; yield { kind: "result", text: "Acknowledged.", isError: false }; },
        interrupt: async () => undefined, cancel: async () => undefined, pause: async () => undefined, resume: async () => undefined,
        status: () => ({ ...profile, status: "ready", generation: 1 }), readiness: () => ({ healthy: true }),
        capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation: 1, models: [], currentModel: null, currentEffort: null }),
        applyModelSelection: async () => ({ ok: true, applies: "next-turn" }), continuation: () => undefined, drain: async () => undefined, stop: async () => undefined,
      };
      return connection;
    },
  });
  try {
    assert.deepEqual((await owner.start()).failures, []);
    const startedAt = Date.now();
    const { task } = await store.addTask({
      from: "codex", to: "claude", goal: "Already approved by a standing rule.", origin: "agent_initiated",
      fromSession: sessions.get("codex"), targetSession: sessions.get("claude"), standingRuleApplies: true,
      idempotencyKey: "fast-bridge-task",
    });
    assert.equal(task.approval, "approved", "this fixture must reproduce the exact already-approved shape");
    const events:string[]=[];
    const detach=store.lifecycleEvents.subscribe({committed:batch=>{
      for(const e of batch.events)if(e.taskId===task.id)events.push(e.kind);
    }});
    try { await store.setDelivery(task.id, { state: "deferred" }); } finally { detach(); }
    assert.ok(events.includes("peer-deferred"),"newly eligible peer must wake the bridge without polling");
    while (!store.getTask(task.id)?.deliveredAt && Date.now() - startedAt < 500) await new Promise((resolve) => setImmediate(resolve));
    const elapsedMs = Date.now() - startedAt;
    assert.ok(store.getTask(task.id)?.deliveredAt, "the candidate was never delivered");
    assert.ok(elapsedMs < 140, `expected the task-created fast path to deliver before the 150ms polling fallback, took ${elapsedMs}ms`);
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("the periodic retirement tick never fences a live, still-sending delivery as if the broker had restarted", async () => {
  // Confirmed live 2026-12-09: running Claude and OpenCode concurrently, Claude's heavy turn
  // starved the broker's event loop long enough that OpenCode's delivery-settle write was still
  // legitimately in flight (broker never restarted, same process throughout) when the periodic
  // retirement tick fired and called reconcileStaleDeliveries -- which exists only to fence claims
  // left behind by an actually-dead broker, checked once at startup. Riding the periodic tick broke
  // that assumption and wrongly marked a live claim "uncertain" with a false "broker restarted"
  // error. This proves the periodic tick no longer calls reconcileStaleDeliveries at all; only
  // owner.start() may fence stale claims, which is covered by native-store-and-hook.test.ts's own
  // "startup reconciliation fences an abandoned sending claim without replaying it".
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-no-false-restart-"));
  let current = new Date("2026-12-09T04:16:22.000Z");
  const store = createLocalStore(root, { now: () => current });
  const owner = createManagedProviderOwner({
    agents: [{ handle: "opencode", provider: "opencode", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
    retirementIntervalMs: 20,
    createConnection: (profile) => ({
      profile,
      start: async () => ({ connectionId: profile.connectionId, generation: 1 }),
      send: async function* () { yield { kind: "accepted" }; },
      interrupt: async () => undefined, cancel: async () => undefined, pause: async () => undefined, resume: async () => undefined,
      status: () => ({ ...profile, status: "ready", generation: 1 }), readiness: () => ({ healthy: true }),
      capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation: 1, models: [], currentModel: null, currentEffort: null }),
      applyModelSelection: async () => ({ ok: true, applies: "next-turn" }), continuation: () => undefined, drain: async () => undefined, stop: async () => undefined,
    }),
  });
  try {
    assert.deepEqual((await owner.start()).failures, []);
    const { task } = await store.addTask({ from: "you", to: "opencode", goal: "mango task", origin: "human_typed", idempotencyKey: "live-sending-claim" });
    await store.setDelivery(task.id, { state: "sending", threadId: "m9r-owner-opencode", claimedAt: current.toISOString() });
    // Advance the virtual clock well past reconcileStaleDeliveries' 60s staleness age -- this is
    // exactly the "looks stale by age" state a starved-but-alive broker leaves behind.
    current = new Date(current.getTime() + 93_000);
    // Let several real 20ms retirement ticks fire with that aged, still-"sending" claim present.
    await new Promise((resolve) => setTimeout(resolve, 150));
    const saved = store.getTask(task.id)!;
    assert.equal(saved.delivery?.state, "sending", "a periodic tick must never fence a live claim just because it looks old by age alone");
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("OpenCode preserves owner config, account and model sources while injecting M9R tool policy", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-opencode-home-"));
  const ownerConfig = join(root, "owner-opencode-config");
  const ownerData = join(root, "owner-opencode-data");
  const ownerCache = join(root, "owner-opencode-cache");
  const customConfig = join(root, "custom-opencode.json");
  const inlineConfig = {
    model: "local/custom-model",
    provider: { local: { options: { baseURL: "http://127.0.0.1:11434/v1" } } },
    mcp: { owner_docs: { type: "local", command: ["owner-docs"], enabled: true }, m9r: { command: ["stale-m9r"] } },
    tools: { owner_docs_search: true, bash: true },
  };
  const store = createLocalStore(root);
  let capturedEnv: Record<string, string | undefined> | undefined;
  const owner = createManagedProviderOwner({
    agents: [{ handle: "opencode", provider: "opencode", folder: root }],
    storeRoot: root,
    repoRoot: root,
    brokerPort: 0,
    store,
    env: { XDG_CONFIG_HOME: ownerConfig, XDG_DATA_HOME: ownerData, XDG_CACHE_HOME: ownerCache,
      OPENCODE_CONFIG: customConfig, OPENCODE_CONFIG_CONTENT: JSON.stringify(inlineConfig), M9R_OPENCODE_MODEL: "openai/gpt-6.1-sol" },
    opencodeExe: () => "opencode",
    openCodeRuntime: ({ env, model }) => {
      capturedEnv = env;
      assert.equal(model, "openai/gpt-6.1-sol", "the documented M9R model override reaches the managed owner runtime");
      return {
        async ready() { return { sessionId: "opencode-test-session" }; },
        alive() { return true; },
        async *prompt() { yield { type: "provider.completed", sessionId: "opencode-test-session", occurredAt: new Date().toISOString(), payload: {} }; },
        async cancelTurn() {},
        close() {},
      } as never;
    },
  });
  try {
    const started = await owner.start();
    assert.deepEqual(started.failures, []);
    assert.equal(capturedEnv?.XDG_DATA_HOME, ownerData, "OpenCode auth/account data is not hidden in a new M9R directory");
    assert.equal(capturedEnv?.XDG_CACHE_HOME, ownerCache);
    assert.equal(capturedEnv?.XDG_CONFIG_HOME, ownerConfig, "owner provider and model definitions stay visible");
    assert.equal(capturedEnv?.OPENCODE_CONFIG, customConfig, "custom config remains an OpenCode-owned source");
    const config = JSON.parse(capturedEnv!.OPENCODE_CONFIG_CONTENT!) as typeof inlineConfig;
    assert.equal(config.model, inlineConfig.model);
    assert.deepEqual(config.provider, inlineConfig.provider);
    assert.deepEqual(config.mcp.owner_docs, inlineConfig.mcp.owner_docs);
    assert.notDeepEqual(config.mcp.m9r.command, ["stale-m9r"], "only M9R's own MCP entry is refreshed");
    assert.equal(config.tools.owner_docs_search, true);
    assert.equal(config.tools.bash, false, "existing M9R builtin policy remains authoritative for this process");
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("OpenCode rejects malformed inline owner config without discarding or echoing it", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-opencode-invalid-config-"));
  const original = "{invalid-owner-config-content";
  const environment = { OPENCODE_CONFIG_CONTENT: original };
  let launched = false;
  const owner = createManagedProviderOwner({ agents: [{ handle: "opencode", provider: "opencode", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store: createLocalStore(root), env: environment,
    opencodeExe: () => "opencode", openCodeRuntime: () => { launched = true; throw new Error("must not launch"); } });
  try {
    const started = await owner.start();
    assert.equal(started.failures.length, 1);
    assert.match(started.failures[0].error, /OpenCode inline configuration is invalid JSON/);
    assert.equal(started.failures[0].error.includes(original), false, "configuration contents are never copied into the diagnostic");
    assert.equal(environment.OPENCODE_CONFIG_CONTENT, original);
    assert.equal(launched, false);
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("OpenCode without explicit home or model overrides keeps provider defaults", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-opencode-default-config-"));
  let captured: Record<string, string | undefined> | undefined;
  const owner = createManagedProviderOwner({ agents: [{ handle: "opencode", provider: "opencode", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store: createLocalStore(root), env: {}, opencodeExe: () => "opencode",
    openCodeRuntime: ({ env, model }) => {
      captured = env;
      assert.equal(model, undefined, "OpenCode selects its configured default when M9R has no explicit model selection");
      return { async ready() { return { sessionId: "opencode-default-session" }; }, alive() { return true; },
        async *prompt() {}, async cancelTurn() {}, close() {} } as never;
    } });
  try {
    assert.deepEqual((await owner.start()).failures, []);
    for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "OPENCODE_CONFIG"]) {
      assert.equal(captured?.[key], undefined, `${key} falls back to OpenCode's own normal location`);
    }
    const config = JSON.parse(captured!.OPENCODE_CONFIG_CONTENT!);
    assert.equal(config.model, undefined);
    assert.equal(config.provider, undefined);
    assert.equal(config.mcp.m9r.enabled, true);
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("explicit new work gets its own context and leaves the prior paused work intact", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-new-work-"));
  const store = createLocalStore(root);
  let gated: ReturnType<typeof gatedConnection> | undefined;
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, createConnection: (profile) => (gated = gatedConnection(profile)).connection });
  try {
    const firstDeliver = owner.deliver("codex", "Inspect the report.");
    for (let attempt = 0; attempt < 100 && !gated?.sent.length; attempt++) await new Promise((done) => setTimeout(done, 10));
    owner.stop("codex"); gated!.release();
    await firstDeliver;
    for (let attempt = 0; attempt < 100 && owner.snapshot()[0]?.status === "working"; attempt++) await new Promise((done) => setTimeout(done, 10));
    // The pause flag (and the derived "idle" status above) flips synchronously, but the
    // paused provider turn's own runTask() generator is still draining asynchronously --
    // it only clears the owner's internal "active" bookkeeping for this connection once
    // that finishes. deliver() reads that same bookkeeping to decide whether this is a
    // fresh dispatch or a follow-up queued behind still-active work, so wait for the
    // turn's own completion bookkeeping (recorded right before that bookkeeping clears)
    // before starting the second turn.
    await waitForOwnerTurn(() => (store.getTask("T1")?.stageTiming ?? []).some((event) => event.phase === "completion"));
    gated!.holdOpen();
    const secondDeliver = owner.deliver("codex", "New task: inspect another document.");
    for (let attempt = 0; attempt < 100 && gated!.sent.length < 2; attempt++) await new Promise((done) => setTimeout(done, 10));
    await secondDeliver;
    await waitForOwnerTurn(() => store.getTask("T2")?.logicalContext?.workId === "T2");
    assert.equal(store.getTask("T2")?.logicalContext?.control, "new-task");
    assert.equal(store.getTask("T1")?.receipt?.state, "paused");
    gated!.release();
  } finally { await owner.shutdown(); await new Promise((resolve) => setTimeout(resolve, 20)); rmSync(root, { recursive: true, force: true }); }
});

test("stopping an agent drops its queued follow-up, so the very next message runs instead of a stale one", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-queue-"));
  const store = createLocalStore(root);
  let gated: ReturnType<typeof gatedConnection> | undefined;

  const owner = createManagedProviderOwner({
    agents: [{ handle: "codex", provider: "codex", folder: root }],
    storeRoot: root,
    repoRoot: root,
    brokerPort: 0,
    store,
    env: {},
    createConnection: (profile) => (gated = gatedConnection(profile)).connection,
    onEvent: (event) => { if (process.env.M9R_TEST_DEBUG) console.log("EVENT", JSON.stringify(event)); },
  });

  try {
    // Turn A starts; the fake connection is held ("working") until released.
    const first = owner.deliver("codex", "A: do the first thing");
    assert.equal((await first).ok, true, JSON.stringify(first));
    await new Promise((resolve) => setTimeout(resolve, 20));

    // B arrives while A is still active -> queued behind A, and A's turn is interrupted.
    const second = await owner.deliver("codex", "B: do the second thing");
    assert.equal(second.ok, true);
    assert.equal((second as { mode: string }).mode, "interrupted");

    // The owner now says stop. This must drop B -- B is exactly the stale message the
    // owner is trying to get away from, not what they want to run next.
    owner.stop("codex");

    // Let A's turn actually finish draining now that it has been fenced/interrupted.
    gated!.release();
    await new Promise((resolve) => setTimeout(resolve, 20));

    // A fresh message C should run next, not stale queued B or unrelated paused A context.
    gated!.holdOpen();
    const third = await owner.deliver("codex", "C: do the real next thing");
    assert.equal(third.ok, true);
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Tasks are assigned sequential ids (T1=A, T2=B, T3=C) in a fresh store.
    const taskC = store.getTask?.("T3");
    assert.equal(taskC?.logicalContext?.workId, "T3");
    assert.equal(taskC?.logicalContext?.control, "new-task");
    assert.equal(taskC?.logicalContext?.latestInstruction, "C: do the real next thing");
    assert.equal(taskC?.goal, "C: do the real next thing", "C must have been delivered as the third task");
    assert.ok(["queued", "done"].includes(taskC?.delivery?.state ?? ""), "sanity: C actually reached provider delivery");

    const taskB = store.getTask?.("T2");
    assert.equal(taskB?.goal, "B: do the second thing");
    assert.equal(taskB?.receipt?.state, "canceled", "B must be canceled by the stop, not silently started later");

    gated!.release();
  } finally {
    await owner.shutdown();
    rmSync(root, { recursive: true, force: true });
  }
});

test("explicit resume starts a new turn with durable M9R context and no provider resume", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-resume-"));
  const store = createLocalStore(root);
  let gated: ReturnType<typeof gatedConnection> | undefined;
  let codexSession: string | undefined;
  const owner = createManagedProviderOwner({
    agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {},
    createConnection: (profile, context) => { codexSession = context.sessionId; return (gated = gatedConnection(profile)).connection; },
  });
  try {
    assert.equal((await owner.deliver("codex", "Inspect the report before changing anything.")).ok, true);
    await waitForOwnerTurn(() => !!store.getTask("T1")?.deliveredAt);
    const token = store.identityTokenFor("codex", codexSession!)!;
    await store.saveWorkingContext(token, "T1", 0, { decisions: ["Keep the original report"], currentEditor: "codex", artifacts: [],
      observedState: [{ summary: "Report contents unknown", outcome: "unknown", evidence: null }], unresolved: ["Read report"], nextStep: "Inspect report contents" });
    owner.stop("codex");
    gated!.release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    gated!.holdOpen();
    assert.equal(await owner.resume?.("codex"), true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const resumed = store.getTask("T2");
    assert.equal(resumed?.logicalContext?.workId, "T1");
    assert.equal(resumed?.logicalContext?.control, "continuation");
    assert.equal(resumed?.logicalContext?.latestInstruction, "Inspect the report before changing anything.");
    assert.equal(store.getTask("T1")?.receipt?.state, "paused", "old transport receipt is never replayed");
    assert.equal(gated!.sent.length, 2);
    assert.match(gated!.sent[1].prompt, /M9R logical task context/);
    assert.match(gated!.sent[1].prompt, /Reobserve the current surface/);
    assert.match(gated!.sent[1].prompt, /Keep the original report/);
    assert.match(gated!.sent[1].prompt, /Report contents unknown/);
    assert.doesNotMatch(gated!.sent[1].prompt, /--resume|providerSessionRef/);
    gated!.release();
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("a checkpointless provider continuation receives its own bounded team history", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-checkpointless-"));
  const store = createLocalStore(root);
  let gated: ReturnType<typeof gatedConnection> | undefined;
  let codexSession: string | undefined;
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, createConnection: (profile, context) => { codexSession = context.sessionId; return (gated = gatedConnection(profile)).connection; } });
  try {
    assert.equal((await owner.deliver("codex", "Work together on one document.")).ok, true);
    for (let attempt = 0; attempt < 100 && !gated?.sent.length; attempt++) await new Promise(done => setTimeout(done, 10));
    assert.ok(gated?.sent.length);
    const session = codexSession!;
    const original = store.getTask("T1")!;
    await store.addTask({ from: "codex", to: "claude", goal: "I will wait for your handoff", origin: "agent_initiated",
      standingRuleApplies: true, fromSession: session, targetSession: "claude-session", replyToTaskId: original.id, idempotencyKey: "prior-note" });
    owner.stop("codex");
    gated!.release();
    for (let attempt = 0; attempt < 100 && store.getTask(original.id)?.receipt?.state !== "paused"; attempt++) await new Promise(done => setTimeout(done, 10));
    gated!.holdOpen();
    assert.equal(await owner.resume?.("codex"), true);
    for (let attempt = 0; attempt < 100 && gated!.sent.length < 2; attempt++) await new Promise(done => setTimeout(done, 10));
    assert.equal(gated!.sent.length, 2);
    assert.match(gated!.sent[1].prompt, /I will wait for your handoff/);
    assert.equal(gated!.sent[1].prompt.match(/I will wait for your handoff/g)?.length, 1, "the prior message is not duplicated in the provider prompt");
    assert.match(gated!.sent[1].prompt, /agent-reported data/);
    assert.match(gated!.sent[1].prompt, /"recipientDeliveryRecorded":false/);
    gated!.release();
  } finally { gated?.release(); await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("a mid-turn gap between two tool calls is recorded, not left as silence indistinguishable from a stuck broker", async () => {
  // Provider notifications bracket tool activity. Their gap is not model reasoning time.
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-think-"));
  const store = createLocalStore(root);
  const THINK_GAP_MS = 60;
  const owner = createManagedProviderOwner({
    agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {},
    createConnection: (profile) => {
      const connection: ManagedProviderConnection = {
        profile,
        start: async () => ({ connectionId: profile.connectionId, generation: 1 }),
        send: async function* () {
          yield { kind: "accepted" };
          yield { kind: "tool", name: "read_file" };
          await new Promise((resolve) => setTimeout(resolve, THINK_GAP_MS));
          yield { kind: "tool", name: "write_file" };
          yield { kind: "result", text: "done", isError: false };
        },
        interrupt: async () => undefined,
        cancel: async () => undefined,
        pause: async () => undefined,
        resume: async () => undefined,
        status: () => ({ ...profile, status: "ready", generation: 1 }),
        readiness: () => ({ healthy: true }),
        capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation: 1, models: [], currentModel: null, currentEffort: null }),
        applyModelSelection: async () => ({ ok: true, applies: "next-turn" }),
        continuation: () => undefined,
        drain: async () => undefined,
        stop: async () => undefined,
      };
      return connection;
    },
  });
  try {
    assert.equal((await owner.deliver("codex", "Read the file, then update it.")).ok, true);
    for (let attempt = 0; attempt < 200 && store.getTask("T1")?.receipt?.state !== "uncertain"; attempt++) await new Promise((done) => setTimeout(done, 10));
    const task = store.getTask("T1")!;
    const thinkEvents = task.stageTiming?.filter((event) => event.phase === "provider-tool-event-gap") ?? [];
    assert.equal(thinkEvents.length, 1, "exactly one mid-turn gap exists, between the two tool calls");
    assert.equal(thinkEvents[0]!.status, "ok");
    assert.ok((thinkEvents[0]!.durationMs ?? 0) >= THINK_GAP_MS - 5,
      `the recorded gap (${thinkEvents[0]!.durationMs}ms) should be at least the real delay (${THINK_GAP_MS}ms)`);
    const firstActionIndex = task.stageTiming!.findIndex((event) => event.phase === "first-provider-tool-event");
    const thinkIndex = task.stageTiming!.findIndex((event) => event.phase === "provider-tool-event-gap");
    assert.ok(firstActionIndex >= 0 && thinkIndex > firstActionIndex,
      "the gap before the first tool event stays attributed to the first-provider-tool-event span");
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("stop() pauses an agent against bridgeOnce's own 150ms poll, and resume() lets a waiting teammate message through", async () => {
  // P0-08: bridgeOnce's own bridgeTimer tick used to have no pausedConnections check at all,
  // so a paused agent could be silently woken back up by the next already-pending teammate
  // message the instant one became eligible, within one 150ms tick.
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-paused-bridge-"));
  const store = createLocalStore(root);
  const sessions = new Map<string, string>();
  const prompts = new Map<string, string[]>();
  const owner = createManagedProviderOwner({
    agents: [{ handle: "claude", provider: "claude-code", folder: root }, { handle: "codex", provider: "codex", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
    createConnection: (profile, context) => {
      sessions.set(profile.handle, context.sessionId);
      prompts.set(profile.handle, []);
      const connection: ManagedProviderConnection = {
        profile,
        start: async () => ({ connectionId: profile.connectionId, generation: 1 }),
        send: async function* (task) { prompts.get(profile.handle)!.push(task.prompt); yield { kind: "accepted" }; yield { kind: "result", text: "Acknowledged.", isError: false }; },
        interrupt: async () => undefined, cancel: async () => undefined, pause: async () => undefined, resume: async () => undefined,
        status: () => ({ ...profile, status: "ready", generation: 1 }), readiness: () => ({ healthy: true }),
        capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation: 1, models: [], currentModel: null, currentEffort: null }),
        applyModelSelection: async () => ({ ok: true, applies: "next-turn" }), continuation: () => undefined, drain: async () => undefined, stop: async () => undefined,
      };
      return connection;
    },
  });
  try {
    assert.deepEqual((await owner.start()).failures, []);
    assert.equal(owner.stop("claude"), true, "pause claude before the teammate message even exists");
    const pending = (await store.addTask({
      from: "codex", to: "claude", goal: "This must wait until claude is resumed.", origin: "agent_initiated",
      fromSession: sessions.get("codex"), targetSession: sessions.get("claude"), idempotencyKey: "paused-bridge-wait",
    })).task;
    await store.setDelivery(pending.id, { state: "deferred" });
    await new Promise((resolve) => setTimeout(resolve, 450)); // several 150ms bridgeTimer ticks
    assert.equal(store.getTask(pending.id)?.deliveredAt, undefined, "bridgeOnce must not wake a paused agent");
    assert.deepEqual(prompts.get("claude"), [], "no provider turn was dispatched while paused");
    assert.equal(await owner.resume?.("claude"), true, "resume() reports a real resume even though nothing was paused as an owner task");
    for (let attempt = 0; attempt < 200 && !store.getTask(pending.id)?.deliveredAt; attempt++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(store.getTask(pending.id)?.deliveredAt, "once resumed, bridgeOnce delivers the message it was withholding");
    assert.match(prompts.get("claude")?.join("\n") ?? "", new RegExp(pending.id));
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("bridgeOnce never dispatches the same still-undelivered candidate twice across overlapping polling ticks", async () => {
  // P1-06: deliver() only marks a connection `active` after its own first await (contextFor),
  // so two 150ms bridgeTimer ticks landing close together could each independently see the
  // same not-yet-delivered candidate and start the provider turn for it twice.
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-bridge-dedup-"));
  const store = createLocalStore(root);
  const sessions = new Map<string, string>();
  let sendCalls = 0;
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const owner = createManagedProviderOwner({
    agents: [{ handle: "claude", provider: "claude-code", folder: root }, { handle: "codex", provider: "codex", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
    createConnection: (profile, context) => {
      sessions.set(profile.handle, context.sessionId);
      const connection: ManagedProviderConnection = {
        profile,
        start: async () => ({ connectionId: profile.connectionId, generation: 1 }),
        send: async function* (task) {
          if (profile.handle === "claude") { sendCalls += 1; await gate; }
          yield { kind: "accepted" };
          yield { kind: "result", text: "done", isError: false };
        },
        interrupt: async () => undefined, cancel: async () => undefined, pause: async () => undefined, resume: async () => undefined,
        status: () => ({ ...profile, status: "ready", generation: 1 }), readiness: () => ({ healthy: true }),
        capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation: 1, models: [], currentModel: null, currentEffort: null }),
        applyModelSelection: async () => ({ ok: true, applies: "next-turn" }), continuation: () => undefined, drain: async () => undefined, stop: async () => undefined,
      };
      return connection;
    },
  });
  try {
    assert.deepEqual((await owner.start()).failures, []);
    const pending = (await store.addTask({
      from: "codex", to: "claude", goal: "Only one provider turn must ever start for this.", origin: "agent_initiated",
      fromSession: sessions.get("codex"), targetSession: sessions.get("claude"), idempotencyKey: "bridge-dedup",
    })).task;
    await store.setDelivery(pending.id, { state: "deferred" });
    // claude's own `send()` blocks on `gate` before `active` is ever observably set from the
    // test's side, giving several more bridgeTimer ticks every chance to re-pick the same
    // candidate while its delivery is still in flight.
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(sendCalls, 1, "the candidate was dispatched exactly once despite several overlapping ticks");
    release();
  } finally { await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("an exact-task pause (stop with an expected task id) drops queued follow-ups behind it, matching a general stop/pauseAll", async () => {
  // P0-09: pauseExactTask() never called dropQueuedOwnerPrompts(), so a follow-up queued
  // behind the exact task being paused survived the pause and could run later unexpectedly,
  // unlike the no-arg stop()/pauseAll() path which always drops the queue.
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-exact-pause-queue-"));
  const store = createLocalStore(root);
  let gated: ReturnType<typeof gatedConnection> | undefined;
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, createConnection: (profile) => (gated = gatedConnection(profile)).connection });
  try {
    assert.deepEqual(await owner.deliverOwnerTurn!({ handle: "codex", text: "A: the exact task that will be paused", intent: "work", requestId: "a" }),
      { ok: true, mode: "started", taskId: "T1" });
    await waitForOwnerTurn(() => !!gated?.sent.length);
    // Plain "work" queuing (unlike deliver()'s own always-interrupt-on-follow-up behavior)
    // leaves T1 genuinely active -- exactly the state stop(handle, expectedTaskId) needs to
    // reach pauseExactTask() at all, rather than finding T1 already paused by something else.
    assert.deepEqual(await owner.deliverOwnerTurn!({ handle: "codex", text: "B: queued behind A", intent: "work", requestId: "b" }),
      { ok: true, mode: "queued", taskId: "T2" });
    assert.equal(store.getTask("T1")?.receipt?.state, "provider_received");
    assert.equal(await owner.stop("codex", "T1"), true, "an exact pause targeting the still-active task T1");
    gated!.release();
    await waitForOwnerTurn(() => store.getTask("T1")?.receipt?.state === "paused");
    assert.equal(store.getTask("T2")?.receipt?.state, "canceled", "B must be dropped by the exact pause, not left queued");
  } finally { gated?.release(); await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("new owner work waits for an in-progress provider interrupt", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-interrupt-"));
  const store = createLocalStore(root);
  let gated: ReturnType<typeof gatedConnection> | undefined;
  let interruptRequested = false;
  let finishInterrupt!: () => void;
  const interrupt = new Promise<void>((resolve) => { finishInterrupt = resolve; });
  const owner = createManagedProviderOwner({
    agents: [{ handle: "codex", provider: "codex", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store,
    createConnection: (profile) => {
      gated = gatedConnection(profile);
      return { ...gated.connection, interrupt: async () => { interruptRequested = true; await interrupt; } };
    },
  });
  try {
    assert.equal((await owner.deliverOwnerTurn!({ handle: "codex", text: "First task", intent: "steer", requestId: "first" })).ok,
      true, "a steer without a selected task should start ordinary work");
    await waitForOwnerTurn(() => gated?.sent.length === 1);
    assert.deepEqual(owner.cancelOwnerTurn?.("codex", "T733"), { ok: false }, "canceling another task must preserve the active turn");
    const paused = owner.stop("codex");
    await waitForOwnerTurn(() => interruptRequested);
    gated!.release();
    const newWork = Promise.resolve(owner.deliverOwnerTurn!({ handle: "codex", text: "Second task", intent: "work", requestId: "second" }));
    const startedEarly = await Promise.race([newWork.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 100))]);
    assert.equal(startedEarly, false);
    assert.equal(gated!.sent.length, 1);
    finishInterrupt();
    assert.equal(await paused, true);
    assert.equal((await newWork).ok, true);
    await waitForOwnerTurn(() => gated?.sent.length === 2);
  } finally {
    finishInterrupt();
    gated?.release();
    await owner.shutdown();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a paused connection does not dispatch an explicitly addressed peer room task", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-paused-room-"));
  const store = createLocalStore(root);
  let gated: ReturnType<typeof gatedConnection> | undefined;
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
    createConnection: (profile) => (gated = gatedConnection(profile)).connection });
  try {
    assert.deepEqual((await owner.start()).failures, []);
    assert.equal(owner.stop("codex"), true);
    const peer = (await store.addTask({ from: "web-codex", to: "codex", goal: "Wait while the owner has paused this agent.",
      origin: "agent_initiated", idempotencyKey: "paused-room-direct" })).task;
    const result = await owner.deliver("codex", peer.goal, peer.id);
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /paused/);
    assert.equal(gated?.sent.length, 0);
    assert.equal(store.getTask(peer.id)?.delivery?.state, "deferred");
  } finally { gated?.release(); await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("the stored-owner-task delivery route refuses work while its connection is paused", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-paused-stored-task-"));
  const store = createLocalStore(root);
  let gated: ReturnType<typeof gatedConnection> | undefined;
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }],
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
    createConnection: (profile) => (gated = gatedConnection(profile)).connection });
  try {
    assert.deepEqual((await owner.start()).failures, []);
    assert.equal(owner.stop("codex"), true);
    const task = (await store.addTask({ from: "you", to: "codex", goal: "This owner task must wait for resume.",
      origin: "human_typed", idempotencyKey: "paused-stored-owner-task" })).task;
    await store.setDelivery(task.id, { state: "deferred" });
    const result = await owner.deliverOwnerTask?.(task.id);
    assert.equal(result?.ok, false);
    assert.match(result?.error ?? "", /paused/);
    assert.equal(gated?.sent.length, 0);
  } finally { gated?.release(); await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("canceling the owner turn while a teammate (room) message is the live turn cancels that turn, not an unrelated paused owner task", async () => {
  // P1-06: cancelOwnerTurn() fell back to resumableOwnerTask() (an older *paused* owner task)
  // whenever the connection's live task was a non-owner kind (here, a "room" A2A turn),
  // leaving the actually-running turn completely untouched.
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-cancel-room-"));
  const store = createLocalStore(root);
  let gated: ReturnType<typeof gatedConnection> | undefined;
  const interrupted: string[] = [];
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, createConnection: (profile) => {
      gated = gatedConnection(profile);
      gated.connection.interrupt = async (id) => { interrupted.push(id); };
      return gated.connection;
    } });
  try {
    assert.equal((await owner.deliver("codex", "A: an owner task that ends up paused")).ok, true);
    await waitForOwnerTurn(() => !!gated?.sent.length);
    gated!.release();
    await waitForOwnerTurn(() => (store.getTask("T1")?.stageTiming ?? []).some((event) => event.phase === "completion"));
    // Keep an unrelated older paused owner task in the store without pausing the connection:
    // the test below exercises cancelOwnerTurn's selection, not pause routing.
    const oldPaused = (await store.addTask({ from: "you", to: "codex", goal: "An unrelated paused owner task.",
      origin: "human_typed", idempotencyKey: "unrelated-paused-owner" })).task;
    await store.pauseTask(oldPaused.id);
    assert.equal(store.getTask(oldPaused.id)?.receipt?.state, "paused");
    gated!.holdOpen();
    const roomTask = (await store.addTask({ from: "claude", to: "codex", goal: "A live teammate turn, unrelated to the paused owner task.", origin: "agent_initiated", fromSession: "claude-session", standingRuleApplies: true, idempotencyKey: "room-cancel" })).task;
    await store.setDelivery(roomTask.id, { state: "deferred" });
    assert.equal((await owner.deliver("codex", roomTask.goal, roomTask.id)).ok, true);
    await waitForOwnerTurn(() => gated!.sent.length === 2 && gated!.sent[1].taskId === roomTask.id);
    assert.deepEqual(owner.cancelOwnerTurn?.("codex"), { ok: true, taskIds: [roomTask.id] });
    await waitForOwnerTurn(() => store.getTask(roomTask.id)?.receipt?.state === "canceled");
    assert.equal(store.getTask(oldPaused.id)?.receipt?.state, "paused", "the unrelated earlier paused owner task is left exactly as it was");
    assert.ok(interrupted.includes(roomTask.id), "the interrupt targets the room task that was actually canceled");
  } finally { gated?.release(); await owner.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("shutdown cancels a normal owner task and settles its provider work", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-shutdown-message-"));
  const store = createLocalStore(root);
  let gated: ReturnType<typeof gatedConnection> | undefined;
  let codexSession: string | undefined;
  const owner = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }], storeRoot: root,
    repoRoot: root, brokerPort: 0, store, env: {}, createConnection: (profile, context) => { codexSession = context.sessionId; return (gated = gatedConnection(profile)).connection; } });
  try {
    assert.equal((await owner.deliverOwnerTurn!({ handle: "codex", text: "what is an editor?", intent: "work", requestId: "convo-one" })).ok, true);
    await waitForOwnerTurn(() => !!store.getTask("T1")?.deliveredAt);
    await owner.shutdown();
    assert.equal(store.getTask("T1")?.receipt?.state, "canceled");
  } finally { gated?.release(); rmSync(root, { recursive: true, force: true }); }
});

test("request stop interrupts sibling turns and fences deferred peer work",async()=>{
  const root=mkdtempSync(join(tmpdir(),"m9r-stop-tree-")),store=createLocalStore(root);
  const gates:ReturnType<typeof gatedConnection>[]=[], interrupted:string[]=[];
  const owner=createManagedProviderOwner({agents:[{handle:"codex",provider:"codex",folder:root},{handle:"claude",provider:"claude-code",folder:root}],
    storeRoot:root,repoRoot:root,brokerPort:0,store,env:{},createConnection(profile){
      const gate=gatedConnection(profile);gates.push(gate);
      gate.connection.interrupt=async id=>{interrupted.push(id);};return gate.connection;
    }});
  try{
    for(const handle of ["codex","claude"])await owner.deliverOwnerTurn!({handle,text:"Draw once",intent:"work",requestId:"rps"});
    await waitForOwnerTurn(()=>gates.filter(g=>g.sent.length).length===2);
    const peer=(await store.addTask({from:"codex",to:"claude",goal:"redraw",origin:"agent_initiated",fromSession:owner.sessionIdOf("codex"),ownerRequestId:"rps",standingRuleApplies:true,idempotencyKey:"peer"})).task;
    await store.setDelivery(peer.id,{state:"deferred"});
    const at=performance.now();
    const session=owner.sessionIdOf("codex")!;
    assert.ok(owner.canPresent("codex",session));
    await owner.stopRequest!("codex","T1");
    assert.equal(owner.canPresent("codex",session),false);
    console.info("Request stop ms",performance.now()-at);
    assert.ok(performance.now()-at<200);
    assert.equal(interrupted.length,2);
    assert.ok(store.snapshot().tasks.every(t=>t.receipt?.state==="canceled"));
    gates.forEach(g=>g.release());
    await new Promise(resolve=>setTimeout(resolve,220));
    assert.equal(gates.flatMap(g=>g.sent).length,2);
  }finally{gates.forEach(g=>g.release());await owner.shutdown();store.close();rmSync(root,{recursive:true,force:true});}
});

test("11A a busy voice question can request work without tools, repetition or canceling the edit",async()=>{
  const root=mkdtempSync(join(tmpdir(),"m9r-busy-act-")),store=createLocalStore(root),ui=createWebUiBridge({voiceLog:()=>{}});
  let desktop:ReturnType<typeof gatedConnection>|undefined,asidePrompt="";
  const owner=createManagedProviderOwner({storeRoot:root,repoRoot:root,brokerPort:0,store,env:{},onEvent:ui.onSessionEvent,
    agents:[{handle:"codex",provider:"codex",folder:root}],
    createConnection(profile,context){
      const peer=gatedConnection(profile);
      if(context.token){desktop=peer;return peer.connection;}
      peer.connection.send=async function*(turn){
        asidePrompt=turn.prompt;
        yield {kind:"result",text:'{"kind":"act"}',isError:false};
      };
      return peer.connection;
    }});
  ui.attachSessions(owner);
  try{
    ui.voice({mode:"solo",members:["codex"]});
    ui.handleExtensionMessage({type:"ui-command",text:"Codex, edit the draft.",context:{}});
    await waitForOwnerTurn(()=>!!desktop?.sent.length);
    const first=desktop!.sent[0]!.taskId;
    const request={type:"ui-command" as const,text:"Codex, what's on my screen?",requestId:"voice-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",context:{}};
    ui.handleExtensionMessage(request);
    await waitForOwnerTurn(()=>!!asidePrompt);
    assert.match(asidePrompt,/"kind":"act"/);
    await waitForOwnerTurn(()=>store.snapshot().tasks.length===2);
    ui.handleExtensionMessage(request);
    assert.equal(desktop!.sent.length,1);
    assert.equal(owner.snapshot()[0]?.activeTaskId,first);
    desktop!.release();
    await waitForOwnerTurn(()=>desktop!.sent.length===2);
    assert.match(desktop!.sent[1]!.prompt,/what's on my screen/);
    assert.equal(store.getTask(desktop!.sent[1]!.taskId)?.ownerRequestId,request.requestId);
    assert.notEqual(store.getTask(first)?.receipt?.state,"canceled");
    assert.equal(store.snapshot().tasks.length,2);
    assert.equal(ui.snapshot().thread.filter(m=>m.agent==="you").length,2);
  }finally{desktop?.release();ui.close();await owner.shutdown();store.close();rmSync(root,{recursive:true,force:true});}
});
test("a question that needs tools reruns as real work, then hold on pauses it and continue resumes it",async()=>{
  const root=mkdtempSync(join(tmpdir(),"m9r-act-")),store=createLocalStore(root),ui=createWebUiBridge({voiceLog:()=>{}});
  const prompts:string[]=[],replyOnly:boolean[]=[];let release=()=>{};
  const owner=createManagedProviderOwner({storeRoot:root,repoRoot:root,brokerPort:0,store,env:{},onEvent:ui.onSessionEvent,
    agents:[{handle:"codex",provider:"codex",folder:root}],
    createConnection(profile){
      const {connection}=gatedConnection(profile);
      connection.send=async function*(task){
        prompts.push(task.prompt);replyOnly.push(store.isOwnerConversationSession(owner.sessionIdOf("codex")!));
        yield {kind:"accepted"};
        if(prompts.length===1){yield {kind:"result",text:'{"kind":"act"}',isError:false};return;}
        await new Promise<void>(resolve=>{release=resolve;});
        yield {kind:"result",text:"done",isError:false};
      };
      connection.interrupt=connection.pause=connection.cancel=async()=>release();
      return connection;
    }});
  ui.attachSessions(owner);
  const say=(text:string)=>ui.handleExtensionMessage({type:"ui-command",text,context:{}});
  try{
    say("@codex what's on my screen?");
    await waitForOwnerTurn(()=>prompts.length===2&&!!owner.snapshot()[0]?.activeTaskId);
    assert.deepEqual(replyOnly,[true,false]);
    assert.match(prompts[0]!,/"kind":"act"/);
    assert.match(prompts[0]!,/this turn only/i);
    assert.match(prompts[1]!,/tool-enabled work turn/i);
    assert.doesNotMatch(prompts[1]!,/"kind":"act"/);
    assert.match(prompts[1]!,/what's on my screen/);
    const id=owner.snapshot()[0]!.activeTaskId!;
    assert.match(id,/^T\d+$/);
    say("hold on");
    await waitForOwnerTurn(()=>store.getTask(id)?.receipt?.state==="paused"&&!owner.snapshot()[0]?.activeTaskId);
    assert.equal(prompts.length,2);
    say("@codex continue");
    await waitForOwnerTurn(()=>prompts.length===3);
    assert.match(prompts[2]!,/what's on my screen/);
  }finally{release();ui.close();await owner.shutdown();rmSync(root,{recursive:true,force:true});}
});
