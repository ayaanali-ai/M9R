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
import { AsyncLocalStorage } from "node:async_hooks";
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// A database revision includes other connections. Only this command's transactions count.
export const sqliteCommand = new AsyncLocalStorage<{ phase: string; committed: boolean; lockMs: number; prepareMs: number }>();

// Whole-state commits append several MiB. Batch their checkpoints so the default 1,000-page threshold does not force
// one on almost every commit. 16 MiB, not the earlier 64: measured on a real 3 MB state, the larger batch made the
// slowest commits slower (404 ms vs 231 ms) and left a 70 MB log that never shrank.
export const WAL_CHECKPOINT_TARGET_BYTES = 16 * 1024 * 1024;

/** Fold an oversized log left by an earlier process back into the database. Never waits: a busy reader just postpones it to the next open. */
function truncateOversizedWal(db: DatabaseSync, walPath: string): void {
  let bytes = 0;
  try { bytes = statSync(walPath).size; } catch { return; }
  if (bytes <= WAL_CHECKPOINT_TARGET_BYTES) return;
  db.exec("PRAGMA busy_timeout = 0");
  try { db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get(); } catch { /* maintenance is optional; the log stays valid */ }
}

export function isSqliteBusy(error: unknown): boolean {
  return error instanceof Error && "errcode" in error
    && typeof error.errcode === "number" && (error.errcode & 0xff) === 5;
}

/** A committed document, already parsed. `raw` is set instead of `value` only for a base row that is not a JSON object, which is passed through unchanged. */
export type StoredState = { value: Record<string, unknown>; bytes: number; raw?: undefined } | { raw: string; bytes: number; value?: undefined };
type StoredPart = { kind: string; ord: number; value: string | null };

/** RFC 7396 merge, the rule timing rows were always joined with: null removes, objects merge, anything else replaces. */
function mergePatch(target: unknown, patch: unknown): unknown {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const merged: Record<string, unknown> = target && typeof target === "object" && !Array.isArray(target) ? { ...target as Record<string, unknown> } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete merged[key];
    else merged[key] = value && typeof value === "object" && !Array.isArray(value) ? mergePatch(merged[key], value) : value;
  }
  return merged;
}

function composeState(baseRaw: string, parts: readonly StoredPart[]): StoredState {
  let bytes = Buffer.byteLength(baseRaw, "utf8");
  let base: unknown;
  try { base = JSON.parse(baseRaw); } catch { return { raw: baseRaw, bytes }; }
  if (!base || typeof base !== "object" || Array.isArray(base)) return { raw: baseRaw, bytes };
  const value = base as Record<string, unknown>;
  const has = (kind: string) => parts.some((part) => part.kind === kind);
  if (has("task-layout")) {
    const rows = parts.filter((part) => part.kind === "task").sort((left, right) => left.ord - right.ord);
    value.version = 1;
    value.tasks = rows.map((row) => JSON.parse(row.value!) as unknown);
    bytes += rows.reduce((sum, row) => sum + Buffer.byteLength(row.value!), Math.max(0, rows.length - 1) - 2);
  }
  if (has("timing-layout") && Array.isArray(value.tasks)) {
    const timing = new Map(parts.filter((part) => part.kind.startsWith("timing:")).map((part) => [part.kind.slice("timing:".length), part.value!]));
    value.version = 1;
    value.tasks = value.tasks.map((task) => {
      const raw = task && typeof task === "object" ? timing.get(String((task as { id?: unknown }).id)) : undefined;
      if (raw === undefined) return task;
      bytes += Buffer.byteLength(raw, "utf8") - 1;
      return mergePatch(task, JSON.parse(raw));
    });
  }
  // Null markers make older readers reject detached operations instead of allowing replay.
  if (has("operation-layout")) for (const kind of operationKinds) {
    const rows = parts.filter(row => row.kind === kind).sort((a,b) => a.ord - b.ord);
    value.version = 1;
    value[kind] = rows.map(row => JSON.parse(row.value!));
    bytes += rows.reduce((sum,row) => sum + Buffer.byteLength(row.value!), Math.max(0, rows.length - 1) - 2);
  }
  if (has("receipt-layout")) {
    const receipts = parts.filter((part) => part.kind === "receipt").sort((left, right) => left.ord - right.ord).map((part) => part.value!);
    value.version = 1;
    value.mutationReceipts = receipts.map((raw) => JSON.parse(raw) as unknown);
    bytes += ',"mutationReceipts":[]'.length + Math.max(0, receipts.length - 1) + receipts.reduce((sum, raw) => sum + Buffer.byteLength(raw, "utf8"), 0);
  }
  const events = parts.find((part) => part.kind === "events");
  if (events) {
    value.version = 1;
    value.events = JSON.parse(events.value!) as unknown;
    bytes += ',"events":'.length + Buffer.byteLength(events.value!, "utf8");
  }
  return { value, bytes };
}

