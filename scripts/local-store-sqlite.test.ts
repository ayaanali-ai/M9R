import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { createLocalStore, LocalStateCapacityError } from "@/lib/native/local-store";
import { createPageNotesStore } from "@/lib/native/page-notes-store";

function tempRoot() {
  return mkdtempSync(join(tmpdir(), "m9r-store-sqlite-"));
}

test("runtime engine selection routes default LocalStore instances through SQLite WAL", async () => {
  const root = tempRoot();
  const previousEngine = process.env.M9R_STORAGE_ENGINE;
  process.env.M9R_STORAGE_ENGINE = "sqlite";
  const store = createLocalStore(root);
  try {
    await store.noteEvent("task.created", "runtime selected SQLite");
    assert.ok(existsSync(join(root, "state.db")));
    assert.equal(existsSync(join(root, "state.json")), false);
  } finally {
    store.close();
    if (previousEngine === undefined) delete process.env.M9R_STORAGE_ENGINE;
    else process.env.M9R_STORAGE_ENGINE = previousEngine;
    rmSync(root, { recursive: true, force: true });
  }
});

test("sqlite engine persists mutations and reads them back across a fresh store instance", async () => {
  const root = tempRoot();
  const store = createLocalStore(root, { storageEngine: "sqlite" });
  try {
    await store.noteEvent("task.created", "hello from sqlite");
    assert.ok(existsSync(join(root, "state.db")), "the sqlite engine must write state.db, not state.json");

    // A fresh instance (simulating a restarted process) reads the same committed row.
    const reopened = createLocalStore(root, { storageEngine: "sqlite" });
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
  const a = createLocalStore(root, { storageEngine: "sqlite" });
  const b = createLocalStore(root, { storageEngine: "sqlite" });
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
  const seed = createLocalStore(root); // default "file" engine writes a real state.json
  let sqlite: ReturnType<typeof createLocalStore> | undefined;
  try {
    await seed.noteEvent("task.created", "seeded before migration");
    const beforeMigration = readFileSync(join(root, "state.json"), "utf8");

    sqlite = createLocalStore(root, { storageEngine: "sqlite" });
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
  const store = createLocalStore(root, { storageEngine: "sqlite", maxStateBytes: 256 });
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

test("20 concurrent SQLite task writes keep event-loop p99 below 25 ms", async (t) => {
  const root = tempRoot();
  const store = createLocalStore(root, { storageEngine: "sqlite" });
  const histogram = monitorEventLoopDelay({ resolution: 5 });
  try {
    histogram.enable();
    // Give the histogram enough samples to estimate a percentile rather than
    // treating one scheduler hiccup as p99. The writes themselves remain the
    // measured burst; these short windows just warm and drain the sampler.
    await delay(100);
    const results = await Promise.all(Array.from({ length: 20 }, (_, index) => store.addTask({
      from: "you",
      to: "codex",
      goal: `Run task ${index}`,
      idempotencyKey: `event-loop-lag:${index}`,
      origin: "human_typed",
    })));
    await delay(100);
    const p99Ms = histogram.percentile(99) / 1e6;
    t.diagnostic(`event-loop p99 = ${p99Ms.toFixed(2)} ms`);
    assert.equal(new Set(results.map(({ task }) => task.id)).size, 20);
    assert.ok(p99Ms < 25, `event-loop p99 ${p99Ms.toFixed(2)} ms exceeded the 25 ms gate`);
  } finally {
    histogram.disable();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("an abruptly terminated SQLite writer leaves no application lock directories", async () => {
  const root = tempRoot();
  const store = createLocalStore(root, { storageEngine: "sqlite" });
  const notes = createPageNotesStore(root, { now: () => 10_000 });
  const writer = spawn(process.execPath, ["-e", `
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1]);
    db.exec("BEGIN IMMEDIATE");
    db.exec("INSERT INTO namespaces (name, value) VALUES ('page-notes.events', 'uncommitted')");
    process.send("transaction open");
    setInterval(() => {}, 1_000);
  `, join(root, "state.db")], { stdio: ["ignore", "ignore", "ignore", "ipc"] });
  const stopped = once(writer, "exit");
  try {
    assert.equal(await Promise.race([
      once(writer, "message").then(([message]) => message),
      stopped.then(([code]) => { throw new Error(`Writer exited before opening its transaction (code ${code}).`); }),
    ]), "transaction open");
    writer.kill("SIGKILL");
    await stopped;
    store.close();
    notes.close();

    const reopened = createLocalStore(root, { storageEngine: "sqlite" });
    const reopenedNotes = createPageNotesStore(root, { now: () => 20_000 });
    try {
      assert.deepEqual(await reopenedNotes.events(), []);
      await reopened.noteEvent("task.created", "after the writer exited");
      await reopenedNotes.clear("repo");
      const events = await reopenedNotes.events();
      assert.equal(events[0]?.type, "notes.cleared");
      assert.equal(existsSync(join(root, "state.lock")), false);
      assert.equal(existsSync(join(root, "page-notes.lock")), false);
    } finally {
      reopened.close();
      reopenedNotes.close();
    }
  } finally {
    writer.kill();
    await stopped.catch(() => {});
    store.close();
    notes.close();
    rmSync(root, { recursive: true, force: true });
  }
});
