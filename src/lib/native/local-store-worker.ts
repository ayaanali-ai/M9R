import { Worker } from "node:worker_threads";
import { createLocalStore, freezeSnapshot, validStageTimingInput, type CommittedLocalStoreState, type LocalStore, type StoreState } from "./local-store";
import { deserializeWorkerError, isStoreWorkerMethod, LocalStoreWriteUncertainError, type StoreStateEdit, type StoreWorkerReply, type StoreWorkerRequest } from "./local-store-worker-protocol";
import type { LocalStoreWorkerData } from "./local-store-worker-entry";
import type { StageTimingEvent } from "./inbox-core";

const MAX_PENDING = 256;
const STARTUP_TIMEOUT_MS = 30_000;

export type WorkerLocalStore = Omit<LocalStore, "close"> & { close(): Promise<void> };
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
  } else {
    freezeSnapshot(edit.value);
    array[edit.index] = edit.value;
  }
}

/**
 * Owns one LocalStore writer and serves synchronous reads from a committed
 * in-memory snapshot. The runtime must route all other writers to this owner
 * before using this facade on a shared store root.
 */
export async function createWorkerLocalStore(root: string, options: {
  /** A self-contained CommonJS entry built into the broker bundle. */
  workerSource: string;
  lockWaitMs?: number;
  maxStateBytes?: number;
}): Promise<WorkerLocalStore> {
  const workerData: LocalStoreWorkerData = { root, lockWaitMs: options.lockWaitMs ?? 400, maxStateBytes: options.maxStateBytes };
  const worker = new Worker(options.workerSource, { eval: true, workerData, execArgv: [],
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
  let mirror: LocalStore | undefined;
  let closing: Promise<void> | undefined;
  let closeId: number | undefined;
  let closeAcknowledged = false;

  function fail(error: unknown): void {
    if (failed) return;
    const reason = error instanceof Error ? error : new Error(String(error));
    failed = pending.size > 0 && !(reason instanceof LocalStoreWriteUncertainError)
      ? new LocalStoreWriteUncertainError(`LocalStore worker failed. Verify unacknowledged writes before retrying. ${reason.message}`, { cause: reason })
      : reason;
    committed = undefined;
    draft = undefined;
    ready.reject(failed);
    for (const request of pending.values()) request.reject(failed);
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
        // `committed` to diff against, and `mirror` itself does not exist yet at that point.
        const previous = committed;
        committed = { revision: message.revision, state };
        draft = undefined;
        if (previous && mirror) mirror.lifecycleEvents.publishCommitted(previous.state.tasks, state.tasks);
      } else if (message.type === "ready") {
        if (!committed || draft) throw new Error("The LocalStore worker marked an incomplete snapshot ready.");
        ready.resolve();
      } else {
        const request = pending.get(message.id);
        if (!request) throw new Error("The LocalStore worker sent an unexpected response.");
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
      pending.set(id, { resolve, reject });
      try { worker.postMessage({ ...command, id } satisfies StoreWorkerRequest); }
      catch (error) {
        pending.delete(id);
        reject(error);
      }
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
  mirror = createLocalStore(root, {}, { readCommitted: () => {
    if (failed) throw failed;
    if (!committed) throw new Error("The LocalStore worker is closed.");
    return committed;
  } });
  const recordStageTiming = (taskId: string, event: StageTimingEvent): boolean => {
    if (failed || closeId !== undefined || pending.size >= MAX_PENDING || !validStageTimingInput(taskId, event)) return false;
    // This API stays synchronous. The worker journals accepted timing in the
    // same message order as normal mutations and explicit timing flushes.
    void send({ type: "run", method: "recordStageTiming", args: [taskId, event] }).catch(() => undefined);
    return true;
  };
  return new Proxy(mirror as WorkerLocalStore, {
    get(target, key, receiver) {
      if (key === "close") return close;
      if (key === "recordStageTiming") return recordStageTiming;
      if (isStoreWorkerMethod(key)) return (...args: unknown[]) => send({ type: "run", method: key, args });
      return Reflect.get(target, key, receiver);
    },
  });
}
