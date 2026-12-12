// Section 4-1: durable-store invariants for the ONE authoritative owner-workflow step graph
// (docs/M9R_MULTIPLAYER_COORDINATION_AUDIT_2026-12-11.md findings #1,#2,#3,#5,#14,#15 plus the
// retried-owner-completion and desktop|physical vs desktop-window durable-fence defects).
// Real LocalStore (SQLite) and the real m9r_result tool handler; no provider, no OS side effects.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync as removePath } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createLocalStore as createLocalStoreBase } from "@/lib/native/local-store";
import { createM9rMcpServer } from "@/lib/native/mcp-server";
import { desktopMutationTarget, desktopWindowMutationTarget } from "@/lib/native/multiplayer-dispatch-fence";

const stores: ReturnType<typeof createLocalStoreBase>[] = [];
let clock = Date.now();

type Rig = Awaited<ReturnType<typeof rig>>;
async function rig(handles: readonly string[]) {
  const root = mkdtempSync(join(tmpdir(), "m9r-wf-store-"));
  const store = createLocalStoreBase(root, { now: () => new Date(clock) });
  stores.push(store);
  const sessions = new Map<string, string>();
  for (const handle of handles) {
    sessions.set(handle, `sess-${handle}`);
    await store.issueIdentity(handle, "codex", `sess-${handle}`);
  }
  const server = createM9rMcpServer({ store });
  const tools = (server as unknown as { _registeredTools: Record<string, { handler(args: unknown): Promise<{ content: Array<{ text?: string }> }> }> })._registeredTools;
  const call = (handle: string, name: string, args: Record<string, unknown>) =>
    tools[name]!.handler({ token: store.identityTokenFor(handle, sessions.get(handle)!)!, ...args });
  /** Put a deferred owner step in-flight for its agent exactly as the owner's dispatcher does. */
  const start = async (handle: string, taskId: string) => {
    const claimed = await store.claimProviderDelivery(taskId, store.identityTokenFor(handle, sessions.get(handle)!)!, { handle, provider: "codex", cwd: root });
    assert.ok(claimed, `${handle} could not claim ${taskId}`);
  };
  const workflow = async (requestId: string, agents: string[], execution: "ordered" | "parallel") =>
    (await store.createOwnerWorkflow({ scope: root, requestId, goal: `${agents.join(" then ")} do the shared task`, lead: agents[0]!, execution,
      branches: agents.map((agent) => ({ agent, cwd: root })) })).workflow;
  const finish = async (handle: string, taskId: string) =>
    call(handle, "m9r_result", { taskId, summary: `${handle} finished ${taskId}.`, completion: { status: "completed", remainingWork: [] } });
  const peerTask = (from: string, to: string, parentTaskId: string, extra: Record<string, unknown> = {}) => store.addTask({
    from, to, goal: `${from} -> ${to}`, origin: "agent_initiated", fromSession: sessions.get(from)!, parentTaskId,
    idempotencyKey: `t:${from}:${to}:${parentTaskId}:${Math.random()}`, standingRuleApplies: true, ...extra,
  } as Parameters<typeof store.addTask>[0]);
  return { root, store, call, start, workflow, finish, peerTask, sessions, server };
}
async function dispose(r: Rig) {
  await r.server.close();
  r.store.close();
  removePath(r.root, { recursive: true, force: true });
}
const open = (r: Rig, id: string) => r.store.listOwnerWorkflows(r.root, "open").find((w) => w.id === id)!;

test("4-1 #1: a workflow step that handed off to its successor can still report its own result", async () => {
  const r = await rig(["codex", "claude"]);
  try {
    const wf = await r.workflow("handoff-1", ["codex", "claude"], "ordered");
    const [step1] = wf.steps!.map((s) => s.taskId);
    await r.start("codex", step1!);
    const handoff = (await r.peerTask("codex", "claude", step1!)).task;
    await r.store.setDelivery(handoff.id, { state: "deferred" }); // exactly what m9r_send does after addTask
    const outcome = await r.finish("codex", step1!);
    assert.match(outcome.content[0]!.text ?? "", /recorded|ok|completed/i, "the sender must not wait on the recipient it handed off to");
    assert.equal(r.store.getTask(step1!)?.receipt?.state, "completed");
  } finally { await dispose(r); }
});

