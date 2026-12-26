import { Worker } from "node:worker_threads";
import { createLocalStore, freezeSnapshot, SQLITE_WAIT_MS, validStageTimingInput, type CommittedLocalStoreState, type LocalStore, type StoreState } from "./local-store";
import { deserializeWorkerError, isStoreWorkerMethod, LocalStoreWriteUncertainError, type StoreStateEdit, type StoreWorkerReply, type StoreWorkerRequest } from "./local-store-worker-protocol";
import type { LocalStoreWorkerData } from "./local-store-worker-entry";
import type { StageTimingEvent } from "./inbox-core";

const MAX_PENDING = 256;
const STARTUP_TIMEOUT_MS = 30_000;

export type WorkerLocalStore = Omit<LocalStore, "close"> & {
  close(): Promise<void>;
  workerStatus(): "ready" | "recovering" | "unavailable" | "closing";
};
type Pending = { resolve(value: unknown): void; reject(error: Error): void };
type Draft = { revision: number; fields: Record<string, unknown>; arrays: Map<string, unknown[]> };
type Command =
  | { type: "run"; method: Extract<StoreWorkerRequest, { type: "run" }>["method"]; args: unknown[] }
  | { type: "close" };

function applyEdit(draft: Draft, edit: StoreStateEdit): void {
  if (edit.kind === "delete") {
    delete draft.fields[edit.field];
    return;
  }
  if (edit.kind === "set") {
    freezeSnapshot(edit.value);
    draft.fields[edit.field] = edit.value;
    return;
  }
  let array = draft.arrays.get(edit.field);
  if (!array) {
    const old = draft.fields[edit.field];
    array = Array.isArray(old) ? old.slice() : [];
    draft.fields[edit.field] = array;
    draft.arrays.set(edit.field, array);
  }
  if (edit.kind === "resize") {
    array.length = edit.length;
  } else if (edit.kind === "remove") {
    array.splice(edit.index, 1);
  } else {
    freezeSnapshot(edit.value);
    array[edit.index] = edit.value;
  }
}

/** Keep the broker's read facade and subscriptions stable across writer failures. */
export async function createWorkerLocalStore(root: string, options: {
  /** A self-contained CommonJS entry built into the broker bundle. */
  workerSource: string;
  lockWaitMs?: number;
  maxStateBytes?: number;
  responseTimeoutMs?: number;
}): Promise<WorkerLocalStore> {
  const workerData: LocalStoreWorkerData = { root, lockWaitMs: options.lockWaitMs ?? SQLITE_WAIT_MS, maxStateBytes: options.maxStateBytes };
  let writer: Awaited<ReturnType<typeof openWriter>>;
  let recovery: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  let retryAfter = 0;
  const mirror = createLocalStore(root, {}, { readCommitted() {
    if (writer.failure) { recover(); throw writer.failure; }
    if (!writer.snapshot) throw new Error("The LocalStore worker is closed.");
    return writer.snapshot;
  } });
  const connect = (floor = 0) => openWriter(options.workerSource, workerData, mirror, recover, floor, options.responseTimeoutMs);

  async function replace() {
    // No second owner, no resubmission of unacknowledged commands, no stale reads.
    await writer.exited;
    if (closing) return;
    const previous = writer.snapshot!;
    const next = await connect(previous.revision);
    if (closing) return next.close();
    writer = next;
    mirror.lifecycleEvents.publishCommitted(previous.state.tasks, next.snapshot!.state.tasks);
    console.error("[store-worker] restored committed revision", next.snapshot!.revision);
  }
  function recover() {
    if (!writer?.failure || closing || recovery || performance.now() < retryAfter) return;
    recovery = replace().catch((error: unknown) => {
      // Retry only on later demand. A persistent lock must not cause a respawn loop.
      retryAfter = performance.now() + 1000;
      console.error("[store-worker] recovery refused", error instanceof Error ? error.name : "Error");
    }).finally(() => { recovery = undefined; });
  }
  writer = await connect();
  return new Proxy(mirror as WorkerLocalStore, {
    get(target, key, receiver) {
      if (key === "close") return () => closing ??= Promise.all([writer.close(), recovery]).then(() => undefined);
      if (key === "workerStatus") return () => closing ? "closing" : !writer.failure ? "ready" : recovery ? "recovering" : "unavailable";
      if (key === "recordStageTiming") return (taskId: string, event: StageTimingEvent) => {
        if (writer.failure) recover();
        return writer.recordStageTiming(taskId, event);
      };
      if (isStoreWorkerMethod(key)) return (...args: unknown[]) => {
        if (writer.failure) recover();
        return writer.send({ type: "run", method: key, args });
      };
      return Reflect.get(target, key, receiver);
    },
  });
}

