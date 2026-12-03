import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createPageNotesStore } from "@/lib/native/page-notes-store";
import { createLocalStore } from "@/lib/native/local-store";

function value<T>(result: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

test("page notes share the LocalStore SQLite database and survive a new store instance", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-notes-store-"));
  const local = createLocalStore(root, { storageEngine: "sqlite" });
  try {
    const store = createPageNotesStore(root, { now: () => 10_000, newId: () => "n1" });
    const saved = await store.append({ room: "repo", agent: "codex", text: "Check retry policy", source: "agent", sourceUrl: "https://example.test/p?q=private" });
    assert.equal(saved.ok, true);
    assert.equal((await store.events()).length, 1, "the SQLite namespace returns the append-only event history");
    assert.equal(existsSync(join(root, "state.db")), true);
    await local.noteEvent("task.created", "same database");
    assert.equal(existsSync(store.filePath), false, "new writes belong to SQLite, not a sidecar event log");

    const reopened = createPageNotesStore(root, { now: () => 20_000 });
    assert.equal(value(await reopened.list("repo"))[0]?.text, "Check retry policy");
    assert.equal(value(await reopened.clear("repo")).cleared, 1);
    assert.deepEqual((await reopened.events()).map((event) => event.type), ["note.appended", "notes.cleared"]);
    const finalStore = createPageNotesStore(root);
    assert.equal(value(await finalStore.list("repo")).length, 0);
    store.close(); reopened.close(); finalStore.close();
  } finally {
    local.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a valid legacy JSONL history migrates once and remains as an untouched backup", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-notes-migrate-"));
  let store: ReturnType<typeof createPageNotesStore> | undefined;
  try {
    const legacy = { type: "note.appended", note: {
      id: "legacy-1", room: "repo", agent: "codex", text: "Old note", source: "agent", untrusted: false,
      sourceUrl: "", origin: "", path: "", createdAt: 10_000,
    } };
    const legacyText = `${JSON.stringify(legacy)}\n`;
    const path = join(root, "page-notes.jsonl");
    writeFileSync(path, legacyText, "utf8");
    store = createPageNotesStore(root, { now: () => 20_000 });
    assert.equal(value(await store.list("repo"))[0]?.text, "Old note");
    assert.equal((await store.events()).length, 1);
    assert.equal(readFileSync(path, "utf8"), legacyText);
  } finally {
    store?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("prompt snapshots read page notes without writing archival events", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-notes-snapshot-"));
  const store = createPageNotesStore(root, { now: () => 10_000, newId: () => "snapshot-note" });
  try {
    await store.append({ room: "repo", agent: "codex", text: "Room memory", source: "agent" });
    const before = await store.events();
    const snapshot = store.listSnapshot("repo");
    assert.equal(value(snapshot)[0]?.text, "Room memory");
    assert.deepEqual(await store.events(), before, "a prompt read does not enqueue a SQLite write transaction");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a malformed append-only log fails closed instead of being replaced", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-notes-store-corrupt-"));
  try {
    const file = join(root, "page-notes.jsonl");
    writeFileSync(file, "not-json\n", "utf8");
    assert.throws(() => createPageNotesStore(root), /corrupt at line 1; refusing to overwrite/);
    assert.equal(readFileSync(file, "utf8"), "not-json\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the page-notes event log stops before exceeding its byte budget and preserves append-only history", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-notes-compact-"));
  try {
    let now = 10_000;
    const options = { now: () => now++, newId: (() => { let id = 0; return () => `n${++id}`; })(), maxEventLogBytes: 512 };
    const store = createPageNotesStore(root, options);
    assert.equal((await store.append({ room: "repo", agent: "codex", text: "Keep this active note", source: "agent" })).ok, true);
    let capacityReached = false;
    for (let i = 0; i < 20; i += 1) {
      try { assert.equal((await store.clear(`empty-room-${i}`)).ok, true); }
      catch (error) {
        assert.match(String(error), /safe capacity/);
        capacityReached = true;
        break;
      }
    }

    assert.equal(capacityReached, true, "the writer refuses additional history rather than growing without a bound");
    await assert.rejects(() => store.clear("overflow"), /safe capacity/);
    const reopened = createPageNotesStore(root, options);
    assert.equal(value(await reopened.list("repo"))[0]?.text, "Keep this active note");
    store.close(); reopened.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