test("4-1 #5: a plain peer message never replaces a teammate's undispatched owner step", async () => {
  const r = await rig(["codex", "claude"]);
  try {
    const wf = await r.workflow("fold-plain", ["codex", "claude"], "ordered");
    const [step1, step2] = wf.steps!.map((s) => s.taskId);
    await r.start("codex", step1!);
    await r.peerTask("codex", "claude", step1!, { replyToTaskId: step1 });
    const after = open(r, wf.id);
    assert.ok(after.steps!.some((s) => s.taskId === step2 && s.kind === "owner-assignment"), "claude's owner-assigned step must survive a reply/status message");
  } finally { await dispose(r); }
});

test("4-1 #5: an explicit handoff replaces the undispatched step cleanly (no orphan, branches mirror steps)", async () => {
  const r = await rig(["codex", "claude"]);
  try {
    const wf = await r.workflow("fold-explicit", ["codex", "claude"], "ordered");
    const [step1, step2] = wf.steps!.map((s) => s.taskId);
    await r.start("codex", step1!);
    const handoff = (await r.peerTask("codex", "claude", step1!)).task;
    const after = open(r, wf.id);
    assert.ok(after.steps!.some((s) => s.taskId === handoff.id), "the handoff is now the step");
    assert.ok(!after.steps!.some((s) => s.taskId === step2), "the replaced step is gone from the graph");
    assert.deepEqual(after.branches.map((b) => b.taskId), after.steps!.filter((s) => s.kind === "owner-assignment" || s.kind === "peer-handoff").map((s) => s.taskId),
      "branches is derived from steps and can never diverge");
    const old = r.store.getTask(step2!);
    assert.ok(old?.receipt?.state === "canceled" || old?.logicalContext?.supersededByTaskId === handoff.id, "the superseded task is canceled/superseded, never an orphaned deferred task");
    assert.notEqual(old?.delivery?.state, "deferred");
  } finally { await dispose(r); }
});

test("4-1 #2: workflow evidence is offered once; a no-op boundary read returns nothing", async () => {
  const r = await rig(["codex", "claude"]);
  try {
    const wf = await r.workflow("evidence-1", ["codex", "claude"], "parallel");
    const [codexStep, claudeStep] = wf.steps!.map((s) => s.taskId);
    await r.start("codex", codexStep!);
    await r.start("claude", claudeStep!);
    await r.finish("claude", claudeStep!);
    await r.store.reviewOwnerWorkflowBranch(claudeStep!, "complete");
    const token = r.store.identityTokenFor("codex", r.sessions.get("codex")!)!;
    const first = await r.store.claimOwnerWorkflowEvidence(token, codexStep!);
    const second = await r.store.claimOwnerWorkflowEvidence(token, codexStep!);
    assert.equal(first.length, 1);
    assert.equal(second.length, 0, "already-offered evidence must not be re-sent on every tool boundary");
  } finally { await dispose(r); }
});

test("4-1 #3: synthesis cannot be claimed while a completed step is still unreviewed", async () => {
  const r = await rig(["codex", "claude"]);
  try {
    const wf = await r.workflow("synth-1", ["codex", "claude"], "parallel");
    const [codexStep, claudeStep] = wf.steps!.map((s) => s.taskId);
    await r.start("codex", codexStep!);
    await r.start("claude", claudeStep!);
    await r.finish("codex", codexStep!);
    await r.finish("claude", claudeStep!);
    assert.equal(await r.store.claimOwnerWorkflowSynthesis(wf.id), undefined, "both steps are only 'reported'; review must settle first");
    await r.store.reviewOwnerWorkflowBranch(codexStep!, "complete");
    assert.equal(await r.store.claimOwnerWorkflowSynthesis(wf.id), undefined, "one step is still unreviewed");
    await r.store.reviewOwnerWorkflowBranch(claudeStep!, "complete");
    assert.ok(await r.store.claimOwnerWorkflowSynthesis(wf.id), "every step reviewed -> synthesis may start");
  } finally { await dispose(r); }
});

