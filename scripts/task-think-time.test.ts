import assert from "node:assert/strict";
import test from "node:test";
import { summarizeTaskThinkTime, type StageTimingSummary } from "../src/lib/native/inbox-core";
import { createBrokerHealthSampler, healthAdjustedTimeoutMs, type BrokerRuntimeHealthSnapshot } from "../src/lib/native/broker-runtime-health";

const interval = (phase: "queue_wait" | "prepare" | "action" | "input-dispatch", start: number, end: number) => ({
  phase, startedAt: new Date(Date.parse("2026-11-11T12:00:00.000Z") + start).toISOString(),
  endedAt: new Date(Date.parse("2026-11-11T12:00:00.000Z") + end).toISOString(),
  durationMs: end - start, status: "ok" as const,
});

test("health-aware native deadlines scale with recent lag and remain bounded", () => {
  const now = Date.now();
  const healthy: BrokerRuntimeHealthSnapshot = { sampledAt: now, maxPollGapMs: 2_000, maxTimerDelayMs: 15,
    eventLoopDelayMs: { p95: 12, max: 20 } };
  const loaded: BrokerRuntimeHealthSnapshot = { sampledAt: now, maxPollGapMs: 3_500, maxTimerDelayMs: 600,
    eventLoopDelayMs: { p95: 700, max: 1_200 } };
  assert.equal(healthAdjustedTimeoutMs(900, healthy), 918,
    "20 ms of measured lag widens the base window by 2%");
  assert.equal(healthAdjustedTimeoutMs(900, loaded), 2_250, "the measured 1.5 s maximum lag produces a 2.5x ACK window");
  assert.equal(healthAdjustedTimeoutMs(15_000, loaded), 37_500);
  assert.equal(healthAdjustedTimeoutMs(30_000, { ...loaded, eventLoopDelayMs: { p95: 10_000, max: 10_000 } }), 90_000,
    "severe lag cannot expand a timeout beyond three times its baseline");
  assert.equal(healthAdjustedTimeoutMs(900, { ...loaded, sampledAt: now - 60_001 }), 900,
    "stale health samples do not influence current timeouts");
});

test("unions nested and overlapping stage time and leaves the remainder unattributed", () => {
  const summary: StageTimingSummary = {
    queue_wait: { count: 1, totalDurationMs: 50, maxDurationMs: 50, errorCount: 0 },
    prepare: { count: 1, totalDurationMs: 100, maxDurationMs: 100, errorCount: 0 },
    action: { count: 3, totalDurationMs: 300, maxDurationMs: 150, errorCount: 0 },
    // Sub-phases of "action" above -- must NOT be summed again on top of "action" itself.
    "input-dispatch": { count: 3, totalDurationMs: 120, maxDurationMs: 60, errorCount: 0 },
    "accessibility-read": { count: 3, totalDurationMs: 90, maxDurationMs: 45, errorCount: 0 },
  };
  const result = summarizeTaskThinkTime({
    createdAt: "2026-11-11T12:00:00.000Z",
    completedAt: "2026-11-11T12:00:05.000Z", // 5000ms total
    stageTimingSummary: summary,
    stageTiming: [interval("queue_wait", 0, 50), interval("prepare", 25, 125), interval("action", 100, 175),
      interval("action", 175, 250), interval("action", 250, 400), interval("input-dispatch", 125, 245)],
  });
  assert.ok(result);
  assert.equal(result!.totalElapsedMs, 5000);
  assert.equal(result!.m9rInfraMs, 400);
  assert.equal(result!.stageTimingCoverage, "retained");
  assert.equal(result!.inferredNonInfraMs, 4600);
  assert.equal(result!.m9rInfraSharePercent, 8);
});

test("returns null for an unfinished task (no completedAt yet)", () => {
  const result = summarizeTaskThinkTime({ createdAt: "2026-11-11T12:00:00.000Z", completedAt: undefined, stageTimingSummary: {} });
  assert.equal(result, null);
});

