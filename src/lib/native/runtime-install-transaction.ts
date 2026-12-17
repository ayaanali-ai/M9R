import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

type RuntimeFile = { from: string; to: string };
const digest = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const DEFAULT_COMPLETED_TRANSACTION_RETENTION = 0;
// A transaction that never progressed past "preparing" never touched any live runtime
// file -- its staged "next"/"previous" copies are disposable. A conservative age floor
// avoids racing a concurrent install that is still staging the same transaction.
const ABANDONED_PREPARING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Remove a whole transaction directory, retrying the transient Windows sharing violations an AV scan causes. */
function removeTransactionDirectory(path: string): void {
  rmSync(path, { recursive: true, force: true, maxRetries: process.platform === "win32" ? 8 : 0, retryDelay: 100 });
}

/** Retry a filesystem mutation across the same transient Windows lock codes the runtime
 * replacer already tolerates (AV scans and briefly-held handles), instead of failing
 * recovery on the first contended unlink/rmdir. */
function withFsRetry<T>(fn: () => T, attempts = process.platform === "win32" ? 10 : 1): T {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return fn();
    } catch (error) {
      lastError = error;
      const code = (error as NodeJS.ErrnoException)?.code;
      const retryable = process.platform === "win32" && (code === "EPERM" || code === "EBUSY" || code === "EACCES");
      if (!retryable || attempt === attempts) break;
      const wake = Date.now() + 100 * Math.min(attempt, 8);
      while (Date.now() < wake) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(1, wake - Date.now()));
    }
  }
  throw lastError;
}

/** Write `data` to `path` atomically: stage to a sibling temp file, then rename onto the
 * stable path. A crash or AV lock mid-write can otherwise leave a half-written,
 * unparseable journal that permanently blocks hasPendingRuntimeTransaction /
 * recoverRuntimeTransactions on every future launch. */
function writeFileAtomic(path: string, data: string): void {
  const staged = `${path}.m9r-tmp-${process.pid}-${randomUUID()}`;
  writeFileSync(staged, data);
  try {
    withFsRetry(() => renameSync(staged, path));
  } finally {
    try { rmSync(staged, { force: true }); } catch { /* best-effort; the rename already succeeded or failed definitively */ }
  }
}

