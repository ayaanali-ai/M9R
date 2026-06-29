/**
 * Rule Health v0 — unit tests
 * ----------------------------------------------------------------------------
 * Verifies the conservative, evidence-based classification of loaded workspace
 * rules against a submitted session's findings — including that agent
 * self-reports never override contradictory observed evidence.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { evaluateRuleHealth, type SessionFindingInput } from "../src/lib/rule-health.ts";

const EDIT_THRASH_RULE = {
  id: "rule_edit_thrash",
  title: "Inspect root cause before re-editing a file",
  rule_type: "edit_thrash_prevention",
  body: "After editing the same file twice for the same issue, stop and inspect the root cause.",
};

const editThrashFinding: SessionFindingInput = {
  type: "repeated_file_edit",
  title: "Same file edited repeatedly",
  evidenceLevel: "Observed",
};

test("loaded edit-thrash rule + repeated edit-thrash finding => violated", () => {
  const report = evaluateRuleHealth({
    rulesLoaded: [EDIT_THRASH_RULE],
    findings: [editThrashFinding],
    signals: { filesEdited: 4, commandsDetected: 2, parserConfidence: "high" },
  });

  assert.equal(report.evaluated, true);
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].status, "violated");
  assert.equal(report.items[0].evidenceLevel, "Observed");
  assert.deepEqual(report.items[0].matchedFindingTypes, ["repeated_file_edit"]);
  assert.equal(report.summary.violated, 1);
});

test("loaded edit-thrash rule + irrelevant session => not_applicable", () => {
  const report = evaluateRuleHealth({
    rulesLoaded: [EDIT_THRASH_RULE],
    findings: [], // nothing edit-related happened
    signals: { filesEdited: 0, commandsDetected: 0, parserConfidence: "high" },
  });

  assert.equal(report.items[0].status, "not_applicable");
  assert.equal(report.summary.not_applicable, 1);
  assert.equal(report.summary.followed, 0);
});

test("loaded edit-thrash rule + relevant clean session => followed (Inferred, conservative)", () => {
  const report = evaluateRuleHealth({
    rulesLoaded: [EDIT_THRASH_RULE],
    findings: [], // no recurrence
    signals: { filesEdited: 3, commandsDetected: 1, parserConfidence: "high" },
  });

  assert.equal(report.items[0].status, "followed");
  assert.equal(report.items[0].evidenceLevel, "Inferred");
});

test("relevant clean session but weak parser => needs_review, never followed", () => {
  const report = evaluateRuleHealth({
    rulesLoaded: [EDIT_THRASH_RULE],
    findings: [],
    signals: { filesEdited: 3, parserConfidence: "low" },
  });

  assert.equal(report.items[0].status, "needs_review");
  assert.notEqual(report.items[0].status, "followed");
});

test("vague rule => too_vague", () => {
  const report = evaluateRuleHealth({
    rulesLoaded: [{ id: "r_vague", title: "Be careful and write clean code" }],
    findings: [editThrashFinding],
    signals: { filesEdited: 2, parserConfidence: "high" },
  });

  assert.equal(report.items[0].status, "too_vague");
  assert.equal(report.items[0].evidenceLevel, "Insufficient");
  assert.equal(report.summary.too_vague, 1);
});

test("agent-reported 'followed' cannot override contradictory observed evidence", () => {
  const report = evaluateRuleHealth({
    rulesLoaded: [EDIT_THRASH_RULE],
    findings: [editThrashFinding], // the pattern recurred
    signals: { filesEdited: 5, parserConfidence: "high" },
    agentReported: { followed: ["rule_edit_thrash"] }, // agent claims it followed
  });

  // Observed violation wins; the agent's claim is noted, not obeyed.
  assert.equal(report.items[0].status, "violated");
  assert.match(report.items[0].reason, /observed evidence/i);
});

test("agent-reported 'violated' cannot fabricate a violation without evidence", () => {
  const report = evaluateRuleHealth({
    rulesLoaded: [EDIT_THRASH_RULE],
    findings: [], // no recurrence observed
    signals: { filesEdited: 3, parserConfidence: "high" },
    agentReported: { violated: ["rule_edit_thrash"] },
  });

  // We do not mint a violation from a self-report; mixed signal => needs_review.
  assert.equal(report.items[0].status, "needs_review");
  assert.notEqual(report.items[0].status, "violated");
});

test("no loaded rules => evaluated false with empty summary", () => {
  const report = evaluateRuleHealth({ rulesLoaded: [], findings: [editThrashFinding] });

  assert.equal(report.evaluated, false);
  assert.equal(report.items.length, 0);
  assert.deepEqual(report.summary, {
    followed: 0,
    violated: 0,
    not_applicable: 0,
    too_vague: 0,
    needs_review: 0,
    obsolete: 0,
  });
});

test("rule type can be inferred from text when not declared", () => {
  const report = evaluateRuleHealth({
    rulesLoaded: [{ id: "r1", title: "Stop re-editing the same file again and again" }],
    findings: [editThrashFinding],
    signals: { filesEdited: 4, parserConfidence: "high" },
  });

  assert.equal(report.items[0].status, "violated");
});
