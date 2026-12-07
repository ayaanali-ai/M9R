/**
 * SQLite WAL storage engine for LocalStore, selected by default in createLocalStore
 * (local-store.ts). The legacy "file" engine, its directory-lock protocol, and its crash-recovery
 * (.tmp-* merge) logic remain available for compatibility and targeted regression coverage.
 *
 * This replaces local-store.ts's whole directory-lock-and-rename commit protocol with SQLite's own
 * cross-process file locking (BEGIN IMMEDIATE acquires the write lock).
 * Normal writes retry a contended acquisition asynchronously. WAL mode lets readState()
 * keep reading without blocking on a writer.
 *
 * Uses node:sqlite (built into Node 24, no native dependency to add to the bundled executable). It is
 * still marked experimental by Node itself; that is a property of the runtime, not of this file.
 */
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Whole-state commits can append 10 MiB or more. Batch their checkpoints so the
// default 1,000-page threshold does not force a checkpoint on almost every commit.
const WAL_CHECKPOINT_TARGET_BYTES = 64 * 1024 * 1024;

export function isSqliteBusy(error: unknown): boolean {
  return error instanceof Error && "errcode" in error
    && typeof error.errcode === "number" && (error.errcode & 0xff) === 5;
}

export interface SqliteStateReader {
  /** Database-wide revision for the last committed snapshot. */
  revision(): number;
  /** Read the cache revision and, only when it changed, the payload in one statement snapshot. */
  readSnapshot(cachedRevision?: number): { revision: number; raw: string | null };
  readEventRefresh(cachedRevision: number): { revision: number; raw: string } | undefined;
  /** A plain read of the stored value, or null if it has never been written. */
  readRaw(): string | null;
  close(): void;
}

export interface SqliteStateEngine extends SqliteStateReader {
  /**
   * Runs `fn` with the current committed value inside a single write transaction (BEGIN IMMEDIATE,
   * which blocks up to busyTimeoutMs for a contending writer, then COMMIT/ROLLBACK). `fn` returns the
   * next value to persist (or `undefined` to leave the row unchanged) plus a result. The snapshot
   * can be read lazily while holding the lock when the caller has no cached value for the revision.
   */
  transact<T>(fn: SqliteWrite<T>): T;
  /** Like transact, but yields to the event loop while waiting for the write lock. */
  transactAsync<T>(fn: SqliteWrite<T>): Promise<T>;
}

type SqliteLayout = { receipts: boolean; timing: boolean; events: boolean };
type SqliteWrite<T> = (revision: number, readRaw: () => string | null, layout: SqliteLayout) => {
  nextRaw?: string;
  receiptRows?: ReadonlyMap<string, string | null>;
  timingRows?: ReadonlyMap<string, string | null>;
  eventRaw?: string;
  afterCommit?: () => void;
  result: T;
};

function migrateLegacyStateJson(db: InstanceType<typeof DatabaseSync>, statePath: string,
  validate: (raw: string, path: string) => void): void {
  const row = db.prepare("SELECT id FROM kv WHERE id = 1").get();
  if (row || !existsSync(statePath)) return;
  // Seed from the pre-SQLite state.json exactly once, on the first open of a fresh database. The
  // original file is left in place, untouched, as a readable backup -- never deleted or renamed, per
  // this codebase's own "never turn uncertainty into data loss" rule (see e.g. acquire()'s crash
  // recovery comments in local-store.ts). It is not read again after this.
  const legacy = readFileSync(statePath, "utf8");
  validate(legacy, statePath);
  // Caller holds the initialization write transaction, so two first-open processes cannot both
  // seed different snapshots or race the one-time migration.
  db.prepare("INSERT INTO kv (id, value) VALUES (1, ?)").run(legacy);
  db.exec("UPDATE meta SET rev = rev + 1 WHERE id = 1");
}

