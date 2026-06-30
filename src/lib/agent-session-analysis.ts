/**
 * Agent Session Analysis (OathLock Agent Join v0)
 * ----------------------------------------------------------------------------
 * Thin wrapper that runs an agent-submitted session through the EXISTING
 * OathLock pipeline — it does not fork report or rule logic:
 *
 *   redactSession            (privacy gate, server-side belt-and-braces)
 *     → normalizeRawSession   (detect format/source + honest source quality)
 *       → normalizeToTrace    (canonical trace)
 *         → generateBlackboxReport  (findings, parser confidence)
 *           → generateRulesFromReport (evidence-gated rules)
 *
 * Claim discipline is inherited from the pipeline: rules only come from real
 * evidence, source quality gates whether rules can be active, and nothing is
 * invented. We never log or persist the raw session text here.
 */

import { redactSession } from "@/lib/session-redaction";
import { normalizeRawSession } from "@/lib/raw-session-normalizer";
import { normalizeToTrace } from "@/lib/normalize-trace";
import { computeTraceMetrics } from "@/lib/trace-metrics";
import { generateBlackboxReport } from "@/lib/blackbox-report";
import { generateRulesFromReport, summarizeRuleGeneration, type GeneratedRule } from "@/lib/generated-rules";
import { summarizeRun, type RunStats } from "@/lib/run-comparison";
import { dedupeRules } from "@/lib/rule-deduplication";
import { evaluateRuleHealth, type RuleHealthReport } from "@/lib/rule-health";
import type { SourceQuality } from "@/lib/session-input-detection";
import {
  extractQualitySignals,
  deriveQualitySignals,
  buildMeasurabilitySummary,
  type DerivedQualitySignals,
  type MeasurabilitySummary,
} from "@/lib/quality-signal-extraction";

export interface AgentSessionAnalysis {
  sourceQuality: SourceQuality;
  sourceLabel: string;
  parserConfidence: {
    confidence: string;
    reason: string;
    turnsDetected: number;
    commandsDetected: number;
    filesEdited: number;
    usageFieldsDetected: boolean;
  };
  findings: Array<{ type: string; title: string; severity: string; evidenceLevel: string }>;
  findingsCount: number;
  /**
   * Conservative behavioral snapshot (counts only, no content) for the two-run
   * product-trial comparison: retries, repeated edits/commands, failed commands,
   * tool calls, changed files, verification presence, and usage (null when the
   * session carried no token/cost metadata).
   */
  behavior: RunStats;
  /** Explicit usage metadata (null fields when the session recorded none). */
  usage: {
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
    cost: number | null;
  };
  /**
   * Objective output-quality signals extracted from the redacted session text
   * (tests/build/lint/human review). Null fields when the evidence didn't state
   * them. These are never agent self-claims — only command-tied results.
   */
  qualitySignals: DerivedQualitySignals;
  /** Compact, display-ready measurability block for `submit-session`. */
  measurableSignals: MeasurabilitySummary;
  /** Structured rules generated from the session (active/needs_review only). */
  generatedRules: GeneratedRule[];
  rules: {
    recommended: boolean;
    message: string;
    activeCount: number;
    needsReviewCount: number;
    ruleLikeFindingsCount: number;
    titles: string[];
  };
  /** Honest reason when no rules were generated (clean/weak evidence). */
  noNewRuleReason: string | null;
  /** What the server-side redaction pass caught (count only, never the values). */
  redaction: { confidence: string; summary: string; countsByType: Record<string, number> };
  note: string;
}

/**
 * Analyze a (already-approved) session. We re-run redaction defensively even
 * though the agent is required to submit redacted text; this is a belt-and-
 * braces privacy pass and never trusts the client's claim of redaction.
 */
