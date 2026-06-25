"use client";

/**
 * BlackboxReportView — the core report-reading experience.
 *
 * One reusable, scannable view of a Blackbox Report, used on both /lab and
 * /traces/upload. Design goals:
 *   - Most important info first: a header verdict + an at-a-glance stat strip.
 *   - Evidence Levels are unmistakable (color + label + a collapsible legend).
 *   - Model Handoffs and Security Signals are clear; security reads as
 *     "important, not alarming" (amber/blue accents, never a wall of red).
 *   - Recommendations are actionable: one-click Create Rule, or an
 *     "Addressed by rule" badge when a matched rule already covers it.
 *   - Progressive disclosure (native <details>) keeps evidence out of the way
 *     until asked for.
 *
 * It renders a SINGLE report. Before/After is composed from two of these plus
 * <ReportDelta>; the pure helpers `deriveAfterReport` and
 * `addressedRecommendationIds` live here so pages don't duplicate that logic.
 *
 * Styling matches the lab aesthetic: #0a0a0a bg, #111/#0d0d0d cards,
 * #222 borders, `text-muted`, accent via `text-lime`.
 */

import React, { useId, useState } from "react";
import type {
  BlackboxReport,
  Finding,
  Recommendation,
} from "@/lib/blackbox-report";
import type { MatchedRule } from "@/lib/rule-engine";
import type { EvidenceLevel } from "@/lib/oathlock";

/* -------------------------------------------------------------------------- */
/* Evidence levels — single source of truth for label, meaning, and color.    */
/* -------------------------------------------------------------------------- */

export const evidenceMeta: Record<
  EvidenceLevel,
  { label: string; desc: string; dot: string; chip: string }
> = {
  Observed: {
    label: "Observed",
    desc: "A field or value was directly present in the trace.",
    dot: "bg-blue-400",
    chip: "bg-blue-500/10 text-blue-300 border-blue-500/30",
  },
  Correlated: {
    label: "Correlated",
    desc: "Multiple independent signals in the trace agree.",
    dot: "bg-emerald-400",
    chip: "bg-emerald-500/10 text-emerald-300 border-emerald-500/30",
  },
  Claimed: {
    label: "Claimed",
    desc: "Asserted by the run, but not independently verified.",
    dot: "bg-amber-400",
    chip: "bg-amber-500/10 text-amber-300 border-amber-500/30",
  },
  Unprovable: {
    label: "Unprovable",
    desc: "Not enough evidence in the trace to support the claim.",
    dot: "bg-zinc-400",
    chip: "bg-zinc-500/10 text-zinc-300 border-zinc-500/30",
  },
};

// Severity → subtle accent. High is the only one that leans red, and only as a
// thin left-border / chip — never a filled alarming block.
const severityChip: Record<"low" | "medium" | "high", string> = {
  high: "bg-red-500/10 text-red-300 border-red-500/30",
  medium: "bg-amber-500/10 text-amber-300 border-amber-500/30",
  low: "bg-zinc-500/10 text-zinc-400 border-zinc-500/30",
};
const severityBorder: Record<"low" | "medium" | "high", string> = {
  high: "border-l-red-500/60",
  medium: "border-l-amber-500/50",
  low: "border-l-zinc-600",
};
const riskChip: Record<"low" | "medium" | "high", string> = {
  low: "bg-emerald-500/10 text-emerald-300 border-emerald-500/30",
  medium: "bg-amber-500/10 text-amber-300 border-amber-500/30",
  high: "bg-red-500/10 text-red-300 border-red-500/30",
};

const severityRank = { high: 3, medium: 2, low: 1 } as const;

/* -------------------------------------------------------------------------- */
/* Small presentational atoms                                                 */
/* -------------------------------------------------------------------------- */