type DetachedRefresh = { revision: number; raw: string; stageOperations: string | null; computerOperations: string | null };
export interface SqliteStateReader {
  readSessionField(field: "identities" | "ownerConversationTurns"): string;
  /** The committed document, parsed once; null when the caller's cached revision is current or nothing was ever written. */
  readStored(cachedRevision?: number): { revision: number; stored: StoredState | null };
  /** Database-wide revision for the last committed snapshot. */
  revision(): number;
  /** Read the cache revision and, only when it changed, the payload in one statement snapshot. */
  readSnapshot(cachedRevision?: number): { revision: number; raw: string | null };
  readEventRefresh(cachedRevision: number): DetachedRefresh | undefined;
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

// Receipt writers replace changed rows. Shared frozen rows cost no JSON work under BEGIN IMMEDIATE.
export function receiptDelta(before: readonly { key: string }[], after: readonly { key: string }[], partitioned: boolean) {
  const remaining = new Map(before.map(row => [row.key, row]));
  if (!partitioned && (remaining.size !== before.length || before.some(row => typeof row.key !== "string" || !row.key))) {
    throw new Error("M9R local state has duplicate or missing mutation receipt keys. The original state was preserved.");
  }
  const receiptRows = new Map<string, string | null>();
  let byteDelta = Math.max(0, after.length - 1) - Math.max(0, before.length - 1); // array commas
  for (const row of after) {
    const prior = remaining.get(row.key);
    remaining.delete(row.key);
    if (partitioned && prior === row) continue;
    const value = JSON.stringify(row);
    const old = partitioned && prior ? JSON.stringify(prior) : "";
    if (value !== old) receiptRows.set(row.key, value);
    byteDelta += Buffer.byteLength(value) - Buffer.byteLength(old);
  }
  if (partitioned) for (const [key, row] of remaining) {
    receiptRows.set(key, null);
    byteDelta -= Buffer.byteLength(JSON.stringify(row));
  }
  return { receiptRows, byteDelta };
}

export const operationKinds = ["stageOperations", "computerOperations"] as const;
type SqliteLayout = { tasks: boolean; operations: boolean; receipts: boolean; timing: boolean; events: boolean };
type SqliteWrite<T> = (revision: number, readStored: () => StoredState | null, layout: SqliteLayout) => {
  nextRaw?: string;
  taskRows?: { rows: ReadonlyMap<string, string | null>; replace: boolean };
  operationRows?: Partial<Record<typeof operationKinds[number], ReadonlyMap<string, string | null>>>;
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
    "SELECT count(*) AS tables FROM sqlite_schema WHERE type = 'table' AND name IN ('kv', 'meta', 'mutation_receipts', 'receipt_layout', 'stage_timing', 'timing_layout', 'event_history', 'operation_receipts', 'operation_layout', 'task_rows', 'task_layout')",
  ).get() as { tables: number };
  return tables === 11 && Boolean(db.prepare("SELECT 1 FROM meta WHERE id = 1").get())
    && (!existsSync(statePath) || Boolean(db.prepare("SELECT 1 FROM kv WHERE id = 1").get()));
}

