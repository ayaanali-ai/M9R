// Gate 2C: two mechanical invariants on the REAL SQLite store (no mocks), run by check:native, check:full and the
// candidate build's Guard 3C:
//   1. A realistic ~8-10 MB state with two concurrent write streams and periodic full-state reads never stalls the
//      main (broker) event loop. Thresholds are fixed; if a machine genuinely exceeds them, that is a real finding to
//      report (HANDOFF.md, Section 3), not a reason to loosen the numbers here.
//   2. A directly-opened LocalStore leaks no SQLite handle: after close(), the directory can be removed on the FIRST
//      try on Windows (EBUSY/EPERM would mean a handle is still open).
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createAgentCursorOverlayHost } from "@/lib/native/agent-cursor-overlay-host";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createLocalStore } from "@/lib/native/local-store";
import { createWorkerLocalStore, type WorkerLocalStore } from "@/lib/native/local-store-worker";
import { buildSync, type BuildOptions } from "esbuild";
import { createRequire } from "node:module";
import { brokerBundleOptions, bundleLocalStoreWorker } from "./local-store-worker-bundle.mjs";

const EVENT_LOOP_MAX_BUDGET_MS = 150;
const EVENT_LOOP_P99_BUDGET_MS = 50;
const ROUNDS_PER_WRITER = 6;
const MIN_FIXTURE_BYTES = 8 * 1024 * 1024;
const MAX_FIXTURE_BYTES = 12 * 1024 * 1024;

function realisticFixture(): string {
  const at = "2026-10-01T12:00:00.000Z";
  const timing = { phase: "action", startedAt: at, endedAt: at, durationMs: 1, status: "ok", detail: "x".repeat(200) } as const;
  const tasks = Array.from({ length: 450 }, (_, index) => ({
    id: `T${index + 1}`, seq: index + 1, from: "you", to: index % 2 ? "claude" : "codex", goal: "Use the desktop stage",
    goalTruncated: false, pointers: [], origin: "human_typed", approval: "not_needed", replyDepth: 0, createdAt: at,
    stageTiming: Array.from({ length: 64 }, () => timing),
  }));
  const stageOperations = Array.from({ length: 2_500 }, (_, index) => ({
    key: `receipt-${index + 1}`, handle: "codex", sessionId: `session-${index % 8}`,
    taskId: `T${(index % tasks.length) + 1}`, fingerprint: "a".repeat(64), state: "applied", updatedAt: at,
  }));
  return JSON.stringify({ version: 1, nextTaskNo: tasks.length + 1, tasks, stageOperations });
}

const ms = (nanoseconds: number) => nanoseconds / 1e6;

