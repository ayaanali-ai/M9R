import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureSnapshotForTask, createRollbackLedger, revertTask } from "./rollback";
import { deliverToCodex } from "./codex-delivery";
import { createLocalStore } from "./local-store";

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
