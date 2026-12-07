import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { resolveSnapshotRef, untrackedPaths, describeRevert, describeDryRun } from "../src/lib/native/rollback-core";
import { captureSnapshotForTask, createRollbackLedger, revertTask } from "../src/lib/native/rollback";

test("resolveSnapshotRef falls back to HEAD on a clean tree, uses the stash object otherwise", () => {
  const clean = resolveSnapshotRef("", "abc123\n");
  assert.equal(clean.ref, "abc123");
  assert.equal(clean.hadUncommittedChanges, false);
  const dirty = resolveSnapshotRef("def456\n", "abc123\n");
  assert.equal(dirty.ref, "def456");
  assert.equal(dirty.hadUncommittedChanges, true);
});

test("untrackedPaths reads only '??' lines from git status --porcelain", () => {
  const status = " M tracked.txt\n?? new-file.txt\n?? dir/another.txt\nA  staged.txt\n";
  assert.deepEqual(untrackedPaths(status), ["new-file.txt", "dir/another.txt"]);
});

test("describeRevert and describeDryRun name the task, the cwd, and the repo-wide caveat", () => {
  const snapshot = { taskId: "T1", cwd: "C:/proj", capturedAt: "2026-11-24T00:00:00.000Z" };
  assert.match(describeDryRun(snapshot), /T1/);
  assert.match(describeDryRun(snapshot), /--apply/);
  const withLeftover = describeRevert(snapshot, ["new.txt"]);
  assert.match(withLeftover, /repo-wide revert/);
  assert.match(withLeftover, /new\.txt/);
  assert.doesNotMatch(describeRevert(snapshot, []), /new\.txt/);
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

/** Normalizes for this repo's/runner's core.autocrlf, which turns LF into CRLF on checkout regardless of what was written. */
const noCrlf = (text: string) => text.replace(/\r\n/g, "\n");

test("captureSnapshotForTask + revertTask round-trip on a real git repo", async () => {
  const parent = resolve(process.cwd(), ".test-tmp", "rollback");
  mkdirSync(parent, { recursive: true });
  const repo = mkdtempSync(join(parent, "case-"));
  try {
    git(repo, "init", "-q");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "config", "user.name", "Test");
    git(repo, "config", "core.autocrlf", "false");
    writeFileSync(join(repo, "a.txt"), "original\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "initial");

    const ledgerRoot = mkdtempSync(join(parent, "ledger-"));
    const ledger = createRollbackLedger(ledgerRoot);

    // No snapshot yet: revert refuses cleanly instead of touching anything.
    const none = await revertTask(ledger, "T-missing", false);
    assert.equal(none.ok, false);

    const snapshot = await captureSnapshotForTask(ledger, "T1", repo);
    assert.ok(snapshot);
    assert.equal(snapshot!.hadUncommittedChanges, false);

    // The agent "does work": edits the tracked file and adds a new untracked one.
    writeFileSync(join(repo, "a.txt"), "edited by the agent\n");
    writeFileSync(join(repo, "b.txt"), "new file from the task\n");
    git(repo, "add", "a.txt");
    git(repo, "commit", "-q", "-m", "agent edit");

    // Dry run changes nothing.
    const dryRun = await revertTask(ledger, "T1", false);
    assert.equal(dryRun.ok, true);
    assert.equal(noCrlf(readFileSync(join(repo, "a.txt"), "utf8")), "edited by the agent\n");

    // Applying actually restores the tracked file and leaves the new untracked one reported, not deleted.
    const applied = await revertTask(ledger, "T1", true);
    assert.equal(applied.ok, true);
    assert.equal(noCrlf(readFileSync(join(repo, "a.txt"), "utf8")), "original\n");
    assert.equal(noCrlf(readFileSync(join(repo, "b.txt"), "utf8")), "new file from the task\n");
    if (!applied.ok) throw new Error("unreachable");
    assert.match(applied.message, /b\.txt/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("captureSnapshotForTask returns null for a non-git directory without throwing", async () => {
  // Must be outside this repo's own tree (and outside any other git repo) -- a tmpdir nested
  // under process.cwd() would make `git rev-parse` correctly walk up and find THIS repo,
  // which is real git behavior, not a bug, but defeats what this test is checking.
  const parent = join(tmpdir(), "m9r-rollback-nongit-test");
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, "case-"));
  try {
    const ledger = createRollbackLedger(mkdtempSync(join(parent, "ledger-")));
    const snapshot = await captureSnapshotForTask(ledger, "T2", dir);
    assert.equal(snapshot, null);
    assert.equal(ledger.forTask("T2").length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
