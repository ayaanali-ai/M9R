import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createMultiplayerDispatchFence, desktopMutationTarget, desktopWindowMutationTarget } from "@/lib/native/multiplayer-dispatch-fence";
import { createLocalStore } from "@/lib/native/local-store";

test("independent app windows overlap, while desktop-wide input serializes with both", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-physical-fence-"));
  const fence = createMultiplayerDispatchFence({ store: createLocalStore(root) });
  const calculator = desktopWindowMutationTarget({ pid: 321, windowId: "123" });
  const notepad = desktopWindowMutationTarget({ pid: 654, windowId: "456" });
  const desktop = desktopMutationTarget();
  const begin = (agent: string, operationId: string, target: typeof desktop) => fence.begin({ agent, provider: agent, sessionId: agent, operationId, target });
  try {
    const first = await begin("codex", "calculator", calculator);
    const second = await begin("claude", "notepad", notepad);
    assert.equal(first.ok, true);
    assert.equal(second.ok, true, "independent target leases are held at the same time");
    assert.equal((await begin("other", "click-desktop", desktop)).ok, false);
    if (first.ok && !first.duplicate) await first.transaction.commit({ status: "applied" });
    if (second.ok && !second.duplicate) await second.transaction.commit({ status: "applied" });
    const global = await begin("other", "click-desktop", desktop);
    assert.equal(global.ok, true);
    assert.equal((await begin("codex", "click-calculator", calculator)).ok, false);
    if (global.ok && !global.duplicate) await global.transaction.release("test finished before input");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("an uncertain action requires a scoped observation after restart and the old operation ID cannot replay", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-reconcile-fence-"));
  const store = createLocalStore(root);
  const target = desktopWindowMutationTarget({ pid: 321, windowId: "123" });
  const other = desktopWindowMutationTarget({ pid: 654, windowId: "456" });
  const request = { agent: "codex", provider: "codex", sessionId: "one", operationId: "uncertain-click", target };
  try {
    const first = await createMultiplayerDispatchFence({ store }).begin(request);
    assert.ok(first.ok && !first.duplicate);
    await first.transaction.abort("the result was lost", { status: "uncertain" });
    const restored = createMultiplayerDispatchFence({ store: createLocalStore(root) });
    assert.equal((await restored.begin({ ...request, operationId: "blind-retry" })).ok, false);
    await restored.observeSurface(other.surfaceId);
    assert.equal((await restored.begin({ ...request, operationId: "after-unrelated-observation" })).ok, false);
    await restored.observeSurface(target.surfaceId);
    const replay = await restored.begin(request);
    assert.ok(!replay.ok && replay.code === "already-terminal");
    const next = await restored.begin({ ...request, operationId: "different-verified-action" });
    assert.ok(next.ok && !next.duplicate);
    await next.transaction.release("test finished before input");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

for (const storageEngine of ["file", "sqlite"] as const) {
  test(`terminal mutation compaction preserves replay protection and surface revisions in ${storageEngine}`, async () => {
    const root = mkdtempSync(join(tmpdir(), "m9r-mutation-retention-"));
    let clock = Date.UTC(2026, 0, 1);
    const options = { storageEngine, now: () => new Date(clock) };
    let store = createLocalStore(root, options);
    try {
      const target = desktopMutationTarget();
      const request = { target, agent: "codex", provider: "codex", sessionId: "one", operationId: "old" };
      const fence = createMultiplayerDispatchFence({ store, now: () => clock });
      const original = await fence.begin(request);
      assert.ok(original.ok && !original.duplicate);
      const applied = await original.transaction.commit({ status: "applied" });
      const revision = applied.surfaceRevision;
      assert.ok(revision > 0);
      clock += 31 * 24 * 60 * 60_000;
      const newAction = await fence.begin({ ...request, operationId: "new" });
      assert.ok(newAction.ok && !newAction.duplicate);
      await newAction.transaction.release("test cleanup");
      store.close();
      store = createLocalStore(root, options);
      assert.equal(store.listMutationReceipts().some((receipt) => receipt.operationId === "old"), false);
      const restored = createMultiplayerDispatchFence({ store });
      assert.equal(restored.surfaceRevision(target.surfaceId), revision);
      const replay = await restored.begin(request);
      assert.ok(!replay.ok && replay.code === "already-terminal");
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test("an expired desktop dispatch stays fenced until it settles and is observed", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-fence-"));
  let clock = 0;
  const store = createLocalStore(root, { now: () => new Date(clock) });
  const leaseTtlMs = 300;
  const fence = createMultiplayerDispatchFence({ store, now: () => clock, leaseTtlMs });
  const target = desktopMutationTarget();
  const beginAgain = () => fence.begin({ agent: "codex", provider: "codex", sessionId: "s1", operationId: "op-3", target });

  try {
    // Begin a mutating action and never commit or abort it -- this simulates a true hang in the
    // OS input driver, the exact case the heartbeat's lease-expiry path exists to detect.
    const begun = await fence.begin({ agent: "codex", provider: "codex", sessionId: "s1", operationId: "op-1", target });
    assert.equal(begun.ok, true);

    // Let the real heartbeat (interval timers are real wall-clock, independent of the injected
    // `now`) fire at least once after the lease's injected clock has already expired, so it marks
    // the surface uncertain via the lease-expiry path (dispatchFinished = false).
    clock = leaseTtlMs + 50;
    await new Promise((resolve) => setTimeout(resolve, Math.ceil(leaseTtlMs / 3) + 100));

    // The surface is now unresolved and still "in flight" per the heartbeat's own bookkeeping:
    // a fresh begin() on the same surface must refuse, and an immediate observe must not clear it
    // -- the underlying dispatch could still land at any moment.
    const tooSoon = await fence.begin({ agent: "codex", provider: "codex", sessionId: "s1", operationId: "op-2", target });
    assert.equal(tooSoon.ok, false);
    if (!tooSoon.ok) assert.equal(tooSoon.code, "surface-unresolved");
    const revisionBefore = fence.surfaceRevision(target.surfaceId);
    assert.equal(await fence.observeSurface(target.surfaceId), revisionBefore, "too soon after lease expiry: observe must not clear it yet");

    clock += leaseTtlMs * 6;
    assert.equal(await fence.observeSurface(target.surfaceId), revisionBefore, "age does not prove desktop input stopped");
    assert.ok(begun.ok && !begun.duplicate);
    await begun.transaction.abort("the driver settled after cancellation", { status: "uncertain" });
    const beforeObservation = await beginAgain();
    assert.ok(!beforeObservation.ok && beforeObservation.code === "surface-unresolved");
    const revisionAfter = await fence.observeSurface(target.surfaceId);
    assert.notEqual(revisionAfter, revisionBefore, "observation recovers once dispatch has settled");

    const recovered = await beginAgain();
    assert.equal(recovered.ok, true, "a new action on the surface must be allowed once the stale hang has been recovered from");
    if (recovered.ok && !recovered.duplicate) await recovered.transaction.release("test cleanup");

  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("different semantic fields share one window concurrently while the same field and whole-window mutations conflict", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-region-fence-"));
  const fence = createMultiplayerDispatchFence({ store: createLocalStore(root) });
  const title = desktopWindowMutationTarget({ pid: 123, windowId: "456", processGeneration: "aabb", regionId: "title" });
  const caption = desktopWindowMutationTarget({ pid: 123, windowId: "456", processGeneration: "aabb", regionId: "caption" });
  const begin = (operationId: string, target = title, agent = "codex", expectedRegionRevision = 0) => fence.begin({ agent, provider: agent,
    sessionId: `${agent}-session`, operationId, target, expectedMutationRevision: 0, expectedRegionRevision });
  const a = await begin("a"); const b = await begin("b", caption, "claude");
  try {
    assert.equal(title.surfaceId, caption.surfaceId);
    assert.notEqual(title.targetId, caption.targetId);
    assert.equal(a.ok, true); assert.equal(b.ok, true);
    assert.equal((await begin("same-field", title, "claude")).ok, false);
    assert.equal((await fence.begin({ agent: "third", provider: "third", sessionId: "third", operationId: "whole",
      target: desktopWindowMutationTarget({ pid: 123, windowId: "456", processGeneration: "aabb" }) })).ok, false);
    if (a.ok && !a.duplicate) await a.transaction.commit({ status: "applied" });
    assert.equal(fence.regionRevision(title.surfaceId, "title"), 1);
    assert.equal(fence.regionRevision(title.surfaceId, "caption"), 0);
    if (b.ok && !b.duplicate) await b.transaction.commit({ status: "applied" });
    assert.equal(fence.surfaceRevision(title.surfaceId), 0, "field edits do not stale unrelated fields");
    const stale = await begin("stale"); assert.equal(stale.ok, false);
    if (!stale.ok) assert.equal(stale.code, "stale-revision");
    const fresh = await begin("fresh", title, "codex", 1); assert.equal(fresh.ok, true);
    if (fresh.ok && !fresh.duplicate) await fresh.transaction.release("test finished before input");
  } finally {
    if (a.ok && !a.duplicate) await a.transaction.abort("test cleanup");
    if (b.ok && !b.duplicate) await b.transaction.abort("test cleanup");
    rmSync(root, { recursive: true, force: true });
  }
});

test("an uncertain hung field does not reserve another independent field, and keeps its own recovery boundary", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-region-hang-"));
  let clock = 0;
  const ttl = 300;
  const fence = createMultiplayerDispatchFence({ store: createLocalStore(root, { now: () => new Date(clock) }), now: () => clock, leaseTtlMs: ttl });
  const title = desktopWindowMutationTarget({ pid: 123, windowId: "456", regionId: "title" });
  const caption = desktopWindowMutationTarget({ pid: 123, windowId: "456", regionId: "caption" });
  const first = await fence.begin({ agent: "codex", provider: "codex", sessionId: "one", operationId: "hung-title", target: title });
  try {
    assert.equal(first.ok, true);
    clock = ttl + 10;
    await new Promise((resolve) => setTimeout(resolve, 210));
    const other = await fence.begin({ agent: "claude", provider: "claude", sessionId: "two", operationId: "caption", target: caption });
    assert.equal(other.ok, true, "an unrelated region continues after the title channel stalls");
    if (other.ok && !other.duplicate) await other.transaction.commit({ status: "applied" });
    assert.equal((await fence.begin({ agent: "claude", provider: "claude", sessionId: "two", operationId: "title-retry", target: title })).ok, false);
    assert.equal(await fence.observeSurface(title.surfaceId), 0, "a live uncertain dispatch is not cleared by an early observation");
    clock += ttl * 6;
    assert.equal(await fence.observeSurface(title.surfaceId), 0, "aging does not clear a desktop dispatch");
    assert.ok(first.ok && !first.duplicate);
    await first.transaction.abort("the driver settled after cancellation", { status: "uncertain" });
    assert.equal(await fence.observeSurface(title.surfaceId), 1);
  } finally {
    if (first.ok && !first.duplicate) await first.transaction.abort("test cleanup");
    rmSync(root, { recursive: true, force: true });
  }
});
