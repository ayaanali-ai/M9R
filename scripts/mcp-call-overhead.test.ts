import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createLocalStore, prepareLocalStoreWorkerLayout } from "@/lib/native/local-store";
import { managedMcpStore } from "@/lib/native/managed-mcp-store";
import { createWebBrokerClient } from "@/lib/native/web-broker-client";
import { startWebBroker } from "@/lib/native/web-broker-server";
import { brokerKeyPath, ownerPipePath } from "@/lib/native/web-broker-paths";
import { createM9rMcpServer } from "@/lib/native/mcp-server";

// Section 6-3A: every MCP tool call used to run ensureManagedIdentityCredential -- a BEGIN IMMEDIATE write
// transaction that re-parses the whole state -- twice (handler + afterTool). Live that cost ~0.3 s per call
// each while the broker was writing (jointly the ~3 s/call tax). A read-only lookup must serve the hot path.
async function harness(sessionId = "overhead-session-1") {
  const root = mkdtempSync(join(tmpdir(), "m9r-overhead-"));
  const real = createLocalStore(root);

  await real.issueIdentity("codex", "codex", sessionId);
  const counts = new Map<string, number>();
  const store = new Proxy(real, { get(target, prop, receiver) {
    const value = Reflect.get(target, prop, receiver);
    if (typeof value !== "function") return value;
    return (...args: unknown[]) => { counts.set(String(prop), (counts.get(String(prop)) ?? 0) + 1); return value.apply(target, args); };
  } });
  const server = createM9rMcpServer({ store, connectionProvider: "codex", connectionSessionId: sessionId, connectionCwd: root, logMcpCall: () => {} });
  const tools = (server as unknown as { _registeredTools: Record<string, { handler: (args: unknown, extra: unknown) => Promise<unknown> }> })._registeredTools;
  return { real, counts, tools, sessionId, done: () => { try { real.close(); } catch { /* already closed */ } rmSync(root, { recursive: true, force: true }); } };
}

test("a routine tool call authenticates with a read-only lookup and never opens a write transaction", async () => {
  const h = await harness();
  try {
    await h.tools.m9r_agents!.handler({}, {});
    assert.equal(h.counts.get("ensureManagedIdentityCredential") ?? 0, 0, "the hot path must not run the write-transaction repair path");
    assert.ok((h.counts.get("identityCredentialForSession") ?? 0) >= 1);
  } finally { h.done(); }
});

test("a managed session whose credential is missing is still repaired internally (repair path preserved)", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-overhead-"));
  const real = createLocalStore(root);
  let ensured = 0;
  const store = new Proxy(real, { get(target, prop, receiver) {
    const value = Reflect.get(target, prop, receiver);
    if (prop === "ensureManagedIdentityCredential") return (...args: unknown[]) => { ensured++; return (value as (...a: unknown[]) => unknown).apply(target, args); };
    return typeof value === "function" ? value.bind(target) : value;
  } });
  try {
    const server = createM9rMcpServer({ store, connectionProvider: "codex", connectionSessionId: "never-issued-1", connectionCwd: root, logMcpCall: () => {} });
    const tools = (server as unknown as { _registeredTools: Record<string, { handler: (args: unknown, extra: unknown) => Promise<unknown> }> })._registeredTools;
    await tools.m9r_agents!.handler({}, {});
    assert.ok(ensured >= 1, "a missing credential falls back to the repairing path");
    assert.ok(real.identityCredentialForSession("codex", "never-issued-1"), "the credential was repaired");
  } finally { real.close(); rmSync(root, { recursive: true, force: true }); }
});

test("a revoked managed credential is still refused (a read-only hit never resurrects it)", async () => {
  const h = await harness();
  try {
    await h.real.revokeIdentity(h.sessionId);
    await assert.rejects(h.tools.m9r_agents!.handler({}, {}), /could not authorize/);
  } finally { h.done(); }
});

test("managed web room does not rehydrate credentials in afterTool",async()=>{
 const h=await harness("web-overhead");
 try {
   await h.tools.m9r_agents!.handler({}, {});
   assert.equal(h.counts.get("identityCredentialForSession"),1);
 } finally {h.done();}
});
test("owner computer replay lookup derives one key regardless of prior action count",async()=>{
 const h=await harness("m9r-owner-overhead");
 try {
   const input={handle:"codex",sessionId:h.sessionId,targetId:"desktop",fingerprint:"a".repeat(64)};
   for(let i=0;i<12;i++)await h.real.claimComputerOperation({...input,operationId:"action"+i});
   let reads=0;
   assert.equal(h.real.inspectComputerOperation({...input,get operationId(){reads++;return "next";}}),undefined);
   assert.equal(reads,1);
 } finally {h.done();}
});

