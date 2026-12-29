import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { resolve, join } from "node:path";
import { createLocalStore, rmSync } from "./test-store-cleanup";
import { taskCompletionReport } from "../src/lib/native/task-completion-contract";
import { nextLogicalTaskContext, logicalTaskHandoff, ownerBroadcastProgress } from "../src/lib/native/logical-task-context";

for (const kind of ["computer", "stage"] as const) test(`another handle's applied ${kind} operation cannot complete an owner command`, async () => {
  const temp = resolve(".test-tmp"); mkdirSync(temp, { recursive: true });
  const root = mkdtempSync(join(temp, "effect-"));
  const store = createLocalStore(root);
  try {
    const who = await store.issueIdentity("codex", "codex", "effect-session");
    const { task } = await store.addTask({ from: "you", to: "codex", origin: "human_typed", goal: "Open Calculator",
      idempotencyKey: "open", ownerRequestId: "voice-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", targetSession: who.sessionId });
    await store.markDelivered([task.id], who.sessionId);
    const done = { status: "completed" as const, remainingWork: [] };
    const report = () => store.recordTaskResult(who.token, task.id, "Opened", done);
    async function apply(handle: string, sessionId: string) {
      const input = { handle, sessionId, taskId: task.id, targetId: "app", operationId: handle, fingerprint: "a".repeat(64) };
      if (kind === "computer") {
        assert.equal((await store.claimComputerOperation(input)).state, "claimed");
        assert.equal(await store.settleComputerOperation({ ...input, state: "applied" }), true);
      } else {
        assert.equal((await store.claimStageOperation(input)).state, "claimed");
        assert.equal(await store.settleStageOperation({ ...input, state: "applied" }), true);
      }
    }
    await apply("claude", "other-session");
    assert.notEqual((await store.setResult(task.id, "Opened", done))?.receipt?.state, "completed");
    assert.equal((await report()).ok, false);
    await apply("codex", who.sessionId);
    assert.equal((await report()).ok, true);
    assert.equal(store.getTask(task.id)?.receipt?.state, "completed");
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test("10A T1236 and T1237 cannot complete on narration, other tasks or mere dispatch",async()=>{
  const temp=resolve(".test-tmp"); mkdirSync(temp,{recursive:true});
  const root=mkdtempSync(join(temp,"effect-"));
  const store=createLocalStore(root);
  try {
    const who=await store.issueIdentity("codex","codex","effect-session");
    const {task}=await store.addTask({from:"you",to:"codex",origin:"human_typed",goal:"Codex, can you go over to YouTube in a new tab and play a video from Fresh & Fit?",idempotencyKey:"yt",ownerRequestId:"voice-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",targetSession:who.sessionId});
    await store.markDelivered([task.id],who.sessionId);
    const done={status:"completed" as const,remainingWork:[]};
    const report=()=>store.recordTaskResult(who.token,task.id,"Player active",done);
    assert.equal((await report()).ok,false);
    const receipt={runId:"run",branchId:"branch",agentId:"agent",handle:"codex",provider:"codex",surfaceId:"surface",targetKey:"page",status:"committed" as const,surfaceRevision:1};
    for(const detail of ["playback:T9999","program:"+task.id]){
      await store.recordMutationReceipt({...receipt,operationId:detail,detail});
      assert.equal((await report()).ok,false);
    }
    assert.notEqual((await store.setResult(task.id,"Playing",done))?.receipt?.state,"completed");
    await store.recordMutationReceipt({...receipt,operationId:"verified",detail:"playback:"+task.id});
    assert.equal((await report()).ok,true);
    assert.equal(store.getTask(task.id)?.receipt?.state,"completed");
  }finally{store.close();rmSync(root,{recursive:true,force:true});}
});
test("incomplete work is preserved without a completed receipt or successful result", async () => {
  const temp = resolve(".test-tmp"); mkdirSync(temp, { recursive: true });
  const root = mkdtempSync(join(temp, "completion-"));
  try {
    const store = createLocalStore(root);
    const identity = await store.issueIdentity("codex", "codex", "completion-session");
    const { task } = await store.addTask({ from: "you", to: "codex", goal: "Finish both requirements", origin: "human_typed", idempotencyKey: "completion", targetSession: identity.sessionId });
    await store.markDelivered([task.id], identity.sessionId);
    assert.equal((await store.recordTaskResult(identity.token, task.id, "First requirement done.", { status: "incomplete", remainingWork: ["Verify the second requirement"] })).ok, true);
    const saved = store.getTask(task.id)!;
    // "uncertain", not "paused" -- this is the agent's own self-report, not an
    // owner-initiated pause, so it must stay a non-terminal state the same
    // task can still be completed from (see the next assertion below). Using
    // "paused" here used to permanently strand the task: recordTaskResult
    // refuses any later call once a task is "paused", so a real completion
    // reported afterward was silently discarded forever (confirmed live as
    // T274's task-log showing "incomplete" even though the agent's own
    // transcript said the work had finished).
    assert.equal(saved.receipt?.state, "uncertain");
    assert.equal(saved.resultSummary, undefined);
    assert.notEqual(saved.delivery?.state, "done");
    assert.deepEqual(saved.completion?.remainingWork, ["Verify the second requirement"]);
    const context = nextLogicalTaskContext({ ...saved, id: "T2", goal: "continue" }, saved, true);
    const handoff = logicalTaskHandoff({ ...saved, logicalContext: context });
    assert.match(handoff, /Verify the second requirement/);
    assert.equal(context.workId, saved.id);
    // The actual bug this guards against: a later genuine completion for the
    // SAME task must still be accepted, not silently refused.
    assert.equal((await store.recordTaskResult(identity.token, task.id, "Second requirement verified too.", { status: "completed", remainingWork: [] })).ok, true);
    const completed = store.getTask(task.id)!;
    assert.equal(completed.receipt?.state, "completed");
    assert.equal(completed.resultSummary, "Second requirement verified too.");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("startup settles orphaned owner work and strips transport room context from goals", async () => {
  const root = mkdtempSync(join(resolve(".test-tmp"), "orphan-"));
  try {
    const store = createLocalStore(root);
    const identity = await store.issueIdentity("codex", "codex", "orphan-session");
    const { task } = await store.addTask({ from: "you", to: "codex", goal: "Open Chrome\n\nAlso in this room, not addressed by this message: @claude. They are listening.", origin: "human_typed", idempotencyKey: "orphan", targetSession: identity.sessionId });
    assert.equal(task.goal, "Open Chrome");
    await store.markDelivered([task.id], identity.sessionId);
    await store.setDelivery(task.id, { state: "queued", threadId: identity.sessionId });
    assert.equal(await store.reconcileOrphanedOwnerTasks(["opencode"]), 0);
    assert.equal(await store.reconcileOrphanedOwnerTasks(["codex"]), 1);
    assert.equal(store.getTask(task.id)?.receipt?.state, "failed");
    assert.deepEqual(store.getTask(task.id)?.completion?.remainingWork, ["Open Chrome"]);
    assert.equal(await store.reconcileOrphanedOwnerTasks(["codex"]), 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("plain-language phrases cannot override structured completion evidence", () => {
  for (const summary of ["I could not complete the requested change.", "Blocked on the exact target.", "Remaining work: verify the document.", "The task is incomplete."]) {
    assert.equal(taskCompletionReport(summary).status, "incomplete", summary);
    assert.equal(taskCompletionReport(summary, { status: "completed", remainingWork: [] }).status, "completed", summary);
  }
  assert.equal(taskCompletionReport("Both requested changes are complete and verified.").status, "incomplete");
  assert.equal(taskCompletionReport("Both requested changes are complete and verified.", { status: "completed", remainingWork: [] }).status, "completed");
  assert.equal(taskCompletionReport("Both changes are verified. Remaining work: none.", { status: "completed", remainingWork: [] }).status, "completed");
  assert.equal(taskCompletionReport("An earlier attempt couldn't switch to the app; the later attempt completed the task.", { status: "completed", remainingWork: [] }).status, "completed");
  for (const summary of [
    "Playback, ad skipping, theater mode, and maximum system volume remain unfinished.",
    "The requested write is still unverified; work remains.",
    "The task is completed, but one requested item is incomplete.",
  ]) assert.equal(taskCompletionReport(summary, { status: "completed", remainingWork: [] }).status, "completed", summary);
  assert.throws(() => taskCompletionReport("done", { status: "completed", remainingWork: ["Required check"] }));
  assert.deepEqual(taskCompletionReport("Attempt did not finish.", { status: "incomplete", remainingWork: ["Verify the saved output"] }),
    { status: "incomplete", remainingWork: ["Verify the saved output"] }, "structured unresolved requirements remain authoritative");
});

test("shared owner completion requires every addressed branch, even if a peer already completed its task", async () => {
  const temp = resolve(".test-tmp"); mkdirSync(temp, { recursive: true });
  const root = mkdtempSync(join(temp, "m9r-owner-branches-"));
  const store = createLocalStore(root);
  const group = { broadcastId: "shared-verification", broadcastRecipients: ["claude", "codex"] };
  const add = async (to: string) => (await store.addTask({ from: "you", to, goal: "Verify the result", origin: "human_typed", idempotencyKey: `owner-${to}`, ...group })).task;
  const complete = (id: string) => store.setResult(id, "Verified the requested result.", { status: "completed", remainingWork: [] });
  try {
    const first = await add("claude");
    await complete(first.id);
    const peer = (await store.addTask({ from: "claude", to: "codex", goal: "Review my result", origin: "agent_initiated", idempotencyKey: "peer-branch", ...group })).task;
    await complete(peer.id);
    assert.deepEqual(ownerBroadcastProgress(first, store.snapshot().tasks), { id: group.broadcastId, completed: 1, expected: 2 });
    const second = await add("codex");
    assert.equal(ownerBroadcastProgress(second, store.snapshot().tasks)?.completed, 1);
    await complete(second.id);
    assert.deepEqual(ownerBroadcastProgress(second, store.snapshot().tasks), { id: group.broadcastId, completed: 2, expected: 2 });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("orphan recovery closes uncertain work while retaining uncertain delivery evidence", async () => {
  const root = mkdtempSync(join(resolve(".test-tmp"), "uncertain-orphan-"));
  try {
    const store = createLocalStore(root);
    const identity = await store.issueIdentity("codex", "codex", "orphan-uncertain");
    const make = async (key: string) => (await store.addTask({ from: "you", to: "codex", goal: key, origin: "human_typed", idempotencyKey: key, targetSession: identity.sessionId })).task;
    const uncertain = await make("uncertain");
    await store.markDelivered([uncertain.id], identity.sessionId);
    await store.setDelivery(uncertain.id, { state: "queued", threadId: identity.sessionId });
    await store.setDelivery(uncertain.id, { state: "uncertain", error: "Input outcome unknown" });
    const canceled = await make("canceled");
    await store.cancelTask(canceled.id, "Owner canceled");
    const completed = await make("completed");
    await store.markDelivered([completed.id], identity.sessionId);
    assert.equal((await store.recordTaskResult(identity.token, completed.id, "Finished", { status: "completed", remainingWork: [] })).ok, true);
    assert.equal(await store.reconcileOrphanedOwnerTasks(["codex"]), 1);
    const saved = store.getTask(uncertain.id)!;
    assert.equal(saved.receipt?.state, "canceled");
    assert.equal(saved.delivery?.state, "uncertain");
    assert.equal(saved.lifecycle?.state, "failed");
    assert.equal(saved.completion?.status, "incomplete");
    assert.ok(saved.receipt?.history.some((event) => event.state === "uncertain"));
    assert.equal(store.getTask(canceled.id)?.receipt?.state, "canceled");
    assert.equal(store.getTask(completed.id)?.receipt?.state, "completed");
    assert.equal(await store.reconcileOrphanedOwnerTasks(["codex"]), 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
