import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createWebUiBridge } from "@/lib/native/web-ui-bridge";
import { createCuaStageDriver } from "../src/lib/native/cua-stage-driver";
import { createTaskDesktopStageService } from "../src/lib/native/task-desktop-stage";
import type { AgentCursorOverlayHost, AgentCursorOverlayPoint } from "../src/lib/native/agent-cursor-overlay-host";
import { createCueWriter } from "../pill/src/cue-writer";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { renderInboxInjection } from "@/lib/native/inbox-core";
import { createLocalStore } from "@/lib/native/local-store";
import { createM9rMcpServer } from "@/lib/native/mcp-server";
import { runHookRequest } from "@/lib/native/hook-run";
import { traceMcpCall } from "@/lib/native/computer-use-latency";
import { requestOwnerPipe } from "@/lib/native/owner-pipe";
import { createWebBrokerClient } from "@/lib/native/web-broker-client";
import { brokerKeyPath, ownerPipePath } from "@/lib/native/web-broker-paths";
import { createWebAuthority, verifyAudit } from "@/lib/native/web-authority-core";
import { createWebAuthorityStore, renameWithRetry } from "@/lib/native/web-authority-store";
import { applyAgentMcpStoreMutation, loadOrCreateBrokerKey, startWebBroker, tightenKeyFileAcl } from "@/lib/native/web-broker-server";
import { createTestFixtureRoot, removeTestFixtureRoot } from "./test-fixture-temp.ts";

type ToolResult = { content: Array<{ type: string; text: string }>; isError?: boolean };
type ToolServer = { _registeredTools: Record<string, { handler: (args: unknown) => Promise<ToolResult> }> };

test("agent message receipts distinguish full goals and results respect the receiving session", async () => {
  const root = createTestFixtureRoot("m9r-message-scope-");
  const store = createLocalStore(root);
  try {
    const sender = await store.issueIdentity("codex", "codex", "sender");
    const recipient = await store.issueIdentity("claude", "claude", "recipient");
    const other = await store.issueIdentity("claude", "claude", "other-recipient");
    const prefix = "x".repeat(200);
    const send = async (goal: string) => (await applyAgentMcpStoreMutation(store, { action: "send", token: sender.token, to: "claude", goal })).body;
    const first = await send(`${prefix} first`);
    const second = await send(`${prefix} second`);
    assert.equal(first.ok, true);
    assert.notEqual(first.taskId, second.taskId);
    assert.equal((await send(`${prefix} first`)).taskId, first.taskId);
    await store.markDelivered([first.taskId!], "recipient");
    const result = async (token: string) => applyAgentMcpStoreMutation(store, { action: "result", token, taskId: first.taskId, summary: "checked" });
    assert.equal((await result(other.token)).status, 403);
    assert.equal(store.getTask(first.taskId!)?.resultSummary, undefined);
    assert.equal((await result(recipient.token)).status, 200);
  } finally { removeTestFixtureRoot(root); }
});

// T842, 2026-12-14: "Leak ... Private Key" in a news headline read as a request to disclose a secret, so it waited for the owner.
test("agents on the same owner broadcast hand over text that merely sounds sensitive; nobody else can", async () => {
  const root = createTestFixtureRoot("m9r-broadcast-peer-");
  const store = createLocalStore(root);
  const headline = "Verified Hacker News #1 exact title: CVE-2026-146431: Dropbear SSH Timing Leak Allows Extraction of Ecdsa Private Key.";
  try {
    const codex = await store.issueIdentity("codex", "codex", "codex-session");
    const assign = async (to: string, ownerRequestId: string) => {
      const { task } = await store.addTask({ from: "you", to, goal: `Work in parallel (${ownerRequestId}).`, origin: "human_typed", ownerRequestId, idempotencyKey: `${ownerRequestId}:${to}` });
      await store.markDelivered([task.id], `${to}-session`);
      return task;
    };
    const send = async (to: string, goal: string) => store.getTask((await applyAgentMcpStoreMutation(store, { action: "send", token: codex.token, to, goal })).body.taskId!)!;
    const mine = await assign("codex", "broadcast-1");
    await assign("claude", "broadcast-1");
    await assign("opencode", "another-request");

    const handed = await send("claude", headline);
    assert.equal(handed.approval, "approved", "a participant of the same broadcast is not held for approval");
    assert.equal(handed.parentTaskId, mine.id);
    assert.equal(handed.ownerRequestId, "broadcast-1");
    assert.equal(handed.delivery?.state, "deferred", "it is queued for delivery");
    assert.equal(handed.coordination?.intent, "message", "it arrives as information, not as an assignment");
    const shown = renderInboxInjection([handed], 0).text;
    assert.match(shown, /teammate message, not the user's approval/);
    assert.doesNotMatch(shown, /approved by the user/);

    assert.equal((await send("opencode", headline)).approval, "pending", "an agent on another owner request still waits");
    assert.equal((await send("gemini", headline)).approval, "pending", "an agent the owner never addressed still waits");
    const ordinary = await send("claude", "The result is 9405.");
    assert.equal(ordinary.coordination?.intent, "request", "ordinary requests are unchanged");

    await store.setResult(mine.id, "Done.");
    assert.equal((await send("claude", `${headline} Again.`)).approval, "pending", "a sender with no live owner task still waits");
  } finally { removeTestFixtureRoot(root); }
});

test("task stage app/action routes require loopback key, reject origins and extra target fields", async () => {
  const key = randomBytes(32).toString("hex");
  let calls = 0;
  const broker = await startWebBroker({ key, port: 0, taskStages: {
    prepare: async () => ({}), act: async () => { calls++; return {}; },
    launch: async () => { calls++; return {}; }, closeApp: async () => { calls++; return {}; },
  } });
  try {
    for (const [path, body] of [["action", { token: "session-token", taskId: "T1", action: { kind: "capture" } }],
      ["launch", { token: "session-token", taskId: "T1", appId: "fixture", operationId: "launch-fixture" }],
      ["launch", { token: "session-token", taskId: "T1", appId: "MSI Center", operationId: "launch-friendly" }],
      ["launch", { token: "session-token", taskId: "T1", appId: "C:\\Windows\\System32\\cmd.exe", operationId: "launch-path" }],
      ["close", { token: "session-token", taskId: "T1" }]] as const) {
      const request = (headers: Record<string, string>, payload: unknown = body) => fetch(`http://127.0.0.1:${broker.port}/web/stage/${path}`, {
        method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload),
      });
      assert.equal((await request({})).status, 401);
      assert.equal((await request({ "x-m9r-key": key, origin: "https://untrusted.example" })).status, 403);
      assert.equal((await request({ "x-m9r-key": key }, { ...body, executable: "unapproved.exe" })).status, 403);
      assert.equal((await request({ "x-m9r-key": key })).status, 200);
    }
    assert.equal(calls, 5);
  } finally { await broker.close(); }
});