function isCompletedFileManifest(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
    const file = entry as Record<string, unknown>;
    if (typeof file.path !== "string" || !file.path || file.path.includes("\0")
      || isAbsolute(file.path) || file.path.includes(":")
      || file.path.split(/[\\/]+/).some((segment) => !segment || segment === "." || segment === "..")
      || (file.operation !== undefined && file.operation !== "replace" && file.operation !== "remove")
      || (file.operation === "remove" ? file.sha256 !== null : !/^[a-f0-9]{64}$/i.test(String(file.sha256 ?? "")))
      || typeof file.existed !== "boolean") return false;
    const previousHashValid = file.existed
      ? typeof file.previousSha256 === "string" && /^[a-f0-9]{64}$/i.test(file.previousSha256)
      : file.previousSha256 === null;
    if (!previousHashValid) return false;
    const key = process.platform === "win32" ? file.path.toLowerCase() : file.path;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

type SnapshotManifest = ReadonlyMap<string, string>;

function normalizeSnapshotPath(path: string): string {
  // Journals are written with the host platform's separator, while snapshot
  // traversal below deliberately builds portable `/`-separated relative
  // paths. Normalize both forms before comparing them; otherwise every
  // Windows transaction containing a nested runtime file is treated as
  // unverifiable and is retained forever.
  const normalized = path.replace(/\\/g, "/");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function inspectSnapshot(snapshotRoot: string, expectedFiles: SnapshotManifest): Array<{ path: string; sha256: string }> | null {
  if (!existsSync(snapshotRoot)) return [];
  try {
    const rootInfo = lstatSync(snapshotRoot);
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) return null;

    const expectedDirectories = new Set<string>();
    for (const filePath of expectedFiles.keys()) {
      const segments = filePath.split(/[\\/]+/);
      for (let index = 1; index < segments.length; index += 1) {
        expectedDirectories.add(normalizeSnapshotPath(segments.slice(0, index).join("/")));
      }
    }

    const found: Array<{ path: string; sha256: string }> = [];
    const visit = (directory: string, relativeDirectory: string): boolean => {
      for (const name of readdirSync(directory)) {
        const path = join(directory, name);
        const relativePath = relativeDirectory ? `${relativeDirectory}/${name}` : name;
        const key = normalizeSnapshotPath(relativePath);
        const info = lstatSync(path);
        if (info.isSymbolicLink()) return false;
        if (info.isDirectory()) {
          if (!expectedDirectories.has(key) || !visit(path, relativePath)) return false;
          continue;
        }
        if (!info.isFile()) return false;
        const sha256 = expectedFiles.get(key);
        if (!sha256 || digest(path) !== sha256) return false;
        found.push({ path, sha256 });
      }
      return true;
    };

    return visit(snapshotRoot, "") ? found : null;
  } catch {
    return null;
  }
}

function removeVerifiedSnapshot(snapshotRoot: string, expectedFiles: SnapshotManifest): void {
  const files = inspectSnapshot(snapshotRoot, expectedFiles);
  if (!files) throw new Error("Completed runtime snapshot contains unexpected or changed data.");
  if (!existsSync(snapshotRoot)) return;

  const directories: string[] = [];
  const collectDirectories = (directory: string): void => {
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      const info = lstatSync(path);
      if (info.isSymbolicLink()) throw new Error("Completed runtime snapshot changed during cleanup.");
      if (info.isDirectory()) collectDirectories(path);
    }
    directories.push(directory);
  };
  collectDirectories(snapshotRoot);

  for (const file of files) {
    const info = lstatSync(file.path);
    if (info.isSymbolicLink() || !info.isFile() || digest(file.path) !== file.sha256) {
      throw new Error("Completed runtime snapshot changed during cleanup.");
    }
    withFsRetry(() => unlinkSync(file.path));
  }
  for (const directory of directories) withFsRetry(() => rmdirSync(directory));
}

