/**
 * The interactive Windows desktop has one foreground window and one physical
 * input stream.  Background-capable actions may run concurrently, but any
 * action that must use the real foreground stream needs a single FIFO lease.
 *
 * This deliberately contains no Windows or provider logic. Keeping the
 * coordination primitive provider-neutral makes it usable by every stage and
 * keeps tests deterministic. A shared lock path may be supplied when several
 * provider workers need to serialize the one real OS foreground stream.
 */

import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { isProcessAlive } from "./process-liveness";

export interface ForegroundInputLeaseOptions {
  /** A shared M9R-owned directory used to coordinate separate worker processes. */
  lockPath?: string;
  /** Poll interval while another worker owns the shared lease. */
  pollMs?: number;
  /** Maximum age for a lock whose owner process no longer exists. */
  staleMs?: number;
  /** Injectable clock for deterministic recovery tests. */
  now?: () => number;
}

export interface ForegroundInputLease {
  run<T>(owner: string, signal: AbortSignal | undefined, operation: () => Promise<T>): Promise<T>;
}

/** Acquisition failed before the leased operation could begin. */
export class ForegroundInputLeaseError extends Error {
  readonly leaseState = "not-acquired" as const;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ForegroundInputLeaseError";
  }
}

interface PendingOperation {
  owner: string;
  signal?: AbortSignal;
  operation: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  cancelled: boolean;
  started: boolean;
  onAbort?: () => void;
}

function cancellationReason(signal: AbortSignal): unknown {
  return signal.reason ?? new Error("Foreground input lease wait was cancelled.");
}

type SharedOwner = { pid: number; token: string; owner: string; startedAt: number };

function isAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  // Windows can report EPERM/EACCES for a PID that has already exited (a timing
  // artifact of handle reuse, not proof of life). isProcessAlive() already falls
  // back to the OS process list in that case instead of assuming either answer.
  return isProcessAlive(pid);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

const RETRYABLE_REMOVAL_CODES = new Set(["EBUSY", "EPERM", "EACCES"]);

/**
 * rmSync with bounded retries for the Windows locks this file routinely races: AV
 * briefly holding a handle open inside a just-written directory, or another process
 * mid-delete of the same path. Returns whether the path is gone (or was already gone)
 * -- never throws, so a release that ultimately can't clear the filesystem still lets
 * the queue keep draining instead of escaping as an unhandled rejection.
 */
async function removeWithRetry(targetPath: string, recursive: boolean): Promise<boolean> {
  const attempts = process.platform === "win32" ? 8 : 1;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      rmSync(targetPath, { recursive, force: true });
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return true;
      if (!RETRYABLE_REMOVAL_CODES.has(code ?? "") || attempt === attempts) return false;
      await sleep(Math.min(200, 25 * attempt));
    }
  }
  return false;
}

function waitForRetry(signal: AbortSignal | undefined, delayMs: number): Promise<void> {
  signal?.throwIfAborted();
  return new Promise<void>((resolveWait, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolveWait();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancellationReason(signal!));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function readSharedOwner(path: string): SharedOwner | undefined {
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as Partial<SharedOwner>;
    if (!Number.isSafeInteger(value.pid) || (value.pid ?? 0) < 1 || typeof value.token !== "string" ||
        typeof value.owner !== "string" || typeof value.startedAt !== "number") return undefined;
    return value as SharedOwner;
  } catch {
    return undefined;
  }
}

/**
 * Reclaim a lock directory judged stale (dead owner, or old enough with a
 * corrupt/missing owner record). `expectedToken` is the token (if any) the
 * caller based that judgment on; re-reading it here narrows -- it cannot fully
 * close, since there is no cross-process atomic compare-and-delete available
 * -- the window in which a second process reaches the same conclusion just as
 * a third process reclaims and re-acquires the lock. If the owner on disk no
 * longer matches what we judged stale, or is alive again, this is a no-op and
 * the caller's loop simply re-evaluates current state on its next iteration.
 */
async function removeStaleSharedLock(lockPath: string, ownerPath: string, expectedToken: string | undefined): Promise<void> {
  const info = lstatSync(lockPath);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("Foreground lease path is not a managed directory; preserved for inspection.");
  const entries = readdirSync(lockPath);
  if (entries.some((entry) => entry !== "owner.json")) throw new Error("Foreground lease contains unexpected files; preserved for inspection.");
  const latest = readSharedOwner(ownerPath);
  if (latest?.token !== expectedToken) return;
  if (latest && isAlive(latest.pid)) return;
  await removeWithRetry(lockPath, true);
}

function boundedOption(value: number | undefined, fallback: number, minimum: number, maximum: number): number {
  return Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, Math.floor(value!))) : fallback;
}

