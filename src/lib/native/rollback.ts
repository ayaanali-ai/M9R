/**
 * Real git I/O and the on-disk ledger for rollback-core.ts's snapshot/revert logic. Same
 * spawn style as governed-agent-tools.ts's runGitRead (restricted env, timeout, no shell),
 * extended to the mutating-but-safe git calls this needs: `stash create` (never touches the
 * working tree), `update-ref` (anchors that otherwise-unreachable object against `git gc`), and
 * `read-tree --reset -u` (the actual revert -- restores tracked file content without moving HEAD
 * or the branch pointer, gated behind an explicit --apply).
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitReadEnvironment } from "../bridge/governed-agent-tools";
import { renameStateFile } from "./atomic-file";
import {
  REVERT_TIMEOUT_MS, SNAPSHOT_TIMEOUT_MS, anchorRefArgs, currentBranchArgs, deleteAnchorRefArgs,
  describeBranchMismatch, describeDryRun, describeRevert, newUntrackedPaths, resolveSnapshotRef,
  restoreTreeArgs, revParseHeadArgs, stashCreateArgs, statusPorcelainArgs, untrackedPaths,
  type RollbackSnapshot,
} from "./rollback-core";

/** Retries a synchronous fs call a few times on Windows EPERM/EBUSY (a just-released handle, an AV
 * scan, or another process briefly holding the file) instead of silently losing the write. */
function retrySync<T>(fn: () => T, attempts = 5): T {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return fn();
    } catch (error) {
      lastError = error;
      const code = (error as NodeJS.ErrnoException)?.code;
      if (process.platform !== "win32" || (code !== "EPERM" && code !== "EBUSY") || attempt === attempts) throw error;
      const until = Date.now() + 20 * attempt;
      while (Date.now() < until) { /* short synchronous backoff; this path is low-frequency (one ledger write per task) */ }
    }
  }
  throw lastError;
}

