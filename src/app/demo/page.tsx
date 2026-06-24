"use client";

import { useState } from "react";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import {
  DEMO_TRACE,
  DEMO_FINDINGS,
  DEMO_EVIDENCE_GAPS,
  DEMO_VERDICT,
  DEMO_PREVENTION_PLAN,
  DEMO_SAMPLE_NOTICE,
  DEMO_SAMPLE_BADGE,
  type DemoSeverity,
  type EvidenceLabel,
} from "@/lib/demo-trace";

const severityMeta: Record<DemoSeverity, { label: string; cls: string }> = {
  high: { label: "High", cls: "border-red/40 text-red" },
  medium: { label: "Medium", cls: "border-white/25 text-white" },
  low: { label: "Low", cls: "border-zinc-700 text-muted" },
};

const evidenceMeta: Record<EvidenceLabel, string> = {
  Confirmed: "border-lime/50 text-lime",
  Inferred: "border-white/25 text-white",
  Missing: "border-zinc-700 text-muted",
  Unproven: "border-zinc-700 text-muted",
};

function Tag({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider ${className}`}>
      {children}
    </span>
  );
}

export default function DemoPage() {
  const [revealed, setRevealed] = useState(false);

  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-6xl px-6 pt-24 pb-16">
        {/* Hero */}
        <div className="mb-8">
          <div className="mb-2 flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-lime">
            <span className="h-2 w-2 rounded-full bg-lime" />
            OathLock Demo
          </div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            From messy AI-agent trace to Blackbox Report.
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
            See how OathLock turns an AI-agent run into forensic findings, evidence gaps, and
            prevention controls.
          </p>
          <div className="mt-4 border border-[#222] bg-[#111] px-3 py-2 font-mono text-[11px] leading-relaxed text-muted">
            {DEMO_SAMPLE_NOTICE}
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          {/* Left: input trace */}
          <section className="border border-[#1a1a1a] bg-[#0d0d0d] p-5">
            <div className="mb-4 flex items-center justify-between border-b border-[#1a1a1a] pb-3">
              <h2 className="font-mono text-[11px] uppercase tracking-wider text-muted">
                Input trace
              </h2>
              <Tag className="border-lime/40 text-lime">{DEMO_SAMPLE_BADGE}</Tag>
            </div>

            <dl className="space-y-1.5">
              {DEMO_TRACE.fields.map((f) => (
                <div
                  key={f.label}
                  className="flex items-start justify-between gap-3 border border-[#222] bg-[#111] px-3 py-2"
                >
                  <dt className="font-mono text-[11px] uppercase tracking-wider text-muted">
                    {f.label}
                  </dt>
                  <dd className={`text-right font-mono text-xs ${f.flagged ? "text-red" : "text-white"}`}>
                    {f.value}
                  </dd>
                </div>
              ))}
            </dl>

            <div className="mt-4">
              <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-muted">
                Raw trace snippet
              </div>
              <pre className="overflow-x-auto border border-[#222] bg-black p-3 font-mono text-[11px] leading-relaxed text-muted scrollbar-thin">
                {DEMO_TRACE.raw}
              </pre>
            </div>
          </section>

          {/* Right: action + report */}
          <section className="border border-[#1a1a1a] bg-[#0d0d0d] p-5">
            {!revealed ? (
              <div className="flex h-full min-h-[20rem] flex-col items-center justify-center text-center">
                <p className="max-w-sm text-sm leading-relaxed text-muted">
                  Run the bundled sample trace through OathLock&apos;s forensic audit to produce a
                  Blackbox Report.
                </p>
                <button
                  onClick={() => setRevealed(true)}
                  className="mt-5 inline-flex items-center justify-center rounded-md bg-lime px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
                >
                  Generate Blackbox Report
                </button>
                <p className="mt-3 font-mono text-[10px] uppercase tracking-wider text-muted">
                  Renders bundled sample data — not a live run
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {/* Verdict */}
                <div className="border border-lime/25 bg-lime/5 p-4">
                  <div className="mb-1 font-mono text-[11px] uppercase tracking-wider text-lime">
                    Verdict
                  </div>
                  <div className="text-sm font-semibold text-white">{DEMO_VERDICT.status}</div>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{DEMO_VERDICT.headline}</p>
                  <p className="mt-2 text-xs leading-relaxed text-muted">{DEMO_VERDICT.summary}</p>
                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[11px] text-muted">
                    <span>Evidence: {DEMO_VERDICT.evidenceLevel}</span>
                    <span>{DEMO_VERDICT.findingsCount} findings</span>
                    <span className="text-red">{DEMO_VERDICT.highSeverityCount} high severity</span>
                  </div>
                </div>

                {/* Findings */}
                <div>
                  <div className="mb-3 font-mono text-[11px] uppercase tracking-wider text-muted">
                    Findings
                  </div>
                  <div className="space-y-3">
                    {DEMO_FINDINGS.map((f) => (
                      <div key={f.id} className="border border-[#222] bg-[#111] p-4">
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-white">{f.detector}</span>
                          <Tag className={severityMeta[f.severity].cls}>{severityMeta[f.severity].label}</Tag>
                          <Tag className={evidenceMeta[f.evidenceLabel]}>{f.evidenceLabel}</Tag>
                        </div>
                        <p className="text-sm leading-relaxed text-white">{f.verdict}</p>
                        <p className="mt-2 font-mono text-[11px] leading-relaxed text-muted">
                          <span className="text-muted/70">Evidence: </span>
                          {f.evidenceSummary}
                        </p>
                        <p className="mt-2 text-xs leading-relaxed text-muted">
                          <span className="text-lime">Control: </span>
                          {f.preventionControl}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Evidence gaps */}
                <div>
                  <div className="mb-3 font-mono text-[11px] uppercase tracking-wider text-muted">
                    Evidence gaps
                  </div>
                  <div className="space-y-2">
                    {DEMO_EVIDENCE_GAPS.map((g) => (
                      <div
                        key={g.label}
                        className="flex items-start justify-between gap-3 border border-[#222] bg-[#111] px-3 py-2.5"
                      >
                        <div>
                          <div className="text-xs font-semibold text-white">{g.label}</div>
                          <div className="mt-0.5 text-[11px] leading-relaxed text-muted">{g.detail}</div>
                        </div>
                        <Tag className={`${evidenceMeta[g.evidenceLabel]} shrink-0`}>{g.evidenceLabel}</Tag>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Prevention plan */}
                <div>
                  <div className="mb-3 font-mono text-[11px] uppercase tracking-wider text-muted">
                    Prevention plan
                  </div>
                  <ul className="space-y-2">
                    {DEMO_PREVENTION_PLAN.map((p) => (
                      <li
                        key={p.id}
                        className="flex items-start justify-between gap-3 border border-[#222] bg-[#111] px-3 py-2.5"
                      >
                        <span className="flex items-start gap-2 text-sm leading-relaxed text-white">
                          <span className="mt-0.5 shrink-0 text-lime">→</span>
                          {p.control}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-muted">
                          {p.addresses}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="border border-[#222] bg-[#111] p-3 font-mono text-[11px] leading-relaxed text-muted">
                  This report renders a bundled anonymized sample trace client-side, not a live run.
                  Real trace submissions go through{" "}
                  <Link href="/trace-audit" className="text-lime hover:underline">
                    /trace-audit
                  </Link>
                  .
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Bottom CTA */}
        <section className="mt-10 border border-lime/25 bg-lime/5 p-6">
          <div className="grid gap-5 md:grid-cols-[1fr_auto] md:items-center">
            <div>
              <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-lime">
                Forensic audit
              </div>
              <h2 className="text-2xl font-bold">Have a real trace/log? Request a forensic audit.</h2>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                Send one anonymized AI-agent trace/log. OathLock returns a Blackbox Report showing
                cost leaks, retry loops, bloated output, missing metadata, and what cannot be proven.
              </p>
            </div>
            <Link
              href="/trace-audit"
              className="inline-flex items-center justify-center gap-2 rounded-md bg-lime px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
            >
              Request a forensic audit
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                <path d="M6 3L11 8L6 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
          </div>
        </section>

        {/* Small links */}
        <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 font-mono text-[11px] text-muted">
          <Link href="/report/sample" className="hover:text-lime hover:underline">
            View sample Blackbox Report →
          </Link>
          <Link href="/trace-audit" className="hover:text-lime hover:underline">
            Submit trace/log →
          </Link>
          <Link href="/detectors" className="hover:text-lime hover:underline">
            View detectors →
          </Link>
        </div>
      </main>
      <Footer />
    </div>
  );
}