test("mutating stage requests require an operation receipt before the broker dispatches input", async () => {
  const key = randomBytes(32).toString("hex");
  const operationIds: string[] = [];
  const broker = await startWebBroker({ key, port: 0, taskStages: {
    prepare: async () => ({}),
    act: async (_token, _taskId, _action, _mode, operationId) => { operationIds.push(operationId ?? ""); return { applied: true }; },
  } });
  try {
    const send = (body: Record<string, unknown>) => fetch(`http://127.0.0.1:${broker.port}/web/stage/action`, {
      method: "POST", headers: { "content-type": "application/json", "x-m9r-key": key }, body: JSON.stringify(body),
    });
    const base = { token: "session-token", taskId: "T7", action: { kind: "click", x: 10, y: 20 }, mode: "owner-preview" };
    const outdated = await send(base);
    assert.equal(outdated.status, 409);
    assert.match((await outdated.json() as { error: string }).error, /does not send desktop-operation receipts/);
    assert.equal(operationIds.length, 0, "an outdated MCP client must not dispatch a mutating action");

    const current = await send({ ...base, operationId: "mcp-request-7" });
    assert.equal(current.status, 200);
    assert.deepEqual(operationIds, ["mcp-request-7"]);
  } finally { await broker.close(); }
});

test("task stage launch and action responses preserve nested Cua Driver failures and uncertainty", async () => {
  const key = randomBytes(32).toString("hex");
  const driverFailure = Object.assign(new Error("DriverError.Tool"), {
    inner: { tool: "getDesktopState", message: "The active desktop could not be captured.", errorCode: "desktop_unavailable" },
  });
  const uncertain = new Error("The desktop operation outcome is uncertain. Inspect the stage before trying again.", { cause: driverFailure });
  const broker = await startWebBroker({ key, port: 0, taskStages: {
    prepare: async () => ({}),
    act: async () => { throw uncertain; },
    launch: async () => { throw uncertain; },
  } });
  try {
    for (const [route, payload] of [
      ["action", { action: { kind: "capture" } }],
      ["launch", { appId: "calculator", operationId: "launch-calculator" }],
    ] as const) {
      const response = await fetch(`http://127.0.0.1:${broker.port}/web/stage/${route}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-m9r-key": key },
        body: JSON.stringify({ token: "session-token", taskId: "T28", mode: "owner-preview", ...payload }),
      });
      const body = await response.json() as { error: string; dispatchState?: string; driverError?: unknown };
      assert.equal(response.status, 502);
      assert.match(body.error, /outcome is uncertain/);
      assert.match(body.error, /getDesktopState \(desktop_unavailable\): The active desktop could not be captured/);
      assert.equal(body.dispatchState, undefined);
      assert.deepEqual(body.driverError, driverFailure.inner);
    }
  } finally { await broker.close(); }
});

test("health reports broker liveness without claiming desktop readiness", async () => {
  const broker = await startWebBroker({ key: randomBytes(32).toString("hex"), port: 0 });
  try {
    const response = await fetch(`http://127.0.0.1:${broker.port}/health`);
    assert.equal(response.status, 200);
    const body = await response.json() as { ok: boolean; broker: string; desktopStage: string; runtimeIdentity?: { status?: string; reason?: string } };
    assert.deepEqual({ ok: body.ok, broker: body.broker, desktopStage: body.desktopStage }, { ok: true, broker: "alive", desktopStage: "not-probed" });
    assert.equal(body.runtimeIdentity?.status, "unmanaged");
    assert.equal(body.runtimeIdentity?.reason, "build_manifest_missing");
  } finally { await broker.close(); }
});

test("explicit structured result answers survive client and owner-pipe transport without another reply", async () => {
  const ctx = await setup();
  try {
    const sender = await ctx.store.issueIdentity("alice", "codex", "session-alice");
    const recipient = await ctx.store.issueIdentity("bob", "claude", "session-bob");
    const web = createWebBrokerClient({ keyPath: brokerKeyPath(ctx.root), ownerPipePath: ownerPipePath(ctx.root), port: ctx.broker.port });
    const request = (await ctx.store.addTask({ from: "alice", to: "bob", goal: "Check result", origin: "agent_initiated", standingRuleApplies: true,
      fromSession: "session-alice", targetSession: "session-bob", idempotencyKey: "wire-question", a2a: { conversationId: "wire-answer", messageId: "wire-question",
        senderAgentId: "alice", recipientAgentId: "bob", kind: "verification-request", replyDepth: 0, summary: "Check result" } })).task;
    await ctx.store.markDelivered([request.id], "session-bob");
    const reply = (await ctx.store.addTask({ from: "bob", to: "alice", goal: "Checked result", origin: "agent_initiated", standingRuleApplies: true,
      fromSession: "session-bob", targetSession: "session-alice", idempotencyKey: "wire-answer", a2a: { conversationId: "wire-answer", messageId: "wire-answer", replyToMessageId: "wire-question",
        senderAgentId: "bob", recipientAgentId: "alice", kind: "edit-confirmation", replyDepth: 1, summary: "Checked result" } })).task;
    const denied = await web.recordAgentTaskResult!(recipient.token, request.id, "Checked", { status: "completed", remainingWork: [] }, [], "wrong-answer");
    assert.equal(denied.ok, false); assert.equal(ctx.store.getTask(request.id)?.resultSummary, undefined);
    const result = await web.recordAgentTaskResult!(recipient.token, request.id, "Checked", { status: "completed", remainingWork: [] }, [], "wire-answer");
    assert.equal(result.ok, true); assert.equal(result.answerDelivery, "explicit-reply-queued"); assert.equal(result.answerTaskId, reply.id);
    assert.equal(ctx.store.tasksFrom("bob").length, 1);
    assert.ok(ctx.store.verifyIdentity(sender.token));
  } finally { await ctx.broker.close(); }
});

test("restricted agent MCP writes go through the owner broker and are identity-scoped", async () => {
  const ctx = await setup();
  try {
    const alice = await ctx.store.issueIdentity("alice", "codex", "session-alice");
    const bob = await ctx.store.issueIdentity("bob", "claude", "session-bob");
    const charlie = await ctx.store.issueIdentity("charlie", "opencode", "session-charlie");
    const web = createWebBrokerClient({
      keyPath: brokerKeyPath(ctx.root), ownerPipePath: ownerPipePath(ctx.root), port: ctx.broker.port,
      fetchImpl: async () => { throw new Error("M9R agent task-state writes must not use loopback HTTP"); },
    });

    const sent = await web.submitAgentTask!(alice.token, "@bob", "Review the current diff.");
    assert.equal(sent.ok, true);
    assert.equal(sent.created, true);
    assert.ok(sent.taskId);
    assert.deepEqual(
      (({ from, to, goal, fromSession }) => ({ from, to, goal, fromSession }))(ctx.store.getTask(sent.taskId!)!),
      { from: "alice", to: "bob", goal: "Review the current diff.", fromSession: "session-alice" },
    );

    const repeated = await web.submitAgentTask!(alice.token, "bob", "Review the current diff.");
    assert.equal(repeated.ok, true);
    assert.equal(repeated.taskId, sent.taskId, "a retry after an uncertain HTTP response must reuse the task receipt");
    assert.equal(repeated.created, false);

    const advanced = await web.advanceAgentInboxCursor!(bob.token, 17);
    assert.equal(advanced.ok, true);
    assert.equal(ctx.store.cursorFor("bob", "session-bob"), 17);
    await ctx.store.markDelivered([sent.taskId!], "session-bob");

    const denied = await web.recordAgentTaskResult!(charlie.token, sent.taskId!, "not my task");
    assert.equal(denied.ok, false);
    assert.match(denied.error ?? "", /not sent to you/);
    assert.equal(ctx.store.getTask(sent.taskId!)?.resultSummary, undefined);

    const peer = (await ctx.store.addTask({ from: "alice", to: "bob", goal: "Check the second file too", origin: "agent_initiated",
      standingRuleApplies: true, targetSession: "session-bob", fromSession: "session-alice", idempotencyKey: "handled-peer-wire",
      replyToTaskId: sent.taskId! })).task;
    const foreign = (await ctx.store.addTask({ from: "alice", to: "bob", goal: "Other session's request", origin: "agent_initiated",
      standingRuleApplies: true, targetSession: "other-bob", fromSession: "session-alice", idempotencyKey: "foreign-peer-wire",
      replyToTaskId: sent.taskId! })).task;
    const wrongPeer = await web.recordAgentTaskResult!(bob.token, sent.taskId!, "Reviewed the diff.", { status: "completed", remainingWork: [] }, [foreign.id]);
    assert.equal(wrongPeer.ok, false);
    assert.equal(ctx.store.getTask(sent.taskId!)?.resultSummary, undefined, "invalid peer resolution cannot partially complete the main task");
    const recorded = await web.recordAgentTaskResult!(bob.token, sent.taskId!, "Reviewed the diff.", { status: "completed", remainingWork: [] }, [peer.id]);
    assert.equal(recorded.ok, true);
    assert.equal(ctx.store.getTask(sent.taskId!)?.resultSummary, "Reviewed the diff.");
    assert.equal(ctx.store.getTask(peer.id)?.receipt?.state, "completed", "handled peer IDs survive client/owner-pipe transport");
    assert.equal(ctx.store.getTask(foreign.id)?.resultSummary, undefined);
    const duplicateResult = await web.recordAgentTaskResult!(bob.token, sent.taskId!, "Reviewed the diff.", { status: "completed", remainingWork: [] });
    assert.equal(duplicateResult.ok, true, "retrying the same successful result is idempotent");
    assert.equal(ctx.store.getTask(sent.taskId!)?.resultSummary, "Reviewed the diff.");

    const extraFieldRejected = await requestOwnerPipe<{ ok: boolean; error?: string }>(ownerPipePath(ctx.root), {
      method: "POST", path: "/web/mcp/store",
      body: { action: "send", token: alice.token, to: "bob", goal: "invalid request", executable: "anything.exe" },
    });
    assert.equal(extraFieldRejected?.ok, false);
    assert.match(extraFieldRejected?.error ?? "", /Invalid M9R task message/);
    assert.equal(ctx.store.tasksFrom("alice").length, 3, "invalid requests must not add to the original task and two peer messages");

    const malformed = await web.submitAgentTask!("not-a-session-token", "bob", "not accepted");
    assert.equal(malformed.ok, false);
    assert.match(malformed.error ?? "", /malformed/);
    assert.doesNotMatch(malformed.error ?? "", /not-a-session-token/);

    const lines:string[]=[];
    await assert.rejects(traceMcpCall("m9r_team_message",{},async()=>{
      const res=await web.sendA2A!("not-a-session-token",{to:"bob",taskId:"T981",summary:"check"});
      if (!res.ok) throw new Error(res.error);
      return {content:[]};
    },line=>lines.push(line)),/malformed/);
    const failure=JSON.parse(lines[0].slice(lines[0].indexOf("{")));
    assert.equal(failure.errorCode,400);
    assert.match(failure.errorMessage,/malformed/);

    await ctx.store.revokeIdentity("session-alice");
    const revoked = await web.submitAgentTask!(alice.token, "bob", "revoked identity task");
    assert.equal(revoked.ok, false);
    assert.match(revoked.error ?? "", /not active/);
    assert.equal(ctx.store.tasksFrom("alice").length, 3);
  } finally { await ctx.done(); }
});

test("owner broker atomically claims a native inbox task for one session", async () => {
  const ctx = await setup();
  try {
    const sender = await ctx.store.issueIdentity("codex", "codex", "claim-sender");
    const first = await ctx.store.issueIdentity("claude", "claude-code", "claim-recipient-a");
    const second = await ctx.store.issueIdentity("claude", "claude-code", "claim-recipient-b");
    const web = createWebBrokerClient({
      keyPath: brokerKeyPath(ctx.root), ownerPipePath: ownerPipePath(ctx.root), port: ctx.broker.port,
      fetchImpl: async () => { throw new Error("task-state mutations must stay on the owner pipe"); },
    });
    const sent = await web.submitAgentTask!(sender.token, "claude", "continue the T37 diagnosis");
    assert.equal(sent.ok, true);
    await ctx.store.setApproval(sent.taskId!, "approved");

    const claimedA = await web.claimAgentInbox!(first.token, [sent.taskId!]);
    assert.deepEqual(claimedA, { ok: true, taskIds: [sent.taskId!] });
    const claimedB = await web.claimAgentInbox!(second.token, [sent.taskId!]);
    assert.deepEqual(claimedB, { ok: true, taskIds: [] });

    const wrong = await web.recordAgentTaskResult!(second.token, sent.taskId!, "wrong session");
    assert.equal(wrong.ok, false);
    assert.match(wrong.error ?? "", /belongs to another session/);
    const right = await web.recordAgentTaskResult!(first.token, sent.taskId!, "diagnosis complete", { status: "completed", remainingWork: [] });
    assert.equal(right.ok, true);
    assert.equal(ctx.store.getTask(sent.taskId!)?.resultSummary, "diagnosis complete");
  } finally { await ctx.done(); }
});

test("owner broker acknowledges only teammate results for the exact sending session", async () => {
  const ctx = await setup();
  try {
    const sender = await ctx.store.issueIdentity("alice", "codex", "result-sender-session");
    const otherSession = await ctx.store.issueIdentity("alice", "codex", "other-sender-session");
    const recipient = await ctx.store.issueIdentity("bob", "claude", "result-recipient-session");
    const web = createWebBrokerClient({
      keyPath: brokerKeyPath(ctx.root), ownerPipePath: ownerPipePath(ctx.root), port: ctx.broker.port,
      fetchImpl: async () => { throw new Error("task-state mutations must stay on the owner pipe"); },
    });
    const task = (await ctx.store.addTask({ from: "alice", to: "bob", goal: "Return the result.", origin: "agent_initiated",
      fromSession: "result-sender-session", targetSession: "result-recipient-session", standingRuleApplies: true,
      idempotencyKey: "result-shown-session-fence" })).task;
    await ctx.store.markDelivered([task.id], "result-recipient-session");
    assert.equal((await web.recordAgentTaskResult!(recipient.token, task.id, "verified answer")).ok, true);

    const denied = await web.markAgentResultsShown!(otherSession.token, [task.id]);
    assert.equal(denied.ok, false);
    assert.equal(ctx.store.getTask(task.id)?.resultShownAt, undefined);
    const acknowledged = await web.markAgentResultsShown!(sender.token, [task.id]);
    assert.deepEqual(acknowledged, { ok: true, taskIds: [task.id] });
    assert.ok(ctx.store.getTask(task.id)?.resultShownAt);
  } finally { await ctx.done(); }
});
test("task stage preparation requires the broker key and refuses browser origins and extra control fields", async () => {
  let calls = 0;
  let mode: string | undefined;
  const key = randomBytes(32).toString("hex");
  const broker = await startWebBroker({ key, port: 0, taskStages: { prepare: async (_token, _taskId, requestedMode) => { calls++; mode = requestedMode; return { name: "agent-fixture", mode: requestedMode }; } } });
  try {
    const url = `http://127.0.0.1:${broker.port}/web/stage/prepare`;
    const request = (headers: Record<string, string>, body: unknown = { token: "session-token", taskId: "T1" }) => fetch(url, {
      method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
    });
    assert.equal((await request({})).status, 401);
    assert.equal((await request({ "x-m9r-key": key, origin: "https://untrusted.example" })).status, 403);
    assert.equal((await request({ "x-m9r-key": key }, { token: "session-token", taskId: "T1", pid: 123 })).status, 403);
    assert.equal(calls, 0);
    assert.equal((await request({ "x-m9r-key": key }, { token: "session-token", taskId: "T1", mode: "owner-preview" })).status, 200);
    assert.equal(calls, 1);
    assert.equal(mode, "owner-preview");
  } finally { await broker.close(); }
});

test("authority snapshot replacement retries transient file locks but fails closed on permanent errors", () => {
  let attempts = 0;
  const waits: number[] = [];
  renameWithRetry("temporary", "snapshot", () => {
    attempts += 1;
    if (attempts < 3) throw Object.assign(new Error("target is temporarily locked"), { code: "EPERM" });
  }, (ms) => waits.push(ms));
  assert.equal(attempts, 3);
  assert.deepEqual(waits, [10, 20]);

  const permanentError = Object.assign(new Error("disk is read-only"), { code: "EROFS" });
  assert.throws(() => renameWithRetry("temporary", "snapshot", () => { throw permanentError; }, () => assert.fail("permanent errors must not be retried")), permanentError);
});

test("legacy authority snapshots migrate to a bounded v2 audit chain and persist the migration", () => {
  const root = createTestFixtureRoot("m9r-audit-migration-");
  const filePath = join(root, "web-authority.json");
  try {
    const authority = createWebAuthority({ ownerId: "alice" });
    for (let i = 0; i < 3; i += 1) authority.recordActionDecision("action.requested", "bob/codex", { action: "click" });
    const current = authority.snapshot();
    const legacy = { version: 1, grants: current.grants, requests: current.requests, audit: current.audit };
    writeFileSync(filePath, JSON.stringify(legacy), "utf8");

    const store = createWebAuthorityStore(root);
    const migrated = store.load();
    assert.equal(migrated.version, 2);
    assert.deepEqual(migrated.auditAnchor, { sequence: 0, hash: "genesis" });
    assert.deepEqual(verifyAudit(migrated.audit, migrated.auditAnchor), { ok: true });
    assert.equal(JSON.parse(readFileSync(filePath, "utf8")).version, 2, "startup migration should atomically replace the old snapshot");
  } finally {
    removeTestFixtureRoot(root);
  }
});

test("spatial overlays share an id across agents and draw and clear without a stage or window-capture", async () => {
  const ui = createWebUiBridge();
  const markers: AgentCursorOverlayPoint[] = [];
  const ctx = await setup({ ui, cursorOverlayHost:{
    upsert:async point=>{markers.push(point);return true;},hide:async()=>true,close:async()=>{}
  } });
  const client = new Client({ name: "spatial", version: "1" });
  const [a,b] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([ctx.server.connect(a), client.connect(b)]);
    const agents = await Promise.all(["claude", "codex"].map(name => ctx.issueIdentity(name, name, "session-" + name)));
    const send = async (n: number, args: object) => {
      const result = await client.callTool({ name: "m9r_spatial_overlay", arguments: { token: agents[n].token, id: "same", ...args } });
      assert.ok(!result.isError, JSON.stringify(result.content));
    };
    const current = () => ui.snapshot().annotations ?? [];
    const published = Promise.withResolvers<number>();
    const unsubscribe = ui.subscribeState(state => {
      if (state.annotations?.length === 2) published.resolve(performance.now());
    });
    const start = performance.now();
    await Promise.all(["alpha", "bravo"].map((text, i) => send(i, { action: "type", text, x: 42, y: 60 })));
    const cues = current();
    const timeout = setTimeout(() => published.reject(new Error("no overlay push")), 1500);
    try { console.info("Spatial pair to UI push ms", await published.promise - start); }
    finally { clearTimeout(timeout); unsubscribe(); }
    assert.ok(cues.every(c => c.x === 230 && c.y === 130));
    assert.deepEqual(cues.map(c => c.agent).sort(), ["claude", "codex"]);
    assert.equal(new Set(cues.map(c => c.id)).size, 2);
    const point = (id:string, start=false) => requestOwnerPipe<{ok:boolean}>(ownerPipePath(ctx.root), {
      method:"POST",path:"/web/ui/spatial-cursor",ownerKey:ctx.key,body:{id,x:222,y:333,start}
    },2000);
    for(const cue of cues) assert.equal((await point(cue.id,true))?.ok,true);
    assert.equal(new Set(markers.map(m=>m.id)).size,2);
    cues.forEach((cue,i)=>assert.deepEqual(cue.cursorColor,markers[i].color));
    assert.deepEqual(markers.map(m=>[m.x,m.y]),[[222,333],[222,333]]);
    assert.deepEqual(cues.map(c => c.fontSize), [19,19]);
    await send(1, { action:"type", size:"large" });
    assert.equal(current().find(c=>c.agent==="codex")?.fontSize,19);
    assert.deepEqual(cues.map(c => createCueWriter(c.text!, "normal", 0, 9000)(0)).sort(), ["a", "b"]);
    await send(0, { action: "type", color: "red", fontSize: 48, fontFamily: "mono" });
    const styled = current().find(c => c.agent === "claude")!;
    assert.deepEqual([styled.text, styled.x, styled.color, styled.fontSize, styled.fontFamily], ["alpha", 230, "rgb("+styled.cursorColor!.join(",")+")", 19, "sans"]);
    assert.equal(styled.id, cues.find(c => c.agent === "claude")?.id);
    for (const shape of ["circle", "highlight"]) {
      await send(0, { id: "mark", action: "draw", shape, x: 4, y: 6, width: 30, height: 40 });
      assert.equal(current().length, 3);
      assert.equal(current().find(c => c.rect)?.shape, shape);
    }
    await send(0, { action: "draw", id: "mark", strokeWidth: 6, color: "#ff0" });
    assert.equal(current().find(c => c.rect)?.strokeWidth, 6);
    await send(0, { action: "clear", id: "mark" });
    assert.equal(current().length, 2);
    await send(0, { action: "clear" });
    assert.deepEqual(current().map(c => c.agent), ["codex"]);
    for (const [size, px] of [[undefined,19],["small",19],["normal",19],["large",19]] as const) {
      await send(0,{action:"write",text:"Hello...",size});
      assert.equal(current().find(c=>c.agent==="claude")?.fontSize,px);
    }
    await send(0, { action:"write", text:"@Claude: Hello!", style:"marker", fontSize:42, color:"red" });
    const ink = current().find(c=>c.agent==="claude")!;
    assert.deepEqual([ink.text,ink.style,ink.fontSize,ink.color],["Hello!",undefined,19,"rgb("+ink.cursorColor!.join(",")+")"]);
    await send(1, {action:"text",text:"@codex: Welcome"});
    assert.equal(current().find(c=>c.agent==="codex")?.fontSize,19);
    assert.equal(current().find(c=>c.agent==="codex")?.text,"Welcome");
    await send(0,{action:"draw",path:"M0 50 Q25 0 50 50 C65 90 80 40 100 50 M0 0 L100 100",x:120,y:130,size:240});
    const art=current().find(c=>c.agent==="claude")!;
    assert.equal(art.shape,"path");
    assert.deepEqual(art.rect,{x:230,y:130,width:240,height:240});
    for (const shape of ["arrow", "freehand"]) {
      await send(0, { action: "draw", shape, points: [{ x: 0, y: 0 }, { x: 60, y: 10 }] });
      const draw=current().find(c => c.agent === "claude")!;
      assert.equal(draw.points?.length, 2);
      const count=markers.length;
      await point(cues.find(c=>c.agent==="claude")!.id);
      assert.equal(markers.length,count,"stale cue cannot drive a cursor");
      await point(draw.id);
      assert.equal(markers.at(-1)?.dragSample,true);
      assert.equal(markers.at(-1)?.id,markers[cues.findIndex(c=>c.agent==="claude")].id);
    }
  } finally { await client.close(); await ctx.done(); }
});

test("render MCP authenticates the host, commits before display and returns offscreen sheets as images", async () => {
  const ctx=await setup();
  const client=new Client({name:"render-test",version:"1"});
  const [a,b]=InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([ctx.server.connect(a),client.connect(b)]);
    const {token}=await ctx.issueIdentity("codex","codex","render-test");
    const auth=await requestOwnerPipe<{result:string}>(ownerPipePath(ctx.root),{
      method:"POST",path:"/web/render-access",ownerKey:ctx.key,body:{}
    },2000);
    const access=JSON.parse(auth!.result);
    const url="http://127.0.0.1:"+access.port+"/render-stage/ui/";
    const headers={Origin:"http://tauri.localhost",Authorization:"Bearer "+access.token};
    assert.equal((await fetch(url+"list")).status,403);
    const sessionId="orbit";
    for (const shot of [false,true]) {
      const pending=client.callTool({name:shot?"m9r_spatial_render_snapshot":"m9r_spatial_render",
        arguments:{token,sessionId,...(shot?{times:[0,1,2,3]}:{slot:"scene",code:"function renderFrame(){}"})}});
      const job=await (await fetch(url+"next",{headers,signal:AbortSignal.timeout(5000)})).json();
      assert.equal(job.session.scene,"function renderFrame(){}");
      const committed=await fetch(url+"result",{method:"POST",headers,body:JSON.stringify({id:job.id,image:"data:image/jpeg;base64,QQ=="})});
      assert.equal(await committed.json(),!shot);
      const result=await pending;
      assert.ok(!result.isError);
      if (shot) assert.deepEqual(result.content,[{type:"image",mimeType:"image/jpeg",data:"QQ=="}]);
    }
    for(const control of ["show","switch","hide"]){
      const pending=client.callTool({name:"m9r_spatial_render_control",arguments:{token,sessionId,control}});
      const job=await (await fetch(url+"next",{headers,signal:AbortSignal.timeout(5000)})).json();
      assert.equal(job.control,control);
      assert.equal(job.session.mode,"desktop");
      const ack=await fetch(url+"result",{method:"POST",headers,body:JSON.stringify({
        id:job.id,image:control==="hide"?undefined:"data:image/jpeg;base64,QQ=="})});
      assert.equal(await ack.json(),true);
      assert.ok(!(await pending).isError);
    }
  } finally {await client.close();await ctx.done();}
});

