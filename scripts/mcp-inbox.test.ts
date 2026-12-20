import assert from "node:assert/strict";
import { mkdtempSync, rmSync as removePath, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { inboxMaxAgeMs, renderInboxInjection } from "@/lib/native/inbox-core";
import { createLocalStore as createLocalStoreBase } from "@/lib/native/local-store";
import { createM9rMcpServer } from "@/lib/native/mcp-server";
import { handleHookEvent } from "@/lib/native/hook-handler";
import type { WebBrokerClient } from "@/lib/native/web-broker-client";

const testStores = new Map<string, ReturnType<typeof createLocalStoreBase>[]>();
function createLocalStore(root: string, deps?: Parameters<typeof createLocalStoreBase>[1]) {
  const store = createLocalStoreBase(root, deps);
  const stores = testStores.get(root) ?? [];
  stores.push(store);
  testStores.set(root, stores);
  return store;
}
function rmSync(path: Parameters<typeof removePath>[0], options: Parameters<typeof removePath>[1]) {
  const root = String(path);
  for (const store of testStores.get(root) ?? []) store.close();
  testStores.delete(root);
  removePath(path, options);
}

test("managed agents discover broker teammates without legacy endpoint heartbeats", async () => {
  const t = await setup({ web: { listRoomAgents: async () => ["claude", "codex"] } });
  try {
    const managed = (await t.store.issueIdentity("codex", "codex", "m9r-owner-codex-roster-test"));
    assert.equal(t.store.listEndpoints().length, 0);
    const text = await t.call("m9r_agents", { token: managed.token, activeWindowMinutes: 10 });
    assert.match(text, /@claude/);
    assert.doesNotMatch(text, /@codex|No other agents active/);
  } finally { t.done(); }
});

const appWindowHandle = "10c9f8a7-b654-4321-89ab-000000000001";

type ToolServer = { _registeredTools: Record<string, { handler: (args: unknown, extra?: { requestId: number }) => Promise<{ content: Array<{ type: string; text: string }>; isError?: boolean }>; inputSchema: unknown; description?: string }> };

async function setup(options: { allowRule?: boolean; web?: WebBrokerClient; roomStartedAt?: number; now?: () => Date } = {}) {
  const root = mkdtempSync(join(tmpdir(), "m9r-inbox-"));
  const store = createLocalStore(root, { now: options.now });
  if (options.allowRule !== false) await store.addRule({ from: "claude", to: "codex", ttlMs: 3_600_000 });
  const server = createM9rMcpServer({ store, web: options.web, roomStartedAt: options.roomStartedAt, now: options.now });
  const call = async (name: string, args: unknown) => (await (server as unknown as ToolServer)._registeredTools[name].handler(args)).content[0].text;
  return {
    store,
    server,
    call,
    claude: (await store.issueIdentity("claude", "claude-code", "c1")).token,
    codex: (await store.issueIdentity("codex", "codex", "x1")).token,
    done: () => rmSync(root, { recursive: true, force: true }),
  };
}

test("working context is exposed over MCP, delivered once per change and recoverable after presentation state is lost", async () => {
  const t = await setup();
  const checkpoint = { decisions: ["Blue house"], currentEditor: "codex", artifacts: [],
    observedState: [{ summary: "Save outcome unknown", outcome: "unknown", evidence: null }], unresolved: ["Verify save"], nextStep: "Inspect image" };
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Draw and verify", origin: "human_typed", idempotencyKey: "working-mcp", broadcastId: "working-team" })).task;
    await t.store.markDelivered([work.id], "x1");
    const args = { token: t.codex, taskId: work.id };
    assert.equal(JSON.parse(await t.call("m9r_working_context", { ...args, action: "read" })).revision, 0);
    assert.equal(JSON.parse(await t.call("m9r_working_context", { ...args, action: "save", expectedRevision: 0, checkpoint })).revision, 1);
    const handler = (t.server as unknown as ToolServer)._registeredTools.m9r_agents.handler;
    const first = await handler({ token: t.codex, activeWindowMinutes: 10 });
    assert.match(JSON.stringify(first), /Blue house/);
    assert.doesNotMatch(JSON.stringify(await handler({ token: t.codex, activeWindowMinutes: 10 })), /Blue house/, "unchanged context is not appended on every call");
    const peer = (await t.store.addTask({ from: "you", to: "claude", goal: "Draw and verify", origin: "human_typed", idempotencyKey: "working-peer", broadcastId: "working-team" })).task;
    await t.store.markDelivered([peer.id], "c1");
    t.store.saveWorkingContext(t.claude, peer.id, 0, { ...checkpoint, nextStep: "Peer will check the roof" });
    assert.match(JSON.stringify(await handler({ token: t.codex, activeWindowMinutes: 10 })), /Peer will check the roof/, "peer changes reach the active agent at its next normal boundary");
    const replacement = createM9rMcpServer({ store: createLocalStore(t.store.root) });
    const recovered = await (replacement as unknown as ToolServer)._registeredTools.m9r_working_context.handler({ ...args, action: "read" });
    assert.match(recovered.content[0].text, /Save outcome unknown/);
    const evidence = JSON.parse(await t.call("m9r_working_context", { ...args, action: "evidence", evidenceTaskId: work.id }));
    assert.equal(evidence.evidence.goal, work.goal);
    await assert.rejects(t.call("m9r_working_context", { ...args, action: "save", expectedRevision: 0, checkpoint: { ...checkpoint, nextStep: "Overwrite" } }), /changed/);
    await assert.rejects(t.call("m9r_working_context", { token: t.claude, taskId: work.id, action: "read" }), /exact session/);
    const updated = { ...checkpoint, nextStep: "Ask for missing evidence" };
    await t.call("m9r_working_context", { ...args, action: "save", expectedRevision: 1, checkpoint: updated });
    assert.match(JSON.stringify(await handler({ token: t.codex, activeWindowMinutes: 10 })), /Ask for missing evidence/);
    assert.equal(t.store.getTask(work.id)?.resultSummary, undefined);
    const transport = await connectMcp(t.store, "working-context-schema");
    try {
      assert.ok((await transport.client.listTools()).tools.some(tool => tool.name === "m9r_working_context"));
      const saved = await transport.client.callTool({ name: "m9r_working_context", arguments: {
        ...args, action: "save", expectedRevision: 2, checkpoint: { ...checkpoint, nextStep: "Finish verification" } } });
      assert.equal(saved.isError, undefined);
      assert.match(mcpText(saved), /saved-agent-report/);
      const tooLarge = await transport.client.callTool({ name: "m9r_working_context", arguments: {
        ...args, action: "save", expectedRevision: 3, checkpoint: { ...checkpoint, nextStep: "x".repeat(241) } } });
      assert.equal(tooLarge.isError, true);
    } finally { await transport.client.close(); await transport.server.close(); }
  } finally { t.done(); }
});

test("a new handoff recovers bounded session-specific team history even when nobody saved a checkpoint", async () => {
  const t = await setup();
  try {
    const owner = (await t.store.addTask({ from: "you", to: "codex", goal: "Work together on one document", origin: "human_typed",
      broadcastId: "checkpointless-team", idempotencyKey: "checkpointless-root" })).task;
    await t.store.markDelivered([owner.id], "x1");
    const incoming = (await t.store.addTask({ from: "claude", to: "codex", goal: "I am preparing the document", origin: "agent_initiated",
      standingRuleApplies: true, fromSession: "c1", targetSession: "x1", replyToTaskId: owner.id, idempotencyKey: "checkpointless-incoming" })).task;
    await t.store.markDelivered([incoming.id], "x1");
    const outgoing = (await t.store.addTask({ from: "codex", to: "claude", goal: "I will wait for your handoff", origin: "agent_initiated",
      standingRuleApplies: true, fromSession: "x1", targetSession: "c1", replyToTaskId: owner.id, idempotencyKey: "checkpointless-outgoing" })).task;
    (await t.store.addTask({ from: "claude", to: "codex", goal: "Undelivered message must stay in the inbox", origin: "agent_initiated",
      standingRuleApplies: true, fromSession: "c1", targetSession: "x1", replyToTaskId: owner.id, idempotencyKey: "checkpointless-pending" }));
    (await t.store.addTask({ from: "claude", to: "codex", goal: "Other session must stay private", origin: "agent_initiated",
      standingRuleApplies: true, fromSession: "c1", targetSession: "another-session", replyToTaskId: owner.id, idempotencyKey: "checkpointless-foreign" }));
    const current = (await t.store.addTask({ from: "claude", to: "codex", goal: "Current handoff is already in this turn", origin: "agent_initiated",
      standingRuleApplies: true, fromSession: "c1", targetSession: "x1", replyToTaskId: owner.id, idempotencyKey: "checkpointless-current" })).task;
    const prompt = t.store.renderWorkingContextForTask(current.id, "x1");
    assert.match(prompt, /I am preparing the document/);
    assert.match(prompt, /I will wait for your handoff/);
    assert.doesNotMatch(prompt, /Current handoff is already in this turn|Undelivered message must stay in the inbox|Other session must stay private/);
    assert.doesNotMatch(t.store.renderWorkingContextForTask(current.id, "another-session"), /I will wait for your handoff/);
    await t.store.markDelivered([current.id], "x1");
    const recovered = JSON.parse(await t.call("m9r_working_context", { token: t.codex, taskId: current.id, action: "read" }));
    assert.deepEqual(recovered.recentMessages.map((message: { taskId: string }) => message.taskId), [incoming.id, outgoing.id]);
    assert.equal(recovered.recentMessages[1].recipientDeliveryRecorded, false, "a sent message is not claimed as delivered");
    for (let index = 0; index < 4; index++) (await t.store.addTask({ from: "codex", to: "claude", goal: `Update ${index}: ${"x".repeat(300)}`,
      origin: "agent_initiated", standingRuleApplies: true, fromSession: "x1", targetSession: "c1",
      replyToTaskId: owner.id, idempotencyKey: `bounded-history-${index}` }));
    const bounded = JSON.parse(await t.call("m9r_working_context", { token: t.codex, taskId: current.id, action: "read" }));
    assert.equal(bounded.recentMessages.length, 3);
    assert.ok(bounded.recentMessages.every((message: { text: string; truncated: boolean }) => message.text.length <= 240 && message.truncated));
    t.store.saveWorkingContext(t.codex, current.id, 0, { decisions: [], currentEditor: "codex", artifacts: [], observedState: [],
      unresolved: [], nextStep: "Finish the document" });
    const boundary = (t.server as unknown as ToolServer)._registeredTools.m9r_agents.handler;
    assert.match(JSON.stringify(await boundary({ token: t.codex, activeWindowMinutes: 10 })), /Finish the document/);
    (await t.store.addTask({ from: "codex", to: "claude", goal: "One new sent note", origin: "agent_initiated",
      standingRuleApplies: true, fromSession: "x1", targetSession: "c1", replyToTaskId: owner.id, idempotencyKey: "boundary-note" }));
    assert.doesNotMatch(JSON.stringify(await boundary({ token: t.codex, activeWindowMinutes: 10 })), /Updated durable working context|One new sent note/,
      "changing recent history alone does not repeat checkpoints or duplicate the sender's message at every tool boundary");
    assert.equal(t.store.getTask(owner.id)?.resultSummary, undefined, "reading history never changes completion");
  } finally { t.done(); }
});

test("desktop stage MCP tools default to the current owner desktop", async () => {
  const t = await setup();
  try {
    const tools = (t.server as unknown as ToolServer)._registeredTools;
    for (const name of ["m9r_stage_prepare", "m9r_stage_action", "m9r_stage_app"]) {
      const shape = (tools[name]?.inputSchema as { shape?: Record<string, { parse(value: unknown): unknown }> } | undefined)?.shape;
      assert.equal(shape?.mode?.parse(undefined), name === "m9r_stage_prepare" ? "owner-preview" : undefined);
      assert.match(tools[name]?.description ?? "", /owner-preview/);
    }
  } finally { t.done(); }
});

test("existing-window intent is explicit and scoped to the selected app", async () => {
  const calls: Array<{ mode: string; selectExisting?: boolean }> = [];
  const t = await setup({ web: { taskStageApp: async (_token, _taskId, _appId, mode, _operationId, options) => {
    calls.push({ mode: mode ?? "owner-preview", selectExisting: options?.selectExisting });
    return { ok: true };
  } } });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Go to Chrome, the already open window and then go to YouTube. Then open Calculator and calculate 33 times 33 plus 101.",
      origin: "human_typed", idempotencyKey: "existing-browser-target" })).task;
    await t.store.markDelivered([work.id], "x1");
    const handler = (t.server as unknown as ToolServer)._registeredTools.m9r_stage_app.handler;
    const ordinaryLaunch = await handler({ token: t.codex, taskId: work.id, operation: "launch", appId: "chrome" }, { requestId: 151 });
    assert.equal(ordinaryLaunch.isError, false, "task wording does not silently infer a hard existing-window constraint");
    assert.deepEqual(calls, [{ mode: "owner-preview", selectExisting: undefined }]);
    await handler({ token: t.codex, taskId: work.id, operation: "launch", appId: "chrome", existingTargetIntent: "require-existing" }, { requestId: 154 });
    assert.deepEqual(calls.at(-1), { mode: "owner-preview", selectExisting: true }, "explicit intent binds the same appId passed in this request");
    await handler({ token: t.codex, taskId: work.id, operation: "select", appId: "chrome" }, { requestId: 152 });
    await handler({ token: t.codex, taskId: work.id, operation: "select", mode: "background", appId: "chrome" }, { requestId: 153 });
    assert.deepEqual(calls.slice(-2), [{ mode: "owner-preview", selectExisting: true }, { mode: "background", selectExisting: true }],
      "both modes preserve the attach-only request across the MCP boundary");
    const calculator = await handler({ token: t.codex, taskId: work.id, operation: "launch", appId: "calculator" }, { requestId: 155 });
    assert.equal(calculator.isError, false);
    assert.deepEqual(calls.at(-1), { mode: "owner-preview", selectExisting: undefined }, "Chrome intent does not leak to the later Calculator target");
  } finally { t.done(); }
});

test("stage app returns a compact selection receipt and omits its redundant serialized screenshot", async () => {
  const t = await setup({ web: { taskStageApp: async () => ({ ok: true, result: {
    name: "codex-stage", taskId: "T1", appId: "calculator", running: true, reused: true,
    foregroundConfirmed: true, view: "app", capture: { dataUrl: `data:image/png;base64,${"x".repeat(400_000)}`, width: 1920, height: 1080 },
  } }) } });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Use Calculator", origin: "human_typed", idempotencyKey: "compact-stage-app" })).task;
    await t.store.markDelivered([work.id], "x1");
    const handler = (t.server as unknown as ToolServer)._registeredTools.m9r_stage_app.handler;
    const response = JSON.parse((await handler({ token: t.codex, taskId: work.id, operation: "select", appId: "calculator" }, { requestId: 154 })).content[0]!.text) as Record<string, unknown>;
    assert.equal(response.captureOmitted, true);
    assert.equal(response.observationRequired, true);
    assert.doesNotMatch(JSON.stringify(response), /data:image|base64/);
    assert.ok(JSON.stringify(response).length < 2_000);
    assert.deepEqual(response.result, { name: "codex-stage", taskId: "T1", appId: "calculator", running: true,
      reused: true, foregroundConfirmed: true, view: "app" });
  } finally { t.done(); }
});

test("Section 6-5: a launch that carries no capture still says to observe next", async () => {
  const t = await setup({ web: { taskStageApp: async () => ({ ok: true, result: { name: "s", taskId: "T1", appId: "chrome", running: true, foregroundConfirmed: true, view: "app", appWindowHandle, mode: "owner-preview" } }) } });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Use Chrome", origin: "human_typed", idempotencyKey: "launch-next-step" })).task;
    await t.store.markDelivered([work.id], "x1");
    const response = JSON.parse((await (t.server as unknown as ToolServer)._registeredTools.m9r_stage_app!.handler({ token: t.codex, taskId: work.id, operation: "launch", appId: "chrome" }, { requestId: 9 })).content[0]!.text);
    assert.equal(response.observationRequired, true);
    assert.match(response.nextStep, /appWindowHandle and mode to observe/);
  } finally { t.done(); }
});