function prepareStateReads(db: DatabaseSync, checkReady = () => {}): SqliteStateReader {
  // Version 2 is the physical format. One statement reads every part in one snapshot, so base state
  // and receipts cannot disagree; composeState then rebuilds the version 1 document LocalStore expects.
  // Rebuilding it inside SQLite (json_set over json_group_array of json_patch) cost ~350 ms per read of a
  // 3 MB state, on the event loop of every process that shares the store, after every write by any of them.
  const readParts = db.prepare(`SELECT 'base' AS kind, meta.rev AS ord, CASE WHEN meta.rev = ?1 THEN NULL ELSE kv.value END AS value
      FROM meta LEFT JOIN kv ON kv.id = 1 WHERE meta.id = 1
    UNION ALL SELECT 'timing-layout', 0, NULL FROM timing_layout WHERE id = 1
    UNION ALL SELECT 'task-layout', 0, NULL FROM task_layout
    UNION ALL SELECT 'task', rowid, value FROM task_rows WHERE (SELECT rev FROM meta WHERE id = 1) IS NOT ?1
    UNION ALL SELECT 'operation-layout', 0, NULL FROM operation_layout
    UNION ALL SELECT kind, rowid, value FROM operation_receipts WHERE (SELECT rev FROM meta WHERE id = 1) IS NOT ?1
    UNION ALL SELECT 'receipt-layout', 0, NULL FROM receipt_layout WHERE id = 1
    UNION ALL SELECT 'timing:' || task_id, 0, value FROM stage_timing WHERE (SELECT rev FROM meta WHERE id = 1) IS NOT ?1
    UNION ALL SELECT 'receipt', rowid, value FROM mutation_receipts WHERE (SELECT rev FROM meta WHERE id = 1) IS NOT ?1
    UNION ALL SELECT 'events', 0, value FROM event_history WHERE id = 1 AND (SELECT rev FROM meta WHERE id = 1) IS NOT ?1`);
  const readStored = (cachedRevision?: number): { revision: number; stored: StoredState | null } => {
    const rows = readParts.all(cachedRevision ?? -1) as unknown as StoredPart[];
    const base = rows.find((row) => row.kind === "base")!;
    return { revision: base.ord, stored: base.value === null ? null : composeState(base.value, rows) };
  };
  const text = (stored: StoredState | null) => stored === null ? null : stored.raw ?? JSON.stringify(stored.value);
  const readRevision = db.prepare("SELECT rev FROM meta WHERE id = 1");
  const sessionField = db.prepare("SELECT json_extract(value, ?) AS data FROM kv WHERE id = 1");
  // Events and operations must come from the same WAL snapshot, including deletes.
  const readEventDelta = db.prepare(`SELECT meta.rev AS revision, event_history.value AS raw,
    ${operationKinds.map(kind => `CASE WHEN operation_layout.rev > ?1 THEN
      (SELECT '[' || coalesce(group_concat(value ORDER BY rowid),'') || ']' FROM operation_receipts WHERE kind='${kind}')
      END AS ${kind}`).join(",")}
    FROM meta JOIN event_history ON event_history.id=1 LEFT JOIN operation_layout ON operation_layout.id=1
    WHERE meta.id=1 AND meta.rev > ?1 AND event_history.base_revision <= ?1`);
  let closed = false;
  return {
    readSessionField(field) {
      checkReady();
      return (sessionField.get("$." + field) as { data: string | null } | undefined)?.data ?? "[]";
    },
    revision() {
      checkReady();
      return (readRevision.get() as { rev: number }).rev;
    },
    readStored(cachedRevision) {
      checkReady();
      return readStored(cachedRevision);
    },
    readRaw() {
      checkReady();
      return text(readStored().stored);
    },
    readSnapshot(cachedRevision) {
      checkReady();
      const { revision, stored } = readStored(cachedRevision);
      return { revision, raw: text(stored) };
    },
    readEventRefresh(cachedRevision) {
      checkReady();
      return readEventDelta.get(cachedRevision) as DetachedRefresh | undefined;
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
  let upsertTask: ReturnType<DatabaseSync["prepare"]>;
  let deleteTask: ReturnType<DatabaseSync["prepare"]>;
  let upsertOperation: ReturnType<DatabaseSync["prepare"]>;
  let deleteOperation: ReturnType<DatabaseSync["prepare"]>;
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
    db.exec(`PRAGMA journal_size_limit = ${WAL_CHECKPOINT_TARGET_BYTES}`);
    truncateOversizedWal(db, join(root, "state.db-wal"));
    db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
    const statePath = join(root, "state.json");
    // Pollers opening an initialized WAL database should not compete for its write lock.
    if (!isInitialized(db, statePath)) {
      db.exec("BEGIN IMMEDIATE");
      try {
        db.exec("CREATE TABLE IF NOT EXISTS kv (id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
        db.exec("CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL)");
        db.exec("CREATE TABLE IF NOT EXISTS task_rows (id TEXT PRIMARY KEY, value TEXT NOT NULL)");
        db.exec("CREATE TABLE IF NOT EXISTS task_layout (id INTEGER PRIMARY KEY CHECK (id = 1))");
        db.exec("CREATE TABLE IF NOT EXISTS operation_receipts (kind TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(kind,key))");
        db.exec("CREATE TABLE IF NOT EXISTS operation_layout (id INTEGER PRIMARY KEY CHECK(id=1), rev INTEGER NOT NULL)");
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
    upsertTask = db.prepare("INSERT INTO task_rows (id, value) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value");
    deleteTask = db.prepare("DELETE FROM task_rows WHERE id = ?");
    upsertOperation = db.prepare("INSERT INTO operation_receipts VALUES (?,?,?) ON CONFLICT(kind,key) DO UPDATE SET value=excluded.value");
    deleteOperation = db.prepare("DELETE FROM operation_receipts WHERE kind=? AND key=?");
    readLayout = db.prepare("SELECT EXISTS (SELECT 1 FROM task_layout) AS tasks, EXISTS (SELECT 1 FROM operation_layout) AS operations, EXISTS (SELECT 1 FROM receipt_layout) AS receipts, EXISTS (SELECT 1 FROM timing_layout) AS timing, EXISTS (SELECT 1 FROM event_history) AS events");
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
    const trace = sqliteCommand.getStore();
    if (trace) trace.phase = "prepare";
    const started = performance.now();
    let write: ReturnType<SqliteWrite<T>>;
    try {
      const layout = readLayout.get()!;
      write = fn(reader.revision(), () => reader.readStored().stored, {
        tasks: Boolean(layout.tasks), operations: Boolean(layout.operations), receipts: Boolean(layout.receipts), timing: Boolean(layout.timing), events: Boolean(layout.events),
      });
      const { nextRaw, taskRows, operationRows, receiptRows, timingRows, eventRaw } = write;
      if (trace) { trace.prepareMs += performance.now() - started; trace.phase = "write"; }
      if (nextRaw !== undefined) writeStatement.run(nextRaw);
      if (taskRows) {
        if (!layout.tasks) db.exec("INSERT INTO task_layout (id) VALUES (1)");
        if (taskRows.replace) db.exec("DELETE FROM task_rows");
        for (const [id, value] of taskRows.rows) {
          if (value === null) deleteTask.run(id);
          else upsertTask.run(id, value);
        }
      }
      if (operationRows) {
        db.exec("INSERT OR REPLACE INTO operation_layout SELECT 1,rev+1 FROM meta WHERE id=1");
        for (const kind of operationKinds) for (const [key,value] of operationRows[kind] ?? []) {
          if (value === null) deleteOperation.run(kind,key);
          else upsertOperation.run(kind,key,value);
        }
      }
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
      const baseChanged = nextRaw !== undefined || !!taskRows || Boolean(receiptRows?.size || timingRows?.size);
      const changed = baseChanged || !!operationRows || eventRaw !== undefined;
      if (changed) {
        bumpRevision.run();
        if (baseChanged) markBaseRevision.run();
      }
      if (trace && changed) trace.phase = "commit";
      db.exec("COMMIT");
      if (trace) {
        trace.committed ||= changed;
        trace.phase = "after-commit";
      }
    } catch (error) {
      if (trace?.phase === "prepare") trace.prepareMs += performance.now() - started;
      try { db.exec("ROLLBACK"); } catch {
        // A failed COMMIT with no provable rollback cannot be safely retried.
        if (trace?.phase === "commit") trace.phase = "commit-unknown";
      }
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
    const trace = sqliteCommand.getStore();
    if (trace) trace.phase = "begin";
    const started = performance.now();
    const deadline = started + busyTimeoutMs;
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
          if (!isSqliteBusy(error) || remaining <= 0) {
            if (trace) trace.lockMs += performance.now() - started;
            throw error;
          }
          retryDelay = Math.min(10, remaining);
        }
        if (retryDelay === 0) {
          if (trace) trace.lockMs += performance.now() - started;
          return finishTransaction(fn);
        }
      } finally {
        db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
      }
      // Only retry lock acquisition. The mutation callback must run once.
      await delay(retryDelay);
    }
  }

  return { ...reader, transact, transactAsync };
}
