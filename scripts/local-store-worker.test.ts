import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { createMultiplayerDispatchFence, desktopWindowMutationTarget } from "@/lib/native/multiplayer-dispatch-fence";
import { startWebBroker } from "@/lib/native/web-broker-server";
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
        try { other.exec("BEGIN IMMEDIATE; UPDATE operation_receipts SET value=json_set(value,'$.state','applied') WHERE kind='computerOperations'; UPDATE operation_layout SET rev=(SELECT rev+1 FROM meta); UPDATE meta SET rev=rev+1; COMMIT"); }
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

// Keep the real bundled worker and SQLite. Interrupt only the outbound message at the fault boundary.
function interrupted(root: string, fault: "claim" | "snapshot" | "stall" | "idle") {
  return `{
    const fs = require("node:fs"), port = require("node:worker_threads").parentPort;
    const starts = ${JSON.stringify(join(root, "starts"))}, mode = ${JSON.stringify(fault)};
    fs.appendFileSync(starts, "x");
    const boot = fs.statSync(starts).size;
    if (mode === "snapshot" && boot === 2) process.exit(24);
    const send = port.postMessage.bind(port);
    let ready = false;
    port.postMessage = message => {
      if (boot === 1 && ready) {
        if (mode === "snapshot" && message.type === "state-chunk") process.exit(23);
        if (message.type === "result" && (mode === "claim" ? message.value?.record?.operationId === "lost" : message.id === 1)) {
          if (mode === "stall") return;
          process.exit(23);
        }
      }
      if (message.type === "ready") ready = true;
      send(message);
      if (mode === "idle" && boot === 2 && message.type === "ready") process.exit(25);
    };
  }` + workerSource;
}

async function waitForSnapshot(store: Awaited<ReturnType<typeof createWorkerLocalStore>>) {
  const deadline = Date.now() + 6000;
  for (;;) {
    try { return store.snapshot(); }
    catch (error) { if (Date.now() > deadline) throw error; }
    await delay(25);
  }
}

test("lost claim reply recovers one broker writer and keeps the same fence closed to replay", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-claim-recover-"));
  const store = await createWorkerLocalStore(root, { workerSource: interrupted(root,"claim") });
  const fence = createMultiplayerDispatchFence({ store, recoverDesktop:true });
  const target = desktopWindowMutationTarget({pid:321, windowId:"123"});
  const input = { agent:"codex", provider:"codex", sessionId:"c", operationId:"lost", target };
  let broker: Awaited<ReturnType<typeof startWebBroker>> | undefined;
  try {
    broker = await startWebBroker({ key:"a".repeat(64), port:0, agentMcpStore:store, mutationFence:fence });
    const other = await fence.begin({agent:"claude",provider:"claude",sessionId:"a",operationId:"peer",
      target:desktopWindowMutationTarget({pid:654,windowId:"456"})});
    assert.ok(other.ok && !other.duplicate);
    const lost = await fence.begin(input);
    assert.ok(!lost.ok && lost.code === "receipt-store-unavailable");
    assert.throws(() => store.snapshot(), LocalStoreWriteUncertainError);
    await Promise.all(Array.from({length:8}, () => waitForSnapshot(store)));
    assert.equal(readFileSync(join(root,"starts"),"utf8"),"xx");
    assert.equal(store.listMutationReceipts().length,2);
    const health = await (await fetch(`http://127.0.0.1:${broker.port}/health`)).json();
    assert.equal(health.storeWorker,"ready");
    assert.equal(health.mutations.unresolved,1);
    assert.equal(health.mutations.inFlight,1);
    assert.equal((await other.transaction.commit({status:"applied"})).durable,true);
    const blocked = await fence.begin({...input,operationId:"next"});
    assert.ok(!blocked.ok && blocked.code === "surface-unresolved");
    await fence.observeSurface(target.surfaceId);
    const replay = await fence.begin(input);
    assert.ok(!replay.ok && replay.code === "already-terminal");
    const next = await fence.begin({...input,operationId:"next"});
    assert.ok(next.ok && !next.duplicate);
    await next.transaction.release("fixture");
  } finally { await broker?.close(); await store.close(); rmSync(root,{recursive:true,force:true}); }
});

test("an idle replacement exit cannot start a respawn loop or latch the store", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-idle-exit-"));
  const store = await createWorkerLocalStore(root, {workerSource:interrupted(root,"idle")});
  try {
    await assert.rejects(store.addTask(taskInput), LocalStoreWriteUncertainError);
    const deadline = Date.now() + 4000;
    while (store.workerStatus() !== "unavailable" && Date.now() < deadline) await delay(25);
    assert.equal(readFileSync(join(root,"starts"),"utf8"),"xx","no third boot without demand");
    assert.equal((await waitForSnapshot(store)).tasks.length,1);
  } finally { await store.close(); rmSync(root,{recursive:true,force:true}); }
});