export async function analyzeAgentSession(
  sessionText: string,
  fileNameHint?: string,
  opts: { humanApprovedSubmission?: boolean } = {},
): Promise<AgentSessionAnalysis> {
  const redaction = redactSession(sessionText);

  const normalized = normalizeRawSession(redaction.redactedText, fileNameHint);
  const trace = normalized.trace
    ? normalizeToTrace(normalized.trace)
    : normalizeToTrace({ steps: [] });

  const metrics = computeTraceMetrics(trace);
  const report = await generateBlackboxReport(trace);
  const generated = dedupeRules(generateRulesFromReport(report, metrics)).rules;
  const summary = summarizeRuleGeneration(generated);

  const meaningful = generated.filter(
    (r) => r.status === "active" || r.status === "needs_review",
  );
  const reviewableCandidateCount = meaningful.length;
  const ruleLikeFindingsCount = reviewableCandidateCount === 0 ? report.findings.length : 0;

  // Extract objective signals from the (already redacted) text. A structured
  // evidence summary often lists "Changed file: - path" and command-tied test
  // results that the trace parser does not turn into edit steps; we use those to
  // honestly raise filesEdited and to feed the measurability block + compare.
  const extracted = extractQualitySignals(redaction.redactedText);
  if (opts.humanApprovedSubmission === true) {
    extracted.humanReviewed = true;
  }
  const qualitySignals = deriveQualitySignals(extracted);
  const measurableSignals = buildMeasurabilitySummary(extracted);
  const filesEdited = Math.max(report.parserConfidence.filesEdited, extracted.changedFiles.length);

  const behavior = summarizeRun(trace, metrics);
  // Honestly reflect explicitly-listed changed files when the trace parser saw
  // none (a structured evidence summary lists them as bullets, not edit steps).
  behavior.changedFiles = Math.max(behavior.changedFiles, extracted.changedFiles.length);

  return {
    sourceQuality: normalized.detection.sourceQuality,
    sourceLabel: normalized.detection.sourceLabel ?? normalized.detection.source,
    parserConfidence: {
      confidence: report.parserConfidence.confidence,
      reason: report.parserConfidence.reason,
      turnsDetected: report.parserConfidence.turnsDetected,
      commandsDetected: report.parserConfidence.commandsDetected,
      filesEdited,
      usageFieldsDetected: report.parserConfidence.usageFieldsDetected,
    },
    findings: report.findings.map((f) => ({
      type: f.type,
      title: f.title,
      severity: f.severity,
      evidenceLevel: f.evidenceLevel,
    })),
    findingsCount: report.findings.length,
    behavior,
    qualitySignals,
    measurableSignals,
    usage: {
      inputTokens: metrics.inputTokens,
      outputTokens: metrics.outputTokens,
      totalTokens: metrics.totalTokens,
      cost: metrics.effectiveCostUsd,
    },
    generatedRules: meaningful,
    rules: {
      recommended: reviewableCandidateCount > 0,
      message:
        reviewableCandidateCount > 0
          ? `${reviewableCandidateCount} rule candidate(s) for review.`
          : summary.message,
      activeCount: 0,
      needsReviewCount: reviewableCandidateCount,
      ruleLikeFindingsCount,
      titles: meaningful.map((r) => r.title),
    },
    noNewRuleReason: report.noNewRuleRecommended ? report.noNewRuleReason ?? null : null,
    redaction: {
      confidence: redaction.confidence,
      summary: redaction.redactionSummary,
      countsByType: redaction.countsByType,
    },
    note: normalized.note,
  };
}

/**
 * Build the public /api/agent/session response body from an analysis result.
 *
 * Extracted as a pure function so the exact response shape — crucially that
 * `rule_health` is always present and is evaluated whenever rules were loaded —
 * is unit-testable without a DB, auth, or network. The route stays responsible
 * for auth, the approval gate, validation, and persistence; this only shapes the
 * JSON it returns. Behavior is identical to the previous inline construction.
 */
export interface SessionResponseInput {
  rulesLoaded?: unknown;
  rulesFollowed?: unknown;
  rulesViolated?: unknown;
  redactionStatus?: string | null;
}

export interface AgentSessionResponseBody {
  ok: true;
  redaction_status: string | null;
  source_quality: SourceQuality;
  source_quality_label: string;
  parser_confidence: AgentSessionAnalysis["parserConfidence"];
  findings: AgentSessionAnalysis["findings"];
  findings_count: number;
  rules: AgentSessionAnalysis["rules"];
  /** Compact measurability block — objective signals extracted from the session. */
  measurable_signals: MeasurabilitySummary;
  rule_health: RuleHealthReport;
  no_new_rule_reason: string | null;
  server_redaction: AgentSessionAnalysis["redaction"];
  note: string;
  next_step: string;
}

export function buildAgentSessionResponse(
  analysis: AgentSessionAnalysis,
  input: SessionResponseInput = {},
): AgentSessionResponseBody {
  // Rule Health — compare this session against the rules the agent loaded.
  // Evidence-based and conservative; agent self-reports never override findings.
  const rule_health = evaluateRuleHealth({
    rulesLoaded: input.rulesLoaded,
    findings: analysis.findings,
    signals: {
      filesEdited: analysis.parserConfidence.filesEdited,
      commandsDetected: analysis.parserConfidence.commandsDetected,
      turnsDetected: analysis.parserConfidence.turnsDetected,
      parserConfidence: analysis.parserConfidence.confidence,
      // Repetition signals tune retry-prevention so a single ordinary failure is
      // not treated as a violation.
      repeatedCommandFailures: analysis.behavior.repeatedCommands,
      failedCommands: analysis.behavior.failedCommands,
    },
    agentReported: {
      followed: input.rulesFollowed,
      violated: input.rulesViolated,
    },
  });

  return {
    ok: true,
    redaction_status: input.redactionStatus ?? null,
    source_quality: analysis.sourceQuality,
    source_quality_label: analysis.sourceLabel,
    parser_confidence: analysis.parserConfidence,
    findings: analysis.findings,
    findings_count: analysis.findingsCount,
    rules: analysis.rules,
    measurable_signals: analysis.measurableSignals,
    rule_health,
    no_new_rule_reason: analysis.noNewRuleReason,
    server_redaction: analysis.redaction,
    note: analysis.note,
    next_step: analysis.rules.recommended
      ? "Review rule candidates in the dashboard and promote the ones you trust."
      : "No evidence-backed rules were generated from this session. Run again and submit a session with clearer execution evidence.",
  };
}
