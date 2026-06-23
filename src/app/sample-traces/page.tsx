import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

export const metadata: Metadata = {
  title: "Sample Agent Traces",
  description:
    "Synthetic, redacted examples of agent run logs OathLock accepts — and the output you can expect. Use them before submitting your own trace.",
};

type Card = {
  source: string;
  attempted: string;
  evidence: string;
  detects: string;
  unknown: string;
  artifact: string;
};

const cards: Card[] = [
  {
    source: "Claude Code-style summary",
    attempted: "Extract a shared nav component",
    evidence: "Re-read same file; two failed builds editing unrelated files",
    detects: "redundant_file_read, build_fix_loop",
    unknown: "tokens, cost (no usage metadata) — unknown stays unknown",
    artifact: "examples/sample-traces/claude-code-summary.example.md",
  },
  {
    source: "Codex-style run log",
    attempted: "Add a retry wrapper around a payments client",
    evidence: "Explicit token metadata; tests + build + lint pass",
    detects: "exact tokens preserved (8,200 / 1,500 / 9,700)",
    unknown: "cost (never derived from tokens), energy",
    artifact: "examples/sample-traces/codex-run-log.example.md",
  },
  {
    source: "OpenCode-style terminal log",
    attempted: "Fix a failing build and tidy the homepage",
    evidence: "Three failed builds; unrelated edits before the real fix",
    detects: "build_fix_loop, scope_creep",
    unknown: "tokens, cost (no usage metadata)",
    artifact: "examples/sample-traces/opencode-terminal-log.example.md",
  },
  {
    source: "Gemini CLI-style run",
    attempted: "Draft homepage + results copy",
    evidence: "Draft copy claimed 'guaranteed 40% savings' with no measured data",
    detects: "claims_drift",
    unknown: "cost, energy (explicit tokens present, cost null)",
    artifact: "examples/sample-traces/gemini-cli-run.example.md",
  },
  {
    source: "Custom agent runleak.recorded.v0",
    attempted: "Add a feature flag and get the build green",
    evidence: "2 model calls w/ explicit tokens; one failed then passing build",
    detects: "exact calls/tokens (2 calls, 8,850 tokens), build_fix_loop",
    unknown: "cost (null), energy (null)",
    artifact: "examples/sample-traces/custom-recorded-session.example.json",
  },
];

export default function SampleTracesPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-4xl px-6 pt-24 pb-16">
        <div className="mb-8">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Sample Trace Library
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">Sample Agent Traces</h1>
          <p className="text-muted text-sm leading-relaxed max-w-2xl">
            Use these examples to see what a safe, redacted agent run looks like before submitting
            your own trace.
          </p>
          <p className="text-muted text-xs leading-relaxed max-w-2xl mt-2">
            <Link href="/report/sample-trace" className="text-lime hover:underline">
              View a sample audit report
            </Link>{" "}
            to see the full OathLock output on a synthetic trace.
          </p>
        </div>

        {/* 1. What this library is */}
        <section className="mb-8 bg-[#111] border border-[#222] rounded-xl p-6">
          <div className="flex items-center justify-between gap-3 mb-3">
            <div className="text-sm font-semibold">What this library is</div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-orange-400 border border-orange-500/40 rounded px-2.5 py-1">
              Synthetic
            </span>
          </div>
          <ul className="text-xs text-muted space-y-2 leading-relaxed list-disc list-inside">
            <li>Synthetic / redacted examples — no secrets, no customer data.</li>
            <li>Meant to show the accepted input shapes, not real runs.</li>
            <li>Not production validation; no savings are claimed.</li>
            <li>
              These samples cover the v1 detectors: redundant reads, build-fix loops, retry
              spirals, bloated tool output, model overkill, repeated tool calls, missing usage
              metadata, and claims drift.
            </li>
          </ul>
        </section>

        {/* 2. Sample trace cards */}
        <section className="mb-8 space-y-3">
          {cards.map((c) => (
            <div key={c.source} className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
              <div className="text-sm font-semibold mb-3">{c.source}</div>
              <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
                <Field label="Attempted" value={c.attempted} />
                <Field label="Evidence present" value={c.evidence} />
                <Field label="OathLock can detect" value={c.detects} tone="lime" />
                <Field label="Stays unknown" value={c.unknown} tone="muted" />
              </div>
              <div className="mt-3 pt-3 border-t border-[#1a1a1a]">
                <span className="text-[11px] font-mono text-muted">Artifact: </span>
                <code className="text-[11px] text-white break-all">{c.artifact}</code>
              </div>
            </div>
          ))}
        </section>

        {/* 3. What makes a good trace */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-3">
            <span className="w-2 h-2 rounded-full bg-lime" />
            What makes a good trace
          </div>
          <ul className="grid sm:grid-cols-2 gap-2 text-xs text-muted">
            {[
              "Clear goal",
              "Commands run",
              "Files changed",
              "Model/tool calls if available",
              "Build/lint result if available",
              "Token/cost metadata if safe",
              "Errors/retries if present",
              "Redacted secrets",
            ].map((m) => (
              <li key={m} className="flex items-start gap-2">
                <span className="text-muted mt-0.5">☐</span>
                <span>{m}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* 4. What OathLock can return */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-3">
            <span className="w-2 h-2 rounded-full bg-lime" />
            What OathLock can return
          </div>
          <ul className="grid sm:grid-cols-2 gap-2 text-sm">
            {[
              "Normalized ledger",
              "Measured vs unknown fields",
              "Waste findings if evidence exists",
              "Prevention rules",
              "Advisory policy report",
              "CI gate dry-run result",
              "Claim-safe proof package",
            ].map((m) => (
              <li key={m} className="flex items-start gap-2">
                <span className="text-lime mt-0.5">✓</span>
                <span>{m}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* 5. CTA */}
        <div className="text-center pt-2">
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              href="/trace-audit"
              className="bg-lime text-white px-6 py-3 rounded-md font-bold text-sm hover:bg-[#64131f] transition-colors"
            >
              Submit a redacted trace
            </Link>
            <Link
              href="/evidence"
              className="border border-[#333] text-white px-6 py-3 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              View evidence gallery
            </Link>
            <Link
              href="/report/live-gemini"
              className="border border-[#333] text-white px-6 py-3 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              View live Gemini proof
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}

function Field({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "lime" | "muted";
}) {
  const color = tone === "lime" ? "text-lime" : tone === "muted" ? "text-muted" : "text-white";
  return (
    <div>
      <div className="text-[10px] font-mono text-muted uppercase tracking-wider mb-0.5">
        {label}
      </div>
      <div className={`leading-relaxed ${color}`}>{value}</div>
    </div>
  );
}