test("public stage-action schema exposes popup capture and native filename editing without enabling popup structure routing", async () => {
  const t = await setup();
  try {
    const tools = (t.server as unknown as ToolServer)._registeredTools;
    const action = (tools["m9r_stage_action"]?.inputSchema as { shape?: { action?: { parse(value: unknown): unknown } } } | undefined)?.shape?.action;
    assert.ok(action);
    assert.deepEqual(action.parse({ kind: "capture", view: "popup" }), { kind: "capture", view: "popup" });
    assert.deepEqual(action.parse({ kind: "click", view: "popup", x: 45, y: 20 }), { kind: "click", view: "popup", x: 45, y: 20 });
    assert.deepEqual(action.parse({ kind: "type", view: "popup", mode: "replace", x: 70, y: 22, text: "M9R-demo-smoke.txt" }),
      { kind: "type", view: "popup", mode: "replace", x: 70, y: 22, text: "M9R-demo-smoke.txt" });
    assert.deepEqual(action.parse({ kind: "press_key", view: "popup", key: "Enter" }), { kind: "press_key", view: "popup", key: "Enter" });
    assert.throws(() => action.parse({ kind: "read_structure", view: "popup" }));
    assert.match(tools["m9r_stage_action"]?.description ?? "", /view=popup[\s\S]*modal dialog[\s\S]*popup-local coordinates/);
    assert.match(tools["m9r_stage_action"]?.description ?? "", /prefer current tree actions[\s\S]*semantic UIA and WM_CHAR routes run in the background first/);
    assert.match(tools["m9r_stage_action"]?.description ?? "", /approval applies to the same task and target until owner input, mode, task, or session changes/);
    assert.match(tools["m9r_stage_action"]?.description ?? "", /Explicit background mode never falls back to physical input or activates a window/);
    assert.match(tools["m9r_stage_action"]?.description ?? "", /Save As dialog must already be open[\s\S]*Ctrl\+Shift\+S/);
  } finally { t.done(); }
});

test("T808/T809: save_as accepts destinationPath with no view, and kind:key is press_key, without loosening anything else", async () => {
  const sent: unknown[] = [];
  const t = await setup({ web: { taskStageAction: async (_token, _task, action) => { sent.push(action); return { ok: true, result: { actionExecuted: true } }; } } });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Save in Notepad", origin: "human_typed", idempotencyKey: "save-as-alias" })).task;
    await t.store.markDelivered([work.id], "x1");
    const tool = (t.server as unknown as ToolServer)._registeredTools["m9r_stage_action"]!;
    const schema = (tool.inputSchema as { shape?: { action?: { parse(value: unknown): unknown; safeParse(value: unknown): { success: boolean } } } }).shape!.action!;
    const path = "C:\\tmp\\m9r-live-test01.txt";
    const run = async (action: unknown) => tool.handler({ token: t.codex, taskId: work.id, appWindowHandle, operationId: `alias-${sent.length}`, action: schema.parse(action) });
    await run({ kind: "save_as", destinationPath: path });
    await run({ kind: "save_as", path });
    await run({ view: "app", kind: "key", key: "ENTER" });
    assert.deepEqual(sent, [{ kind: "save_as", view: "app", path }, { kind: "save_as", view: "app", path }, { kind: "press_key", view: "app", key: "ENTER" }]);
    for (const bad of [{ kind: "save_as", path, destinationPath: "C:\\tmp\\other.txt" }, { kind: "save_as" }, { kind: "save_as", view: "desktop", path }])
      assert.equal(schema.safeParse(bad).success, false, JSON.stringify(bad));
  } finally { t.done(); }
});

test("Section 6-5: m9r_stage_action answers with the numbered list, not the 40-60 KB element array, and its numbers work in the next call", async () => {
  const label = (index: number) => `Inbox message number ${index} from a sender with an ordinary length subject line`;
  let generation = 0; let status = "complete"; let outcome: Record<string, unknown> = { status: "unverified" };
  const sent: Array<Record<string, unknown>> = [];
  const structure = () => { generation += 1; return { status, windowRef: "w", capturedAt: new Date().toISOString(), screenRect: { x: 0, y: 0, width: 1200, height: 9000 },
    elements: Array.from({ length: 167 }, (_, index) => ({ ref: `uia:${index}-g${generation}`, stableIdentity: index.toString(16).padStart(64, "0"), depth: 3, role: "Button", label: label(index),
      labelSource: "uia-name", enabled: true, focused: false, actions: ["invoke"], rect: { x: 4, y: index * 50, width: 900, height: 40 } })) }; };
  const t = await setup({ web: { prepareTaskStage: async () => ({ ok: true }), taskStageAction: async (_token, _task, raw) => {
    const action = raw as Record<string, unknown>; sent.push(action);
    if (action.kind === "read_structure") return { ok: true, result: structure() };
    const pixels = status === "complete" ? "" : "data:image/png;base64,eA==";
    return { ok: true, result: { actionExecuted: true, mutationRevision: sent.length, outcome, operationReceipt: { status: "applied" },
      capture: { dataUrl: pixels, width: pixels ? 1200 : 0, height: pixels ? 900 : 0, capturedAt: new Date().toISOString(), structure: structure() } } };
  } } });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Read my mail", origin: "human_typed", idempotencyKey: "stage-action-compact" })).task;
    await t.store.markDelivered([work.id], "x1");
    const tools = (t.server as unknown as ToolServer)._registeredTools; let step = 0;
    const stage = async (action: Record<string, unknown>) => {
      const reply = await tools.m9r_stage_action!.handler({ token: t.codex, taskId: work.id, mode: "owner-preview", appWindowHandle, operationId: `compact-${++step}`, action: { view: "app", ...action } });
      return { text: reply.content[0]!.text, body: JSON.parse(reply.content[0]!.text), images: reply.content.filter((block) => block.type === "image").length };
    };
    const seen = JSON.parse(await t.call("m9r_computer_observe", { token: t.codex, taskId: work.id, target: "app-window", mode: "owner-preview", appWindowHandle }));
    const numberFor = (tree: string, index: number) => tree.split("\n").find((line) => line.includes(`"${label(index)}"`) || line.includes(label(index)))!.trim().split(".")[0]!;
    const before = sent.length;
    const clicked = await stage({ kind: "click_element", ref: numberFor(seen.observation.numberedTree, 7) });
    assert.equal(sent.length - before, 1, "one broker call: no follow-up read or screenshot");
    assert.match(String(sent.at(-1)!.ref), /^uia:7-g/);
    assert.ok(!clicked.text.includes('"elements"') && !clicked.text.includes("stableIdentity"), clicked.text.slice(0, 600));
    assert.ok(clicked.text.length < 24_000, `${clicked.text.length} bytes`);
    assert.equal(clicked.images, 0);
    assert.equal(clicked.body.result.operationReceipt.status, "applied", "the receipt and outcome are untouched");
    const { target, observation } = clicked.body;
    assert.equal(target.targetId, seen.target.targetId, "the same window keeps one target across both tools");
    await stage({ kind: "click_element", ref: numberFor(observation.numberedTree, 9) });
    assert.match(String(sent.at(-1)!.ref), /^uia:9-g/, "a number from the stage_action answer drives the next stage_action");
    const read = await stage({ kind: "read_structure" });
    assert.ok(!read.text.includes('"elements"'), "read_structure uses the same list");
    const next = JSON.parse(await t.call("m9r_computer_action", { token: t.codex, action: { kind: "click", operationId: "after-stage", targetId: read.body.target.targetId,
      targetRevision: read.body.target.revision, locator: { kind: "element", ref: numberFor(read.body.observation.numberedTree, 11), snapshotId: read.body.target.revision } } }));
    assert.equal(next.result.dispatchStatus, "dispatched", JSON.stringify(next.result));
    assert.match(String(sent.at(-1)!.ref), /^uia:11-g/, "and drives m9r_computer_action without another observe");
    status = "partial";
    const frame=await stage({kind:"capture"});
    assert.equal(frame.images,1);
    const point=JSON.parse(await t.call("m9r_computer_action",{token:t.codex,action:{kind:"click",operationId:"t1120-click-latest",
      targetId:frame.body.target.targetId,targetRevision:frame.body.target.revision,locator:{kind:"point",x:450,y:775,coordinateSpace:"target-local"}}}));
    assert.equal(point.result.dispatchStatus,"dispatched",JSON.stringify(point.result.error));
    assert.equal(sent.at(-1)?.kind,"click");
    outcome = { status: "confirmed", valueConfirmed: true };
    assert.equal((await stage({ kind: "replace_element", ref: "uia:1-g1", text: "x" })).images, 0, "an edit Windows read back as exact needs no picture of a half-loaded page");
  } finally { t.done(); }
});

test("desktop stage input derives a private one-shot receipt ID from the MCP request identity", async () => {
  let receivedOperationId = "";
  const web: WebBrokerClient = {
    taskStageAction: async (_token, _taskId, _action, _mode, operationId) => {
      receivedOperationId = operationId ?? "";
      return { ok: true, result: { operationReceipt: { status: "applied" }, actionExecuted: true } };
    },
  };
  const t = await setup({ web });
  try {
    const handler = (t.server as unknown as ToolServer)._registeredTools["m9r_stage_action"]!.handler as (
      args: unknown,
      extra: { requestId: string | number },
    ) => Promise<{ content: Array<{ type: string; text: string }> }>;
    const result = await handler({ token: t.codex, taskId: "T1", action: { kind: "cursor", x: 2, y: 3 } }, { requestId: 17 });
    assert.match(receivedOperationId, /^[a-f0-9]{64}$/);
    assert.match(result.content[0]?.text ?? "", /"status":"applied"/);
    await handler({ token: t.codex, taskId: "T1", operationId: "task1-click1", action: { kind: "cursor", x: 2, y: 3 } }, { requestId: 18 });
    assert.equal(receivedOperationId, "task1-click1", "an explicit operation identity survives a new MCP request");
  } finally { t.done(); }
});

test("stage press_key with modifiers dispatches the same exact-window hotkey contract", async () => {
  const actions: unknown[] = [];
  const t = await setup({ web: { taskStageAction: async (_token, _taskId, action) => { actions.push(action); return { ok: true }; } } });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Open file", origin: "human_typed", idempotencyKey: "key-alias" })).task;
    await t.store.markDelivered([work.id], "x1");
    const args = { token: t.codex, taskId: work.id, appWindowHandle, operationId: "open-key", action: { kind: "press_key", key: "o", modifiers: ["Control"], view: "app" } };
    const schema = (t.server as unknown as ToolServer)._registeredTools.m9r_stage_action.inputSchema as { safeParse(value: unknown): { success: boolean } };
    assert.equal(schema.safeParse(args).success, true, "the public schema accepts the rehearsal's modifier syntax");
    await t.call("m9r_stage_action", args);
    assert.deepEqual(actions, [{ kind: "hotkey", keys: ["Ctrl", "o"], view: "app" }]);
  } finally { t.done(); }
});

test("app structure reads request a tree first and retain popup and explicit pixel evidence", async () => {
  const calls: unknown[] = [];
  const t = await setup({ web: { taskStageAction: async (_token, _taskId, action) => {
    calls.push(action);
    return { ok: true, result: { status: "complete", elements: [] } };
  } } });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Inspect", origin: "human_typed", idempotencyKey: "tree-choice" })).task;
    await t.store.markDelivered([work.id], "x1");
    const action = { kind: "read_structure", view: "app" };
    const args = { token: t.codex, taskId: work.id, appWindowHandle, action, operationId: "tree-choice" };
    await t.call("m9r_stage_action", args);
    await t.call("m9r_stage_action", { ...args, includeScreenshot: true });
    assert.deepEqual(calls, [{ ...action, preferStructureOnly: true, preservePopupEvidence: true }, action]);
  } finally { t.done(); }
});

test("legacy stage images are optional without suppressing error recovery evidence", async () => {
  let ok = true;
  const t = await setup({ web: { taskStageAction: async () => ({ ok, result: { capture: { dataUrl: "data:image/png;base64,eA==", width: 10, height: 10,
    ownedPopups: [{ dataUrl: "data:image/png;base64,eQ==" }] } } }) } });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Inspect controls", origin: "human_typed", idempotencyKey: "image-choice" })).task;
    await t.store.markDelivered([work.id], "x1");
    const handler = (t.server as unknown as ToolServer)._registeredTools.m9r_stage_action.handler;
    const args = { token: t.codex, taskId: work.id, appWindowHandle, action: { kind: "read_structure", view: "app" }, operationId: "image-choice" };
    assert.equal((await handler(args)).content.filter(block => block.type === "image").length, 2);
    const compact = await handler({ ...args, includeScreenshot: false });
    assert.equal(compact.content.some(block => block.type === "image"), false);
    assert.match(compact.content[0].text, /not-requested/);
    ok = false;
    assert.equal((await handler({ ...args, includeScreenshot: false })).content.filter(block => block.type === "image").length, 2);
  } finally { t.done(); }
});

test("native stage actions leave surface-scoped revision tracking to the owner broker", async () => {
  const receivedRevisions: Array<number | undefined> = [];
  let nextRevision = 0;
  const web: WebBrokerClient = {
    taskStageAction: async (_token, _taskId, _action, _mode, _operationId, expectedMutationRevision) => {
      receivedRevisions.push(expectedMutationRevision);
      nextRevision += 1;
      return { ok: true, result: { actionExecuted: true, mutationRevision: nextRevision } };
    },
  };
  const t = await setup({ web });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Click the button", origin: "human_typed", idempotencyKey: "stage-revision" })).task;
    await t.store.markDelivered([work.id], "x1");
    const handler = (t.server as unknown as ToolServer)._registeredTools["m9r_stage_action"]!.handler as (
      args: unknown, extra: { requestId: string | number }) => Promise<{ content: Array<{ type: string; text: string }> }>;
    // A first action on a session's stage has nothing to compare against yet.
    await handler({ token: t.codex, taskId: work.id, appWindowHandle, operationId: "stage-rev-1", action: { kind: "capture", view: "app" } }, { requestId: 1 });
    assert.equal(receivedRevisions[0], undefined, "the first action on a fresh stage has no prior observation to carry forward");
    // The owner broker keys observations by the actual mutation surface. This
    // MCP session must not assign one surface's revision to another surface.
    await handler({ token: t.codex, taskId: work.id, operationId: "stage-rev-2", action: { kind: "capture", view: "desktop" } }, { requestId: 2 });
    assert.equal(receivedRevisions[1], undefined, "a prior app revision must not be sent as a desktop revision");
    await handler({ token: t.codex, taskId: work.id, operationId: "stage-rev-3", action: { kind: "cursor", x: 3, y: 3 } }, { requestId: 3 });
    assert.equal(receivedRevisions[2], undefined, "the broker owns the native surface ledger");
  } finally { t.done(); }
});

test("an app observation requests capture only once when the broker returns no pixels", async () => {
  const actions: string[] = [];
  const t = await setup({ web: {
    prepareTaskStage: async () => ({ ok: true, stage: { mode: "background" } }),
    taskStageAction: async (_token, _task, action) => {
      const { kind } = action as { kind: string };
      actions.push(kind);
      if (kind === "read_structure") return { ok: false, error: "Structure unavailable" };
      return { ok: true, result: {} };
    },
  } });
  try {
    const task = (await t.store.addTask({ from: "you", to: "codex", goal: "Observe the app", origin: "human_typed", idempotencyKey: "single-capture" })).task;
    await t.store.markDelivered([task.id], "x1");
    await t.call("m9r_computer_observe", { token: t.codex, taskId: task.id, target: "app-window", appWindowHandle });
    assert.deepEqual(actions, ["read_structure", "capture"]);
  } finally { t.done(); }
});

test("public app observation and append reuse an explicitly attached background target after a refusal", async () => {
  const calls: Array<[string, string | undefined]> = [];
  const t = await setup({ web: {
    taskStageApp: async (_token, _task, app, mode) => {
      calls.push([app ?? "", mode]);
      return { ok: true, result: { appWindowHandle, mode } };
    },
    prepareTaskStage: async (_token, _task, mode) => {
      calls.push(["prepare", mode]);
      return { ok: true, stage: { mode: "background" } };
    },
    taskStageAction: async (_token, _task, action, mode) => {
      const { kind } = action as { kind: string };
      calls.push([kind, mode]);
      if (kind === "read_structure") return { ok: true, result: { status: "complete", capturedAt: new Date().toISOString(),
        elements: [{ ref: "uia:notepad-editor", role: "edit", label: "Editor", enabled: true,
          actions: ["readValue", "setValue"], rect: { x: 1, y: 2, width: 100, height: 100 } }] } };
      if (kind === "press_key") return { ok: false, error: "No safe background route" };
      assert.equal((action as { ref?: string }).ref, "uia:notepad-editor");
      return { ok: true, result: { outcome: { status: "confirmed" } } };
    },
  } });
  try {
    const task = (await t.store.addTask({ from: "you", to: "codex", goal: "Append to Notepad", origin: "human_typed", idempotencyKey: "notepad-routing" })).task;
    await t.store.markDelivered([task.id], "x1");
    const scope = { token: t.codex, taskId: task.id };
    const attached = JSON.parse(await t.call("m9r_stage_app", { ...scope, operation: "launch", appId: "notepad", mode: "background", operationId: "attach" })).result;
    assert.equal(attached.appWindowHandle, appWindowHandle);
    const target = { appWindowHandle: attached.appWindowHandle, mode: attached.mode };
    assert.match(await t.call("m9r_stage_action", { ...scope, ...target, operationId: "refused",
      action: { kind: "press_key", view: "app", key: "Enter" } }), /No safe background route/);
    const observed = JSON.parse(await t.call("m9r_computer_observe", { ...scope, ...target, target: "app-window" }));
    const ref = "1"; // Section 6-2: the production observation is a numbered list; "1" is the first listed control
    await t.call("m9r_stage_action", { ...scope, ...target, operationId: "append", action: { kind: "append_element", view: "app", ref, text: "New line", separator: "newline" } });
    assert.deepEqual(calls, [["notepad", "background"], ["press_key", "background"],
      ["read_structure", "background"], ["append_element", "background"]]);
  } finally { t.done(); }
});