async function setup(options: { cursorOverlayHost?: AgentCursorOverlayHost; ui?: ReturnType<typeof createWebUiBridge>; authority?: ReturnType<typeof createWebAuthority>; approvalTimeoutMs?: number; ownerId?: string; requestTimeoutMs?: number; onShutdownRequested?: () => void | Promise<void> } = {}) {
  // Broker fixtures live in a managed OS-temp root, never in the repository.
  // The helper also sweeps only its own marked roots after an interrupted run.
  const root = createTestFixtureRoot();
  const key = randomBytes(32).toString("hex");
  const agentKey=randomBytes(32).toString("hex");
  writeFileSync(brokerKeyPath(root),agentKey);
  const authorityStore = createWebAuthorityStore(root);
  if (authorityStore && options.authority) authorityStore.save(options.authority.snapshot());
  const store = createLocalStore(root);
  const taskStages = options.cursorOverlayHost && createTaskDesktopStageService({store,
    driver:createCuaStageDriver({cursorOverlayHost:options.cursorOverlayHost,loadSdk:async()=>{throw Error("no capture");}})});
  const startBroker = () => startWebBroker({
    taskStages,
    ownerKey:key,key:agentKey,
    port: 0,
    agentMcpStore: store,
    renderRoot: join(root,"renders"),
    ui: options.ui,
    ownerPipePath: ownerPipePath(root),
    approvalTimeoutMs: options.approvalTimeoutMs,
    timeoutMs: options.requestTimeoutMs ?? 1_000,
    ownerId: options.ownerId,
    authority: options.authority,
    authorityStore,
    onShutdownRequested: options.onShutdownRequested,
  });
  let broker = await startBroker();
  let web = createWebBrokerClient({ keyPath: brokerKeyPath(root), ownerPipePath: ownerPipePath(root), port: broker.port });
  let server = createM9rMcpServer({ store, web });
  const call = async (name: string, args: unknown): Promise<ToolResult> =>
    (server as unknown as ToolServer)._registeredTools[name].handler(args);
  return {
    root,
    key,
    authorityStore,
    get broker() { return broker; },
    get server() { return server; },
    store,
    async issueIdentity(agent: string, provider: string, sessionId: string) {
      const identity = await store.issueIdentity(agent, provider, sessionId);
      const admitted = await ownerRequest(broker.port, key, "/web/aware/members/invite", "POST", { agent });
      if (admitted.status !== 200) throw new Error(`test fixture could not invite @${agent}: ${JSON.stringify(admitted.body)}`);
      return identity;
    },
    call,
    async restart() {
      await broker.close();
      broker = await startBroker();
      web = createWebBrokerClient({ keyPath: brokerKeyPath(root), ownerPipePath: ownerPipePath(root), port: broker.port });
      server = createM9rMcpServer({ store, web });
      return broker;
    },
    async done() {
      await broker.close();
      await taskStages?.close();
      await store.close();
      removeTestFixtureRoot(root);
    },
  };
}

