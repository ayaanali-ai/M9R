import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureSnapshotForTask, createRollbackLedger, revertTask } from "@/lib/native/rollback";
import { deliverToCodex } from "@/lib/native/codex-delivery";
import { createLocalStore } from "@/lib/native/local-store";

function git(cwd: string, args: string[]): { code: number; stdout: string; stderr: string } {
  const result = spawnSync("git", args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
    encoding: "utf8",
  });
  return { code: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "m9r-rollback-test-"));
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "core.autocrlf", "false"]); // keep file content byte-exact for these assertions
  writeFileSync(join(dir, "a.txt"), "original\n");
  git(dir, ["add", "a.txt"]);
  git(dir, ["commit", "-q", "-m", "initial"]);
  return dir;
}

test("revertTask restores tracked file content without moving the branch pointer", async () => {
  const dir = makeRepo();
  try {
    const headBefore = git(dir, ["rev-parse", "HEAD"]).stdout.trim();
    const ledger = createRollbackLedger(dir);
    const snapshot = await captureSnapshotForTask(ledger, "task-1", dir);
    assert.ok(snapshot, "snapshot should be captured for a git repo");

    // Simulate the task: edit the tracked file and add a new commit.
    writeFileSync(join(dir, "a.txt"), "changed-by-task\n");
    git(dir, ["add", "a.txt"]);
    git(dir, ["commit", "-q", "-m", "task edit"]);

    const headAfterTask = git(dir, ["rev-parse", "HEAD"]).stdout.trim();
    assert.notEqual(headAfterTask, headBefore, "the task's commit should have moved HEAD");

    const outcome = await revertTask(ledger, "task-1", true);
    assert.equal(outcome.ok, true);

    const headAfterRevert = git(dir, ["rev-parse", "HEAD"]).stdout.trim();
    assert.equal(headAfterRevert, headAfterTask, "revert must NOT move the branch pointer / rewrite history");

    const content = readFileSync(join(dir, "a.txt"), "utf8");
    assert.equal(content, "original\n", "tracked file content should be restored to the pre-task snapshot");

    const log = git(dir, ["log", "--oneline"]).stdout.trim().split("\n");
    assert.equal(log.length, 2, "both the initial and task commits must still exist in history");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("revertTask restores uncommitted (never-committed) changes made by a task", async () => {
  const dir = makeRepo();
  try {
    const ledger = createRollbackLedger(dir);
    const snapshot = await captureSnapshotForTask(ledger, "task-2", dir);
    assert.ok(snapshot);
    assert.equal(snapshot!.hadUncommittedChanges, false, "a clean tree should not report uncommitted changes");

    writeFileSync(join(dir, "a.txt"), "uncommitted-task-edit\n");
    const outcome = await revertTask(ledger, "task-2", true);
    assert.equal(outcome.ok, true);
    assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "original\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("captureSnapshotForTask preserves uncommitted pre-task changes via stash create, and revert restores them", async () => {
  const dir = makeRepo();
  try {
    // Dirty the tree BEFORE the task starts.
    writeFileSync(join(dir, "a.txt"), "dirty-before-task\n");
    const ledger = createRollbackLedger(dir);
    const snapshot = await captureSnapshotForTask(ledger, "task-3", dir);
    assert.ok(snapshot);
    assert.equal(snapshot!.hadUncommittedChanges, true);

    // Task further changes the file.
    writeFileSync(join(dir, "a.txt"), "task-changed-it-again\n");

    const outcome = await revertTask(ledger, "task-3", true);
    assert.equal(outcome.ok, true);
    assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "dirty-before-task\n", "revert should restore the pre-task UNCOMMITTED state, not clean HEAD");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("revertTask picks the oldest snapshot across retries, not the most recent", async () => {
  const dir = makeRepo();
  try {
    const ledger = createRollbackLedger(dir);
    const first = await captureSnapshotForTask(ledger, "task-4", dir, () => new Date("2026-01-01T00:00:00Z"));
    assert.ok(first);

    // First attempt changes the file.
    writeFileSync(join(dir, "a.txt"), "first-attempt\n");

    // Task is retried: a second snapshot is captured mid-task, reflecting the first attempt's edit.
    const second = await captureSnapshotForTask(ledger, "task-4", dir, () => new Date("2026-01-01T00:05:00Z"));
    assert.ok(second);
    writeFileSync(join(dir, "a.txt"), "second-attempt\n");

    const outcome = await revertTask(ledger, "task-4", true);
    assert.equal(outcome.ok, true);
    assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "original\n", "revert must undo back to before the FIRST attempt, not just the latest retry");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("revertTask refuses to apply a snapshot captured on a different branch", async () => {
  const dir = makeRepo();
  try {
    const ledger = createRollbackLedger(dir);
    const snapshot = await captureSnapshotForTask(ledger, "task-5", dir);
    assert.ok(snapshot);
    assert.equal(snapshot!.branch, "main");

    git(dir, ["checkout", "-q", "-b", "other-branch"]);
    writeFileSync(join(dir, "a.txt"), "other-branch-edit\n");
    git(dir, ["add", "a.txt"]);
    git(dir, ["commit", "-q", "-m", "other branch commit"]);

    const outcome = await revertTask(ledger, "task-5", true);
    assert.equal(outcome.ok, false);
    assert.match((outcome as { ok: false; reason: string }).reason, /different branch|Refusing to revert across branches|main/i);

    // Content must be untouched.
    assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "other-branch-edit\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("snapshot capture refuses to proceed when Git cannot read the index or create a stash", async () => {
  const dir = makeRepo();
  try {
    const ledger = createRollbackLedger(dir);
    writeFileSync(join(dir, "a.txt"), "uncommitted user work\n");
    writeFileSync(join(dir, ".git", "index"), "invalid index fixture");
    await assert.rejects(captureSnapshotForTask(ledger, "T-invalid-index", dir), /rollback snapshot/i);
    assert.deepEqual(ledger.forTask("T-invalid-index"), []);
    assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "uncommitted user work\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Codex delivery fails before dispatch when Git cannot preserve the rollback baseline", async () => {
  const dir = makeRepo();
  const storeRoot = mkdtempSync(join(tmpdir(), "m9r-rollback-dispatch-"));
  const store = createLocalStore(storeRoot);
  try {
    writeFileSync(join(dir, "a.txt"), "uncommitted user work\n");
    writeFileSync(join(dir, ".git", "index"), "invalid index fixture");
    const { task } = await store.addTask({ from: "you", to: "codex", goal: "Edit a.txt",
      origin: "human_typed", idempotencyKey: "rollback-guard", cwd: dir });
    const result = await deliverToCodex(store, task.id, {
      resolveCodex: () => { throw new Error("provider reached before snapshot"); },
      runCodex: async () => assert.fail("the provider must not receive this task"),
      readRolloutTail: () => null,
    });
    assert.equal(result.state, "failed");
    if (result.state === "failed") assert.match(result.reason, /rollback snapshot/i);
    assert.equal(store.getTask(task.id)?.delivery?.state, "failed");
  } finally {
    store.close();
    rmSync(storeRoot, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("revertTask reports only NEW untracked files, not ones that pre-existed before the task", async () => {
  const dir = makeRepo();
  try {
    writeFileSync(join(dir, "preexisting.txt"), "was already here\n");
    const ledger = createRollbackLedger(dir);
    const snapshot = await captureSnapshotForTask(ledger, "task-6", dir);
    assert.ok(snapshot);
    assert.deepEqual(snapshot!.untrackedAtCapture, ["preexisting.txt"]);

    writeFileSync(join(dir, "a.txt"), "task-edit\n");
    writeFileSync(join(dir, "new-from-task.txt"), "created by the task\n");

    const outcome = await revertTask(ledger, "task-6", true);
    assert.equal(outcome.ok, true);
    const message = (outcome as { ok: true; message: string }).message;
    assert.match(message, /new-from-task\.txt/);
    assert.doesNotMatch(message, /preexisting\.txt/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("captureSnapshotForTask returns null (not a false snapshot) for a non-git directory", async () => {
  const dir = mkdtempSync(join(tmpdir(), "m9r-rollback-nogit-"));
  try {
    const ledger = createRollbackLedger(dir);
    const snapshot = await captureSnapshotForTask(ledger, "task-7", dir);
    assert.equal(snapshot, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("revertTask with apply=false never touches the working tree", async () => {
  const dir = makeRepo();
  try {
    const ledger = createRollbackLedger(dir);
    await captureSnapshotForTask(ledger, "task-8", dir);
    writeFileSync(join(dir, "a.txt"), "still-here\n");

    const outcome = await revertTask(ledger, "task-8", false);
    assert.equal(outcome.ok, true);
    assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "still-here\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the rollback ledger survives concurrent record() calls for different tasks without dropping either", async () => {
  const dir = mkdtempSync(join(tmpdir(), "m9r-rollback-ledger-"));
  try {
    mkdirSync(dir, { recursive: true });
    const ledger = createRollbackLedger(dir);
    const snapshotFor = (taskId: string): Parameters<typeof ledger.record>[0] => ({
      taskId, cwd: dir, ref: "deadbeef", hadUncommittedChanges: false, capturedAt: new Date().toISOString(),
    });
    await Promise.all([
      Promise.resolve().then(() => ledger.record(snapshotFor("concurrent-a"))),
      Promise.resolve().then(() => ledger.record(snapshotFor("concurrent-b"))),
    ]);
    assert.equal(ledger.forTask("concurrent-a").length, 1);
    assert.equal(ledger.forTask("concurrent-b").length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Section 3A-2 additions -----------------------------------------------------------------------------------------

const nodeFs = createRequire(import.meta.url)("node:fs") as typeof import("node:fs");

function refs(dir: string): string[] {
  return git(dir, ["for-each-ref", "--format=%(refname)", "refs/m9r/rollback"]).stdout.split(/\r?\n/).filter(Boolean);
}

test("undoing a dirty-repo task restores the uncommitted pre-task edits as working-tree changes and never rewrites HEAD or adds a WIP merge commit", async () => {
  const dir = makeRepo();
  try {
    const headBefore = git(dir, ["rev-parse", "HEAD"]).stdout.trim();
    writeFileSync(join(dir, "a.txt"), "dirty-before-task\n");
    const ledger = createRollbackLedger(dir);
    await captureSnapshotForTask(ledger, "task-wip", dir);
    writeFileSync(join(dir, "a.txt"), "task-edit\n");
    writeFileSync(join(dir, "task-created.txt"), "new file the task made\n");

    const outcome = await revertTask(ledger, "task-wip", true);
    assert.equal(outcome.ok, true);
    assert.equal(git(dir, ["rev-parse", "HEAD"]).stdout.trim(), headBefore, "HEAD is exactly where it was: no reset onto the synthetic stash commit");
    assert.equal(git(dir, ["rev-list", "--count", "HEAD"]).stdout.trim(), "1", "no WIP merge commit was added to the branch");
    assert.equal(git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim(), "main");
    assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "dirty-before-task\n");
    assert.match(git(dir, ["status", "--porcelain"]).stdout, /a\.txt/, "the owner's edit is still an uncommitted working-tree change");
    assert.ok(outcome.ok && /new untracked file/.test(outcome.message), "files the task created are reported, not deleted");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a machine with no usable git identity can still capture a snapshot of a dirty repo", async () => {
  const dir = makeRepo();
  const emptyHome = mkdtempSync(join(tmpdir(), "m9r-rollback-nohome-"));
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  try {
    git(dir, ["config", "user.useConfigOnly", "true"]); // auto-detected identities are refused: only configured ones count
    process.env.HOME = emptyHome; process.env.USERPROFILE = emptyHome;
    writeFileSync(join(dir, "a.txt"), "uncommitted user work\n");
    const ledger = createRollbackLedger(dir);
    const snapshot = await captureSnapshotForTask(ledger, "task-noid", dir);
    assert.ok(snapshot && snapshot.hadUncommittedChanges, "the dirty tree was captured despite there being no git identity");
  } finally {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    rmSync(emptyHome, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("even a clean-tree HEAD baseline is pinned under a private ref, and every retry's pin is released after a revert", async () => {
  const dir = makeRepo();
  try {
    const ledger = createRollbackLedger(dir);
    await captureSnapshotForTask(ledger, "task-pins", dir, () => new Date("2026-01-01T00:00:00Z"));
    assert.equal(refs(dir).length, 1, "the HEAD baseline of a clean tree is anchored against git gc and branch rewrites");
    writeFileSync(join(dir, "a.txt"), "first attempt\n");
    await captureSnapshotForTask(ledger, "task-pins", dir, () => new Date("2026-01-01T00:05:00Z"));
    assert.equal(refs(dir).length, 2, "a retry pins its own baseline");
    writeFileSync(join(dir, "a.txt"), "second attempt\n");
    assert.equal((await revertTask(ledger, "task-pins", true)).ok, true);
    assert.deepEqual(refs(dir), [], "no rollback pins are left behind once the task is undone");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a revert refuses to touch the tree when the current branch cannot be determined", async () => {
  const dir = makeRepo();
  try {
    const ledger = createRollbackLedger(dir);
    await captureSnapshotForTask(ledger, "task-nobranch", dir);
    writeFileSync(join(dir, "a.txt"), "task edit\n");
    writeFileSync(join(dir, ".git", "HEAD"), "not a ref\n");
    const outcome = await revertTask(ledger, "task-nobranch", true);
    assert.equal(outcome.ok, false);
    assert.ok(!outcome.ok && /branch/i.test(outcome.reason) && !/read-tree/.test(outcome.reason), `refused on the branch check: ${!outcome.ok && outcome.reason}`);
    assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "task edit\n", "the working tree was not touched");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("trimming the ledger retries a transient EACCES on the atomic replace instead of silently keeping an oversized ledger", { skip: process.platform !== "win32" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-rollback-ledger-"));
  const original = nodeFs.renameSync;
  let injected = 0;
  const snapshot = (index: number) => ({ taskId: `T${index}`, cwd: root, ref: "a".repeat(40), hadUncommittedChanges: false, capturedAt: "2026-01-01T00:00:00.000Z" });
  try {
    const ledger = createRollbackLedger(root);
    for (let index = 1; index <= 500; index++) ledger.record(snapshot(index));
    (nodeFs as unknown as { renameSync: typeof original }).renameSync = ((from: string, to: string) => {
      if (String(from).includes("rollback-snapshots.jsonl.tmp-") && injected < 2) { injected += 1; throw Object.assign(new Error("EACCES"), { code: "EACCES" }); }
      return original(from, to);
    }) as typeof original;
    syncBuiltinESMExports();
    ledger.record(snapshot(501)); // the 501st triggers the trim
    assert.ok(injected > 0, "the fault was actually injected");
    assert.deepEqual(ledger.forTask("T1"), [], "the oldest snapshot was trimmed despite the transient EACCES");
    assert.equal(ledger.forTask("T501").length, 1);
  } finally {
    (nodeFs as unknown as { renameSync: typeof original }).renameSync = original;
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  }
});
