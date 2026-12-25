import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { redactSecrets } from "./inbox-core";
import { createLocalStore, prepareLocalStoreWorkerLayout, readCommittedLocalStoreState, type CommittedLocalStoreState, type LocalStore, type StoreState } from "./local-store";
import { isSqliteBusy, sqliteCommand } from "./local-store-sqlite";
import { isStoreWorkerMethod, LocalStoreWriteUncertainError, serializeWorkerError, type StoreStateEdit, type StoreWorkerReply, type StoreWorkerRequest } from "./local-store-worker-protocol";

export interface LocalStoreWorkerData {
  root: string;
  lockWaitMs: number;
  maxStateBytes?: number;
}

const CHUNK_TARGET_BYTES = 64 * 1024;

function acquireWorkerOwnership(root: string): () => void {
  mkdirSync(root, { recursive: true });
  // Retain the sidecar path after release so all workers always lock the same
  // file. SQLite holds the OS lock even with no stored data, and Windows
  // releases it when a worker exits unexpectedly. This guards other worker
  // instances. Legacy direct LocalStore writers don't acquire this lock.
  const lock = new DatabaseSync(join(root, "state-writer-lock.db"));
  try {
    lock.exec("PRAGMA busy_timeout = 0");
    lock.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    lock.close();
    if (isSqliteBusy(error)) throw new Error("Another LocalStore worker already owns this store root.", { cause: error });
    throw error;
  }
  return () => {
    try { lock.exec("ROLLBACK"); }
    finally { lock.close(); }
  };
}

const rowKey = (row: unknown): unknown => (row as { id?: unknown; key?: unknown } | null)?.id ?? (row as { key?: unknown } | null)?.key ?? row;

function* stateEdits(previous: StoreState | undefined, next: StoreState): Iterable<StoreStateEdit> {
  // Compare records on the storage thread. The reader keeps its previous
  // objects for unchanged rows and doesn't parse or clone the whole state.
  const before = previous as unknown as Record<string, unknown> | undefined;
  for (const [field, value] of Object.entries(next)) {
    const old = before && Object.hasOwn(before, field) ? before[field] : undefined;
    if (old === value) continue;
    if (Array.isArray(value)) {
      let prior = Array.isArray(old) ? old as unknown[] : undefined;
      if (prior) {
        // Dropping old rows shifts every later index. Name the dropped rows so the rest is not sent again.
        const kept = new Set(value.map(rowKey));
        const dropped = prior.flatMap((row, index) => kept.has(rowKey(row)) ? [] : [index]).reverse();
        for (const index of dropped) yield { field, kind: "remove", index };
        if (dropped.length) prior = prior.filter((row) => kept.has(rowKey(row)));
      }
      if (prior?.length !== value.length) yield { field, kind: "resize", length: value.length };
      for (let index = 0; index < value.length; index++) {
        if (sameValue(prior?.[index], value[index])) continue;
        yield { field, kind: "item", index, value: value[index] };
      }
    } else if (!sameValue(old, value)) {
      yield { field, kind: "set", value };
    }
  }
  for (const field of Object.keys(before ?? {})) {
    if (!Object.hasOwn(next, field)) yield { field, kind: "delete" };
  }
}

function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((item, index) => sameValue(item, right[index]));
  }
  const entries = Object.entries(left);
  const compare = right as Record<string, unknown>;
  return entries.length === Object.keys(compare).length
    && entries.every(([key, value]) => Object.hasOwn(compare, key) && sameValue(value, compare[key]));
}

