import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createLocalStore, createReadOnlyLocalStore, isLocalStoreWriteMethod, LocalStateCapacityError, LocalStoreReadOnlyError, type LocalStore } from "@/lib/native/local-store";
import { createSqliteStateEngine, WAL_CHECKPOINT_TARGET_BYTES } from "@/lib/native/local-store-sqlite";

function tempRoot() {
  return mkdtempSync(join(tmpdir(), "m9r-store-sqlite-"));
}

test("sqlite engine persists mutations and reads them back across a fresh store instance", async () => {
  const root = tempRoot();
  const store = createLocalStore(root);
  try {
    await store.noteEvent("task.created", "hello from sqlite");
    assert.ok(existsSync(join(root, "state.db")), "the sqlite engine must write state.db, not state.json");
    assert.equal(existsSync(join(root, "state.lock")), false, "the default engine must not create the legacy directory lock");

    // A fresh instance (simulating a restarted process) reads the same committed row.
    const reopened = createLocalStore(root);
    try {
      const state = await reopened.providerUpdateState();
      assert.ok(state, "a second instance must read back what the first instance committed");
    } finally { reopened.close(); }
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("sqlite engine serializes two concurrent writers through SQLite's own lock, not the directory-lock protocol", async () => {
  const root = tempRoot();
  const a = createLocalStore(root);
  const b = createLocalStore(root);
  try {
    await Promise.all([
      a.noteEvent("task.created", "from writer a"),
      b.noteEvent("task.created", "from writer b"),
    ]);
    assert.equal(existsSync(join(root, "state.lock")), false, "the sqlite engine must never create the old lock directory");
  } finally {
    a.close();
    b.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a contended SQLite write yields to the event loop and retries after the lock clears", async () => {
  const root = tempRoot();
  const store = createLocalStore(root, { lockWaitMs: 400 });
  const competing = new DatabaseSync(join(root, "state.db"));
  try {
    competing.exec("BEGIN IMMEDIATE");
    const release = new Promise<void>((resolve, reject) => {
      setTimeout(() => {
        try {
          competing.exec("ROLLBACK");
          resolve();
        } catch (error) {
          reject(error);
        }
      }, 25);
    });
    const write = store.noteEvent("task.created", "after contention");
    const [unlock, persisted] = await Promise.allSettled([release, write]);
    if (unlock.status === "rejected") throw unlock.reason;
    if (persisted.status === "rejected") throw persisted.reason;
    assert.equal(store.snapshot().events.at(-1)?.text, "after contention");
  } finally {
    competing.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("an expired SQLite lock wait refuses only that write and leaves the store usable", async () => {
  const root = tempRoot();
  const store = createLocalStore(root, { lockWaitMs: 50 });
  const competing = new DatabaseSync(join(root, "state.db"));
  try {
    competing.exec("BEGIN IMMEDIATE");
    const failedWrite = store.noteEvent("task.created", "must not persist");
    let writePendingAtTimer: boolean | undefined;
    let pending = true;
    const probe = new Promise<void>((resolve) => setTimeout(() => {
      writePendingAtTimer = pending;
      resolve();
    }, 0));
    try {
      await assert.rejects(failedWrite, /database is locked/);
    } finally {
      pending = false;
      await probe;
      competing.exec("ROLLBACK");
    }
    assert.equal(writePendingAtTimer, true);
    await store.noteEvent("task.created", "after timeout");
    assert.deepEqual(store.snapshot().events.map((event) => event.text), ["after timeout"]);
  } finally {
    competing.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("opening an initialized SQLite store can read while a different connection holds the write lock", async () => {
  const root = tempRoot();
  const store = createLocalStore(root);
  const competing = new DatabaseSync(join(root, "state.db"));
  try {
    await store.noteEvent("task.created", "committed before the lock");
    competing.exec("BEGIN IMMEDIATE");
    const reader = createLocalStore(root, { lockWaitMs: 0 });
    try {
      assert.equal(reader.snapshot().events.at(-1)?.text, "committed before the lock");
    } finally {
      reader.close();
    }
  } finally {
    competing.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("read-only LocalStore composes partitioned WAL state and refreshes its synchronous cache by revision", async () => {
  const root = tempRoot();
  const writer = createLocalStore(root);
  const lock = new DatabaseSync(join(root, "state.db"));
  let reader: ReturnType<typeof createReadOnlyLocalStore> | undefined;
  const receipt = {
    runId: "run", branchId: "branch", agentId: "agent", surfaceId: "surface",
    operationId: "read-only-receipt", handle: "codex", provider: "codex", targetKey: "window", surfaceRevision: 1,
  };
  const at = new Date().toISOString();
  const event = { phase: "action", startedAt: at, endedAt: at, durationMs: 3, status: "ok" } as const;
  try {
    const { task } = await writer.addTask({
      from: "you", to: "codex", goal: "Read the committed task", origin: "human_typed", idempotencyKey: "read-only-task",
    });
    await writer.noteEvent("task.created", "detached event", task.id);
    assert.equal((await writer.claimMutationReceipt(receipt)).claimed, true);
    assert.equal(writer.recordStageTiming(task.id, event), true);
    await writer.flushStageTiming();
    assert.deepEqual(
      { ...lock.prepare("SELECT json_extract(value, '$.version') AS version FROM kv WHERE id = 1").get() },
      { version: 2 },
    );
    // Reader starts while a different connection holds the SQLite writer lock.
    lock.exec("BEGIN IMMEDIATE");
    try {
      reader = createReadOnlyLocalStore(root);
      assert.equal(reader.revision(), writer.revision());
      assert.deepEqual(reader.getTask(task.id)?.stageTiming, [event]);
      assert.equal(reader.inspectMutationReceipt(receipt)?.status, "claimed");
      assert.equal(reader.snapshot().events.at(-1)?.text, "detached event");
    } finally {
      lock.exec("ROLLBACK");
    }
    const initialTask = reader.getTask(task.id);
    const initialRevision = reader.revision();
    assert.ok(Object.isFrozen(initialTask));
    assert.ok(Object.isFrozen(initialTask?.stageTiming));
    await writer.noteEvent("task.created", "only the event changed", task.id);
    assert.equal(reader.snapshot().events.at(-1)?.text, "only the event changed");
    assert.equal(reader.getTask(task.id), initialTask);
    assert.equal(reader.revision(), (initialRevision ?? -1) + 1);
    const input = {handle:"codex", sessionId:"s", taskId:task.id, operationId:"fast", fingerprint:"a".repeat(64)};
    await writer.claimStageOperation(input);
    await writer.settleStageOperation({...input, state:"applied"});
    assert.equal(reader.inspectStageOperation(input)?.state, "applied");
    assert.equal(reader.getTask(task.id), initialTask, "detached operations must not reload base tasks");
    await writer.recordMutationReceipt({ ...receipt, status: "committed" });
    assert.equal(writer.recordStageTiming(task.id, { ...event, operationId: "new-timing" }), true);
    await writer.flushStageTiming();
    assert.equal(reader.inspectMutationReceipt(receipt)?.status, "committed");
    assert.equal(reader.getTask(task.id)?.stageTiming?.at(-1)?.operationId, "new-timing");
    assert.equal(reader.revision(), writer.revision());
  } finally {
    reader?.close();
    lock.close();
    writer.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("every read-only LocalStore mutation refuses without changing state files or revision", async () => {
  const root = tempRoot();
  const writer = createLocalStore(root);
  let reader: ReturnType<typeof createReadOnlyLocalStore> | undefined;
  try {
    await writer.noteEvent("task.created", "writer-owned event");
    reader = createReadOnlyLocalStore(root);
    const files = readdirSync(root).sort();
    const before = [readFileSync(join(root, "state.db")), readFileSync(join(root, "state.db-wal"))];
    const revision = reader.revision();
    const unsafeCast = reader as LocalStore;
    const at = new Date().toISOString();
    assert.equal(unsafeCast.recordStageTiming("T1", { phase: "action", startedAt: at, endedAt: at, durationMs: 1, status: "ok" }), false);
    for (const key of Object.keys(unsafeCast)) {
      if (!isLocalStoreWriteMethod(key) || key === "recordStageTiming") continue;
      // Deliberately call through a JavaScript-like untyped view. Even methods
      // that normally only write after validation must refuse before running.
      const write = unsafeCast[key] as () => Promise<unknown>;
      await assert.rejects(write, LocalStoreReadOnlyError, key);
    }
    assert.equal(reader.revision(), revision);
    assert.equal(writer.revision(), revision);
    assert.deepEqual(reader.snapshot().events.map(({ text }) => text), ["writer-owned event"]);
    assert.deepEqual([readFileSync(join(root, "state.db")), readFileSync(join(root, "state.db-wal"))], before);
    assert.deepEqual(readdirSync(root).sort(), files);
  } finally {
    reader?.close();
    writer.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("read-only LocalStore refuses missing and legacy-only roots without creating or migrating files", () => {
  const root = tempRoot();
  try {
    const missing = join(root, "never-created");
    assert.throws(() => createReadOnlyLocalStore(missing), /not initialized.*start the broker/);
    assert.equal(existsSync(missing), false);
    const statePath = join(root, "state.json");
    const legacy = JSON.stringify({ version: 1, events: [{ kind: "task.created", text: "legacy only" }] });
    writeFileSync(statePath, legacy);
    assert.throws(() => createReadOnlyLocalStore(root), /not initialized.*start the broker/);
    assert.deepEqual(readdirSync(root), ["state.json"]);
    assert.equal(readFileSync(statePath, "utf8"), legacy);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("read-only LocalStore refuses a SQLite file whose WAL exists but schema is uninitialized", () => {
  const root = tempRoot();
  const dbPath = join(root, "state.db");
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA journal_mode = WAL; CREATE TABLE unrelated (value TEXT);");
    const files = readdirSync(root).sort();
    const before = [readFileSync(dbPath), readFileSync(`${dbPath}-wal`)];
    assert.throws(() => createReadOnlyLocalStore(root), /not initialized.*prepare its schema/);
    assert.deepEqual(readdirSync(root).sort(), files);
    assert.deepEqual([readFileSync(dbPath), readFileSync(`${dbPath}-wal`)], before);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("an offline WAL store is refused without recreating its WAL or shared memory files", async () => {
  const root = tempRoot();
  try {
    const writer = createLocalStore(root);
    try { await writer.noteEvent("task.created", "already checkpointed"); }
    finally { writer.close(); }
    assert.deepEqual(readdirSync(root), ["state.db"]);
    const before = readFileSync(join(root, "state.db"));
    assert.throws(() => createReadOnlyLocalStore(root), /unavailable.*wait for the broker.*WAL files/);
    assert.deepEqual(readdirSync(root), ["state.db"]);
    assert.deepEqual(readFileSync(join(root, "state.db")), before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("sqlite engine migrates an existing state.json exactly once and leaves the original file untouched", async () => {
  const root = tempRoot();
  const seed = createLocalStore(root, { storageEngine: "file" });
  let sqlite: ReturnType<typeof createLocalStore> | undefined;
  try {
    await seed.noteEvent("task.created", "seeded before migration");
    const beforeMigration = readFileSync(join(root, "state.json"), "utf8");

    sqlite = createLocalStore(root);
    const state = await sqlite.providerUpdateState();
    assert.ok(state);
    assert.ok(existsSync(join(root, "state.db")), "migration must create state.db from the seeded state.json");
    assert.equal(readFileSync(join(root, "state.json"), "utf8"), beforeMigration, "the legacy file is a backup -- never modified or deleted");
  } finally {
    seed.close();
    sqlite?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("invalid legacy state rolls back initialization so a repaired file can migrate", () => {
  const root = tempRoot();
  const statePath = join(root, "state.json");
  const invalid = '{"version":1,"tasks":"corrupt"}';
  writeFileSync(statePath, invalid);
  let store: ReturnType<typeof createLocalStore> | undefined;
  try {
    assert.throws(() => {
      store = createLocalStore(root);
      store.snapshot();
    }, /invalid \(tasks\)/);
    store?.close();
    store = undefined;
    assert.equal(readFileSync(statePath, "utf8"), invalid);
    writeFileSync(statePath, '{"version":1,"events":[{"kind":"task.created","text":"recovered"}]}');
    store = createLocalStore(root);
    assert.equal(store.snapshot().events[0]?.text, "recovered");
  } finally {
    store?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("sqlite engine still enforces the state-size capacity limit", async () => {
  const root = tempRoot();
  const store = createLocalStore(root, { maxStateBytes: 256 });
  try {
    await assert.rejects(
      () => store.noteEvent("task.created", "x".repeat(1_000)),
      (error: unknown) => error instanceof LocalStateCapacityError,
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("event appends leave the base row unchanged and refresh other connections without reloading tasks", async () => {
  const root = tempRoot();
  const writer = createLocalStore(root);
  const reader = createLocalStore(root);
  const db = new DatabaseSync(join(root, "state.db"));
  try {
    const { task } = await writer.addTask({ from: "you", to: "codex", goal: "Keep the cached task",
      origin: "human_typed", idempotencyKey: "event-scope" });
    await writer.noteEvent("task.created", "first event");
    const cachedTask = reader.getTask(task.id);
    const base = db.prepare("SELECT value FROM kv WHERE id = 1").get()?.value;
    await writer.noteEvent("task.created", "second event");
    assert.equal(db.prepare("SELECT value FROM kv WHERE id = 1").get()?.value, base);
    assert.equal(reader.snapshot().events.at(-1)?.text, "second event");
    assert.equal(reader.getTask(task.id), cachedTask);
    await writer.addTask({ from: "you", to: "codex", goal: "Change the base snapshot",
      origin: "human_typed", idempotencyKey: "base-scope" });
    assert.equal(reader.snapshot().tasks.length, 2);
    assert.ok(reader.snapshot().events.some((event) => event.text === "second event"));
  } finally {
    db.close();
    writer.close();
    reader.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a corrupt base row is preserved even after events have been split out", async () => {
  const root = tempRoot();
  const store = createLocalStore(root);
  const engine = createSqliteStateEngine(root, { busyTimeoutMs: 400 });
  const invalid = "{ invalid snapshot";
  try {
    await store.noteEvent("task.created", "partition events");
    engine.transact(() => ({ nextRaw: invalid, result: undefined }));
    assert.throws(() => store.snapshot(), /committed row was preserved/);
    assert.equal(engine.readRaw(), invalid);
  } finally {
    engine.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("receipt updates persist independently of the base snapshot and survive reopening", async () => {
  const root = tempRoot();
  const store = createLocalStore(root);
  const db = new DatabaseSync(join(root, "state.db"));
  const receipt = {
    runId: "run", branchId: "branch", agentId: "agent", surfaceId: "surface",
    operationId: "operation", handle: "codex", provider: "codex",
    targetKey: "window", surfaceRevision: 1,
  };
  const base = () => db.prepare("SELECT value FROM kv WHERE id = 1").get()?.value;
  try {
    await store.noteEvent("task.created", "base snapshot");
    await store.claimMutationReceipt(receipt);
    const before = base();
    await store.recordMutationReceipt({ ...receipt, status: "committed" });
    assert.equal(base(), before, "settling one receipt must leave the base row unchanged");
    const reopened = createLocalStore(root);
    try {
      assert.equal(reopened.inspectMutationReceipt(receipt)?.status, "committed");
      assert.equal(reopened.snapshot().events[0]?.text, "base snapshot");
      await reopened.noteEvent("task.created", "after receipt");
    } finally {
      reopened.close();
    }
    assert.equal(store.inspectMutationReceipt(receipt)?.status, "committed");
  } finally {
    db.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("receipt layout migration rolls back completely after an insert failure", async () => {
  const root = tempRoot();
  const legacy = {
    key: "legacy", runId: "run", branchId: "branch", agentId: "agent",
    surfaceId: "surface", operationId: "legacy", handle: "codex", provider: "codex",
    targetKey: "window", surfaceRevision: 1, status: "uncertain", updatedAt: new Date().toISOString(),
  };
  const raw = JSON.stringify({ version: 1, mutationReceipts: [legacy] });
  writeFileSync(join(root, "state.json"), raw);
  const store = createLocalStore(root);
  const db = new DatabaseSync(join(root, "state.db"));
  try {
    const revision = store.revision();
    db.exec(`CREATE TRIGGER reject_receipt BEFORE INSERT ON mutation_receipts
      BEGIN SELECT RAISE(ABORT, 'injected receipt write failure'); END`);
    await assert.rejects(store.recordMutationReceipt({ ...legacy, operationId: "new", status: "committed" }),
      /injected receipt write failure/);
    assert.equal(db.prepare("SELECT value FROM kv WHERE id = 1").get()?.value, raw);
    assert.equal(store.revision(), revision);
    db.exec("DROP TRIGGER reject_receipt");
    await store.recordMutationReceipt({ ...legacy, operationId: "new", status: "committed" });
    assert.equal(db.prepare("SELECT json_extract(value, '$.version') AS version FROM kv WHERE id = 1").get()?.version, 2);
    assert.equal(db.prepare("SELECT count(*) AS count FROM mutation_receipts").get()?.count, 2);
    assert.deepEqual(store.listMutationReceipts().map((receipt) => receipt.status), ["uncertain", "committed"]);
  } finally {
    db.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a timing-only flush updates task timing rows without rewriting the base snapshot", async () => {
  const root = tempRoot();
  const store = createLocalStore(root);
  const db = new DatabaseSync(join(root, "state.db"));
  try {
    const { task } = await store.addTask({ from: "you", to: "codex", goal: "Track timing", origin: "human_typed", idempotencyKey: "track-timing" });
    const event = { phase: "action" as const, startedAt: new Date(0).toISOString(),
      endedAt: new Date(1).toISOString(), durationMs: 1, status: "ok" as const };
    assert.equal(store.recordStageTiming(task.id, event), true);
    await store.flushStageTiming();
    const before = db.prepare("SELECT value FROM kv WHERE id = 1").get()?.value;
    assert.equal(store.recordStageTiming(task.id, event), true);
    await store.flushStageTiming();
    assert.equal(db.prepare("SELECT value FROM kv WHERE id = 1").get()?.value, before);
    const reopened = createLocalStore(root);
    try {
      assert.equal(reopened.getTask(task.id)?.stageTiming?.length, 2);
      assert.equal(reopened.getTask(task.id)?.stageTimingSummary?.action?.count, 2);
    } finally {
      reopened.close();
    }
  } finally {
    db.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a rolled-back task-state write leaves its buffered timing available for retry", async () => {
  const root = tempRoot();
  const store = createLocalStore(root);
  const db = new DatabaseSync(join(root, "state.db"));
  try {
    const { task } = await store.addTask({ from: "you", to: "codex", goal: "Track timing", origin: "human_typed", idempotencyKey: "timing-retry" });
    const event = { phase: "action" as const, startedAt: new Date(0).toISOString(),
      endedAt: new Date(1).toISOString(), durationMs: 1, status: "ok" as const };
    assert.equal(store.recordStageTiming(task.id, event), true);
    db.exec(`CREATE TRIGGER reject_snapshot BEFORE UPDATE ON kv
      BEGIN SELECT RAISE(ABORT, 'injected snapshot write failure'); END`);
    await assert.rejects(store.noteEvent("task.created", "must roll back"), /injected snapshot write failure/);
    db.exec("DROP TRIGGER reject_snapshot");
    await store.flushStageTiming();
    assert.equal(store.getTask(task.id)?.stageTiming?.length, 1);
    assert.ok(!store.snapshot().events.some((entry) => entry.text === "must roll back"));
    await store.flushStageTiming();
    assert.equal(store.getTask(task.id)?.stageTimingSummary?.action?.count, 1);
  } finally {
    db.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("SQLite revisions and cached snapshots track committed writes across connections", async () => {
  const root = tempRoot();
  const reader = createLocalStore(root);
  const writer = createLocalStore(root);
  const engine = createSqliteStateEngine(root, { busyTimeoutMs: 400 });
  try {
    const before = reader.revision();
    assert.deepEqual(reader.snapshot().events, []);
    await writer.noteEvent("task.created", "first");
    assert.notEqual(reader.revision(), before);
    assert.equal(reader.revision(), writer.revision());
    assert.equal(reader.snapshot().events.at(-1)?.text, "first");

    const committed = engine.revision();
    engine.transact(() => ({ result: undefined }));
    assert.throws(() => engine.transact(() => { throw new Error("rollback"); }), /rollback/);
    assert.equal(engine.revision(), committed);
    assert.equal(reader.revision(), committed);

    await reader.noteEvent("task.created", "second");
    assert.notEqual(reader.revision(), committed);
    assert.equal(reader.snapshot().events.at(-1)?.text, "second");
    assert.equal(writer.snapshot().events.at(-1)?.text, "second");
  } finally {
    engine.close();
    writer.close();
    reader.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("separate SQLite engine connections observe each other's committed writes immediately", () => {
  const root = tempRoot();
  const engineA = createSqliteStateEngine(root, { busyTimeoutMs: 400 });
  const engineB = createSqliteStateEngine(root, { busyTimeoutMs: 400 });
  try {
    const initialRevision = engineB.revision();
    assert.equal(engineB.readRaw(), null, "warm the reader connection's prepared statements before the write");

    const committedRaw = JSON.stringify({ version: 1, marker: "written by engine A" });
    engineA.transact(() => ({ nextRaw: committedRaw, result: undefined }));

    assert.notEqual(engineB.revision(), initialRevision, "the independent connection sees the committed revision");
    assert.equal(engineB.readRaw(), committedRaw, "the independent connection sees the committed value immediately");
  } finally {
    engineB.close();
    engineA.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("SQLite snapshot keeps revision and payload paired when a writer commits just after the reader's first statement", (t) => {
  const root = tempRoot();
  const writer = createSqliteStateEngine(root, { busyTimeoutMs: 400 });
  const reader = createSqliteStateEngine(root, { busyTimeoutMs: 400 });
  const prototypeSource = new DatabaseSync(":memory:");
  try {
    writer.transact(() => ({ nextRaw: "first", result: undefined }));
    const first = reader.readSnapshot();
    assert.equal(first.raw, "first");

    // Inject a commit immediately after the first SQL read. A split implementation
    // would label "second" with the old revision. The atomic read returns "first".
    const statement = prototypeSource.prepare("SELECT 1");
    const all = statement.all;
    let committed = false;
    const statementSpy = t.mock.method(Object.getPrototypeOf(statement), "all", function (this: typeof statement, ...args: Parameters<typeof all>) {
      const row = all.apply(this, args);
      if (!committed) {
        committed = true;
        writer.transact(() => ({ nextRaw: "second", result: undefined }));
      }
      return row;
    });
    try {
      assert.deepEqual(reader.readSnapshot(), first);
      assert.equal(committed, true);
    } finally { statementSpy.mock.restore(); }

    const second = reader.readSnapshot(first.revision);
    assert.deepEqual(second, { revision: first.revision + 1, raw: "second" });
    assert.deepEqual(reader.readSnapshot(second.revision), { revision: second.revision, raw: null });
  } finally {
    prototypeSource.close();
    reader.close();
    writer.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("P1-04: a timing-only flush never mutates the live cached state object in place", async () => {
  const root = tempRoot();
  const store = createLocalStore(root);
  try {
    const { task } = await store.addTask({ from: "you", to: "codex", goal: "Track timing", origin: "human_typed", idempotencyKey: "timing-no-mutate" });
    // Capture the cached object readState() hands out *before* the timing-only update, the same
    // reference every other caller reading at this revision also received. A timing-only update
    // must build a fresh state to persist, never reach back into this frozen snapshot and mutate it.
    const before = store.getTask(task.id)!;
    const beforeRevision = store.revision();
    const at = new Date().toISOString();
    assert.equal(store.recordStageTiming(task.id, { phase: "action", startedAt: at, endedAt: at, durationMs: 5, status: "ok" }), true);
    await store.flushStageTiming();
    assert.equal(before.goal, "Track timing", "the pre-flush snapshot's task must be unchanged");
    assert.equal(before.stageTiming, undefined, "the pre-flush snapshot must not have gained the new timing event in place");
    assert.ok(store.revision()! > beforeRevision!, "the flush must still have committed a new revision");
    const after = store.getTask(task.id)!;
    assert.ok(after.stageTiming && after.stageTiming.length > 0, "the post-flush read must see the new timing event");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("SQLite cached tasks cannot be mutated and a rejected write leaves the cache intact", async () => {
  const root = tempRoot();
  const store = createLocalStore(root, { maxStateBytes: 4096 });
  try {
    const { task } = await store.addTask({ from: "you", to: "codex", goal: "Keep original", origin: "human_typed", idempotencyKey: "cache-mutation", pointers: ["original"] });
    const cached = store.getTask(task.id)!;
    const revision = store.revision();
    assert.throws(() => { cached.goal = "changed"; }, TypeError);
    assert.throws(() => { cached.pointers.push("changed"); }, TypeError);
    await assert.rejects(store.noteEvent("task.created", "x".repeat(8192)), LocalStateCapacityError);
    assert.equal(store.revision(), revision);
    assert.equal(store.getTask(task.id)?.goal, "Keep original");
    assert.deepEqual(store.getTask(task.id)?.pointers, ["original"]);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("one desktop action's receipts never reload the whole state, and another process's write costs exactly one reload", async (t) => {
  const root = tempRoot();
  const mcp = createLocalStore(root); const broker = createLocalStore(root);
  try {
    const marker = "whole-state-marker-91c4";
    const { task } = await mcp.addTask({ from: "you", to: "codex", goal: marker, origin: "human_typed", idempotencyKey: "hot-path" });
    const input = { handle: "codex", sessionId: "s", targetId: "target", taskId: task.id, operationId: "op-1", fingerprint: "a".repeat(64) };
    mcp.getTask(task.id);
    const parse = JSON.parse; let loads = 0;
    t.mock.method(JSON, "parse", ((text: string, reviver?: never) => { if (typeof text === "string" && text.includes(marker)) loads += 1; return parse(text, reviver); }) as typeof JSON.parse);
    const costOf = async (run: () => unknown) => { loads = 0; await run(); return loads; };
    assert.equal(await costOf(async () => {
      assert.equal((await mcp.claimComputerOperation(input)).state, "claimed");
      mcp.getTask(task.id); mcp.inspectComputerOperation(input);
      assert.equal(await mcp.settleComputerOperation({ ...input, state: "applied" }), true);
      mcp.getTask(task.id); mcp.inspectComputerOperation(input);
    }), 0, "claim, settle and the reads between them reuse the state this process just wrote");
    await broker.claimStageOperation({ handle: "codex", sessionId: "s", taskId: task.id, operationId: "op-2", fingerprint: "b".repeat(64) });
    assert.equal(await costOf(() => { for (let read = 0; read < 5; read += 1) mcp.getTask(task.id); }), 1);
    assert.equal(mcp.inspectStageOperation({ handle: "codex", sessionId: "s", taskId: task.id, operationId: "op-2", fingerprint: "b".repeat(64) })?.state, "in_progress", "the other process's receipt is visible");
  } finally {
    t.mock.restoreAll(); mcp.close(); broker.close(); rmSync(root, { recursive: true, force: true });
  }
});

test("SQLite never rebuilds the state document: its reads return stored rows, not a re-encoded document", (t) => {
  const root = tempRoot();
  const prepared: string[] = [];
  const prepare = DatabaseSync.prototype.prepare;
  t.mock.method(DatabaseSync.prototype, "prepare", function (this: DatabaseSync, sql: string) { prepared.push(sql); return prepare.call(this, sql); });
  try {
    createLocalStore(root).close();
    assert.ok(prepared.length > 0);
    assert.deepEqual(prepared.filter((sql) => /json_(?:set|patch|group_array|each)/.test(sql)), []);
  } finally { t.mock.restoreAll(); rmSync(root, { recursive: true, force: true }); }
});

test("settled desktop receipts are retired with age or with their task, and every receipt that still guards work is kept", async () => {
  const root = tempRoot();
  const start = Date.parse("2026-12-01T00:00:00Z"); let at = start;
  const store = createLocalStore(root, { now: () => new Date(at) });
  try {
    const add = async (key: string) => (await store.addTask({ from: "you", to: "codex", goal: key, origin: "human_typed", idempotencyKey: key })).task.id;
    const ended = await add("ended"); const active = await add("active");
    const computer = (operationId: string, taskId?: string) => ({ handle: "codex", sessionId: "s", targetId: "target", operationId, fingerprint: "a".repeat(64), ...(taskId ? { taskId } : {}) });
    const stage = (operationId: string, taskId: string) => ({ handle: "codex", sessionId: "s", taskId, operationId, fingerprint: "b".repeat(64) });
    for (let index = 0; index < 60; index += 1) {
      await store.claimComputerOperation(computer(`old-${index}`, ended)); await store.settleComputerOperation({ ...computer(`old-${index}`, ended), state: "applied" });
      await store.claimStageOperation(stage(`old-${index}`, ended)); await store.settleStageOperation({ ...stage(`old-${index}`, ended), state: "applied" });
    }
    for (const input of [computer("active-applied", active), computer("no-task")]) { await store.claimComputerOperation(input); await store.settleComputerOperation({ ...input, state: "applied" }); }
    await store.claimComputerOperation(computer("ended-uncertain", ended)); await store.settleComputerOperation({ ...computer("ended-uncertain", ended), state: "uncertain" });
    await store.claimComputerOperation(computer("active-running", active));
    await store.cancelTask(ended, "you");
    at = start + 60 * 60_000;
    await add("an hour later");
    assert.equal(store.inspectComputerOperation(computer("old-0", ended))?.state, "applied", "a fresh receipt still answers a replay");
    assert.equal(storedReceipts(root), 124);
    at = start + 25 * 60 * 60_000;
    await add("a day later");
    assert.equal(storedReceipts(root), 3);
    assert.equal(store.inspectComputerOperation(computer("active-applied", active))?.state, "applied");
    assert.equal(store.inspectComputerOperation(computer("active-running", active))?.state, "in_progress");
    assert.equal(store.inspectComputerOperation(computer("ended-uncertain", ended))?.state, "uncertain");
    assert.ok(store.getTask(ended) && store.getTask(active), "no task is lost");
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
function storedReceipts(root: string): number {
  const db = new DatabaseSync(join(root, "state.db"));
  try {
    return Number(db.prepare("SELECT count(*) AS n FROM operation_receipts").get()!.n);
  } finally { db.close(); }
}

test("an oversized write-ahead log left by an earlier process is folded back on open, and the log stays bounded", async () => {
  const root = tempRoot();
  const first = createLocalStore(root);
  await first.noteEvent("task.created", "kept through the checkpoint");
  const holder = new DatabaseSync(join(root, "state.db"));
  const wal = () => statSync(join(root, "state.db-wal")).size;
  try {
    holder.exec("PRAGMA wal_autocheckpoint = 0; CREATE TABLE filler (value BLOB)");
    holder.exec(`INSERT INTO filler VALUES (zeroblob(${WAL_CHECKPOINT_TARGET_BYTES + 4 * 1024 * 1024}))`);
    const oversized = wal();
    assert.ok(oversized > WAL_CHECKPOINT_TARGET_BYTES);
    const second = createLocalStore(root);
    try {
      assert.ok(wal() < 1024 * 1024, `log is ${wal()} bytes after open, was ${oversized}`);
      await second.noteEvent("task.created", "written after the checkpoint");
      const engine = createSqliteStateEngine(root, { busyTimeoutMs: 0 });
      try { assert.equal(engine.readRaw()!.match(/through the checkpoint|after the checkpoint/g)?.length, 2, "no committed event is lost"); } finally { engine.close(); }
    } finally { second.close(); }
  } finally { holder.close(); first.close(); rmSync(root, { recursive: true, force: true }); }
});