async function openWriter(source: string, workerData: LocalStoreWorkerData, mirror: LocalStore,
  onFailure: () => void, floor: number, responseTimeoutMs = STARTUP_TIMEOUT_MS) {
  const worker = new Worker(source, { eval: true, workerData, execArgv: [],
    // Reclaim transaction scratch objects frequently without capping the durable mirror.
    resourceLimits: { maxYoungGenerationSizeMb: 8 },
  });
  const ready = Promise.withResolvers<void>();
  const exited = Promise.withResolvers<void>();
  const pending = new Map<number, Pending>();
  let nextId = 0;
  let committed: CommittedLocalStoreState | undefined;
  let draft: Draft | undefined;
  let failed: Error | undefined;
  let responseTimer: NodeJS.Timeout | undefined;
  let closing: Promise<void> | undefined;
  let closeId: number | undefined;
  let closeAcknowledged = false;

  function fail(error: unknown): void {
    if (failed) return;
    const reason = error instanceof Error ? error : new Error(String(error));
    failed = pending.size > 0 && !(reason instanceof LocalStoreWriteUncertainError)
      ? new LocalStoreWriteUncertainError(`LocalStore worker failed. Verify unacknowledged writes before retrying. ${reason.message}`, { cause: reason })
      : reason;
    clearTimeout(responseTimer);
    draft = undefined;
    ready.reject(failed);
    for (const request of pending.values()) request.reject(failed);
    // An idle replacement may itself exit. Only outstanding work warrants
    // eager recovery, otherwise wait for demand on the stable facade.
    if (pending.size) onFailure();
    pending.clear();
    void worker.terminate().catch(() => undefined);
  }

  function ensureNextRevision(revision: number, base: number | undefined): void {
    if (!Number.isSafeInteger(revision) || revision < 0
      || base !== committed?.revision || committed && revision <= committed.revision
      || draft && draft.revision !== revision) {
      throw new Error("LocalStore worker sent a missing or out-of-order committed revision.");
    }
  }

  function newDraft(revision: number): Draft {
    return { revision, fields: Object.assign(Object.create(null) as Record<string, unknown>, committed?.state), arrays: new Map() };
  }

  const startupTimer = setTimeout(() => fail(new Error("The LocalStore worker did not initialize in time.")), STARTUP_TIMEOUT_MS);
  startupTimer.unref();
  worker.on("message", (message: StoreWorkerReply) => {
    if (failed) return;
    try {
      if (message.type === "fatal") {
        fail(deserializeWorkerError(message.error));
      } else if (message.type === "state-chunk") {
        ensureNextRevision(message.revision, message.base);
        draft ??= newDraft(message.revision);
        for (const edit of message.edits) applyEdit(draft, edit);
        // Yield to the broker's I/O before asking for another batch.
        setImmediate(() => {
          if (failed) return;
          try { worker.postMessage({ type: "continue-state", revision: message.revision } satisfies StoreWorkerRequest); }
          catch (error) { fail(error); }
        });
      } else if (message.type === "state-commit") {
        ensureNextRevision(message.revision, message.base);
        draft ??= newDraft(message.revision);
        if (draft.fields.version !== 1) throw new Error("The LocalStore worker sent an invalid snapshot.");
        const state = draft.fields as unknown as StoreState;
        freezeSnapshot(state);
        // Install the committed snapshot into this broker-side mirror BEFORE any "result" message for
        // the write that produced it can be processed (those arrive as later worker messages, so they
        // are necessarily read after this handler returns). Publishing here, synchronously, is what
        // makes a subscriber's view always current by the time the writer's own promise resolves --
        // the production-topology constraint from the 2026-12-08 audit §6/§7. The very first
        // state-commit is this mirror's startup baseline, not a transition: there is no prior
        // `committed` to diff against.
        const previous = committed;
        committed = { revision: message.revision, state };
        draft = undefined;
        if (previous) mirror.lifecycleEvents.publishCommitted(previous.state.tasks, state.tasks);
      } else if (message.type === "ready") {
        if (!committed || draft || committed.revision < floor) throw new Error("The LocalStore worker returned an incomplete or regressed snapshot.");
        ready.resolve();
      } else {
        const request = pending.get(message.id);
        if (!request || pending.keys().next().value !== message.id) throw new Error("The LocalStore worker sent an out-of-order response.");
        if (pending.size === 1) clearTimeout(responseTimer);
        else responseTimer?.refresh();
        if (message.type === "result") {
          if (!committed || committed.revision < message.revision) {
            throw new Error("The LocalStore worker acknowledged a write before its committed revision.");
          }
          if (message.id === closeId) closeAcknowledged = true;
          pending.delete(message.id);
          request.resolve(message.value);
        } else {
          pending.delete(message.id);
          request.reject(deserializeWorkerError(message.error));
        }
      }
    } catch (error) {
      fail(error);
    }
  });
  worker.on("error", fail);
  worker.on("messageerror", fail);
  worker.on("exit", (code) => {
    if (!closeAcknowledged) fail(new Error(`LocalStore worker exited (${code}).`));
    exited.resolve();
  });

  function send(command: Command): Promise<unknown> {
    if (failed) return Promise.reject(failed);
    if (command.type === "run" && (closeId !== undefined || pending.size >= MAX_PENDING)) {
      return Promise.reject(new Error(closeId === undefined ? "The LocalStore worker queue is full." : "The LocalStore worker is closing."));
    }
    const id = ++nextId;
    if (command.type === "close") closeId = id;
    return new Promise((resolve, reject) => {
      try { worker.postMessage({ ...command, id, sentAt: performance.now() } satisfies StoreWorkerRequest); }
      catch (error) { reject(error); return; }
      pending.set(id, { resolve, reject });
      if (pending.size === 1) responseTimer = setTimeout(() => fail(new Error("LocalStore reply timed out.")), responseTimeoutMs).unref();
    });
  }

  function close(): Promise<void> {
    closing ??= (async () => {
      if (!failed) {
        try { await send({ type: "close" }); }
        catch (error) { fail(error); throw error; }
      }
    })().finally(async () => {
      await exited.promise;
      committed = undefined;
    });
    return closing;
  }

  try { await ready.promise; }
  catch (error) {
    await exited.promise;
    throw error;
  } finally {
    clearTimeout(startupTimer);
  }
  const recordStageTiming = (taskId: string, event: StageTimingEvent): boolean => {
    if (failed || closeId !== undefined || pending.size >= MAX_PENDING || !validStageTimingInput(taskId, event)) return false;
    // This API stays synchronous. The worker journals accepted timing in the
    // same message order as normal mutations and explicit timing flushes.
    void send({ type: "run", method: "recordStageTiming", args: [taskId, event] }).catch(() => undefined);
    return true;
  };
  return { send, close, recordStageTiming, exited: exited.promise,
    get failure() { return failed; }, get snapshot() { return committed; } };
}
