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
import { generateRulesFromReport, summarizeRuleGeneration } from "@/lib/generated-rules";
import { dedupeRules } from "@/lib/rule-deduplication";
import type { SourceQuality } from "@/lib/session-input-detection";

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
  rules: {
    recommended: boolean;
    message: string;
    activeCount: number;
    needsReviewCount: number;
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

  return {
    sourceQuality: normalized.detection.sourceQuality,
    sourceLabel: normalized.detection.sourceLabel ?? normalized.detection.source,
    parserConfidence: {
      confidence: report.parserConfidence.confidence,
      reason: report.parserConfidence.reason,
      turnsDetected: report.parserConfidence.turnsDetected,
      commandsDetected: report.parserConfidence.commandsDetected,
      filesEdited: report.parserConfidence.filesEdited,
      usageFieldsDetected: report.parserConfidence.usageFieldsDetected,
    },
    findings: report.findings.map((f) => ({
      type: f.type,
      title: f.title,
      severity: f.severity,
      evidenceLevel: f.evidenceLevel,
    })),
    findingsCount: report.findings.length,
    rules: {
      recommended: summary.recommended,
      message: summary.message,
      activeCount: summary.activeCount,
      needsReviewCount: summary.needsReviewCount,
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