function isInitialized(db: DatabaseSync, statePath: string): boolean {
  const { tables } = db.prepare(
    "SELECT count(*) AS tables FROM sqlite_schema WHERE type = 'table' AND name IN ('kv', 'meta', 'mutation_receipts', 'receipt_layout', 'stage_timing', 'timing_layout', 'event_history')",
  ).get() as { tables: number };
  return tables === 7 && Boolean(db.prepare("SELECT 1 FROM meta WHERE id = 1").get())
    && (!existsSync(statePath) || Boolean(db.prepare("SELECT 1 FROM kv WHERE id = 1").get()));
}

function prepareStateReads(db: DatabaseSync, checkReady = () => {}): SqliteStateReader {
  // Version 2 is the physical format. Rebuild the version 1 document expected by
  // LocalStore in one SQLite read snapshot so base state and receipts cannot disagree.
  const timingValue = `CASE WHEN EXISTS (SELECT 1 FROM timing_layout WHERE id = 1)
    THEN json_set(kv.value, '$.version', 1, '$.tasks', json((
      SELECT json_group_array(json_patch(task.value, coalesce(timing.value, '{}')) ORDER BY task.key)
      FROM json_each(kv.value, '$.tasks') AS task
      LEFT JOIN stage_timing AS timing ON timing.task_id = json_extract(task.value, '$.id')
    ))) ELSE kv.value END`;
  const receiptValue = `CASE WHEN EXISTS (SELECT 1 FROM receipt_layout WHERE id = 1)
    THEN json_set(${timingValue}, '$.version', 1, '$.mutationReceipts',
      json((SELECT json_group_array(json(value) ORDER BY rowid) FROM mutation_receipts)))
    ELSE ${timingValue} END`;
  const partitionedValue = `CASE WHEN EXISTS (SELECT 1 FROM event_history WHERE id = 1)
    THEN json_set(${receiptValue}, '$.version', 1, '$.events', json((SELECT value FROM event_history WHERE id = 1)))
    ELSE ${receiptValue} END`;
  // Pass malformed base data to LocalStore's validation and recovery message unchanged.
  const value = `CASE WHEN json_valid(kv.value) THEN ${partitionedValue} ELSE kv.value END`;
  const readStatement = db.prepare(`SELECT ${value} AS value FROM kv WHERE id = 1`);
  const readSnapshotStatement = db.prepare(`SELECT meta.rev AS revision,
    CASE WHEN meta.rev = ? THEN NULL ELSE ${value} END AS value
    FROM meta LEFT JOIN kv ON kv.id = 1 WHERE meta.id = 1`);
  const readRevision = db.prepare("SELECT rev FROM meta WHERE id = 1");
  const readEventDelta = db.prepare("SELECT meta.rev AS revision, event_history.value AS raw FROM meta JOIN event_history ON event_history.id = 1 WHERE meta.id = 1 AND meta.rev > ? AND event_history.base_revision <= ?");
  let closed = false;
  return {
    revision() {
      checkReady();
      return (readRevision.get() as { rev: number }).rev;
    },
    readRaw() {
      checkReady();
      const row = readStatement.get() as { value: string } | undefined;
      return row?.value ?? null;
    },
    readSnapshot(cachedRevision) {
      checkReady();
      const row = readSnapshotStatement.get(cachedRevision ?? -1) as { revision: number; value: string | null };
      return { revision: row.revision, raw: row.value ?? null };
    },
    readEventRefresh(cachedRevision) {
      checkReady();
      return readEventDelta.get(cachedRevision, cachedRevision) as { revision: number; raw: string } | undefined;
    },
    close() {
      if (closed) return;
      db.close();
      closed = true;
    },
  };
}

/**
 * Open an initialized WAL database while its writer is live. SQLite can
 * create WAL/SHM sidecars on a read-only connection when they're missing.
 * Require both before opening and during reads. The caller must keep the WAL
 * owner live through admission rather than race shutdown; filesystem probes
 * cannot synchronize with another process closing the writer.
 */