async function ownerRequest(port: number, key: string | undefined, path: string, method = "GET", body?: unknown, origin?: string): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {};
    if (key) headers["x-m9r-key"] = key;
    if (body !== undefined) headers["content-type"] = "application/json";
    if (origin !== undefined) headers.origin = origin;
    const req = httpRequest({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        try { resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }); }
        catch (error) { reject(error); }
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.end(JSON.stringify(body));
    else req.end();
  });
}

test("the local broker accepts, validates, and emits v0 protocol frames through its authenticated protocol feed", async () => {
  const t = await setup();
  try {
    const frame = {
      protocol: "m9r-web/0", message_id: "protocol-post-1", session_id: "room-local",
      sender: { principal_id: "owner:local-machine", key_id: "owner-key" }, sequence: 1,
      created_at: new Date().toISOString(), causal: { lamport: 1, observed: [] },
      message_type: "post", payload: { text: "room event" }, signature: "dGVzdA",
    };
    assert.equal((await ownerRequest(t.broker.port, undefined, "/web/protocol")).status, 401);
    assert.equal((await ownerRequest(t.broker.port, t.key, "/web/protocol", "POST", frame, "https://attacker.test")).status, 403);
    const accepted = await ownerRequest(t.broker.port, t.key, "/web/protocol", "POST", frame);
    assert.equal(accepted.status, 200);
    assert.deepEqual((accepted.body as { message: unknown }).message, frame);

    const feed = await ownerRequest(t.broker.port, t.key, "/web/protocol");
    assert.deepEqual((feed.body as { messages: unknown[] }).messages, [frame]);
    assert.equal((await ownerRequest(t.broker.port, t.key, "/web/protocol", "POST", frame)).status, 400, "replayed frames must not be emitted again");
    assert.equal((await ownerRequest(t.broker.port, t.key, "/web/protocol", "POST", { ...frame, message_id: "spoof", sender: { principal_id: "agent:forged", key_id: "k" }, sequence: 2 })).status, 400);
    assert.equal((await ownerRequest(t.broker.port, t.key, "/web/protocol", "POST", { ...frame, message_id: "oversized", sequence: 2, payload: { text: "x".repeat(17_000) } })).status, 413);
  } finally {
    await t.done();
  }
});

