"use client";

/**
 * Blackbox Report — for a freshly uploaded trace.
 *
 * This is the destination of the upload page's "Generate Blackbox Report" CTA.
 * The trace is handed off via sessionStorage (see lib/trace-handoff) so it
 * arrives here "pre-loaded" — the user lands straight on a generating report,
 * no re-entry of data required.
 *
 * States: generating → report (success) → no-trace / error fallbacks. Each one
 * gives the user a clear way forward (back to upload).
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import BackLink from "@/components/product/BackLink";
import { generateBlackboxReport, type BlackboxReport } from "@/lib/blackbox-report";
import { normalizeToTrace } from "@/lib/normalize-trace";
import { computeTraceMetrics, formatTokens, formatUsd, type TraceMetrics } from "@/lib/trace-metrics";
import { BlackboxReportView, ReportLoadingState, WorkspaceRulesSummary } from "@/components/BlackboxReportView";
import RulesWorkbench from "@/components/report/RulesWorkbench";
import { generateRulesFromReport } from "@/lib/generated-rules";
import { dedupeRules } from "@/lib/rule-deduplication";
import { coveredFindingCount } from "@/lib/agent-instructions";
import type { Finding, Recommendation } from "@/lib/blackbox-report";
import type { SecuritySignal, Trace } from "@/lib/oathlock";
import { recordRun, buildRunRecord } from "@/lib/run-history";
import { takePendingTrace, type AgentKind } from "@/lib/trace-handoff";
import { normalizeAgentKind } from "@/lib/agent-targets";

/**
 * Persist a recommendation/finding as a rule via POST /api/rules.
 *
 * The report shown here is generated in-browser and was never stored, so its
 * client-side id isn't a DB UUID — the service simply records no source report
 * in that case. The rule itself still saves and shows up in the Rules section.
 * Throws on failure so the report view can show an inline error.
 */
async function persistRule(report: BlackboxReport, item: Recommendation | Finding): Promise<void> {
  // Findings carry { type, severity, summary }; recommendations carry { priority }.
  const isFinding = "type" in item;
  const payload = {
    title: "title" in item ? item.title : "Captured rule",
    leakType: isFinding ? item.type : "custom",
    severity: isFinding ? item.severity : item.priority === "low" ? "low" : item.priority === "high" ? "high" : "medium",
    description: isFinding ? item.summary : item.description,
    evidenceLevel: isFinding ? item.evidenceLevel : "Observed",
  };

  await postRule(payload, report.id);
}

/**
 * Apply an MTM/security signal as a guarding rule. The "adjustment" builders
 * can act on directly from the report's security section.
 */
async function persistSignal(report: BlackboxReport, signal: SecuritySignal): Promise<void> {
  await postRule(
    {
      title: `Guard: ${signal.title}`,
      leakType: signal.kind,
      severity: signal.severity,
      description: signal.description,
      fixNow: signal.recommendedAction ?? undefined,
      evidenceLevel: signal.evidenceLevel,
    },
    report.id,
  );
}

/** Shared POST to /api/rules with friendly error handling. */
async function postRule(payload: Record<string, unknown>, sourceReportId: string): Promise<void> {
  const res = await fetch("/api/rules", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, sourceReportId }),
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    // Friendly message for the most common case (not signed in).
    throw new Error(res.status === 401 ? "Sign in to save rules to your workspace." : json.error || "Could not save the rule.");
  }
}

type ViewState =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "error"; message: string }
  | { kind: "ready"; report: BlackboxReport; usage: TraceMetrics; trace: Trace; fileName: string | null; agent: AgentKind | null };

/** Active-rules summary state, fetched in the background after the report loads. */
type RulesSummary =
  | { kind: "loading" }
  | { kind: "ready"; activeRuleCount: number; leakTypes: string[] }
  | { kind: "skipped" }; // not signed in / unavailable — hide the banner

