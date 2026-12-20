import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createLocalStore } from "@/lib/native/local-store";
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