test("cold managed credential lookup never parses unrelated desktop history",async t=>{
  const root=mkdtempSync(join(tmpdir(),"m9r-first-call-"));
  const owner=createLocalStore(root,{}, {onCommitted(){},onPublicationError(error){throw error;}}),session="cold-managed";
  try {
    await owner.issueIdentity("codex","codex",session);
    const {task}=await owner.addTask({from:"you",to:"claude",goal:"fixture",origin:"human_typed",idempotencyKey:"seed"});
    owner[prepareLocalStoreWorkerLayout]();
    const db=new DatabaseSync(join(root,"state.db"));
    const marker="unrelated-history-".repeat(440);
    try {
      db.exec("BEGIN");
      const insert=db.prepare("INSERT INTO task_rows(id,value) VALUES(?,?)");
      for(let i=2;i<=513;i++){
        const id="T"+i;
        insert.run(id,JSON.stringify({...task,id,seq:i,idempotencyKey:id,resultSummary:marker}));
      }
      db.exec("COMMIT");
    } finally {db.close();}
    const parse=JSON.parse;
    let unrelated=0;
    const spy=t.mock.method(JSON,"parse",(raw:string,reviver?:Parameters<typeof parse>[1])=>{
      if(raw.includes(marker))unrelated++;
      return parse(raw,reviver);
    });
    const times:number[]=[];
    try {
      for(let i=0;i<5;i++){
        const web=createWebBrokerClient({keyPath:brokerKeyPath(root),ownerPipePath:ownerPipePath(root)});
        const reader=managedMcpStore(root,"codex",session,web);
        try {
          const start=performance.now();
          const found=reader.identityCredentialForSession("codex",session);
          times.push(performance.now()-start);
          assert.equal(found?.identity.sessionId,session);
          assert.equal(reader.identityCredentialForSession("claude-code",session),null);
          assert.ok(reader.verifyIdentity(found!.token,session));
          assert.equal(reader.verifyIdentity(found!.token,"foreign"),null);
          assert.ok(reader.identityTokenFor("codex",session)===found!.token);
          assert.equal(reader.identityWasRevoked("codex",session),false);
          if(i===4){
            await owner.revokeIdentity(session);
            assert.equal(reader.identityWasRevoked("codex",session),true);
            assert.equal(reader.identityCredentialForSession("codex",session),null);
            assert.equal(reader.verifyIdentity(found!.token,session),null);
          }
        } finally {reader.close();}
      }
    } finally {spy.mock.restore();}
    console.info("cold credential ms",times.map(n=>n.toFixed(2)),"history parses",unrelated);
    assert.equal(unrelated,0);
  } finally {owner.close();rmSync(root,{recursive:true,force:true});}
});

test("managed MCP owns no writer and only the authenticated broker can settle a receipt", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-only-"));
  const owner = createLocalStore(root), sessionId = "m9r-owner-test";
  try {
    await owner.issueIdentity("codex", "codex", sessionId);
    const broker = await startWebBroker({ key:"a".repeat(64), port:0, ownerPipePath:ownerPipePath(root), agentMcpStore:owner });
    try {
      const web = createWebBrokerClient({ keyPath:brokerKeyPath(root), ownerPipePath:ownerPipePath(root), port:broker.port });
      const reader = managedMcpStore(root, "codex", sessionId, web);
      try {
        const input = { handle:"codex", sessionId, targetId:"desktop", operationId:"opaque", fingerprint:"b".repeat(64) };
        await assert.rejects(reader.issueIdentity("claude", "claude", "foreign"), /read-only/);
        await assert.rejects(reader.claimComputerOperation({...input,sessionId:"foreign"}));
        assert.equal((await reader.claimComputerOperation(input)).state, "claimed");
        assert.equal(owner.inspectComputerOperation(input)?.state, "in_progress");
        await reader.settleComputerOperation({...input,state:"applied"});
        assert.equal(reader.inspectComputerOperation(input)?.state, "applied");
        await owner.revokeIdentity(sessionId);
        await assert.rejects(reader.claimComputerOperation({...input,operationId:"revoked"}));
      } finally { await reader.close(); }
    } finally { await broker.close(); }
  } finally { await owner.close(); rmSync(root, {recursive:true,force:true}); }
});