function sameDirectory(left: string, right: string): boolean {
  const a = resolve(left), b = resolve(right);
  return (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
}

function rejectRedirectedAncestors(path: string): void {
  for (let ancestor = resolve(path); ; ancestor = dirname(ancestor)) {
    if (existsSync(ancestor) && lstatSync(ancestor).isSymbolicLink()) throw new Error("Runtime path traverses a symbolic link.");
    if (ancestor === dirname(ancestor)) break;
  }
}

export function hasPendingRuntimeTransaction(targetDir: string): boolean {
  const backupRoot = join(dirname(resolve(targetDir)), "runtime-backups");
  if (!existsSync(backupRoot)) return false;
  rejectRedirectedAncestors(backupRoot);
  return readdirSync(backupRoot).some((name) => {
    if (!/^[a-f0-9-]{36}$/.test(name)) return false;
    const journal = join(backupRoot, name, "transaction.json");
    if (!existsSync(journal)) return false;
    rejectRedirectedAncestors(journal);
    if (!lstatSync(journal).isFile() || lstatSync(journal).size > 2 * 1024 * 1024) throw new Error("Runtime recovery journal is unsafe; preserved for inspection.");
    try {
      const record = JSON.parse(readFileSync(journal, "utf8"));
      // A journal that belongs to a sibling installation is that installation's to recover, not a reason to block this one.
      if (typeof record.targetDir === "string" && !sameDirectory(record.targetDir, targetDir)) return false;
      return record.status === "applying" || record.status === "rollback_failed";
    } catch { throw new Error("Runtime recovery journal is unreadable; preserved for inspection."); }
  });
}

/**
 * Remove completed runtime transaction snapshots without touching evidence
 * needed to recover an interrupted or failed update. The previous files exist
 * only until the new runtime verifies or the prior runtime is fully restored;
 * retaining completed copies creates stale generations on disk.
 *
 * Unknown, malformed, foreign-target, applying, and rollback_failed journals
 * are deliberately retained.  They may be needed for recovery or inspection,
 * and an updater must never turn uncertainty into deletion.
 */
export function pruneCompletedRuntimeTransactions(targetDir: string, keepCount = DEFAULT_COMPLETED_TRANSACTION_RETENTION): string[] {
  if (!Number.isInteger(keepCount) || keepCount < 0 || keepCount > 32) throw new Error("Runtime backup retention count is invalid.");
  const root = resolve(targetDir);
  const backupRoot = join(dirname(root), "runtime-backups");
  const pruned: string[] = [];
  try {
    if (!existsSync(backupRoot)) return pruned;
    rejectRedirectedAncestors(backupRoot);
    const backupRootInfo = lstatSync(backupRoot);
    if (backupRootInfo.isSymbolicLink() || !backupRootInfo.isDirectory()) return pruned;

    const normalizedRoot = process.platform === "win32" ? root.toLowerCase() : root;
    const completed: Array<{
      path: string;
      mtimeMs: number;
      journalHash: string;
      nextFiles: SnapshotManifest;
      previousFiles: SnapshotManifest;
    }> = [];
    for (const name of readdirSync(backupRoot)) {
      if (!/^[a-f0-9-]{36}$/.test(name)) continue;
      const transaction = join(backupRoot, name);
      let transactionInfo: ReturnType<typeof lstatSync>;
      try { transactionInfo = lstatSync(transaction); } catch { continue; }
      if (transactionInfo.isSymbolicLink() || !transactionInfo.isDirectory()) continue;
      const journal = join(transaction, "transaction.json");
      if (!existsSync(journal)) {
        // A crash can occur after creating the UUID directory but before writing
        // its journal. Remove only a provably empty directory; never guess about
        // unjournaled contents.
        try {
          if (readdirSync(transaction).length === 0) rmdirSync(transaction);
        } catch { /* inaccessible or non-empty directories are preserved */ }
        continue;
      }
      let journalInfo: ReturnType<typeof lstatSync>;
      try { journalInfo = lstatSync(journal); } catch { continue; }
      if (journalInfo.isSymbolicLink() || !journalInfo.isFile() || journalInfo.size > 2 * 1024 * 1024) continue;
      let record: { status?: unknown; targetDir?: unknown; files?: unknown };
      try { record = JSON.parse(readFileSync(journal, "utf8")) as typeof record; } catch { continue; }
      const recordedTarget = typeof record.targetDir === "string" ? resolve(record.targetDir) : "";
      if (record.status === "preparing" && journalInfo && Date.now() - journalInfo.mtimeMs > ABANDONED_PREPARING_MAX_AGE_MS
        && (process.platform === "win32" ? recordedTarget.toLowerCase() : recordedTarget) === normalizedRoot) {
        // Staging never reached "applying", so no live runtime file was touched and the staged copies are disposable.
        // The age floor keeps this from racing a concurrent install that is still staging the same transaction.
        try { removeTransactionDirectory(transaction); } catch { /* a locked staging directory is retried on a later pass */ }
        continue;
      }
      if ((record.status !== "committed" && record.status !== "rolled_back")
        || (process.platform === "win32" ? recordedTarget.toLowerCase() : recordedTarget) !== normalizedRoot
        || !isCompletedFileManifest(record.files)) continue;
      const manifest = record.files as Array<{ path: string; operation?: string; sha256: string | null; existed: boolean; previousSha256: string | null }>;
      const nextFiles = new Map(manifest
        .filter((file) => file.operation !== "remove")
        .map((file) => [normalizeSnapshotPath(file.path), file.sha256!.toLowerCase()]));
      const previousFiles = new Map(manifest
        .filter((file) => file.existed)
        .map((file) => [normalizeSnapshotPath(file.path), file.previousSha256!.toLowerCase()]));
      let children: string[];
      try { children = readdirSync(transaction); } catch { continue; }
      if (children.some((child) => child !== "transaction.json" && child !== "next" && child !== "previous")) continue;
      let safeChildren = true;
      for (const child of ["next", "previous"]) {
        if (!children.includes(child)) continue;
        const path = join(transaction, child);
        let info: ReturnType<typeof lstatSync>;
        try { info = lstatSync(path); } catch { safeChildren = false; break; }
        if (info.isSymbolicLink() || !info.isDirectory()) safeChildren = false;
      }
      if (!safeChildren) continue;
      if (!inspectSnapshot(join(transaction, "next"), nextFiles)
        || !inspectSnapshot(join(transaction, "previous"), previousFiles)) continue;
      completed.push({
        path: transaction,
        mtimeMs: Math.max(transactionInfo.mtimeMs, journalInfo.mtimeMs),
        journalHash: digest(journal),
        nextFiles,
        previousFiles,
      });
    }

    completed.sort((a, b) => b.mtimeMs - a.mtimeMs || b.path.localeCompare(a.path));
    for (const entry of completed.slice(keepCount)) {
      try {
        // Remove bulk data before its journal. If a locked file interrupts
        // cleanup, the terminal journal remains so a later pass can safely retry.
        const children = readdirSync(entry.path);
        if (children.some((child) => child !== "transaction.json" && child !== "next" && child !== "previous")) {
          throw new Error("Completed runtime transaction changed during cleanup.");
        }
        removeVerifiedSnapshot(join(entry.path, "next"), entry.nextFiles);
        removeVerifiedSnapshot(join(entry.path, "previous"), entry.previousFiles);
        const journal = join(entry.path, "transaction.json");
        const journalInfo = lstatSync(journal);
        if (journalInfo.isSymbolicLink() || !journalInfo.isFile() || digest(journal) !== entry.journalHash) {
          throw new Error("Completed runtime journal changed during cleanup.");
        }
        unlinkSync(journal);
        rmdirSync(entry.path);
        if (!existsSync(entry.path)) pruned.push(entry.path);
      } catch { /* A locked snapshot remains recoverable and is retried on a later update. */ }
    }
  } catch {
    // Retention is best-effort cleanup; an unreadable or redirected backup
    // directory must not turn a verified runtime install into a failed setup.
  }
  return pruned;
}

export function runtimeData(path:string){
  return /(?:^|[/\\])(?:settings|memory|history|logs)(?:[./\\]|$)|\.(?:log|db|sqlite3?)($|[-.])/i.test(path);
}

// Only the package's reserved executable namespace and private dependency tree
// are discoverable without an ownership record. Never walk user profile data.
export function reservedRuntimePaths(root:string):string[]{
  if(!existsSync(root))return [];
  rejectRedirectedAncestors(root);
  const paths:string[]=[];
  function scan(dir:string){
    for(const file of readdirSync(dir,{withFileTypes:true})){
      const path=join(dir,file.name);
      if(dir===root && !/^(?:cua-driver-runtime|m9r-[a-z0-9-]+\.(?:exe|dll|cjs|mjs|js|cmd|ps1)(?:\.m9r-retired-[\w.-]+)?)$/i.test(file.name))continue;
      if(file.isSymbolicLink())throw Error("Refusing redirected runtime path "+path);
      if(file.isDirectory()){
        if(dir!==root || file.name==="cua-driver-runtime")scan(path);
      }else if(file.isFile())paths.push(path);
    }
  }
  scan(root);
  return paths;
}

/** Stage and verify every file before replacing any; restore the entire prior set on failure.
 * Callers must quiesce their owned services first. This does not claim an atomic directory switch.
 */
export function installRuntimeTransaction(targetDir: string, files: readonly RuntimeFile[],
  replace: (from: string, to: string) => string[], removeTargets: readonly string[] = []): string[] {
  const root = resolve(targetDir);
  rejectRedirectedAncestors(root);
  rejectRedirectedAncestors(join(dirname(root), "runtime-backups"));
  const seen = new Set<string>();
  const replacements = files.map((file) => {
    const path = relative(root, resolve(file.to));
    if (!path || isAbsolute(path) || path === ".." || path.startsWith("..\\") || path.startsWith("../")) throw new Error("Runtime destination is outside the installation directory.");
    const key = process.platform === "win32" ? path.toLowerCase() : path;
    if (seen.has(key)) throw new Error("Duplicate runtime destination.");
    seen.add(key);
    if (!lstatSync(file.from).isFile() || lstatSync(file.from).isSymbolicLink()) throw new Error("Runtime source must be a regular file.");
    // Refuse redirection through a junction/symlink in the destination ancestry.
    for (let ancestor = dirname(resolve(file.to)); ; ancestor = dirname(ancestor)) {
      if (existsSync(ancestor) && lstatSync(ancestor).isSymbolicLink()) throw new Error("Runtime destination traverses a symbolic link.");
      if (ancestor === root || ancestor === dirname(ancestor)) break;
    }
    if (existsSync(file.to) && (!lstatSync(file.to).isFile() || lstatSync(file.to).isSymbolicLink())) throw new Error("Runtime target must be a regular file.");
    const sha256 = digest(file.from);
    const existed = existsSync(file.to);
    const previousSha256 = existed ? digest(file.to) : null;
    return { ...file, operation: "replace" as const, path, sha256, existed, previousSha256 };
  }).filter((file) => !file.existed || file.previousSha256 !== file.sha256);
  // An interrupted older installer may have recorded only part of the package in runtimeFiles.
  // Recover ownership from the last build hashes, never from file extensions alone.
  const keyFor=(file:string)=>process.platform==="win32"?resolve(file).toLowerCase():resolve(file);
  const orphanHashes=new Map<string,string>();
  const previous=join(root,"m9r-build-info.json");
  const fresh=files.find(f=>keyFor(f.to)===keyFor(previous));
  if(fresh && existsSync(previous)){
    const artifacts=(file:string):Record<string,string>=>JSON.parse(readFileSync(file,"utf8").replace(/^\uFEFF/,"")).artifacts;
    const desired=new Set([...files.map(f=>keyFor(f.to)),...removeTargets.map(keyFor),
      ...Object.keys(artifacts(fresh.from)??{}).map(path=>keyFor(join(root,path)))]);
    for(const [path,hash] of Object.entries(artifacts(previous)??{})){
      const target=keyFor(join(root,path));
      if(!desired.has(target) && !runtimeData(path)
        && /^[0-9a-f]{64}$/i.test(hash)) orphanHashes.set(target,hash);
    }
  }
  const removals = [...removeTargets,...orphanHashes.keys()].flatMap((target) => {
    const absoluteTarget = resolve(target);
    const path = relative(root, absoluteTarget);
    if (!path || isAbsolute(path) || path === ".." || path.startsWith("..\\") || path.startsWith("../")) throw new Error("Runtime removal target is outside the installation directory.");
    const key = process.platform === "win32" ? path.toLowerCase() : path;
    if (seen.has(key)) throw new Error("Duplicate runtime destination.");
    seen.add(key);
    for (let ancestor = dirname(absoluteTarget); ; ancestor = dirname(ancestor)) {
      if (existsSync(ancestor) && lstatSync(ancestor).isSymbolicLink()) throw new Error("Runtime removal traverses a symbolic link.");
      if (ancestor === root || ancestor === dirname(ancestor)) break;
    }
    if (!existsSync(absoluteTarget)) return [];
    const info = lstatSync(absoluteTarget);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("Runtime removal target must be a regular file.");
    const previousSha256=digest(absoluteTarget);
    if(orphanHashes.has(target) && orphanHashes.get(target)!==previousSha256)throw Error("Retired runtime artifact changed. Review before update: "+path);
    return [{ operation: "remove" as const, path, to: absoluteTarget, sha256: null, existed: true, previousSha256 }];
  });
  const plan = [...replacements, ...removals];
  if (plan.length === 0) return [];
  const transaction = join(dirname(root), "runtime-backups", randomUUID());
  mkdirSync(transaction, { recursive: true });
  const record = { status: "preparing", targetDir: root, files: plan.map(({ path, operation, sha256, existed, previousSha256 }) => ({ path, operation, sha256, existed, previousSha256, applied: false })) };
  const journalPath = join(transaction, "transaction.json");
  const journal = () => writeFileAtomic(journalPath, JSON.stringify(record, null, 2) + "\n");
  journal();
  const applied: typeof plan = [];
  const retired: string[] = [];
  try {
    for (const file of plan) {
      if (file.operation === "replace") {
        const staged = join(transaction, "next", file.path);
        mkdirSync(dirname(staged), { recursive: true });
        copyFileSync(file.from, staged);
        if (digest(staged) !== file.sha256) throw new Error("Staged runtime hash mismatch.");
      }
      if (file.existed) {
        const backup = join(transaction, "previous", file.path);
        mkdirSync(dirname(backup), { recursive: true });
        copyFileSync(file.to, backup);
        if (digest(backup) !== file.previousSha256) throw new Error("Runtime backup hash mismatch.");
      }
    }
    record.status = "applying";
    journal();
    for (const [index, file] of plan.entries()) {
      rejectRedirectedAncestors(dirname(file.to));
      const targetExists = existsSync(file.to);
      if (file.existed) {
        if (!targetExists) throw new Error(`Runtime target disappeared during update: ${file.to}`);
        const current = lstatSync(file.to);
        if (!current.isFile() || current.isSymbolicLink()) throw new Error(`Runtime target changed type during update: ${file.to}`);
        if (digest(file.to) !== file.previousSha256) throw new Error(`Runtime target changed during update; refusing to overwrite or remove it: ${file.to}`);
      } else if (targetExists) {
        throw new Error(`Runtime target appeared during update; refusing to overwrite it: ${file.to}`);
      }
      // Include a possibly partially replaced target in rollback. Mark it applied in the
      // journal *before* mutating the target, so a crash-recovery pass later only ever
      // touches targets this process actually started applying -- never a file whose
      // replacement was refused during preflight and never reached this point.
      applied.push(file);
      record.files[index]!.applied = true;
      journal();
      mkdirSync(dirname(file.to), { recursive: true });
      if (file.operation === "replace") {
        retired.push(...replace(join(transaction, "next", file.path), file.to));
        if (digest(file.to) !== file.sha256) throw new Error("Installed runtime hash mismatch.");
      } else {
        unlinkSync(file.to);
        if (existsSync(file.to)) throw new Error("Obsolete runtime file remains after cleanup.");
      }
    }
    record.status = "committed";
    journal();
    // Rollback evidence is no longer needed after the complete new set verifies.
    // Cleanup failure must not roll back the already verified runtime.
    try { pruneCompletedRuntimeTransactions(root); } catch { /* cleanup is retried without rolling back the verified runtime */ }
    return [...retired, ...plan.filter((file) => file.operation === "replace").map((file) => file.to), ...plan.filter((file) => file.operation === "remove").map((file) => file.to)];
  } catch (error) {
    const failures: string[] = [];
    for (const file of applied.reverse()) {
      try {
        if (file.existed) {
          const previous = join(transaction, "previous", file.path);
          replace(previous, file.to);
          // Compare the installed file against the hash recorded when the backup was
          // taken, not a fresh re-hash of `previous` -- `previous` is the input to
          // `replace()`, so re-hashing it only proves replace() didn't corrupt its own
          // source, never that the target now actually matches the pre-update original.
          if (digest(file.to) !== file.previousSha256) throw new Error("Rollback hash mismatch.");
        } else rmSync(file.to, { force: true });
      } catch { failures.push(file.path); }
    }
    record.status = failures.length ? "rollback_failed" : "rolled_back";
    // The rollback itself is already done (or has recorded its failures above); a journal write that now fails must
    // not replace the error that explains why the update failed. Recovery re-reads whatever journal state exists.
    try { journal(); } catch { /* preserve the original update error */ }
    // A transaction preserved for recovery must still exist by the time this message is
    // read. Prune (which may delete it) only when there is nothing left to preserve.
    let prunedTransaction = false;
    if (failures.length === 0) {
      try { prunedTransaction = pruneCompletedRuntimeTransactions(root).includes(transaction); } catch { /* a later setup retries cleanup; preserve the original update error */ }
    }
    const recoveryMessage = failures.length
      ? `Runtime update failed and rollback requires recovery for ${failures.join(", ")}. Preserved transaction: ${transaction}`
      : prunedTransaction
        ? "Runtime update failed; the previous runtime was restored and the rollback transaction was cleaned up."
        : `Runtime update failed; the previous runtime was restored. Preserved transaction: ${transaction}`;
    const causeMessage = error instanceof Error && error.message
      ? ` Cause: ${error.message.slice(0, 512)}`
      : "";
    throw new Error(`${recoveryMessage}${causeMessage}`, { cause: error });
  }
}

/** Recover an interrupted, fully staged update before another approved setup applies files. */
export function recoverRuntimeTransactions(targetDir: string, replace: (from: string, to: string) => string[]): void {
  const root = resolve(targetDir);
  const normalizedRoot = process.platform === "win32" ? root.toLowerCase() : root;
  rejectRedirectedAncestors(root);
  const backupRoot = join(dirname(root), "runtime-backups");
  if (!existsSync(backupRoot)) return;
  if (lstatSync(backupRoot).isSymbolicLink()) throw new Error("Runtime backup directory is a symbolic link.");

  // Deterministic order, NEWEST first by journal mtime (name as a stable tiebreaker), not the filesystem's arbitrary
  // readdir/UUID ordering. Interrupted updates are undone in reverse: each journal's backup is the state just before
  // ITS update, so restoring the newest first and the oldest last ends at the original instead of a middle state.
  const entries = readdirSync(backupRoot)
    .filter((name) => /^[a-f0-9-]{36}$/.test(name))
    .map((name) => {
      const transaction = join(backupRoot, name);
      const journal = join(transaction, "transaction.json");
      let mtimeMs = 0;
      try { mtimeMs = existsSync(journal) ? lstatSync(journal).mtimeMs : lstatSync(transaction).mtimeMs; } catch { /* sorted last below */ }
      return { name, transaction, journal, mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));

  const unsafe: string[] = [];
  for (const { transaction, journal } of entries) {
    try {
      if (!existsSync(journal)) {
        // A transaction that never progressed past "preparing" never touched any live
        // runtime file; its staged copies are disposable once clearly abandoned.
        try {
          const info = lstatSync(transaction);
          if (!info.isSymbolicLink() && info.isDirectory() && Date.now() - info.mtimeMs > ABANDONED_PREPARING_MAX_AGE_MS) {
            removeTransactionDirectory(transaction);
          }
        } catch { /* best-effort; a later pass retries */ }
        continue;
      }
      if (lstatSync(transaction).isSymbolicLink() || lstatSync(journal).isSymbolicLink() || lstatSync(journal).size > 2 * 1024 * 1024) throw new Error("Runtime recovery journal is unsafe; preserved for inspection.");
      const record = JSON.parse(readFileSync(journal, "utf8"));
      if (record.status === "preparing" && Date.now() - lstatSync(journal).mtimeMs > ABANDONED_PREPARING_MAX_AGE_MS) {
        // Staging never reached "applying": no target file was touched, so the whole
        // transaction directory can be discarded once it is clearly abandoned, not racing
        // a concurrent install still actively staging it.
        removeTransactionDirectory(transaction);
        continue;
      }
      if (record.status !== "applying" && record.status !== "rollback_failed") continue;
      const recordedTarget = typeof record.targetDir === "string" ? resolve(record.targetDir) : "";
      // A well-formed journal for ANOTHER installation (a sibling bin directory sharing this backup root) is not ours to
      // touch and not an error. Only a journal with no usable target at all is unsafe.
      if (recordedTarget && (process.platform === "win32" ? recordedTarget.toLowerCase() : recordedTarget) !== normalizedRoot && Array.isArray(record.files)) continue;
      if (!recordedTarget || !Array.isArray(record.files)) throw new Error("Runtime recovery journal does not match this installation.");
      const seen = new Set<string>();
      const files: Array<{ existed: boolean; applied?: boolean; target: string; previous: string; previousSha256?: string; sha256?: string }> = record.files.map((file: { path: string; existed: boolean; applied?: boolean; previousSha256?: string; sha256?: string }) => {
        if (!file || typeof file !== "object") throw new Error("Invalid runtime recovery file.");
        if (typeof file.path !== "string" || !file.path || isAbsolute(file.path) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(file.path)
          || file.path.includes(":") || typeof file.existed !== "boolean") throw new Error("Invalid runtime recovery destination.");
        const target = join(root, file.path);
        const previous = join(transaction, "previous", file.path);
        const key = process.platform === "win32" ? resolve(target).toLowerCase() : resolve(target);
        if (resolve(target) === root || seen.has(key)) throw new Error("Duplicate or invalid runtime recovery destination.");
        seen.add(key);
        for (let ancestor = dirname(previous); ; ancestor = dirname(ancestor)) {
          if (existsSync(ancestor) && lstatSync(ancestor).isSymbolicLink()) throw new Error("Runtime recovery backup traverses a symbolic link.");
          if (ancestor === transaction || ancestor === dirname(ancestor)) break;
        }
        if (file.existed && (!/^[a-f0-9]{64}$/.test(file.previousSha256 ?? "") || !existsSync(previous)
          || !lstatSync(previous).isFile() || lstatSync(previous).isSymbolicLink() || digest(previous) !== file.previousSha256)) throw new Error("Runtime recovery backup hash mismatch; preserved for inspection.");
        for (let ancestor = dirname(target); ; ancestor = dirname(ancestor)) {
          if (existsSync(ancestor) && lstatSync(ancestor).isSymbolicLink()) throw new Error("Runtime recovery destination traverses a symbolic link.");
          if (ancestor === root || ancestor === dirname(ancestor)) break;
        }
        if (existsSync(target) && (!lstatSync(target).isFile() || lstatSync(target).isSymbolicLink())) throw new Error("Runtime recovery target is not a regular file.");
        return { ...file, target, previous };
      });
      const failures: string[] = [];
      for (const file of files) {
        // A file this process never started applying (journaled with applied:false,
        // or absent on an older journal that predates this field and defaults safe for
        // the already-existed case) must not be touched -- in particular, a brand-new
        // file that never got as far as being created must not be deleted just because
        // something unrelated happens to occupy its target path now.
        if (file.applied === false) continue;
        try {
          if (!file.existed && file.applied !== true) {
            // An older journal never recorded whether this new file was started. Without that, removing whatever sits
            // at the path could delete a file the update refused to overwrite, so remove it only when it is byte-for-
            // byte the file this update was installing; anything else is left alone for the owner to inspect.
            if (typeof file.sha256 === "string" && existsSync(file.target) && lstatSync(file.target).isFile() && digest(file.target) === file.sha256) {
              withFsRetry(() => rmSync(file.target, { force: true }));
            }
          } else if (file.existed) {
            mkdirSync(dirname(file.target), { recursive: true });
            replace(file.previous, file.target);
            if (digest(file.target) !== file.previousSha256) throw new Error("Runtime recovery did not restore the verified backup.");
          } else {
            withFsRetry(() => rmSync(file.target, { force: true }));
          }
        } catch { failures.push(file.target); }
      }
      record.status = failures.length ? "rollback_failed" : "rolled_back";
      writeFileAtomic(journal, JSON.stringify(record, null, 2) + "\n");
    } catch (error) {
      // One corrupted or tampered transaction must not block recovery of every other,
      // independently recoverable transaction. Finish the others, then report.
      unsafe.push(error instanceof Error ? error.message : String(error));
    }
  }
  pruneCompletedRuntimeTransactions(root);
  if (unsafe.length) throw new Error(`Runtime recovery could not safely process ${unsafe.length} transaction(s); preserved for inspection: ${unsafe.join("; ")}`);
}
