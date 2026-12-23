// Section 4-2: dispatcher actor, workflow scheduling, ordering cues and the hung-"submitted" watchdog, driven through the real
// owner + LocalStore + MCP tools with deterministic fake provider connections (no OS, no CLI, no network).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync as removePath } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createManagedProviderOwner } from "@/lib/native/managed-provider-owner";
import { createLocalStore as createLocalStoreBase } from "@/lib/native/local-store";
import { createM9rMcpServer } from "@/lib/native/mcp-server";
import { orderOwnerWorkflowAgents, ownerWorkflowExecution } from "@/lib/native/owner-workflow";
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
function rmSync(path: Parameters<typeof removePath>[0], options: Parameters<typeof removePath>[1]) {
  const root = String(path);
  for (const store of testStores.get(root) ?? []) store.close();
  testStores.delete(root);
  removePath(path, options);
}

/** A scriptable connection: each call to `send` consumes the next queued response plan
 * (accept, then optionally emit tool/text events, then a result or nothing at all), and
 * blocks on a gate the test controls so a turn can be held open deliberately. */
function scriptedConnection(profile: ManagedProviderConnectionProfile, behavior: { hangAfterSubmitted: boolean } = { hangAfterSubmitted: false }) {
  let generation = 0;
  let status: ManagedProviderConnectionSnapshot["status"] = "stopped";
  const modelApply: ManagedProviderModelApply = { ok: true, applies: "next-turn" };
  const sent: ManagedProviderTask[] = [];
  const interrupted: string[] = [];
  // Held open by default: the provider's own "result" event (its turn ending) must not
  // fire until the test lets it, so a tool call the test makes mid-turn (m9r_result) lands
  // before that turn's result is processed -- matching a real agent's call order, where
  // the agent calls the tool DURING its turn and the turn concludes afterward.
  let hangRelease = () => {};
  let release = () => {};
  let gate: Promise<void> | undefined = new Promise<void>((resolve) => { release = resolve; });
  const holdOpen = () => { gate = new Promise<void>((resolve) => { release = resolve; }); };
  const connection: ManagedProviderConnection = {
    profile,
    start: async () => { generation += 1; status = "ready"; return { connectionId: profile.connectionId, generation }; },
    send: async function* (task: ManagedProviderTask): AsyncIterable<ManagedProviderEvent> {
      sent.push(task);
      if (behavior.hangAfterSubmitted) {
        yield { kind: "submitted" } as ManagedProviderEvent;
        await new Promise<void>((resolve) => { hangRelease = resolve; });
        return;
      }
      yield { kind: "accepted" };
      if (gate) await gate;
      yield { kind: "result", text: "done", isError: false };
    },
    interrupt: async (taskId: string) => { interrupted.push(taskId); hangRelease(); },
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
  return { connection, sent, interrupted, holdOpen, release: () => release(), behavior };
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 500 && !predicate(); attempt++) await new Promise(done => setTimeout(done, 10));
  assert.ok(predicate(), `timed out waiting for: ${label}`);
}

type Harness = {
  root: string;
  store: ReturnType<typeof createLocalStore>;
  owner: ReturnType<typeof createManagedProviderOwner>;
  connections: Map<string, ReturnType<typeof scriptedConnection>>;
  sessions: Map<string, string>;
  servers: ReturnType<typeof createM9rMcpServer>[];
  call: (handle: string, name: string, args: Record<string, unknown>) => Promise<{ content: Array<{ text?: string }> }>;
  createWorkflow: (input: { requestId: string; goal: string; agents: string[]; execution?: "parallel" | "ordered" }) => Promise<import("@/lib/native/owner-workflow").OwnerWorkflow>;
  cleanup: () => Promise<void>;
};