test("4-1 #15: canceling a workflow cancels every non-terminal task carrying its id, not only its steps", async () => {
  const r = await rig(["codex", "claude"]);
  try {
    const wf = await r.workflow("cancel-1", ["codex", "claude"], "ordered");
    const stray = (await r.store.addTask({ from: "claude", to: "codex", goal: "reply traffic", origin: "agent_initiated", ownerWorkflowId: wf.id,
      ownerRequestId: wf.requestId, idempotencyKey: "stray-1" } as Parameters<typeof r.store.addTask>[0])).task;
    await r.store.setDelivery(stray.id, { state: "deferred" });
    assert.equal(await r.store.cancelOwnerWorkflow(wf.id), true);
    assert.equal(r.store.getTask(stray.id)?.receipt?.state, "canceled");
  } finally { await dispose(r); }
});

test("4-1: a retried owner task (attempts >= 2) can still record its result", async () => {
  const r = await rig(["codex", "claude"]);
  try {
    const wf = await r.workflow("retry-1", ["codex", "claude"], "parallel");
    const codexStep = wf.steps![0]!.taskId;
    await r.start("codex", codexStep);
    await r.store.setDelivery(codexStep, { state: "sending", attempts: 2 });
    await r.finish("codex", codexStep);
    assert.equal(r.store.getTask(codexStep)?.receipt?.state, "completed");
  } finally { await dispose(r); }
});

test("4-1 #14: an ordered workflow's undispatched later step is neither retired nor refused as stale after 30 minutes", async () => {
  const r = await rig(["codex", "claude"]);
  try {
    const wf = await r.workflow("stale-1", ["codex", "claude"], "ordered");
    const [step1, step2] = wf.steps!.map((s) => s.taskId);
    await r.start("codex", step1!);
    await r.finish("codex", step1!);
    clock += 31 * 60_000; // the predecessor ran a long time; step 2 has waited 31 minutes undispatched
    await r.store.retireStaleTasks();
    assert.equal(r.store.getTask(step2!)?.retiredAt, undefined, "an active collecting workflow's future step must survive stale retirement");
    const claimed = await r.store.claimProviderDelivery(step2!, r.store.identityTokenFor("claude", r.sessions.get("claude")!)!, { handle: "claude", provider: "codex", cwd: r.root });
    assert.ok(claimed, "the step becomes dispatchable once ready, however long its predecessor ran");
  } finally { await dispose(r); }
});

test("4-1: a desktop|physical claim and a desktop-window claim durably conflict in both directions", async () => {
  const r = await rig(["codex"]);
  try {
    const physical = desktopMutationTarget();
    const win = desktopWindowMutationTarget({ pid: 77, windowId: "w1" });
    const base = { runId: "run1", branchId: "b1", handle: "codex", provider: "codex", surfaceRevision: 0 };
    const a = await r.store.claimMutationReceipt({ ...base, agentId: "a1", operationId: "op-phys", surfaceId: physical.surfaceId, targetKey: physical.targetKey });
    assert.equal(a.claimed, true);
    const b = await r.store.claimMutationReceipt({ ...base, agentId: "a2", operationId: "op-win", surfaceId: win.surfaceId, targetKey: win.targetKey });
    assert.equal(b.claimed, false, "a whole-desktop claim fences every window claim");
    await r.store.reconcileMutationSurface(physical.surfaceId, 1);
    const c = await r.store.claimMutationReceipt({ ...base, agentId: "a2", operationId: "op-win2", surfaceId: win.surfaceId, targetKey: win.targetKey });
    assert.equal(c.claimed, true, "reconciled after a fresh observation");
    const d = await r.store.claimMutationReceipt({ ...base, agentId: "a1", operationId: "op-phys2", surfaceId: physical.surfaceId, targetKey: physical.targetKey });
    assert.equal(d.claimed, false, "an unresolved window claim fences desktop-wide input");
  } finally { await dispose(r); }
});
