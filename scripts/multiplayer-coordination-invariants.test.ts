// Section 4-3: the permanent 8-scenario multiplayer coordination gate. Real LocalStore (SQLite), real managed-provider owner (deterministic fake
// provider connections, zero OS/CLI spawns), real dispatch fence, real multiplayer runtime and real MCP tool handlers.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync as removePath } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createManagedProviderOwner } from "@/lib/native/managed-provider-owner";
import { createLocalStore as createLocalStoreBase } from "@/lib/native/local-store";
import { createM9rMcpServer } from "@/lib/native/mcp-server";
import { createMultiplayerDispatchFence, desktopMutationTarget, desktopWindowMutationTarget } from "@/lib/native/multiplayer-dispatch-fence";
import { createMultiplayerRuntime, sharedBroadcastRoot } from "@/lib/native/multiplayer-runtime";
import { ownerWorkflowSteps } from "@/lib/native/owner-workflow";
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

function makeHarness(prefix: string, handles: readonly string[], options: { hang?: boolean; ownerDeliveryTimeoutMs?: number; synthesize?: (signal: AbortSignal) => Promise<string> } = {}): Harness {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const store = createLocalStore(root);
  const connections = new Map<string, ReturnType<typeof scriptedConnection>>();
  const sessions = new Map<string, string>();
  const servers: ReturnType<typeof createM9rMcpServer>[] = [];
  const owner = createManagedProviderOwner({
    agents: handles.map((handle) => ({ handle, provider: handle === "codex" ? "codex" as const : "claude-code" as const, folder: root })),
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
    ...(options.ownerDeliveryTimeoutMs ? { ownerDeliveryTimeoutMs: options.ownerDeliveryTimeoutMs } : {}),
    ...(options.synthesize ? { synthesizeOwnerWorkflow: (_input: unknown, signal: AbortSignal) => options.synthesize!(signal) } : {}),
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
const conn = (h: Harness, handle: string) => h.connections.get(handle)!;
const flat = (value: { content: Array<{ text?: string }> }) => value.content.map((item) => item.text ?? "").join("\n");
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("scenario 1: ordered A -> B on the SAME shared window; B acquires the fence after A settles and the workflow is verified complete", async () => {
  const h = makeHarness("m9r-gate-1-", ["codex", "claude"]);
  try {
    const fence = createMultiplayerDispatchFence({ store: h.store });
    const window = desktopWindowMutationTarget({ pid: 4242, windowId: "notepad-1" });
    const wf = await h.createWorkflow({ requestId: "g1", goal: "codex types in Notepad, then claude appends to the same Notepad window.", agents: ["codex", "claude"], execution: "ordered" });
    const [step1, step2] = wf.steps!.map((step) => step.taskId);
    await waitFor(() => conn(h, "codex").sent.length >= 1, "codex step dispatched");
    assert.equal(conn(h, "claude").sent.length, 0, "step 2 must not start before step 1 settles");
    const a = await fence.begin({ agent: "codex", provider: "codex", sessionId: h.sessions.get("codex")!, operationId: "g1-a", target: window });
    assert.equal(a.ok, true);
    if (a.ok && !a.duplicate) await a.transaction.commit({ status: "applied" });
    await h.call("codex", "m9r_result", { taskId: step1, summary: "typed line one", completion: done });
    conn(h, "codex").release();
    await waitFor(() => conn(h, "claude").sent.length >= 1, "step 2 starts after step 1 settled");
    const b = await fence.begin({ agent: "claude", provider: "claude-code", sessionId: h.sessions.get("claude")!, operationId: "g1-b", target: window });
    assert.equal(b.ok, true, "the same window is not locked to the first agent (no target-identity-conflict)");
    if (b.ok && !b.duplicate) await b.transaction.commit({ status: "applied" });
    await h.call("claude", "m9r_result", { taskId: step2, summary: "appended line two", completion: done });
    conn(h, "claude").release();
    const answer = await settled(h, wf.id);
    assert.equal(answer?.state, "complete");
    assert.doesNotMatch(answer?.answer ?? "", /Unverified|Coverage gap/, "every step was reviewed before synthesis");
  } finally { await h.cleanup(); }
});

test("scenario 1b: a step or peer message ending does not terminate the workflow's shared context; the workflow ending does", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-gate-1b-"));
  const store = createLocalStore(root);
  try {
    const codex = { handle: "codex", provider: "codex", sessionId: "s-codex" };
    const claude = { handle: "claude", provider: "claude-code", sessionId: "s-claude" };
    await store.issueIdentity(codex.handle, codex.provider, codex.sessionId);
    await store.issueIdentity(claude.handle, claude.provider, claude.sessionId);
    const { workflow } = await store.createOwnerWorkflow({ scope: root, requestId: "g1b", goal: "codex then claude share state", lead: "codex", execution: "ordered",
      branches: [{ agent: "codex", cwd: root }, { agent: "claude", cwd: root }] });
    const [s1, s2] = workflow.steps!.map((step) => step.taskId);
    const rosterValue = { runId: "run-gate", agents: [
      { agentId: "agent-codex", branchId: "branch-codex", provider: "codex", handle: "codex" },
      { agentId: "agent-claude", branchId: "branch-claude", provider: "claude-code", handle: "claude" }] };
    const runtime = createMultiplayerRuntime({ roster: rosterValue,
      resolveSharedBroadcastRoot: (taskId, identity, recipient) => sharedBroadcastRoot(store.snapshot().tasks, taskId, identity, recipient),
      lifecycleEvents: store.lifecycleEvents, getTask: store.getTask,
      workflowFinished: (id) => { const wf = store.listOwnerWorkflows(root, "open").find((item) => item.id === id);
        return !wf || ownerWorkflowSteps(wf).every((step) => { const t = store.getTask(step.taskId); return !t || ["completed", "canceled", "failed", "paused"].includes(t.receipt?.state ?? ""); }); } });
    const claim = async (identity: typeof codex, taskId: string) => {
      const token = store.identityTokenFor(identity.handle, identity.sessionId)!;
      assert.ok(await store.claimProviderDelivery(taskId, token, { handle: identity.handle, provider: identity.provider, cwd: root }));
    };
    await claim(codex, s1!);
    const first = runtime.readTaskContext(codex, s1!);
    assert.equal(first.ok, true, first.error);
    const contextId = first.context!.taskId;
    await store.setResult(s1!, "step one done", { status: "completed", remainingWork: [] });
    await pause(50);
    await claim(claude, s2!);
    const mid = runtime.readTaskContext(claude, s2!);
    assert.equal(mid.ok, true, "step 1 ending must not have made the shared context terminal");
    assert.equal(mid.context?.state, "active");
    assert.equal(mid.context?.taskId, contextId, "both steps resolve to one canonical context");
    await store.setResult(s2!, "step two done", { status: "completed", remainingWork: [] });
    await waitFor(() => runtime.readTaskContext(claude, s2!).context?.state !== "active", "the context completes once the workflow's steps have all ended");
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test("scenario 2: ordered A -> B -> A runs three distinct steps in order", async () => {
  const h = makeHarness("m9r-gate-2-", ["codex", "claude"]);
  try {
    const wf = await h.createWorkflow({ requestId: "g2", goal: "codex starts, then claude, then codex finishes.", agents: ["codex", "claude", "codex"], execution: "ordered" });
    const ids = wf.steps!.map((step) => step.taskId);
    assert.equal(new Set(ids).size, 3, "distinct durable step tasks for the repeated agent");
    await waitFor(() => conn(h, "codex").sent.length >= 1, "step 1");
    await h.call("codex", "m9r_result", { taskId: ids[0], summary: "one", completion: done });
    conn(h, "codex").release();
    conn(h, "codex").holdOpen(); // re-arm so codex's third step is held open until the test reports it
    await waitFor(() => conn(h, "claude").sent.length >= 1, "step 2 after step 1");
    assert.equal(conn(h, "codex").sent.length, 1, "step 3 waits for step 2");
    await h.call("claude", "m9r_result", { taskId: ids[1], summary: "two", completion: done });
    conn(h, "claude").release();
    await waitFor(() => conn(h, "codex").sent.length >= 2, "step 3 starts for the same agent after step 2");
    await h.call("codex", "m9r_result", { taskId: ids[2], summary: "three", completion: done });
    conn(h, "codex").release();
    const answer = await settled(h, wf.id);
    assert.equal(answer?.state, "complete");
    for (const id of ids) assert.equal(h.store.getTask(id)?.receipt?.state, "completed");
  } finally { await h.cleanup(); }
});

test("scenario 3: ordinary questions to two agents are independent, create no workflow and hide no text", async () => {
  const h = makeHarness("m9r-gate-3-", ["codex", "claude"]);
  try {
    await h.owner.start();
    const a = await h.owner.deliverOwnerTurn!({ handle: "codex", text: "what is 2+2?", requestId: "g3-a", intent: "work" });
    const b = await h.owner.deliverOwnerTurn!({ handle: "claude", text: "what is 3+3?", requestId: "g3-b", intent: "work" });
    assert.equal(a.ok && b.ok, true);
    await waitFor(() => conn(h, "codex").sent.length >= 1 && conn(h, "claude").sent.length >= 1, "both run independently");
    assert.equal(h.store.listOwnerWorkflows!(h.root, "open").length, 0, "no shared workflow was created");
    for (const result of [a, b]) assert.equal(h.store.getTask((result as { taskId: string }).taskId)?.ownerWorkflowId, undefined);
  } finally { await h.cleanup(); }
});

test("scenario 4: mid-turn teammate evidence is delivered once across four boundary calls, and a handoff does not deadlock the sender", async () => {
  const h = makeHarness("m9r-gate-4-", ["codex", "claude"]);
  try {
    const wf = await h.createWorkflow({ requestId: "g4", goal: "codex and claude each report their own findings.", agents: ["codex", "claude"], execution: "parallel" });
    const codexStep = wf.steps!.find((step) => step.agent === "codex")!.taskId;
    const claudeStep = wf.steps!.find((step) => step.agent === "claude")!.taskId;
    await waitFor(() => conn(h, "codex").sent.length >= 1 && conn(h, "claude").sent.length >= 1, "both dispatched");
    await h.call("claude", "m9r_result", { taskId: claudeStep, summary: "claude findings", completion: done });
    conn(h, "claude").release();
    await waitFor(() => h.store.listOwnerWorkflows!(h.root, "open").find((item) => item.id === wf.id)?.reviewed[claudeStep] === "complete", "claude's step reviewed");
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) seen.push(flat(await h.call("codex", "m9r_agents", {})));
    assert.equal(seen.filter((text) => text.includes("New team evidence")).length, 1, "evidence is delivered exactly once");
    const writes = h.store.listOwnerWorkflows!(h.root, "open").find((item) => item.id === wf.id)!.offered[codexStep];
    assert.deepEqual(writes, [claudeStep]);
  } finally { await h.cleanup(); }
  const h2 = makeHarness("m9r-gate-4b-", ["codex", "claude"]);
  try {
    const wf = await h2.createWorkflow({ requestId: "g4b", goal: "codex then claude, in order.", agents: ["codex", "claude"], execution: "ordered" });
    const step1 = wf.steps![0]!.taskId;
    await waitFor(() => conn(h2, "codex").sent.length >= 1, "codex dispatched");
    await h2.call("codex", "m9r_send", { to: "claude", goal: "please continue from here" });
    await h2.call("codex", "m9r_result", { taskId: step1, summary: "handed off", completion: done });
    assert.equal(h2.store.getTask(step1)?.receipt?.state, "completed", "handing off must not block the sender's own result");
  } finally { await h2.cleanup(); }
});

test("scenario 5a: the pump, the peer bridge and an owner prompt racing for one idle agent never permanently fail a step", async () => {
  const h = makeHarness("m9r-gate-5a-", ["codex", "claude"]);
  try {
    await h.owner.start();
    const [wf] = await Promise.all([
      h.createWorkflow({ requestId: "g5a", goal: "codex and claude each do their part.", agents: ["codex", "claude"], execution: "parallel" }),
      h.owner.deliverOwnerTurn!({ handle: "codex", text: "side question", requestId: "g5a-q", intent: "work" }),
      h.owner.deliverOwnerTurn!({ handle: "claude", text: "another side question", requestId: "g5a-r", intent: "work" }),
    ]);
    for (let i = 0; i < 30; i++) {
      for (const step of wf.steps!) assert.notEqual(h.store.getTask(step.taskId)?.receipt?.state, "failed", "a lost dispatch race defers the step, never fails it");
      await pause(15);
    }
    conn(h, "codex").release();
    conn(h, "claude").release();
    await waitFor(() => conn(h, "codex").sent.length >= 1 && conn(h, "claude").sent.length >= 1, "every agent ran");
  } finally { await h.cleanup(); }
});

test("scenario 5b: pausing an agent defers its workflow step without failing it, and resume completes the workflow", async () => {
  const h = makeHarness("m9r-gate-5b-", ["codex", "claude"]);
  try {
    const wf = await h.createWorkflow({ requestId: "g5b", goal: "codex then claude, in order.", agents: ["codex", "claude"], execution: "ordered" });
    const [step1, step2] = wf.steps!.map((step) => step.taskId);
    await waitFor(() => conn(h, "codex").sent.length >= 1, "step 1 running");
    await h.call("codex", "m9r_result", { taskId: step1, summary: "done one", completion: done });
    h.owner.pauseAll?.(); // codex's turn is still open, so step 2 cannot have been dispatched yet
    await pause(400);
    assert.notEqual(h.store.getTask(step2!)?.receipt?.state, "failed", "a paused agent's step stays deferred, never failed");
    assert.equal(conn(h, "claude").sent.length, 0);
    conn(h, "codex").release();
    await h.owner.resume!("codex");
    await h.owner.resume!("claude");
    await waitFor(() => conn(h, "claude").sent.length >= 1, "the deferred step runs after resume");
    await h.call("claude", "m9r_result", { taskId: step2, summary: "done two", completion: done });
    conn(h, "claude").release();
    assert.equal((await settled(h, wf.id))?.state, "complete");
  } finally { await h.cleanup(); }
});

test("scenario 6a: canceling a workflow cancels its steps and stray workflow traffic and leaves unrelated approvals untouched", async () => {
  const h = makeHarness("m9r-gate-6a-", ["codex", "claude"]);
  try {
    const wf = await h.createWorkflow({ requestId: "g6a", goal: "codex then claude, in order.", agents: ["codex", "claude"], execution: "ordered" });
    const [step1, step2] = wf.steps!.map((step) => step.taskId);
    await waitFor(() => conn(h, "codex").sent.length >= 1, "step 1 running");
    const stray = (await h.store.addTask({ from: "claude", to: "codex", goal: "reply traffic", origin: "agent_initiated", ownerWorkflowId: wf.id,
      ownerRequestId: wf.requestId, idempotencyKey: "g6a-stray", standingRuleApplies: true } as Parameters<typeof h.store.addTask>[0])).task;
    await h.store.setDelivery(stray.id, { state: "deferred" });
    const unrelated = (await h.store.addTask({ from: "claude", to: "codex", goal: "an unrelated request needing approval", origin: "agent_initiated",
      idempotencyKey: "g6a-unrelated", fromSession: h.sessions.get("claude")! } as Parameters<typeof h.store.addTask>[0])).task;
    const result = await h.owner.cancelSharedOwnerWorkflow!(["codex", "claude"], step1);
    assert.ok(!Array.isArray(result) && (result as { taskIds: readonly string[] }).taskIds.includes(step1!));
    assert.equal(h.store.getTask(step1!)?.receipt?.state, "canceled");
    assert.equal(h.store.getTask(step2!)?.receipt?.state, "canceled");
    assert.equal(h.store.getTask(stray.id)?.receipt?.state, "canceled", "non-step workflow traffic is canceled too");
    assert.notEqual(h.store.getTask(unrelated.id)?.receipt?.state, "canceled", "an unrelated task is untouched");
    assert.equal(h.store.getTask(unrelated.id)?.approval, unrelated.approval);
  } finally { await h.cleanup(); }
});

test("scenario 6b: canceling during synthesis aborts the in-flight synthesis", async () => {
  let aborted = false; let started = false;
  const h = makeHarness("m9r-gate-6b-", ["codex", "claude"], { synthesize: (signal) => new Promise<string>((_resolve, reject) => {
    started = true;
    signal.addEventListener("abort", () => { aborted = true; reject(new Error("aborted")); });
  }) });
  try {
    const wf = await h.createWorkflow({ requestId: "g6b", goal: "codex and claude, in parallel.", agents: ["codex", "claude"], execution: "parallel" });
    const ids = wf.steps!.map((step) => step.taskId);
    await waitFor(() => conn(h, "codex").sent.length >= 1 && conn(h, "claude").sent.length >= 1, "both running");
    for (const [handle, id] of [["codex", ids[0]], ["claude", ids[1]]] as const) {
      await h.call(handle, "m9r_result", { taskId: id, summary: `${handle} done`, completion: done });
      conn(h, handle).release();
    }
    await waitFor(() => started, "synthesis started");
    await h.owner.cancelSharedOwnerWorkflow!(["codex", "claude"], ids[0]);
    await waitFor(() => aborted, "synthesis was aborted by the cancel");
  } finally { await h.cleanup(); }
});

test("scenario 7a: a broker restart fences the in-flight step uncertain without replay, and an interrupted synthesis replays cleanly", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-gate-7a-"));
  const store = createLocalStore(root);
  try {
    const { workflow } = await store.createOwnerWorkflow({ scope: root, requestId: "g7a", goal: "codex then claude, in order.", lead: "codex", execution: "ordered",
      branches: [{ agent: "codex", cwd: root }, { agent: "claude", cwd: root }] });
    const step1 = workflow.steps![0]!.taskId;
    await store.setDelivery(step1, { state: "sending", attempts: 1, submittedAt: new Date().toISOString() });
    const scripted = new Map<string, ReturnType<typeof scriptedConnection>>();
    const reopened = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }, { handle: "claude", provider: "claude-code", folder: root }],
      storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
      createConnection: (profile) => { const s = scriptedConnection(profile); scripted.set(profile.handle, s); return s.connection; } });
    try {
      await reopened.start();
      await waitFor(() => store.getTask(step1)?.receipt?.state === "uncertain", "the in-flight step is fenced uncertain");
      assert.equal(scripted.get("codex")?.sent.length ?? 0, 0, "the interrupted attempt is never replayed");
    } finally { await reopened.shutdown(); }
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
  const root2 = mkdtempSync(join(tmpdir(), "m9r-gate-7a2-"));
  const store2 = createLocalStore(root2);
  try {
    const { workflow } = await store2.createOwnerWorkflow({ scope: root2, requestId: "g7a2", goal: "two parallel steps", lead: "codex", execution: "parallel",
      branches: [{ agent: "codex", cwd: root2 }, { agent: "claude", cwd: root2 }] });
    for (const step of workflow.steps!) {
      await store2.setResult(step.taskId, "done", { status: "completed", remainingWork: [] });
      await store2.reviewOwnerWorkflowBranch(step.taskId, "complete");
    }
    const claim = await store2.claimOwnerWorkflowSynthesis(workflow.id);
    assert.ok(claim, "synthesis claimed");
    await store2.reconcileOwnerWorkflows(root2);
    assert.equal(store2.listOwnerWorkflows(root2, "open").find((item) => item.id === workflow.id)?.state, "collecting", "an interrupted synthesis returns to collecting");
    assert.ok(await store2.claimOwnerWorkflowSynthesis(workflow.id), "and can be claimed again");
  } finally { store2.close(); rmSync(root2, { recursive: true, force: true }); }
});

