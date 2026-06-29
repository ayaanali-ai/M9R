"use client";

import React, { useEffect, useId, useState } from "react";
import type {
  BlackboxReport,
  Finding,
  Recommendation,
} from "@/lib/blackbox-report";
import type { MatchedRule } from "@/lib/rule-engine";
import type { EvidenceLevel, SecuritySignal } from "@/lib/oathlock";
import type { TraceMetrics } from "@/lib/trace-metrics";
import {
  buildAgentInstructionBlock,
  deriveAgentRules,
  expectedImpact,
  recommendationInstruction,
  type ExpectedImpact,
} from "@/lib/agent-instructions";
import type { RuleHealthReport } from "@/lib/rule-health";
import { RuleHealthPanel } from "@/components/report/RuleHealthPanel";

export const evidenceMeta: Record<
  EvidenceLevel,
  { label: string; desc: string; dot: string; chip: string }
> = {
  Observed: {
    label: "Observed",
    desc: "Directly recorded in the source trace.",
    dot: "bg-sky-400",
    chip: "border-sky-400/20 bg-sky-400/[0.07] text-sky-200",
  },
  Correlated: {
    label: "Correlated",
    desc: "Multiple independent trace signals agree.",
    dot: "bg-emerald-400",
    chip: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200",
  },
  Claimed: {
    label: "Claimed",
    desc: "Asserted by the run, not independently verified.",
    dot: "bg-amber-400",
    chip: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  },
  Unprovable: {
    label: "Unprovable",
    desc: "The trace does not contain enough evidence.",
    dot: "bg-zinc-500",
    chip: "border-white/[0.08] bg-white/[0.035] text-zinc-400",
  },
};

const severityChip: Record<"low" | "medium" | "high", string> = {
  high: "border-red-400/20 bg-red-400/[0.07] text-red-200",
  medium: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  low: "border-white/[0.08] bg-white/[0.035] text-zinc-400",
};

const riskChip: Record<"low" | "medium" | "high", string> = {
  low: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200",
  medium: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  high: "border-red-400/20 bg-red-400/[0.07] text-red-200",
};

const severityRank = { high: 3, medium: 2, low: 1 } as const;