test("lost snapshot survives a failed first recovery, preserves subscribers and never resends writes", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-snapshot-recover-"));
  const store = await createWorkerLocalStore(root, {workerSource:interrupted(root,"snapshot")});
  const events: string[] = [];
  try {
    store.lifecycleEvents.subscribe({ committed(batch) { events.push(...batch.events.map(e=>e.kind)); } });
    const pause = store.pauseTask;
    await assert.rejects(store.addTask(taskInput), LocalStoreWriteUncertainError);
    const {tasks} = await waitForSnapshot(store);
    assert.equal(tasks.length,1);
    assert.equal(readFileSync(join(root,"starts"),"utf8"),"xxx");
    await pause(tasks[0].id);
    assert.equal(store.getTask(tasks[0].id)?.receipt?.state,"paused");
    assert.deepEqual(events,["task-created","task-started","task-ended"]);
  } finally { await store.close(); rmSync(root,{recursive:true,force:true}); }
});

test("a stalled reply expires as uncertain without blocking future work", {timeout:10000}, async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-stall-recover-"));
  const store = await createWorkerLocalStore(root, {workerSource:interrupted(root,"stall"), responseTimeoutMs:800});
  try {
    const guard = AbortSignal.timeout(4000);
    await assert.rejects(Promise.race([store.noteEvent("task.created","once"),new Promise((_,reject) =>
      guard.addEventListener("abort",() => reject(Error("pending request never settled"))))]), LocalStoreWriteUncertainError);
    assert.equal((await waitForSnapshot(store)).events.length,1);
    await store.noteEvent("task.created","after");
    assert.deepEqual(store.snapshot().events.map(e=>e.text),["once","after"]);
  } finally { await store.close(); rmSync(root,{recursive:true,force:true}); }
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

test("indexed operation claim, settle and replay never rewrite base state or detached history", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-replay-"));
  const probe = `{
    const stringify = JSON.stringify;
    JSON.stringify = function(value, ...args) {
      if (value?.tasks && value?.version && require("node:fs").existsSync(${JSON.stringify(join(root, "armed"))}))
        throw Error("serialized base during operation");
      return stringify(value, ...args);
    };
  }`;
  const store = await createWorkerLocalStore(root, { workerSource: probe + workerSource });
  const db = new DatabaseSync(join(root, "state.db"));
  try {
    const { task } = await store.addTask(taskInput);
    await store.noteEvent("task.created", "preserve history", task.id);
    writeFileSync(join(root, "armed"), "");
    db.exec("CREATE TRIGGER no_base BEFORE UPDATE ON kv BEGIN SELECT RAISE(ABORT,'base rewrite'); END");
    db.exec("CREATE TABLE writes(n); CREATE TRIGGER history_write AFTER UPDATE OF value ON event_history BEGIN INSERT INTO writes VALUES(1); END");
    const input = { handle:"codex", sessionId:"s", targetId:"desktop", taskId:task.id, operationId:"op", fingerprint:"a".repeat(64) };
    const other = { ...input, fingerprint:"b".repeat(64) };
    const start = Number(store.revision());
    await store.claimStageOperation(input);
    await store.claimComputerOperation(input);
    assert.equal((await store.claimStageOperation(input)).state, "in_progress");
    assert.equal((await store.claimComputerOperation(other)).state, "conflict");
    assert.equal(await store.releaseStageOperation(other), false);
    assert.equal(await store.releaseComputerOperation(other), false);
    for (let i = 0; i < 2; i++) {
      assert.equal(await store.settleStageOperation({ ...input, state:"applied" }), true);
      assert.equal(await store.settleComputerOperation({ ...input, state:"uncertain" }), true);
    }
    assert.deepEqual([db.prepare("SELECT rev FROM meta").get()?.rev, store.revision(),
      db.prepare("SELECT count(*) AS n FROM writes").get()?.n], [start + 4, start + 4, 0]);
    assert.equal(store.inspectComputerOperation(input)?.state, "uncertain");
    assert.equal(store.inspectStageOperation(input)?.state, "applied");
    assert.equal(db.prepare("SELECT count(*) AS n FROM operation_receipts").get()?.n, 2);
  } finally { db.close(); await store.close(); rmSync(root, { recursive:true, force:true }); }
});

test("partitioned mutation writes serialize only changed receipt rows", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-receipt-delta-"));
  const probe = `{
    const stringify = JSON.stringify;
    JSON.stringify = function(value, ...args) {
      if (value?.operationId === "retained" && value?.key && require("node:fs").existsSync(${JSON.stringify(join(root, "armed"))}))
        throw Error("serialized untouched receipt");
      return stringify(value, ...args);
    };
  }`;
  const store = await createWorkerLocalStore(root, { workerSource: probe + workerSource });
  try {
    const input = { runId:"owner", branchId:"b", agentId:"codex", handle:"codex", provider:"codex",
      surfaceId:"desktop", targetKey:"desktop|physical", surfaceRevision:0, operationId:"next" };
    await store.recordMutationReceipt({ ...input, operationId:"retained", status:"committed" });
    writeFileSync(join(root, "armed"), "");
    await store.claimMutationReceipt(input);
    await store.recordMutationReceipt({ ...input, status:"uncertain", detail:"確認" });
    assert.equal(await store.reconcileMutationSurface(input.surfaceId, 1), 1);
    assert.deepEqual(store.listMutationReceipts().map(r => r.status), ["committed", "reconciled"]);
  } finally { await store.close(); rmSync(root, { recursive:true, force:true }); }
});
