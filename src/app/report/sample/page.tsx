import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import RulesWorkbench from "@/components/report/RulesWorkbench";
import { BlackboxReportView } from "@/components/BlackboxReportView";
import { parseRawOutput } from "@/lib/raw-trace-parser";
import { normalizeToTrace } from "@/lib/normalize-trace";
import { computeTraceMetrics } from "@/lib/trace-metrics";
import { generateBlackboxReport } from "@/lib/blackbox-report";
import type { EvidenceLevel } from "@/lib/oathlock";
import {
  SAMPLE_SESSION_NAME,
  SAMPLE_SESSION_TRANSCRIPT,
  SAMPLE_FOLLOWUP_TRANSCRIPT,
  V5_TAGLINE,
} from "@/lib/sample-session";

// Local evidence-level chip styles (kept server-side; avoids importing a value
// from a "use client" module, which is undefined during static prerender).
const evidenceChip: Record<EvidenceLevel, string> = {
  Observed: "border-sky-400/20 bg-sky-400/[0.07] text-sky-200",
  Correlated: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200",
  Claimed: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  Unprovable: "border-white/[0.08] bg-white/[0.035] text-zinc-400",
};

/**
 * /report/sample — public sample Blackbox Report (v5).
 *
 * Runs a representative coding-agent session through the REAL pipeline (parser →
 * report → rules) and renders the v5 loop end to end: session summary, observed
 * repeat patterns, findings, generated evidence-backed rules with export +
 * curation, and a before/after comparison preview. Driven entirely by the real
 * pipeline — no mock data and no legacy forensic framing.
 */
export default async function SampleReport() {
  const trace = normalizeToTrace(parseRawOutput(SAMPLE_SESSION_TRANSCRIPT).trace);
  const metrics = computeTraceMetrics(trace);
  const report = await generateBlackboxReport(trace);

  const stats = [
    { label: "Steps", value: metrics.stepCount },
    { label: "Retries", value: metrics.retries },
    { label: "Failed steps", value: metrics.failedSteps },
    { label: "Findings", value: report.findings.length },
  ];

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-[#ededed]">
      <Nav />
      <main className="mx-auto max-w-5xl px-6 pt-24 pb-16">
        {/* Hero — v5 positioning. */}
        <header>
          <div className="font-mono text-[11px] uppercase tracking-wider text-lime">
            Sample Blackbox Report
          </div>
          <h1 className="mt-2 max-w-3xl text-3xl font-bold tracking-tight sm:text-4xl">
            {V5_TAGLINE}
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
            This is a real run of OathLock over a representative coding-agent session — analyzed,
            turned into evidence-backed rules, and compared against a follow-up run. Try the same loop
            on your own session.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link
              href="/dashboard#quick-upload"
              className="inline-flex items-center justify-center rounded-xl bg-lime px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
            >
              Analyze agent session
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex items-center justify-center rounded-xl border border-[#333] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#111]"
            >
              Open the dashboard
            </Link>
          </div>
        </header>

        {/* 1. Session summary. */}
        <Section index="01" title="Sample coding-agent session" subtitle={`Source: ${SAMPLE_SESSION_NAME}`}>
          <div className="grid gap-3 sm:grid-cols-4">
            {stats.map((s) => (
              <div key={s.label} className="rounded-xl border border-[#222] bg-[#0d0d0d] px-4 py-3">
                <div className="font-mono text-2xl font-semibold tabular-nums text-zinc-100">{s.value}</div>
                <div className="mt-0.5 text-[11px] uppercase tracking-wide text-zinc-500">{s.label}</div>
              </div>
            ))}
          </div>
          <pre className="mt-3 max-h-72 overflow-auto rounded-xl border border-[#222] bg-black/40 px-4 py-3 font-mono text-[11px] leading-relaxed text-zinc-400">
            {SAMPLE_SESSION_TRANSCRIPT.trim()}
          </pre>
        </Section>

        {/* 2. Observed repeat patterns. */}
        <Section
          index="02"
          title="Observed repeat patterns"
          subtitle="Patterns OathLock detected in this session, each labeled with how strongly the session supports it."
        >
          <div className="space-y-2">
            {report.findings.map((f) => (
              <div key={f.id} className="rounded-xl border border-[#222] bg-[#0d0d0d] p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-medium text-zinc-100">{f.title}</h3>
                  <span className={`rounded-md border px-1.5 py-0.5 text-[9px] font-medium ${evidenceChip[f.evidenceLevel]}`}>
                    {f.evidenceLevel}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">{f.summary}</p>
              </div>
            ))}
          </div>
        </Section>

        {/* 3. Generated rules + export + curation + before/after preview. */}
        <Section
          index="03"
          title="Generated rules & the improvement loop"
          subtitle="Export these into AGENTS.md, CLAUDE.md, or Cursor, then compare a follow-up run."
        >
          <RulesWorkbench
            report={report}
            metrics={metrics}
            trace={trace}
            sessionName={SAMPLE_SESSION_NAME}
            // Pre-fill the comparison box so the before/after preview is one click.
            sampleFollowup={SAMPLE_FOLLOWUP_TRANSCRIPT.trim()}
          />
        </Section>

        {/* 4. Full forensic report. */}
        <Section index="04" title="Full Blackbox Report" subtitle="Findings, evidence, and recommendations from this session.">
          <BlackboxReportView report={report} label="Sample Blackbox Report" metrics={metrics} />
        </Section>

        {/* Closing CTA. */}
        <section className="mt-10 rounded-xl border border-lime/25 bg-lime/5 p-6">
          <div className="grid gap-5 md:grid-cols-[1fr_auto] md:items-center">
            <div>
              <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-lime">
                Your turn
              </div>
              <h2 className="text-2xl font-bold">Run this loop on your own session.</h2>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                Paste a Claude, Cursor, or Codex session, get evidence-backed rules, export them into
                your workflow, and upload the next run to see whether they helped.
              </p>
            </div>
            <Link
              href="/dashboard#quick-upload"
              className="inline-flex items-center justify-center rounded-md bg-lime px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
            >
              Analyze agent session
            </Link>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}

function Section({
  index,
  title,
  subtitle,
  children,
}: {
  index: string;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-10">
      <div className="mb-4 border-b border-[#1a1a1a] pb-3">
        <div className="flex items-baseline gap-3">
          <span className="font-mono text-[11px] text-lime">{index}</span>
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        </div>
        {subtitle ? (
          <p className="mt-1 font-mono text-[11px] leading-relaxed text-muted">{subtitle}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}