test("a realistic 10 MB state keeps the broker event loop responsive under two write streams plus full-state reads", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "m9r-perf-gate-"));
  const fixture = realisticFixture();
  const fixtureBytes = Buffer.byteLength(fixture);
  assert.ok(fixtureBytes >= MIN_FIXTURE_BYTES && fixtureBytes <= MAX_FIXTURE_BYTES, `fixture is ${fixtureBytes} bytes; a realistic state is 8-12 MiB`);
  writeFileSync(join(root, "state.json"), fixture);
  let store: WorkerLocalStore | undefined;
  try {
    store = await createWorkerLocalStore(root, { workerSource: bundleLocalStoreWorker() });
    const owner = store;
    assert.equal(owner.getTask("T450")?.stageTiming?.length, 64);

    const delay = monitorEventLoopDelay({ resolution: 10 });
    let polls = 0;
    let fullReads = 0;
    delay.enable();
    const taskPoll = setInterval(() => { owner.getTask("T450"); polls++; }, 25);
    const statePoll = setInterval(() => { owner.snapshot(); fullReads++; }, 100);
    try {
      await sleep(30);
      const results = await Promise.allSettled(["codex", "claude"].map(async (handle, client) => {
        for (let round = 0; round < ROUNDS_PER_WRITER; round++) {
          await sleep(10);
          const operationId = `gate-${client}-${round}`;
          const { task, created } = await owner.addTask({ from: "you", to: handle, goal: `Inspect ${operationId}`, origin: "human_typed", idempotencyKey: operationId });
          assert.equal(created, true);
          await owner.noteEvent("task.created", operationId, task.id);
          const receipt = { runId: "gate", branchId: `branch-${client}`, agentId: `agent-${client}`, handle, provider: handle,
            surfaceId: `surface-${client}`, targetKey: `window-${client}`, operationId, surfaceRevision: round };
          assert.equal((await owner.claimMutationReceipt(receipt)).claimed, true);
          assert.equal((await owner.recordMutationReceipt({ ...receipt, status: "committed", surfaceRevision: round + 1 })).status, "committed");
        }
      }));
      for (const result of results) if (result.status === "rejected") throw result.reason;
      await sleep(30);
    } finally {
      clearInterval(taskPoll);
      clearInterval(statePoll);
      delay.disable();
    }

    const p50 = ms(delay.percentile(50)), p95 = ms(delay.percentile(95)), p99 = ms(delay.percentile(99)), max = ms(delay.max);
    const line = `LOCAL_STORE_EVENT_LOOP bytes=${fixtureBytes} writers=2 taskPolls=${polls} fullStateReads=${fullReads} p50Ms=${p50.toFixed(3)} p95Ms=${p95.toFixed(3)} p99Ms=${p99.toFixed(3)} maxMs=${max.toFixed(3)}`;
    t.diagnostic(line);
    console.log(line);
    assert.ok(delay.count > 0, "the event-loop sampler recorded no observations");
    assert.ok(polls > 0 && fullReads > 0, "the readers never ran during the write load");
    assert.equal(owner.snapshot().tasks.length, 450 + 2 * ROUNDS_PER_WRITER);
    assert.ok(max < EVENT_LOOP_MAX_BUDGET_MS, `event-loop max ${max.toFixed(3)} ms must be below ${EVENT_LOOP_MAX_BUDGET_MS} ms (${line})`);
    assert.ok(p99 < EVENT_LOOP_P99_BUDGET_MS, `event-loop p99 ${p99.toFixed(3)} ms must be below ${EVENT_LOOP_P99_BUDGET_MS} ms (${line})`);
  } finally {
    await store?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a directly opened LocalStore leaves no SQLite handle behind: the directory is removable on the first try", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-handle-gate-"));
  const store = createLocalStore(root);
  let closed = false;
  try {
    for (let index = 0; index < 5; index++) {
      const { task } = await store.addTask({ from: "you", to: "codex", goal: `Handle gate ${index}`, origin: "human_typed", idempotencyKey: `handle-${index}` });
      await store.noteEvent("task.created", `handle ${index}`, task.id);
      assert.equal(store.getTask(task.id)?.id, task.id);
    }
    assert.equal(store.snapshot().tasks.length, 5);
    store.close();
    closed = true;
    // No force and no retries: a surviving handle makes this throw EBUSY/EPERM on Windows.
    let failure: NodeJS.ErrnoException | undefined;
    try { rmSync(root, { recursive: true, force: false, maxRetries: 0 }); } catch (error) { failure = error as NodeJS.ErrnoException; }
    assert.equal(failure, undefined, `rmSync failed on the first try after close(): ${failure?.code} ${failure?.message}`);
    assert.equal(existsSync(root), false);
  } finally {
    if (!closed) store.close();
    if (existsSync(root)) rmSync(root, { recursive: true, force: true });
  }
});

