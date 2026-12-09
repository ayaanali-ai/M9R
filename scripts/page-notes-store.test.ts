import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createPageNotesStore } from "@/lib/native/page-notes-store";

function value<T>(result: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

test("page notes survive a new store instance and persist only appended events", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-notes-store-"));
  try {
    const store = createPageNotesStore(root, { now: () => 10_000, newId: () => "n1" });
    const saved = await store.append({ room: "repo", agent: "codex", text: "Check retry policy", source: "agent", sourceUrl: "https://example.test/p?q=private" });
    assert.equal(saved.ok, true);
    const beforeClear = readFileSync(store.filePath, "utf8").trimEnd().split(/\r?\n/);
    assert.equal(beforeClear.length, 1);
    assert.doesNotMatch(beforeClear[0], /private/);

    const reopened = createPageNotesStore(root, { now: () => 20_000 });
    assert.equal(value(await reopened.list("repo"))[0]?.text, "Check retry policy");
    assert.equal(value(await reopened.clear("repo")).cleared, 1);
    const afterClear = readFileSync(store.filePath, "utf8").trimEnd().split(/\r?\n/);
    assert.equal(afterClear.length, 2, "clear adds a tombstone line rather than rewriting the original note");
    assert.equal(afterClear[0], beforeClear[0]);
    assert.equal(value(await createPageNotesStore(root).list("repo")).length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a lock whose owner process is still alive is never stolen just because it looks old", async () => {
  // Several agents each run their own MCP server process against the same root, so this
  // lock is cross-process, not just cross-task. Confirmed live 2026-12-09 (same day as a
  // related false "broker restarted" bug) that CPU contention from concurrent agents can
  // make a holder legitimately slow without it being dead. An age-based reclaim (the old
  // behavior here) would steal a live holder's lock mid-write; a pid-liveness check must not.
  const root = mkdtempSync(join(tmpdir(), "m9r-notes-lock-alive-"));
  try {
    const lockPath = join(root, "page-notes.lock");
    mkdirSync(root, { recursive: true });
    mkdirSync(lockPath);
    writeFileSync(join(lockPath, "owner.json"), JSON.stringify({ pid: process.pid }), { flag: "wx" });
    // Fake an old mtime -- this is exactly the "looks stale by age alone" state that must
    // not be treated as evidence of a crash when the recorded owner pid is still running.
    const old = new Date(Date.now() - 60_000);
    utimesSync(lockPath, old, old);
    const store = createPageNotesStore(root);
    await assert.rejects(() => store.append({ room: "repo", agent: "codex", text: "should not be written", source: "agent" }),
      /busy/, "a live owner's lock must be preserved, never stolen by age");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a lock whose owner process has actually died is reclaimed and the write proceeds", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-notes-lock-dead-"));
  try {
    const lockPath = join(root, "page-notes.lock");
    mkdirSync(root, { recursive: true });
    mkdirSync(lockPath);
    // A pid that is guaranteed not to be running right now.
    writeFileSync(join(lockPath, "owner.json"), JSON.stringify({ pid: 999_999 }), { flag: "wx" });
    const store = createPageNotesStore(root);
    const saved = await store.append({ room: "repo", agent: "codex", text: "recovered after dead owner", source: "agent" });
    assert.equal(saved.ok, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a malformed append-only log fails closed instead of being replaced", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-notes-store-corrupt-"));
  try {
    const file = join(root, "page-notes.jsonl");
    writeFileSync(file, "not-json\n", "utf8");
    await assert.rejects(() => createPageNotesStore(root).list("repo"), /corrupt at line 1; refusing to overwrite/);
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
    const beforeRejectedWrite = readFileSync(store.filePath, "utf8");
    assert.ok(Buffer.byteLength(beforeRejectedWrite, "utf8") <= 512);
    await assert.rejects(() => store.clear("overflow"), /safe capacity/);
    assert.equal(readFileSync(store.filePath, "utf8"), beforeRejectedWrite, "rejected writes preserve the append-only log byte-for-byte");
    assert.equal(value(await createPageNotesStore(root, options).list("repo"))[0]?.text, "Keep this active note");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
