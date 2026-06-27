/**
 * OathLock v5.1 — persistent workspace rules. Tests the pure promotion/dedupe
 * policy, workspace export behavior, and honesty guards. (DB/RLS behavior is
 * exercised via the pure planPromotion the service executes verbatim.)
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { GeneratedRule } from "../src/lib/generated-rules.ts";
import type { WorkspaceRule } from "../src/lib/workspace-rule-matching.ts";
import { planPromotion, classifyForPromotion, rulesMatch } from "../src/lib/workspace-rule-matching.ts";
import { generateRulesFile } from "../src/lib/rules-file-generator.ts";

// --- Fixtures ---------------------------------------------------------------

function gen(partial: Partial<GeneratedRule> & Pick<GeneratedRule, "ruleType" | "body">): GeneratedRule {
  return {
    id: partial.id ?? `g_${Math.random().toString(36).slice(2)}`,
    title: partial.title ?? "Rule",
    body: partial.body,
    ruleType: partial.ruleType,
    confidence: partial.confidence ?? "high",
    evidenceSummary: partial.evidenceSummary ?? "observed in session",
    sourceFindingId: partial.sourceFindingId ?? null,
    expectedPrevention: partial.expectedPrevention ?? "may reduce X",
    createdAt: partial.createdAt ?? "2026-06-27",
    status: partial.status ?? "active",
  };
}

function ws(partial: Partial<WorkspaceRule> & Pick<WorkspaceRule, "ruleType" | "body" | "status">): WorkspaceRule {
  return {
    id: partial.id ?? `w_${Math.random().toString(36).slice(2)}`,
    workspaceId: "ws1",
    sourceReportId: null,
    sourceSessionName: null,
    title: partial.title ?? "Rule",
    body: partial.body,
    ruleType: partial.ruleType,
    confidence: partial.confidence ?? "medium",
    status: partial.status,
    evidenceSummary: partial.evidenceSummary ?? "prior evidence",
    sourceFindingId: null,
    expectedPrevention: "may reduce X",
    createdAt: "2026-06-01",
    updatedAt: "2026-06-01",
    lastSeenAt: "2026-06-01",
    promotedAt: "2026-06-01",
    retiredAt: partial.retiredAt ?? null,
    timesSeen: partial.timesSeen ?? 1,
    timesExported: 0,
    timesHelped: 0,
    notes: partial.notes ?? null,
    createdBy: null,
  };
}

const RETRY_BODY =
  "After a command fails twice, do not rerun the same command unless inputs changed. Read the error first.";

// --- Matching ---------------------------------------------------------------

test("rulesMatch is behavior-based, not exact string", () => {
  const a = { ruleType: "retry_prevention" as const, body: RETRY_BODY };
  const b = { ruleType: "retry_prevention" as const, body: "Do not rerun the same failing command twice unless the inputs changed first." };
  assert.equal(rulesMatch(a, b), true, "reworded same-behavior rules should match");

  const c = { ruleType: "context_control" as const, body: "Read each file once per task." };
  assert.equal(rulesMatch(a, c), false, "different behaviors should not match");
});

// --- Promotion planning -----------------------------------------------------

test("new rule plans a create", () => {
  const actions = planPromotion([gen({ ruleType: "retry_prevention", body: RETRY_BODY })], []);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].kind, "create");
});

test("similar active rule is updated, not duplicated", () => {
  const existing = [ws({ ruleType: "retry_prevention", body: RETRY_BODY, status: "active", timesSeen: 2 })];
  const actions = planPromotion([gen({ ruleType: "retry_prevention", body: RETRY_BODY, confidence: "high" })], existing);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].kind, "update");
  if (actions[0].kind === "update") {
    assert.equal(actions[0].id, existing[0].id);
    assert.equal(actions[0].patch.timesSeen, 3, "times_seen increments");
  }
});

test("stronger evidence improves the stored summary on update", () => {
  const existing = [ws({ ruleType: "retry_prevention", body: RETRY_BODY, status: "active", confidence: "low" })];
  const actions = planPromotion(
    [gen({ ruleType: "retry_prevention", body: RETRY_BODY, confidence: "high", evidenceSummary: "stronger new evidence" })],
    existing,
  );
  assert.equal(actions[0].kind, "update");
  if (actions[0].kind === "update") assert.equal(actions[0].patch.evidenceSummary, "stronger new evidence");
});

test("retired rule reappearing is flagged needs_review, never auto-reactivated", () => {
  const existing = [ws({ ruleType: "retry_prevention", body: RETRY_BODY, status: "retired" })];
  const match = classifyForPromotion(gen({ ruleType: "retry_prevention", body: RETRY_BODY }), existing);
  assert.equal(match.status, "retired_reappeared");

  const actions = planPromotion([gen({ ruleType: "retry_prevention", body: RETRY_BODY })], existing);
  assert.equal(actions[0].kind, "flag_retired");
  if (actions[0].kind === "flag_retired") {
    assert.equal(actions[0].patch.status, "needs_review");
    assert.notEqual(actions[0].patch.status as string, "active");
    assert.match(actions[0].patch.notes, /reappeared/i);
  }
});

// --- Comparison action wiring ----------------------------------------------

test("comparison panel can mark a related workspace rule as helped", () => {
  const ui = readFileSync(resolve(process.cwd(), "src/components/report/RulesWorkbench.tsx"), "utf8");
  assert.match(ui, /Related active rule/);
  assert.match(ui, /Mark helped/);
  assert.match(ui, /patchWorkspaceRule\(existing\.id, \{ helped: true \}/);
});

test("comparison panel can mark related rule needs_review", () => {
  const ui = readFileSync(resolve(process.cwd(), "src/components/report/RulesWorkbench.tsx"), "utf8");
  assert.match(ui, /Mark needs review/);
  assert.match(ui, /patchWorkspaceRule\(existing\.id, \{ status: "needs_review" \}/);
});

test("comparison panel can retire a related workspace rule", () => {
  const ui = readFileSync(resolve(process.cwd(), "src/components/report/RulesWorkbench.tsx"), "utf8");
  assert.match(ui, /Retire rule/);
  assert.match(ui, /patchWorkspaceRule\(existing\.id, \{ status: "retired" \}/);
});

test("comparison panel can promote a new rule when no workspace rule id exists", () => {
  const ui = readFileSync(resolve(process.cwd(), "src/components/report/RulesWorkbench.tsx"), "utf8");
  assert.match(ui, /No related workspace rule yet/);
  assert.match(ui, /Promote as workspace rule/);
  assert.match(ui, /fetch\("\/api\/workspace-rules"/);
});

test("retired matching rule is surfaced as review, not auto-reactivated by comparison", () => {
  const ui = readFileSync(resolve(process.cwd(), "src/components/report/RulesWorkbench.tsx"), "utf8");
  assert.match(ui, /Retired rule pattern reappeared/);
  assert.match(ui, /Reactivation is explicit only/);
  assert.match(ui, /Mark needs review/);
});

test("comparison actions carry no banned legacy or causal language", () => {
  const ui = readFileSync(resolve(process.cwd(), "src/components/report/RulesWorkbench.tsx"), "utf8");
  const banned = [
    /This rule caused the improvement/i,
    /Guaranteed prevention/i,
    /OathLock fixed this/i,
    /Saved money/i,
  ];
  for (const re of banned) assert.ok(!re.test(ui), `comparison actions must not contain ${re}`);
  for (const phrase of [
    "Related active rule",
    "This behavior reduced in the follow-up session",
    "This issue reappeared despite an active rule",
    "Consider rewriting this rule",
    "Insufficient evidence to attribute improvement",
  ]) {
    assert.ok(ui.includes(phrase), `comparison actions must include conservative phrase: ${phrase}`);
  }
});

test("workspace rule API routes comparison actions through named service helpers", () => {
  const route = readFileSync(resolve(process.cwd(), "src/app/api/workspace-rules/[id]/route.ts"), "utf8");
  assert.match(route, /markRuleHelped/);
  assert.match(route, /markRuleNeedsReview/);
  assert.match(route, /retireWorkspaceRule/);
  assert.match(route, /updateWorkspaceRuleBody/);
});

// --- Workspace export -------------------------------------------------------

const MIXED: GeneratedRule[] = [
  gen({ ruleType: "retry_prevention", body: RETRY_BODY, status: "active", title: "Retry" }),
  gen({ ruleType: "context_control", body: "Read each file once per task.", status: "needs_review", title: "Reads" }),
  gen({ ruleType: "edit_thrash_prevention", body: "Inspect the root cause before re-editing a file.", status: "retired", title: "Edits" }),
];

test("workspace export excludes retired and needs-review rules by default", () => {
  const file = generateRulesFile("agents", MIXED, { scope: "workspace", workspaceName: "Acme" });
  assert.match(file.content, /OathLock Workspace Rules/);
  assert.match(file.content, /workspace: Acme/);
  assert.ok(file.content.includes(RETRY_BODY), "active rule present");
  assert.ok(!file.content.includes("Inspect the root cause"), "retired rule excluded");
  assert.ok(!file.content.includes("Read each file once"), "needs-review excluded by default");
  assert.match(file.content, /1 active rule/);
});

test("workspace export includes needs-review only when asked", () => {
  const file = generateRulesFile("agents", MIXED, { scope: "workspace", includeNeedsReview: true });
  assert.ok(file.content.includes("Read each file once"), "needs-review included when requested");
  assert.ok(!file.content.includes("Inspect the root cause"), "retired still excluded");
});

test("report-local (session) export still works and is titled per session", () => {
  const file = generateRulesFile("agents", MIXED, { scope: "session", sessionName: "run-1" });
  assert.match(file.content, /OathLock Rules From This Session/);
  assert.match(file.content, /Source session: run-1/);
});

test("workspace exports carry no banned legacy language", () => {
  const banned = [/chain of custody/i, /cryptograph/i, /\bMTM\b/, /real-time supervision/i, /guaranteed/i];
  for (const fmt of ["agents", "claude", "cursor", "plain"] as const) {
    const file = generateRulesFile(fmt, MIXED, { scope: "workspace", includeNeedsReview: true });
    for (const re of banned) assert.ok(!re.test(file.content), `${fmt} export must not contain ${re}`);
  }
});

test("workspace rules UI carries no banned legacy language", () => {
  const ui = readFileSync(resolve(process.cwd(), "src/components/product/WorkspaceRulesView.tsx"), "utf8");
  const banned = [/chain of custody/i, /cryptograph/i, /\bMTM\b/, /model-to-model/i, /real-time supervision/i, /guaranteed/i];
  for (const re of banned) assert.ok(!re.test(ui), `workspace rules UI must not contain ${re}`);
  // And it must carry the v5.1 positioning.
  assert.match(ui, /OathLock recommends carrying only active workspace rules into future agent runs/i);
});

test("export setup copy explains each supported rules artifact", () => {
  const workspaceUi = readFileSync(resolve(process.cwd(), "src/components/product/WorkspaceRulesView.tsx"), "utf8");
  const reportUi = readFileSync(resolve(process.cwd(), "src/components/report/RulesWorkbench.tsx"), "utf8");
  const combined = `${workspaceUi}\n${reportUi}`;
  assert.match(combined, /AGENTS\.md.*agent-compatible project instructions/i);
  assert.match(combined, /CLAUDE\.md.*Claude Code project memory/i);
  assert.match(combined, /Cursor rule.*Cursor project rules/i);
  assert.match(combined, /Copy (instruction )?block.*past(e|ing) directly/i);
  assert.match(combined, /OathLock recommends carrying\s+only active workspace rules into future agent runs/i);
});

test("migration guidance doc exists and references supabase-workspace-rules.sql", () => {
  const doc = readFileSync(resolve(process.cwd(), "docs/migrations/workspace-rules-v5.1.md"), "utf8");
  assert.match(doc, /supabase-workspace-rules\.sql/);
  assert.match(doc, /Supabase SQL editor/i);
  assert.match(doc, /workspace_rules/);
  assert.match(doc, /Do not modify or relax/i);
  assert.match(doc, /migration-required|migration required/i);
  assert.match(doc, /information_schema\.tables/);

  const readme = readFileSync(resolve(process.cwd(), "README.md"), "utf8");
  assert.match(readme, /docs\/migrations\/workspace-rules-v5\.1\.md/);
});

test("production smoke test doc covers the full v5.1 loop", () => {
  const doc = readFileSync(resolve(process.cwd(), "docs/proof/v5.1-production-smoke-test.md"), "utf8");
  for (const phrase of [
    "open homepage",
    "Analyze agent session",
    "Generate Blackbox Report",
    "3+ specific rules",
    "promote selected rules to workspace",
    "promoted rules persist after refresh",
    "retired rule is excluded",
    "Export CLAUDE.md",
    "Export Cursor rule",
    "mark related rule as helped / needs review / retired",
    "unauthenticated users are gated",
  ]) {
    assert.match(doc, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
  }
});

test("before-after proof template keeps claims conservative", () => {
  const doc = readFileSync(resolve(process.cwd(), "docs/proof/v5.1-before-after-proof-template.md"), "utf8");
  for (const phrase of [
    "Original session name/date",
    "Agent used",
    "Task attempted",
    "Observed repeat patterns",
    "Rules generated",
    "Rules exported to which format",
    "Follow-up session name/date",
    "Metrics before/after",
    "What improved",
    "What worsened",
    "What was inconclusive",
    "Which rules were kept/rewritten/retired",
    "Evidence limitations",
  ]) {
    assert.match(doc, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
  }
  assert.match(doc, /Do not claim causation unless the evidence directly proves it/i);
});
