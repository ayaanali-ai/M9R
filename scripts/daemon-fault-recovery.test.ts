// Gate (Section 3A-1): fault-injection recovery for the long-lived broker's shared primitives. Each test injects the
// exact transient fault that used to latch a one-way brick, clears it, and proves the NEXT operation succeeds in the
// same process -- no daemon restart. Faults are real: patched node:fs calls and a competing SQLite write lock.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, rmSync as removePath, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createForegroundInputLease, ForegroundInputLeaseError } from "@/lib/native/foreground-input-lease";
import { createLocalStore as createLocalStoreBase } from "@/lib/native/local-store";
import { createMultiplayerDispatchFence, desktopWindowMutationTarget } from "@/lib/native/multiplayer-dispatch-fence";

const nodeFs = createRequire(import.meta.url)("node:fs") as typeof import("node:fs");

type FsRules = {
  rmSync?: (path: string) => string | undefined;
  renameSync?: (from: string, to: string) => string | undefined;
  mkdirSync?: (path: string) => string | undefined;
};

/** Make selected node:fs calls throw a coded error (return the code to throw it), including for ESM named imports. */
function injectFsFaults(rules: FsRules): () => void {
  const originals = { rmSync: nodeFs.rmSync, renameSync: nodeFs.renameSync, mkdirSync: nodeFs.mkdirSync };
  const fail = (code: string) => Object.assign(new Error(`${code}: injected transient fault`), { code });
  const patched = nodeFs as unknown as Record<string, (...args: unknown[]) => unknown>;
  patched.rmSync = (...args: unknown[]) => { const code = rules.rmSync?.(String(args[0])); if (code) throw fail(code); return (originals.rmSync as (...a: unknown[]) => unknown)(...args); };
  patched.renameSync = (...args: unknown[]) => { const code = rules.renameSync?.(String(args[0]), String(args[1])); if (code) throw fail(code); return (originals.renameSync as (...a: unknown[]) => unknown)(...args); };
  patched.mkdirSync = (...args: unknown[]) => { const code = rules.mkdirSync?.(String(args[0])); if (code) throw fail(code); return (originals.mkdirSync as (...a: unknown[]) => unknown)(...args); };
  syncBuiltinESMExports();
  return () => { Object.assign(patched, originals); syncBuiltinESMExports(); };
}

const DEAD_PID = 999_999_999;

test("lease: a release that can neither delete nor rename leaves debris the next acquisition reclaims, not a permanent own-pid wedge", { timeout: 30_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-fault-lease-release-"));
  const lockPath = join(root, "lock");
  let broken = true;
  const restore = injectFsFaults({
    rmSync: (path) => broken && path.startsWith(root) && path.includes("lock") ? "EBUSY" : undefined,
    renameSync: (from) => broken && from.startsWith(root) ? "EPERM" : undefined,
  });
  try {
    const first = createForegroundInputLease({ lockPath, pollMs: 5, staleMs: 60_000 });
    assert.equal(await first.run("first", undefined, async () => "one"), "one");
    // run() resolves before the release in drain()'s finally block has finished; let every one of its retries run (and
    // fail) while the fault is still injected, otherwise the fault is cleared mid-release and nothing is tested.
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    assert.ok(existsSync(join(lockPath, "owner.json")), "precondition: the faulty release really left its owner record behind");
    broken = false; // the transient fault clears; the broker is NOT restarted
    let fakeNow = 0;
    const second = createForegroundInputLease({ lockPath, pollMs: 5, staleMs: 60_000, now: () => fakeNow });
    const advance = setInterval(() => { fakeNow += 5_000; }, 1); // a wedge must hit the 20 s acquire deadline within the test
    try {
      assert.equal(await second.run("second", undefined, async () => "two"), "two");
    } finally { clearInterval(advance); }
  } finally {
    restore();
    removePath(root, { recursive: true, force: true });
  }
});

test("lease: a stale lock is reclaimed by an atomic rename even while recursive delete is blocked", { timeout: 20_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-fault-lease-stale-"));
  const lockPath = join(root, "lock");
  mkdirSync(lockPath);
  writeFileSync(join(lockPath, "owner.json"), JSON.stringify({ pid: DEAD_PID, token: "ghost-token", owner: "ghost", startedAt: Date.now() }));
  const renamedTo: string[] = [];
  const restore = injectFsFaults({
    rmSync: (path) => path.startsWith(root) ? "EBUSY" : undefined,
    renameSync: (_from, to) => { renamedTo.push(to); return undefined; },
  });
  try {
    const lease = createForegroundInputLease({ lockPath, pollMs: 5, staleMs: 60_000 });
    assert.equal(await lease.run("agent", AbortSignal.timeout(4_000), async () => "reclaimed"), "reclaimed");
    assert.ok(renamedTo.some((target) => /\.gone-/.test(target)), "the stale directory was taken out of service by a rename to a unique graveyard name");
  } finally {
    restore();
    removePath(root, { recursive: true, force: true });
  }
});