export default function UploadedReportPage() {
  const [state, setState] = useState<ViewState>({ kind: "loading" });
  const [rules, setRules] = useState<RulesSummary>({ kind: "loading" });
  // Guard against React 18 StrictMode double-invocation consuming the hand-off
  // twice (takePendingTrace clears storage on read).
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    const pending = takePendingTrace();

    (async () => {
      if (!pending) {
        setState({ kind: "empty" });
        return;
      }
      try {
        const trace = normalizeToTrace(JSON.parse(pending.raw));
        const report = await generateBlackboxReport(trace);
        const usage = computeTraceMetrics(trace);

        // Record the run so it shows up in the Improvement / history views.
        recordRun(
          buildRunRecord({
            metrics: usage,
            sessionId: report.traceSessionId,
            taskSummary: trace.taskSummary || "Untitled run",
            findings: report.findings.length,
            highSeverity: report.findings.filter((f) => f.severity === "high").length,
            rulesApplied: 0,
            highSeverityAddressed: 0,
          }),
        );

        setState({ kind: "ready", report, usage, trace, fileName: pending.fileName, agent: pending.agent ? normalizeAgentKind(pending.agent) : null });

        // Fetch the user's active rules so we can show an honest "your rules
        // already guard N of this run's patterns" banner. Best-effort: any
        // failure (e.g. not signed in) simply hides the banner.
        try {
          const res = await fetch("/api/rules");
          if (res.ok) {
            const json = (await res.json()) as { rules?: Array<{ leakType?: string }> };
            const leakTypes = (json.rules ?? [])
              .map((r) => r.leakType)
              .filter((t): t is string => Boolean(t));
            setRules({ kind: "ready", activeRuleCount: json.rules?.length ?? 0, leakTypes });
          } else {
            setRules({ kind: "skipped" });
          }
        } catch {
          setRules({ kind: "skipped" });
        }
      } catch (err) {
        setState({
          kind: "error",
          message:
            err instanceof Error
              ? err.message
              : "The trace could not be parsed into a report.",
        });
      }
    })();
  }, []);

  return (
    <main className="min-h-screen bg-[#0a0a0a] text-[#ededed]">
      <div className="mx-auto max-w-5xl px-6 py-10">
        {/* Breadcrumb / back affordance — always present so the user is never stuck. */}
        <BackLink href="/dashboard" label="Back to dashboard" />

        {state.kind === "loading" && (
          <div className="mt-8">
            <h1 className="text-2xl font-semibold tracking-tight">Generating report…</h1>
            <p className="mt-2 text-sm text-zinc-500">
              Running detectors over your trace. This takes a few seconds.
            </p>
            <div className="mt-8">
              <ReportLoadingState />
            </div>
          </div>
        )}

        {state.kind === "empty" && (
          <Fallback
            title="No trace to report on"
            body="This page renders a report from a trace you just uploaded. Head back and load one to get started."
          />
        )}

        {state.kind === "error" && (
          <Fallback
            title="Couldn't generate the report"
            body={state.message}
            tone="error"
          />
        )}

        {state.kind === "ready" && (
          <div className="mt-7 space-y-6">
            {/* ONE primary report header. The source line replaces the old
                "Blackbox Report" eyebrow so there's no second report identity. */}
            <header className="flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-0">
                <h1 className="text-2xl font-semibold tracking-tight">
                  {state.report.taskSummary || "Untitled run"}
                </h1>
                <p className="mt-1.5 text-[12px] leading-relaxed text-zinc-400">
                  {sourceLine(state.report)}
                </p>
                <p className="mt-1 font-mono text-[11px] text-zinc-600">
                  {state.fileName ? `${state.fileName} · ` : ""}
                  session {state.report.traceSessionId}
                </p>
              </div>
              <Link href="/dashboard#quick-upload" className="product-secondary">
                Upload another
              </Link>
            </header>

            {/* Measurability for behavioral exports; Token & cost for structured
                traces that actually carry usage metadata. */}
            <MeasurabilityPanel report={state.report} usage={state.usage} />

            {/* PRIMARY surface: generate, export, curate rules, and compare a
                follow-up run. This is the "make the next run better" loop. */}
            <RulesWorkbench
              report={state.report}
              metrics={state.usage}
              trace={state.trace}
              sessionName={state.fileName ?? state.report.taskSummary}
              nextAgent={state.agent}
            />

            {/* Cumulative workspace-rules banner — hidden when rules are unavailable. */}
            {rules.kind !== "skipped" && (
              <WorkspaceRulesSummary
                loading={rules.kind === "loading"}
                generatedRuleCount={generatedRuleCount(state.report, state.usage)}
                activeRuleCount={rules.kind === "ready" ? rules.activeRuleCount : 0}
                coveredInThisRun={
                  rules.kind === "ready" ? coveredFindingCount(state.report, rules.leakTypes) : 0
                }
              />
            )}

            {/* SECONDARY: forensic evidence, collapsed by default so it supports
                the rule workflow above instead of competing with it. */}
            <details className="group rounded-xl border border-white/[0.07] bg-[#0d0d0d]">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4">
                <div>
                  <h2 className="text-sm font-semibold tracking-[-0.01em] text-zinc-100">
                    Evidence details
                  </h2>
                  <p className="mt-0.5 text-[11px] text-zinc-500">
                    Findings, source profile, routing, operational signals, and recommendations.
                  </p>
                </div>
                <span className="shrink-0 text-[11px] text-zinc-500 group-open:hidden">Show</span>
                <span className="hidden shrink-0 text-[11px] text-zinc-500 group-open:inline">Hide</span>
              </summary>
              <div className="border-t border-white/[0.06] px-5 pb-5 pt-1">
                <BlackboxReportView
                  report={state.report}
                  secondary
                  // Real run metrics power the honest per-finding "Expected impact" lines.
                  metrics={state.usage}
                  // Saving a recommendation as a rule persists it to the Rules section.
                  onCreateRule={(item) => persistRule(state.report, item)}
                  // MTM signals become one-click "adjustments" → guarding rules.
                  onApplySignal={(signal) => persistSignal(state.report, signal)}
                />
              </div>
            </details>
          </div>
        )}
      </div>
    </main>
  );
}

