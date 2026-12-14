import { setTimeout as delay } from "node:timers/promises";
import { isSqliteBusy } from "./local-store-sqlite";

const RECEIPT_WAIT_MS = 5_000;
const RETRY_MAX_MS = 1_000;

/**
 * Write the final receipt (settle or release) of an action that has already returned.
 *
 * A receipt left "running" refuses every later result for its task, and nothing else rewrites it while the
 * task is live, so a database lock that outlasts one store write must delay this write, never drop it. Only a
 * lock refusal is retried: it proves nothing was written. The action itself is never repeated. The caller
 * waits up to `waitMs`, then gets the lock error while the write keeps trying until it lands.
 */
export async function persistFinalReceipt<T>(write: () => Promise<T>, waitMs = RECEIPT_WAIT_MS): Promise<T> {
  let lockError: unknown;
  const landed = (async () => {
    for (let pause = 25; ; pause = Math.min(pause * 2, RETRY_MAX_MS)) {
      try { return await write(); }
      catch (error) {
        if (!isSqliteBusy(error)) throw error;
        lockError = error;
      }
      await delay(pause);
    }
  })();
  const waited = new AbortController();
  try {
    return await Promise.race([landed, delay(waitMs, undefined, { signal: waited.signal }).then(() => { throw lockError ?? new Error("The action receipt is still being written."); })]);
  } finally {
    waited.abort();
    landed.catch(() => undefined);
  }
}