test("packaged broker keeps cursor acknowledgements flowing through a cold dispatch burst", async t => {
  const root = mkdtempSync(join(tmpdir(), "m9r-dispatch-"));
  const at = new Date().toISOString();
  const tasks = Array.from({ length: 695 }, (_, i) => ({
    id: "T" + (i + 1), seq: i + 1, from: "you", to: i % 2 ? "claude" : "codex",
    goal: "Observe", pointers: [], origin: "human_typed", approval: "not_needed", createdAt: at,
    result: { summary: "x".repeat(4200) }, stageTiming: Array.from({ length: 5 }, () =>
      ({ phase: "action", startedAt: at, endedAt: at, durationMs: 4, status: "ok", detail: "d".repeat(90) })),
  }));
  const stageOperations = Array.from({ length: 1552 }, (_, i) => ({
    key: "o".repeat(60) + i, handle: "codex", sessionId: "s", taskId: "T1",
    fingerprint: "a".repeat(64), state: "applied", updatedAt: at,
  }));
  const fixture = JSON.stringify({ version: 1, nextTaskNo: 696, tasks, stageOperations });
  writeFileSync(join(root, "state.json"), fixture);
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(),
    stderr: new PassThrough(), pid: 127, exitCode: null, killed: false });
  child.stdin.on("data", chunk => {
    const { requestId, id, cmd } = JSON.parse(chunk.toString());
    setTimeout(() => child.stdout.write(JSON.stringify({ event: "ack", requestId, ok: true, markerId: id, cmd }) + "\n"), 5);
  });
  child.stdin.on("end", () => child.emit("exit", 0, null));
  const host = createAgentCursorOverlayHost({ logRoot: root, executablePath: "fixture.exe", pathExists: () => true,
    spawnProcess: (() => { setImmediate(() => child.stdout.write('{"event":"ready"}\n')); return child; }) as never });
  let store: ReturnType<typeof createLocalStore> | WorkerLocalStore | undefined;
  try {
    // Load only the packaged entry, just like the installed SEA. No worker sidecar or dev imports.
    const outfile = join(root, "broker-store.cjs");
    buildSync({ ...brokerBundleOptions() as BuildOptions, entryPoints: ["scripts/broker-local-store.ts"], outfile });
    const { createBrokerLocalStore } = createRequire(import.meta.url)(outfile) as typeof import("./broker-local-store");
    store = await createBrokerLocalStore(root);
    const owner = store;
    assert.equal(owner.snapshot().tasks.length, 695);
    const marker = { id: "agent-a", label: "Codex", color: [40,140,230] as const, x: 80, y: 120 };
    assert.ok(await host.upsert(marker));
    const lag = monitorEventLoopDelay({ resolution: 5 });
    lag.enable();
    await sleep(25);
    const start = performance.now(), base = process.memoryUsage.rss();
    let peak = base, maxAck = 0, acks = 0, active = true;
    const probe = async () => {
      do {
        const tick = performance.now();
        await host.hide(marker.id);
        maxAck = Math.max(maxAck, performance.now() - tick);
        assert.ok(await host.upsert(marker));
        acks++;
        await sleep(15);
      } while (active);
    };
    const sample = () => { peak = Math.max(peak, process.memoryUsage.rss()); };
    const sampler = setInterval(sample, 15);
    const cursor = probe();
    try {
      await Promise.all(["codex","claude"].map(async handle => {
        for (let i = 0; i < 3; i++) {
          const operationId = handle + "-" + i;
          const { task } = await owner.addTask({ from: "you", to: handle, goal: "Observe", origin: "human_typed", idempotencyKey: operationId });
          sample();
          await owner.setDelivery(task.id, { state: "deferred" });
          await owner.noteEvent("task.delivered", operationId, task.id);
          const op = { operationId, taskId: task.id, handle, sessionId: "s", fingerprint: "b".repeat(64) };
          assert.equal((await owner.claimStageOperation(op)).state, "claimed");
          assert.ok(await owner.settleStageOperation({ ...op, state: "applied" }));
          sample();
        }
      }));
    } finally {
      active = false;
      clearInterval(sampler);
      await cursor;
      await sleep(25);
      lag.disable();
    }
    const mib = (n: number) => (n / 1048576).toFixed(1);
    t.diagnostic(JSON.stringify({ bytes: Buffer.byteLength(fixture), elapsedMs: Math.round(performance.now()-start),
      lagMs: ms(lag.max), p99Ms: ms(lag.percentile(99)), maxAck, acks, baseMiB: mib(base), peakMiB: mib(peak), growthMiB: mib(peak-base) }));
    assert.equal(owner.snapshot().tasks.length, 701);
    assert.ok(ms(lag.max) < 100 && maxAck < 100 && acks > 1);
    assert.ok(peak - base < 96 * 1024 * 1024);
  } finally {
    await host.close();
    await store?.close();
    rmSync(root, { recursive: true, force: true });
  }
});
