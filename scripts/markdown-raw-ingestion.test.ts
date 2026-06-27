/**
 * Markdown & raw session ingestion — OathLock
 * ----------------------------------------------------------------------------
 * Proves OathLock ingests Claude Code CLI markdown exports, raw text logs,
 * JSONL, and JSON without breaking the structured-JSON pipeline, and that source
 * quality is scored honestly and gates rule generation.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  detectSessionInput,
  sourceQualityAllowsActiveRules,
} from "../src/lib/session-input-detection.ts";
import { normalizeRawSession } from "../src/lib/raw-session-normalizer.ts";
import { normalizeToTrace } from "../src/lib/normalize-trace.ts";
import { computeTraceMetrics } from "../src/lib/trace-metrics.ts";
import { generateBlackboxReport } from "../src/lib/blackbox-report.ts";
import {
  generateRulesFromReport,
  summarizeRuleGeneration,
} from "../src/lib/generated-rules.ts";

const DIR = join(process.cwd(), "test-fixtures", "sessions");
const read = (name: string) => readFileSync(join(DIR, name), "utf8");

/** Full ingestion → report → rules pipeline from a file fixture. */
async function ingest(name: string) {
  const raw = read(name);
  const result = normalizeRawSession(raw, name);
  const trace = result.trace ? normalizeToTrace(result.trace) : normalizeToTrace({ steps: [] });
  const metrics = computeTraceMetrics(trace);
  const report = await generateBlackboxReport(trace);
  const rules = generateRulesFromReport(report, metrics);
  return { result, trace, metrics, report, rules };
}

// --- Acceptance: file types -------------------------------------------------

test(".md upload is accepted (Claude Code export)", async () => {
  const { result } = await ingest("claude-code-export-md.md");
  assert.equal(result.ok, true);
  assert.ok(result.trace);
});

test(".txt upload is accepted", async () => {
  const { result } = await ingest("raw-coding-session.txt");
  assert.equal(result.ok, true);
});

test(".log behaves like raw text (detected, not rejected)", () => {
  const d = detectSessionInput("$ npm run build\nError: build failed\nEdited src/x.ts", "session.log");
  assert.notEqual(d.format, "unknown");
  assert.ok(d.sourceQuality === "medium" || d.sourceQuality === "limited");
});

test(".json structured trace still works (existing pipeline preserved)", async () => {
  const raw = read("structured-trace-with-usage.json");
  const d = detectSessionInput(raw, "structured-trace-with-usage.json");
  assert.equal(d.format, "structured_json");
  const result = normalizeRawSession(raw, "structured-trace-with-usage.json", d);
  assert.equal(result.ok, true);
  const report = await generateBlackboxReport(normalizeToTrace(result.trace));
  assert.equal(report.parserConfidence.usageFieldsDetected, true);
});

test(".jsonl is detected as JSONL", () => {
  const d = detectSessionInput(read("jsonl-session.jsonl"), "jsonl-session.jsonl");
  assert.equal(d.format, "jsonl");
  assert.equal(d.sourceQuality, "strong");
});

// --- Claude Code CLI export -------------------------------------------------

test("Claude Code CLI export is detected as Claude Code CLI", () => {
  const d = detectSessionInput(read("claude-code-export-md.md"), "claude-code-export-md.md");
  assert.equal(d.format, "markdown_export");
  assert.equal(d.source, "claude_code_cli");
});

test("Claude Code CLI export produces medium/strong source quality", () => {
  const d = detectSessionInput(read("claude-code-export-md.md"));
  assert.ok(d.sourceQuality === "medium" || d.sourceQuality === "strong", d.sourceQuality);
});

test("Claude Code CLI export extracts model and working directory", async () => {
  const { result } = await ingest("claude-code-export-md.md");
  const extracted = result.extracted.join(" | ");
  assert.match(extracted, /model/i);
  assert.match(extracted, /working directory/i);
});

test("Claude Code CLI export does not claim exact cost/tokens without metadata", async () => {
  const { result, metrics } = await ingest("claude-code-export-md.md");
  assert.equal(metrics.hasTokenUsage, false);
  assert.equal(metrics.hasCostData, false);
  const unavailable = result.unavailable.join(" | ").toLowerCase();
  assert.match(unavailable, /token/);
  assert.match(unavailable, /cost/);
});

test("Claude Code CLI export carries an input profile through to the report", async () => {
  const { report } = await ingest("claude-code-export-md.md");
  assert.ok(report.inputProfile);
  assert.equal(report.inputProfile!.source, "claude_code_cli");
  assert.equal(report.inputProfile!.formatLabel, "Claude Code CLI export");
});

