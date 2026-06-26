/**
 * Tests for the raw-output parser — proving it does REAL extraction and stays
 * honest (no fabricated tokens/cost, no hollow results).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { parseRawOutput } from "../src/lib/raw-trace-parser.ts";
import { normalizeToTrace } from "../src/lib/normalize-trace.ts";
import { computeTraceMetrics } from "../src/lib/trace-metrics.ts";
import { generateBlackboxReport } from "../src/lib/blackbox-report.ts";

const SAMPLE = `Task: fix the failing build
$ npm run build
Error: build failed — TypeScript error in src/config.ts
Reading src/config.ts
$ npm run build
Error: build failed again
Reading src/config.ts
Edited src/config.ts
$ npm run build
Build succeeded
`;

test("extracts commands, reads, edits, and errors as real steps", () => {
  const r = parseRawOutput(SAMPLE);
  assert.equal(r.ok, true);
  assert.ok(r.stepCount >= 3, "should find multiple steps");
  const trace = normalizeToTrace(r.trace);
  // The repeated build command + repeated config read should be present.
  const allCommands = trace.steps.flatMap((s) => s.shellCommands ?? []);
  assert.ok(allCommands.filter((c) => c.includes("npm run build")).length >= 3);
  const reads = trace.steps.flatMap((s) => s.filesRead ?? []);
  assert.ok(reads.filter((f) => f.includes("config.ts")).length >= 2);
});

test("never fabricates token or cost data", () => {
  const r = parseRawOutput(SAMPLE);
  const m = computeTraceMetrics(normalizeToTrace(r.trace));
  assert.equal(m.hasTokenUsage, false);
  assert.equal(m.totalTokens, null);
  assert.equal(m.effectiveCostUsd, null);
});

test("the parsed trace produces a real report with retry/failure findings", async () => {
  const r = parseRawOutput(SAMPLE);
  const report = await generateBlackboxReport(normalizeToTrace(r.trace));
  const types = report.findings.map((f) => f.type);
  assert.ok(types.includes("retry_spiral") || types.includes("repeated_file_read"), `got: ${types.join(", ")}`);
});

test("returns ok:false with guidance when there's no structure", () => {
  const r = parseRawOutput("just some thoughts about my day, nothing technical here");
  assert.equal(r.ok, false);
  assert.equal(r.stepCount, 0);
  assert.match(r.note, /Couldn't find/);
});

test("captures the task summary from a Task: marker", () => {
  const r = parseRawOutput(SAMPLE);
  assert.equal(r.trace?.task_summary, "fix the failing build");
});
