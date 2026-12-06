/**
 * SQLite WAL storage engine for LocalStore, selected by default in createLocalStore
 * (local-store.ts). The legacy "file" engine, its directory-lock protocol, and its crash-recovery
 * (.tmp-* merge) logic remain available for compatibility and targeted regression coverage.
 *
 * This replaces local-store.ts's whole directory-lock-and-rename commit protocol with SQLite's own
 * cross-process file locking (BEGIN IMMEDIATE acquires the write lock; busy_timeout governs how long a
 * contended acquire blocks before throwing, in place of the old sleep-and-retry loop against
 * state.lock/owner-*.json). WAL mode lets readState() keep reading without blocking on a writer.
 *
 * Uses node:sqlite (built into Node 24, no native dependency to add to the bundled executable). It is
 * still marked experimental by Node itself; that is a property of the runtime, not of this file.
 */
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Whole-state commits can append 10 MiB or more. Batch their checkpoints so the
// default 1,000-page threshold does not force a checkpoint on almost every commit.
const WAL_CHECKPOINT_TARGET_BYTES = 64 * 1024 * 1024;

export interface SqliteStateEngine {
  /** Database-wide revision for the last committed snapshot. */
  revision(): number;
  /** Read the cache revision and, only when it changed, the payload in one statement snapshot. */
  readSnapshot(cachedRevision?: number): { revision: number; raw: string | null };
  /** A plain read of the stored value, or null if it has never been written. */
  readRaw(): string | null;
  /**
   * Runs `fn` with the current committed value inside a single write transaction (BEGIN IMMEDIATE,
   * which blocks up to busyTimeoutMs for a contending writer, then COMMIT/ROLLBACK). `fn` returns the
   * next value to persist (or `undefined` to leave the row unchanged) plus a result. The snapshot
   * can be read lazily while holding the lock when the caller has no cached value for the revision.
   */
  transact<T>(fn: (revision: number, readRaw: () => string | null) => { nextRaw?: string; result: T }): T;
  close(): void;
}

function migrateLegacyStateJson(db: InstanceType<typeof DatabaseSync>, statePath: string): void {
  const row = db.prepare("SELECT id FROM kv WHERE id = 1").get();
  if (row || !existsSync(statePath)) return;
  // Seed from the pre-SQLite state.json exactly once, on the first open of a fresh database. The
  // original file is left in place, untouched, as a readable backup -- never deleted or renamed, per
  // this codebase's own "never turn uncertainty into data loss" rule (see e.g. acquire()'s crash
  // recovery comments in local-store.ts). It is not read again after this.
  let legacy: string;
  try { legacy = readFileSync(statePath, "utf8"); } catch { return; }
  // Caller holds the initialization write transaction, so two first-open processes cannot both
  // seed different snapshots or race the one-time migration.
  db.prepare("INSERT INTO kv (id, value) VALUES (1, ?)").run(legacy);
  db.exec("UPDATE meta SET rev = rev + 1 WHERE id = 1");
}

export function createSqliteStateEngine(root: string, options: { busyTimeoutMs: number }): SqliteStateEngine {
  const db = new DatabaseSync(join(root, "state.db"));
  let readStatement: ReturnType<DatabaseSync["prepare"]>;
  let readSnapshotStatement: ReturnType<DatabaseSync["prepare"]>;
  let writeStatement: ReturnType<DatabaseSync["prepare"]>;
  let readRevision: ReturnType<DatabaseSync["prepare"]>;
  let bumpRevision: ReturnType<DatabaseSync["prepare"]>;
  try {
    db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(options.busyTimeoutMs))}`);
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
    const { page_size: pageSize } = db.prepare("PRAGMA page_size").get() as { page_size: number };
    db.exec(`PRAGMA wal_autocheckpoint = ${Math.ceil(WAL_CHECKPOINT_TARGET_BYTES / pageSize)}`);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec("CREATE TABLE IF NOT EXISTS kv (id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
      db.exec("CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL)");
      db.exec("INSERT OR IGNORE INTO meta (id, rev) VALUES (1, 0)");
      migrateLegacyStateJson(db, join(root, "state.json"));
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* initialization failed before a transaction was active */ }
      throw error;
    }
    readStatement = db.prepare("SELECT value FROM kv WHERE id = 1");
    readSnapshotStatement = db.prepare("SELECT meta.rev AS revision, CASE WHEN meta.rev = ? THEN NULL ELSE kv.value END AS value FROM meta LEFT JOIN kv ON kv.id = 1 WHERE meta.id = 1");
    writeStatement = db.prepare("INSERT INTO kv (id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value");
    readRevision = db.prepare("SELECT rev FROM meta WHERE id = 1");
    bumpRevision = db.prepare("UPDATE meta SET rev = rev + 1 WHERE id = 1");
  } catch (error) {
    db.close();
    throw error;
  }

  let closed = false;

  function revision(): number {
    return (readRevision.get() as { rev: number }).rev;
  }

  function readRaw(): string | null {
    const row = readStatement.get() as { value: string } | undefined;
    return row?.value ?? null;
  }

  function readSnapshot(cachedRevision?: number): { revision: number; raw: string | null } {
    const row = readSnapshotStatement.get(cachedRevision ?? -1) as { revision: number; value: string | null };
    return { revision: row.revision, raw: row.value ?? null };
  }

  function transact<T>(fn: (revision: number, readRaw: () => string | null) => { nextRaw?: string; result: T }): T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const { nextRaw, result } = fn(revision(), readRaw);
      if (nextRaw !== undefined) {
        writeStatement.run(nextRaw);
        bumpRevision.run();
      }
      db.exec("COMMIT");
      return result;
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* the failed transaction already released its lock */ }
      throw error;
    }
  }

  function close(): void {
    if (closed) return;
    db.close();
    closed = true;
  }

  return { revision, readRaw, readSnapshot, transact, close };
}