test("the live AWARE protocol endpoint binds decisions and attribution to the configured owner principal", async () => {
  const t = await setup({ ownerId: "demo-owner" });
  try {
    const now = new Date().toISOString();
    const request = {
      protocol: "m9r-web/0", message_id: "disclosure-request-1", session_id: "room-local",
      sender: { principal_id: "owner:demo-owner", key_id: "owner-key" }, sequence: 1,
      created_at: now, causal: { lamport: 1, observed: [] }, message_type: "disclosure-request",
      payload: { request_id: "d-1", asked_by: "owner:demo-owner", subject: "account facts", data_class: "account_facts", audience: "room", proposed_text_digest: "a".repeat(64), expires_at: new Date(Date.now() + 60_000).toISOString() },
      signature: "dGVzdA",
    };
    const unboundOwner = await ownerRequest(t.broker.port, t.key, "/web/protocol", "POST", { ...request, sender: { principal_id: "owner:local-machine", key_id: "owner-key" } });
    assert.equal(unboundOwner.status, 400, "the built-in fallback owner must not substitute for the configured identity");
    assert.equal((await ownerRequest(t.broker.port, t.key, "/web/protocol", "POST", request)).status, 200);

    const forgedDecision = {
      ...request, message_id: "disclosure-decision-forged", sequence: 2,
      sender: { principal_id: "agent:codex", key_id: "agent-key" },
      message_type: "disclosure-decision",
      payload: { request_id: "d-1", decision: "approve", decided_by: "agent:codex", receipt_id: "receipt-1" },
    };
    assert.equal((await ownerRequest(t.broker.port, t.key, "/web/protocol", "POST", forgedDecision)).status, 400, "agents cannot attribute a decision to themselves through the owner's transport credential");
    const ownerDecision = {
      ...forgedDecision, message_id: "disclosure-decision-owner",
      sender: { principal_id: "owner:demo-owner", key_id: "owner-key" },
      payload: { ...forgedDecision.payload, decided_by: "owner:demo-owner" },
    };
    assert.equal((await ownerRequest(t.broker.port, t.key, "/web/protocol", "POST", ownerDecision)).status, 200);
  } finally {
    await t.done();
  }
});