test("structured observation refs work in stage actions without losing native identity or the observed mutation fence", async () => {
  const sent: Array<{ action: unknown; revision: number | undefined }> = [];
  const t = await setup({ web: {
    prepareTaskStage: async () => ({ ok: true }),
    taskStageAction: async (_token, _taskId, action, _mode, _operationId, revision) => {
      if ((action as { kind: string }).kind === "read_structure") return { ok: true, result: { status: "complete", capturedAt: new Date().toISOString(), mutationRevision: 7,
        elements: [{ ref: "uia:note-editor", role: "edit", label: "Note Editor", enabled: true,
          actions: ["click"], rect: { x: 1, y: 2, width: 100, height: 100 } }] } };
      sent.push({ action, revision });
      return { ok: true, result: { mutationRevision: 8 } };
    },
  } });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Edit the note", origin: "human_typed", idempotencyKey: "mapped-ref" })).task;
    await t.store.markDelivered([work.id], "x1");
    const observe = async () => JSON.parse(await t.call("m9r_computer_observe", { token: t.codex, taskId: work.id, target: "app-window", appWindowHandle }));
    const first = await observe();
    assert.ok(first.observation, JSON.stringify(first));
    const ref = "1";
    assert.match(ref, /^\d+$/, "production observations hand out short numbers (Section 6-2)");
    const act = (token = t.codex, controlRef = ref, taskId = work.id, mode = "owner-preview") => t.call("m9r_stage_action", {
      token, taskId, mode, appWindowHandle, operationId: `mapped-${sent.length}`, action: {
        kind: "click_element", view: "app", ref: controlRef, expectedRole: "edit", expectedLabel: "Note Editor",
      },
    });
    await act();
    assert.deepEqual(sent[0], { action: { kind: "click_element", view: "app", ref: "uia:note-editor",
      expectedRole: "edit", expectedLabel: "Note Editor" }, revision: 7 });
    // A stage response must not silently upgrade an older observation's fence.
    await act();
    assert.equal(sent[1].revision, 7);
    await assert.rejects(act(t.claude), /structured control reference/);
    await assert.rejects(act(t.codex, ref, work.id, "background"), /structured control reference/);
    const refreshed = await observe();
    await assert.rejects(act(), /structured control reference/);
    assert.equal(sent.length, 2, "foreign, wrong-mode, and superseded refs never reach dispatch");
    await act(t.codex, "uia:legacy-control");
    assert.equal((sent[2].action as { ref: string }).ref, "uia:legacy-control", "native stage refs remain supported");
    const freshRef = String(refreshed.observation.numberedTree).split(".")[0]!;
    for (const action of [
      { kind: "replace_element", text: "Updated note" },
      { kind: "scroll_element", direction: "down" },
    ]) {
      await t.call("m9r_stage_action", { token: t.codex, taskId: work.id, mode: "owner-preview",
        appWindowHandle, operationId: `mapped-${sent.length}`, action: { ...action, view: "app", ref: freshRef } });
      assert.equal((sent.at(-1)!.action as { ref: string }).ref, "uia:note-editor");
      assert.equal(sent.at(-1)!.revision, 7);
    }
    const next = (await t.store.addTask({ from: "you", to: "codex", goal: "Different work", origin: "human_typed", idempotencyKey: "other-ref-task" })).task;
    await t.store.markDelivered([next.id], "x1");
    await assert.rejects(act(t.codex, freshRef, next.id), /structured control reference/);
    assert.equal(sent.length, 5, "a control from another task must not dispatch");
  } finally { t.done(); }
});

test("fresh visual control references click their observed bounds without inventing a native token", async () => {
  const sent: unknown[] = [];
  const t = await setup({ web: { prepareTaskStage: async () => ({ ok: true }), taskStageAction: async (_token, _taskId, action) => {
    if ((action as { kind: string }).kind === "capture") return { ok: true, result: { mutationRevision: 4, capture: { captureId: "visual-frame-1",
      dataUrl: "data:image/png;base64,eA==", capturedAt: new Date().toISOString(), width: 300, height: 200,
      controls: [{ label: "Resize and skew", role: "button", rect: { x: 20, y: 30, width: 40, height: 20 } }] } } };
    sent.push(action); return { ok: true };
  } } });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Resize canvas", origin: "human_typed", idempotencyKey: "visual-ref" })).task;
    await t.store.markDelivered([work.id], "x1");
    const observed = JSON.parse(await t.call("m9r_computer_observe", { token: t.codex, taskId: work.id, target: "app-window", appWindowHandle, representation: "visual" }));
    const ref = observed.observation.controls[0].ref;
    const args = { token: t.codex, taskId: work.id, mode: "owner-preview", appWindowHandle, action: { kind: "click_element", view: "app", ref,
      expectedRole: "button", expectedLabel: "Resize and skew", confirmFocusForeground: true }, operationId: "resize-visual" };
    await t.call("m9r_stage_action", args);
    assert.deepEqual(sent, [{ kind: "click", view: "app", x: 40, y: 40, visualFrameId: "visual-frame-1", confirmFocusForeground: true }]);
    await assert.rejects(t.call("m9r_stage_action", { ...args, action: { ...args.action, expectedLabel: "Different control" } }), /structured control reference/);
    await assert.rejects(t.call("m9r_stage_action", { ...args, action: { kind: "replace_element", view: "app", ref, text: "No native field" } }), /structured control reference/);
    assert.equal(sent.length, 1);
  } finally { t.done(); }
});

test("a paused task ID resolves only to its exact active successor", async () => {
  let receivedTaskId = "";
  const web: WebBrokerClient = {
    taskStageAction: async (_token, taskId) => { receivedTaskId = taskId; return { ok: true, result: { actionExecuted: true } }; },
  };
  const t = await setup({ web });
  try {
    const first = (await t.store.addTask({ from: "you", to: "codex", goal: "Click Send", origin: "human_typed", idempotencyKey: "paused-a" })).task;
    await t.store.markDelivered([first.id], "x1");
    await t.store.pauseTask(first.id);
    const unrelated = (await t.store.addTask({ from: "you", to: "codex", goal: "Open Calculator", origin: "human_typed", idempotencyKey: "paused-unrelated" })).task;
    await t.store.markDelivered([unrelated.id], "x1");
    const action = { token: t.codex, taskId: first.id, action: { kind: "cursor", x: 2, y: 3 } };
    await assert.rejects(t.call("m9r_stage_action", action), /no exact active successor/);
    assert.equal(receivedTaskId, "");
    const next = (await t.store.addTask({ from: "you", to: "codex", goal: "Do the send task now", origin: "human_typed", idempotencyKey: "paused-b" })).task;
    assert.equal((await t.store.prepareLogicalTaskContext(next.id, first.id, true))?.logicalContext?.workId, first.id);
    await t.store.markDelivered([next.id], "x1");
    const handler = (t.server as unknown as ToolServer)._registeredTools["m9r_stage_action"]!.handler as (
      args: unknown, extra: { requestId: string | number }) => Promise<unknown>;
    await handler(action, { requestId: 1 });
    assert.equal(receivedTaskId, next.id);
  } finally { t.done(); }
});

test("a serial provider session reports the newest delivered result when an older turn was abandoned", async () => {
  const t = await setup();
  try {
    const first = (await t.store.addTask({ from: "you", to: "codex", goal: "Old turn", origin: "human_typed", idempotencyKey: "abandoned-turn", targetSession: "x1" })).task;
    await t.store.markDelivered([first.id], "x1");
    const latest = (await t.store.addTask({ from: "you", to: "codex", goal: "Current turn", origin: "human_typed", idempotencyKey: "current-turn", targetSession: "x1" })).task;
    await t.store.markDelivered([latest.id], "x1");
    assert.match(await t.call("m9r_result", { token: t.codex, summary: "Current work is complete", completion: { status: "completed", remainingWork: [] } }), /Recorded result/);
    assert.equal(t.store.getTask(latest.id)?.resultSummary, "Current work is complete");
    assert.equal(t.store.getTask(first.id)?.resultSummary, undefined);
  } finally { t.done(); }
});

test("result routing uses delivery order when two tasks share a millisecond timestamp", async () => {
  const deliveredAt = new Date();
  // Exercise delivery in and out of creation order to rule out using task IDs as a proxy.
  for (const reverse of [false, true]) {
    const t = await setup({ now: () => deliveredAt });
    try {
      const first = (await t.store.addTask({ from: "you", to: "codex", goal: "First task created", origin: "human_typed", idempotencyKey: "same-ms-first", targetSession: "x1" })).task;
      const second = (await t.store.addTask({ from: "you", to: "codex", goal: "Second task created", origin: "human_typed", idempotencyKey: "same-ms-second", targetSession: "x1" })).task;
      const [earlier, later] = reverse ? [second.id, first.id] : [first.id, second.id];
      await t.store.markDelivered([earlier, later], "x1");
      assert.equal(t.store.getTask(earlier)?.deliveredAt, deliveredAt.toISOString());
      assert.equal(t.store.getTask(later)?.deliveredAt, deliveredAt.toISOString());
      assert.match(await t.call("m9r_result", { token: t.codex, summary: "Current work is complete", completion: { status: "completed", remainingWork: [] } }), /Recorded result/);
      assert.equal(t.store.getTask(later)?.resultSummary, "Current work is complete");
      assert.equal(t.store.getTask(earlier)?.resultSummary, undefined);
    } finally { t.done(); }
  }
});

test("m9r_result nudges toward m9r_memory only on a genuine completion, not on incomplete work", async () => {
  const t = await setup();
  try {
    const incomplete = (await t.store.addTask({ from: "you", to: "codex", goal: "Blocked work", origin: "human_typed", idempotencyKey: "incomplete-nudge", targetSession: "x1" })).task;
    await t.store.markDelivered([incomplete.id], "x1");
    const incompleteReply = await t.call("m9r_result", { token: t.codex, taskId: incomplete.id, summary: "Blocked on an owner decision.", completion: { status: "incomplete", remainingWork: ["needs owner input"] } });
    assert.doesNotMatch(incompleteReply, /m9r_memory/);

    const completed = (await t.store.addTask({ from: "you", to: "codex", goal: "Finished work", origin: "human_typed", idempotencyKey: "completed-nudge", targetSession: "x1" })).task;
    await t.store.markDelivered([completed.id], "x1");
    const completedReply = await t.call("m9r_result", { token: t.codex, taskId: completed.id, summary: "Done.", completion: { status: "completed", remainingWork: [] } });
    assert.match(completedReply, /m9r_memory/);
  } finally { t.done(); }
});

test("m9r_result automatically logs a handoff when a task from another AGENT completes, never for a human-sent task", async () => {
  const t = await setup();
  try {
    const fromPeer = (await t.store.addTask({ from: "claude", to: "codex", goal: "Hand off review", origin: "agent_initiated", idempotencyKey: "auto-handoff-1", targetSession: "x1" })).task;
    await t.store.markDelivered([fromPeer.id], "x1");
    await t.call("m9r_result", { token: t.codex, taskId: fromPeer.id, summary: "Reviewed and merged.", completion: { status: "completed", remainingWork: [] } });

    const summary = await t.call("m9r_memory", { token: t.codex, action: "relationship", with: "claude" });
    assert.match(summary, /handoffs: 1, corrections: 0, praise: 0, friction: 0/);

    const fromHuman = (await t.store.addTask({ from: "you", to: "codex", goal: "Human task", origin: "human_typed", idempotencyKey: "auto-handoff-2", targetSession: "x1" })).task;
    await t.store.markDelivered([fromHuman.id], "x1");
    await t.call("m9r_result", { token: t.codex, taskId: fromHuman.id, summary: "Done.", completion: { status: "completed", remainingWork: [] } });
    const summaryAfterHuman = await t.call("m9r_memory", { token: t.codex, action: "relationship", with: "claude" });
    assert.match(summaryAfterHuman, /handoffs: 1, corrections: 0, praise: 0, friction: 0/, "a human-sent task is never logged as an inter-agent handoff");

    const incompletePeer = (await t.store.addTask({ from: "claude", to: "codex", goal: "Blocked review", origin: "agent_initiated", idempotencyKey: "auto-handoff-3", targetSession: "x1" })).task;
    await t.store.markDelivered([incompletePeer.id], "x1");
    await t.call("m9r_result", { token: t.codex, taskId: incompletePeer.id, summary: "Blocked.", completion: { status: "incomplete", remainingWork: ["needs input"] } });
    const summaryAfterIncomplete = await t.call("m9r_memory", { token: t.codex, action: "relationship", with: "claude" });
    assert.match(summaryAfterIncomplete, /handoffs: 1, corrections: 0, praise: 0, friction: 0/, "incomplete work is never logged as a handoff");
  } finally { t.done(); }
});

async function connectMcp(store: ReturnType<typeof createLocalStore>, name: string) {
  const server = createM9rMcpServer({ store });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name, version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, server };
}

function mcpText(result: unknown): string {
  if (typeof result !== "object" || result === null || !("content" in result) || !Array.isArray(result.content)) return "";
  return result.content.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null || !("type" in item) || item.type !== "text" || !("text" in item) || typeof item.text !== "string") return [];
    return [item.text];
  }).join("\n");
}

test("each inbox check shows only messages not seen before, then reports empty", async () => {
  const t = await setup();
  await t.call("m9r_send", { token: t.claude, to: "codex", goal: "first finding" });
  await t.call("m9r_send", { token: t.claude, to: "codex", goal: "second finding" });

  const first = await t.call("m9r_inbox", { token: t.codex });
  assert.match(first, /first finding/);
  assert.match(first, /second finding/);
  const continued = await t.call("m9r_inbox", { token: t.codex });
  assert.match(continued, /Inbox is empty for new messages/);
  assert.match(continued, /first finding/);
  assert.match(continued, /second finding/);

  await t.call("m9r_send", { token: t.claude, to: "codex", goal: "third finding" });
  const later = await t.call("m9r_inbox", { token: t.codex });
  assert.match(later, /third finding/);
  assert.doesNotMatch(later, /first finding|second finding/);
  t.done();
});

test("waitSeconds returns as soon as a message arrives instead of running out the clock", async () => {
  const t = await setup();
  const started = Date.now();
  const waiting = t.call("m9r_inbox", { token: t.codex, waitSeconds: 10 });
  setTimeout(() => void t.call("m9r_send", { token: t.claude, to: "codex", goal: "late finding" }), 300);
  const text = await waiting;
  assert.match(text, /late finding/);
  assert.ok(Date.now() - started < 3_000, "it did not wait the full ten seconds");
  t.done();
});

test("an exact task wait receives a structured reply without waiting for formal completion or claiming unrelated work", async () => {
  const t = await setup();
  const link = { conversationId: "economical-plan", senderAgentId: "agent-claude", recipientAgentId: "agent-codex", replyDepth: 0,
    kind: "delegate" as const, summary: "Choose the door color", messageId: "plan-request" };
  try {
    const sent = (await t.store.addTask({ from: "claude", to: "codex", goal: link.summary, origin: "agent_initiated", standingRuleApplies: true,
      fromSession: "c1", targetSession: "x1", idempotencyKey: "plan-request", a2a: link })).task;
    const reply = (await t.store.addTask({ from: "codex", to: "claude", goal: "I suggest a green door.", origin: "agent_initiated", standingRuleApplies: true,
      fromSession: "x1", targetSession: "c1", idempotencyKey: "plan-answer", a2a: { ...link, messageId: "plan-answer", replyToMessageId: link.messageId,
        senderAgentId: "agent-codex", recipientAgentId: "agent-claude", replyDepth: 1, summary: "I suggest a green door." } })).task;
    const unrelated = (await t.store.addTask({ from: "codex", to: "claude", goal: "Unrelated work must stay queued", origin: "agent_initiated", standingRuleApplies: true,
      fromSession: "x1", targetSession: "c1", idempotencyKey: "other-answer", a2a: { ...link, messageId: "other-answer", replyToMessageId: "some-other-message" } })).task;
    await t.store.setCursor("claude", "c1", 99);
    const answer = await t.call("m9r_inbox", { token: t.claude, taskId: sent.id, waitSeconds: 0 });
    assert.match(answer, /green door/);
    assert.doesNotMatch(answer, /Unrelated work/);
    assert.equal(t.store.getTask(reply.id)?.deliveredSession, "c1");
    assert.equal(t.store.getTask(unrelated.id)?.deliveredAt, undefined);
    assert.equal(t.store.getTask(sent.id)?.resultSummary, undefined, "a conversational answer does not fabricate task completion");
    assert.doesNotMatch(await t.call("m9r_inbox", { token: t.claude, taskId: sent.id, waitSeconds: 0 }), /green door/, "the exact reply is not redelivered");
  } finally { t.done(); }
});