function Chip({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] font-medium tracking-[0.01em] ${className}`}>
      {children}
    </span>
  );
}

function EvidenceChip({ level }: { level: EvidenceLevel }) {
  const m = evidenceMeta[level];
  return (
    <Chip className={m.chip}>
      <span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} aria-hidden />
      {m.label}
    </Chip>
  );
}

function SectionTitle({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <div className="mb-4 flex items-center gap-2">
      <h3 className="text-sm font-semibold tracking-[-0.01em] text-zinc-100">{children}</h3>
      {typeof count === "number" && (
        <span className="rounded-md bg-white/[0.045] px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">{count}</span>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Pure helpers shared by pages (Before/After derivation)                     */
/* -------------------------------------------------------------------------- */

/** Recommendation ids that a matched rule already addresses (via its finding). */
export function addressedRecommendationIds(
  before: BlackboxReport,
  matched: MatchedRule[],
): Set<string> {
  const matchedTypes = new Set(matched.map((m) => m.rule.leakType));
  const ids = new Set<string>();
  for (const rec of before.recommendations) {
    const hit = rec.relatedFindingIds?.some((fid) => {
      const f = before.findings.find((x) => x.id === fid);
      return f && matchedTypes.has(f.type);
    });
    if (hit) ids.add(rec.id);
  }
  return ids;
}

/**
 * Derive the "After" report from real evaluation results: addressed findings
 * are annotated + their high-severity copies dropped, and addressed
 * recommendations are marked resolved. (Same semantics both pages used before,
 * centralized here.)
 */
export function deriveAfterReport(
  before: BlackboxReport,
  matched: MatchedRule[],
): BlackboxReport {
  const byType = new Map(matched.map((m) => [m.rule.leakType, m]));

  const updatedFindings = before.findings.map((f) => {
    const m = byType.get(f.type);
    return m
      ? { ...f, summary: `${f.summary} [Addressed by rule: ${m.reason}]`, evidenceLevel: "Correlated" as EvidenceLevel }
      : f;
  });

  // Visual "after": addressed high-severity findings are considered mitigated.
  const filtered = updatedFindings.filter((f) => !(byType.has(f.type) && f.severity === "high"));

  const addressed = addressedRecommendationIds(before, matched);
  const updatedRecs = before.recommendations.map((r) =>
    addressed.has(r.id)
      ? { ...r, title: "✓ " + r.title, description: r.description + " (addressed by matched rule)" }
      : r,
  );

  return {
    ...before,
    id: before.id + "-after",
    summary: before.summary + " — Rules evaluated; addressed patterns mitigated.",
    findings: filtered,
    recommendations: updatedRecs,
  };
}

/* -------------------------------------------------------------------------- */
/* Evidence-level legend (collapsible — progressive disclosure)               */
/* -------------------------------------------------------------------------- */

function EvidenceLegend() {
  return (
    <details className="group mb-4 rounded-xl bg-white/[0.025] ring-1 ring-inset ring-white/[0.055]">
      <summary className="flex cursor-pointer list-none items-center justify-between rounded-xl px-3.5 py-3 text-xs text-zinc-400 transition-colors hover:bg-white/[0.025] hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#8f1d2c]">
        <span>What do evidence levels mean?</span>
        <Chevron />
      </summary>
      <div className="grid gap-3 border-t border-white/[0.055] px-3.5 py-3.5 sm:grid-cols-2">
        {(Object.keys(evidenceMeta) as EvidenceLevel[]).map((lvl) => (
          <div key={lvl} className="flex items-start gap-2">
            <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${evidenceMeta[lvl].dot}`} aria-hidden />
            <div>
              <div className="text-[11px] font-medium text-zinc-300">{evidenceMeta[lvl].label}</div>
              <div className="text-[11px] leading-snug text-zinc-500">{evidenceMeta[lvl].desc}</div>
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}

/* -------------------------------------------------------------------------- */
/* Main view                                                                  */
/* -------------------------------------------------------------------------- */

export interface BlackboxReportViewProps {
  report: BlackboxReport;
  /** Optional label shown as an eyebrow (e.g. "Baseline", "With rules"). */
  label?: string;
  /** Enables the one-click "Create Rule" affordance on recommendations. */
  onCreateRule?: (item: Recommendation | Finding) => void;
  /** Recommendation ids already addressed by a rule → shown as resolved. */
  addressedRecIds?: Set<string>;
  /** Compact mode trims paddings for side-by-side Before/After columns. */
  compact?: boolean;
}

