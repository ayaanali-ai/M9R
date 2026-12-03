/**
 * B4: SQLite WAL storage engine for LocalStore. Production entry points select it through
 * M9R_STORAGE_ENGINE; tests and compatibility callers can still request the file engine explicitly.
 *
 * This replaces local-store.ts's whole directory-lock-and-rename commit protocol with SQLite's own
 * cross-process file locking (BEGIN IMMEDIATE acquires the write lock in a worker thread; busy_timeout
 * governs how long a contended acquire waits before throwing). WAL mode lets readState() keep reading
 * without blocking on a writer.
 *
 * Uses node:sqlite (built into Node 24, no native dependency to add to the bundled executable). It is
 * still marked experimental by Node itself; that is a property of the runtime, not of this file.
 */
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

// The CLI transpiles this module in isolation, and the SEA executable bundles it
// into a single file. The worker needs only Node builtins and ships with the module.
const writeWorkerSource = String.raw`
const { DatabaseSync } = require("node:sqlite");
const { parentPort, workerData } = require("node:worker_threads");
let db;

function closeTransaction() {
  if (!db) return;
  const connection = db;
  db = undefined;
  connection.close();
}

parentPort.on("message", ({ operation, namespace, nextRaw }) => {
  try {
    if (operation === "begin") {
      db = new DatabaseSync(workerData.dbPath);
      db.exec("PRAGMA busy_timeout = " + workerData.busyTimeoutMs);
      db.exec("PRAGMA synchronous = NORMAL");
      db.exec("BEGIN IMMEDIATE");
      const row = namespace === undefined
        ? db.prepare("SELECT value FROM kv WHERE id = 1").get()
        : db.prepare("SELECT value FROM namespaces WHERE name = ?").get(namespace);
      parentPort.postMessage({ raw: row?.value ?? null });
      return;
    }
    if (operation === "commit") {
      if (nextRaw !== undefined) {
        if (namespace === undefined) {
          db.prepare("INSERT INTO kv (id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value").run(nextRaw);
        } else {
          db.prepare("INSERT INTO namespaces (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value").run(namespace, nextRaw);
        }
      }
      db.exec("COMMIT");
    } else {
      db.exec("ROLLBACK");
    }
    closeTransaction();
    parentPort.postMessage({});
  } catch (error) {
    try { db?.exec("ROLLBACK"); } catch {}
    closeTransaction();
    parentPort.postMessage({ error: { message: error.message, code: error.code, errcode: error.errcode, errstr: error.errstr } });
  }
});
`;

type Mutation<T> = (currentRaw: string | null) => { nextRaw?: string; result: T };
type WriteRequest = {
  operation: "begin" | "commit" | "rollback";
  namespace?: string;
  nextRaw?: string;
};
type WriteResponse = { raw?: string | null; error?: { message: string; code?: string; errcode?: number; errstr?: string } };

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
  transactAsync<T>(fn: Mutation<T>): Promise<T>;
  /** A namespaced row sharing this database's transaction lock and durability settings. */
  readNamespace(namespace: string): string | null;
  transactNamespace<T>(namespace: string, fn: (currentRaw: string | null) => { nextRaw?: string; result: T }): T;
  transactNamespaceAsync<T>(namespace: string, fn: Mutation<T>): Promise<T>;
  close(): void;
  closeAndWait(): Promise<void>;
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
  db.prepare("INSERT OR IGNORE INTO kv (id, value) VALUES (1, ?)").run(legacy);
}

export function createSqliteStateEngine(root: string, options: { busyTimeoutMs: number; migrateLegacyState?: boolean }): SqliteStateEngine {
  const dbPath = join(root, "state.db");
  const busyTimeoutMs = Math.max(0, Math.floor(options.busyTimeoutMs));
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("CREATE TABLE IF NOT EXISTS kv (id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
  db.exec("CREATE TABLE IF NOT EXISTS namespaces (name TEXT PRIMARY KEY, value TEXT NOT NULL)");
  if (options.migrateLegacyState !== false) migrateLegacyStateJson(db, join(root, "state.json"));

  const selectStmt = db.prepare("SELECT value FROM kv WHERE id = 1");
  const upsertStmt = db.prepare("INSERT INTO kv (id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value");
  const selectNamespaceStmt = db.prepare("SELECT value FROM namespaces WHERE name = ?");
  const upsertNamespaceStmt = db.prepare("INSERT INTO namespaces (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value");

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

  function readNamespace(namespace: string): string | null {
    const row = selectNamespaceStmt.get(namespace) as { value: string } | undefined;
    return row?.value ?? null;
  }

  function transactNamespace<T>(namespace: string, fn: (currentRaw: string | null) => { nextRaw?: string; result: T }): T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const current = readNamespace(namespace);
      const { nextRaw, result } = fn(current);
      if (nextRaw !== undefined) upsertNamespaceStmt.run(namespace, nextRaw);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* the failed transaction already released its lock */ }
      throw error;
    }
  }

  let worker: Worker | undefined;
  let workerFailure: Error | undefined;
  let closed = false;
  let pending: { resolve: (response: WriteResponse) => void; reject: (error: Error) => void } | undefined;
  let writeTail = Promise.resolve();
  let closePromise: Promise<void> | undefined;

  function send(request: WriteRequest): Promise<WriteResponse> {
    if (workerFailure) return Promise.reject(workerFailure);
    if (!worker) {
      const writer = new Worker(writeWorkerSource, { eval: true, workerData: { dbPath, busyTimeoutMs }, execArgv: [] });
      worker = writer;
      const fail = (error: Error) => {
        workerFailure ??= error;
        pending?.reject(workerFailure);
        pending = undefined;
      };
      writer.on("error", fail);
      writer.on("exit", (code) => fail(new Error(`LocalStore SQLite writer exited with code ${code}`)));
      writer.on("message", (response: WriteResponse) => {
        const request = pending;
        pending = undefined;
        writer.unref();
        if (response.error) request?.reject(Object.assign(new Error(response.error.message), response.error));
        else request?.resolve(response);
      });
    }
    const writer = worker;
    return new Promise((resolve, reject) => {
      pending = { resolve, reject };
      writer.ref();
      try { writer.postMessage(request); }
      catch (error) {
        pending = undefined;
        workerFailure = error instanceof Error ? error : new Error(String(error));
        void writer.terminate();
        reject(workerFailure);
      }
    });
  }

  function enqueueWrite<T>(fn: Mutation<T>, namespace?: string): Promise<T> {
    if (closed) return Promise.reject(new Error("The LocalStore SQLite database is closed."));
    const write = writeTail.then(async () => {
      const { raw } = await send({ operation: "begin", namespace });
      let mutation: ReturnType<Mutation<T>>;
      try {
        mutation = fn(raw ?? null);
      } catch (error) {
        await send({ operation: "rollback" }).catch(() => {});
        throw error;
      }
      await send({ operation: "commit", namespace, nextRaw: mutation.nextRaw });
      return mutation.result;
    });
    writeTail = write.then(() => {}, () => {});
    return write;
  }

  function close(): void {
    if (closed) return;
    closed = true;
    try { db.close(); } catch { /* already closed */ }
    closePromise = writeTail.then(async () => {
      if (worker) await worker.terminate();
    });
    void closePromise.catch(() => {});
  }

  async function closeAndWait(): Promise<void> {
    close();
    await closePromise;
  }

  return {
    readRaw, transact, readNamespace, transactNamespace, close, closeAndWait,
    transactAsync: (fn) => enqueueWrite(fn),
    transactNamespaceAsync: (namespace, fn) => enqueueWrite(fn, namespace),
  };
}