test("a structured reply wakes an exact wait during an unfinished teammate task", async () => {
  const t = await setup();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const request = (await t.store.addTask({ from: "claude", to: "codex", goal: "Choose a color", origin: "agent_initiated", standingRuleApplies: true,
      fromSession: "c1", targetSession: "x1", idempotencyKey: "waiting-plan", a2a: { conversationId: "waiting-plan", messageId: "waiting-question",
        senderAgentId: "agent-claude", recipientAgentId: "agent-codex", kind: "delegate", replyDepth: 0, summary: "Choose a color" } })).task;
    const started = Date.now();
    const waiting = t.call("m9r_inbox", { token: t.claude, taskId: request.id, waitSeconds: 10 });
    timer = setTimeout(async () => (await t.store.addTask({ from: "codex", to: "claude", goal: "Let's use blue", origin: "agent_initiated", standingRuleApplies: true,
      fromSession: "x1", targetSession: "c1", idempotencyKey: "waiting-answer", a2a: { conversationId: "waiting-plan", messageId: "waiting-answer", replyToMessageId: "waiting-question",
        senderAgentId: "agent-codex", recipientAgentId: "agent-claude", kind: "edit-confirmation", replyDepth: 1, summary: "Let's use blue" } })), 300);
    assert.match(await waiting, /Let's use blue/);
    assert.ok(Date.now() - started < 3000, "returns on the answer instead of spending the full wait budget");
    assert.equal(t.store.getTask(request.id)?.resultSummary, undefined);
  } finally { if (timer) clearTimeout(timer); t.done(); }
});

test("an explicitly selected structured answer prevents a duplicate result reply and survives retry", async () => {
  let forwarded: string | undefined;
  const t = await setup({ web: { recordAgentTaskResult: async (token, id, summary, completion, handled, replyMessageId) => {
    forwarded = replyMessageId; return (await t.store.recordTaskResult(token, id, summary, completion, handled, replyMessageId));
  } } });
  try {
    const request = (await t.store.addTask({ from: "claude", to: "codex", goal: "Verify the value", origin: "agent_initiated", standingRuleApplies: true,
      fromSession: "c1", targetSession: "x1", idempotencyKey: "explicit-question", a2a: { conversationId: "explicit-answer", messageId: "explicit-question",
        senderAgentId: "agent-claude", recipientAgentId: "agent-codex", kind: "verification-request", replyDepth: 0, summary: "Verify the value" } })).task;
    await t.store.markDelivered([request.id], "x1");
    const reply = (await t.store.addTask({ from: "codex", to: "claude", goal: "The independently checked value is 42", origin: "agent_initiated", standingRuleApplies: true,
      fromSession: "x1", targetSession: "c1", idempotencyKey: "explicit-answer", a2a: { conversationId: "explicit-answer", messageId: "explicit-answer",
        replyToMessageId: "explicit-question", senderAgentId: "agent-codex", recipientAgentId: "agent-claude", kind: "edit-confirmation", replyDepth: 1, summary: "The independently checked value is 42" } })).task;
    const args = { token: t.codex, taskId: request.id, summary: "The check is complete", completion: { status: "completed", remainingWork: [] } };
    await assert.rejects(t.call("m9r_result", { ...args, replyMessageId: "wrong-message" }), /replyMessageId/);
    assert.equal(t.store.getTask(request.id)?.resultSummary, undefined, "invalid suppression cannot partially complete the request");
    assert.match(await t.call("m9r_result", { ...args, replyMessageId: "explicit-answer" }), new RegExp(`already sent a structured reply.*${reply.id}`));
    assert.equal(forwarded, "explicit-answer");
    await t.call("m9r_result", args);
    assert.equal(t.store.tasksFrom("codex").length, 1, "an omitted field on a same-result retry does not generate an automatic answer");
    assert.equal(t.store.getTask(request.id)?.resultReplyMessageId, "explicit-answer");
  } finally { t.done(); }
});

test("inbox honors millisecond waits and returns the latest board",async()=>{
  const t=await setup({web:{board:async()=>({worldVersion:7})} as WebBrokerClient});
  try {
    const start=performance.now();
    const reply=await t.call("m9r_inbox",{token:t.codex,waitMs:350});
    assert.ok(performance.now()-start>=340);
    assert.match(reply,/worldVersion.*7/);
  } finally {t.done();}
});

test("with nothing to deliver, waitSeconds waits about that long and then says the inbox is empty", async () => {
  const t = await setup();
  const started = Date.now();
  assert.equal(await t.call("m9r_inbox", { token: t.codex, waitSeconds: 1 }), "Inbox is empty.");
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 900 && elapsed < 3_000, `waited ${elapsed}ms`);
  t.done();
});

test("conversation delivery does not repeat the desktop guide needed by a new assignment", async () => {
  const t = await setup({ web: { prepareTaskStage: async () => ({ ok: true }) } });
  try {
    writeFileSync(join(t.store.root, "task-stage-policy.json"), JSON.stringify({ version: 1, handles: ["codex"] }));
    (await t.store.addTask({ from: "claude", to: "codex", goal: "Inspect the artifact", origin: "agent_initiated", standingRuleApplies: true,
      fromSession: "c1", targetSession: "x1", idempotencyKey: "new-assignment" }));
    assert.match(await t.call("m9r_inbox", { token: t.codex, waitSeconds: 0 }), /Desktop tools are available for task T1/);
    (await t.store.addTask({ from: "claude", to: "codex", goal: "The artifact is ready for your check", origin: "agent_initiated", standingRuleApplies: true,
      fromSession: "c1", targetSession: "x1", idempotencyKey: "review-ready", a2a: { conversationId: "review", messageId: "review-ready",
        senderAgentId: "agent-claude", recipientAgentId: "agent-codex", kind: "verification-request", replyDepth: 0, summary: "The artifact is ready for your check" } }));
    const context = await t.call("m9r_inbox", { token: t.codex, waitSeconds: 0 });
    assert.match(context, /artifact is ready/);
    assert.doesNotMatch(context, /Desktop tools are available for task|The normal mode is/);
  } finally { t.done(); }
});

test("an explicit inbox check shows a long message in full, while the automatic injection still clips it", async () => {
  const t = await setup();
  const long = `dates ${"x".repeat(1_500)} END`;
  await t.call("m9r_send", { token: t.claude, to: "codex", goal: long });

  const explicit = await t.call("m9r_inbox", { token: t.codex });
  assert.ok(explicit.includes("END"), "the whole message reached the agent");

  const automatic = renderInboxInjection(t.store.tasksFor("codex"), 0);
  assert.ok(!automatic.text.includes("END"), "the hook's own injection keeps its short cap");
  t.done();
});

test("one task is claimed by one provider session and another session cannot take or answer it", async () => {
  const t = await setup();
  const second = (await t.store.issueIdentity("codex", "codex", "x2")).token;
  await t.call("m9r_send", { token: t.claude, to: "codex", goal: "shared finding" });
  assert.match(await t.call("m9r_inbox", { token: t.codex }), /shared finding/);
  assert.equal(await t.call("m9r_inbox", { token: second }), "Inbox is empty.");
  await assert.rejects(t.call("m9r_result", { token: second, taskId: "T1", summary: "wrong session" }), /belongs to another session/);
  assert.match(await t.call("m9r_result", { token: t.codex, taskId: "T1", summary: "right session", completion: { status: "completed", remainingWork: [] } }), /Recorded result/);
  assert.equal(t.store.getTask("T1")?.resultSummary, "right session");
  t.done();
});

test("native reply wait is scoped to the sent task, rejects another session, and shows its result once", async () => {
  const t = await setup();
  try {
    const requested = (await t.store.addTask({
      from: "codex", to: "claude", goal: "Check the requested value.", origin: "agent_initiated",
      fromSession: "x1", targetSession: "c1", standingRuleApplies: true, idempotencyKey: "native-exact-reply-wait",
    })).task;
    const unrelated = (await t.store.addTask({
      from: "codex", to: "claude", goal: "Unrelated request.", origin: "agent_initiated",
      fromSession: "x1", targetSession: "c1", standingRuleApplies: true, idempotencyKey: "native-unrelated-reply-wait",
    })).task;
    await t.store.markDelivered([requested.id, unrelated.id], "c1");
    assert.equal((await t.store.recordTaskResult(t.claude, unrelated.id, "unrelated result", {
      status: "completed", remainingWork: [],
    })).ok, true);

    const pending = await t.call("m9r_inbox", { token: t.codex, taskId: requested.id });
    assert.match(pending, new RegExp(`${requested.id} to @claude: received; awaiting the teammate's reply`));
    assert.doesNotMatch(pending, /unrelated result/, "a task-scoped wait must not return another task's answer");

    const otherSession = (await t.store.issueIdentity("codex", "codex", "x2")).token;
    await assert.rejects(t.call("m9r_inbox", { token: otherSession, taskId: requested.id }), /not a teammate message sent by this exact session/);

    assert.equal((await t.store.recordTaskResult(t.claude, requested.id, "exact reply", {
      status: "completed", remainingWork: [],
    })).ok, true);
    const answer = await t.call("m9r_inbox", { token: t.codex, taskId: requested.id });
    assert.match(answer, /exact reply/);
    assert.doesNotMatch(answer, /unrelated result/);
    assert.ok(t.store.getTask(requested.id)?.resultShownAt, "the exact result is acknowledged only after retrieval");
    assert.equal(await t.call("m9r_inbox", { token: t.codex, taskId: requested.id }), "Inbox is empty.");
  } finally { t.done(); }
});
test("an agent result queues one reply for the exact requesting session and never loops", async () => {
  const t = await setup();
  try {
    const sent = (await t.store.addTask({
      from: "claude", to: "codex", goal: "Check the requested value.", origin: "agent_initiated",
      fromSession: "c1", standingRuleApplies: true, idempotencyKey: "a2a-result-roundtrip",
    })).task;
    await t.store.markDelivered([sent.id], "x1");

    const first = await t.call("m9r_result", {
      token: t.codex, taskId: sent.id, summary: "The displayed value is 42.",
      completion: { status: "completed", remainingWork: [] },
    });
    const reply = t.store.tasksFor("claude").find((task) => task.replyToTaskId === sent.id);
    assert.ok(reply, "recording a teammate result must create a durable reply task");
    assert.match(first, new RegExp(`queued reply ${reply.id}`));
    assert.equal(reply.from, "codex");
    assert.equal(reply.to, "claude");
    assert.equal(reply.fromSession, "x1");
    assert.equal(reply.targetSession, "c1", "reply must target the exact session that sent the request");
    assert.equal(reply.replyDepth, sent.replyDepth + 1);
    assert.equal(reply.approval, "approved");
    assert.match(reply.goal, /The displayed value is 42/);
    assert.equal(t.store.getTask(sent.id)?.answerPushedAt, undefined, "queueing is not proof the sender received the answer");

    const repeated = await t.call("m9r_result", {
      token: t.codex, taskId: sent.id, summary: "The displayed value is 42.",
      completion: { status: "completed", remainingWork: [] },
    });
    assert.match(repeated, new RegExp(`queued reply ${reply.id}`));
    assert.equal(t.store.tasksFor("claude").filter((task) => task.replyToTaskId === sent.id).length, 1,
      "an idempotent result retry must not create a duplicate reply");

    await t.store.markDelivered([reply.id], "c2");
    await t.store.markDelivered([reply.id]);
    assert.equal(t.store.getTask(reply.id)?.deliveredAt, undefined, "a pinned reply cannot be consumed without its exact receiving session");
    await t.store.markDelivered([reply.id], "c1");
    assert.ok(t.store.getTask(sent.id)?.answerPushedAt, "the original request records answer presentation only after target-session delivery");
    assert.equal(t.store.getTask(reply.id)?.deliveredSession, "c1");

    await t.store.markDelivered([reply.id], "c2");
    assert.equal(t.store.getTask(reply.id)?.deliveredSession, "c1", "another session cannot take the pinned reply");
    await t.call("m9r_result", {
      token: t.claude, taskId: reply.id, summary: "Received the teammate result.",
      completion: { status: "completed", remainingWork: [] },
    });
    assert.equal(t.store.tasksFor("codex").filter((task) => task.replyToTaskId === reply.id).length, 0,
      "a result task cannot recursively create another result task");
  } finally { t.done(); }
});

test("delegationParentFor authorizes from the most recent assignment instead of refusing when a session has leftover open work", async () => {
  // Requiring exactly one qualifying candidate meant a single leftover stale task (one the
  // session never explicitly closed out) silently blocked every new delegation from that
  // session, even with a fresh, clearly-current task also in flight. Confirmed live: Codex
  // had two open tasks (a stale one plus the fresh one from the exact turn in progress) and
  // its own teammate message sat pending with nothing to authorize it.
  const deliveredAt = new Date();
  const t = await setup({ now: () => deliveredAt });
  try {
    const stale = (await t.store.addTask({
      from: "claude", to: "codex", goal: "An earlier request codex never explicitly closed out.", origin: "agent_initiated",
      fromSession: "c1", standingRuleApplies: true, idempotencyKey: "delegation-parent-stale",
    })).task;
    await t.store.markDelivered([stale.id], "x1");

    const fresh = (await t.store.addTask({
      from: "claude", to: "codex", goal: "The current turn codex is actually working on.", origin: "agent_initiated",
      fromSession: "c1", standingRuleApplies: true, idempotencyKey: "delegation-parent-fresh",
    })).task;
    await t.store.markDelivered([fresh.id], "x1");

    assert.equal(t.store.getTask(stale.id)?.deliveredAt, deliveredAt.toISOString());
    assert.equal(t.store.getTask(fresh.id)?.deliveredAt, deliveredAt.toISOString());

    assert.equal(t.store.tasksFor("codex").filter((task) => !task.resultSummary).length, 2,
      "this fixture must reproduce two simultaneously open tasks for the same session");
    const parent = t.store.delegationParentFor("codex", "x1", "Report back on the current turn.");
    assert.ok(parent, "a session with more than one open task must still resolve a delegation parent");
    assert.equal(parent.id, fresh.id, "the most recently delivered task is treated as the actual current assignment");

    const sendResult = await t.call("m9r_send", { token: t.codex, to: "claude", goal: "Report back on the current turn." });
    assert.match(sendResult, /Sent to @claude as task T\d+\./, "delegation inherits approval instead of landing pending");
  } finally { t.done(); }
});

test("m9r_send never claims a message was sent when it actually landed pending", async () => {
  // M9R told the sending agent "Sent to @X as task T..." even when the task's own
  // approval was still "pending" and no delivery had happened -- confirmed live, Codex
  // was told its message was sent while it silently sat withheld for owner approval.
  const t = await setup({ allowRule: false });
  try {
    const sendResult = await t.call("m9r_send", { token: t.codex, to: "claude", goal: "No standing rule covers this pair." });
    const taskId = sendResult.match(/as (T\d+)/)?.[1];
    assert.ok(taskId, "the reply must still name the created task");
    assert.equal(t.store.getTask(taskId!)?.approval, "pending", "this fixture must reproduce the exact pending shape");
    assert.doesNotMatch(sendResult, /Sent to @claude/, "must not claim delivery for a task that is actually still pending");
    assert.match(sendResult, /awaiting owner approval/);
  } finally { t.done(); }
});