function runGit(cwd: string, args: string[], timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn("git", args, { cwd, env: gitReadEnvironment(), shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => { child.kill(); finish(() => rejectPromise(new Error(`git ${args[0]} exceeded ${timeoutMs}ms`))); }, timeoutMs);
    const finish = (callback: () => void) => { if (settled) return; settled = true; clearTimeout(timer); callback(); };
    child.stdout.on("data", (c: Buffer) => { stdout += c.toString("utf8"); });
    child.stderr.on("data", (c: Buffer) => { stderr += c.toString("utf8"); });
    child.once("error", (error) => finish(() => rejectPromise(new Error(`git ${args[0]} could not start: ${error.message}`))));
    child.once("close", (code) => finish(() => resolvePromise({ code, stdout, stderr })));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Ledger: one JSON object per line, same atomic-append pattern as memory-log.ts. Snapshots are
// written once per task (low volume, unlike memory-log's constant writes), so a plain
// read-modify-rewrite on removal is fine; add() still appends.
const FILE_NAME = "rollback-snapshots.jsonl";
const MAX_SNAPSHOTS = 500;

function valid(value: unknown): value is RollbackSnapshot {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.taskId === "string" && v.taskId.length > 0
    && typeof v.cwd === "string" && v.cwd.length > 0
    && typeof v.ref === "string" && v.ref.length > 0
    && typeof v.hadUncommittedChanges === "boolean"
    && typeof v.capturedAt === "string" && Number.isFinite(Date.parse(v.capturedAt))
    && (v.branch === undefined || typeof v.branch === "string")
    && (v.untrackedAtCapture === undefined || (Array.isArray(v.untrackedAtCapture) && v.untrackedAtCapture.every((p) => typeof p === "string")));
}

function readAll(path: string): RollbackSnapshot[] {
  let raw: string;
  try { raw = readFileSync(path, "utf8"); } catch { return []; }
  const out: RollbackSnapshot[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try { const parsed: unknown = JSON.parse(line); if (valid(parsed)) out.push(parsed); } catch { /* skip a torn line */ }
  }
  return out;
}

/** Full read-modify-rewrite, used only for the occasional MAX_SNAPSHOTS trim -- not on every
 * record() -- so the narrow cross-process race it still has (two processes trimming at once) can
 * at worst leave a few extra rows for the next trim to catch, never lose an unrelated process's
 * fresh append (that always goes through the atomic appendRaw() path below instead). */
function rewrite(path: string, entries: RollbackSnapshot[]): void {
  const temp = `${path}.tmp-${process.pid}-${randomUUID()}`;
  try {
    retrySync(() => writeFileSync(temp, entries.map((e) => JSON.stringify(e)).join("\n") + (entries.length ? "\n" : ""), { encoding: "utf8", mode: 0o600 }));
    // The shared atomic replace retries the Windows EPERM/EACCES/EBUSY a scanner or reader causes, instead of losing the trim.
    renameStateFile(temp, path);
  } catch {
    try { unlinkSync(temp); } catch { /* best effort */ }
    throw new Error(`Could not trim the rollback ledger at ${path}.`);
  }
}

/** A single JSON line, written with one `appendFileSync` call. A line well under the OS pipe/atomic-
 * write buffer size (a few KB here) is written as one atomic operation even when another process
 * appends concurrently -- unlike the old read-all + rewrite-all approach, two processes recording
 * snapshots for different tasks at the same moment can no longer silently drop one of them. */
function appendRaw(path: string, snapshot: RollbackSnapshot): void {
  retrySync(() => appendFileSync(path, `${JSON.stringify(snapshot)}\n`, { encoding: "utf8", mode: 0o600 }));
}

export interface RollbackLedger {
  /** Snapshots this task already has, oldest first. */
  forTask(taskId: string): readonly RollbackSnapshot[];
  /** Throws if the snapshot could not be durably recorded -- callers must treat that the same as
   * "no snapshot exists" rather than assuming it silently succeeded. */
  record(snapshot: RollbackSnapshot): void;
}

export function createRollbackLedger(root: string): RollbackLedger {
  const path = join(root, FILE_NAME);
  return {
    forTask(taskId) {
      return readAll(path).filter((s) => s.taskId === taskId);
    },
    record(snapshot) {
      appendRaw(path, snapshot);
      // Best-effort trim: if this fails, the append above already succeeded and nothing is lost --
      // the ledger is just a little larger than MAX_SNAPSHOTS until the next successful trim.
      try {
        const all = readAll(path);
        if (all.length > MAX_SNAPSHOTS) rewrite(path, all.slice(all.length - MAX_SNAPSHOTS));
      } catch { /* best effort, see above */ }
    },
  };
}

/**
 * Captures a non-destructive baseline for `cwd` right before a task is dispatched into it.
 * Silently does nothing for a non-git directory (checked via `rev-parse HEAD` failing) --
 * undo for non-git working directories is out of scope for v1, and a missing snapshot is a
 * known, reported gap at revert time, not a crash at dispatch time.
 *
 * Once a repository with a committed HEAD is identified, a failed capture is an error.
 * Callers must surface that failure before dispatching a task that could change tracked files.
 */
export async function captureSnapshotForTask(ledger: RollbackLedger, taskId: string, cwd: string, now: () => Date = () => new Date()): Promise<RollbackSnapshot | null> {
  const head = await runGit(cwd, revParseHeadArgs(), SNAPSHOT_TIMEOUT_MS);
  if (head.code !== 0) return null; // not a git repo, or no commits yet
  const captureError = (detail: string) => new Error(`M9R could not capture a rollback snapshot for ${taskId} in ${cwd}: ${detail}`);
  const branchResult = await runGit(cwd, currentBranchArgs(), SNAPSHOT_TIMEOUT_MS).catch(() => null);
  const branch = branchResult && branchResult.code === 0 ? branchResult.stdout.trim() || undefined : undefined;
  const statusBefore = await runGit(cwd, statusPorcelainArgs(), SNAPSHOT_TIMEOUT_MS).catch(() => null);
  const untrackedAtCapture = statusBefore && statusBefore.code === 0 ? untrackedPaths(statusBefore.stdout) : undefined;

  const stash = await runGit(cwd, stashCreateArgs(), SNAPSHOT_TIMEOUT_MS).catch(() => ({ code: 1, stdout: "", stderr: "" }));
  if (stash.code !== 0) {
    // `stash create` can fail for a reason unrelated to the tree being clean (lock contention, a
    // missing git identity, a transient timeout). Only trust "nothing to capture" when the tree is
    // independently confirmed clean; otherwise refuse to record a snapshot at all.
    const dirty = statusBefore && statusBefore.code === 0 ? statusBefore.stdout.trim().length > 0 : true; // unknown status => assume dirty, the safer default
    if (dirty) throw captureError(stash.stderr.trim() || "Git could not preserve the existing worktree changes.");
  }
  const { ref, hadUncommittedChanges } = resolveSnapshotRef(stash.code === 0 ? stash.stdout : "", head.stdout);
  if (!hadUncommittedChanges && statusBefore && statusBefore.code === 0 && trackedChanges(statusBefore.stdout)) {
    // `stash create` succeeded but returned nothing while `status` reports edited tracked files. Recording plain HEAD here
    // would make a later undo wipe the owner's pre-task uncommitted work, so refuse instead of trusting the empty answer.
    throw captureError("Git reported uncommitted changes but produced no snapshot object for them.");
  }
  // Anchor the baseline object under M9R's own ref namespace so `git gc` can never prune it. A stash object is
  // unreachable by construction, so failing to anchor it refuses the capture; a plain HEAD baseline is also reachable
  // from its branch, so a failed anchor there (e.g. a transient ref-lock) is not worth blocking the task over -- but a
  // later branch rewrite can orphan it, which is exactly what the anchor is for.
  const anchor = anchorRefName(taskId, ref);
  const anchored = await runGit(cwd, anchorRefArgs(anchor, ref), SNAPSHOT_TIMEOUT_MS).catch((error) => ({ code: 1, stdout: "", stderr: error instanceof Error ? error.message : String(error) }));
  if (anchored.code !== 0 && hadUncommittedChanges) throw captureError(anchored.stderr.trim() || "Git could not retain the snapshot object.");
  const snapshot: RollbackSnapshot = { taskId, cwd, ref, hadUncommittedChanges, capturedAt: now().toISOString(), branch, untrackedAtCapture };
  try {
    ledger.record(snapshot);
  } catch (error) {
    throw captureError(error instanceof Error ? error.message : String(error));
  }
  return snapshot;
}

/** Status lines for edited/staged/deleted TRACKED files (everything except untracked "??" and ignored "!!" entries). */
function trackedChanges(statusOutput: string): boolean {
  return statusOutput.split(/\r?\n/).some((line) => line.length > 3 && !line.startsWith("??") && !line.startsWith("!!"));
}

function anchorRefName(taskId: string, sha: string): string {
  const safeTaskId = taskId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
  return `refs/m9r/rollback/${safeTaskId}-${sha.slice(0, 12)}`;
}

export type RevertOutcome =
  | { ok: true; message: string }
  | { ok: false; reason: string };

/** `apply=false` (the default) only describes what would happen; nothing is touched until apply=true. */
export async function revertTask(ledger: RollbackLedger, taskId: string, apply: boolean): Promise<RevertOutcome> {
  const snapshots = ledger.forTask(taskId);
  if (snapshots.length === 0) return { ok: false, reason: `No rollback snapshot was recorded for task ${taskId} (it may predate this feature, or its working directory was not a git repository).` };
  const snapshot = snapshots[0]; // oldest: undoes the task back to before its first dispatch, not just its latest retry
  if (!apply) return { ok: true, message: describeDryRun(snapshot) };

  if (snapshot.branch !== undefined) {
    const branchResult = await runGit(snapshot.cwd, currentBranchArgs(), REVERT_TIMEOUT_MS).catch(() => null);
    const currentBranch = branchResult && branchResult.code === 0 ? branchResult.stdout.trim() : undefined;
    // Not being able to tell which branch is checked out is not permission to rewrite the working tree.
    if (currentBranch === undefined) {
      return { ok: false, reason: `Could not determine the branch currently checked out in ${snapshot.cwd}, so task ${taskId} was not reverted (it was captured on "${snapshot.branch}"). Fix the repository state and retry.` };
    }
    if (currentBranch !== snapshot.branch) {
      return { ok: false, reason: describeBranchMismatch(snapshot, currentBranch) };
    }
  }

  let reset: { code: number | null; stdout: string; stderr: string };
  try {
    reset = await runGit(snapshot.cwd, restoreTreeArgs(snapshot.ref), REVERT_TIMEOUT_MS);
  } catch (error) {
    return { ok: false, reason: `git read-tree failed: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (reset.code !== 0) return { ok: false, reason: `git read-tree failed: ${reset.stderr.trim() || `exit code ${reset.code}`}` };

  const status = await runGit(snapshot.cwd, statusPorcelainArgs(), REVERT_TIMEOUT_MS).catch(() => ({ code: 1, stdout: "", stderr: "" }));
  const currentUntracked = status.code === 0 ? untrackedPaths(status.stdout) : [];
  const leftover = newUntrackedPaths(currentUntracked, snapshot.untrackedAtCapture);

  // The revert is done, so every baseline this task pinned (one per retry) can be released. Best effort.
  for (const entry of snapshots) {
    await runGit(entry.cwd, deleteAnchorRefArgs(anchorRefName(taskId, entry.ref)), REVERT_TIMEOUT_MS).catch(() => null);
  }
  return { ok: true, message: describeRevert(snapshot, leftover) };
}
