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

/** Destructive: moves the branch pointer and overwrites tracked files/the index to match `ref`.
 * Deliberately does not also run `git clean` -- a new untracked file created after the snapshot is
 * reported, never silently deleted, since a blanket clean could destroy unrelated work in the same tree. */
export const resetHardArgs = (ref: string): string[] => ["reset", "--hard", ref];
export const statusPorcelainArgs = (): string[] => ["status", "--porcelain"];

/** Untracked-file lines from `git status --porcelain` (prefix "??"), relative paths only. */
export function untrackedPaths(statusOutput: string): string[] {
  return statusOutput.split(/\r?\n/)
    .filter((line) => line.startsWith("?? "))
    .map((line) => line.slice(3).trim())
    .filter(Boolean);
}

export function describeRevert(snapshot: Pick<RollbackSnapshot, "taskId" | "cwd" | "capturedAt">, leftoverUntracked: readonly string[]): string {
  const base = `Reverted ${snapshot.cwd} to its state before task ${snapshot.taskId} started (captured ${snapshot.capturedAt}).`;
  const caveat = " This also discards any OTHER changes made in this repo after that point -- it is a repo-wide revert, not a per-task diff.";
  if (leftoverUntracked.length === 0) return base + caveat;
  const list = leftoverUntracked.slice(0, 20).join(", ") + (leftoverUntracked.length > 20 ? `, and ${leftoverUntracked.length - 20} more` : "");
  return `${base}${caveat} ${leftoverUntracked.length} new untracked file(s) were left in place (not deleted): ${list}`;
}

export function describeDryRun(snapshot: Pick<RollbackSnapshot, "taskId" | "cwd" | "capturedAt">): string {
  return `Would reset ${snapshot.cwd} to its state before task ${snapshot.taskId} started (captured ${snapshot.capturedAt}), discarding every change made in that repo since, tracked or committed. New untracked files are left in place. Re-run with --apply to actually do this.`;
}