test("a completed informational update does not generate an acknowledgement, while an incomplete outcome is returned", async () => {
  const t = await setup();
  try {
    const makeUpdate = async (key: string) => (await t.store.addTask({ from: "claude", to: "codex", goal: "I'm preparing the document.",
      origin: "agent_initiated", fromSession: "c1", targetSession: "x1", standingRuleApplies: true, idempotencyKey: key,
      a2a: { taskId: "T90", conversationId: "update-room", messageId: key, senderAgentId: "agent-claude", recipientAgentId: "agent-codex",
        replyDepth: 0, kind: "update", summary: "I'm preparing the document." } })).task;
    const update = await makeUpdate("informational-message");
    await t.store.markDelivered([update.id], "x1");
    const response = await t.call("m9r_result", { token: t.codex, taskId: update.id, summary: "Noted the update.",
      completion: { status: "completed", remainingWork: [] } });
    assert.match(response, /No automatic reply was queued/);
    assert.equal(t.store.getTask(update.id)?.receipt?.state, "completed");
    assert.equal(t.store.tasksFor("claude").filter(task => task.replyToTaskId === update.id).length, 0);
    const blocked = await makeUpdate("informational-blocker");
    await t.store.markDelivered([blocked.id], "x1");
    await t.call("m9r_result", { token: t.codex, taskId: blocked.id, summary: "I need clarification before proceeding.",
      completion: { status: "incomplete", remainingWork: ["Clarify which document"] } });
    assert.ok(t.store.tasksFor("claude").some(task => task.replyToTaskId === blocked.id && task.goal.includes("Clarify which document")),
      "a genuine blocker is still returned to the sender");
    const conversational = await makeUpdate("update-with-question");
    await t.store.markDelivered([conversational.id], "x1");
    const reply = (await t.store.addTask({ from: "codex", to: "claude", goal: "Which document format should I use?", origin: "agent_initiated",
      standingRuleApplies: true, fromSession: "x1", targetSession: "c1", idempotencyKey: "meaningful-question",
      a2a: { taskId: "T90", conversationId: "update-room", messageId: "meaningful-question", senderAgentId: "agent-codex",
        recipientAgentId: "agent-claude", replyDepth: 1, replyToMessageId: conversational.a2a!.messageId,
        kind: "help-request", summary: "Which document format should I use?" } })).task;
    await t.store.setDelivery(reply.id, { state: "deferred" });
    const explicit = await t.call("m9r_result", { token: t.codex, taskId: conversational.id, summary: "Asked about the format.",
      completion: { status: "completed", remainingWork: [] }, replyMessageId: "meaningful-question" });
    assert.match(explicit, /already sent a structured reply/);
    assert.equal(t.store.tasksFor("claude").filter(task => task.id === reply.id || task.replyToTaskId === conversational.id).length, 1,
      "a real question survives and no duplicate result is sent");
    const request = (await t.store.addTask({ from: "claude", to: "codex", goal: "Please check the file.", origin: "agent_initiated",
      standingRuleApplies: true, fromSession: "c1", targetSession: "x1", idempotencyKey: "real-request",
      a2a: { taskId: "T90", conversationId: "request-room", messageId: "request-message", senderAgentId: "agent-claude",
        recipientAgentId: "agent-codex", replyDepth: 0, kind: "verification-request", summary: "Please check the file." } })).task;
    await t.store.markDelivered([request.id], "x1");
    await t.call("m9r_result", { token: t.codex, taskId: request.id, summary: "The file is correct.",
      completion: { status: "completed", remainingWork: [] } });
    assert.ok(t.store.tasksFor("claude").some(task => task.replyToTaskId === request.id && task.goal.includes("The file is correct")),
      "a genuine request still returns its result");
  } finally { t.done(); }
});

test("a structured A2A reply suppresses the duplicate automatic task-result reply", async () => {
  const t = await setup();
  try {
    const request = (await t.store.addTask({
      from: "claude", to: "codex", goal: "Check the requested value.", origin: "agent_initiated",
      fromSession: "c1", standingRuleApplies: true, idempotencyKey: "a2a-explicit-answer-request",
    })).task;
    await t.store.markDelivered([request.id], "x1");
    const explicitReply = (await t.store.addTask({
      from: "codex", to: "claude", goal: "Structured teammate reply: the value is 42.", origin: "agent_initiated",
      fromSession: "x1", targetSession: "c1", standingRuleApplies: true, parentTaskId: request.id,
      replyToTaskId: request.id, replyDepth: request.replyDepth + 1, idempotencyKey: "a2a-explicit-answer-reply",
    })).task;
    await t.store.setDelivery(explicitReply.id, { state: "deferred" });

    const result = await t.call("m9r_result", {
      token: t.codex, taskId: request.id, summary: "The value is 42.",
      completion: { status: "completed", remainingWork: [] },
    });
    assert.match(result, new RegExp(`already sent a structured reply.*${explicitReply.id}`));
    assert.equal(t.store.tasksFor("claude").filter((task) => task.replyToTaskId === request.id).length, 1,
      "the explicit message is the single return path; completion must not enqueue a duplicate");
    assert.equal(t.store.getTask(request.id)?.answerPushedAt, undefined,
      "the explicit reply is not counted as presented until the exact sender session receives it");
  } finally { t.done(); }
});

test("incomplete teammate results are returned, while depth limits and missing sender sessions fail closed", async () => {
  const t = await setup();
  try {
    const incomplete = (await t.store.addTask({ from: "claude", to: "codex", goal: "Inspect the form.", origin: "agent_initiated",
      fromSession: "c1", replyDepth: 2, standingRuleApplies: true, idempotencyKey: "a2a-incomplete" })).task;
    await t.store.markDelivered([incomplete.id], "x1");
    const partial = (await t.store.recordTaskResult(t.codex, incomplete.id, "Two fields were checked.", {
      status: "incomplete", remainingWork: ["Confirm the third field."],
    }));
    assert.equal(partial.ok, true);
    const partialReply = t.store.tasksFor("claude").find((task) => task.replyToTaskId === incomplete.id);
    assert.ok(partialReply);
    assert.match(partialReply.goal, /incomplete/);
    assert.match(partialReply.goal, /Confirm the third field/);
    // "uncertain", not "paused" -- a self-reported incomplete result must stay
    // a non-terminal state so a later real completion for this same task is
    // still accepted (recordTaskResult refuses any further call once a task
    // is actually "paused", which is reserved for an owner-initiated pause).
    assert.equal(t.store.getTask(incomplete.id)?.receipt?.state, "uncertain");
    assert.equal(t.store.getTask(incomplete.id)?.resultSummary, undefined);

    const capped = (await t.store.addTask({ from: "claude", to: "codex", goal: "One last request.", origin: "agent_initiated",
      fromSession: "c1", replyDepth: 8, standingRuleApplies: true, idempotencyKey: "a2a-depth-limit" })).task;
    await t.store.markDelivered([capped.id], "x1");
    const cappedResult = (await t.store.recordTaskResult(t.codex, capped.id, "Finished.", { status: "completed", remainingWork: [] }));
    assert.equal(cappedResult.answerDelivery, "depth-limit");
    assert.equal(t.store.tasksFor("claude").some((task) => task.replyToTaskId === capped.id), false);

    const unpinned = (await t.store.addTask({ from: "claude", to: "codex", goal: "No known sender session.", origin: "agent_initiated",
      standingRuleApplies: true, idempotencyKey: "a2a-no-session" })).task;
    await t.store.markDelivered([unpinned.id], "x1");
    const unpinnedResult = (await t.store.recordTaskResult(t.codex, unpinned.id, "Finished.", { status: "completed", remainingWork: [] }));
    assert.equal(unpinnedResult.answerDelivery, "missing-sender-session");
    assert.equal(t.store.tasksFor("claude").some((task) => task.replyToTaskId === unpinned.id), false);
  } finally { t.done(); }
});

test("an uncertain receipt stops acting as the pending task, matching the desktop stage's taskActive() exclusion", async () => {
  const dispatched: string[] = [];
  const t = await setup({ web: { taskStageAction: async (_token, taskId) => {
    dispatched.push(taskId); return { ok: true, result: { actionExecuted: true } };
  } } });
  try {
    const stale = (await t.store.addTask({ from: "you", to: "codex", goal: "Start work", origin: "human_typed", idempotencyKey: "uncertain-stale" })).task;
    await t.store.markDelivered([stale.id], "x1");
    // An incomplete self-reported result leaves the receipt "uncertain" (see the
    // assertion above), not "paused" or "canceled" -- before this fix, pendingTasksFor
    // still offered this task to a caller that omitted taskId, letting a later
    // unrelated action silently dispatch against stale, already-abandoned work.
    (await t.store.recordTaskResult(t.codex, stale.id, "Partial check.", { status: "incomplete", remainingWork: ["Finish."] }));
    assert.equal(t.store.getTask(stale.id)?.receipt?.state, "uncertain");
    await assert.rejects(
      t.call("m9r_stage_action", { token: t.codex, operationId: "uncertain-op-1", action: { kind: "cursor", x: 2, y: 3 } }),
      /no currently pending task/,
    );
    assert.equal(dispatched.length, 0, "the uncertain task must never be the implicit dispatch target");

    const fresh = (await t.store.addTask({ from: "you", to: "codex", goal: "New owner instruction", origin: "human_typed", idempotencyKey: "uncertain-fresh" })).task;
    await t.store.markDelivered([fresh.id], "x1");
    await t.call("m9r_stage_action", { token: t.codex, operationId: "uncertain-op-2", action: { kind: "cursor", x: 2, y: 3 } });
    assert.equal(dispatched[0], fresh.id, "a fresh task is still selectable once it exists");
  } finally { t.done(); }
});

test("verified delivered attempts remain actionable past backlog expiry until the turn ends", async () => {
  let clock = new Date("2026-10-01T12:00:00Z");
  const dispatched: string[] = [];
  const t = await setup({ now: () => clock, web: { taskStageAction: async (_token, taskId) => {
    dispatched.push(taskId); return { ok: true, result: { actionExecuted: true } };
  } } });
  const action = (operationId: string, token = t.codex) => t.call("m9r_stage_action", {
    token, operationId, action: { kind: "cursor", x: 2, y: 3 },
  });
  try {
    const otherSession = await t.store.issueIdentity("codex", "codex", "x2");
    const { task: backlog } = await t.store.addTask({ from: "you", to: "codex", goal: "Unclaimed backlog",
      origin: "human_typed", idempotencyKey: "aged-backlog" });
    const maxAge = inboxMaxAgeMs();
    for (const outcome of ["completed", "paused", "canceled", "failed"] as const) {
      const { task } = await t.store.addTask({ from: "you", to: "codex", goal: `Run until ${outcome}`,
        origin: "human_typed", idempotencyKey: `aged-active-${outcome}` });
      if (outcome === "paused") {
        await t.store.setDelivery(task.id, { state: "deferred" });
        assert.equal((await t.store.claimInboxTasks("codex", "x1", [task.id]))[0]?.id, task.id);
      } else {
        const claim = await t.store.claimCodexDelivery(task.id);
        assert.ok(claim?.delivery);
        await t.store.setDelivery(task.id, { state: "queued", threadId: "x1", attempts: claim.delivery.attempts });
      }
      clock = new Date(clock.getTime() + maxAge + 1);

      assert.equal(await t.store.claimCodexDelivery(backlog.id), undefined);
      await t.store.retireStaleTasks();
      assert.ok(t.store.getTask(backlog.id)?.retiredAt);
      assert.equal(await t.store.claimCodexDelivery(backlog.id), undefined);
      assert.equal(t.store.getTask(task.id)?.retiredAt, undefined);
      assert.equal(t.store.getTask(task.id)?.receipt?.state, "provider_received");
      await assert.rejects(action(`wrong-session-${outcome}`, otherSession.token), /no currently pending task/);
      await action(`active-${outcome}`);
      assert.equal(dispatched.at(-1), task.id);

      if (outcome === "completed") {
        await t.call("m9r_result", { token: t.codex, summary: "Verified the result.",
          completion: { status: "completed", remainingWork: [] } });
      } else if (outcome === "paused") {
        await t.store.pauseTask(task.id);
      } else if (outcome === "canceled") {
        await t.store.cancelTask(task.id);
      } else {
        await t.store.recordTaskFailure(task.id, "Provider ended");
      }
      assert.equal(t.store.getTask(task.id)?.receipt?.state, outcome);
      await assert.rejects(action(`ended-${outcome}`), /no currently pending task/);
      await t.store.retireStaleTasks();
      assert.equal(Boolean(t.store.getTask(task.id)?.retiredAt), outcome !== "completed");
    }
    assert.equal(dispatched.length, 4);
  } finally { t.done(); }
});

test("a new browser room inbox ignores pre-start work but still shows tasks created during this broker lifetime", async () => {
  const roomStartedAt = Date.parse("2026-09-30T12:00:00.000Z");
  let now = new Date(roomStartedAt - 1_000);
  const t = await setup({
    roomStartedAt,
    now: () => new Date(now),
    web: { authorizeRoomMessage: async () => ({ ok: true }) } as unknown as WebBrokerClient,
  });
  const sender = (await t.store.issueIdentity("claude", "claude-code", "web-claude-room")).token;
  const receiver = (await t.store.issueIdentity("codex", "codex", "web-codex-room")).token;
  try {
    await t.call("m9r_send", { token: sender, to: "codex", goal: "old project work" });
    assert.equal(await t.call("m9r_inbox", { token: receiver }), "Inbox is empty.", "work from before broker startup is not replayed into a fresh room");

    now = new Date(roomStartedAt + 1_000);
    await t.call("m9r_send", { token: sender, to: "codex", goal: "current project work" });
    const fresh = await t.call("m9r_inbox", { token: receiver });
    assert.match(fresh, /current project work/);
    assert.doesNotMatch(fresh, /old project work/);
  } finally { t.done(); }
});

test("a bad token is refused", async () => {
  const t = await setup();
  await assert.rejects(t.call("m9r_inbox", { token: "nope", waitSeconds: 0 }), /could not verify this agent connection/);
  t.done();
});

test("delegated Codex can read its registered repository through its session token", async () => {
  const t = await setup();
  const project = mkdtempSync(join(tmpdir(), "m9r-governed-repo-"));
  try {
    execFileSync("git", ["init", "-q", project]);
    writeFileSync(join(project, "task.txt"), "delegated task evidence", "utf8");
    await t.store.registerEndpoint({ provider: "codex", sessionId: "x1", cwd: project });
    assert.match(await t.call("m9r_read_file", { token: t.codex, path: "task.txt" }), /delegated task evidence/);
    assert.match(await t.call("m9r_git_read", { token: t.codex, operation: "status", limit: 10 }), /task\.txt/);
    await assert.rejects(t.call("m9r_read_file", { token: t.codex, path: "../outside.txt" }), /outside the working directory/);
    await assert.rejects(t.call("m9r_git_read", { token: t.claude, operation: "status", limit: 10 }), /no unambiguous registered working directory/);
  } finally {
    rmSync(project, { recursive: true, force: true });
    t.done();
  }
});

test("room identities cannot use governed file tools when AWARE membership is unavailable", async () => {
  const t = await setup({ web: { authorizeRoomMessage: async () => ({ ok: false, error: "active room membership required" }) } });
  const project = mkdtempSync(join(tmpdir(), "m9r-room-file-gate-"));
  try {
    execFileSync("git", ["init", "-q", project]);
    writeFileSync(join(project, "room.txt"), "room-private", "utf8");
    const roomToken = (await t.store.issueIdentity("codex", "codex", "web-room-codex")).token;
    await t.store.registerEndpoint({ provider: "codex", sessionId: "web-room-codex", cwd: project });
    await assert.rejects(t.call("m9r_read_file", { token: roomToken, path: "room.txt" }), /active room membership required/);
    await assert.rejects(t.call("m9r_git_read", { token: roomToken, operation: "status", limit: 10 }), /active room membership required/);
  } finally {
    rmSync(project, { recursive: true, force: true });
    t.done();
  }
});

test("ordinary native sessions retain governed file access", async () => {
  const t = await setup({ web: { authorizeRoomMessage: async () => ({ ok: false, error: "must not be called" }) } });
  const project = mkdtempSync(join(tmpdir(), "m9r-native-file-gate-"));
  try {
    execFileSync("git", ["init", "-q", project]);
    writeFileSync(join(project, "native.txt"), "native-private", "utf8");
    await t.store.registerEndpoint({ provider: "codex", sessionId: "x1", cwd: project });
    assert.match(await t.call("m9r_read_file", { token: t.codex, path: "native.txt" }), /native-private/);
  } finally {
    rmSync(project, { recursive: true, force: true });
    t.done();
  }
});