test("lease: a reclaim that stays blocked still surfaces a bounded error instead of spinning forever", { timeout: 20_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-fault-lease-blocked-"));
  const lockPath = join(root, "lock");
  mkdirSync(lockPath);
  writeFileSync(join(lockPath, "owner.json"), JSON.stringify({ pid: DEAD_PID, token: "ghost-token", owner: "ghost", startedAt: Date.now() }));
  const restore = injectFsFaults({
    rmSync: (path) => path.startsWith(root) ? "EBUSY" : undefined,
    renameSync: (from) => from.startsWith(root) ? "EPERM" : undefined,
  });
  let fakeNow = 0;
  const advance = setInterval(() => { fakeNow += 5_000; }, 1);
  try {
    const lease = createForegroundInputLease({ lockPath, pollMs: 1, staleMs: 60_000, now: () => fakeNow });
    await assert.rejects(lease.run("agent", AbortSignal.timeout(6_000), async () => "unreachable"), (error: unknown) =>
      error instanceof ForegroundInputLeaseError && /did not clear in time/.test(String((error.cause as Error | undefined)?.message)));
  } finally {
    clearInterval(advance);
    restore();
    removePath(root, { recursive: true, force: true });
  }
});

test("lease: Windows delete-pending (EPERM) on mkdir is retried, not fatal", { timeout: 20_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-fault-lease-mkdir-"));
  const lockPath = join(root, "lock");
  let refusals = 2;
  const restore = injectFsFaults({ mkdirSync: (path) => path === lockPath && refusals-- > 0 && process.platform === "win32" ? "EPERM" : undefined });
  try {
    const lease = createForegroundInputLease({ lockPath, pollMs: 5, staleMs: 60_000 });
    assert.equal(await lease.run("agent", AbortSignal.timeout(5_000), async () => "acquired"), "acquired");
  } finally {
    restore();
    removePath(root, { recursive: true, force: true });
  }
});

test("lease: a second lease instance on the same path, entered from inside a leased operation, re-enters instead of waiting on itself", { timeout: 20_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-fault-lease-reenter-"));
  const lockPath = join(root, "lock");
  let fakeNow = 0;
  const advance = setInterval(() => { fakeNow += 5_000; }, 1);
  try {
    const outer = createForegroundInputLease({ lockPath, pollMs: 1, staleMs: 60_000, now: () => fakeNow });
    const inner = createForegroundInputLease({ lockPath, pollMs: 1, staleMs: 60_000, now: () => fakeNow });
    const result = await outer.run("outer", undefined, async () => `outer+${await inner.run("inner", undefined, async () => "inner")}`);
    assert.equal(result, "outer+inner");
    assert.equal(existsSync(lockPath), false, "the lock is fully released afterwards");
  } finally {
    clearInterval(advance);
    removePath(root, { recursive: true, force: true });
  }
});

// ---- multiplayer-dispatch-fence -------------------------------------------------------------------------------------

const stores: Array<ReturnType<typeof createLocalStoreBase>> = [];
function openStore(root: string, deps?: Parameters<typeof createLocalStoreBase>[1]) {
  const store = createLocalStoreBase(root, deps);
  stores.push(store);
  return store;
}
function cleanupStores(root: string) {
  for (const store of stores.splice(0)) store.close();
  removePath(root, { recursive: true, force: true });
}
const beginInput = (operationId: string, target = desktopWindowMutationTarget({ pid: 321, windowId: "123" })) =>
  ({ agent: "codex", provider: "codex", sessionId: "codex-test", operationId, target });

test("fence: a transient SQLITE_BUSY refuses the claim and the next operation succeeds with no stuck store error", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-fault-fence-claim-"));
  const store = openStore(root, { lockWaitMs: 0 });
  const competing = new DatabaseSync(join(root, "state.db"));
  const fence = createMultiplayerDispatchFence({ store });
  try {
    competing.exec("BEGIN IMMEDIATE");
    const refused = await fence.begin(beginInput("claim-while-busy"));
    assert.ok(!refused.ok && refused.code === "receipt-store-unavailable", "the busy claim is refused, not dispatched");
    competing.exec("ROLLBACK"); // fault cleared
    const next = await fence.begin(beginInput("claim-after-busy"));
    assert.equal(next.ok, true, "the very next operation is accepted: no storeError latch");
    if (next.ok && !next.duplicate) await next.transaction.release("test finished before input");
  } finally {
    competing.close();
    cleanupStores(root);
  }
});

