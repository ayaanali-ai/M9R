import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createLocalStore } from "@/lib/native/local-store";
import { createTaskDeliveryPump, sessionHasUnfinishedDelivery } from "@/lib/native/task-delivery-pump";

async function withStore<T>(fn: (root: string, store: ReturnType<typeof createLocalStore>) => Promise<T> | T): Promise<T> {
  const root = mkdtempSync(join(tmpdir(), "m9r-delivery-pump-"));
  const store = createLocalStore(root);
  try {
    return await fn(root, store);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
}

test("a hung adapter does not delay delivery to other healthy agents in the same pass", () => withStore(async (_root, store) => {
  const hung = ( await store.addTask({ from: "owner", to: "stuck-provider", goal: "a", origin: "human_typed", idempotencyKey: "hung" }) ).task;
  const healthy = ( await store.addTask({ from: "owner", to: "healthy-provider", goal: "b", origin: "human_typed", idempotencyKey: "healthy" }) ).task;
  await store.setDelivery(hung.id, { state: "deferred" });
  await store.setDelivery(healthy.id, { state: "deferred" });

  let releaseHung!: () => void;
  const hungPromise = new Promise<unknown>(resolve => { releaseHung = () => resolve({}); });
  const sent: string[] = [];
  const pump = createTaskDeliveryPump(store, new Map([
    ["stuck-provider", (_id: string) => hungPromise],
    ["healthy-provider", async (id: string) => { sent.push(id); return { state: "delivered" }; }],
  ]));

  const ticking = pump.tick();
  // The healthy adapter must complete even while the stuck one is still pending.
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(sent, [healthy.id], "the healthy provider is not blocked behind the hung one");
  releaseHung();
  await ticking;
}));

test("round-robin rotation lets a provider beyond the per-tick budget eventually get offered", () => withStore(async (_root, store) => {
  const providers = ["p1", "p2", "p3", "p4", "p5"];
  const tasks = await Promise.all(providers.map(async p => (await store.addTask({ from: "owner", to: p, goal: `goal-${p}`, origin: "human_typed", idempotencyKey: p })).task));
  for (const task of tasks) await store.setDelivery(task.id, { state: "deferred" });

  const sent: string[] = [];
  const adapters = new Map(providers.map(p => [p, async (id: string) => { sent.push(id); return { state: "delivered" }; }]));
  const pump = createTaskDeliveryPump(store, adapters);

  // Re-defer every task after each tick so the same five providers keep competing for the
  // 4-per-tick budget across ticks, the way a steady stream of fresh deferred work would.
  for (let i = 0; i < 3; i += 1) {
    await pump.tick();
    for (const task of tasks) await store.setDelivery(task.id, { state: "deferred" });
  }

  const offeredProviders = new Set(sent.map(id => tasks.find(t => t.id === id)!.to));
  assert.ok(offeredProviders.has("p5"), `p5 must eventually be offered across ticks, got only: ${[...offeredProviders]}`);
}));

// sessionHasUnfinishedDelivery only needs getTask()/tasksFor(); stub the rest so the test can
// drive `receipt.state` directly instead of hunting down which provider-specific internal path
// of the real store produces a terminal "failed" receipt without a resultSummary.
function fakeStoreFor(tasks: Array<Record<string, unknown>>) {
  return {
    getTask: (id: string) => tasks.find(t => t.id === id),
    tasksFor: (_handle: string) => tasks,
  } as unknown as import("@/lib/native/local-store").LocalStore;
}

test("a failed receipt without a resultSummary does not block a fresh retry forever", () => {
  const retry = { id: "retry-task-id", goal: "same wording" };
  const stuck = {
    id: "stuck", goal: "same wording", createdAt: new Date().toISOString(), resultSummary: undefined,
    receipt: { state: "failed" }, delivery: { state: "sending", threadId: "session-a" },
  };
  const store = fakeStoreFor([retry, stuck]);
  const blocked = sessionHasUnfinishedDelivery(store, "provider", "session-a", "retry-task-id");
  assert.equal(blocked, false, "a failed receipt is terminal and must not read as still-unfinished");
});

test("an in-flight (non-terminal) delivery still blocks a same-session retry", () => {
  const retry = { id: "retry-task-id", goal: "same wording" };
  const inFlight = {
    id: "in-flight", goal: "same wording", createdAt: new Date().toISOString(), resultSummary: undefined,
    receipt: { state: "uncertain" }, delivery: { state: "sending", threadId: "session-a" },
  };
  const store = fakeStoreFor([retry, inFlight]);
  const blocked = sessionHasUnfinishedDelivery(store, "provider", "session-a", "retry-task-id");
  assert.equal(blocked, true, "a genuinely unfinished delivery must still block the duplicate retry");
});

test("resolveTargetSession lets the unfinished-delivery check run even before delivery.threadId is ever set", () => withStore(async (_root, store) => {
  // A resident provider has exactly one live session; the in-flight task already targets it even
  // though delivery hasn't pinned a threadId yet -- the case resolveTargetSession exists to cover.
  const first = ( await store.addTask({ from: "owner", to: "resident-provider", goal: "same wording", origin: "human_typed", idempotencyKey: "first", targetSession: "resident-live-session" }) ).task;
  await store.setDelivery(first.id, { state: "sending" });

  const next = ( await store.addTask({ from: "owner", to: "resident-provider", goal: "same wording", origin: "human_typed", idempotencyKey: "next" }) ).task;
  await store.setDelivery(next.id, { state: "deferred" });

  const sent: string[] = [];
  const pump = createTaskDeliveryPump(
    store,
    new Map([["resident-provider", async (id: string) => { sent.push(id); return { state: "delivered" }; }]]),
    undefined,
    () => "resident-live-session",
  );
  await pump.tick();
  assert.deepEqual(sent, [], "the resolved live session must gate the retry even with no threadId on the in-flight task yet");
}));

test("drain waits for every provider's in-flight offer, not just the most recent tick's", () => withStore(async (_root, store) => {
  const task = ( await store.addTask({ from: "owner", to: "provider", goal: "work", origin: "human_typed", idempotencyKey: "drain" }) ).task;
  await store.setDelivery(task.id, { state: "deferred" });
  let release!: () => void;
  const pending = new Promise<unknown>(resolve => { release = () => resolve({}); });
  const pump = createTaskDeliveryPump(store, new Map([["provider", (_id: string) => pending]]));

  const ticking = pump.tick();
  let drained = false;
  const draining = pump.drain().then(() => { drained = true; });
  await Promise.resolve();
  assert.equal(drained, false);
  release();
  await ticking;
  await draining;
  assert.equal(drained, true);
}));
