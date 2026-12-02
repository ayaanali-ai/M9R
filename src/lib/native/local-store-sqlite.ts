/**
 * B4: SQLite WAL storage engine for LocalStore, behind `deps.storageEngine === "sqlite"` in
 * createLocalStore (local-store.ts). Opt-in and new: the default ("file") engine, its directory-lock
 * protocol, and its crash-recovery (.tmp-* merge) logic are completely untouched by this module.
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

export interface SqliteStateEngine {
  /** A plain read of the last committed value, outside any transaction. null if never written. */
  readRaw(): string | null;
  /**
   * Runs `fn` with the current committed value inside a single write transaction (BEGIN IMMEDIATE,
   * which blocks up to busyTimeoutMs for a contending writer, then COMMIT/ROLLBACK). `fn` returns the
   * next value to persist (or `undefined` to leave the row unchanged and still commit the read) plus a
   * result to hand back to the caller.
   */
  transact<T>(fn: (currentRaw: string | null) => { nextRaw?: string; result: T }): T;
  close(): void;
}

function migrateLegacyStateJson(db: InstanceType<typeof DatabaseSync>, statePath: string): void {
  const row = db.prepare("SELECT value FROM kv WHERE id = 1").get() as { value: string } | undefined;
  if (row || !existsSync(statePath)) return;
  // Seed from the pre-SQLite state.json exactly once, on the first open of a fresh database. The
  // original file is left in place, untouched, as a readable backup -- never deleted or renamed, per
  // this codebase's own "never turn uncertainty into data loss" rule (see e.g. acquire()'s crash
  // recovery comments in local-store.ts). It is not read again after this.
  let legacy: string;
  try { legacy = readFileSync(statePath, "utf8"); } catch { return; }
  db.prepare("INSERT INTO kv (id, value) VALUES (1, ?)").run(legacy);
}

export function createSqliteStateEngine(root: string, options: { busyTimeoutMs: number }): SqliteStateEngine {
  const dbPath = join(root, "state.db");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(options.busyTimeoutMs))}`);
  db.exec("CREATE TABLE IF NOT EXISTS kv (id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
  migrateLegacyStateJson(db, join(root, "state.json"));

  const selectStmt = db.prepare("SELECT value FROM kv WHERE id = 1");
  const upsertStmt = db.prepare("INSERT INTO kv (id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value");

  function readRaw(): string | null {
    const row = selectStmt.get() as { value: string } | undefined;
    return row?.value ?? null;
  }

  function transact<T>(fn: (currentRaw: string | null) => { nextRaw?: string; result: T }): T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const current = readRaw();
      const { nextRaw, result } = fn(current);
      if (nextRaw !== undefined) upsertStmt.run(nextRaw);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* the failed transaction already released its lock */ }
      throw error;
    }
  }

  function close(): void {
    try { db.close(); } catch { /* already closed */ }
  }

  return { readRaw, transact, close };
}