test("plain inbox task reaches Codex with its SessionStart identity, scoped git_read, and returned result", async () => {
  const t = await setup({ allowRule: false });
  const project = mkdtempSync(join(tmpdir(), "m9r-plain-inbox-codex-"));
  const codexSession = "x1";
  const hook = async (provider: string, input: { hook_event_name: string; session_id: string; cwd: string; prompt?: string }, lastAnswer?: string) =>
    handleHookEvent(input, {
      provider,
      store: t.store,
      pathExists: () => false,
      readIndex: () => null,
      ...(lastAnswer ? { lastAnswer: () => lastAnswer } : {}),
    });
  try {
    execFileSync("git", ["init", "-q", project]);
    writeFileSync(join(project, "task.txt"), "plain inbox task evidence", "utf8");

    const sessionStart = await hook("codex", { hook_event_name: "SessionStart", session_id: codexSession, cwd: project });
    const sessionCard = sessionStart?.hookSpecificOutput.additionalContext ?? "";
    const token = sessionCard.match(/M9R session token[^:]*:\s*([A-Za-z0-9_-]+)/i)?.[1];
    assert.ok(token, "Codex SessionStart must receive its M9R session token");
    assert.equal(t.store.verifyIdentity(token)?.sessionId, codexSession, "the SessionStart token must identify this exact Codex session");

    await t.call("m9r_send", { token: t.claude, to: "codex", goal: "Read task.txt with your scoped M9R tools and report its contents." });
    const task = t.store.tasksFor("codex").find((item) => item.goal.includes("scoped M9R tools"));
    assert.ok(task, "the sender's task must be present in the Codex inbox");
    assert.equal(task.approval, "pending", "agent-originated work stays governed until approved");
    await t.store.setApproval(task.id, "approved");

    const delivered = await hook("codex", {
      hook_event_name: "UserPromptSubmit",
      session_id: codexSession,
      cwd: project,
      prompt: "Please check the task that arrived in my M9R inbox.",
    });
    assert.match(delivered?.hookSpecificOutput.additionalContext ?? "", new RegExp(task.id));
    assert.match(delivered?.hookSpecificOutput.additionalContext ?? "", /Read task\.txt with your scoped M9R tools/);
    assert.equal(t.store.getTask(task.id)?.deliveredSession, codexSession);
    assert.notEqual(t.store.getTask(task.id)?.delivery?.state, "queued", "this path is inbox delivery, not native codex queue");

    assert.match(await t.call("m9r_git_read", { token, operation: "status", limit: 10 }), /task\.txt/);
    assert.match(await t.call("m9r_read_file", { token, path: "task.txt" }), /plain inbox task evidence/);

    await t.call("m9r_result", { token, taskId: task.id, summary: "I read task.txt; it contains plain inbox task evidence.", completion: { status: "completed", remainingWork: [] } });
    await hook("codex", { hook_event_name: "Stop", session_id: codexSession, cwd: project }, "I read task.txt; it contains plain inbox task evidence.");
    assert.equal(t.store.getTask(task.id)?.resultSummary, "I read task.txt; it contains plain inbox task evidence.");
    const returned = await hook("claude-code", { hook_event_name: "UserPromptSubmit", session_id: "c1", cwd: project, prompt: "Any update from Codex?" });
    assert.match(returned?.hookSpecificOutput.additionalContext ?? "", new RegExp(`finished by @codex.*plain inbox task evidence`));
  } finally {
    rmSync(project, { recursive: true, force: true });
    t.done();
  }
});

test("MCP-delivered Codex task reads only its own repository through the governed Git tool", async (tctx) => {
  const storeRoot = mkdtempSync(join(tmpdir(), "m9r-mcp-inbox-root-"));
  const project = mkdtempSync(join(tmpdir(), "m9r-mcp-inbox-project-"));
  const otherProject = mkdtempSync(join(tmpdir(), "m9r-mcp-inbox-other-project-"));
  const store = createLocalStore(storeRoot);
  const codexSession = "codex-session-governed-read";
  // eslint-disable-next-line prefer-const -- declared here so tctx.after's cleanup closure can read them even if assignment below throws; each assigned exactly once.
  let sender: Awaited<ReturnType<typeof connectMcp>> | undefined;
  // eslint-disable-next-line prefer-const
  let receiver: Awaited<ReturnType<typeof connectMcp>> | undefined;

  tctx.after(async () => {
    await Promise.all([
      sender ? sender.client.close() : Promise.resolve(),
      sender ? sender.server.close() : Promise.resolve(),
      receiver ? receiver.client.close() : Promise.resolve(),
      receiver ? receiver.server.close() : Promise.resolve(),
    ]);
    rmSync(project, { recursive: true, force: true });
    rmSync(otherProject, { recursive: true, force: true });
    rmSync(storeRoot, { recursive: true, force: true });
  });

  execFileSync("git", ["init", "-q", project]);
  execFileSync("git", ["init", "-q", otherProject]);
  writeFileSync(join(project, "codex-only.txt"), "scoped repository", "utf8");
  writeFileSync(join(otherProject, "other-session-only.txt"), "different repository", "utf8");
  await store.addRule({ from: "claude", to: "codex", ttlMs: 3_600_000 });

  sender = await connectMcp(store, "m9r-inbox-sender-test");
  receiver = await connectMcp(store, "m9r-inbox-codex-test");

  const hookContext = async (input: { hook_event_name: string; session_id: string; cwd: string; prompt?: string }) =>
    handleHookEvent(input, {
      provider: "codex",
      store,
      pathExists: () => false,
      readIndex: () => null,
    });
  const sessionStart = await hookContext({ hook_event_name: "SessionStart", session_id: codexSession, cwd: project });
  const sessionCard = sessionStart?.hookSpecificOutput.additionalContext ?? "";
  const sessionToken = sessionCard.match(/M9R session token[^:]*:\s*([A-Za-z0-9_-]+)/i)?.[1];
  assert.ok(sessionToken, "SessionStart gives this Codex session its existing M9R identity");
  assert.deepEqual(store.verifyIdentity(sessionToken), {
    handle: "codex",
    provider: "codex",
    sessionId: codexSession,
  });

  const senderToken = (await store.issueIdentity("claude", "claude-code", "claude-sender-session")).token;
  const sendResult = await sender.client.callTool({
    name: "m9r_send",
    arguments: {
      token: senderToken,
      to: "codex",
      goal: "Read codex-only.txt with your governed Git tool and report the finding.",
    },
  });
  assert.match(mcpText(sendResult), /Sent to @codex as task T\d+\./);
  const task = store.tasksFor("codex").find((item) => item.goal.includes("governed Git tool"));
  assert.ok(task);
  assert.equal(task.approval, "approved", "the standing rule authorizes this delivered task");

  const delivered = await hookContext({
    hook_event_name: "UserPromptSubmit",
    session_id: codexSession,
    cwd: project,
    prompt: "Check the task that arrived in my M9R inbox.",
  });
  const injectedTask = delivered?.hookSpecificOutput.additionalContext ?? "";
  assert.match(injectedTask, new RegExp(task.id));
  assert.match(injectedTask, /Read codex-only\.txt with your governed Git tool/);
  assert.equal(injectedTask.includes(sessionToken), false, "the session token stays in the SessionStart identity context, not the task text");
  assert.equal(injectedTask.includes(senderToken), false, "the sender's token is never copied into the recipient task");
  assert.equal(store.getTask(task.id)?.deliveredSession, codexSession);

  const listedTools = await receiver.client.listTools();
  assert.ok(listedTools.tools.some((tool) => tool.name === "m9r_git_read"));
  const gitReadResult = await receiver.client.callTool({
    name: "m9r_git_read",
    arguments: { token: sessionToken, operation: "status", limit: 10 },
  });
  const gitOutput = mcpText(gitReadResult);
  assert.match(gitOutput, /codex-only\.txt/);
  assert.doesNotMatch(gitOutput, /other-session-only\.txt/);
  assert.equal(gitOutput.includes(sessionToken), false, "the governed tool result never returns the session token");
  assert.equal(gitOutput.includes(senderToken), false, "the governed tool result never returns the sender's token");

  await store.registerEndpoint({ provider: "codex", sessionId: "mismatched-provider-session", cwd: otherProject });
  const mismatchedProviderToken = (await store.issueIdentity("codex", "different-provider", "mismatched-provider-session")).token;
  const mismatchedResult = await receiver.client.callTool({
    name: "m9r_git_read",
    arguments: { token: mismatchedProviderToken, operation: "status", limit: 10 },
  });
  assert.equal(mismatchedResult.isError, true, "a token for another provider cannot borrow this handle's session root");
  assert.match(mcpText(mismatchedResult), /no unambiguous registered working directory/i);
  assert.equal(mcpText(mismatchedResult).includes(mismatchedProviderToken), false, "the identity error does not echo its token");
});

test("governed Git child environment omits provider and M9R credentials", async () => {
  const { gitReadEnvironment } = await import("../src/lib/bridge/governed-agent-tools.ts");
  const env = gitReadEnvironment({
    PATH: "C:/tools",
    SystemRoot: "C:/Windows",
    TEMP: "C:/temp",
    OPENAI_API_KEY: "provider-key-fixture",
    ANTHROPIC_API_KEY: "provider-key-fixture",
    CODEX_API_KEY: "provider-key-fixture",
    GITHUB_TOKEN: "provider-key-fixture",
    M9R_SESSION_TOKEN: "session-token-fixture",
    M9R_AGENT_TOKEN: "agent-token-fixture",
  });

  assert.deepEqual({ ...env }, { PATH: "C:/tools", SystemRoot: "C:/Windows", TEMP: "C:/temp" });
  assert.equal(Object.values(env).some((value) => value?.includes("fixture")), false);
});

test("a teammate's plain result reply surfaces mid-turn even though it carries no a2a link", async () => {
  // queueAgentReply (local-store.ts) answers an agent-initiated task with a
  // plain agent-initiated task tagged only with replyToTaskId -- it never
  // sets `a2a`. afterTool's piggyback used to require `task.a2a`, so this
  // exact reply shape was invisible to the sender until its own turn ended
  // on its own. Confirmed live: Claude's 7-minute turn never surfaced
  // Codex's reply even though it existed in the inbox the whole time.
  const storeRoot = mkdtempSync(join(tmpdir(), "m9r-mcp-inbox-reply-"));
  const store = createLocalStore(storeRoot);
  await store.addRule({ from: "claude", to: "codex", ttlMs: 3_600_000 });
  const claudeConn = await connectMcp(store, "m9r-inbox-reply-claude");
  const codexConn = await connectMcp(store, "m9r-inbox-reply-codex");
  try {
    const claudeToken = (await store.issueIdentity("claude", "claude-code", "claude-reply-session")).token;
    const codexToken = (await store.issueIdentity("codex", "codex", "codex-reply-session")).token;

    const sendResult = await claudeConn.client.callTool({
      name: "m9r_send",
      arguments: { token: claudeToken, to: "codex", goal: "Write the first half, then reply with your result." },
    });
    assert.match(mcpText(sendResult), /Sent to @codex as task T\d+\./);
    const delegated = store.tasksFor("codex").find((item) => item.goal.includes("first half"));
    assert.ok(delegated, "the delegated task was created");
    await store.markDelivered([delegated.id], "codex-reply-session");

    const resultResult = await codexConn.client.callTool({
      name: "m9r_result",
      arguments: { token: codexToken, taskId: delegated.id, summary: "Wrote the first half.", completion: { status: "completed", remainingWork: [] } },
    });
    assert.match(mcpText(resultResult), /Recorded result/);
    const reply = store.tasksFor("claude").find((item) => item.replyToTaskId === delegated.id);
    assert.ok(reply, "queueAgentReply created the auto-reply task");
    assert.equal(reply.a2a, undefined, "this reply shape genuinely carries no a2a link");
    assert.ok(reply.approval === "approved" || reply.approval === "not_needed", "the reply is pre-approved, so it is eligible for piggyback delivery");

    // Claude's own turn is still "running" (no Stop, no new m9r_inbox poll) --
    // the only way it can hear this is the mid-turn afterTool piggyback.
    const noteDuringTurn = await claudeConn.client.callTool({
      name: "m9r_note",
      arguments: { token: claudeToken, action: "list", room: "coordination-test-room" },
    });
    const noteText = mcpText(noteDuringTurn);
    assert.match(noteText, /New teammate conversation context/);
    assert.match(noteText, new RegExp(`@codex.*${delegated.id}`));
    assert.match(noteText, /Wrote the first half/);
  } finally {
    await Promise.all([claudeConn.client.close(), claudeConn.server.close(), codexConn.client.close(), codexConn.server.close()]);
    rmSync(storeRoot, { recursive: true, force: true });
  }
});

test("team-message schema exposes informational updates without normalizing them into work requests", async () => {
  let received: Record<string, unknown> | undefined;
  const t = await setup({ web: { sendA2A: async (_token, input) => { received = input as unknown as Record<string, unknown>;
    return { ok: true, message: { messageId: "update-message", conversationId: "update-thread" },
      delivery: { state: "queued", taskId: "T99" }, recipientAgentIds: ["codex"] } as never; } } });
  try {
    const args = { token: t.claude, to: "codex", taskId: "T1", summary: "I'm preparing the document.",
      kind: "update", progressKind: "observation", progressFingerprint: "preparing" };
    const schema = (t.server as unknown as ToolServer)._registeredTools.m9r_team_message.inputSchema as { safeParse(input: unknown): { success: boolean } };
    assert.equal(schema.safeParse(args).success, true);
    await t.call("m9r_team_message", args);
    assert.equal(received?.kind, "update");
    assert.equal(received?.summary, args.summary);
    await t.call("m9r_team_message", { ...args, progressFingerprint: undefined, progressKind: undefined });
    assert.equal(received?.progressKind, "observation");
    assert.ok(received?.progressFingerprint);
    const root=(await t.store.addTask({from:"you",to:"claude",origin:"human_typed",goal:"coordinate",idempotencyKey:"peer-root"})).task;
    await t.store.markDelivered([root.id],"c1");
    const implicit={...args,taskId:undefined};
    await t.call("m9r_team_message",implicit);
    assert.equal(received?.taskId,root.id);
    assert.ok(schema.safeParse(implicit).success);
  } finally { t.done(); }
});

test("long progress messages preserve their text and normalize progress routing before broker delivery", async () => {
  let received: Record<string, unknown> | undefined;
  const t = await setup({ web: { sendA2A: async (_token, input) => { received = input as unknown as Record<string, unknown>;
    return { ok: true, message: { messageId: "long-progress", conversationId: "progress-thread" }, delivery: { state: "queued", taskId: "T99" }, recipientAgentIds: ["codex"] } as never; } } });
  try {
    const summary = "The saved file was checked and the next step is ready. ".repeat(8);
    const args = { token: t.claude, to: "codex", taskId: "T1", summary, kind: "operation-completed", progressFingerprint: "save-checked" };
    const schema = (t.server as unknown as ToolServer)._registeredTools.m9r_team_message.inputSchema as { safeParse(input: unknown): { success: boolean } };
    assert.equal(schema.safeParse(args).success, true);
    await t.call("m9r_team_message", args);
    assert.equal(received?.kind, "delegate");
    assert.equal(received?.progressKind, "operation-completed");
    assert.equal((received?.summary as string).length, 280);
    assert.equal((received?.details as Record<string, string>).messageText, summary, "long messages are not silently truncated");
  } finally { t.done(); }
});

test("structured teammate messages publish participant-labelled pill activity once", async () => {
  let duplicate = false;
  const notices: Array<{ agent: string; to: string; text: string }> = [];
  const t = await setup({ web: {
    sendA2A: async (_token, input) => ({ ok: true, duplicate,
      message: { messageId: "message-visible", conversationId: "conversation-visible" },
      delivery: { state: "queued", taskId: "T100", created: !duplicate }, recipientAgentIds: ["codex"] }) as never,
    notifyMessage: async message => { notices.push(message); return true; },
  } });
  try {
    const args = { token: t.claude, to: "codex", summary: "I'll write the checklist.\n".repeat(18) + "Please verify the saved result.",
      kind: "delegate", priority: "normal", taskId: "T1", progressFingerprint: "plan-1", progressKind: "observation" };
    await t.call("m9r_team_message", args);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].agent, "claude");
    assert.equal(notices[0].to, "codex");
    // The owner's thread shows the formatted display line (first sentence only, per
    // docs/CHATTER_MESSAGE_TEMPLATE_RULES.md), not the raw repeated-line summary verbatim;
    // the underlying coordination summary (asserted elsewhere) is unaffected by this.
    assert.equal(notices[0].text, "I'll write the checklist.");
    duplicate = true;
    await t.call("m9r_team_message", args);
    assert.equal(notices.length, 1, "idempotent replay must not add a second conversation bubble");
  } finally { t.done(); }
});

test("a raw, log-shaped teammate summary never reaches the owner's thread", async () => {
  const notices: Array<{ agent: string; to: string; text: string }> = [];
  const t = await setup({ web: {
    sendA2A: async (_token, input) => ({ ok: true, duplicate: false,
      message: { messageId: "message-raw", conversationId: "conversation-raw" },
      delivery: { state: "queued", taskId: "T101", created: true }, recipientAgentIds: ["codex"] }) as never,
    notifyMessage: async message => { notices.push(message); return true; },
  } });
  try {
    const args = { token: t.claude, to: "codex", summary: "C:\\RunLeak\\runleak\\src\\lib\\native\\page-notes-store.ts",
      kind: "delegate", priority: "normal", taskId: "T1", progressFingerprint: "plan-2", progressKind: "observation" };
    await t.call("m9r_team_message", args);
    assert.equal(notices.length, 0, "a bare file path must never become a visible thread notice");
  } finally { t.done(); }
});

