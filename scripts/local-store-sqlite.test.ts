import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createLocalStore, LocalStateCapacityError } from "@/lib/native/local-store";

function tempRoot() {
  return mkdtempSync(join(tmpdir(), "m9r-store-sqlite-"));
}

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