test("scenario 7b: a hung 'submitted' turn is fenced uncertain, interrupted and frees the connection", async () => {
  const h = makeHarness("m9r-gate-7b-", ["codex"], { hang: true, ownerDeliveryTimeoutMs: 80 });
  try {
    await h.owner.start();
    const first = await h.owner.deliverOwnerTurn!({ handle: "codex", text: "do it", requestId: "g7b-1", intent: "work" });
    const taskId = (first as { taskId: string }).taskId;
    await waitFor(() => h.store.getTask(taskId)?.delivery?.state === "uncertain", "marked uncertain");
    assert.ok(conn(h, "codex").interrupted.includes(taskId));
    conn(h, "codex").behavior.hangAfterSubmitted = false;
    await h.owner.deliverOwnerTurn!({ handle: "codex", text: "next", requestId: "g7b-2", intent: "work" });
    await waitFor(() => conn(h, "codex").sent.length >= 2, "the next turn starts");
  } finally { await h.cleanup(); }
});

test("scenario 7c: creating a workflow at 1,999 stored tasks prunes old resolved history instead of locking out", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-gate-7c-"));
  const seed = createLocalStore(root);
  const { task } = await seed.addTask({ from: "you", to: "codex", goal: "old", origin: "human_typed", idempotencyKey: "old-0" });
  await seed.setResult(task.id, "done", { status: "completed", remainingWork: [] });
  seed.close();
  // Seed 1,998 more resolved, delivered, long-finished tasks directly: 1,999 awaits through addTask rewrite the whole state each time.
  const db = new DatabaseSync(join(root, "state.db"));
  const state = JSON.parse((db.prepare("SELECT value FROM kv WHERE id = 1").get() as { value: string }).value) as { tasks: Array<Record<string, unknown>>; nextTaskNo: number };
  const old = new Date(Date.now() - 90 * 24 * 3_600_000).toISOString();
  const template = state.tasks[0]!;
  state.tasks = Array.from({ length: 1_999 }, (_, index) => ({ ...structuredClone(template), id: `T${index + 1}`, seq: index + 1,
    idempotencyKey: `old-${index}`, createdAt: old, deliveredAt: old }));
  state.nextTaskNo = 2_000;
  db.prepare("UPDATE kv SET value = ? WHERE id = 1").run(JSON.stringify(state));
  db.prepare("UPDATE meta SET rev = rev + 1 WHERE id = 1").run();
  db.close();
  const store = createLocalStore(root);
  try {
    assert.equal(store.snapshot().tasks.length, 1_999);
    const created = await store.createOwnerWorkflow({ scope: root, requestId: "g7c", goal: "fresh shared work", lead: "codex", execution: "ordered",
      branches: [{ agent: "codex", cwd: root }, { agent: "claude", cwd: root }] });
    assert.equal(created.created, true, "old resolved history was pruned to make room");
    assert.ok(store.snapshot().tasks.length <= 2_000);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test("scenario 7d: a retried owner task (attempts >= 2) still records its result", async () => {
  const h = makeHarness("m9r-gate-7d-", ["codex", "claude"]);
  try {
    const wf = await h.createWorkflow({ requestId: "g7d", goal: "codex and claude.", agents: ["codex", "claude"], execution: "parallel" });
    const step = wf.steps!.find((item) => item.agent === "codex")!.taskId;
    await waitFor(() => conn(h, "codex").sent.length >= 1, "dispatched");
    await h.store.setDelivery(step, { state: "sending", attempts: 2 });
    await h.call("codex", "m9r_result", { taskId: step, summary: "retried and finished", completion: done });
    assert.equal(h.store.getTask(step)?.receipt?.state, "completed");
  } finally { await h.cleanup(); }
});

test("scenario 8: durable desktop|physical vs desktop-window fence blocks across a restart and recovers after observeSurface", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-gate-8-"));
  const store = createLocalStore(root);
  try {
    const fence = createMultiplayerDispatchFence({ store });
    const window = desktopWindowMutationTarget({ pid: 9001, windowId: "w8" });
    const physical = desktopMutationTarget();
    const a = await fence.begin({ agent: "codex", provider: "codex", sessionId: "s1", operationId: "g8-a", target: window });
    assert.equal(a.ok, true);
    const blocked = await fence.begin({ agent: "claude", provider: "claude-code", sessionId: "s2", operationId: "g8-b", target: physical });
    assert.equal(blocked.ok, false, "desktop-wide input is fenced while a window mutation is in flight");
    if (a.ok && !a.duplicate) await a.transaction.commit({ status: "uncertain" });
    const restarted = createMultiplayerDispatchFence({ store });
    const stillBlocked = await restarted.begin({ agent: "claude", provider: "claude-code", sessionId: "s2", operationId: "g8-c", target: physical });
    assert.equal(stillBlocked.ok, false, "the unresolved window claim is durable across a restart");
    await restarted.observeSurface(window.surfaceId);
    const recovered = await restarted.begin({ agent: "claude", provider: "claude-code", sessionId: "s2", operationId: "g8-d", target: physical });
    assert.equal(recovered.ok, true, "a fresh observation resolves the claim");
    if (recovered.ok && !recovered.duplicate) await recovered.transaction.commit({ status: "applied" });
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test("4-3 #18: a failed durable context write is surfaced on the next operation, not swallowed", async () => {
  const delivered: string[] = [];
  let failing = true;
  const runtime = createMultiplayerRuntime({ roster: { runId: "run-persist", agents: [
      { agentId: "agent-codex", branchId: "b-codex", provider: "codex", handle: "codex" },
      { agentId: "agent-claude", branchId: "b-claude", provider: "claude-code", handle: "claude" }] },
    delivery: (message) => { delivered.push(message.messageId); return { ok: true, taskId: `T${delivered.length}` }; },
    persistTaskContext: async () => { if (failing) throw new Error("disk full"); } });
  const send = (key: string, replyToMessageId?: string) => runtime.sendFromHandle("codex", "codex", { to: "claude", taskId: "persist-work", kind: "update", summary: `update ${key}`,
    progressKind: "observation", progressFingerprint: `state-${key}`, idempotencyKey: key, ...(replyToMessageId ? { replyToMessageId } : {}) });
  const firstSend = send("one");
  assert.ok(firstSend.ok);
  await pause(30);
  const second = send("two", firstSend.message.messageId);
  assert.equal(second.ok, false, "the previous write failed, so the next operation reports the real store error");
  if (!second.ok) assert.match(second.error, /could not durably save|disk full/i);
});

test("5-1 #20: stopAll halts dispatch; only the owner's resume lifts it, with no broker restart", async () => {
  const h = makeHarness("m9r-gate-s51-", ["codex"]);
  try {
    await h.owner.start();
    const first = await h.owner.deliverOwnerTurn!({ handle: "codex", text: "first", requestId: "s51-1", intent: "work" });
    assert.equal(first.ok, true);
    await waitFor(() => conn(h, "codex").sent.length >= 1, "first turn running");
    h.owner.stopAll!();
    const blocked = await h.owner.deliverOwnerTurn!({ handle: "codex", text: "while halted", requestId: "s51-2", intent: "work" });
    assert.equal(blocked.ok, false, "stopAll blocks further dispatch");
    assert.equal(conn(h, "codex").sent.length, 1, "nothing new reached the provider while halted");
    conn(h, "codex").release();
    await h.owner.resume!("codex"); // the owner-only control: owner pipe -> sessions.resume
    const after = await h.owner.deliverOwnerTurn!({ handle: "codex", text: "after resume", requestId: "s51-3", intent: "work" });
    assert.equal(after.ok, true, "the owner un-halted the supervisor without restarting the broker ");
    await waitFor(() => conn(h, "codex").sent.some((entry) => String(JSON.stringify(entry)).includes("after resume")), "the new turn dispatches ");
  } finally { await h.cleanup(); }
});