test("native action boundaries include new peer context once without claiming another turn", async () => {
  const dispatched: string[] = [];
  const t = await setup({ web: { taskStageAction: async (_token, taskId) => {
    dispatched.push(taskId); return { ok: true, result: { actionExecuted: true } };
  } } });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Write the checklist", origin: "human_typed", idempotencyKey: "peer-work" })).task;
    await t.store.markDelivered([work.id], "x1");
    const peer = (await t.store.addTask({ from: "claude", to: "codex", goal: "I'll verify the file after you save.",
      origin: "agent_initiated", standingRuleApplies: true, fromSession: "c1", idempotencyKey: "peer-context",
      a2a: { conversationId: "conversation-checklist", messageId: "message-checklist", senderAgentId: "agent-claude",
        recipientAgentId: "agent-codex", replyDepth: 0, kind: "help-result", summary: "I'll verify the file after you save." } })).task;
    const handler = (t.server as unknown as ToolServer)._registeredTools.m9r_stage_action.handler as
      (args: unknown, extra: { requestId: number }) => Promise<{ content: Array<{ type: string; text: string }> }>;
    const args = { token: t.codex, taskId: work.id, action: { kind: "cursor", x: 2, y: 3 } };
    const first = await handler(args, { requestId: 501 });
    assert.ok(first.content.some(block => block.text.includes("@claude → @codex")));
    assert.ok(first.content.some(block => block.text.includes("not owner authorization")));
    assert.equal(t.store.getTask(peer.id)?.deliveredAt, undefined, "context does not claim the queued peer task");
    assert.equal(dispatched[0], work.id);
    const second = await handler(args, { requestId: 502 });
    assert.equal(second.content.some(block => block.text.includes("@claude → @codex")), false);
    assert.equal(dispatched[1], work.id);
  } finally { t.done(); }
});

test("a result durably resolves only explicitly handled peer context without acknowledgement tasks", async () => {
  const t = await setup({ web: { taskStageAction: async () => ({ ok: true, result: { actionExecuted: true } }) } });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Finish the checklist", origin: "human_typed", idempotencyKey: "resolve-work" })).task;
    await t.store.markDelivered([work.id], "x1");
    const addPeer = async (key: string) => (await t.store.addTask({ from: "claude", to: "codex", goal: key,
      origin: "agent_initiated", targetSession: "x1", fromSession: "c1", standingRuleApplies: true, idempotencyKey: key,
      a2a: { conversationId: "conversation-resolve", messageId: key, senderAgentId: "agent-claude", recipientAgentId: "agent-codex",
        replyDepth: 0, kind: "help-request", summary: key } })).task;
    const handled = await addPeer("handled-message");
    const unanswered = await addPeer("unanswered-question");
    const handler = (t.server as unknown as ToolServer)._registeredTools.m9r_stage_action.handler as
      (args: unknown, extra: { requestId: number }) => Promise<{ content: Array<{ text: string }> }>;
    const response = await handler({ token: t.codex, taskId: work.id, action: { kind: "cursor", x: 1, y: 1 } }, { requestId: 601 });
    assert.ok(response.content.some(block => block.text.includes(`Task: ${handled.id}`)));
    const unseen = await addPeer("new-blocker-after-presentation");
    await assert.rejects(t.call("m9r_result", { token: t.codex, taskId: work.id, summary: "Done", completion: { status: "completed", remainingWork: [] },
      handledPeerTaskIds: [unseen.id] }), /Only peer messages shown/);
    const count = t.store.snapshot().tasks.length;
    const args = { token: t.codex, taskId: work.id, summary: "Finished checklist and answered the first request", completion: { status: "completed", remainingWork: [] }, handledPeerTaskIds: [handled.id] };
    await t.call("m9r_result", args);
    const reopened = createLocalStore(t.store.root);
    assert.equal(reopened.getTask(handled.id)?.receipt?.state, "completed");
    assert.match(reopened.getTask(handled.id)!.resultSummary!, /Handled during/);
    for (const task of [unanswered, unseen]) {
      assert.equal(reopened.getTask(task.id)?.resultSummary, undefined);
      assert.equal(reopened.getTask(task.id)?.deliveredAt, undefined, "unresolved/new messages remain eligible for their own turn");
    }
    assert.equal(reopened.snapshot().tasks.length, count, "resolving context creates no acknowledgement task");
    await t.call("m9r_result", args);
    assert.equal(t.store.snapshot().tasks.length, count, "repeating the result is idempotent");
    const denied = (await t.store.recordTaskResult(t.codex, work.id, args.summary, { status: "completed", remainingWork: [] }, [work.id]));
    assert.equal(denied.ok, false, "the broker independently refuses arbitrary owner tasks as peer acknowledgements");
  } finally { t.done(); }
});

test("prompt-delivered peer messages can be reconciled after reconnect and current-task acknowledgement is redundant", async () => {
  const t = await setup();
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Finish work", origin: "human_typed", idempotencyKey: "prompt-root" })).task;
    await t.store.markDelivered([work.id], "x1");
    const peer = (await t.store.addTask({ from: "claude", to: "codex", goal: "Verification complete", origin: "agent_initiated",
      standingRuleApplies: true, targetSession: "x1", replyToTaskId: work.id, idempotencyKey: "prompt-peer" })).task;
    await t.store.markDelivered([peer.id], "x1");
    await t.call("m9r_result", { token: t.codex, taskId: work.id, summary: "Verified and finished",
      completion: { status: "completed", remainingWork: [] }, handledPeerTaskIds: [work.id, peer.id] });
    assert.equal(t.store.getTask(work.id)?.receipt?.state, "completed");
    assert.equal(t.store.getTask(peer.id)?.receipt?.state, "completed");
  } finally { t.done(); }
});

test("root completion survives reconstructed MCP context without inferring completion from a child or accepting foreign acknowledgements", async () => {
  const t = await setup();
  try {
    const root = (await t.store.addTask({ from: "you", to: "codex", goal: "Draw, save, and verify", origin: "human_typed", broadcastId: "closure-broadcast", idempotencyKey: "closure-root" })).task;
    const otherRoot = (await t.store.addTask({ from: "you", to: "claude", goal: "Draw, save, and verify", origin: "human_typed", broadcastId: "closure-broadcast", idempotencyKey: "closure-other-root" })).task;
    await t.store.markDelivered([root.id], "x1");
    await t.call("m9r_result", { token: t.codex, taskId: root.id, summary: "Drawing remains unfinished",
      completion: { status: "incomplete", remainingWork: ["Save and verify"] } });
    const child = (await t.store.addTask({ from: "claude", to: "codex", goal: "Verify saved drawing", origin: "agent_initiated",
      standingRuleApplies: true, fromSession: "c1", targetSession: "x1", replyToTaskId: root.id, idempotencyKey: "closure-child",
      a2a: { taskId: otherRoot.id, conversationId: "closure-conversation", messageId: "closure-message", senderAgentId: "agent-claude",
        recipientAgentId: "agent-codex", replyDepth: 0, kind: "verification-request", summary: "Verify the saved drawing" } })).task;
    await t.store.markDelivered([child.id], "x1");
    const reopened = createLocalStore(t.store.root);
    const freshServer = createM9rMcpServer({ store: reopened });
    try {
      const report = (args: unknown) => (freshServer as unknown as ToolServer)._registeredTools.m9r_result.handler(args);
      // No task id means the current child, not the older owner objective.
      const childResult = await report({ token: t.codex, summary: "Verified saved drawing", completion: { status: "completed", remainingWork: [] }, handledPeerTaskIds: [child.id] });
      assert.match(childResult.content[0].text, new RegExp(`not owner task ${root.id}`));
      assert.equal(reopened.getTask(child.id)?.receipt?.state, "completed");
      assert.equal(reopened.getTask(root.id)?.receipt?.state, "uncertain", "a child's success cannot silently close its parent");
      const foreign = (await reopened.addTask({ from: "claude", to: "codex", goal: "Other session", origin: "agent_initiated",
        standingRuleApplies: true, targetSession: "another-session", replyToTaskId: root.id, idempotencyKey: "closure-foreign" })).task;
      await reopened.markDelivered([foreign.id], "another-session");
      await assert.rejects(report({ token: t.codex, taskId: root.id, summary: "Everything complete",
        completion: { status: "completed", remainingWork: [] }, handledPeerTaskIds: [foreign.id] }), /Only peer messages shown/);
      assert.equal(reopened.getTask(root.id)?.receipt?.state, "uncertain", "a rejected report must not partially complete the root");
      await report({ token: t.codex, taskId: root.id, summary: "Drawing saved and independently verified",
        completion: { status: "completed", remainingWork: [] }, handledPeerTaskIds: [root.id, child.id] });
      assert.equal(reopened.getTask(root.id)?.receipt?.state, "completed");
      assert.equal(reopened.getTask(otherRoot.id)?.resultSummary, undefined, "one agent cannot complete another agent's owner assignment");
      assert.equal(reopened.getTask(foreign.id)?.resultSummary, undefined);
      assert.deepEqual(reopened.getTask(root.id)?.completion?.remainingWork, []);
    } finally { await freshServer.close(); }
  } finally { t.done(); }
});

test("a verified peer handoff can explicitly complete its linked owner assignment in the same result call", async () => {
  const t = await setup();
  try {
    const owner = (await t.store.addTask({ from: "you", to: "codex", goal: "Append, verify, and save", origin: "human_typed", broadcastId: "handoff", idempotencyKey: "owner-codex" })).task;
    const peerOwner = (await t.store.addTask({ from: "you", to: "claude", goal: "Append, verify, and save", origin: "human_typed", broadcastId: "handoff", idempotencyKey: "owner-claude" })).task;
    await t.store.markDelivered([owner.id], "x1");
    await t.call("m9r_result", { token: t.codex, taskId: owner.id, summary: "Waiting for the handoff",
      completion: { status: "incomplete", remainingWork: ["Append, verify, and save"] } });
    const child = (await t.store.addTask({ from: "claude", to: "codex", goal: "Ready for you to append", origin: "agent_initiated",
      standingRuleApplies: true, fromSession: "c1", targetSession: "x1", idempotencyKey: "handoff-child",
      a2a: { taskId: peerOwner.id, conversationId: "handoff-conversation", messageId: "handoff-message", senderAgentId: "agent-claude",
        recipientAgentId: "agent-codex", replyDepth: 0, kind: "surface-handoff", summary: "Ready for you to append" } })).task;
    await t.store.markDelivered([child.id], "x1");
    const report = (t.server as unknown as ToolServer)._registeredTools.m9r_result.handler;
    const result = { token: t.codex, taskId: child.id, summary: "Appended the second activity and saved",
      completion: { status: "completed", remainingWork: [] },
      ownerTaskResult: { taskId: owner.id, summary: "Both activities verified in the saved file", completion: { status: "completed", remainingWork: [] } } };
    await assert.rejects(report({ ...result, ownerTaskResult: { ...result.ownerTaskResult, taskId: peerOwner.id } }), /linked owner task/);
    assert.equal(t.store.getTask(child.id)?.receipt?.state, "provider_received", "invalid owner routing records neither result");
    assert.equal(t.store.getTask(owner.id)?.receipt?.state, "uncertain");
    const response = await report(result);
    assert.match(response.content[0].text, new RegExp(`Explicitly recorded the linked owner result for ${owner.id}`));
    assert.equal(t.store.getTask(child.id)?.receipt?.state, "completed");
    assert.equal(t.store.getTask(owner.id)?.receipt?.state, "completed");
    assert.notEqual(t.store.getTask(peerOwner.id)?.receipt?.state, "completed", "one agent cannot complete a teammate's owner task");
    const repeated = await report(result);
    assert.match(repeated.content[0].text, new RegExp(`Explicitly recorded the linked owner result for ${owner.id}`),
      "a retry after a lost response reuses the same recorded outcomes");
  } finally { t.done(); }
});

test("a broker refusal of the linked owner result is reported without undoing or inventing the peer result", async () => {
  const t = await setup();
  try {
    const owner = (await t.store.addTask({ from: "you", to: "codex", goal: "Save the file", origin: "human_typed", idempotencyKey: "partial-owner" })).task;
    await t.store.markDelivered([owner.id], "x1");
    await t.call("m9r_result", { token: t.codex, taskId: owner.id, summary: "Waiting for review",
      completion: { status: "incomplete", remainingWork: ["Verify the file"] } });
    const child = (await t.store.addTask({ from: "claude", to: "codex", goal: "Review the file", origin: "agent_initiated",
      standingRuleApplies: true, targetSession: "x1", fromSession: "c1", replyToTaskId: owner.id, idempotencyKey: "partial-child" })).task;
    await t.store.markDelivered([child.id], "x1");
    const remote = createM9rMcpServer({ store: t.store, web: { recordAgentTaskResult: async (token, taskId, summary, completion, handled, reply) =>
      taskId === owner.id ? { ok: false, error: "temporary store refusal" } : (await t.store.recordTaskResult(token, taskId, summary, completion, handled, reply)) } });
    try {
      const report = (remote as unknown as ToolServer)._registeredTools.m9r_result.handler;
      const response = await report({ token: t.codex, taskId: child.id, summary: "File verified", completion: { status: "completed", remainingWork: [] },
        ownerTaskResult: { taskId: owner.id, summary: "Saved file verified", completion: { status: "completed", remainingWork: [] } } });
      assert.match(response.content[0].text, /peer result was recorded, but the linked owner result was not: temporary store refusal/);
      assert.equal(t.store.getTask(child.id)?.receipt?.state, "completed");
      assert.equal(t.store.getTask(owner.id)?.receipt?.state, "uncertain");
    } finally { await remote.close(); }
  } finally { t.done(); }
});

test("explicit task selection survives older operation activity and is invalidated by pause", async () => {
  const dispatched: string[] = [];
  const t = await setup({ web: { taskStageAction: async (_token, taskId) => {
    dispatched.push(taskId); return { ok: true, result: { actionExecuted: true } };
  } } });
  try {
    const older = (await t.store.addTask({ from: "you", to: "codex", goal: "Start work", origin: "human_typed", idempotencyKey: "selection-old" })).task;
    await t.store.markDelivered([older.id], "x1");
    await t.store.claimStageOperation({ handle: "codex", sessionId: "x1", taskId: older.id, operationId: "prior-action", fingerprint: "a".repeat(64) });
    const current = (await t.store.addTask({ from: "you", to: "codex", goal: "Continue handoff", origin: "human_typed", idempotencyKey: "selection-current" })).task;
    await t.store.markDelivered([current.id], "x1");
    const args = { token: t.codex, operationId: "selection-cursor", action: { kind: "cursor", x: 2, y: 3 } };
    await t.call("m9r_stage_action", { ...args, taskId: current.id });
    await t.call("m9r_stage_action", args);
    assert.deepEqual(dispatched, [current.id, current.id]);
    await t.store.pauseTask(current.id);
    await t.store.pauseTask(older.id);
    const next = (await t.store.addTask({ from: "you", to: "codex", goal: "New owner instruction", origin: "human_typed", idempotencyKey: "selection-next" })).task;
    await t.store.markDelivered([next.id], "x1");
    await t.call("m9r_stage_action", args);
    assert.equal(dispatched[2], next.id, "a paused selection cannot retain control");
  } finally { t.done(); }
});

test("a fresh explicitly selected observation can act despite an older task's operation receipt", async () => {
  const dispatched: string[] = [];
  const t = await setup({ web: {
    prepareTaskStage: async () => ({ ok: true }),
    taskStageAction: async (_token, taskId, rawAction) => {
      const action = rawAction as { kind: string };
      if (action.kind === "read_structure") return { ok: true, result: {
        status: "partial", elements: [{ ref: "uia:1", label: "Action", role: "Button", enabled: true,
          actions: ["invoke"], rect: { x: 1, y: 2, width: 50, height: 20 } }],
        fallbackCapture: { dataUrl: "data:image/png;base64,eA==", width: 300, height: 200, capturedAt: new Date().toISOString() }
      } };
      dispatched.push(taskId);
      return { ok: true, result: { outcome: { status: "confirmed" }, operationReceipt: { status: "applied" }, actionExecuted: true } };
    }
  } });
  try {
    const older = (await t.store.addTask({ from: "you", to: "codex", goal: "Original work", origin: "human_typed", idempotencyKey: "observe-old" })).task;
    await t.store.markDelivered([older.id], "x1");
    await t.store.claimStageOperation({ handle: "codex", sessionId: "x1", taskId: older.id, operationId: "old-operation", fingerprint: "b".repeat(64) });
    const current = (await t.store.addTask({ from: "you", to: "codex", goal: "Handoff", origin: "human_typed", idempotencyKey: "observe-current" })).task;
    await t.store.markDelivered([current.id], "x1");
    const observed = JSON.parse(await t.call("m9r_computer_observe", { token: t.codex, taskId: current.id, target: "app-window", appWindowHandle }));
    const target = observed.target;
    const result = JSON.parse(await t.call("m9r_computer_action", { token: t.codex, action: {
      kind: "click", operationId: "handoff-click", targetId: target.targetId, targetRevision: target.revision,
      locator: { kind: "element", ref: "1", snapshotId: target.revision },
      postcondition: { kind: "accessible-control-present", label: "Action" }
    } }));
    assert.notEqual(result.result?.error?.code, "task-context-changed");
    assert.deepEqual(dispatched, [current.id]);
  } finally { t.done(); }
});