export function createReadOnlySqliteStateReader(root: string): SqliteStateReader {
  const dbPath = join(root, "state.db");
  const checkReady = () => {
    if (!existsSync(dbPath)) throw new Error(`M9R read-only SQLite state is not initialized at ${dbPath}; start the broker first.`);
    if (!existsSync(`${dbPath}-wal`) || !existsSync(`${dbPath}-shm`)) {
      throw new Error(`M9R read-only SQLite state is unavailable at ${dbPath}; wait for the broker to open its WAL files.`);
    }
  };
  checkReady();
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    checkReady();
    if (!isInitialized(db, join(root, "state.json"))) {
      throw new Error(`M9R read-only SQLite state is not initialized at ${dbPath}; wait for the broker to prepare its schema.`);
    }
    return prepareStateReads(db, checkReady);
  } catch (error) {
    db.close();
    throw error;
  }
}

export function createSqliteStateEngine(root: string, options: {
  busyTimeoutMs: number;
  validateLegacy?: (raw: string, path: string) => void;
}): SqliteStateEngine {
  const db = new DatabaseSync(join(root, "state.db"));
  const busyTimeoutMs = Math.max(0, Math.floor(options.busyTimeoutMs));
  let reader: SqliteStateReader;
  let writeStatement: ReturnType<DatabaseSync["prepare"]>;
  let bumpRevision: ReturnType<DatabaseSync["prepare"]>;
  let readLayout: ReturnType<DatabaseSync["prepare"]>;
  let enableReceiptLayout: ReturnType<DatabaseSync["prepare"]>;
  let upsertReceipt: ReturnType<DatabaseSync["prepare"]>;
  let deleteReceipt: ReturnType<DatabaseSync["prepare"]>;
  let enableTimingLayout: ReturnType<DatabaseSync["prepare"]>;
  let upsertTiming: ReturnType<DatabaseSync["prepare"]>;
  let deleteTiming: ReturnType<DatabaseSync["prepare"]>;
  let writeEvents: ReturnType<DatabaseSync["prepare"]>;
  let markBaseRevision: ReturnType<DatabaseSync["prepare"]>;
  try {
    db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
    const { page_size: pageSize } = db.prepare("PRAGMA page_size").get() as { page_size: number };
    db.exec(`PRAGMA wal_autocheckpoint = ${Math.ceil(WAL_CHECKPOINT_TARGET_BYTES / pageSize)}`);
    const statePath = join(root, "state.json");
    // Pollers opening an initialized WAL database should not compete for its write lock.
    if (!isInitialized(db, statePath)) {
      db.exec("BEGIN IMMEDIATE");
      try {
        db.exec("CREATE TABLE IF NOT EXISTS kv (id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
        db.exec("CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL)");
        db.exec("CREATE TABLE IF NOT EXISTS mutation_receipts (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
        db.exec("CREATE TABLE IF NOT EXISTS receipt_layout (id INTEGER PRIMARY KEY CHECK (id = 1))");
        db.exec("CREATE TABLE IF NOT EXISTS stage_timing (task_id TEXT PRIMARY KEY, value TEXT NOT NULL)");
        db.exec("CREATE TABLE IF NOT EXISTS timing_layout (id INTEGER PRIMARY KEY CHECK (id = 1))");
        db.exec("CREATE TABLE IF NOT EXISTS event_history (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL, base_revision INTEGER NOT NULL)");
        db.exec("INSERT OR IGNORE INTO meta (id, rev) VALUES (1, 0)");
        migrateLegacyStateJson(db, statePath, options.validateLegacy ?? ((raw) => JSON.parse(raw)));
        db.exec("COMMIT");
      } catch (error) {
        try { db.exec("ROLLBACK"); } catch { /* initialization failed before a transaction was active */ }
        throw error;
      }
    }
    reader = prepareStateReads(db);
    writeStatement = db.prepare("INSERT INTO kv (id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value");
    bumpRevision = db.prepare("UPDATE meta SET rev = rev + 1 WHERE id = 1");
    readLayout = db.prepare("SELECT EXISTS (SELECT 1 FROM receipt_layout) AS receipts, EXISTS (SELECT 1 FROM timing_layout) AS timing, EXISTS (SELECT 1 FROM event_history) AS events");
    enableReceiptLayout = db.prepare("INSERT OR IGNORE INTO receipt_layout (id) VALUES (1)");
    upsertReceipt = db.prepare("INSERT INTO mutation_receipts (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    deleteReceipt = db.prepare("DELETE FROM mutation_receipts WHERE key = ?");
    enableTimingLayout = db.prepare("INSERT INTO timing_layout (id) VALUES (1)");
    upsertTiming = db.prepare("INSERT INTO stage_timing (task_id, value) VALUES (?, ?) ON CONFLICT(task_id) DO UPDATE SET value = excluded.value");
    deleteTiming = db.prepare("DELETE FROM stage_timing WHERE task_id = ?");
    writeEvents = db.prepare("INSERT INTO event_history (id, value, base_revision) VALUES (1, ?, 0) ON CONFLICT(id) DO UPDATE SET value = excluded.value");
    markBaseRevision = db.prepare("UPDATE event_history SET base_revision = (SELECT rev FROM meta WHERE id = 1) WHERE id = 1");
  } catch (error) {
    db.close();
    throw error;
  }

  function finishTransaction<T>(fn: SqliteWrite<T>): T {
    let write: ReturnType<SqliteWrite<T>>;
    try {
      const layout = readLayout.get()!;
      write = fn(reader.revision(), reader.readRaw, {
        receipts: Boolean(layout.receipts), timing: Boolean(layout.timing), events: Boolean(layout.events),
      });
      const { nextRaw, receiptRows, timingRows, eventRaw } = write;
      if (nextRaw !== undefined) writeStatement.run(nextRaw);
      if (receiptRows) {
        if (!layout.receipts) enableReceiptLayout.run();
        for (const [key, value] of receiptRows) {
          if (value === null) deleteReceipt.run(key);
          else upsertReceipt.run(key, value);
        }
      }
      if (timingRows) {
        if (!layout.timing) enableTimingLayout.run();
        for (const [taskId, value] of timingRows) {
          if (value === null) deleteTiming.run(taskId);
          else upsertTiming.run(taskId, value);
        }
      }
      if (eventRaw !== undefined) writeEvents.run(eventRaw);
      const baseChanged = nextRaw !== undefined || Boolean(receiptRows?.size || timingRows?.size);
      if (baseChanged || eventRaw !== undefined) {
        bumpRevision.run();
        if (baseChanged) markBaseRevision.run();
      }
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* the failed transaction already released its lock */ }
      throw error;
    }
    write.afterCommit?.();
    return write.result;
  }

  function transact<T>(fn: SqliteWrite<T>): T {
    db.exec("BEGIN IMMEDIATE");
    return finishTransaction(fn);
  }

  async function transactAsync<T>(fn: SqliteWrite<T>): Promise<T> {
    const deadline = performance.now() + busyTimeoutMs;
    for (;;) {
      let retryDelay: number;
      // Keep SQLite's native busy handler out of the broker event loop.
      // There is no await while this connection's timeout is changed.
      db.exec("PRAGMA busy_timeout = 0");
      try {
        try {
          db.exec("BEGIN IMMEDIATE");
          retryDelay = 0;
        } catch (error) {
          const remaining = deadline - performance.now();
          if (!isSqliteBusy(error) || remaining <= 0) throw error;
          retryDelay = Math.min(10, remaining);
        }
        if (retryDelay === 0) return finishTransaction(fn);
      } finally {
        db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
      }
      // Only retry lock acquisition. The mutation callback must run once.
      await delay(retryDelay);
    }
  }

  return { ...reader, transact, transactAsync };
}