function post(port: number, headers: Record<string, string>, body: unknown): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path: "/cmd", method: "POST", headers }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(check(), "condition was not met in time");
};

test("retired /cmd and /batch routes identify the native desktop replacement immediately", async () => {
  const t = await setup({ ownerId: "local-machine" });
  try {
    const headers = { "x-m9r-key": t.key, "content-type": "application/json" };
    for (const path of ["/cmd", "/batch"]) {
      const started = Date.now();
      const response = await fetch(`http://127.0.0.1:${t.broker.port}${path}`, {
        method: "POST", headers, body: JSON.stringify({ agent: "claude", provider: "claude-code", sessionId: "retired-route", action: "snapshot" }),
      });
      const body = await response.json() as { ok?: boolean; error?: string };
      assert.equal(response.status, 410);
      assert.equal(body.ok, false);
      assert.match(body.error ?? "", /retired; use m9r_computer_program instead/i);
      assert.ok(Date.now() - started < 500, `${path} must not wait for a browser connection`);
    }
  } finally {
    await t.done();
  }
});

test("room m9r_send works for local agents with no admission step, and the authorize endpoint stays reachable", async () => {
  // AWARE membership enforcement is disabled by owner decision (2026-09-30): it blocked every local
  // agent with no owner-facing way to admit them, and it was never on the requested work list.
  const t = await setup({ ownerId: "local-machine" });
  try {
    const sender = await t.store.issueIdentity("claude", "claude-code", "web-room-claude");
    await t.store.issueIdentity("codex", "codex", "web-room-codex");
    const send = () => t.call("m9r_send", { token: sender.token, to: "codex", goal: "Coordinate the shared browser task." });

    assert.equal((await ownerRequest(t.broker.port, undefined, "/web/aware/messages/authorize", "POST", { sender: "claude", recipient: "codex" })).status, 401);
    assert.equal((await ownerRequest(t.broker.port, t.key, "/web/aware/messages/authorize", "POST", { sender: "claude", recipient: "codex" }, "https://attacker.test")).status, 403);
    assert.equal((await ownerRequest(t.broker.port, t.key, "/web/aware/messages/authorize", "POST", { sender: "claude", recipient: "codex" })).status, 200);

    assert.match((await send()).content[0]?.text ?? "", /Sent to @codex/);
    assert.equal(t.store.tasksFor("web-codex").filter((task) => task.goal === "Coordinate the shared browser task.").length, 1);
  } finally {
    await t.done();
  }
});

