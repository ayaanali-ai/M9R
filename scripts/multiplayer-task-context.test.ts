import assert from "node:assert/strict";
import test from "node:test";
import { createTaskContext, taskContextSchema } from "../src/lib/native/multiplayer-task-context";

const participants = [
  { agentId: "agent-1", branchId: "branch-1", provider: "codex" },
  { agentId: "agent-2", branchId: "branch-2", provider: "claude" },
] as const;

test("pause, resume, and redirect preserve one durable task and advance its plan", () => {
  const task = createTaskContext({ taskId: "task-1", conversationId: "conversation-1", runId: "run-1", participants, now: 100 });
  const paused = task.applyControl({ controlId: "control-pause", taskId: "task-1", kind: "pause", summary: "Owner is redirecting", requestedAt: 110 });
  assert.equal(paused.ok, true);
  assert.equal(task.snapshot().state, "paused-owner");
  const resumed = task.applyControl({ controlId: "control-resume", taskId: "task-1", kind: "resume", summary: "Continue the same work", requestedAt: 120 });
  assert.equal(resumed.ok, true);
  const redirected = task.applyControl({ controlId: "control-redirect", taskId: "task-1", kind: "redirect", summary: "Use the other tab", requestedAt: 130 });
  assert.equal(redirected.ok, true);
  assert.equal(task.snapshot().planRevision, 1);
  assert.equal(task.snapshot().taskId, "task-1");
});

test("duplicate progress enters waiting-agent instead of looping forever", () => {
  const task = createTaskContext({ taskId: "task-2", conversationId: "conversation-2", runId: "run-2", participants, now: 100 });
  for (let index = 0; index < 4; index += 1) {
    const result = task.recordProgress({ witnessId: `witness-${index}`, kind: "observation", stateFingerprint: "same-state", summary: "No new observable state", at: 110 + index });
    assert.equal(result.ok, true);
  }
  assert.equal(task.snapshot().state, "waiting-agent");
  assert.equal(task.snapshot().progress.noProgressStreak, 3);
  const changed = task.recordProgress({ witnessId: "witness-new", kind: "artifact-changed", stateFingerprint: "new-state", summary: "A new artifact was produced", at: 120 });
  assert.equal(changed.ok, true);
  assert.equal(task.snapshot().progress.noProgressStreak, 0);
});

test("a streak of two no-progress witnesses is enough to hold, not three", () => {
  const task = createTaskContext({ taskId: "task-2a", conversationId: "conversation-2a", runId: "run-2a", participants, now: 100 });
  const texts = ["Opening observation.", "Acknowledged.", "Acknowledged, no action needed."];
  for (let index = 0; index < texts.length; index += 1) {
    const result = task.recordProgress({ witnessId: `witness-${index}`, kind: "observation", stateFingerprint: "same-state", summary: texts[index]!, at: 110 + index });
    assert.equal(result.ok, true);
  }
  assert.equal(task.snapshot().progress.noProgressStreak, 2);
  assert.equal(task.snapshot().state, "waiting-agent");
});

test("changing the progress label cannot reset an unchanged-state streak", () => {
  const task = createTaskContext({ taskId: "task-progress-kind", conversationId: "conversation-progress-kind", runId: "run-progress-kind", participants, now: 100 });
  const kinds = ["observation", "blocker", "operation-completed", "postcondition-verified"] as const;
  for (let index = 0; index < kinds.length; index += 1) {
    const result = task.recordProgress({
      witnessId: `kind-witness-${index}`,
      kind: kinds[index]!,
      stateFingerprint: "same-observed-state",
      summary: "The observed task state has not changed.",
      at: 110 + index,
    });
    assert.equal(result.ok, true);
  }
  assert.equal(task.snapshot().state, "waiting-agent");
  assert.equal(task.snapshot().progress.noProgressStreak, 3);
});

test("message progress is scoped per participating agent and never changes shared task status", () => {
  const task = createTaskContext({ taskId: "task-agent-progress", conversationId: "conversation-agent-progress", runId: "run-1", participants, now: 100 });
  task.addMembers(["agent-1", "agent-2"], 105);
  for (let index = 0; index < 3; index += 1) {
    const result = task.recordAgentProgress("agent-1", {
      witnessId: `agent-1-witness-${index}`, kind: "observation", stateFingerprint: "same-state",
      summary: "Agent 1 still observes the same state.", at: 110 + index,
    });
    assert.equal(result.ok, true);
  }
  assert.equal(task.snapshot().state, "active", "an agent message cannot overwrite task-wide status");
  assert.equal(task.snapshot().progress.noProgressStreak, 0, "message progress does not touch the task-global progress latch");
  assert.equal(task.snapshot().progress.byAgent.find((item) => item.agentId === "agent-1")?.noProgressStreak, 2);
  const other = task.recordAgentProgress("agent-2", {
    witnessId: "agent-2-witness-1", kind: "observation", stateFingerprint: "same-state",
    summary: "Agent 2 independently observes this state.", at: 120,
  });
  assert.equal(other.ok, true);
  assert.equal(task.snapshot().progress.byAgent.find((item) => item.agentId === "agent-2")?.noProgressStreak, 0);
  assert.equal(task.snapshot().progress.byAgent.find((item) => item.agentId === "agent-1")?.noProgressStreak, 2);
});