test("returns null rather than a negative duration on malformed/skewed timestamps", () => {
  const result = summarizeTaskThinkTime({
    createdAt: "2026-11-11T12:00:05.000Z",
    completedAt: "2026-11-11T12:00:00.000Z", // completed before created
    stageTimingSummary: {},
  });
  assert.equal(result, null);
});

test("never reports more M9R infra time than the task actually took", () => {
  // Pathological/corrupt summary where recorded phase totals exceed the real wall-clock span.
  const summary: StageTimingSummary = { action: { count: 1, totalDurationMs: 9999, maxDurationMs: 9999, errorCount: 0 } };
  const result = summarizeTaskThinkTime({
    createdAt: "2026-11-11T12:00:00.000Z",
    completedAt: "2026-11-11T12:00:01.000Z", // 1000ms total
    stageTimingSummary: summary,
    stageTiming: [interval("action", -100, 10_001)],
  });
  assert.ok(result);
  assert.equal(result!.m9rInfraMs, 1000);
  assert.equal(result!.inferredNonInfraMs, 0);
  assert.equal(result!.m9rInfraSharePercent, 100);
});

test("marks counts without retained intervals as missing instead of adding their durations", () => {
  const result = summarizeTaskThinkTime({ createdAt: "2026-11-11T12:00:00.000Z",
    completedAt: "2026-11-11T12:00:01.000Z",
    stageTimingSummary: { action: { count: 2, totalDurationMs: 1500, maxDurationMs: 750, errorCount: 0 } } });
  assert.equal(result?.m9rInfraMs, 0);
  assert.equal(result?.stageTimingCoverage, "missing");
});

test("broker health reports a live overlay separately from a stale UI pulse and omits payloads", () => {
  const samples: Record<string, unknown>[] = [];
  const sample = createBrokerHealthSampler((value) => { samples.push(value); });
  const now = Date.now();
  const beat = { pid: process.pid, at: now, uiAt: now - 10_000, cursorOrigin: { x: 44, y: 55 }, prompt: "private" };
  sample(JSON.stringify(beat));
  sample(JSON.stringify(beat));
  sample(JSON.stringify({ ...beat, uiAt: Date.now() }));
  assert.equal(samples.length, 2);
  assert.equal(samples[0]?.overlayProcess, "present");
  assert.equal(samples[0]?.heartbeat, "fresh");
  assert.equal(samples[0]?.uiPulse, "stale");
  assert.equal(samples[1]?.uiPulse, "fresh");
  assert.equal(JSON.stringify(samples).includes("private"), false);
  assert.equal(JSON.stringify(samples).includes("cursorOrigin"), false);
});

test("broker health reports event-loop-delay percentiles and a handle count, not just the poll-timer proxy", () => {
  const samples: Record<string, unknown>[] = [];
  const sample = createBrokerHealthSampler((value) => { samples.push(value); });
  const beat = { pid: process.pid, at: Date.now() };
  sample(JSON.stringify(beat));
  sample(JSON.stringify({ ...beat, at: Date.now() + 1 }));
  assert.equal(samples.length, 1); // identical state within 30s coalesces to one emit
  const sample0 = samples[0] as { eventLoopDelayMs?: { p50: number; p95: number; p99: number; max: number }; brokerHandleCount?: number };
  assert.ok(sample0.eventLoopDelayMs, "a B4 exit-gate percentile histogram must be present, not just maxTimerDelayMs");
  assert.ok(Number.isFinite(sample0.eventLoopDelayMs!.p50));
  assert.ok(Number.isFinite(sample0.eventLoopDelayMs!.p95));
  assert.ok(Number.isFinite(sample0.eventLoopDelayMs!.p99));
  assert.ok(typeof sample0.brokerHandleCount === "number" && sample0.brokerHandleCount >= 0);
});
