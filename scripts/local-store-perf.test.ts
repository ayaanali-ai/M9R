import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createLocalStore } from "@/lib/native/local-store";

test("large SQLite snapshots keep cached reads fast while measuring write-side event-loop delay", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "m9r-store-perf-"));
  const at = "2026-10-01T12:00:00.000Z";
  const event = { phase: "action", startedAt: at, endedAt: at, durationMs: 1, status: "ok", detail: "x".repeat(180) };
  const tasks = Array.from({ length: 500 }, (_, index) => ({
    id: `T${index + 1}`, seq: index + 1, from: "you", to: "codex", goal: "Use the desktop stage",
    goalTruncated: false, pointers: [], origin: "human_typed", approval: "not_needed", replyDepth: 0,
    createdAt: at, stageTiming: Array.from({ length: 64 }, () => event),
  }));
  const stageOperations = Array.from({ length: 3_000 }, (_, index) => ({
    key: `receipt-${index + 1}`, handle: "codex", sessionId: `session-${index % 8}`,
    taskId: `T${(index % tasks.length) + 1}`, fingerprint: "a".repeat(64), state: "applied", updatedAt: at,
  }));
  const fixture = JSON.stringify({ version: 1, nextTaskNo: tasks.length + 1, tasks, stageOperations });
  const fixtureBytes = Buffer.byteLength(fixture);
  assert.ok(fixtureBytes >= 5 * 1024 * 1024);
  writeFileSync(join(root, "state.json"), fixture);
  const store = createLocalStore(root);
  try {
    assert.equal(store.getTask("T500")?.stageTiming?.length, 64);
    assert.equal(stageOperations.length, 3_000);
    const reads = Array.from({ length: 1_000 }, () => {
      const started = performance.now();
      store.getTask("T500");
      return performance.now() - started;
    }).sort((a, b) => a - b);
    const readP99 = reads[989];
    t.diagnostic(`${fixtureBytes} bytes, 1,000 cached task reads p99 ${readP99.toFixed(3)} ms`);
    assert.ok(readP99 < 1, `Cached read p99 ${readP99.toFixed(3)} ms exceeded 1 ms`);

    const delay = monitorEventLoopDelay({ resolution: 5 });
    let polls = 0;
    delay.enable();
    const poller = setInterval(() => { store.getTask("T500"); polls++; }, 50);
    try {
      for (let index = 0; index < 20; index++) {
        await sleep(50);
        await store.noteEvent("task.created", `update ${index}`);
      }
      await sleep(50);
    } finally {
      clearInterval(poller);
      delay.disable();
    }
    assert.ok(polls > 0);
    assert.equal(store.snapshot().events.length, 20);
    const delayP99 = delay.percentile(99) / 1e6;
    t.diagnostic(`20 writes with ${polls} task polls at 50 ms, event-loop delay p99 ${delayP99.toFixed(3)} ms`);
    await t.test("event-loop delay p99 stays below 25 ms during writes", { todo: "Full-snapshot writes still serialize large snapshots synchronously" }, () => {
      assert.ok(delayP99 < 25, `Write-side event-loop delay p99 ${delayP99.toFixed(3)} ms exceeded 25 ms`);
    });
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
