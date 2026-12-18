import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createLocalStore, LocalStateCapacityError } from "@/lib/native/local-store";
import { isSqliteBusy } from "@/lib/native/local-store-sqlite";
import { createWorkerLocalStore } from "@/lib/native/local-store-worker";
import { LocalStoreWriteUncertainError } from "@/lib/native/local-store-worker-protocol";
import { bundleLocalStoreWorker } from "./local-store-worker-bundle.mjs";

const workerSource = bundleLocalStoreWorker();
test("T1073: another writer's T1072 settlement is not evidence that a rejected claim committed", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-worker-attribution-"));
  const file = join(root, "state.db");
  // Schedule the independent SQLite writer inside the claim, immediately before lock acquisition.
  const overlap = `{
    console.error = (name, line) => {
      if (name === "[store-command]") require("node:fs").writeFileSync(${JSON.stringify(join(root, "trace"))}, line);
    };
    const { DatabaseSync } = require("node:sqlite"), exec = DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec = function(sql) {
      if (sql === "BEGIN IMMEDIATE" && require("node:fs").existsSync(${JSON.stringify(join(root, "armed"))})) {
        DatabaseSync.prototype.exec = exec;
        const other = new DatabaseSync(${JSON.stringify(file)});
        try { other.exec("BEGIN IMMEDIATE; UPDATE kv SET value=json_set(value,'$.computerOperations[0].state','applied'); UPDATE meta SET rev=rev+1; COMMIT"); }
        finally { other.close(); }
      }
      return exec.call(this,sql);
    };
  }`;
  const store = await createWorkerLocalStore(root, { workerSource: overlap + workerSource });
  const db = new DatabaseSync(file);
  try {
    const input = { handle:"claude", sessionId:"s", targetId:"desktop", taskId:"T1072", operationId:"nav", fingerprint:"a".repeat(64) };
    await store.claimComputerOperation(input);
    db.exec("CREATE TRIGGER reject_claim BEFORE INSERT ON mutation_receipts BEGIN SELECT RAISE(ABORT,'T1073 refusal token=private-fixture'); END");
    writeFileSync(join(root, "armed"), "");
    await assert.rejects(store.claimMutationReceipt({ runId:"owner", branchId:"b", agentId:"codex", handle:"codex", provider:"codex",
      surfaceId:"desktop", targetKey:"desktop|physical", surfaceRevision:0, operationId:"T1073" }),
    { message:"T1073 refusal token=private-fixture", errcode:1811, method:"claimMutationReceipt", phase:"write" });
    assert.equal(store.inspectComputerOperation(input)?.state, "applied");
    assert.deepEqual(store.listMutationReceipts(), []);
    const trace = JSON.parse(readFileSync(join(root,"trace"),"utf8"));
    assert.equal(trace.operationId,"T1073");
    assert.equal(trace.errcode,1811);
    assert.equal(trace.message,"T1073 refusal [redacted]");
    assert.equal(trace.uncertain,false);
    for (const field of ["queueMs","lockMs","prepareMs","publishMs","totalMs"]) assert.ok(trace[field] >= 0, field);
    assert.ok(!("args" in trace));
  } finally { db.close(); await store.close(); rmSync(root, { recursive:true, force:true }); }
});

test("a failed reply after this command's COMMIT preserves uncertainty and the SQLite cause", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-worker-after-commit-"));
  const fault = `{
    const proto = require("node:sqlite").DatabaseSync.prototype, exec = proto.exec;
    let committed = false;
    proto.exec = function(sql) {
      if (committed && sql.startsWith("PRAGMA busy_timeout")) {
        proto.exec = exec;
        return exec.call(this,"SELECT * FROM missing_after_commit");
      }
      committed = sql === "COMMIT" && require("node:fs").existsSync(${JSON.stringify(join(root, "armed"))});
      return exec.call(this,sql);
    };
  }`;
  const store = await createWorkerLocalStore(root, { workerSource: fault + workerSource });
  try {
    writeFileSync(join(root, "armed"), "");
    await assert.rejects(store.addTask(taskInput), (e) => e instanceof LocalStoreWriteUncertainError
      && e.cause instanceof Error && /missing_after_commit/.test(e.cause.message));
    assert.equal(store.snapshot().tasks.length, 1);
  } finally { await store.close(); rmSync(root, { recursive:true, force:true }); }
});
const taskInput = { from: "you", to: "codex", goal: "Persist exactly once", origin: "human_typed" as const, idempotencyKey: "worker-test-task" };