function makeHarness(prefix: string, handles: readonly string[], options: { hang?: boolean; ownerDeliveryTimeoutMs?: number; onEvent?: (event: import("@/lib/native/web-ui-bridge").SessionEvent) => void } = {}): Harness {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const store = createLocalStore(root);
  const connections = new Map<string, ReturnType<typeof scriptedConnection>>();
  const sessions = new Map<string, string>();
  const servers: ReturnType<typeof createM9rMcpServer>[] = [];
  const owner = createManagedProviderOwner({
    agents: handles.map((handle) => ({ handle, provider: handle === "codex" ? "codex" as const : handle === "opencode" ? "opencode" as const : "claude-code" as const, folder: root })),
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
    ...(options.ownerDeliveryTimeoutMs ? { ownerDeliveryTimeoutMs: options.ownerDeliveryTimeoutMs } : {}),
    ...(options.onEvent ? { onEvent: options.onEvent } : {}),
    createConnection: (profile, context) => {
      sessions.set(profile.handle, context.sessionId);
      const scripted = scriptedConnection(profile, { hangAfterSubmitted: options.hang === true });
      connections.set(profile.handle, scripted);
      return scripted.connection;
    },
  });
  const call = async (handle: string, name: string, args: Record<string, unknown>) => {
    const index = handles.indexOf(handle);
    const server = servers[index] ?? createM9rMcpServer({ store });
    servers[index] = server;
    const tools = (server as unknown as { _registeredTools: Record<string, { handler(args: unknown): Promise<{ content: Array<{ text?: string }> }> }> })._registeredTools;
    await waitFor(() => !!store.identityTokenFor(handle, sessions.get(handle)!), `identity token for ${handle}`);
    return tools[name].handler({ token: store.identityTokenFor(handle, sessions.get(handle)!)!, ...args });
  };
  let started = false;
  const createWorkflow = async (input: { requestId: string; goal: string; agents: string[]; execution?: "parallel" | "ordered" }) => {
    if (!started) { started = true; await owner.start(); }
    await owner.deliverOwnerWorkflow!({ agents: input.agents, text: input.goal, requestId: input.requestId, execution: input.execution });
    const workflow = store.listOwnerWorkflows!(root, "open").find((item) => item.requestId === input.requestId);
    if (!workflow) throw new Error(`workflow ${input.requestId} was not created`);
    return workflow;
  };
  const cleanup = async () => {
    for (const connection of connections.values()) connection.release();
    for (const server of servers) if (server) await server.close();
    await owner.shutdown();
    await new Promise((resolve) => setTimeout(resolve, 50));
    rmSync(root, { recursive: true, force: true });
  };
  return { root, store, owner, connections, sessions, servers, call, createWorkflow, cleanup };
}


async function settled(h: Harness, id: string) {
  await waitFor(() => !h.store.listOwnerWorkflows!(h.root, "open").some((item) => item.id === id), `workflow ${id} settles`);
  return h.store.listOwnerWorkflows!(h.root, "answers").find((item) => item.id === id);
}
const done = { status: "completed" as const, remainingWork: [] };