test("fence: a transient SQLITE_BUSY while recording a terminal receipt is not durable but does not stop other surfaces", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-fault-fence-record-"));
  const store = openStore(root, { lockWaitMs: 0 });
  const competing = new DatabaseSync(join(root, "state.db"));
  const fence = createMultiplayerDispatchFence({ store });
  try {
    const first = await fence.begin(beginInput("record-while-busy", desktopWindowMutationTarget({ pid: 321, windowId: "123" })));
    assert.ok(first.ok && !first.duplicate);
    if (!first.ok || first.duplicate) return;
    competing.exec("BEGIN IMMEDIATE");
    const settled = await first.transaction.commit({ status: "applied" });
    assert.equal(settled.durable, false, "the receipt could not be persisted while the database was write-locked");
    assert.equal(settled.status, "uncertain");
    competing.exec("ROLLBACK"); // fault cleared
    await fence.observeSurface(settled.surfaceId);
    assert.equal(store.listMutationReceipts()[0]?.status, "reconciled");
    assert.equal((await fence.begin(beginInput("record-while-busy"))).ok, false);
    const other = await fence.begin(beginInput("other-surface", desktopWindowMutationTarget({ pid: 654, windowId: "456" })));
    assert.equal(other.ok, true, "a different surface is unaffected: the busy write did not latch a global store error");
    if (other.ok && !other.duplicate) await other.transaction.release("test finished before input");
  } finally {
    competing.close();
    cleanupStores(root);
  }
});

test("fence: a heartbeat firing while commit() is suspended in persist() cannot poison the surface as unresolved", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-fault-fence-heartbeat-"));
  const store = openStore(root);
  let openGate: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { openGate = resolve; });
  let gatedOnce = false;
  const gated = Object.create(store) as typeof store;
  gated.recordMutationReceipt = async (receipt) => {
    if (receipt.status === "committed" && !gatedOnce) { gatedOnce = true; await gate; }
    return store.recordMutationReceipt(receipt);
  };
  // The shortest legal lease (100 ms) ticks the heartbeat every ~33 ms, so several ticks land inside the suspended persist.
  const fence = createMultiplayerDispatchFence({ store: gated, leaseTtlMs: 100 });
  try {
    const begun = await fence.begin(beginInput("heartbeat-commit"));
    assert.ok(begun.ok && !begun.duplicate);
    if (!begun.ok || begun.duplicate) return;
    const committing = begun.transaction.commit({ status: "applied" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    openGate();
    const result = await committing;
    assert.equal(result.status, "committed");
    const receipt = store.listMutationReceipts().find((entry) => entry.operationId === "heartbeat-commit");
    assert.equal(receipt?.status, "committed", "the durable receipt is the committed one, not an uncertain write from the heartbeat");
    const next = await fence.begin(beginInput("after-heartbeat"));
    assert.equal(next.ok, true, "the surface is not stuck in unresolvedScopes");
    if (next.ok && !next.duplicate) await next.transaction.release("test finished before input");
  } finally {
    openGate();
    cleanupStores(root);
  }
});

// ---- atomic state-file replacement ----------------------------------------------------------------------------------

test("state file: a transient Windows EPERM on replace is retried on a timer, so the event loop keeps running meanwhile", async () => {
  const { renameStateFileAsync } = await import("@/lib/native/atomic-file");
  let failures = 2;
  let renamed = 0;
  let ticks = 0;
  const interval = setInterval(() => { ticks += 1; }, 1);
  try {
    await renameStateFileAsync("from.tmp", "to.json", {
      platform: "win32",
      rename: (() => { if (failures-- > 0) throw Object.assign(new Error("EPERM"), { code: "EPERM" }); renamed += 1; }) as never,
    });
  } finally { clearInterval(interval); }
  assert.equal(renamed, 1);
  assert.ok(ticks >= 3, `timers kept firing during the retry backoff (saw ${ticks} ticks); Atomics.wait would have frozen them`);
  await assert.rejects(renameStateFileAsync("a", "b", { platform: "win32", rename: (() => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); }) as never }), /ENOENT/);
});

test("pill state: overlapping async publishes land in order, so an older snapshot never replaces a newer one", async () => {
  const { writeDesktopPillStateAsync, readDesktopPillState } = await import("@/lib/native/desktop-pill-state");
  const root = mkdtempSync(join(tmpdir(), "m9r-fault-pill-state-"));
  try {
    let encodes = 0;
    const snapshot = (n: number) => ({ thread: [], agents: [], get marker() { encodes++; return n; } }) as never;
    await Promise.all([1, 2, 3, 4, 5].map((n) => writeDesktopPillStateAsync(root, snapshot(n))));
    assert.equal((readDesktopPillState(root) as unknown as { marker: number }).marker, 5);
    assert.ok(encodes <= 2, `serialized ${encodes} queued snapshots`);
  } finally { removePath(root, { recursive: true, force: true }); }
});