test("worker publishes committed state before writes resolve, including composed LocalStore commands", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-worker-store-"));
  const store = await createWorkerLocalStore(root, { workerSource });
  try {
    const { task } = await store.addTask(taskInput);
    const cached = store.getTask(task.id);
    assert.equal(cached?.id, task.id);
    assert.ok(Object.isFrozen(cached));
    await store.noteEvent("task.created", "event without task changes", task.id);
    assert.equal(store.getTask(task.id), cached);
    assert.equal(store.snapshot().events.at(-1)?.text, "event without task changes");
    const binding = await store.reconcileLiveProviderConnection({ provider: "codex", sessionId: "worker-bound", processId: process.pid });
    assert.ok(binding);
    assert.equal(store.verifyConnectionBinding(binding.bindingId)?.sessionId, "worker-bound");
    assert.ok((store.revision() ?? 0) > 2);
    const at = new Date().toISOString();
    assert.equal(store.recordStageTiming(task.id, {
      phase: "action", startedAt: at, endedAt: at, durationMs: 3, status: "ok", operationId: "worker-timing",
    }), true);
    await store.flushStageTiming();
    assert.equal(store.getTask(task.id)?.stageTiming?.at(-1)?.operationId, "worker-timing");
  } finally {
    await store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("worker refuses SQLite contention and state capacity errors without invalidating committed reads", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-worker-refusal-"));
  const store = await createWorkerLocalStore(root, { workerSource, lockWaitMs: 40, maxStateBytes: 1024 });
  const conflicting = new DatabaseSync(join(root, "state.db"));
  try {
    conflicting.exec("BEGIN IMMEDIATE");
    await assert.rejects(store.noteEvent("task.created", "blocked"), isSqliteBusy);
    assert.deepEqual(store.snapshot().events, []);
    conflicting.exec("ROLLBACK");
    await assert.rejects(store.noteEvent("task.created", "x".repeat(4096)), LocalStateCapacityError);
    assert.deepEqual(store.snapshot().events, []);
    await store.noteEvent("task.created", "recovered");
    assert.equal(store.snapshot().events.at(-1)?.text, "recovered");
  } finally {
    conflicting.close();
    await store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("another worker cannot acquire the same store until the owner closes", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-worker-owner-"));
  const owner = await createWorkerLocalStore(root, { workerSource });
  try {
    await assert.rejects(createWorkerLocalStore(root, { workerSource }), /already owns this store root/);
    await owner.addTask(taskInput);
    await owner.close();
    const next = await createWorkerLocalStore(root, { workerSource });
    try { assert.equal(next.snapshot().tasks.length, 1); }
    finally { await next.close(); }
  } finally {
    await owner.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a failed worker layout migration preserves the legacy and committed snapshots for the next startup", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-worker-migration-"));
  const statePath = join(root, "state.json");
  const dbPath = join(root, "state.db");
  const at = "2026-10-01T12:00:00.000Z";
  const event = { phase: "action", startedAt: at, endedAt: at, durationMs: 2, status: "ok" };
  const fixture = JSON.stringify({
    version: 1,
    nextTaskNo: 2,
    tasks: [{ ...taskInput, id: "T1", seq: 1, createdAt: at, stageTiming: [event] }],
    events: [{ kind: "task.created", text: "preserve during migration", at }],
  });
  try {
    writeFileSync(statePath, fixture);
    // Only initialize the original engine. This lets the test inject a real
    // SQLite failure after the worker starts rewriting its physical layout.
    createLocalStore(root).close();
    const fault = new DatabaseSync(dbPath);
    try {
      fault.exec(`CREATE TRIGGER fail_timing_migration BEFORE INSERT ON stage_timing
        BEGIN SELECT RAISE(ABORT, 'injected worker timing migration failure'); END;`);
    } finally {
      fault.close();
    }
    await assert.rejects(createWorkerLocalStore(root, { workerSource }), /injected worker timing migration failure/);
    assert.equal(readFileSync(statePath, "utf8"), fixture);
    const retry = new DatabaseSync(dbPath);
    try {
      assert.equal(retry.prepare("SELECT value FROM kv WHERE id = 1").get()?.value, fixture);
      assert.equal(retry.prepare("SELECT count(*) AS n FROM stage_timing").get()?.n, 0);
      assert.equal(retry.prepare("SELECT count(*) AS n FROM event_history").get()?.n, 0);
      retry.exec("DROP TRIGGER fail_timing_migration");
    } finally {
      retry.close();
    }
    const store = await createWorkerLocalStore(root, { workerSource });
    try {
      assert.deepEqual(store.getTask("T1")?.stageTiming, [event]);
      assert.equal(store.snapshot().events.at(-1)?.text, "preserve during migration");
      assert.equal(readFileSync(statePath, "utf8"), fixture);
    } finally {
      await store.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a worker exit after SQLite commit but before its reply refuses unacknowledged work as uncertain", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-worker-lost-ack-"));
  const crashBeforeReply = `
    {
      const port = require("node:worker_threads").parentPort;
      const send = port.postMessage.bind(port);
      port.postMessage = (message) => {
        if (message.type === "result" && message.id === 1) process.exit(23);
        send(message);
      };
    }
  `;
  const store = await createWorkerLocalStore(root, { workerSource: crashBeforeReply + workerSource });
  try {
    await assert.rejects(store.addTask(taskInput), LocalStoreWriteUncertainError);
    assert.throws(() => store.snapshot(), LocalStoreWriteUncertainError);
    await store.close();
    const reopened = await createWorkerLocalStore(root, { workerSource });
    try {
      assert.equal(reopened.snapshot().tasks.length, 1);
      assert.equal(reopened.snapshot().tasks[0].idempotencyKey, taskInput.idempotencyKey);
      assert.equal((await reopened.addTask(taskInput)).created, false);
      assert.equal(reopened.snapshot().tasks.length, 1);
    } finally {
      await reopened.close();
    }
  } finally {
    await store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("worker resyncs after external SQLite commits and accepts Pause without losing either writer", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-worker-resync-"));
  const store = await createWorkerLocalStore(root, { workerSource });
  try {
    const { task } = await store.addTask(taskInput);
    const cli = createLocalStore(root);
    try {
      const other = await cli.addTask({ ...taskInput, idempotencyKey: "external" });
      await cli.setDelivery(other.task.id, {state:"deferred"});
      const input = {handle:"codex", sessionId:"s", targetId:"desktop", taskId:task.id, operationId:"dispatch", fingerprint:"a".repeat(64)};
      assert.equal((await cli.claimComputerOperation(input)).state, "claimed");
      assert.ok(await cli.settleComputerOperation({...input,state:"applied"}));
      await store.pauseTask(task.id);
      assert.equal(store.inspectComputerOperation(input)?.state, "applied");
      assert.equal(store.getTask(other.task.id)?.delivery?.state, "deferred");
      assert.equal(cli.getTask(task.id)?.receipt?.state, "paused");
      await store.cancelTask(other.task.id);
      assert.equal(store.getTask(other.task.id)?.receipt?.state, "canceled");
      assert.equal(store.revision(), cli.revision());
    } finally { await cli.close(); }
  } finally { await store.close(); rmSync(root,{recursive:true,force:true}); }
});