test("4-2 #7: the pump and an owner prompt racing for one idle agent never permanently fail the workflow step", async () => {
  const h = makeHarness("m9r-disp-race-", ["codex", "claude"]);
  try {
    await h.owner.start();
    const [wf] = await Promise.all([
      h.createWorkflow({ requestId: "race-1", goal: "codex and claude each do their own part.", agents: ["codex", "claude"], execution: "parallel" }),
      h.owner.deliverOwnerTurn!({ handle: "codex", text: "hello codex", requestId: "owner-turn-1", intent: "work" }),
    ]);
    const codexStep = wf.steps!.find((step) => step.agent === "codex")!.taskId;
    for (let i = 0; i < 40; i++) {
      assert.notEqual(h.store.getTask(codexStep)?.receipt?.state, "failed", "losing the dispatch race must defer the step, not fail it");
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    h.connections.get("codex")!.release();
    await waitFor(() => (h.connections.get("codex")?.sent.length ?? 0) >= 2, "both the owner prompt and the workflow step eventually run on codex");
  } finally { await h.cleanup(); }
});

test("4-2 #6/#8: the peer bridge waits for a handed-off step's predecessors, and a handed-off step that ends without m9r_result settles incomplete", async () => {
  const h = makeHarness("m9r-disp-handoff-", ["codex", "claude"]);
  try {
    const wf = await h.createWorkflow({ requestId: "handoff-1", goal: "codex starts, then claude finishes.", agents: ["codex", "claude"], execution: "ordered" });
    const codexStep = wf.steps![0]!.taskId;
    await waitFor(() => (h.connections.get("codex")?.sent.length ?? 0) >= 1, "codex step dispatched");
    await h.call("codex", "m9r_send", { to: "claude", goal: "please finish the second half" });
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(h.connections.get("claude")!.sent.length, 0, "the handoff must not be delivered while its predecessor step is unsettled");
    await h.call("codex", "m9r_result", { taskId: codexStep, summary: "first half done", completion: done });
    h.connections.get("codex")!.release();
    await waitFor(() => (h.connections.get("claude")?.sent.length ?? 0) >= 1, "claude receives the handoff once codex settled");
    h.connections.get("claude")!.release(); // claude's turn ends WITHOUT calling m9r_result
    const answer = await settled(h, wf.id);
    assert.equal(answer?.state, "incomplete", "a step whose turn ended without m9r_result is auto-recorded incomplete, never stuck open");
  } finally { await h.cleanup(); }
});

test("4-2: a hung 'submitted' provider turn is fenced uncertain, interrupted, and frees the connection", async () => {
  const h = makeHarness("m9r-disp-watchdog-", ["codex"], { hang: true, ownerDeliveryTimeoutMs: 80 });
  try {
    await h.owner.start();
    const first = await h.owner.deliverOwnerTurn!({ handle: "codex", text: "do the thing", requestId: "hang-1", intent: "work" });
    assert.equal(first.ok, true);
    const taskId = (first as { taskId: string }).taskId;
    await waitFor(() => h.store.getTask(taskId)?.delivery?.state === "uncertain", "the hung turn is marked uncertain");
    assert.ok(h.connections.get("codex")!.interrupted.includes(taskId), "the hung provider turn was interrupted");
    h.connections.get("codex")!.behavior.hangAfterSubmitted = false;
    const next = await h.owner.deliverOwnerTurn!({ handle: "codex", text: "second request", requestId: "hang-2", intent: "work" });
    assert.equal(next.ok, true);
    await waitFor(() => (h.connections.get("codex")?.sent.length ?? 0) >= 2, "the freed connection starts the next turn");
  } finally { await h.cleanup(); }
});

test("4-2 #16: ordering cues and leading @mentions decide step order and execution mode", () => {
  const agents = ["opencode", "codex"];
  assert.deepEqual(orderOwnerWorkflowAgents("OpenCode should go after Codex", agents), ["codex", "opencode"]);
  assert.equal(ownerWorkflowExecution("OpenCode should go after Codex", agents), "ordered");
  assert.deepEqual(orderOwnerWorkflowAgents("@opencode @codex, Codex calculate X then pass it to OpenCode", agents), ["codex", "opencode"]);
  assert.equal(ownerWorkflowExecution("@opencode @codex, Codex calculate X then pass it to OpenCode", agents), "ordered");
  assert.deepEqual(orderOwnerWorkflowAgents("Codex do X and OpenCode do Y with the result", agents), ["codex", "opencode"]);
  assert.equal(ownerWorkflowExecution("Codex do X and OpenCode do Y with the result", agents), "ordered");
  assert.equal(ownerWorkflowExecution("codex and opencode, answer separately", agents), undefined);
});

test("6-1: a plain-text owner turn whose prose mentions 'desktop' is not stamped 'Not verified in the desktop app'", async () => {
  const events: import("@/lib/native/web-ui-bridge").SessionEvent[] = [];
  const h = makeHarness("m9r-s61-footer-", ["codex"], { onEvent: (event) => events.push(event) });
  try {
    await h.owner.start();
    const turn = await h.owner.deliverOwnerTurn!({ handle: "codex", text: 'reply with "un-halt verified" (no desktop actions needed)', requestId: "s61-footer", intent: "work" });
    assert.equal(turn.ok, true);
    h.connections.get("codex")!.release();
    await waitFor(() => events.some((event) => event.kind === "result"), "the turn's result is emitted");
    const result = events.find((event) => event.kind === "result") as { text: string };
    assert.doesNotMatch(result.text, /Not verified/, "no desktop tool was used, so this is a plain-text turn; user prose is not a control gate");
  } finally { await h.cleanup(); }
});

test("6-1: '@codex @claude Codex ... Then Claude ... Then Codex ...' produces three ordered steps [codex, claude, codex]", async () => {
  const h = makeHarness("m9r-s61-seq-", ["codex", "claude"]);
  try {
    const text = '@codex @claude Codex, add "Step 1 by Codex" to the open Notepad window. Then Claude, add "Step 2 by Claude". Then Codex, add "Step 3 by Codex".';
    const wf = await h.createWorkflow({ requestId: "s61-seq", goal: text, agents: ["codex", "claude"], execution: "ordered" });
    assert.deepEqual(wf.steps!.map((step) => step.agent), ["codex", "claude", "codex"]);
  } finally { await h.cleanup(); }
});

test("6-1: a two-agent ordered request with no repeated naming stays two steps", async () => {
  const h = makeHarness("m9r-s61-two-", ["codex", "claude"]);
  try {
    const wf = await h.createWorkflow({ requestId: "s61-two", goal: "@codex @claude Codex, compute 347 * 89 in Calculator. Then pass the result to Claude, who types it in Notepad.", agents: ["codex", "claude"], execution: "ordered" });
    assert.deepEqual(wf.steps!.map((step) => step.agent), ["codex", "claude"]);
  } finally { await h.cleanup(); }
});

test("simultaneous desktop branches do not queue repeated mentions as dependent turns", async () => {
  const h = makeHarness("m9r-concurrent-", ["claude", "codex"]);
  try {
    const goal = "yo @claude @codex work at the same time. @codex start, then switch windows. @claude add notes then join @codex. Both must wait until both are ready. @claude draw.";
    const agents = ["claude", "codex"];
    const wf = await h.createWorkflow({ requestId: "simultaneous", goal, agents, execution: ownerWorkflowExecution(goal, agents) });
    assert.deepEqual(wf.steps!.map(s => [s.agent, s.dependsOn]), [["claude", []], ["codex", []]]);
  } finally { await h.cleanup(); }
});

for (const action of ["stop", "cancelOwnerTurn"] as const) test("interrupt-ack releases the provider slot before iterator exit: " + action, async () => {
  const h = makeHarness("m9r-slot-", ["codex", "claude"]);
  try {
    await h.owner.start();
    const first = await h.owner.deliverOwnerTurn!({ handle: "codex", text: "first job", requestId: "slot-first", intent: "work" });
    assert.ok(first.ok);
    const connection = h.connections.get("codex")!;
    await waitFor(() => connection.sent.length === 1, "first turn starts");
    const start = performance.now();
    await h.owner[action]!("codex", (first as { taskId: string }).taskId);
    await h.createWorkflow({ requestId: "slot-next", goal: "work together", agents: ["codex", "claude"], execution: "parallel" });
    await waitFor(() => connection.sent.length === 2, "next turn starts with prior stream held open");
    assert.ok(performance.now() - start < 2000);
  } finally { await h.cleanup(); }
});

test("broker-frame publication avoids synchronous selection probes and renames", async t => {
  const fs = (await import("node:fs")).default;
  const { syncBuiltinESMExports } = await import("node:module");
  const { writeDesktopPillStateAsync } = await import("@/lib/native/desktop-pill-state");
  const h = makeHarness("m9r-frame-", ["codex", "claude"]);
  try {
    await h.owner.start();
    const probes = t.mock.method(fs, "existsSync");
    const renames = t.mock.method(fs, "renameSync");
    syncBuiltinESMExports();
    const models = h.owner.modelState();
    await writeDesktopPillStateAsync(h.root, { models } as never);
    const calls = [...probes.mock.calls, ...renames.mock.calls].filter(c => /managed-provider-model-selections|desktop-pill-state/.test(String(c.arguments[0])));
    assert.deepEqual(calls.map(c => String(c.arguments[0])), []);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await h.cleanup();
  }
});

test("busy-adapter leaves a peer message deferred until ready and delivers once", async () => {
  const h = makeHarness("m9r-busy-peer-", ["codex", "claude"]);
  try {
    await h.owner.start();
    const peer = h.connections.get("claude")!;
    const status = peer.connection.status.bind(peer.connection);
    peer.connection.status = () => ({ ...status(), status: "working" });
    await h.call("codex", "m9r_send", { to: "claude", goal: "The screen starts at 275,300" });
    const task = h.store.tasksFor("claude").find(t => t.from === "codex")!;
    await h.store.setDelivery(task.id, { state: "deferred" });
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.equal(h.store.getTask(task.id)?.delivery?.state, "deferred");
    peer.connection.status = status;
    await waitFor(() => peer.sent.length === 1, "peer receives deferred coordinates");
    assert.equal(h.store.getTask(task.id)?.delivery?.attempts, 1);
  } finally { await h.cleanup(); }
});

test("8G T1149 authenticated work after submitted survives the confirmation deadline",async()=>{
 const h=makeHarness("isolated-8g-",["opencode"],{hang:true,ownerDeliveryTimeoutMs:800});
 try{
  await h.owner.start();
  const first=await h.owner.deliverOwnerTurn!({handle:"opencode",text:"Write three lines in Notepad",requestId:"regression-g",intent:"work"});
  assert.equal(first.ok,true);
  const taskId=(first as {taskId:string}).taskId;
  await waitFor(()=>!!h.store.getTask(taskId)?.delivery?.submittedAt,"submission");
  const token=h.store.identityTokenFor("opencode",h.sessions.get("opencode")!)!;
  assert.equal(await h.store.recordOwnerProviderActivity(taskId,token,"authenticated-active"),true);
  const before=h.store.getTask(taskId)?.delivery?.authenticatedActiveAt;
  assert.ok(before);
  await new Promise(done=>setTimeout(done,1050));
  assert.equal(h.store.getTask(taskId)?.delivery?.authenticatedActiveAt,before);
  assert.ok(!h.connections.get("opencode")!.interrupted.includes(taskId),"the owner interrupted authenticated work despite the recorded activity");
  assert.notEqual(h.store.getTask(taskId)?.delivery?.state,"uncertain");
 }finally{await h.cleanup()}
});