test("legacy stage-action image attachments are counted separately from generated captures", async () => {
  const t = await setup({ web: { taskStageAction: async () => ({ ok: true, result: { capture: {
    dataUrl: "data:image/png;base64,AQID", width: 1, height: 1, capturedAt: new Date().toISOString(),
  } } }) } });
  try {
    const task = (await t.store.addTask({ from: "you", to: "codex", goal: "Inspect the current window", origin: "human_typed",
      idempotencyKey: "stage-action-image-delivery" })).task;
    await t.store.markDelivered([task.id], "x1");
    const handler = (t.server as unknown as ToolServer)._registeredTools.m9r_stage_action.handler;
    const response = await handler({ token: t.codex, taskId: task.id, operationId: "stage-image-delivery", action: { kind: "capture" } }) as unknown as {
      content: Array<{ type: string; data?: string; mimeType?: string }>;
    };
    const image = response.content.find(block => block.type === "image");
    assert.deepEqual(image, { type: "image", data: "AQID", mimeType: "image/png" });
    await t.store.flushStageTiming();
    const delivery = t.store.getTask(task.id)?.stageTimingSummary?.["image-delivery"] as {
      count?: number; images?: { count: number; decodedBytes: number; base64Bytes: number; omitted: number };
    } | undefined;
    assert.equal(delivery?.count, 1);
    assert.deepEqual(delivery?.images, { count: 1, decodedBytes: 3, base64Bytes: 4, omitted: 0 });
  } finally { t.done(); }
});

test("Section 6-3B: a complete UIA structure on a key press or typed text ships no screenshot; partial or absent structure still does", async () => {
  let structure: { status: string } | undefined = { status: "complete" };
  const t = await setup({ web: { taskStageAction: async () => ({ ok: true, result: { actionExecuted: true, capture: { dataUrl: "data:image/png;base64,eA==", width: 10, height: 10,
    ownedPopups: [{ dataUrl: "data:image/png;base64,eQ==" }], ...(structure ? { structure } : {}) } } }) } });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Type in Notepad", origin: "human_typed", idempotencyKey: "image-uia-complete" })).task;
    await t.store.markDelivered([work.id], "x1");
    const handler = (t.server as unknown as ToolServer)._registeredTools.m9r_stage_action.handler;
    const images = async (action: unknown, extra: Record<string, unknown> = {}) =>
      (await handler({ token: t.codex, taskId: work.id, appWindowHandle, operationId: `img-${Math.random()}`, action, ...extra })).content.filter(block => block.type === "image").length;
    assert.equal(await images({ kind: "press_key", key: "Enter", view: "app" }), 0, "complete structure: no pixels after a key press");
    assert.equal(await images({ kind: "save_as", path: "C:\\tmp\\a.txt", view: "app" }), 0, "complete structure: no pixels for Save As");
    assert.equal(await images({ kind: "press_key", key: "Enter", view: "app" }, { includeScreenshot: true }), 2, "an explicit request still returns the window and popup pixels");
    assert.equal(await images({ kind: "capture", view: "app" }), 2, "an explicit capture action still returns pixels");
    structure = { status: "partial" };
    assert.equal(await images({ kind: "press_key", key: "Enter", view: "app" }), 2, "partial structure keeps the visual evidence");
    structure = undefined;
    assert.equal(await images({ kind: "press_key", key: "Enter", view: "app" }), 2, "no structure keeps the visual evidence");
  } finally { t.done(); }
});

// T836/T837, 2026-12-13: the owner asked Codex and Claude for one thing in one message. Codex stopped at 23:34:08 without
// getting the answer, and Claude kept waiting in 30-second blocks, because nothing in its inbox said so.
async function sharedOwnerRequest(t: Awaited<ReturnType<typeof setup>>) {
  const assign = async (to: string, session: string, request: string) => {
    const { task } = await t.store.addTask({ from: "you", to, goal: "Codex finds two numbers, Claude adds them", origin: "human_typed",
      ownerRequestId: request, idempotencyKey: `${request}-${to}` });
    await t.store.markDelivered([task.id], session);
    return task;
  };
  return { claude: await assign("claude", "c1", "shared"), codex: await assign("codex", "x1", "shared"), assign };
}

test("teammate outcome: a waiting agent wakes the moment a teammate on the same owner request stops without the answer, once", async () => {
  const t = await setup();
  try {
    const { codex } = await sharedOwnerRequest(t);
    let stoppedAt = 0;
    const stopped = new Promise((done) => setTimeout(done, 300)).then(async () => {
      await t.call("m9r_result", { token: t.codex, taskId: codex.id, summary: "Chrome was blocked, no numbers.",
        completion: { status: "incomplete", remainingWork: ["Read the two numbers"] } });
      stoppedAt = Date.now();
    });
    const text = await t.call("m9r_inbox", { token: t.claude, waitSeconds: 6 });
    const wokeAt = Date.now();
    await stopped;
    assert.match(text, /@codex/); assert.match(text, /Chrome was blocked, no numbers\./); assert.match(text, /Read the two numbers/);
    assert.ok(wokeAt - stoppedAt < 400, `woke ${wokeAt - stoppedAt} ms after the teammate stopped`);
    const again = Date.now();
    const quiet = await t.call("m9r_inbox", { token: t.claude, waitSeconds: 6 });
    assert.doesNotMatch(quiet, /Chrome was blocked/, "the same outcome is not shown twice");
    assert.ok(Date.now() - again < 1_000, "nobody is left working on the request, so there is nothing to wait for");
    assert.match(quiet, /no teammate/i);
  } finally { t.done(); }
});

test("teammate outcome: a failed delivery wakes the waiting agent too, and other requests never do", async () => {
  const t = await setup();
  try {
    const { codex, assign } = await sharedOwnerRequest(t);
    const other = await assign("codex", "x1", "unrelated");
    await t.call("m9r_result", { token: t.codex, taskId: other.id, summary: "Unrelated private answer." });
    const waited = Date.now();
    assert.doesNotMatch(await t.call("m9r_inbox", { token: t.claude, waitSeconds: 1 }), /Unrelated private answer/);
    assert.ok(Date.now() - waited >= 900, "a teammate still working on this request keeps the wait open");
    await t.store.setDelivery(codex.id, { state: "failed", attempts: 1, error: "provider could not start" });
    assert.match(await t.call("m9r_inbox", { token: t.claude, waitSeconds: 6 }), /@codex[^\n]*provider could not start/);
  } finally { t.done(); }
});

test("a teammate's note that lands mid-task is never picked as the task an action belongs to", async () => {
  const prepared: string[] = [];
  const t = await setup({ web: { prepareTaskStage: async (_token: string, taskId: string) => { prepared.push(taskId); return { ok: true }; } } as unknown as WebBrokerClient });
  try {
    const work = (await t.store.addTask({ from: "you", to: "codex", goal: "Use Notepad.", origin: "human_typed", idempotencyKey: "note-work" })).task;
    const note = (await t.store.addTask({ from: "claude", to: "codex", goal: "Title: Timing Leak Exposes Private Key.", origin: "agent_initiated",
      standingRuleApplies: true, coordinationIntent: "message", idempotencyKey: "note-itself" })).task;
    await t.store.markDelivered([work.id, note.id], "x1");
    await t.call("m9r_stage_prepare", { token: t.codex, mode: "owner-preview" });
    assert.deepEqual(prepared, [work.id]);
  } finally { t.done(); }
});

test("an agent finishing the last teammate message is told its own task from the same owner request is still open, and can close it", async () => {
  // Live T852-T856: the pill stamps one ownerRequestId on both root tasks and no broadcastId, so the linked root was never found.
  const t = await setup();
  try {
    const root = async (to: string, request: string) => (await t.store.addTask({ from: "you", to, goal: "Price it, add it up, leave a verdict.",
      origin: "human_typed", ownerRequestId: request, idempotencyKey: `same-request-${request}-${to}` })).task;
    const [mine, theirs, unrelated] = [await root("codex", "pill-1"), await root("claude", "pill-1"), await root("codex", "pill-2")];
    await t.store.markDelivered([mine.id, unrelated.id], "x1");
    await t.call("m9r_result", { token: t.codex, taskId: mine.id, summary: "Price sent; the verdict is being written.",
      completion: { status: "incomplete", remainingWork: ["Verify the teammate wrote the verdict."] } });
    const asked = (await t.store.addTask({ from: "codex", to: "claude", goal: "The price is $329.", origin: "agent_initiated", standingRuleApplies: true,
      fromSession: "x1", targetSession: "c1", idempotencyKey: "same-request-price", a2a: { taskId: theirs.id, conversationId: "price-conversation",
        messageId: "price-message", senderAgentId: "agent-codex", recipientAgentId: "agent-claude", replyDepth: 0, kind: "help-result", summary: "The price is $329." } })).task;
    const result = (await t.store.addTask({ from: "claude", to: "codex", goal: "Teammate result: verdict written.", origin: "agent_initiated",
      standingRuleApplies: true, fromSession: "c1", targetSession: "x1", replyToTaskId: asked.id, idempotencyKey: "same-request-result" })).task;
    await t.store.markDelivered([result.id], "x1");
    const done = { status: "completed", remainingWork: [] };
    const report = (t.server as unknown as ToolServer)._registeredTools.m9r_result.handler;
    const reminded = await report({ token: t.codex, taskId: result.id, summary: "Received.", completion: done });
    assert.match(reminded.content[0].text, new RegExp(`not owner task ${mine.id}`));
    assert.equal(t.store.getTask(mine.id)?.receipt?.state, "uncertain", "the teammate's result alone never completes it");
    await report({ token: t.codex, taskId: result.id, summary: "Received.", completion: done,
      ownerTaskResult: { taskId: mine.id, summary: "Verdict confirmed in Notepad.", completion: done } });
    assert.equal(t.store.getTask(mine.id)?.receipt?.state, "completed");
    assert.equal(t.store.getTask(mine.id)?.delivery?.state ?? "done", "done");
    assert.equal(t.store.getTask(unrelated.id)?.resultSummary, undefined, "another owner request is untouched");
  } finally { t.done(); }
});

test("T985 incoming inbox lookup and incomplete owner report preserve the peer result", async () => {
  const t = await setup();
  const lines:string[]=[];
  try {
    const server=createM9rMcpServer({store:t.store,logMcpCall:line=>lines.push(line)}) as unknown as ToolServer;
    const owner=(await t.store.addTask({from:"you",to:"codex",origin:"human_typed",goal:"finish",ownerRequestId:"pill-one",idempotencyKey:"owner"})).task;
    const other=(await t.store.addTask({from:"you",to:"claude",origin:"human_typed",goal:"check",ownerRequestId:"pill-one",idempotencyKey:"other"})).task;
    await t.store.markDelivered([owner.id],"x1");
    const peer=(await t.store.addTask({from:"claude",to:"codex",origin:"agent_initiated",goal:"verify the score",
      fromSession:"c1",targetSession:"x1",parentTaskId:other.id,standingRuleApplies:true,idempotencyKey:"peer"})).task;
    await t.store.markDelivered([peer.id],"x1");
    const args={token:t.codex,taskId:peer.id};
    const lookup=await server._registeredTools.m9r_inbox.handler({...args,waitSeconds:8}).catch((error:Error)=>error);
    const report={...args,summary:"verified",completion:{status:"completed"},handledPeerTaskIds:[peer.id],
      ownerTaskResult:{taskId:owner.id,summary:"waiting",completion:{status:"incomplete",remainingWork:["check score"]}}};
    const result=await server._registeredTools.m9r_result.handler(report);
    assert.ok(!(lookup instanceof Error));
    assert.match(lookup.content[0].text,/verify the score/);
    assert.match(result.content[0].text,/incomplete/);
    assert.equal(t.store.getTask(peer.id)?.receipt?.state,"completed");
    assert.equal(t.store.getTask(owner.id)?.resultSummary,undefined);
    assert.equal(lines.filter(l=>l.includes("handler-error")).length,0);
  } finally {t.done();}
});

test("Codex wallpaper write and draw use spatial overlay before any desktop drag", async () => {
  const {CODEX_WEB_PREFACE,webAgentPrompt}=await import("../src/lib/native/web-live-sessions");
  const t=await setup();
  try {
    const tools=(t.server as unknown as ToolServer)._registeredTools;
    for (const prompt of [CODEX_WEB_PREFACE,webAgentPrompt("codex",["claude"]),tools.m9r_spatial_overlay.description,
      tools.m9r_stage_action.description,tools.m9r_computer_action.description]) {
      assert.ok(prompt);
      assert.match(prompt.slice(0,500),/wallpaper/i);
      assert.match(prompt.slice(0,500),/m9r_spatial_overlay/);
    }
    const task=(await t.store.addTask({from:"you",to:"codex",goal:"Draw on my wallpaper",origin:"human_typed",idempotencyKey:"ink"})).task;
    const response=await tools.m9r_stage_action.handler({token:t.codex,taskId:task.id,
      action:{kind:"drag",view:"desktop",fromX:1,fromY:2,toX:3,toY:4}}, {requestId:1});
    assert.ok(response.isError);
    assert.match(response.content[0].text,/m9r_spatial_overlay/);
  } finally {t.done();}
});

test("T1119 one MCP program sends one bounded Chrome plan to the native broker",async()=>{
  const requests:unknown[]=[];
  const t=await setup({web:{eyes:async (_token:string,id:string,request:unknown)=>{
    requests.push([id,request]);return {ok:true,sent:4};
  }} as WebBrokerClient});
  try {
    const {task}=await t.store.addTask({from:"you",to:"codex",goal:"Search on YouTube",origin:"human_typed",idempotencyKey:"T1119"});
    await t.store.markDelivered([task.id],"x1");
    const search={role:"edit",label:"Search"};
    const plan={appId:"chrome",operationId:"go",timeoutMs:4800,steps:[{navigate:"https://www.youtube.com/"},
      {waitFor:search},{type:search,text:"mars"},{verify:{...search,value:"mars"}}]};
    await t.call("m9r_computer_program",{token:t.codex,...plan});
    assert.deepEqual(requests,[[task.id,plan]]);
    const mixed={...plan,operationId:"T1124",steps:[{verify:search},{navigate:"https://www.youtube.com/"},{waitFor:search},{click:[400,320]}]};
    await t.call("m9r_computer_program",{token:t.codex,...mixed});
    assert.deepEqual(requests[1],[task.id,mixed]);
  }finally{t.done();}
});

test("world and reflex tools bind the delivered task before broker dispatch",async()=>{
 const requests:unknown[]=[];
 const t=await setup({web:{eyes:async (_token:string,id:string,request:unknown)=>{
   requests.push([id,request]);return {ok:true,version:1};
 }} as WebBrokerClient});
 try {
  const {task}=await t.store.addTask({from:"you",to:"codex",goal:"watch editor",origin:"human_typed",idempotencyKey:"eyes"});
  await t.store.markDelivered([task.id],"x1");
  await t.call("m9r_world",{token:t.codex,action:"wait",after:1,waitMs:40});
  await t.call("m9r_computer_program",{token:t.codex,operationId:"op1",control:"Next",steps:[{click:[5,5]}]});
  assert.deepEqual(requests,[[task.id,{action:"wait",after:1,waitMs:40}],
    [task.id,{operationId:"op1",control:"Next",timeoutMs:2000,steps:[{click:[5,5]}]}]]);
 }finally{t.done();}
});

test("OpenCode null result signs off the pinned claim before provider acknowledgement",async()=>{
  const t=await setup();
  try{
    const {token}=await t.store.issueIdentity("opencode","opencode","m9r-owner-opencode-test");
    const {task}=await t.store.addTask({from:"you",to:"opencode",goal:"referee",origin:"human_typed",idempotencyKey:"ref"});
    await t.store.setDelivery(task.id,{state:"deferred"});
    assert.ok(await t.store.claimProviderDelivery(task.id,token,{handle:"opencode",provider:"opencode",cwd:process.cwd()}));
    await t.call("m9r_result",{token,taskId:null,summary:"Paper won",completion:{status:"completed",remainingWork:[]}});
    assert.equal(t.store.getTask(task.id)?.resultSummary,"Paper won");
  }finally{t.store.close();t.done();}
});
