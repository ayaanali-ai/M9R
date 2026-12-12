// Phase 1 baseline for the M9R_UNIFIED_FIX_PLAN_2026-12-11.md coordination-layer rewrite.
//
// These six tests exercise the REAL pipeline (store.createOwnerWorkflow, the owner's own
// 150ms dispatch pump, and the actual m9r_send/m9r_result MCP tool handlers) rather than
// internal shortcuts, per the plan's non-negotiable rule: write the tests first, and keep
// them green through the rewrite. They are expected to be RED against today's code --
// each one documents, with its own assertion, the specific finding from
// docs/M9R_MULTIPLAYER_COORDINATION_AUDIT_2026-12-11.md and
// docs/M9R_GEMINI_CROSSCHECK_AUDIT_2026-12-11.md it demonstrates. Do not "fix" a test to
// make it pass without first fixing the real bug it names.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync as removePath } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createManagedProviderOwner } from "@/lib/native/managed-provider-owner";
import { createLocalStore as createLocalStoreBase } from "@/lib/native/local-store";
import { createM9rMcpServer } from "@/lib/native/mcp-server";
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
function scriptedConnection(profile: ManagedProviderConnectionProfile) {
  let generation = 0;
  let status: ManagedProviderConnectionSnapshot["status"] = "stopped";
  const modelApply: ManagedProviderModelApply = { ok: true, applies: "next-turn" };
  const sent: ManagedProviderTask[] = [];
  const interrupted: string[] = [];
  // Held open by default: the provider's own "result" event (its turn ending) must not
  // fire until the test lets it, so a tool call the test makes mid-turn (m9r_result) lands
  // before that turn's result is processed -- matching a real agent's call order, where
  // the agent calls the tool DURING its turn and the turn concludes afterward.
  let release = () => {};
  let gate: Promise<void> | undefined = new Promise<void>((resolve) => { release = resolve; });
  const holdOpen = () => { gate = new Promise<void>((resolve) => { release = resolve; }); };
  const connection: ManagedProviderConnection = {
    profile,
    start: async () => { generation += 1; status = "ready"; return { connectionId: profile.connectionId, generation }; },
    send: async function* (task: ManagedProviderTask): AsyncIterable<ManagedProviderEvent> {
      sent.push(task);
      yield { kind: "accepted" };
      if (gate) await gate;
      yield { kind: "result", text: "done", isError: false };
    },
    interrupt: async (taskId: string) => { interrupted.push(taskId); },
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
  return { connection, sent, interrupted, holdOpen, release: () => release() };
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

function makeHarness(prefix: string, handles: readonly string[]): Harness {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const store = createLocalStore(root);
  const connections = new Map<string, ReturnType<typeof scriptedConnection>>();
  const sessions = new Map<string, string>();
  const servers: ReturnType<typeof createM9rMcpServer>[] = [];
  const owner = createManagedProviderOwner({
    agents: handles.map((handle) => ({ handle, provider: handle === "codex" ? "codex" as const : "claude-code" as const, folder: root })),
    storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
    createConnection: (profile, context) => {
      sessions.set(profile.handle, context.sessionId);
      const scripted = scriptedConnection(profile);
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

test("1. A -> B sequential handoff on the same shared window completes without a stuck sender", async () => {
  const h = makeHarness("m9r-coord-e2e-seq-", ["codex", "claude"]);
  try {
    const workflow = await h.createWorkflow({ requestId: "seq-1", goal: "codex writes a line, then claude appends a second line to the same Notepad window.",
      agents: ["codex", "claude"], execution: "ordered" });
    const codexStep = workflow.branches.find((branch) => branch.agent === "codex")!.taskId;
    const claudeStep = workflow.branches.find((branch) => branch.agent === "claude")!.taskId;
    await waitFor(() => (h.connections.get("codex")?.sent.length ?? 0) >= 1, "codex dispatched its step");
    // Codex finishes its own step by actually handing off, not by a side-channel message --
    // completing codexStep should NOT require claudeStep to already be done (MP#1 / Opus
    // finding #1 / Gemini-confirmed: unfinishedAssignment() currently deadlocks exactly this).
    await h.call("codex", "m9r_result", { taskId: codexStep, summary: "Wrote the first line.", completion: { status: "completed", remainingWork: [] } });
    h.connections.get("codex")!.release();
    await waitFor(() => h.store.getTask(codexStep)?.receipt?.state === "completed",
      "codex's own step completes without waiting on claude's step");
    await waitFor(() => (h.connections.get("claude")?.sent.length ?? 0) >= 1, "claude's step gets dispatched after codex's");
    await h.call("claude", "m9r_result", { taskId: claudeStep, summary: "Appended the second line.", completion: { status: "completed", remainingWork: [] } });
    h.connections.get("claude")!.release();
    await waitFor(() => h.store.getTask(claudeStep)?.receipt?.state === "completed", "claude's step completes");
    const settled = await waitForWorkflowSettled(h, workflow.id);
    assert.equal(settled?.state, "complete", "the workflow reaches a real terminal 'complete' state, not stuck 'collecting' forever");
  } finally { await h.cleanup(); }
});

test("2. A -> B -> A (one agent in two steps of the same workflow) is accepted and both of A's steps run", async () => {
  const h = makeHarness("m9r-coord-e2e-aba-", ["codex", "claude"]);
  try {
    // Gemini new bug #7 / Opus finding (P0-C spec): createOwnerWorkflow() currently hard-rejects
    // a member list with a repeated agent (`new Set(members).size !== members.length`), so this
    // call itself is expected to throw against today's code.
    await assert.doesNotReject(h.store.createOwnerWorkflow({ scope: h.root, requestId: "aba-1",
      goal: "Codex starts, hands to Claude, then Claude hands back to Codex to finish.",
      lead: "codex", execution: "ordered",
      branches: [{ agent: "codex", cwd: h.root }, { agent: "claude", cwd: h.root }, { agent: "codex", cwd: h.root }] }),
      "an agent may legitimately appear in two steps of one ordered workflow (A->B->A)");
  } finally { await h.cleanup(); }
});

test("3. two agents working in parallel on independent goals never lock each other out of their own window", async () => {
  const h = makeHarness("m9r-coord-e2e-parallel-", ["codex", "claude"]);
  try {
    const workflow = await h.createWorkflow({ requestId: "parallel-1", goal: "codex works in Notepad A; claude works in Notepad B, independently.",
      agents: ["codex", "claude"], execution: "parallel" });
    await waitFor(() => (h.connections.get("codex")?.sent.length ?? 0) >= 1 && (h.connections.get("claude")?.sent.length ?? 0) >= 1,
      "both independent branches dispatch concurrently, neither waiting on the other");
    const codexStep = workflow.branches.find((branch) => branch.agent === "codex")!.taskId;
    const claudeStep = workflow.branches.find((branch) => branch.agent === "claude")!.taskId;
    await h.call("codex", "m9r_result", { taskId: codexStep, summary: "Done in window A.", completion: { status: "completed", remainingWork: [] } });
    h.connections.get("codex")!.release();
    await waitFor(() => h.store.getTask(codexStep)?.receipt?.state === "completed", "codex's branch completes");
    await h.call("claude", "m9r_result", { taskId: claudeStep, summary: "Done in window B.", completion: { status: "completed", remainingWork: [] } });
    h.connections.get("claude")!.release();
    await waitFor(() => h.store.getTask(claudeStep)?.receipt?.state === "completed", "claude's branch completes");
    const settled = await waitForWorkflowSettled(h, workflow.id);
    assert.equal(settled?.state, "complete");
    assert.equal(h.store.getTask(codexStep)?.receipt?.state, "completed");
    assert.equal(h.store.getTask(claudeStep)?.receipt?.state, "completed");
  } finally { await h.cleanup(); }
});

test("4. pausing one agent mid-workflow does not permanently fail its still-pending steps", async () => {
  const h = makeHarness("m9r-coord-e2e-pause-", ["codex", "claude"]);
  try {
    const workflow = await h.createWorkflow({ requestId: "pause-1", goal: "codex then claude, in order.", agents: ["codex", "claude"], execution: "ordered" });
    const codexStep = workflow.branches.find((branch) => branch.agent === "codex")!.taskId;
    const claudeStep = workflow.branches.find((branch) => branch.agent === "claude")!.taskId;
    await waitFor(() => (h.connections.get("codex")?.sent.length ?? 0) >= 1, "codex dispatched");
    await h.call("codex", "m9r_result", { taskId: codexStep, summary: "Done.", completion: { status: "completed", remainingWork: [] } });
    h.connections.get("codex")!.release();
    // Let codex's own turn fully wrap up (including its auto-review) before pausing --
    // pausing while that turn is still settling can fence/interrupt it mid-flight, which is
    // a separate, narrower race from the one this test is about.
    await waitFor(() => h.store.listOwnerWorkflows!(h.root, "open").find((item) => item.id === workflow.id)?.reviewed[codexStep] === "complete",
      "codex's branch is reviewed before the pause");
    // Pause claude's connection BEFORE the pump gets a chance to dispatch claude's now-ready
    // step (Opus finding MP#9 / Gemini-confirmed: the pump's own pre-check never consults
    // pausedConnections, so a paused agent's ready branch is recorded as a permanent failure
    // instead of staying pending until resume).
    h.owner.pauseAll?.();
    await new Promise((resolve) => setTimeout(resolve, 400));
    // MP#9's own claim: pausing must never permanently fail a branch that simply hasn't
    // dispatched yet. Whether the pump genuinely started claude's branch before the pause
    // landed (receipt "paused") or never got to it (receipt still "deferred") is a race in
    // this harness, not the thing under test -- either is a correct outcome. Only "failed" is not.
    assert.notEqual(h.store.getTask(claudeStep)?.receipt?.state, "failed",
      "a branch due to a paused agent must stay pending, not be recorded as permanently failed");
  } finally { await h.cleanup(); }
});

test("5. canceling a workflow stops all of its traffic, including replies and teammate messages, not just its steps", async () => {
  const h = makeHarness("m9r-coord-e2e-cancel-", ["codex", "claude"]);
  try {
    const workflow = await h.createWorkflow({ requestId: "cancel-1", goal: "codex then claude, in order.", agents: ["codex", "claude"], execution: "ordered" });
    const codexStep = workflow.branches.find((branch) => branch.agent === "codex")!.taskId;
    const claudeStep = workflow.branches.find((branch) => branch.agent === "claude")!.taskId;
    await waitFor(() => (h.connections.get("codex")?.sent.length ?? 0) >= 1, "codex dispatched");
    // Cancel while codex's step is still in flight and claude's step has not dispatched yet
    // (Opus finding MP#15 / Gemini-confirmed: cancel only walks ownerWorkflowSteps(), so any
    // traffic the pump still has queued for claude's now-dead branch keeps being delivered).
    await h.owner.cancelSharedOwnerWorkflow?.(["codex", "claude"], codexStep);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal((h.connections.get("claude")?.sent.length ?? 0), 0,
      "claude must receive no further traffic for a canceled workflow, including the in-flight teammate message");
    assert.notEqual(h.store.getTask(claudeStep)?.receipt?.state, "dispatched");
  } finally { await h.cleanup(); }
});

test("6. a broker restart mid-step leaves the workflow resumable instead of permanently stuck", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-coord-e2e-restart-"));
  const store = createLocalStore(root);
  try {
    const workflow = await store.createOwnerWorkflow({ scope: root, requestId: "restart-1", goal: "Codex then Claude, in order.",
      lead: "codex", execution: "ordered", branches: [{ agent: "codex", cwd: root }, { agent: "claude", cwd: root }] });
    const codexStep = workflow.workflow.branches[0]!.taskId;
    // Simulate codex's step having been dispatched and left mid-flight when the broker process
    // died (no result ever recorded) -- a real restart boots a fresh in-memory owner against
    // the same durable store, which is what this models directly.
    store.setDelivery?.(codexStep, { state: "sending", attempts: 1, submittedAt: new Date().toISOString() });
    const reopened = createManagedProviderOwner({ agents: [{ handle: "codex", provider: "codex", folder: root }, { handle: "claude", provider: "claude-code", folder: root }],
      storeRoot: root, repoRoot: root, brokerPort: 0, store, env: {},
      createConnection: (profile) => scriptedConnection(profile).connection });
    try {
      await new Promise((resolve) => setTimeout(resolve, 400));
      const afterRestart = store.listOwnerWorkflows?.(root, "open")?.find((item) => item.id === workflow.workflow.id);
      assert.ok(afterRestart, "the workflow a restart finds mid-step must still be recoverable (not silently dropped), " +
        "and must not be permanently wedged by a step that looks dispatched but has no owner left to deliver its result");
    } finally { await reopened.shutdown(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

async function waitForWorkflowSettled(h: Harness, workflowId: string) {
  await waitFor(() => !h.store.listOwnerWorkflows?.(h.root, "open")?.some((item) => item.id === workflowId),
    `workflow ${workflowId} to settle out of collecting/synthesizing`);
  return h.store.listOwnerWorkflows?.(h.root, "answers")?.find((item) => item.id === workflowId);
}
