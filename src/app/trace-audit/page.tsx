import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

export const metadata: Metadata = {
  title: "Chain-of-Custody Audit — OathLock",
  description:
    "Send a redacted AI-agent run log. OathLock returns a chain-of-custody report across identity, model proof, data access, cost, policy, and available evidence.",
};

// Established contact address (reused from the app footer/security pages). To use
// a dedicated inbox later, swap this single constant for e.g. audits@runleak.dev.
const AUDIT_EMAIL = "security@runleak.dev";

const SUBMISSION_TEMPLATE = `Project/tool:
Agent used:
Goal of the run:
Was it successful:
Log/trace:
Known token/cost metadata:
What felt wasteful:
Can OathLock quote this publicly? yes/no:`;

// mailto body must NOT request secrets. It carries the template + a redaction
// reminder only.
const MAILTO_BODY = `Paste your REDACTED trace below. Do NOT include API keys, .env files, tokens, cookies, PII, or unredacted production logs.

${SUBMISSION_TEMPLATE}`;

const mailtoHref = `mailto:${AUDIT_EMAIL}?subject=${encodeURIComponent(
  "OathLock Chain-of-Custody Audit",
)}&body=${encodeURIComponent(MAILTO_BODY)}`;

export default function TraceAuditPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-4xl px-6 pt-24 pb-16">
        <div className="mb-8">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Audit Intake
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">Chain-of-Custody Audit</h1>
          <p className="text-muted text-sm leading-relaxed max-w-2xl">
            Send a redacted Claude Code, Codex, OpenCode, Gemini CLI, Cursor-style agent, or custom
            agent run log. OathLock will reconstruct the action chain and identify cost leaks,
            identity gaps, model proof gaps, sensitive-data risks, and policy failures when the
            source evidence supports them.
          </p>
          <p className="text-muted text-xs leading-relaxed max-w-2xl mt-2">
            Free audits are manual and limited. OathLock does not guarantee savings. Unknown values
            stay unknown. Do not send secrets. Public examples require permission.
          </p>
          <p className="text-muted text-xs leading-relaxed max-w-2xl mt-2">
            Not sure what to send?{" "}
            <Link href="/sample-traces" className="text-lime hover:underline">
              View sample redacted traces
            </Link>
            , or{" "}
            <Link href="/report/sample-trace" className="text-lime hover:underline">
              see a sample audit report
            </Link>{" "}
            to preview exactly what you get back.
          </p>
        </div>

        {/* Primary CTA */}
        <div className="flex flex-wrap items-center gap-3 mb-10">
          <a
            href={mailtoHref}
            className="bg-lime text-white px-5 py-2.5 rounded-md font-bold text-sm hover:bg-[#64131f] transition-colors"
          >
            Send redacted trace
          </a>
          <span className="text-xs text-muted font-mono">
            opens your mail client · subject &ldquo;OathLock Chain-of-Custody Audit&rdquo;
          </span>
        </div>

        {/* Why now? */}
        <section className="mb-8 bg-[#111] border border-[#222] rounded-xl p-6">
          <div className="text-sm font-semibold mb-2">Why now?</div>
          <p className="text-xs text-muted leading-relaxed">
            AI agents are starting to do serious work, but their execution is still hard to audit.
            OathLock turns redacted traces into chain-of-custody reports, findings, prevention rules, and policy
            checks.
          </p>
        </section>

        {/* 1. What you get */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-4">
            <span className="w-2 h-2 rounded-full bg-lime" />
            What you get
          </div>
          <ul className="grid sm:grid-cols-2 gap-2 text-sm">
            {[
              "Normalized trace ledger",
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

        {/* 2 + 3. what to send / not send */}
        <section className="grid sm:grid-cols-2 gap-4 mb-8">
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-lime mb-3 uppercase tracking-wider">
              ● What to send
            </div>
            <p className="text-xs text-muted mb-3 leading-relaxed">
              OathLock accepts redacted logs/traces from:
            </p>
            <ul className="space-y-1.5 text-sm">
              {[
                "Claude Code summaries",
                "Codex logs",
                "OpenCode logs",
                "Gemini CLI logs",
                "Cursor-style agent logs",
                "Terminal output",
                "Structured runleak.recorded.v0 (legacy engine schema)",
                "Screenshots only if text logs are unavailable",
              ].map((m) => (
                <li key={m} className="flex items-start gap-2">
                  <span className="text-lime mt-0.5">✓</span>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-red mb-3 uppercase tracking-wider">
              ✕ What not to send
            </div>
            <ul className="space-y-1.5 text-sm text-muted">
              {[
                "API keys",
                ".env files",
                "Customer PII",
                "Private keys",
                "Auth tokens",
                "Cookies",
                "Full proprietary source files (unless intentionally shared)",
                "Unredacted production logs",
              ].map((m) => (
                <li key={m} className="flex items-start gap-2">
                  <span className="text-red mt-0.5">✕</span>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* 4. Redaction checklist */}
        <section className="mb-8 bg-[#111] border border-[#222] rounded-xl p-6">
          <div className="text-sm font-semibold mb-3">Redaction checklist</div>
          <ul className="grid sm:grid-cols-2 gap-2 text-xs text-muted">
            {[
              "Remove API keys",
              "Remove tokens/secrets",
              "Remove customer names/emails",
              "Remove private URLs",
              "Remove internal credentials",
              "Replace sensitive file names if needed",
              "Keep command names, error types, token/cost usage if safe",
            ].map((m) => (
              <li key={m} className="flex items-start gap-2">
                <span className="text-muted mt-0.5">☐</span>
                <span>{m}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* 5. Submission format */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-3">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Submission format
          </div>
          <p className="text-xs text-muted mb-3 leading-relaxed">
            Copy this template into your email (the &ldquo;Send redacted trace&rdquo; button
            pre-fills it). Paste your redacted log under <span className="font-mono">Log/trace</span>.
          </p>
          <pre className="bg-[#0a0a0a] border border-[#1a1a1a] rounded-lg p-4 text-xs text-muted overflow-x-auto scrollbar-thin leading-relaxed">
            {SUBMISSION_TEMPLATE}
          </pre>
        </section>

        {/* 6. Proof links */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-3">
            <span className="w-2 h-2 rounded-full bg-lime" />
            See what you&apos;ll get back
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/sample-traces"
              className="border border-[#333] text-white px-4 py-2 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              Sample traces
            </Link>
            <Link
              href="/evidence"
              className="border border-[#333] text-white px-4 py-2 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              Evidence gallery
            </Link>
            <Link
              href="/report/live-gemini"
              className="border border-[#333] text-white px-4 py-2 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              Live Gemini proof
            </Link>
            <Link
              href="/report/sample"
              className="border border-[#333] text-white px-4 py-2 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              Sample blackbox report
            </Link>
            <Link
              href="/bench"
              className="border border-[#333] text-white px-4 py-2 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              Benchmark Mode
            </Link>
          </div>
        </section>

        {/* Claims discipline */}
        <section className="mb-8 bg-[#111] border border-[#222] rounded-xl p-6">
          <div className="text-sm font-semibold mb-3">Before you submit</div>
          <ul className="text-xs text-muted space-y-2 leading-relaxed list-disc list-inside">
            <li>Free audits are manual and limited.</li>
            <li>OathLock does not guarantee savings.</li>
            <li>Unknown values stay unknown.</li>
            <li>Do not send secrets.</li>
            <li>Public examples require permission.</li>
          </ul>
        </section>

        <div className="text-center pt-2">
          <a
            href={mailtoHref}
            className="bg-lime text-white px-6 py-3 rounded-md font-bold text-sm hover:bg-[#64131f] transition-colors inline-block"
          >
            Send redacted trace
          </a>
        </div>
      </main>
      <Footer />
    </div>
  );
}