test("dynamic assignments are idempotent and prevent silent double ownership", () => {
  const task = createTaskContext({ taskId: "task-3", conversationId: "conversation-3", runId: "run-3", participants, now: 100 });
  const first = task.claimAssignment({ assignmentId: "assignment-1", workKey: "research", agentId: "agent-1", planRevision: 0, status: "claimed", summary: "Research the source", updatedAt: 101 });
  assert.equal(first.ok, true);
  const duplicate = task.claimAssignment({ assignmentId: "assignment-1", workKey: "research", agentId: "agent-1", planRevision: 0, status: "claimed", summary: "Research the source", updatedAt: 101 });
  assert.equal(duplicate.ok, true);
  if (duplicate.ok) assert.equal(duplicate.duplicate, true);
  const retryWithFreshClock = task.claimAssignment({ assignmentId: "assignment-1", workKey: "research", agentId: "agent-1", planRevision: 0, status: "claimed", summary: "Research the source", updatedAt: 999 });
  assert.equal(retryWithFreshClock.ok, true);
  if (retryWithFreshClock.ok) assert.equal(retryWithFreshClock.duplicate, true);
  const conflict = task.claimAssignment({ assignmentId: "assignment-2", workKey: "research", agentId: "agent-2", planRevision: 0, status: "claimed", summary: "Research the source too", updatedAt: 102 });
  assert.equal(conflict.ok, false);
  assert.equal(task.snapshot().assignments.length, 1);
  const completed = task.completeAssignment("assignment-1", 1_000);
  assert.equal(completed.ok, true);
  if (completed.ok) assert.equal(completed.context.assignments[0]?.status, "completed");
  assert.equal(task.completeAssignment("assignment-1", 1_001).ok, true);
});

test("owner redirection releases one assignment without resetting unaffected work", () => {
  const task = createTaskContext({ taskId: "task-reassign", conversationId: "conversation-reassign", runId: "run-reassign", participants, now: 100 });
  assert.equal(task.claimAssignment({ assignmentId: "assignment-research", workKey: "research", agentId: "agent-1", planRevision: 0, status: "claimed", summary: "Research source material", updatedAt: 101 }).ok, true);
  assert.equal(task.claimAssignment({ assignmentId: "assignment-build", workKey: "build", agentId: "agent-2", planRevision: 0, status: "claimed", summary: "Build the draft", updatedAt: 102 }).ok, true);
  assert.equal(task.applyControl({ controlId: "control-pause-reassign", taskId: "task-reassign", kind: "pause", summary: "Owner is changing the split", requestedAt: 103 }).ok, true);
  task.releaseAssignment("assignment-research", 104);
  assert.equal(task.applyControl({ controlId: "control-redirect-reassign", taskId: "task-reassign", kind: "redirect", summary: "Agent 2 keeps building while agent 1 researches the new source", requestedAt: 105 }).ok, true);
  const reassigned = task.claimAssignment({ assignmentId: "assignment-research-2", workKey: "research-v2", agentId: "agent-1", planRevision: 1, status: "claimed", summary: "Research the redirected source", updatedAt: 106 });
  assert.equal(reassigned.ok, true);
  const snapshot = task.snapshot();
  assert.equal(snapshot.planRevision, 1);
  assert.equal(snapshot.assignments.find((item) => item.assignmentId === "assignment-build")?.status, "claimed");
  assert.equal(snapshot.assignments.find((item) => item.assignmentId === "assignment-research")?.status, "released");
  assert.equal(snapshot.assignments.find((item) => item.assignmentId === "assignment-research-2")?.agentId, "agent-1");
});

test("task snapshots are strict and never retain arbitrary prompt or credential fields", () => {
  const task = createTaskContext({ taskId: "task-4", conversationId: "conversation-4", runId: "run-4", participants, now: 100 });
  const snapshot = task.snapshot();
  assert.equal(taskContextSchema.safeParse(snapshot).success, true);
  assert.equal("prompt" in snapshot, false);
  assert.equal("password" in snapshot, false);
});

test("waiting for the owner and completion are explicit terminal transitions", () => {
  const task = createTaskContext({ taskId: "task-5", conversationId: "conversation-5", runId: "run-5", participants, now: 100 });
  assert.equal(task.requestUserInput(101).state, "waiting-user");
  assert.equal(task.applyControl({ controlId: "control-continue", taskId: "task-5", kind: "continuation", summary: "The owner answered", requestedAt: 102 }).ok, true);
  assert.equal(task.complete(103).state, "completed");
  const late = task.applyControl({ controlId: "control-late", taskId: "task-5", kind: "resume", summary: "Resume late", requestedAt: 104 });
  assert.equal(late.ok, false);
  if (!late.ok) assert.equal(late.code, "terminal");
});