async function acquireSharedLease(
  lockPath: string | undefined,
  owner: string,
  signal: AbortSignal | undefined,
  pollMs: number,
  staleMs: number,
  now: () => number,
): Promise<() => Promise<void>> {
  if (!lockPath) return async () => undefined;
  const lock = resolve(lockPath);
  const ownerPath = join(lock, "owner.json");
  const token = randomUUID();
  const record: SharedOwner = { pid: process.pid, token, owner: owner.slice(0, 128), startedAt: now() };
  // A live lock owner is correctly never stolen, but that previously had no
  // bound at all beyond an optional caller-supplied AbortSignal: a wedged
  // operation in a live broker process could block every physical-input
  // action indefinitely. Cap the wait so this always surfaces a clear error
  // instead of hanging forever when no caller deadline is in play. Every
  // retry path below -- live owner, corrupt/unresolved owner record, and
  // Windows delete-pending -- is bound by this same deadline.
  const acquireDeadline = now() + 20_000;

  while (true) {
    signal?.throwIfAborted();
    try {
      mkdirSync(lock);
      try {
        writeFileSync(ownerPath, JSON.stringify(record), { encoding: "utf8", mode: 0o600, flag: "wx" });
      } catch (error) {
        rmSync(lock, { recursive: true, force: true });
        throw error;
      }
      return async () => {
        const latest = readSharedOwner(ownerPath);
        if (latest?.token !== token) return;
        if (await removeWithRetry(lock, true)) return;
        // The whole directory wouldn't come down (e.g. Windows AV briefly
        // holding a handle open inside it just after it was written). Falling
        // back to deleting only the owner record is a narrower, more-likely-
        // to-succeed operation, and it is enough on its own: once owner.json
        // is gone, the next acquirer's readSharedOwner() sees no current
        // owner instead of treating this already-finished process as still
        // holding the lease forever.
        await removeWithRetry(ownerPath, false);
      };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") {
        const current = readSharedOwner(ownerPath);
        if (current && isAlive(current.pid)) {
          if (now() >= acquireDeadline) throw new Error("The foreground input lease is held by another live process and did not free up in time; no input was sent.");
          await waitForRetry(signal, pollMs);
          continue;
        }
        let ageMs = 0;
        try { ageMs = Math.max(0, now() - statSync(lock).mtimeMs); } catch { ageMs = staleMs; }
        // A dead PID can be reclaimed immediately. A partially written owner
        // record needs the age guard so a live owner is never stolen mid-write.
        if (current || ageMs >= staleMs) {
          await removeStaleSharedLock(lock, ownerPath, current?.token);
          continue;
        }
        // A persistently corrupt or just-created owner record that never
        // crosses the staleness threshold must not retry forever either --
        // bound it by the same deadline as a confirmed-live owner.
        if (now() >= acquireDeadline) throw new Error("The foreground input lease directory is present but unresolved (a corrupt or just-written owner record); it did not clear in time.");
        await waitForRetry(signal, pollMs);
        continue;
      }
      // Windows can report EPERM/EACCES/ENOENT for a path that is mid-deletion
      // (STATUS_DELETE_PENDING) an instant after another process released this
      // same lock -- a transient state that clears on its own almost
      // immediately. Retry instead of aborting the whole acquisition on what
      // is usually just a few milliseconds of overlap, still bounded by the
      // same deadline so a genuine permission problem cannot hang forever.
      const transientWindowsCreate = process.platform === "win32" && (code === "EPERM" || code === "EACCES" || code === "ENOENT");
      if (transientWindowsCreate) {
        if (now() >= acquireDeadline) throw new Error("The foreground input lease directory could not be created; it is stuck mid-deletion on Windows and did not clear in time.", { cause: error });
        await waitForRetry(signal, pollMs);
        continue;
      }
      throw error;
    }
  }
}