/** Centered fallback with a clear path back to the upload page. */
function Fallback({
  title,
  body,
  tone = "neutral",
}: {
  title: string;
  body: string;
  tone?: "neutral" | "error";
}) {
  return (
    <div className="mt-24 flex flex-col items-center text-center">
      <div
        className={`flex h-11 w-11 items-center justify-center rounded-full ${
          tone === "error" ? "bg-red-500/10 text-red-400" : "bg-white/[0.04] text-zinc-500"
        }`}
      >
        <svg className="h-5 w-5" viewBox="0 0 20 20" fill="none" aria-hidden>
          {tone === "error" ? (
            <path d="M10 6.5v4M10 13.5h.01M10 2.5 2.5 15.5h15L10 2.5Z" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          ) : (
            <path d="M10 7V3m0 0L7 6m3-3 3 3M4 12.5V15h12v-2.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          )}
        </svg>
      </div>
      <h1 className="mt-4 text-lg font-semibold tracking-tight text-zinc-100">{title}</h1>
      <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-zinc-500">{body}</p>
      <Link href="/dashboard#quick-upload" className="product-primary mt-6">
        Go to upload
      </Link>
    </div>
  );
}

/** True for markdown / raw / Claude Code exports (no structured call metadata). */
function isBehavioralExport(report: BlackboxReport): boolean {
  const fmt = report.inputProfile?.format;
  return fmt != null && fmt !== "structured_json" && fmt !== "jsonl";
}

/** One-line source summary for the primary header. */
function sourceLine(report: BlackboxReport): string {
  const parts: string[] = [];
  const ip = report.inputProfile;
  if (ip) {
    parts.push(ip.sourceLabel || ip.formatLabel);
    if (ip.sourceQualityLabel) parts.push(`${ip.sourceQualityLabel.toLowerCase()} source quality`);
  }
  const pc = report.parserConfidence;
  if (pc) parts.push(`${pc.confidence} parser confidence`);
  return parts.join(" · ") || "Session analyzed";
}

/** Count of promotable rules generated from this report (active or needs review). */
function generatedRuleCount(report: BlackboxReport, usage: TraceMetrics): number {
  return dedupeRules(generateRulesFromReport(report, usage)).rules.filter(
    (r) => r.status === "active" || r.status === "needs_review",
  ).length;
}

/**
 * Choose the right top-of-report measurability surface. Behavioral exports lead
 * with "Measurability" (what is/isn't measurable) instead of "Token & cost", so
 * the report never feels primarily about cost when cost can't be measured.
 */
function MeasurabilityPanel({ report, usage }: { report: BlackboxReport; usage: TraceMetrics }) {
  if (isBehavioralExport(report)) return <BehavioralMeasurability report={report} />;
  return <UsagePanel usage={usage} />;
}

/**
 * Measurability for markdown/raw exports: states plainly that token/cost are
 * unavailable while behavioral evidence is available, then lists each side from
 * the honest input profile. No "estimated waste", no token/cost cards.
 */
function BehavioralMeasurability({ report }: { report: BlackboxReport }) {
  const ip = report.inputProfile;
  const available = ip?.extracted ?? [];
  const unavailable =
    ip?.unavailable && ip.unavailable.length > 0
      ? ip.unavailable
      : ["Exact token usage", "Exact cost", "Exact model-call counts"];
  const verified = report.verificationPresent;

  return (
    <div className="rounded-xl border border-[#222] bg-[#111] p-4">
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-[1px] text-zinc-500">
        Measurability
      </div>
      <p className="text-sm text-zinc-200">
        Token/cost unavailable. Behavioral evidence available.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-white/[0.07] bg-white/[0.015] px-3.5 py-3">
          <div className="text-[9px] uppercase tracking-[0.14em] text-emerald-300/70">Available</div>
          <ul className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-zinc-300">
            {available.map((item, i) => (
              <li key={i}>• {item}</li>
            ))}
            {available.length === 0 && (
              <li className="text-zinc-500">Visible behavioral steps were extracted from the export.</li>
            )}
          </ul>
          {!verified && (
            <p className="mt-2 text-[10px] text-zinc-600">No verification summary found in this export.</p>
          )}
        </div>
        <div className="rounded-lg border border-white/[0.07] bg-white/[0.015] px-3.5 py-3">
          <div className="text-[9px] uppercase tracking-[0.14em] text-zinc-500">Unavailable</div>
          <ul className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-zinc-500">
            {unavailable.map((item, i) => (
              <li key={i}>• {item}</li>
            ))}
          </ul>
        </div>
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-zinc-500">
        Command failures: not independently confirmed from collapsed tool output. Markdown exports are
        behavioral evidence, not billing records.
      </p>
    </div>
  );
}

/**
 * Honest token & cost panel — reports only what the trace actually contains,
 * and says plainly when usage/cost metadata is missing rather than showing 0.
 * (Mirrors the panel previously inlined on the upload page.)
 */
function UsagePanel({ usage }: { usage: TraceMetrics }) {
  const retryPct = Math.round(usage.retryRate * 100);
  return (
    <div className="rounded-xl border border-[#222] bg-[#111] p-4">
      <div className="mb-3 text-[11px] font-semibold uppercase tracking-[1px] text-zinc-500">
        Token &amp; cost
      </div>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-[#222] bg-[#222] sm:grid-cols-4">
        <UsageStat label="Total tokens" value={usage.hasTokenUsage ? formatTokens(usage.totalTokens) : "—"} />
        <UsageStat
          // Show the best available cost; flag clearly when it's estimated.
          label={usage.costIsEstimated && !usage.hasCostData ? "Est. cost" : "Cost"}
          value={formatUsd(usage.effectiveCostUsd)}
          hint={usage.costIsEstimated ? "estimated from model pricing" : usage.hasCostData ? "recorded" : undefined}
        />
        <UsageStat label="Failed steps" value={`${usage.failedSteps}/${usage.stepCount}`} />
        <UsageStat label="Retry rate" value={`${retryPct}%`} />
      </div>

      {/* Waste line — only shown when there were failures/retries to attribute. */}
      {(usage.failedSteps > 0 || usage.retries > 0) && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/20 bg-amber-500/[0.05] px-3 py-2.5">
          <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" aria-hidden />
          <p className="text-xs leading-relaxed text-amber-200/90">
            <span className="font-medium">
              Estimated waste: {formatUsd(usage.wasteUsd)}
              {usage.wasteTokens != null ? ` · ${formatTokens(usage.wasteTokens)} tokens` : ""}
            </span>{" "}
            <span className="text-amber-200/60">{usage.wasteNote}</span>
          </p>
        </div>
      )}

      {usage.usageCompleteness === "partial" && (
        <p className="mt-3 text-xs leading-relaxed text-amber-300/80">
          Token metadata is partial: {Math.round(usage.tokenCoverage * 100)}% of steps include usage
          and {Math.round(usage.costCoverage * 100)}% include cost. Totals shown are recorded totals,
          but per-step attribution and waste calculations may be incomplete.
        </p>
      )}

      {(!usage.hasTokenUsage || !usage.hasCostData) && (
        <p className="mt-3 text-xs leading-relaxed text-amber-300/80">
          {!usage.hasTokenUsage && !usage.hasCostData
            ? "No token or cost metadata in this trace — cost waste can't be measured. "
            : !usage.hasTokenUsage
              ? "No token usage recorded — token totals can't be measured. "
              : "No cost field recorded — cost can't be measured. "}
          <span className="text-zinc-500">
            Add{" "}
            <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-300">token_usage</code> /{" "}
            <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-300">estimated_cost_usd</code>{" "}
            to your steps to unlock this. We never estimate numbers the trace doesn&apos;t contain.
          </span>
        </p>
      )}
    </div>
  );
}

function UsageStat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-[#0d0d0d] px-3 py-2.5">
      <div className="text-lg font-semibold tabular-nums text-zinc-100">{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</div>
      {hint && <div className="mt-0.5 text-[9px] text-zinc-600">{hint}</div>}
    </div>
  );
}
