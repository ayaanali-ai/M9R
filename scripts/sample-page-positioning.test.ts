/**
 * Guards the public /report/sample page against legacy positioning and proves it
 * carries the v5 loop. Reads the page source directly (the most direct way to
 * enforce "the page must not contain these claims") and also checks that the
 * rules a user would actually export stay free of the banned language.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { parseRawOutput } from "../src/lib/raw-trace-parser.ts";
import { normalizeToTrace } from "../src/lib/normalize-trace.ts";
import { computeTraceMetrics } from "../src/lib/trace-metrics.ts";
import { generateBlackboxReport } from "../src/lib/blackbox-report.ts";
import { generateRulesFromReport } from "../src/lib/generated-rules.ts";
import { dedupeRules } from "../src/lib/rule-deduplication.ts";
import { generateAllRulesFiles } from "../src/lib/rules-file-generator.ts";
import { SAMPLE_SESSION_TRANSCRIPT, V5_TAGLINE } from "../src/lib/sample-session.ts";

const PAGE = readFileSync(resolve(process.cwd(), "src/app/report/sample/page.tsx"), "utf8");

// Legacy / off-thesis language that must not appear on the sample page.
const BANNED = [
  /chain of custody/i,
  /chain-of-custody/i,
  /cryptograph/i,
  /\bMTM\b/,
  /model-to-model/i,
  /real-time supervision/i,
  /guaranteed sav/i,
  /guaranteed prevent/i,
  /failed run/i,
];

test("sample page contains no banned legacy/off-thesis claims", () => {
  for (const re of BANNED) {
    assert.ok(!re.test(PAGE), `sample page must not contain ${re}`);
  }
});

test("sample page does not import legacy chain-of-custody / cost modules", () => {
  const legacyImports = [
    "chain-of-custody",
    "MassEnergyLedger",
    "advisory-policy",
    "prevention-rules",
    "resource-ledger",
    "@/lib/sample-report",
  ];
  for (const mod of legacyImports) {
    assert.ok(!PAGE.includes(mod), `sample page must not import ${mod}`);
  }
});

test("sample page carries the v5 loop and tagline", () => {
  assert.ok(V5_TAGLINE.includes("improve the next one"), "tagline must match v5 thesis");
  // The page renders the tagline and the loop sections.
  assert.ok(PAGE.includes("V5_TAGLINE"));
  assert.ok(PAGE.includes("RulesWorkbench"), "must render the rules/export/compare loop");
  assert.ok(/Observed repeat patterns/.test(PAGE));
  assert.ok(/Generated rules/.test(PAGE));
  assert.ok(/Analyze agent session/.test(PAGE), "must use the v5 primary CTA");
});

test("the sample session yields >=3 rules and clean exports", async () => {
  const trace = normalizeToTrace(parseRawOutput(SAMPLE_SESSION_TRANSCRIPT).trace);
  const metrics = computeTraceMetrics(trace);
  const report = await generateBlackboxReport(trace);
  const rules = dedupeRules(generateRulesFromReport(report, metrics)).rules;

  assert.ok(rules.length >= 3, `expected >=3 rules, got ${rules.length}`);

  // Exports the user copies must also be free of the banned language.
  const files = generateAllRulesFiles(rules, { sessionName: "claude-auth-refactor.md", date: "2026-06-27" });
  for (const file of files) {
    for (const re of BANNED) {
      assert.ok(!re.test(file.content), `${file.filename} must not contain ${re}`);
    }
  }
});