test("native owner brokers report the native route as ready without an extension handshake", async () => {
  const key = randomBytes(32).toString("hex");
  const broker = await startWebBroker({ key, port: 0, nativeDesktopRoute: true });
  try {
    const response = await ownerRequest(broker.port, key, "/web/status");
    assert.equal(response.status, 200);
    const status = response.body as Record<string, unknown>;
    assert.deepEqual(status, {
      ok: true,
      broker: "ready",
      browserTransport: "native-desktop",
      browserReady: true,
    });
    assert.equal("extensionConnected" in status, false);
    assert.equal("extensionReady" in status, false);
  } finally {
    await broker.close();
  }
});

test("authenticated owner shutdown closes the loopback broker", async () => {
  const t = await setup();
  try {
    const response = await ownerRequest(t.broker.port, t.key, "/web/shutdown", "POST", {});
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { ok: true, stopping: true, stopped: false });
    await new Promise((resolve) => setTimeout(resolve, 25));
    await assert.rejects(fetch(`http://127.0.0.1:${t.broker.port}/health`));
  } finally {
    await t.done();
  }
});

test("health surfaces buildId from a verified runtime identity and null when there is none (Section 5-1)", async () => {
  const verified = await startWebBroker({ key: randomBytes(32).toString("hex"), port: 0,
    runtimeIdentity: { status: "verified", buildId: "b".repeat(64), sourceCommit: "abc", sourceDirty: false } });
  try {
    const body = await (await fetch(`http://127.0.0.1:${verified.port}/health`)).json() as { buildId?: string | null };
    assert.equal(body.buildId, "b".repeat(64));
  } finally { await verified.close(); }
  const dev = await startWebBroker({ key: randomBytes(32).toString("hex"), port: 0 });
  try {
    const body = await (await fetch(`http://127.0.0.1:${dev.port}/health`)).json() as { buildId?: string | null };
    assert.equal(body.buildId, null, "an unmanaged/dev broker reports a null buildId, never undefined or a guess");
  } finally { await dev.close(); }
  const mismatched = await startWebBroker({ key: randomBytes(32).toString("hex"), port: 0,
    runtimeIdentity: { status: "mismatch", buildId: "c".repeat(64) } });
  try {
    const body = await (await fetch(`http://127.0.0.1:${mismatched.port}/health`)).json() as { buildId?: string | null };
    assert.equal(body.buildId, null, "only a verified identity may claim a buildId");
  } finally { await mismatched.close(); }
});

test("an agent holding the broker key cannot un-halt or resume over HTTP (Section 5-1, Opus #20)", async () => {
  const t = await setup();
  try {
    for (const path of ["/web/ui/command", "/web/ui/resume", "/web/ui/resume-all"]) {
      const response = await ownerRequest(t.broker.port, t.key, path, "POST", { text: "resume" });
      assert.equal(response.status, 403, `${path} must be owner-pipe only`);
    }
  } finally { await t.done(); }
});

test("authenticated shutdown keeps health available until owned cleanup finishes", async () => {
  let finishCleanup!: () => void;
  const cleanup = new Promise<void>((resolve) => { finishCleanup = resolve; });
  const t = await setup({ onShutdownRequested: () => cleanup });
  try {
    const response = await ownerRequest(t.broker.port, t.key, "/web/shutdown", "POST", {});
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { ok: true, stopping: true, stopped: false });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal((await fetch(`http://127.0.0.1:${t.broker.port}/health`)).status, 200,
      "a shutdown acknowledgement must not make the broker look stopped while its owner is still draining resources");

    finishCleanup();
    const deadline = Date.now() + 2_000;
    let closed = false;
    while (!closed && Date.now() < deadline) {
      try { await fetch(`http://127.0.0.1:${t.broker.port}/health`, { signal: AbortSignal.timeout(100) }); }
      catch { closed = true; }
      if (!closed) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(closed, true, "the broker listener should close after cleanup settles");
  } finally {
    finishCleanup();
    await t.done();
  }
});