function Chip({
  className,
  children,
}: {
  className: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] font-medium leading-none ${className}`}
    >
      {children}
    </span>
  );
}

function EvidenceChip({ level }: { level: EvidenceLevel }) {
  const meta = evidenceMeta[level];
  return (
    <Chip className={meta.chip}>
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} aria-hidden />
      {meta.label}
    </Chip>
  );
}

/**
 * Copy-to-clipboard button with a real success state. Pure UI — caller supplies
 * the text. Used for both the full agent-instruction block and per-rec snippets.
 */
function CopyButton({
  text,
  label = "Copy",
  copiedLabel = "Copied",
  className = "",
  prominent = false,
}: {
  text: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
  prominent?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback for older/locked-down clipboards: a hidden textarea + execCommand.
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch {
        /* give up silently — nothing we can do */
      }
      document.body.removeChild(ta);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  const base = prominent
    ? "inline-flex items-center gap-1.5 rounded-lg bg-[#8f1d2c] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#a62b3b]"
    : "inline-flex items-center gap-1.5 rounded-md border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100";

  return (
    <button type="button" onClick={copy} className={`${base} ${className}`} aria-live="polite">
      {copied ? (
        <>
          <svg className="h-3.5 w-3.5 text-emerald-300" viewBox="0 0 14 14" fill="none" aria-hidden>
            <path d="m2.5 7 2.6 2.6L11.5 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {copiedLabel}
        </>
      ) : (
        <>
          <svg className="h-3.5 w-3.5" viewBox="0 0 14 14" fill="none" aria-hidden>
            <rect x="3" y="3" width="7" height="7" rx="1.3" stroke="currentColor" strokeWidth="1.2" />
            <path d="M5.5 3V2.2A1.2 1.2 0 0 1 6.7 1h4.1A1.2 1.2 0 0 1 12 2.2v4.1a1.2 1.2 0 0 1-1.2 1.2H10" stroke="currentColor" strokeWidth="1.2" />
          </svg>
          {label}
        </>
      )}
    </button>
  );
}

/** Honest "what this would have changed" line shown under a finding. */
function ExpectedImpactLine({ impact }: { impact: ExpectedImpact }) {
  const win = impact.tone === "win";
  return (
    <div
      className={`mt-2.5 flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11px] leading-relaxed ${
        win
          ? "border-emerald-400/20 bg-emerald-400/[0.06] text-emerald-200/90"
          : "border-sky-400/15 bg-sky-400/[0.05] text-sky-200/85"
      }`}
    >
      <svg className="mt-0.5 h-3 w-3 shrink-0" viewBox="0 0 12 12" fill="none" aria-hidden>
        {win ? (
          <path d="M6 1.2 7.6 4.4l3.5.5-2.5 2.5.6 3.5L6 9.7 2.8 11l.6-3.5L.9 4.9l3.5-.5L6 1.2Z" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
        ) : (
          <path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        )}
      </svg>
      <span>
        <span className="font-semibold uppercase tracking-[0.06em] text-[9px] opacity-70">Expected impact · </span>
        {impact.text}
      </span>
    </div>
  );
}

/**
 * The headline CTA: a single block of high-priority rules derived from the
 * report, with a prominent "Copy as Agent Instruction" button and a preview the
 * user can read before pasting into their next Claude/Cursor run.
 */
function AgentInstructionPanel({ report }: { report: BlackboxReport }) {
  const [open, setOpen] = useState(false);
  const block = buildAgentInstructionBlock(report);
  const rules = deriveAgentRules(report);
  if (!block || rules.length === 0) return null;

  return (
    <section className="mt-6 overflow-hidden rounded-xl border border-[#8f1d2c]/30 bg-gradient-to-b from-[#8f1d2c]/[0.10] to-transparent">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
        <div className="min-w-0">
          <div className="font-mono text-[9px] uppercase tracking-[0.16em] text-[#e0909a]">
            Turn this into better agent behavior
          </div>
          <h3 className="mt-1 text-sm font-semibold tracking-[-0.01em] text-zinc-50">
            {rules.length} rule{rules.length === 1 ? "" : "s"} ready to paste into your next run
          </h3>
          <p className="mt-0.5 text-[11px] text-zinc-400">
            Paste at the top of your next Claude/Cursor prompt, or save as <code className="rounded bg-black/30 px-1 py-0.5 text-zinc-300">rules.md</code>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="text-[11px] text-zinc-400 underline-offset-2 hover:text-zinc-200 hover:underline"
          >
            {open ? "Hide" : "Preview"}
          </button>
          <CopyButton text={block} label="Copy as Agent Instruction" copiedLabel="Copied — paste it up top" prominent />
        </div>
      </div>
      {open && (
        <pre className="mx-4 mb-4 overflow-x-auto rounded-lg border border-white/[0.07] bg-black/40 px-3.5 py-3 font-mono text-[11px] leading-relaxed text-zinc-300">
          {block}
        </pre>
      )}
    </section>
  );
}

function SectionHeader({
  eyebrow,
  title,
  count,
  description,
}: {
  eyebrow: string;
  title: string;
  count: number;
  description: string;
}) {
  return (
    <header className="mb-4">
      <div className="font-mono text-[9px] uppercase tracking-[0.16em] text-zinc-600">
        {eyebrow}
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <h3 className="text-base font-semibold tracking-[-0.02em] text-zinc-100">
          {title}
        </h3>
        <span className="rounded bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9px] text-zinc-600">
          {count}
        </span>
      </div>
      <p className="mt-1 max-w-2xl text-xs leading-relaxed text-zinc-500">
        {description}
      </p>
    </header>
  );
}

export function addressedRecommendationIds(
  before: BlackboxReport,
  matched: MatchedRule[],
): Set<string> {
  const matchedTypes = new Set(matched.map((match) => match.rule.leakType));
  const ids = new Set<string>();
  for (const recommendation of before.recommendations) {
    const hit = recommendation.relatedFindingIds?.some((findingId) => {
      const finding = before.findings.find((item) => item.id === findingId);
      return finding && matchedTypes.has(finding.type);
    });
    if (hit) ids.add(recommendation.id);
  }
  return ids;
}

export function deriveAfterReport(
  before: BlackboxReport,
  matched: MatchedRule[],
): BlackboxReport {
  const byType = new Map(matched.map((match) => [match.rule.leakType, match]));
  const updatedFindings = before.findings.map((finding) => {
    const match = byType.get(finding.type);
    return match
      ? {
          ...finding,
          summary: `${finding.summary} Addressed by rule: ${match.reason}`,
          evidenceLevel: "Correlated" as EvidenceLevel,
        }
      : finding;
  });
  const filteredFindings = updatedFindings.filter(
    (finding) => !(byType.has(finding.type) && finding.severity === "high"),
  );
  const remainingHigh = filteredFindings.filter((finding) => finding.severity === "high").length;
  const addressed = addressedRecommendationIds(before, matched);
  const recommendations = before.recommendations.map((recommendation) =>
    addressed.has(recommendation.id)
      ? {
          ...recommendation,
          title: `✓ ${recommendation.title}`,
          description: `${recommendation.description} Addressed by a matched rule.`,
        }
      : recommendation,
  );

  return {
    ...before,
    id: `${before.id}-after`,
    summary:
      filteredFindings.length === 0
        ? `${matched.length} matched rule${matched.length === 1 ? "" : "s"} mitigated all supported findings in this comparison.`
        : `${matched.length} matched rule${matched.length === 1 ? "" : "s"} mitigated supported patterns. ${filteredFindings.length} finding${filteredFindings.length === 1 ? "" : "s"} remain for review.`,
    findings: filteredFindings,
    recommendations,
    overallRisk:
      remainingHigh >= 2 || before.securitySignals.some((signal) => signal.severity === "high")
        ? "high"
        : remainingHigh === 1 || filteredFindings.length >= 3 || before.securitySignals.length >= 2
          ? "medium"
          : "low",
  };
}

export interface BlackboxReportViewProps {
  report: BlackboxReport;
  label?: string;
  /**
   * Called when the user saves a recommendation/finding as a rule. May be async
   * (e.g. a real API call); the button reflects its pending/success/error state.
   * Reject the promise to surface an inline error.
   */
  onCreateRule?: (item: Recommendation | Finding) => void | Promise<void>;
  /**
   * Called when the user applies an MTM/security signal as a guarding rule.
   * May be async; the button reflects pending/success/error. When omitted, the
   * signal's recommended action is shown but no apply button is rendered.
   */
  onApplySignal?: (signal: SecuritySignal) => void | Promise<void>;
  addressedRecIds?: Set<string>;
  /**
   * Honest run metrics. When provided, each finding shows an "Expected impact"
   * line grounded in real numbers (avoided retries, wasted tokens/cost). Omit
   * it and impacts degrade gracefully to qualitative wins or hide entirely.
   */
  metrics?: TraceMetrics;
  compact?: boolean;
  /**
   * Secondary "Evidence details" mode. Suppresses the big report hero (summary,
   * metric row, agent-instruction CTA) so this view supports the primary rule
   * workflow instead of competing with it. Source profile + parser confidence
   * stay (as the evidence basis); sections render underneath.
   */
  secondary?: boolean;
  /**
   * Optional Rule Health result from /api/agent/session. When provided, a
   * RuleHealthPanel is shown so a human can see how the rules this session
   * loaded fared. Omitted in the plain analyze flow (no rules loaded).
   */
  ruleHealth?: RuleHealthReport | null;
}

export function BlackboxReportView({
  report,
  label,
  onCreateRule,
  onApplySignal,
  addressedRecIds,
  metrics,
  compact = false,
  secondary = false,
  ruleHealth,
}: BlackboxReportViewProps) {
  const reportId = useId().replace(/:/g, "");
  const [creatingId, setCreatingId] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  // Inline error for a failed save (e.g. not signed in), keyed by item id.
  const [createError, setCreateError] = useState<{ id: string; message: string } | null>(null);
  // Per-signal apply state for MTM "adjustments".
  const [signalState, setSignalState] = useState<Record<string, "applying" | "applied" | string>>({});
  // Scroll-spy: which section is currently in view (drives the sticky index).
  const [activeSection, setActiveSection] = useState<string>("evidence");
  const findings = [...report.findings].sort(
    (a, b) => severityRank[b.severity] - severityRank[a.severity],
  );
  const highCount = findings.filter((finding) => finding.severity === "high").length;
  const evidenceCounts = findings.reduce<Record<EvidenceLevel, number>>(
    (counts, finding) => {
      counts[finding.evidenceLevel] += 1;
      return counts;
    },
    { Claimed: 0, Observed: 0, Correlated: 0, Unprovable: 0 },
  );
  const sectionId = (name: string) => `${reportId}-${name}`;

  // Track the section nearest the top of the viewport so the sticky index can
  // highlight it. Skipped in compact mode (no aside is rendered).
  useEffect(() => {
    if (compact) return;
    const names = ["evidence", "handoffs", "security", "recommendations"];
    const els = names
      .map((name) => document.getElementById(`${reportId}-${name}`))
      .filter((el): el is HTMLElement => el != null);
    if (els.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        // Choose the topmost intersecting section for a stable active state.
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) {
          const name = visible.target.id.replace(`${reportId}-`, "");
          setActiveSection(name);
        }
      },
      // Bias the "active" line toward the upper third of the viewport.
      { rootMargin: "-12% 0px -70% 0px", threshold: [0, 1] },
    );
    els.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [compact, reportId]);

  async function createRule(recommendation: Recommendation) {
    if (!onCreateRule) return;
    setCreatingId(recommendation.id);
    setCreatedId(null);
    setCreateError(null);
    try {
      // Await the handler so the UI reflects real persistence, not an optimistic
      // guess. A thrown/rejected handler surfaces an inline error.
      await onCreateRule(recommendation);
      setCreatedId(recommendation.id);
      window.setTimeout(
        () => setCreatedId((id) => (id === recommendation.id ? null : id)),
        2000,
      );
    } catch (err) {
      setCreateError({
        id: recommendation.id,
        message: err instanceof Error ? err.message : "Could not save the rule.",
      });
    } finally {
      setCreatingId(null);
    }
  }

  // Apply an MTM/security signal as a guarding rule. Mirrors createRule's
  // await-real-persistence pattern, with per-signal state.
  async function applySignal(signal: SecuritySignal) {
    if (!onApplySignal) return;
    setSignalState((s) => ({ ...s, [signal.id]: "applying" }));
    try {
      await onApplySignal(signal);
      setSignalState((s) => ({ ...s, [signal.id]: "applied" }));
    } catch (err) {
      setSignalState((s) => ({
        ...s,
        [signal.id]: err instanceof Error ? err.message : "Could not apply.",
      }));
    }
  }

  return (
    <article className={`blackbox-report ${compact ? "blackbox-report-compact" : ""}`}>
      {secondary ? (
        // Evidence-details mode: no competing hero. Keep only the source profile
        // and parser confidence as the basis for the findings below.
        <div className="space-y-0">
          <InputProfileStrip report={report} />
          <ParserConfidenceStrip report={report} />
        </div>
      ) : (
        <header className="report-hero">
          <div className="flex flex-wrap items-center gap-2">
            {label && (
              <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-zinc-500">
                {label}
              </span>
            )}
            <Chip className={riskChip[report.overallRisk]}>{report.overallRisk} risk</Chip>
            <span className="font-mono text-[10px] text-zinc-600">
              {report.traceSessionId}
            </span>
          </div>
          <h2 className="mt-4 max-w-4xl text-balance text-xl font-semibold leading-[1.25] tracking-[-0.03em] text-zinc-50 sm:text-[1.65rem]">
            {report.summary}
          </h2>
          <div className="report-metrics mt-6">
            <ReportMetric label="Findings" value={report.findings.length} detail={highCount ? `${highCount} high severity` : "No high severity"} tone={highCount ? "warn" : "neutral"} />
            <ReportMetric label="Model handoffs" value={report.modelHandoffs.length} detail="Observed transitions" />
            <ReportMetric label="Security signals" value={report.securitySignals.length} detail="Evidence-backed" />
            <ReportMetric label="Open actions" value={report.recommendations.length} detail="Recommended next steps" />
          </div>

          <InputProfileStrip report={report} />

          <ParserConfidenceStrip report={report} />

          {/* The headline "this actually helps" CTA — copy rules into the next run. */}
          {!compact && <AgentInstructionPanel report={report} />}
        </header>
      )}

      {/* Rule health — only when this session evaluated loaded workspace rules. */}
      {ruleHealth && !compact && (
        <div className="mt-6">
          <RuleHealthPanel ruleHealth={ruleHealth} />
        </div>
      )}

      <div className={`report-layout ${compact ? "report-layout-compact" : ""}`}>
        <div className="min-w-0">
          <ReportSection id={sectionId("evidence")}>
            <SectionHeader
              eyebrow="01 / Evidence"
              title="Evidence analysis"
              count={findings.length}
              description="Findings are ordered by severity. Every claim includes the strength of the supporting trace data."
            />
            <div className="space-y-2">
              {findings.length === 0 ? (
                <ReportEmpty
                  title="No findings detected"
                  body="The trace did not trigger a supported waste or risk pattern."
                />
              ) : (
                findings.map((finding) => (
                  <FindingRow key={finding.id} finding={finding} metrics={metrics} />
                ))
              )}
            </div>
          </ReportSection>

          <ReportSection id={sectionId("handoffs")}>
            <SectionHeader
              eyebrow="02 / Routing"
              title="Model handoffs"
              count={report.modelHandoffs.length}
              description="Sequential model changes recorded during the run."
            />
            {report.modelHandoffs.length === 0 ? (
              <ReportEmpty
                title="No model switches"
                body="A single model identity was observed, or the trace did not contain model metadata."
              />
            ) : (
              <div className="report-list">
                {report.modelHandoffs.map((handoff, index) => (
                  <div key={handoff.id} className="handoff-row">
                    <div className="handoff-track" aria-hidden>
                      <span className="handoff-node" />
                      {index < report.modelHandoffs.length - 1 && <span className="handoff-line" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-zinc-300">
                        <span>{handoff.fromModel ?? "unknown model"}</span>
                        <span className="text-[#b75b67]">→</span>
                        <span>{handoff.toModel ?? "unknown model"}</span>
                      </div>
                      <div className="mt-1 text-[11px] text-zinc-600">
                        Step {handoff.fromStep} to step {handoff.toStep}
                      </div>
                    </div>
                    <EvidenceChip level={handoff.evidenceLevel} />
                  </div>
                ))}
              </div>
            )}
          </ReportSection>

          <ReportSection id={sectionId("security")}>
            <SectionHeader
              eyebrow="03 / Security"
              title="Security signals"
              count={report.securitySignals.length}
              description="Operational signals, presented without overstating certainty."
            />
            {report.securitySignals.length === 0 ? (
              <ReportEmpty
                title="No security signals"
                body="No supported security pattern was observed in this trace."
              />
            ) : (
              <div className="space-y-2">
                {report.securitySignals.map((signal) => (
                  <article key={signal.id} className="report-row p-4">
                    <div className="flex items-start gap-3">
                      <span
                        className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                          signal.severity === "high"
                            ? "bg-red-400"
                            : signal.severity === "medium"
                              ? "bg-amber-400"
                              : "bg-zinc-500"
                        }`}
                        aria-hidden
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-sm font-medium tracking-[-0.01em] text-zinc-100">
                            {signal.title}
                          </h4>
                          <span className="font-mono text-[9px] text-zinc-600">
                            {signal.kind}
                          </span>
                        </div>
                        <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-zinc-400">
                          {signal.description}
                        </p>
                        {signal.recommendedAction && (
                          <div className="mt-3 border-t border-white/[0.055] pt-3">
                            <div className="flex gap-2 text-[11px] leading-relaxed">
                              <span className="shrink-0 text-zinc-600">Adjustment</span>
                              <span className="text-zinc-400">{signal.recommendedAction}</span>
                            </div>
                            {/* One-click "adjustment": turn the signal into a guarding rule. */}
                            {onApplySignal && (
                              <div className="mt-2.5 flex items-center gap-2">
                                {signalState[signal.id] === "applied" ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300">
                                    <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" aria-hidden>
                                      <path d="m2.5 6 2.2 2.2L9.5 3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                                    </svg>
                                    Rule created
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => applySignal(signal)}
                                    disabled={signalState[signal.id] === "applying"}
                                    className="blackbox-action"
                                  >
                                    <span className="blackbox-action-content">
                                      {signalState[signal.id] === "applying" ? "Applying…" : "Apply as rule"}
                                    </span>
                                  </button>
                                )}
                                {typeof signalState[signal.id] === "string" &&
                                  !["applying", "applied"].includes(signalState[signal.id]) && (
                                    <span className="text-[10px] text-red-300/80">{signalState[signal.id]}</span>
                                  )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <Chip className={severityChip[signal.severity]}>{signal.severity}</Chip>
                        {signal.heuristic && (
                          <span className="text-[9px] text-zinc-600">heuristic</span>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </ReportSection>

          <ReportSection id={sectionId("recommendations")} last>
            <SectionHeader
              eyebrow="04 / Actions"
              title="Recommendations"
              count={report.recommendations.length}
              description="Concrete next steps tied back to this report's evidence."
            />
            {report.recommendations.length === 0 ? (
              <ReportEmpty
                title="No recommendations"
                body="No action is required from the supported findings in this report."
              />
            ) : (
              <div className="space-y-2" aria-live="polite">
                {report.recommendations.map((recommendation, index) => {
                  const addressed = addressedRecIds?.has(recommendation.id);
                  const creating = creatingId === recommendation.id;
                  const created = createdId === recommendation.id;
                  return (
                    <article key={recommendation.id} className="recommendation-row">
                      <span className="recommendation-index">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-sm font-medium tracking-[-0.01em] text-zinc-100">
                            {recommendation.title}
                          </h4>
                          <Chip className={severityChip[recommendation.priority]}>
                            {recommendation.priority}
                          </Chip>
                        </div>
                        <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-zinc-400">
                          {recommendation.description}
                        </p>
                        {createError?.id === recommendation.id && (
                          <p className="mt-1.5 text-[11px] text-red-300/90" role="alert">
                            {createError.message}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {/* Always available: copy this single rule as an agent instruction. */}
                        {(() => {
                          const snippet = recommendationInstruction(report, recommendation.id);
                          return snippet ? (
                            <CopyButton text={snippet} label="Copy instruction" copiedLabel="Copied" />
                          ) : null;
                        })()}
                        {addressed ? (
                          <Chip className="border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200">
                            Rule applied
                          </Chip>
                        ) : onCreateRule ? (
                          <button
                            type="button"
                            onClick={() => createRule(recommendation)}
                            disabled={creating}
                            className={`blackbox-action ${created ? "blackbox-action-success" : ""}`}
                          >
                            <span className="blackbox-action-content">
                              {creating ? "Creating…" : created ? "Rule created" : "Create rule"}
                            </span>
                          </button>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </ReportSection>
        </div>

        {!compact && (
          <aside className="report-aside" aria-label="Report summary">
            <div className="report-aside-sticky">
              <div className="report-aside-block">
                <div className="report-aside-title">Report index</div>
                <nav className="mt-2 space-y-0.5">
                  {[
                    ["evidence", "Evidence analysis", report.findings.length],
                    ["handoffs", "Model handoffs", report.modelHandoffs.length],
                    ["security", "Security signals", report.securitySignals.length],
                    ["recommendations", "Recommendations", report.recommendations.length],
                  ].map(([id, text, count]) => (
                    <a
                      key={id}
                      href={`#${sectionId(String(id))}`}
                      className="report-index-link"
                      data-active={activeSection === id}
                      aria-current={activeSection === id ? "true" : undefined}
                    >
                      <span>{text}</span>
                      <span className="report-index-count font-mono text-[9px] text-zinc-700">{count}</span>
                    </a>
                  ))}
                </nav>
              </div>

              <div className="report-aside-block">
                <div className="report-aside-title">Evidence model</div>
                <div className="mt-3 space-y-3">
                  {(Object.keys(evidenceMeta) as EvidenceLevel[]).map((level) => (
                    <div key={level} className="flex items-start gap-2.5">
                      <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${evidenceMeta[level].dot}`} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-zinc-300">{level}</span>
                          <span className="font-mono text-[9px] text-zinc-700">{evidenceCounts[level]}</span>
                        </div>
                        <p className="mt-0.5 text-[10px] leading-relaxed text-zinc-600">
                          {evidenceMeta[level].desc}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </aside>
        )}
      </div>
    </article>
  );
}

function FindingRow({ finding, metrics }: { finding: Finding; metrics?: TraceMetrics }) {
  const impact = expectedImpact(finding, metrics);
  return (
    <article className="report-row p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-medium tracking-[-0.01em] text-zinc-100">
              {finding.title}
            </h4>
            <EvidenceChip level={finding.evidenceLevel} />
          </div>
          <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-zinc-400">
            {finding.summary}
          </p>
          {/* Honest "what fixing this would have changed in this run". */}
          {impact && <ExpectedImpactLine impact={impact} />}
        </div>
        <Chip className={`shrink-0 ${severityChip[finding.severity]}`}>
          {finding.severity}
        </Chip>
      </div>
      {finding.evidence.length > 0 && (
        <details className="report-details group mt-3">
          <summary>
            <Chevron />
            <span>
              {finding.evidence.length} evidence item
              {finding.evidence.length > 1 ? "s" : ""}
            </span>
          </summary>
          <ol className="mt-2 space-y-1.5 rounded-lg bg-black/20 px-3 py-2.5 font-mono text-[10px] leading-relaxed text-zinc-500">
            {finding.evidence.map((item, index) => (
              <li key={index} className="flex gap-2 break-words">
                <span className="text-zinc-700">{String(index + 1).padStart(2, "0")}</span>
                <span>{item}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </article>
  );
}

function ReportSection({
  id,
  last = false,
  children,
}: {
  id: string;
  last?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className={`blackbox-section scroll-mt-20 py-7 sm:py-8 ${last ? "" : "border-b border-white/[0.055]"}`}
    >
      {children}
    </section>
  );
}

function ReportMetric({
  label,
  value,
  detail,
  tone = "neutral",
}: {
  label: string;
  value: number;
  detail: string;
  tone?: "neutral" | "warn";
}) {
  return (
    <div className="report-metric">
      <div className="font-mono text-xl font-medium tabular-nums tracking-[-0.045em] text-zinc-100">
        {value}
      </div>
      <div className="mt-1 text-[10px] font-medium text-zinc-400">{label}</div>
      <div className={`mt-0.5 text-[9px] ${tone === "warn" ? "text-red-300/70" : "text-zinc-600"}`}>
        {detail}
      </div>
    </div>
  );
}

const PARSER_CONFIDENCE_TONE: Record<string, string> = {
  high: "border-emerald-500/30 bg-emerald-500/[0.07] text-emerald-300",
  medium: "border-amber-500/30 bg-amber-500/[0.07] text-amber-300",
  low: "border-orange-500/30 bg-orange-500/[0.07] text-orange-300",
  none: "border-zinc-500/30 bg-zinc-500/[0.07] text-zinc-300",
};

/**
 * Parser-confidence strip — shown at the top of every report so the reader can
 * verify what OathLock actually extracted before trusting any finding.
 */
/**
 * Honest "how this session came in" strip: input format, detected source,
 * source quality, what was extracted, and what is unavailable. Uses only the
 * detection profile — never claims exact cost/tokens without metadata.
 */
function InputProfileStrip({ report }: { report: BlackboxReport }) {
  const ip = report.inputProfile;
  if (!ip) return null;
  const qualityTone =
    ip.sourceQuality === "strong"
      ? "border-emerald-500/30 text-emerald-300"
      : ip.sourceQuality === "medium"
        ? "border-amber-500/30 text-amber-300"
        : ip.sourceQuality === "limited"
          ? "border-orange-500/30 text-orange-300"
          : "border-zinc-600/40 text-zinc-400";

  return (
    <div className="mt-6 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md border border-white/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-300">
          Input format: {ip.formatLabel}
        </span>
        <span className="rounded-md border border-white/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-300">
          Source: {ip.sourceLabel}
        </span>
        <span className={`rounded-md border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.14em] ${qualityTone}`}>
          Source quality: {ip.sourceQualityLabel}
        </span>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {ip.extracted.length > 0 && (
          <div>
            <div className="text-[9px] uppercase tracking-[0.14em] text-zinc-500">Extracted</div>
            <ul className="mt-1 space-y-0.5 text-[11px] text-zinc-300">
              {ip.extracted.map((e, i) => (
                <li key={i}>• {e}</li>
              ))}
            </ul>
          </div>
        )}
        {ip.unavailable.length > 0 && (
          <div>
            <div className="text-[9px] uppercase tracking-[0.14em] text-zinc-500">Unavailable</div>
            <ul className="mt-1 space-y-0.5 text-[11px] text-zinc-500">
              {ip.unavailable.map((e, i) => (
                <li key={i}>• {e}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function ParserConfidenceStrip({ report }: { report: BlackboxReport }) {
  const pc = report.parserConfidence;
  if (!pc) return null;
  const tone = PARSER_CONFIDENCE_TONE[pc.confidence] ?? PARSER_CONFIDENCE_TONE.none;

  const stat = (label: string, value: React.ReactNode) => (
    <div className="flex flex-col">
      <span className="font-mono text-sm tabular-nums text-zinc-100">{value}</span>
      <span className="text-[9px] uppercase tracking-[0.14em] text-zinc-500">{label}</span>
    </div>
  );

  return (
    <div className="mt-6 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-md border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.14em] ${tone}`}>
          Parser confidence: {pc.confidence}
        </span>
        <span className="text-[11px] text-zinc-400">{pc.reason}</span>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-6">
        {stat("Turns", pc.turnsDetected)}
        {stat("Commands", pc.commandsDetected)}
        {stat("Failed cmds", pc.failedCommandsDetected)}
        {stat("Files", pc.filesMentioned)}
        {stat("Metadata", pc.metadataDetected ? "Yes" : "No")}
        {stat("Usage fields", pc.usageFieldsDetected ? "Yes" : "No")}
      </div>
      {report.noNewRuleRecommended && (
        <p className="mt-3 border-t border-white/[0.06] pt-3 text-[11px] text-zinc-400">
          {report.noNewRuleReason ??
            "No high-confidence repeat patterns found. No new workspace rule recommended from this session."}
        </p>
      )}
    </div>
  );
}

function ReportEmpty({ title, body }: { title: string; body: string }) {
  return (
    <div className="report-empty">
      <span className="report-empty-mark" aria-hidden />
      <div>
        <div className="text-sm font-medium text-zinc-300">{title}</div>
        <p className="mt-1 text-xs leading-relaxed text-zinc-600">{body}</p>
      </div>
    </div>
  );
}

function Chevron() {
  return (
    <svg
      className="h-3.5 w-3.5 text-zinc-600 transition-transform duration-150 group-open:rotate-90"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden
    >
      <path
        d="m6 4 4 4-4 4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function deltaTone(before: number, after: number) {
  if (after === before) return "text-zinc-300";
  return after < before ? "text-emerald-300" : "text-red-300";
}

export function ReportDelta({
  before,
  after,
}: {
  before: BlackboxReport;
  after: BlackboxReport;
}) {
  const rows = [
    { label: "Findings", before: before.findings.length, after: after.findings.length },
    {
      label: "High severity",
      before: before.findings.filter((finding) => finding.severity === "high").length,
      after: after.findings.filter((finding) => finding.severity === "high").length,
    },
    {
      label: "Open actions",
      before: before.recommendations.filter((item) => !item.title.startsWith("✓")).length,
      after: after.recommendations.filter((item) => !item.title.startsWith("✓")).length,
    },
  ];

  return (
    <section className="blackbox-delta">
      <div>
        <div className="font-mono text-[9px] uppercase tracking-[0.16em] text-emerald-300/70">
          Rule impact
        </div>
        <h3 className="mt-1.5 text-base font-semibold tracking-[-0.02em] text-zinc-100">
          What changed
        </h3>
        <p className="mt-1 text-xs text-zinc-500">
          Differences are derived from matched rules, not projected savings.
        </p>
      </div>
      <div className="grid flex-1 gap-px overflow-hidden rounded-xl bg-white/[0.06] sm:grid-cols-3">
        {rows.map((row) => (
          <div key={row.label} className="bg-[#0c0c0d] px-4 py-3">
            <div className="text-[10px] text-zinc-500">{row.label}</div>
            <div className="mt-1.5 flex items-baseline gap-2 font-mono text-sm tabular-nums">
              <span className="text-zinc-500">{row.before}</span>
              <span className="text-zinc-700">→</span>
              <span className={`font-semibold ${deltaTone(row.before, row.after)}`}>
                {row.after}
              </span>
              {row.before > row.after && (
                <span className="ml-auto text-[9px] text-emerald-300/70">
                  −{row.before - row.after}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function ReportComparison({
  before,
  after,
  addressedRecIds,
}: {
  before: BlackboxReport;
  after: BlackboxReport;
  addressedRecIds?: Set<string>;
}) {
  const [view, setView] = useState<"before" | "after" | "compare">("after");

  return (
    <div className="space-y-4">
      <div className="report-comparison-bar">
        <div>
          <div className="text-sm font-semibold tracking-[-0.01em] text-zinc-100">
            Rule comparison
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-600">
            Inspect the baseline, mitigated result, or both.
          </div>
        </div>
        <div className="report-view-switcher" role="tablist" aria-label="Report comparison view">
          {[
            ["before", "Baseline"],
            ["after", "With rules"],
            ["compare", "Compare"],
          ].map(([value, text]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={view === value}
              onClick={() => setView(value as typeof view)}
              className={view === value ? "report-view-active" : ""}
            >
              {text}
            </button>
          ))}
        </div>
      </div>

      <ReportDelta before={before} after={after} />

      <div key={view} className="report-view-transition">
        {view === "before" && (
          <BlackboxReportView
            report={before}
            label="Baseline"
            addressedRecIds={addressedRecIds}
          />
        )}
        {view === "after" && <BlackboxReportView report={after} label="With rules" />}
        {view === "compare" && (
          <div className="grid gap-4 xl:grid-cols-2">
            <BlackboxReportView
              report={before}
              label="Baseline"
              addressedRecIds={addressedRecIds}
              compact
            />
            <BlackboxReportView report={after} label="With rules" compact />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Cumulative workspace-rules banner. Honest and motivational:
 *  - With rules that cover patterns in this run → a green "win" ("N rules,
 *    M already guard patterns seen here").
 *  - With rules but no overlap → neutral encouragement to add the missing ones.
 *  - With no rules yet → a nudge to copy the block above and start rules.md.
 *
 * `activeRuleCount` and `coveredInThisRun` are computed by the caller from real
 * data (GET /api/rules), never fabricated. `loading` shows a quiet placeholder.
 */
export function WorkspaceRulesSummary({
  activeRuleCount,
  coveredInThisRun,
  generatedRuleCount,
  loading = false,
}: {
  /** Existing rules persisted in the workspace (not the ones generated here). */
  activeRuleCount: number;
  /** Existing workspace rules whose pattern appears in this session. */
  coveredInThisRun: number;
  /** Rules generated from THIS session's report (promotable, not yet active). */
  generatedRuleCount: number;
  loading?: boolean;
}) {
  if (loading) {
    return <div className="h-14 animate-pulse rounded-xl border border-white/[0.06] bg-white/[0.02]" />;
  }

  const win = coveredInThisRun > 0;

  // Three clearly separated facts, never conflated:
  //   A. rules generated from this session (promotable)
  //   B. existing active workspace rules
  //   C. how many existing workspace rules matched this session
  return (
    <section className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3">
      <div className="grid gap-px overflow-hidden rounded-lg border border-white/[0.06] bg-white/[0.06] sm:grid-cols-3">
        <RuleCountCell
          value={generatedRuleCount}
          label="Generated from this session"
          tone={generatedRuleCount > 0 ? "accent" : "neutral"}
        />
        <RuleCountCell value={activeRuleCount} label="Active workspace rules" tone="neutral" />
        <RuleCountCell
          value={coveredInThisRun}
          label="Workspace rules matching this session"
          tone={win ? "win" : "neutral"}
        />
      </div>
      <p className="mt-2.5 text-[11px] leading-relaxed text-zinc-400">
        {generatedRuleCount > 0 ? (
          <>
            This report generated {generatedRuleCount} new rule{generatedRuleCount === 1 ? "" : "s"} you
            can promote.{" "}
          </>
        ) : null}
        {win ? (
          <span className="text-emerald-200/90">
            {coveredInThisRun} existing workspace rule{coveredInThisRun === 1 ? "" : "s"} already
            guard{coveredInThisRun === 1 ? "s" : ""} a pattern seen in this session.
          </span>
        ) : activeRuleCount > 0 ? (
          "No existing workspace rules matched this session — promote the generated rules above to start guarding it."
        ) : (
          "No active workspace rules yet — promote the generated rules above to start your guardrails."
        )}
      </p>
    </section>
  );
}

function RuleCountCell({
  value,
  label,
  tone,
}: {
  value: number;
  label: string;
  tone: "accent" | "win" | "neutral";
}) {
  const valueTone =
    tone === "win" ? "text-emerald-300" : tone === "accent" ? "text-[#e0909a]" : "text-zinc-100";
  return (
    <div className="bg-[#0c0c0d] px-3 py-2.5">
      <div className={`font-mono text-lg font-medium tabular-nums ${valueTone}`}>{value}</div>
      <div className="mt-0.5 text-[10px] leading-tight text-zinc-500">{label}</div>
    </div>
  );
}

export function ReportLoadingState() {
  return (
    <div className="report-loading" role="status" aria-label="Generating Blackbox Report">
      <div className="h-2 w-24 rounded bg-white/[0.06]" />
      <div className="mt-5 h-7 w-4/5 rounded-md bg-white/[0.07]" />
      <div className="mt-2 h-7 w-2/3 rounded-md bg-white/[0.05]" />
      <div className="mt-7 grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-white/[0.05] sm:grid-cols-4">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="h-20 bg-[#0c0c0d]" />
        ))}
      </div>
      <div className="mt-8 space-y-2">
        {[0, 1, 2].map((item) => (
          <div key={item} className="h-20 rounded-xl bg-white/[0.035]" />
        ))}
      </div>
      <span className="sr-only">Generating report</span>
    </div>
  );
}

export function ReportStartState() {
  return (
    <div className="report-start-state">
      <div className="report-start-glyph" aria-hidden>
        <span />
        <span />
        <span />
      </div>
      <h3 className="mt-5 text-sm font-medium text-zinc-300">Report workspace ready</h3>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-zinc-600">
        Select a trace and generate a report. Evidence, routing, security signals, and actions will appear here.
      </p>
    </div>
  );
}
