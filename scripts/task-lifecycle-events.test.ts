import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createLocalStore } from "@/lib/native/local-store";
import { createWorkerLocalStore } from "@/lib/native/local-store-worker";
import { diffCommittedLifecycleEvents } from "@/lib/native/task-lifecycle-events";
import { bundleLocalStoreWorker } from "./local-store-worker-bundle.mjs";

const workerSource = bundleLocalStoreWorker();
const taskInput = { from: "you", to: "codex", goal: "Prove the lifecycle event fires in order", origin: "human_typed" as const, idempotencyKey: "lifecycle-event-task" };

test("diffCommittedLifecycleEvents derives started/ended/revoked from a before/after pair", () => {
  const base = { id: "t1", seq: 1, from: "you", to: "codex", goal: "g", goalTruncated: false, pointers: [],
    origin: "human_typed" as const, approval: "not_needed" as const, replyDepth: 0, idempotencyKey: "k1", createdAt: "2026-01-01T00:00:00.000Z" };

  // A brand-new active task: task-created, then task-started, in that order.
  assert.deepEqual(diffCommittedLifecycleEvents([], [{ ...base }]),
    [{ kind: "task-created", taskId: "t1" }, { kind: "task-started", taskId: "t1", attempt: 0 }]);

  // A brand-new task still awaiting approval: task-created alone, no task-started yet.
  assert.deepEqual(diffCommittedLifecycleEvents([], [{ ...base, approval: "pending" as const }]),
    [{ kind: "task-created", taskId: "t1" }]);

  // Same task, now completed: task-ended.
  const before = { ...base };
  const after = { ...base, resultSummary: "done" };
  assert.deepEqual(diffCommittedLifecycleEvents([before], [after]), [{ kind: "task-ended", taskId: "t1", attempt: 0, reason: "completed" }]);

  // Approval denied: authorization-revoked, no task-ended duplicate (it was never active).
  const pending = { ...base, approval: "pending" as const };
  const denied = { ...base, approval: "denied" as const };
  assert.deepEqual(diffCommittedLifecycleEvents([pending], [denied]), [{ kind: "authorization-revoked", taskId: "t1", reason: "denied" }]);

  // An explicit retry (attempts increases while still active) is a fresh task-started, not a no-op.
  const firstAttempt = { ...base, delivery: { state: "sending" as const, attempts: 1 } };
  const retried = { ...base, delivery: { state: "sending" as const, attempts: 2 } };
  assert.deepEqual(diffCommittedLifecycleEvents([firstAttempt], [retried]), [{ kind: "task-started", taskId: "t1", attempt: 2 }]);
});

test("direct LocalStore publishes a committed task-started/task-ended pair synchronously, after the write lands", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-lifecycle-direct-"));
  const store = createLocalStore(root);
  try {
    const seen: string[] = [];
    let sawCommittedStateInListener = false;
    store.lifecycleEvents.subscribe({
      committed(batch) {
        for (const event of batch.events) seen.push(event.kind);
        // The defining property: by the time the listener runs, store.getTask() must already
        // reflect the write that produced this batch -- not a pending or about-to-be-rolled-back one.
        const ended = batch.events.find((event) => event.kind === "task-ended");
        if (ended) {
          sawCommittedStateInListener = store.getTask(ended.taskId)?.receipt?.state === "canceled";
        }
      },
    });
    const { task } = await store.addTask(taskInput);
    const taskId = task.id;
    await store.setApproval(taskId, "approved");
    await store.cancelTask(taskId, "it worked");
    assert.ok(seen.includes("task-started"), `expected a task-started event, got: ${seen.join(",")}`);
    assert.ok(seen.includes("task-ended"), `expected a task-ended event, got: ${seen.join(",")}`);
    assert.equal(sawCommittedStateInListener, true);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("direct LocalStore initializes a late lifecycle subscriber from the committed active-task baseline", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-lifecycle-baseline-direct-"));
  const store = createLocalStore(root);
  try {
    const { task } = await store.addTask(taskInput);
    let initialized: ReadonlySet<string> | undefined;
    let commits = 0;
    store.lifecycleEvents.subscribe({
      initialize(baseline) { initialized = baseline.activeTaskIds; },
      committed() { commits++; },
    });
    assert.deepEqual([...initialized ?? []], [task.id]);
    assert.equal(commits, 0, "initialization is a snapshot, not a synthetic commit");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("worker-backed mirror publishes lifecycle events from the broker-side committed snapshot, not the writer's own clone", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-lifecycle-worker-"));
  const store = await createWorkerLocalStore(root, { workerSource });
  try {
    const batches: string[] = [];
    store.lifecycleEvents.subscribe({ committed(batch) { for (const event of batch.events) batches.push(event.kind); } });
    const { task } = await store.addTask(taskInput);
    assert.ok(batches.includes("task-started"), `expected a task-started event from the worker mirror, got: ${batches.join(",")}`);
  } finally {
    await store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("worker-backed mirror initializes a late lifecycle subscriber from the broker's committed active-task baseline", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-lifecycle-baseline-worker-"));
  const store = await createWorkerLocalStore(root, { workerSource });
  try {
    const { task } = await store.addTask(taskInput);
    let initialized: ReadonlySet<string> | undefined;
    let commits = 0;
    store.lifecycleEvents.subscribe({
      initialize(baseline) { initialized = baseline.activeTaskIds; },
      committed() { commits++; },
    });
    assert.deepEqual([...initialized ?? []], [task.id]);
    assert.equal(commits, 0, "worker snapshot initialization is not a synthetic commit");
  } finally {
    await store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
