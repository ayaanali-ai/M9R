import assert from "node:assert/strict";
import test from "node:test";
import { createManagedProviderSupervisor } from "../src/lib/native/managed-provider-supervisor";
import type {
  ManagedProviderConnection,
  ManagedProviderConnectionProfile,
  ManagedProviderConnectionSnapshot,
  ManagedProviderEvent,
  ManagedProviderModelApply,
  ManagedProviderReadiness,
  ManagedProviderReady,
} from "../src/lib/native/managed-provider-contract";

const profile: ManagedProviderConnectionProfile = {
  connectionId: "m9r:codex:supervisor-test",
  handle: "codex",
  provider: "codex",
  cwd: "C:/RunLeak/runleak",
};

function fakeConnection(
  start: (continuation?: { providerSessionRef?: string }) => Promise<ManagedProviderReady>,
  readiness: () => ManagedProviderReadiness,
  status: () => ManagedProviderConnectionSnapshot,
): ManagedProviderConnection {
  const emptyEvents = async function* (): AsyncIterable<ManagedProviderEvent> { /* no-op */ };
  const modelApply: ManagedProviderModelApply = { ok: true, applies: "next-turn" };
  return {
    profile,
    start,
    send: emptyEvents,
    cancel: async () => undefined,
    pause: async () => undefined,
    resume: async () => undefined,
    status,
    readiness,
    capabilities: () => ({ connectionId: profile.connectionId, provider: profile.provider, generation: status().generation, models: [], currentModel: null, currentEffort: null }),
    applyModelSelection: async () => modelApply,
    continuation: () => undefined,
    drain: async () => undefined,
    stop: async () => undefined,
  };
}

test("coalesces concurrent starts for one M9R-owned connection", async () => {
  let starts = 0;
  let generation = 0;
  let state: ManagedProviderConnectionSnapshot["status"] = "stopped";
  let healthy = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const connection = fakeConnection(async () => {
    starts += 1;
    await gate;
    generation += 1;
    state = "ready";
    healthy = true;
    return { connectionId: profile.connectionId, generation };
  }, () => ({ healthy }), () => ({ ...profile, status: state, generation }));
  const supervisor = createManagedProviderSupervisor({ createConnection: () => connection });

  const first = supervisor.ensureConnection(profile);
  const second = supervisor.ensureConnection(profile);
  await Promise.resolve();
  assert.equal(starts, 1);
  release();
  const [left, right] = await Promise.all([first, second]);
  assert.strictEqual(left, right);
  assert.equal(starts, 1);
});

test("restarts a dead provider runtime once without replaying provider continuation", async () => {
  let starts = 0;
  let generation = 0;
  let state: ManagedProviderConnectionSnapshot["status"] = "stopped";
  let healthy = false;
  const connection = fakeConnection(async (continuation) => {
    starts += 1;
    generation += 1;
    state = "ready";
    healthy = true;
    assert.equal(continuation, undefined);
    return { connectionId: profile.connectionId, generation, continuation: { providerSessionRef: "thread-1" } };
  }, () => ({ healthy }), () => ({ ...profile, status: state, generation }));
  const supervisor = createManagedProviderSupervisor({ createConnection: () => connection });

  await supervisor.ensureConnection(profile);
  healthy = false;
  state = "failed";
  const recovered = await supervisor.ensureConnection(profile);
  assert.strictEqual(recovered, connection);
  assert.equal(starts, 2);
  assert.equal(supervisor.snapshots()[0]?.generation, 2);
});

test("a late event from a failed provider generation cannot affect its replacement", async () => {
  let generation = 0;
  let state: ManagedProviderConnectionSnapshot["status"] = "stopped";
  let healthChecks = 0;
  let releaseOld!: () => void;
  const oldEvent = new Promise<void>((resolve) => { releaseOld = resolve; });
  const connection = fakeConnection(async () => {
    state = "ready";
    return { connectionId: profile.connectionId, generation: ++generation };
  }, () => { healthChecks += 1; return { healthy: state === "ready" }; },
  () => ({ ...profile, status: state, generation }));
  connection.send = async function* (task) {
    if (task.generation === 1) await oldEvent;
    yield { kind: "text", text: `Generation ${task.generation}` };
  };
  const supervisor = createManagedProviderSupervisor({ createConnection: () => connection });
  const dispatch = (generation: number) => supervisor.dispatch({ ...profile, taskId: `T${generation}`, generation, prompt: "Do work" })[Symbol.asyncIterator]();

  await supervisor.ensureConnection(profile);
  const pendingOldEvent = dispatch(1).next();
  state = "failed";
  await supervisor.ensureConnection(profile);
  releaseOld();
  await assert.rejects(pendingOldEvent, /runtime generation is stale/);
  await assert.rejects(dispatch(1).next(), /runtime generation is stale/);

  assert.strictEqual(await supervisor.ensureConnection(profile), connection);
  assert.equal(healthChecks, 0, "the old callback must leave the replacement's readiness proof intact");
  const replacement = dispatch(2);
  assert.deepEqual(await replacement.next(), { done: false, value: { kind: "text", text: "Generation 2" } });
  assert.equal((await replacement.next()).done, true);
  assert.equal(supervisor.snapshots()[0]?.generation, 2);
});

test("normal turns reuse the M9R-owned connection and only a failed process starts cold", async () => {
  let creates = 0;
  let starts = 0;
  let generation = 0;
  let state: ManagedProviderConnectionSnapshot["status"] = "stopped";
  const connection = fakeConnection(async (continuation) => {
    starts += 1;
    assert.equal(continuation, undefined);
    generation += 1;
    state = "ready";
    return { connectionId: profile.connectionId, generation };
  }, () => ({ healthy: state === "ready" }), () => ({ ...profile, status: state, generation }));
  const supervisor = createManagedProviderSupervisor({ createConnection: () => { creates += 1; return connection; }, allowProviderContinuation: false });

  const first = await supervisor.ensureConnection(profile);
  const second = await supervisor.ensureConnection(profile);
  assert.strictEqual(first, second, "normal messages stay on one broker-owned connection");
  assert.equal(creates, 1);
  assert.equal(starts, 1);

  state = "failed";
  const restarted = await supervisor.ensureConnection(profile);
  assert.strictEqual(restarted, connection);
  assert.equal(creates, 1, "a process restart does not create a second logical connection");
  assert.equal(starts, 2);
});
