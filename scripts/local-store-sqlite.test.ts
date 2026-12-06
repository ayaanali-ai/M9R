import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createLocalStore, LocalStateCapacityError } from "@/lib/native/local-store";
import { createSqliteStateEngine } from "@/lib/native/local-store-sqlite";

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
    const get = statement.get;
    let committed = false;
    const statementSpy = t.mock.method(Object.getPrototypeOf(statement), "get", function (this: typeof statement, ...args: Parameters<typeof get>) {
      const row = get.apply(this, args);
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
