/**
 * Gate 3: undo for file edits an agent made, grouped by task. Pure logic only (argument
 * builders, ledger shape, decision rules) -- rollback.ts does the real git/filesystem I/O.
 *
 * Scope, deliberately: file edits only, not computer-use actions. Most risky actions
 * (sends, payments, deletions) already go through the approval system before they
 * happen -- see approval-commands.ts's "protected actions still ask every time" -- so
 * they are prevented, not undone. A click or a sent message can't be cleanly "restored"
 * the way a file can; building replay logic for that would duplicate the approval gate
 * with a worse guarantee. File edits are the common, everyday mistake ("agent touched
 * the wrong file") and the one case where "restore the old bytes" is a complete, honest
 * answer -- so that is the whole of v1.
 */

export interface RollbackSnapshot {
  taskId: string;
  cwd: string;
  /** A real git commit object: either the task's starting HEAD, or a `git stash create`
   * object capturing uncommitted changes at that moment. Never pushed to the stash list
   * or checked out -- creating it does not touch the working tree. */
  ref: string;
  /** False when `git stash create` returned nothing (the tree was already clean), so `ref` is plain HEAD. */
  hadUncommittedChanges: boolean;
  capturedAt: string;
  /** Branch checked out when the snapshot was captured, e.g. from `rev-parse --abbrev-ref HEAD`.
   * Optional for backward compatibility with snapshots recorded before this field existed --
   * absent (or "HEAD" for a detached checkout) means revertTask() skips the branch-match check. */
  branch?: string;
  /** Untracked paths already present (per `git status --porcelain`) at capture time, so revert can
   * report only files the task itself created, not ones that pre-existed. Optional for the same
   * backward-compatibility reason as `branch`. */
  untrackedAtCapture?: readonly string[];
}

/** `git stash create` prints nothing on a clean tree; `rev-parse HEAD` is the fallback baseline. */
export function resolveSnapshotRef(stashCreateOutput: string, headSha: string): { ref: string; hadUncommittedChanges: boolean } {
  const trimmed = stashCreateOutput.trim();
  return trimmed ? { ref: trimmed, hadUncommittedChanges: true } : { ref: headSha.trim(), hadUncommittedChanges: false };
}

export const SNAPSHOT_TIMEOUT_MS = 10_000;
export const REVERT_TIMEOUT_MS = 15_000;

/** Non-destructive: creates a commit object without touching HEAD, the index, or the working tree. */
export const stashCreateArgs = (): string[] => ["stash", "create"];
export const revParseHeadArgs = (): string[] => ["rev-parse", "HEAD"];
/** Current branch name, or the literal string "HEAD" when the checkout is detached. */
export const currentBranchArgs = (): string[] => ["rev-parse", "--abbrev-ref", "HEAD"];
/** Anchors a normally-unreachable `stash create` object under M9R's own ref namespace so `git gc`
 * (which prunes unreachable loose objects) can never collect it before a revert needs it. */
export const anchorRefArgs = (refName: string, sha: string): string[] => ["update-ref", refName, sha];
export const deleteAnchorRefArgs = (refName: string): string[] => ["update-ref", "-d", refName];

/** Restores the working tree and index to exactly match `ref`'s tree, WITHOUT moving HEAD or the
 * current branch pointer -- unlike `reset --hard`, this cannot rewrite branch history or strand the
 * branch on a synthetic `stash create` commit. `-u` updates the working tree as well as the index;
 * `--reset` allows this to proceed even though `ref` is unrelated to the index's current contents.
 * Deliberately does not also run `git clean` -- a new untracked file created after the snapshot is
 * reported, never silently deleted, since a blanket clean could destroy unrelated work in the same tree. */
export const restoreTreeArgs = (ref: string): string[] => ["read-tree", "--reset", "-u", ref];
export const statusPorcelainArgs = (): string[] => ["status", "--porcelain"];

/** Untracked-file lines from `git status --porcelain` (prefix "??"), relative paths only. */
export function untrackedPaths(statusOutput: string): string[] {
  return statusOutput.split(/\r?\n/)
    .filter((line) => line.startsWith("?? "))
    .map((line) => line.slice(3).trim())
    .filter(Boolean);
}

/** Untracked paths present now but not already present when the snapshot was captured -- so a
 * revert reports only what the task itself created, not pre-existing untracked files it found. */
export function newUntrackedPaths(current: readonly string[], atCapture: readonly string[] | undefined): string[] {
  if (!atCapture) return [...current];
  const baseline = new Set(atCapture);
  return current.filter((path) => !baseline.has(path));
}

export function describeRevert(snapshot: Pick<RollbackSnapshot, "taskId" | "cwd" | "capturedAt">, leftoverUntracked: readonly string[]): string {
  const base = `Restored ${snapshot.cwd}'s tracked files to their state before task ${snapshot.taskId} started (captured ${snapshot.capturedAt}).`;
  const caveat = " This is a repo-wide revert of tracked file content. Branch history is preserved.";
  if (leftoverUntracked.length === 0) return base + caveat;
  const list = leftoverUntracked.slice(0, 20).join(", ") + (leftoverUntracked.length > 20 ? `, and ${leftoverUntracked.length - 20} more` : "");
  return `${base}${caveat} ${leftoverUntracked.length} new untracked file(s) were left in place (not deleted): ${list}`;
}

export function describeDryRun(snapshot: Pick<RollbackSnapshot, "taskId" | "cwd" | "capturedAt">): string {
  return `Would perform a repo-wide revert of ${snapshot.cwd}'s tracked files to their state before task ${snapshot.taskId} started (captured ${snapshot.capturedAt}), discarding tracked-file changes made since. Branch history and untracked files are preserved. Re-run with --apply to apply the revert.`;
}

/** Shown instead of reverting when the repo has switched branches since the snapshot was captured
 * -- applying the snapshot's file content onto an unrelated branch would be confusing at best and
 * silently wrong at worst, so revertTask() refuses rather than guessing. */
export function describeBranchMismatch(snapshot: Pick<RollbackSnapshot, "taskId" | "cwd" | "capturedAt"> & { branch?: string }, currentBranch: string): string {
  return `Task ${snapshot.taskId}'s snapshot for ${snapshot.cwd} was captured on branch "${snapshot.branch}" (${snapshot.capturedAt}), but the repository is now on "${currentBranch}". Refusing to revert across branches -- switch back to "${snapshot.branch}" and retry if this is intentional.`;
}
