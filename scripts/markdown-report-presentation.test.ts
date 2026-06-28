/**
 * Markdown report presentation contract — OathLock
 * ----------------------------------------------------------------------------
 * Locks in the demo-ready report UX after the markdown smoke test:
 *  - the report reads as ONE product (rule workflow primary, evidence secondary)
 *  - behavioral exports lead with "Measurability", not "Token & cost"
 *  - no fake severity, no fake precision, no generic recommendations
 *
 * Page-shape assertions read the page source directly (the most direct way to
 * enforce "must / must not render"); behavioral assertions run the real pipeline
 * over the attached oathlock-session.md fixture.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";

import { detectSessionInput } from "../src/lib/session-input-detection.ts";
import { normalizeRawSession } from "../src/lib/raw-session-normalizer.ts";
import { normalizeToTrace } from "../src/lib/normalize-trace.ts";
import { computeTraceMetrics } from "../src/lib/trace-metrics.ts";
import { generateBlackboxReport } from "../src/lib/blackbox-report.ts";
import { generateRulesFromReport } from "../src/lib/generated-rules.ts";
import { dedupeRules } from "../src/lib/rule-deduplication.ts";
import { expectedImpact, buildAgentInstructionBlock } from "../src/lib/agent-instructions.ts";

const PAGE = readFileSync(
  resolve(process.cwd(), "src/app/report/uploaded/page.tsx"),
  "utf8",
);

async function ingestSmoke() {
  const raw = readFileSync(join(process.cwd(), "oathlock-session.md"), "utf8");
  const detection = detectSessionInput(raw, "oathlock-session.md");
  const result = normalizeRawSession(raw, "oathlock-session.md", detection);
  const trace = normalizeToTrace(result.trace);
  const metrics = computeTraceMetrics(trace);
  const report = await generateBlackboxReport(trace);
  const rules = dedupeRules(generateRulesFromReport(report, metrics)).rules;
  return { trace, metrics, report, rules };
}

// --- Page shape: one coherent product --------------------------------------

test("uploaded report leads with Measurability copy for behavioral exports", () => {
  assert.match(PAGE, /Measurability/);
  assert.match(PAGE, /Token\/cost unavailable\. Behavioral evidence available\./);
});

test("uploaded report uses a single primary header (no second Blackbox Report eyebrow)", () => {
  // The old duplicate identity was the eyebrow above the title. It must be gone.
  assert.ok(
    !/uppercase[^\n]*\n\s*Blackbox Report/.test(PAGE),
    "no 'Blackbox Report' eyebrow above the title",
  );
  // The forensic view is now demoted into a collapsible "Evidence details".
  assert.match(PAGE, /Evidence details/);
  assert.match(PAGE, /secondary/);
});

test("uploaded report does not present a prominent Token & cost card for behavioral exports", () => {
  // MeasurabilityPanel routes structured traces to UsagePanel and behavioral
  // exports to BehavioralMeasurability — the latter must not show waste cards.
  assert.match(PAGE, /MeasurabilityPanel/);
  assert.match(PAGE, /Command failures: not independently confirmed/);
});

// --- Behavioral fixture correctness ----------------------------------------

test("smoke fixture: no high-severity findings", async () => {
  const { report } = await ingestSmoke();
  assert.equal(report.findings.filter((f) => f.severity === "high").length, 0);
});

test("smoke fixture: edit-thrash is workflow risk (medium), never high", async () => {
  const { report } = await ingestSmoke();
  const edit = report.findings.find((f) => f.type === "repeated_file_edit");
  if (edit) assert.equal(edit.severity, "medium");
});

test("smoke fixture: no generic 'address highest-severity' recommendation", async () => {
  const { report } = await ingestSmoke();
  assert.ok(!report.recommendations.some((r) => /highest-severity/i.test(r.title)));
  assert.ok(!report.recommendations.some((r) => /require usage metadata/i.test(r.title)));
});

test("smoke fixture: no model handoffs, no security signals", async () => {
  const { report } = await ingestSmoke();
  assert.equal(report.modelHandoffs.length, 0);
  assert.equal(report.securitySignals.length, 0);
});

test("smoke fixture: verification present, so no verification rule", async () => {
  const { report, rules } = await ingestSmoke();
  assert.equal(report.verificationPresent, true);
  assert.ok(!rules.some((r) => r.ruleType === "verification"));
});

test("smoke fixture: exactly one generated rule — edit-thrash prevention", async () => {
  const { rules } = await ingestSmoke();
  assert.equal(rules.length, 1);
  assert.equal(rules[0].ruleType, "edit_thrash_prevention");
  assert.match(rules[0].title, /Inspect (the )?root cause before re-editing a file/);
});

test("expected impact carries no fake precision for edit churn", async () => {
  const { report, metrics } = await ingestSmoke();
  const edit = report.findings.find((f) => f.type === "repeated_file_edit");
  if (edit) {
    const impact = expectedImpact(edit, metrics);
    assert.ok(impact, "edit finding should have an expected-impact line");
    assert.ok(!/would have collapsed/i.test(impact!.text), impact!.text);
    assert.match(impact!.text, /may reduce edit churn/i);
  }
});

test("pasteable instruction block carries no banned overclaiming copy", async () => {
  const { report } = await ingestSmoke();
  const block = buildAgentInstructionBlock(report) ?? "";
  for (const re of [/would have collapsed/i, /high-volume queries/i, /claude-code → claude-app/i]) {
    assert.ok(!re.test(block), `instruction block must not contain ${re}`);
  }
});