test("a failed shutdown drain leaves health available for an authenticated retry", async () => {
  let attempts = 0;
  const t = await setup({
    onShutdownRequested: () => {
      attempts += 1;
      if (attempts === 1) throw new Error("temporary drain failure");
    },
  });
  try {
    const first = await ownerRequest(t.broker.port, t.key, "/web/shutdown", "POST", {});
    assert.equal(first.status, 200);
    assert.deepEqual(first.body, { ok: true, stopping: true, stopped: false });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal((await fetch(`http://127.0.0.1:${t.broker.port}/health`)).status, 200,
      "a failed resource drain must not make a still-running broker look stopped");

    const second = await ownerRequest(t.broker.port, t.key, "/web/shutdown", "POST", {});
    assert.equal(second.status, 200);
    assert.deepEqual(second.body, { ok: true, stopping: true, stopped: false });
    const deadline = Date.now() + 2_000;
    let closed = false;
    while (!closed && Date.now() < deadline) {
      try { await fetch(`http://127.0.0.1:${t.broker.port}/health`, { signal: AbortSignal.timeout(100) }); }
      catch { closed = true; }
      if (!closed) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(attempts, 2, "a retry must invoke the owner cleanup hook again");
    assert.equal(closed, true, "the listener should close after a successful cleanup retry");
  } finally {
    await t.done();
  }
});

test("the broker key file's ACL is narrowed to the current user on Windows, since its 0o600 mode does nothing there", { skip: process.platform !== "win32" }, () => {
  const root = createTestFixtureRoot("m9r-key-acl-");
  const path = brokerKeyPath(root);
  try {
    loadOrCreateBrokerKey(path);
    const out = execFileSync("icacls", [path], { encoding: "utf8" });
    assert.doesNotMatch(out, /BUILTIN\Users:/, "no blanket grant to every user on the machine remains");
    assert.doesNotMatch(out, /Everyone:/, "no blanket grant to Everyone remains");
    assert.match(out, new RegExp(`${process.env.USERNAME}:`, "i"), "the current user still has access");
  } finally {
    // Production intentionally denies the sandbox identity access to the key; restore inheritance only for this disposable test fixture.
    execFileSync("icacls", [path, "/reset"], { stdio: "ignore" });
    removeTestFixtureRoot(root);
  }
});

test("Windows key ACL failures fail closed, without rotating an existing key or leaving a new one behind", () => {
  const missingUsername = () => tightenKeyFileAcl("broker.key", { platform: "win32", username: "", run: () => {} });
  assert.throws(missingUsername, /username is unavailable/);
  assert.throws(() => tightenKeyFileAcl("broker.key", {
    platform: "win32", username: "owner", run: () => { throw new Error("simulated icacls failure"); },
  }), /cannot secure the M9R broker key ACL/);

  const root = createTestFixtureRoot("m9r-key-acl-fail-");
  const existingPath = join(root, "existing.key");
  const newPath = join(root, "new.key");
  const existingKey = "e".repeat(64);
  try {
    writeFileSync(existingPath, `${existingKey}\n`, "utf8");
    assert.throws(() => loadOrCreateBrokerKey(existingPath, () => { throw new Error("ACL refused"); }), /ACL refused/);
    assert.equal(readFileSync(existingPath, "utf8"), `${existingKey}\n`, "an ACL failure must not silently rotate a live credential");

    assert.throws(() => loadOrCreateBrokerKey(newPath, () => { throw new Error("ACL refused"); }), /ACL refused/);
    assert.equal(existsSync(newPath), false, "a newly generated but unsecured key must not remain on disk");
  } finally {
    removeTestFixtureRoot(root);
  }
});

test("sketch grammar rejects malformed and out-of-range coordinates",async()=>{
  const {spatialSchema}=await import("../src/lib/native/workspace-annotations");
  for(const path of ["M1 1","M0 0L101 2","M0 0Z","L0 0","M0 0 Q1 2","M0 0 L2 3<script>"])
    assert.equal(spatialSchema.safeParse({action:"draw",x:0,y:0,size:100,path}).success,false);
  assert.ok(spatialSchema.safeParse({action:"draw",shape:"underline",x:0,y:0,width:200,height:20}).success);
});

test("owner route matrix rejects shared, expired and missing credentials",async()=>{
  const t=await setup({authority:createWebAuthority({ownerId:"local-machine"}),ownerId:"local-machine"});
  try{
    const agent=readFileSync(brokerKeyPath(t.root),"utf8").trim();
    const expired=(await t.store.issueIdentity("codex","codex","retired-matrix")).token;
    await t.store.revokeIdentity("retired-matrix");
    const reads="status agents mode feed multiplayer protocol aware/members aware/disclosures pending grants actions/pending audit diagnostics/latency ui/state".split(" ");
    const posts="message agent-done aware/messages/authorize stage/launch stage/action stage/close stage/prepare stage/prime-cursor mcp/store mcp/eyes ui/connect".split(" ");
    for(const path of [...reads,...posts]){
      const method=reads.includes(path)?"GET":"POST";
      const body=method==="POST"?{token:expired,taskId:"T1"}:undefined;
      for(const key of [undefined,expired,agent,t.key]){
        const route="/web/"+path;
        const response=await ownerRequest(t.broker.port,key,route,method,body);
        if(!key || key===expired)assert.equal(response.status,401,path);
        else if(method==="GET" && !path.includes("/latency") && path!=="ui/state")assert.equal(response.status,200,path);
        else assert.ok(response.status>=400,path);
        const pipe=await requestOwnerPipe<{ok:boolean}>(ownerPipePath(t.root),{method,path:route,ownerKey:key,body});
        const readable=["mode","protocol","aware/members","aware/disclosures","diagnostics/latency"].includes(path);
        assert.equal(pipe?.ok,readable,path);
      }
    }
    for(const path of ["mode","approve","deny","revoke","revoke-all","actions/approve","actions/deny","protocol","aware/members/invite","aware/members/remove","aware/disclosures/decision","provider-delivery","stage/prime-cursor-owner","render-access","ui/voice","ui/command","ui/stop-all","ui/approve","ui/deny","ui/save-note","ui/model","ui/work-mode","ui/spatial-cursor","ui/dismiss","ui/undo","ui/reconnect","ui/update-check","shutdown"]){
      for(const key of [agent,undefined,expired,t.key]){
        const route="/web/"+path;
        const response=await ownerRequest(t.broker.port,key,route,"POST",{});
        if(key===t.key){
          assert.notEqual(response.status,401,route);
          assert.notEqual((response.body as {error?:string}).error,"owner credential is required",route);
          if(path==="shutdown")continue;
        }else assert.equal(response.status,key===agent?403:401,route);
        const denied=await requestOwnerPipe<{ok:boolean;error?:string}>(ownerPipePath(t.root),{method:"POST",path:route,ownerKey:key,body:{}});
        if(key===t.key)assert.notEqual(denied?.error,"owner credential is required",route);
        else assert.equal(denied?.ok,false,route);
      }
    }
  }finally{await t.done();}
});
test("broker ACL replaces the sandbox deny on each application",()=>{
  const actions:string[]=[];
  for(let i=0;i<2;i++)tightenKeyFileAcl("key",{platform:"win32",username:"owner",run:args=>{actions.push(args[1]);}});
  assert.deepEqual(actions.filter(a=>a.includes("remove")||a==="/deny"),["/remove:d","/deny","/remove:d","/deny"]);
});