test("T1119 routine managed desktop action avoids state reconstruction, extra auth and image blocks",async()=>{
  const root=mkdtempSync(join(tmpdir(),"m9r-action-"));
  const owner=createLocalStore(root),sessionId="m9r-owner-t1119";
  try{
    await owner.issueIdentity("codex","codex",sessionId);
    const {task}=await owner.addTask({to:"codex",from:"you",goal:"Check the window",origin:"human_typed",idempotencyKey:"test"});
    await owner.markDelivered([task.id],sessionId);
    const capture={dataUrl:"data:image/png;base64,"+"eHl6".repeat(25000),width:400,height:300,capturedAt:new Date().toISOString()};
    const stage={
      prepare:async()=>({}),
      act:async(_token:string,_task:string,input:{kind:string})=>input.kind==="read_structure"
        ? {status:"partial",windowRef:"chrome",capturedAt:new Date().toISOString(),fallbackCapture:capture,
           elements:["Search","Menu","Back","Share"].map((label,i)=>({ref:"b"+i,role:"button",label,actions:["invoke"],enabled:true,
             stableIdentity:String(i).repeat(64),rect:{x:i*60,y:0,width:50,height:30}}))}
        : {capture,outcome:{status:"confirmed"},operationReceipt:{status:"applied"},actionExecuted:true}
    };
    const broker=await startWebBroker({key:"a".repeat(64),port:0,ownerPipePath:ownerPipePath(root),agentMcpStore:owner,taskStages:stage as never});
    try{
      const web=createWebBrokerClient({keyPath:brokerKeyPath(root),ownerPipePath:ownerPipePath(root),port:broker.port});
      const reader=managedMcpStore(root,"codex",sessionId,web);
      try{
        const logs:string[]=[];
        const server=createM9rMcpServer({store:reader,web,connectionProvider:"codex",connectionSessionId:sessionId,logMcpCall:l=>logs.push(l)});
        const tools=(server as unknown as {_registeredTools:Record<string,{handler:(args:unknown,extra:unknown)=>Promise<{
          content:{type:string}[];structuredContent:{target:{targetId:string;revision:string}};isError?:boolean}>}>})._registeredTools;
        const client=new Client({name:"codex-wire",version:"1"});
        const [a,b]=InMemoryTransport.createLinkedPair();
        const observed=await (async()=>{
          try {
            await server.connect(a);await client.connect(b);
            await client.listTools();
            return await client.callTool({name:"m9r_computer_observe",arguments:{target:"app-window",taskId:task.id,
              appWindowHandle:"10c9f8a7-b654-4321-89ab-000000000001",mode:"owner-preview"}});
          } finally {await client.close();await server.close();}
        })();
        assert.ok(Array.isArray(observed.content));
        assert.ok(!observed.isError,JSON.stringify(observed.content[0]).slice(0,400));
        const cold=JSON.parse(logs[0]!.slice(logs[0]!.indexOf("{")));
        assert.ok(cold.credentialMs>=0 && cold.pipeConnectMs>=0,logs[0]);
        assert.ok(cold.credentialMs+cold.pipeConnectMs<=cold.preBrokerMs+2);
        const image=observed.content.find(block=>block.type==="image");
        assert.ok(image && image.data===capture.dataUrl.split(",")[1]);
        assert.equal(observed.structuredContent,undefined,"Codex 0.153 prefers structuredContent over the entire image-bearing content array");
        const target=JSON.parse(observed.content[0].text).target;
        assert.ok(target.targetId&&target.revision);
        let reads=0;
        const get=reader.identityCredentialForSession;
        reader.identityCredentialForSession=(...args)=>{reads++;return get(...args);};
        const act=()=>tools.m9r_computer_action!.handler({action:{kind:"key",key:"Escape",operationId:"press",targetId:target.targetId,targetRevision:target.revision}},{});
        const response=await act();
        assert.ok(!response.isError,JSON.stringify(response.content[0]).slice(0,500));
        assert.equal(response.content.filter(x=>x.type==="image").length,0);
        const line=logs.at(-1)!;
        const timing=JSON.parse(line.slice(line.indexOf("{")));
        assert.equal(timing.credentialMs,undefined);
        assert.ok(timing.pipeConnectMs>=0 && timing.pipeConnectMs<=timing.preBrokerMs+1);
        assert.equal(reads,0);
        assert.ok(timing.preBrokerMs<75,line);
        const result=await tools.m9r_result!.handler({summary:"Window checked",completion:{status:"completed",remainingWork:[]}},{});
        assert.ok(!result.isError);
        assert.equal(owner.getTask(task.id)?.resultSummary,"Window checked");
        assert.equal(reads,0,"m9r_result must use broker-authenticated context");
        assert.equal(tools.m9r_stage_action,undefined,"no legacy desktop input on managed providers");
        await owner.revokeIdentity(sessionId);
        await assert.rejects(act);
      }finally{await reader.close();}
    }finally{await broker.close();}
  }finally{await owner.close();rmSync(root,{recursive:true,force:true});}
});