/** Create a FIFO lease for actions that can change OS focus. */
export function createForegroundInputLease(options: ForegroundInputLeaseOptions = {}): ForegroundInputLease {
  const pollMs = boundedOption(options.pollMs, 25, 1, 1_000);
  const staleMs = boundedOption(options.staleMs, 30_000, 1_000, 24 * 60 * 60 * 1_000);
  const now = options.now ?? (() => Date.now());
  const pending: PendingOperation[] = [];
  let running = false;
  // Marks "this async continuation is already running inside drain()'s turn
  // for this lease instance." If the operation itself calls run() again on
  // the same lease (nested foreground work), queueing it behind itself would
  // deadlock drain() forever awaiting an operation that is in turn awaiting a
  // pending-queue entry drain() can never reach. The shared file lease (if
  // any) and this in-process turn are both already held by the outer call, so
  // a reentrant call just runs directly instead of re-queuing.
  const reentrancy = new AsyncLocalStorage<true>();

  const pump = (): void => {
    if (running) return;
    running = true;
    void drain();
  };

  const drain = async (): Promise<void> => {
    try {
      while (pending.length > 0) {
        const item = pending.shift()!;
        if (item.cancelled) continue;
        item.started = true;
        if (item.onAbort && item.signal) item.signal.removeEventListener("abort", item.onAbort);
        if (item.signal?.aborted) {
          item.reject(cancellationReason(item.signal));
          continue;
        }
        if (process.env.M9R_DEBUG_FOREGROUND_LEASE) {
          console.error(`[foreground-lease] acquiring owner=${item.owner} at=${new Date(now()).toISOString()} queueDepthAfter=${pending.length}`);
        }
        let releaseSharedLease: (() => Promise<void>) | undefined;
        try {
          releaseSharedLease = await acquireSharedLease(options.lockPath, item.owner, item.signal, pollMs, staleMs, now);
        } catch (error) {
          if (process.env.M9R_DEBUG_FOREGROUND_LEASE) {
            console.error(`[foreground-lease] acquire FAILED owner=${item.owner} error=${error instanceof Error ? error.message : error}`);
          }
          item.reject(new ForegroundInputLeaseError("The foreground input lease could not be acquired; no input was sent.", { cause: error }));
          continue;
        }
        if (process.env.M9R_DEBUG_FOREGROUND_LEASE) {
          console.error(`[foreground-lease] acquired owner=${item.owner} at=${new Date(now()).toISOString()}; running operation`);
        }
        try { item.resolve(await reentrancy.run(true, () => item.operation())); }
        catch (error) { item.reject(error); }
        finally {
          if (process.env.M9R_DEBUG_FOREGROUND_LEASE) {
            console.error(`[foreground-lease] releasing owner=${item.owner} at=${new Date(now()).toISOString()}`);
          }
          // Release does filesystem work with its own internal retries, and
          // can still ultimately fail (sharing violation, permission error)
          // without throwing -- see removeWithRetry. This loop runs detached
          // from any caller via pump()'s `void drain()`, so a throw here would
          // escape as an unhandled rejection instead of just leaving the lock
          // held -- catch it defensively so the queue keeps draining either way.
          try { await releaseSharedLease!(); } catch { /* the lock remains held; it is reclaimed once stale */ }
        }
      }
    } finally {
      running = false;
      if (pending.length > 0) pump();
    }
  };

  return {
    run<T>(owner: string, signal: AbortSignal | undefined, operation: () => Promise<T>): Promise<T> {
      signal?.throwIfAborted();
      if (reentrancy.getStore()) return reentrancy.run(true, () => operation());
      return new Promise<T>((resolve, reject) => {
        const item: PendingOperation = {
          owner,
          signal,
          operation,
          resolve: (value) => resolve(value as T),
          reject,
          cancelled: false,
          started: false,
        };
        const onAbort = () => {
          if (item.started || item.cancelled) return;
          item.cancelled = true;
          const index = pending.indexOf(item);
          if (index >= 0) pending.splice(index, 1);
          reject(cancellationReason(signal!));
          pump();
        };
        item.onAbort = onAbort;
        if (signal) signal.addEventListener("abort", onAbort, { once: true });
        // Keep the owner on the queued record for local debugger inspection
        // without exposing it in provider-facing errors or telemetry.
        pending.push(item);
        if (process.env.M9R_DEBUG_FOREGROUND_LEASE) {
          console.error(`[foreground-lease] queued owner=${owner} at=${new Date(now()).toISOString()} queueDepth=${pending.length}`);
        }
        pump();
      });
    },
  };
}
