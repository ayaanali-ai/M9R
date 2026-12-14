import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createLocalStore, rmSync } from "./test-store-cleanup";
import { persistFinalReceipt } from "../src/lib/native/receipt-persistence";

test("stage operation claims and final receipts survive LocalStore recreation and reject id reuse", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-stage-operation-receipt-"));
  try {
    const firstStore = createLocalStore(root);
    const identity = await firstStore.issueIdentity("codex", "codex", "session-one");
    const task = (await firstStore.addTask({ from: "you", to: "codex", goal: "Use stage", origin: "human_typed", idempotencyKey: "stage-receipt" })).task;
    const operation = { handle: "codex", sessionId: identity.sessionId, taskId: task.id, operationId: "mcp-call-1", fingerprint: "a".repeat(64) };

    assert.equal((await firstStore.claimStageOperation(operation)).state, "claimed");
    assert.equal((await createLocalStore(root).claimStageOperation(operation)).state, "in_progress");
    assert.equal(await firstStore.settleStageOperation({ ...operation, state: "applied" }), true);

    const restartedStore = createLocalStore(root);
    assert.equal((await restartedStore.claimStageOperation(operation)).state, "applied");
    assert.equal((await restartedStore.claimStageOperation({ ...operation, fingerprint: "b".repeat(64) })).state, "conflict");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a final receipt outlives a lock longer than its caller waits, and only a lock refusal is retried", async () => {
  const busy = () => Object.assign(new Error("database is locked"), { errcode: 5 });
  let writes = 0;
  let landed = () => {};
  const saved = new Promise<void>((resolve) => { landed = resolve; });
  await assert.rejects(persistFinalReceipt(async () => {
    writes += 1;
    if (writes < 4) throw busy();
    landed();
  }, 30), /database is locked/);
  await saved;
  assert.equal(writes, 4);

  let refused = 0;
  await assert.rejects(persistFinalReceipt(async () => { refused += 1; throw new Error("store is closed"); }), /store is closed/);
  assert.equal(refused, 1);
});

test("an interrupted stage operation remains uncertain and cannot be reclaimed", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-stage-operation-uncertain-"));
  try {
    const store = createLocalStore(root);
    const identity = await store.issueIdentity("codex", "codex", "session-one");
    const task = (await store.addTask({ from: "you", to: "codex", goal: "Use stage", origin: "human_typed", idempotencyKey: "stage-uncertain" })).task;
    const operation = { handle: "codex", sessionId: identity.sessionId, taskId: task.id, operationId: "mcp-call-2", fingerprint: "c".repeat(64) };

    assert.equal((await store.claimStageOperation(operation)).state, "claimed");
    assert.equal(await store.settleStageOperation({ ...operation, state: "uncertain" }), true);
    assert.equal((await createLocalStore(root).claimStageOperation(operation)).state, "uncertain");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pausing a task reconciles its unfinished native operation as uncertain without replaying it", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-stage-operation-paused-"));
  try {
    const store = createLocalStore(root);
    const identity = await store.issueIdentity("codex", "codex", "session-one");
    const task = (await store.addTask({ from: "you", to: "codex", goal: "Use stage", origin: "human_typed", idempotencyKey: "stage-paused" })).task;
    const operation = { handle: "codex", sessionId: identity.sessionId, taskId: task.id, operationId: "mcp-call-paused", fingerprint: "d".repeat(64) };

    assert.equal((await store.claimStageOperation(operation)).state, "claimed");
    await store.pauseTask(task.id);
    assert.equal((await createLocalStore(root).claimStageOperation(operation)).state, "uncertain");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