export function BlackboxReportView({
  report,
  label,
  onCreateRule,
  addressedRecIds,
  compact,
}: BlackboxReportViewProps) {
  const reportId = useId().replace(/:/g, "");
  const [creatingId, setCreatingId] = useState<string | null>(null);
  const findings = [...report.findings].sort(
    (a, b) => severityRank[b.severity] - severityRank[a.severity],
  );
  const highCount = report.findings.filter((f) => f.severity === "high").length;
  const pad = compact ? "p-4 sm:p-5" : "p-4 sm:p-7";
  const sectionId = (name: string) => `${reportId}-${name}`;

  const createRule = (rec: Recommendation) => {
    setCreatingId(rec.id);
    onCreateRule?.(rec);
    window.setTimeout(() => setCreatingId((id) => (id === rec.id ? null : id)), 900);
  };

  return (
    <article className={`blackbox-report overflow-hidden rounded-2xl bg-[#101011] ring-1 ring-inset ring-white/[0.07] ${pad}`}>
      {/* --- Header: the verdict, seen first ------------------------------ */}
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          {label && (
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
              {label}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Chip className={riskChip[report.overallRisk]}>{report.overallRisk} risk</Chip>
            <span className="font-mono text-[10px] text-zinc-500">{report.traceSessionId}</span>
          </div>
          <h2 className="mt-4 max-w-3xl text-balance text-xl font-semibold leading-tight tracking-[-0.025em] text-zinc-50 sm:text-2xl">
            {report.summary}
          </h2>
        </div>
      </header>

      {/* --- At-a-glance stat strip -------------------------------------- */}
      <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-white/[0.06] ring-1 ring-inset ring-white/[0.04] sm:grid-cols-4">
        <Stat label="Findings" value={report.findings.length} sub={highCount > 0 ? `${highCount} high` : undefined} subTone="warn" />
        <Stat label="Handoffs" value={report.modelHandoffs.length} />
        <Stat label="Signals" value={report.securitySignals.length} />
        <Stat label="Actions" value={report.recommendations.length} />
      </div>

      {!compact && (
        <nav aria-label="Report sections" className="blackbox-section-nav -mx-1 mt-4 flex gap-1 overflow-x-auto p-1">
          {[
            ["evidence", "Evidence"],
            ["handoffs", "Handoffs"],
            ["security", "Security"],
            ["recommendations", "Actions"],
          ].map(([id, text]) => (
            <a key={id} href={`#${sectionId(id)}`} className="whitespace-nowrap rounded-md px-2.5 py-1.5 text-[11px] font-medium text-zinc-500 transition hover:bg-white/[0.045] hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f1d2c]">
              {text}
            </a>
          ))}
        </nav>
      )}

      {/* --- Evidence Analysis ------------------------------------------- */}
      <section id={sectionId("evidence")} className="blackbox-section mt-8 scroll-mt-24">
        <SectionTitle count={report.findings.length}>Evidence analysis</SectionTitle>
        <EvidenceLegend />
        <div className="space-y-2">
          {findings.length === 0 && <Empty>No findings.</Empty>}
          {findings.map((f) => (
            <article
              key={f.id}
              className={`group rounded-xl border-l-2 bg-[#0b0b0c] p-3.5 ring-1 ring-inset ring-white/[0.055] transition duration-200 hover:-translate-y-px hover:bg-[#0d0d0e] hover:ring-white/[0.09] ${severityBorder[f.severity]}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium tracking-[-0.01em] text-zinc-100">{f.title}</div>
                  <div className="mt-1.5 max-w-3xl text-xs leading-relaxed text-zinc-400">{f.summary}</div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <EvidenceChip level={f.evidenceLevel} />
                  <Chip className={severityChip[f.severity]}>{f.severity}</Chip>
                </div>
              </div>
              {/* Progressive disclosure: raw evidence hidden until requested. */}
              {f.evidence.length > 0 && (
                <details className="group mt-2">
                  <summary className="flex cursor-pointer list-none items-center gap-1 text-[11px] text-zinc-500 transition hover:text-zinc-300 focus-visible:outline-none focus-visible:text-zinc-200">
                    <Chevron />
                    {f.evidence.length} evidence item{f.evidence.length > 1 ? "s" : ""}
                  </summary>
                  <ul className="mt-2 space-y-1 rounded-lg bg-black/25 px-3 py-2.5 font-mono text-[10px] leading-relaxed text-zinc-500">
                    {f.evidence.map((e, i) => (
                      <li key={i} className="break-words"><span className="mr-2 text-zinc-700">{String(i + 1).padStart(2, "0")}</span>{e}</li>
                    ))}
                  </ul>
                </details>
              )}
            </article>
          ))}
        </div>
      </section>

      {/* --- Model Handoffs ---------------------------------------------- */}
      <section id={sectionId("handoffs")} className="blackbox-section mt-8 scroll-mt-24">
        <SectionTitle count={report.modelHandoffs.length}>Model handoffs</SectionTitle>
        {report.modelHandoffs.length === 0 ? (
          <Empty>No model switches detected.</Empty>
        ) : (
          <div className="space-y-1.5">
            {report.modelHandoffs.map((h) => (
              <div
                key={h.id}
                className="flex items-center justify-between gap-3 rounded-xl bg-[#0b0b0c] px-3.5 py-3 text-xs ring-1 ring-inset ring-white/[0.055] transition hover:bg-[#0d0d0e]"
              >
                <div className="flex items-center gap-2 font-mono text-zinc-300">
                  <span>{h.fromModel ?? "unknown"}</span>
                  <span className="text-[#b34a58]">→</span>
                  <span>{h.toModel ?? "unknown"}</span>
                </div>
                <span className="font-mono text-[10px] text-zinc-600">
                  step {h.fromStep} → {h.toStep}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* --- Security Signals (important, not alarming) ------------------ */}
      <section id={sectionId("security")} className="blackbox-section mt-8 scroll-mt-24">
        <SectionTitle count={report.securitySignals.length}>Security signals</SectionTitle>
        {report.securitySignals.length === 0 ? (
          <Empty>No security signals.</Empty>
        ) : (
          <div className="space-y-2">
            {report.securitySignals.map((s) => (
              <div
                key={s.id}
                className="rounded-xl border-l-2 border-l-amber-500/40 bg-[#0b0b0c] p-3.5 ring-1 ring-inset ring-white/[0.055] transition hover:bg-[#0d0d0e]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-zinc-100">{s.title}</span>
                      <span className="font-mono text-[10px] text-zinc-600">{s.kind}</span>
                    </div>
                    <div className="mt-1 text-xs leading-relaxed text-zinc-400">{s.description}</div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Chip className={severityChip[s.severity]}>{s.severity}</Chip>
                    {s.heuristic && (
                      <span className="text-[10px] text-zinc-600">heuristic</span>
                    )}
                  </div>
                </div>
                {s.recommendedAction && (
                  <div className="mt-3 rounded-lg bg-white/[0.025] px-3 py-2 text-[11px] leading-relaxed text-zinc-400">
                    <span className="text-zinc-500">Suggested: </span>
                    {s.recommendedAction}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* --- Recommendations (actionable) -------------------------------- */}
      <section id={sectionId("recommendations")} className="blackbox-section mt-8 scroll-mt-24">
        <SectionTitle count={report.recommendations.length}>Recommendations</SectionTitle>
        <div className="space-y-2">
          {report.recommendations.length === 0 && <Empty>No recommendations.</Empty>}
          {report.recommendations.map((rec) => {
            const addressed = addressedRecIds?.has(rec.id);
            return (
              <article
                key={rec.id}
                className="group flex flex-col items-start justify-between gap-3 rounded-xl bg-[#0b0b0c] p-3.5 ring-1 ring-inset ring-white/[0.055] transition duration-200 hover:-translate-y-px hover:bg-[#0d0d0e] hover:ring-white/[0.09] sm:flex-row"
              >
                <div className="min-w-0 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-zinc-100">{rec.title}</span>
                    <Chip className={severityChip[rec.priority]}>{rec.priority}</Chip>
                  </div>
                  <div className="mt-0.5 text-xs text-zinc-400">{rec.description}</div>
                </div>
                {/* Resolved state takes priority over the Create Rule button. */}
                {addressed ? (
                  <Chip className="shrink-0 bg-emerald-500/10 text-emerald-300 border-emerald-500/30">
                    ✓ Rule applied
                  </Chip>
                ) : (
                  onCreateRule && (
                    <button
                      onClick={() => createRule(rec)}
                      disabled={creatingId === rec.id}
                      className="blackbox-action shrink-0 rounded-lg bg-white/[0.065] px-3 py-1.5 text-xs font-medium text-zinc-200 ring-1 ring-inset ring-white/[0.08] transition duration-150 hover:bg-white/[0.1] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f1d2c] active:scale-[0.97] disabled:cursor-wait disabled:text-zinc-500"
                    >
                      {creatingId === rec.id ? "Creating…" : "+ Create rule"}
                    </button>
                  )
                )}
              </article>
            );
          })}
        </div>
      </section>
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/* Stat cell + empty state                                                    */
/* -------------------------------------------------------------------------- */

function Stat({
  label,
  value,
  sub,
  subTone,
}: {
  label: string;
  value: number;
  sub?: string;
  subTone?: "warn";
}) {
  return (
    <div className="bg-[#0b0b0c] px-3.5 py-3.5">
      <div className="font-mono text-xl font-medium tabular-nums tracking-[-0.04em] text-zinc-100">{value}</div>
      <div className="mt-1 text-[10px] font-medium text-zinc-500">{label}</div>
      {sub && (
        <div className={`text-[10px] ${subTone === "warn" ? "text-red-400" : "text-zinc-500"}`}>{sub}</div>
      )}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl bg-white/[0.02] px-3.5 py-4 text-sm text-zinc-600 ring-1 ring-inset ring-white/[0.045]">{children}</div>;
}

function Chevron() {
  return (
    <svg className="h-3.5 w-3.5 text-zinc-600 transition-transform duration-200 group-open:rotate-90" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="m6 4 4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* ReportDelta — the Before/After change summary                              */
/* -------------------------------------------------------------------------- */

function deltaTone(before: number, after: number, lowerIsBetter = true) {
  if (after === before) return "text-zinc-300";
  const improved = lowerIsBetter ? after < before : after > before;
  return improved ? "text-emerald-400" : "text-red-400";
}

export function ReportDelta({ before, after }: { before: BlackboxReport; after: BlackboxReport }) {
  const rows: Array<{ label: string; b: number; a: number }> = [
    { label: "Findings", b: before.findings.length, a: after.findings.length },
    {
      label: "High severity",
      b: before.findings.filter((f) => f.severity === "high").length,
      a: after.findings.filter((f) => f.severity === "high").length,
    },
    {
      label: "Open recommendations",
      b: before.recommendations.filter((r) => !r.title.startsWith("✓")).length,
      a: after.recommendations.filter((r) => !r.title.startsWith("✓")).length,
    },
  ];

  return (
    <section className="blackbox-delta rounded-2xl bg-[#101011] p-4 ring-1 ring-inset ring-white/[0.07] sm:p-5">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <div className="text-sm font-semibold tracking-[-0.01em] text-zinc-100">Impact summary</div>
          <div className="mt-0.5 text-[11px] text-zinc-500">Measured change after matched rules</div>
        </div>
        <Chip className="border-emerald-500/20 bg-emerald-500/[0.08] text-emerald-300">Improved</Chip>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {rows.map((r) => (
          <div key={r.label} className="rounded-xl bg-[#0b0b0c] px-3.5 py-3 ring-1 ring-inset ring-white/[0.055]">
            <div className="text-[10px] font-medium text-zinc-500">{r.label}</div>
            <div className="mt-1.5 flex items-baseline gap-2 font-mono text-sm tabular-nums">
              <span className="text-zinc-300">{r.b}</span>
              <span className="text-zinc-600">→</span>
              <span className={`font-semibold ${deltaTone(r.b, r.a)}`}>{r.a}</span>
              {r.b > r.a && <span className="ml-auto text-[10px] text-emerald-400">−{r.b - r.a}</span>}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