// --- Fallback + honesty -----------------------------------------------------

test("invalid JSON falls back to raw text instead of failing", async () => {
  const d = detectSessionInput(read("invalid-json-fallback.txt"), "invalid-json-fallback.txt");
  assert.notEqual(d.format, "structured_json");
  const { result } = await ingest("invalid-json-fallback.txt");
  assert.equal(result.ok, true, "malformed JSON is analyzed as raw text, not rejected");
});

test("raw pasted summary (no execution evidence) is limited/insufficient", () => {
  const summary =
    "I asked the agent to refactor the auth module. It looked at the code and explained " +
    "the approach, then said it was done. Overall it seemed to go well.";
  const d = detectSessionInput(summary);
  assert.ok(
    d.sourceQuality === "limited" || d.sourceQuality === "insufficient",
    d.sourceQuality,
  );
});

test("raw text with commands/errors/edits is medium quality", () => {
  const d = detectSessionInput(read("raw-coding-session.txt"));
  assert.equal(d.sourceQuality, "medium");
});

// --- Source quality gates rule generation -----------------------------------

test("active rules are not generated from insufficient input", async () => {
  // A prose-only summary: detection says insufficient → no rules at all.
  const summary = "The agent refactored the module and said everything passed. Looks good.";
  const detection = detectSessionInput(summary);
  assert.equal(detection.sourceQuality, "insufficient");
  const result = normalizeRawSession(summary, null, detection);
  // Even if we force a trace through, insufficient quality blocks active rules.
  const trace = result.trace ? normalizeToTrace(result.trace) : normalizeToTrace({ steps: [] });
  const report = await generateBlackboxReport(trace);
  const rules = generateRulesFromReport(report, computeTraceMetrics(trace));
  assert.ok(!rules.some((r) => r.status === "active"), "no active rules from insufficient input");
});

test("limited source quality never yields active rules", async () => {
  // Synthesize a report with a strong behavioral finding but limited input.
  const trace = normalizeToTrace({
    schema: "oathlock.trace.v0",
    session_id: "limited-1",
    input_profile: {
      format: "raw_text",
      format_label: "Raw text transcript",
      source: "generic_agent",
      source_label: "Generic coding agent",
      source_quality: "limited",
      source_quality_label: "Limited",
      extracted: [],
      unavailable: [],
      reasons: [],
    },
    steps: [
      { step: 1, shell_commands: ["npm run build"], errors: ["build failed"] },
      { step: 2, shell_commands: ["npm run build"], errors: ["build failed"], retries: 1 },
      { step: 3, shell_commands: ["npm run build"], errors: ["build failed"], retries: 1 },
    ],
  });
  const report = await generateBlackboxReport(trace);
  const rules = generateRulesFromReport(report, computeTraceMetrics(trace));
  assert.ok(rules.length > 0, "limited input can still suggest rules");
  assert.ok(!rules.some((r) => r.status === "active"), "but none are active");
  const summary = summarizeRuleGeneration(rules);
  assert.ok(summary.needsReviewCount > 0 || !summary.recommended);
});

// --- Smoke: the real attached Claude Code CLI export ------------------------

test("smoke: real oathlock-session.md ingests as a Claude Code CLI export", async () => {
  const raw = readFileSync(join(process.cwd(), "oathlock-session.md"), "utf8");
  const detection = detectSessionInput(raw, "oathlock-session.md");
  assert.equal(detection.source, "claude_code_cli");
  assert.equal(detection.format, "markdown_export");
  assert.ok(
    detection.sourceQuality === "medium" || detection.sourceQuality === "strong",
    detection.sourceQuality,
  );

  const result = normalizeRawSession(raw, "oathlock-session.md", detection);
  assert.equal(result.ok, true);
  const trace = normalizeToTrace(result.trace);
  const metrics = computeTraceMetrics(trace);
  const report = await generateBlackboxReport(trace);

  // At least medium parser confidence, behavioral output only.
  assert.ok(["medium", "high"].includes(report.parserConfidence.confidence));
  // Exact token/cost stay unavailable unless metadata appears.
  assert.equal(metrics.hasTokenUsage, false);
  assert.equal(metrics.hasCostData, false);
  assert.ok(report.inputProfile);
});

test("medium/strong quality can produce active rules when evidence supports it", async () => {
  const { rules } = await ingest("raw-coding-session.txt");
  assert.ok(sourceQualityAllowsActiveRules("medium"));
  // The raw session has a build-fix loop; an active rule should be possible.
  assert.ok(rules.length > 0);
});
