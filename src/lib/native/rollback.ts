/**
 * Real git I/O and the on-disk ledger for rollback-core.ts's snapshot/revert logic. Same
 * spawn style as governed-agent-tools.ts's runGitRead (restricted env, timeout, no shell),
 * extended to the two mutating-but-safe git calls this needs: `stash create` (never touches
 * the working tree) and `reset --hard` (the actual revert, gated behind an explicit --apply).
 */
import { spawn } from "node:child_process";
import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitReadEnvironment } from "../bridge/governed-agent-tools";
import {
  REVERT_TIMEOUT_MS, SNAPSHOT_TIMEOUT_MS, describeDryRun, describeRevert, resetHardArgs,
  resolveSnapshotRef, revParseHeadArgs, stashCreateArgs, statusPorcelainArgs, untrackedPaths,
  type RollbackSnapshot,
} from "./rollback-core";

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
    && typeof v.capturedAt === "string" && Number.isFinite(Date.parse(v.capturedAt));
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

function rewrite(path: string, entries: RollbackSnapshot[]): void {
  const temp = `${path}.tmp-${process.pid}`;
  try {
    writeFileSync(temp, entries.map((e) => JSON.stringify(e)).join("\n") + (entries.length ? "\n" : ""), { encoding: "utf8", mode: 0o600 });
    renameSync(temp, path);
  } catch { try { unlinkSync(temp); } catch { /* best effort */ } }
}

export interface RollbackLedger {
  /** Snapshots this task already has, newest first. */
  forTask(taskId: string): readonly RollbackSnapshot[];
  record(snapshot: RollbackSnapshot): void;
}

export function createRollbackLedger(root: string): RollbackLedger {
  const path = join(root, FILE_NAME);
  return {
    forTask(taskId) {
      return readAll(path).filter((s) => s.taskId === taskId).reverse();
    },
    record(snapshot) {
      const all = readAll(path);
      all.push(snapshot);
      rewrite(path, all.length > MAX_SNAPSHOTS ? all.slice(all.length - MAX_SNAPSHOTS) : all);
    },
  };
}

/**
 * Captures a non-destructive baseline for `cwd` right before a task is dispatched into it.
 * Silently does nothing for a non-git directory (checked via `rev-parse HEAD` failing) --
 * undo for non-git working directories is out of scope for v1, and a missing snapshot is a
 * known, reported gap at revert time, not a crash at dispatch time.
 */
export async function captureSnapshotForTask(ledger: RollbackLedger, taskId: string, cwd: string, now: () => Date = () => new Date()): Promise<RollbackSnapshot | null> {
  const head = await runGit(cwd, revParseHeadArgs(), SNAPSHOT_TIMEOUT_MS).catch(() => null);
  if (!head || head.code !== 0) return null; // not a git repo, or no commits yet -- nothing to snapshot against
  const stash = await runGit(cwd, stashCreateArgs(), SNAPSHOT_TIMEOUT_MS).catch(() => ({ code: 1, stdout: "", stderr: "" }));
  const { ref, hadUncommittedChanges } = resolveSnapshotRef(stash.code === 0 ? stash.stdout : "", head.stdout);
  const snapshot: RollbackSnapshot = { taskId, cwd, ref, hadUncommittedChanges, capturedAt: now().toISOString() };
  ledger.record(snapshot);
  return snapshot;
}

export type RevertOutcome =
  | { ok: true; message: string }
  | { ok: false; reason: string };

/** `apply=false` (the default) only describes what would happen; nothing is touched until apply=true. */
export async function revertTask(ledger: RollbackLedger, taskId: string, apply: boolean): Promise<RevertOutcome> {
  const snapshots = ledger.forTask(taskId);
  if (snapshots.length === 0) return { ok: false, reason: `No rollback snapshot was recorded for task ${taskId} (it may predate this feature, or its working directory was not a git repository).` };
  const snapshot = snapshots[0]; // newest: if a task was retried, the most recent dispatch is the one to undo
  if (!apply) return { ok: true, message: describeDryRun(snapshot) };
  const reset = await runGit(snapshot.cwd, resetHardArgs(snapshot.ref), REVERT_TIMEOUT_MS);
  if (reset.code !== 0) return { ok: false, reason: `git reset --hard failed: ${reset.stderr.trim() || `exit code ${reset.code}`}` };
  const status = await runGit(snapshot.cwd, statusPorcelainArgs(), REVERT_TIMEOUT_MS).catch(() => ({ code: 1, stdout: "", stderr: "" }));
  const leftover = status.code === 0 ? untrackedPaths(status.stdout) : [];
  return { ok: true, message: describeRevert(snapshot, leftover) };
}