function start(data: LocalStoreWorkerData): void {
  const port = parentPort;
  if (!port || isMainThread) throw new Error("LocalStore worker requires a parent thread.");
  const send = (message: StoreWorkerReply) => port.postMessage(message);
  let store: LocalStore;
  let releaseWorkerOwnership: (() => void) | undefined;
  let sentState: StoreState | undefined;
  let observedRevision: number | undefined;
  let continueState: { revision: number; resolve(): void } | undefined;
  let stopped = false;
  let commands = Promise.resolve();
  let publications = Promise.resolve();

  function closeWriter(): void {
    try { store?.close(); }
    finally {
      const release = releaseWorkerOwnership;
      releaseWorkerOwnership = undefined;
      release?.();
    }
  }

  function fail(error: unknown): void {
    if (stopped) return;
    stopped = true;
    try {
      send({ type: "fatal", error: serializeWorkerError(error) });
    } finally {
      try { closeWriter(); }
      finally { port!.close(); }
    }
  }

  function lostPublication(error: unknown): void {
    const reason = error instanceof Error ? error.message : String(error);
    fail(new LocalStoreWriteUncertainError(`The LocalStore worker lost its committed snapshot. Verify unacknowledged writes before retrying. ${reason}`));
  }

  function sendChunk(base: number | undefined, revision: number, edits: StoreStateEdit[]): Promise<void> {
    return new Promise((resolve) => {
      continueState = { revision, resolve };
      send({ type: "state-chunk", base, revision, edits });
    });
  }

  async function publish({ revision, state }: CommittedLocalStoreState, base: number | undefined): Promise<void> {
    // Wait until the broker has applied each chunk to an unpublished draft.
    // It can serve timers and read the previous committed state between chunks.
    let bytes = 0;
    let edits: StoreStateEdit[] = [];
    for (const edit of stateEdits(sentState, state)) {
      const size = Buffer.byteLength(JSON.stringify(edit));
      if (edits.length && bytes + size > CHUNK_TARGET_BYTES) {
        await sendChunk(base, revision, edits);
        edits = [];
        bytes = 0;
      }
      edits.push(edit);
      bytes += size;
    }
    if (edits.length) await sendChunk(base, revision, edits);
    send({ type: "state-commit", base, revision });
    sentState = state;
  }

  function schedulePublication(snapshot: CommittedLocalStoreState): void {
    if (stopped || snapshot.revision === observedRevision) return;
    // SQLite revisions can skip when CLI processes commit. stateEdits compares the entire
    // latest snapshot to sentState, so validate that exact base on the receiving side.
    const base = observedRevision;
    if (base !== undefined && snapshot.revision < base) {
      lostPublication(new Error("LocalStore revision moved backwards."));
      return;
    }
    observedRevision = snapshot.revision;
    publications = publications.then(() => publish(snapshot, base));
    void publications.catch(lostPublication);
  }

  async function run(request: Exclude<StoreWorkerRequest, { type: "continue-state" }>): Promise<void> {
    if (stopped) return;
    const trace = { committed: false, phase: "request", lockMs: 0, prepareMs: 0 };
    const started = performance.now();
    const method = request.type === "run" ? request.method : "close";
    let value: unknown;
    let failure: ReturnType<typeof serializeWorkerError> | undefined;
    try {
      if (request.type === "close") {
        await store.flushStageTiming();
      } else {
        if (!isStoreWorkerMethod(request.method)) throw new Error("Unknown LocalStore worker method.");
        // The typed caller supplies the argument tuple for this exact method.
        const execute = store[request.method] as (...args: unknown[]) => unknown;
        value = await sqliteCommand.run(trace, () => execute.apply(store, request.args));
      }
    } catch (error) {
      if (stopped) return;
      if (trace.committed || trace.phase === "commit-unknown") {
        error = new LocalStoreWriteUncertainError("The LocalStore operation failed after a possible commit. Verify before retrying.", { cause: error });
      }
      failure = { ...serializeWorkerError(error), method, phase: trace.phase };
    }
    const publishing = performance.now();
    let snapshot: CommittedLocalStoreState;
    try {
      snapshot = store[readCommittedLocalStoreState]();
      schedulePublication(snapshot);
      await publications;
    } finally {
      const end = performance.now();
      if (failure || end - request.sentAt >= 100) {
        const arg = request.type === "run" ? request.args[0] as Record<string, unknown> | undefined : undefined;
        const id = (v: unknown) => typeof v === "string" ? redactSecrets(v).slice(0, 128) : undefined;
        const cause = failure?.cause ?? failure;
        console.error("[store-command]", JSON.stringify({ id: request.id, method, ...trace,
          operationId: id(arg?.operationId), taskId: id(arg?.taskId), branchId: id(arg?.branchId), agentId: id(arg?.agentId),
          queueMs: started - request.sentAt, publishMs: end - publishing, totalMs: end - request.sentAt,
          message: cause && redactSecrets(cause.message).slice(0, 240),
          uncertain: failure?.name === "LocalStoreWriteUncertainError", name: cause?.name, code: cause?.code, errcode: cause?.errcode }));
      }
    }
    if (stopped) return;
    if (failure) return send({ type: "refused", id: request.id, error: failure });
    if (request.type === "close") closeWriter();
    send({ type: "result", id: request.id, revision: snapshot.revision, value });
    if (request.type === "close") {
      stopped = true;
      port!.close();
    }
  }

  try {
    releaseWorkerOwnership = acquireWorkerOwnership(data.root);
    store = createLocalStore(data.root, { lockWaitMs: data.lockWaitMs, maxStateBytes: data.maxStateBytes },
      { onCommitted: schedulePublication, onPublicationError: lostPublication });
    store[prepareLocalStoreWorkerLayout]();
    port.on("message", (message: StoreWorkerRequest) => {
      if (message.type === "continue-state") {
        if (continueState?.revision !== message.revision) {
          fail(new Error("LocalStore worker received a mismatched snapshot acknowledgement."));
          return;
        }
        const resume = continueState.resolve;
        continueState = undefined;
        resume();
        return;
      }
      commands = commands.then(() => run(message));
      void commands.catch(lostPublication);
    });
    schedulePublication(store[readCommittedLocalStoreState]());
    commands = publications.then(() => {
      if (!stopped) send({ type: "ready" });
    });
    void commands.catch(fail);
  } catch (error) {
    fail(error);
  }
}

start(workerData as LocalStoreWorkerData);
