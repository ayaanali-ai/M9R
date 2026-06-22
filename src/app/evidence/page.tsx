import { readFileSync } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import EvidenceFlow from "@/components/EvidenceFlow";

export const metadata: Metadata = {
  title: "RunLeak Evidence Gallery",
  description:
    "Proof artifacts for AI agent accountability: recorded traces, measured-vs-unknown ledgers, prevention rules, advisory policy, and CI dry-run results — with no fake savings claims.",
};

// --- Read committed artifacts at build time (no provider call, no estimation). ---
type PreventionRule = {
  id: string;
  title?: string;
  leakType?: string;
  fixNow?: string;
  policyRule?: string;
};

function readJson<T>(rel: string): T {
  return JSON.parse(readFileSync(path.join(process.cwd(), rel), "utf8")) as T;
}

const preventionExample = readJson<{ preventionRules: PreventionRule[] }>(
  "examples/prevention-rules.example.json",
);
const preventionRules = preventionExample.preventionRules ?? [];

const LAUNCH_CAPTION =
  "RunLeak evidence gallery: one real Gemini trace, measured tokens, unknown cost/energy, proof package, advisory policy, and CI dry-run. The point is simple: agent runs need ledgers where unknown stays unknown.";

const overviewCards: Array<{ title: string; desc: string; href: string }> = [
  {
    title: "Live Gemini trace",
    desc: "One real provider response recorded into a normalized ledger.",
    href: "/report/live-gemini",
  },
  {
    title: "Proof package",
    desc: "Allowed/forbidden claims attached; exact fields copied verbatim.",
    href: "/report/live-gemini",
  },
  {
    title: "Advisory policy",
    desc: "Deterministic pass/warn/fail honesty checks over the trace.",
    href: "/report/live-gemini",
  },
  {
    title: "CI dry-run",
    desc: "Non-blocking gate result; enforce mode is explicit opt-in.",
    href: "/report/live-gemini",
  },
  {
    title: "Sample audit report",
    desc: "Full audit output on a synthetic redacted trace: findings → rules → policy → CI.",
    href: "/report/sample-trace",
  },
];

export default function EvidenceGallery() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-4xl px-6 pt-24 pb-16">
        <div className="mb-8">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Evidence Gallery
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">
            Proof artifacts for AI agent accountability
          </h1>
          <p className="text-muted text-sm leading-relaxed max-w-2xl">
            Recorded traces, measured-vs-unknown ledgers, prevention rules, advisory policy, and CI
            dry-run results — with no fake savings claims.
          </p>
        </div>

        {/* 1. Evidence overview cards */}
        <section className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-10">
          {overviewCards.map((c) => (
            <Link
              key={c.title}
              href={c.href}
              className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5 hover:border-[#333] transition-colors"
            >
              <div className="text-sm font-semibold mb-1">{c.title}</div>
              <p className="text-xs text-muted leading-relaxed">{c.desc}</p>
            </Link>
          ))}
        </section>

        {/* 2. Measured vs unknown ledger */}
        <section className="mb-10 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <span className="w-2 h-2 rounded-full bg-lime" />
              Measured vs unknown ledger
            </div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-lime border border-lime/40 rounded px-2.5 py-1">
              Unknown stays unknown
            </span>
          </div>
          <div className="grid sm:grid-cols-3 gap-4">
            <LedgerCol
              tone="lime"
              heading="● Measured"
              rows={[
                ["Model calls", "1"],
                ["Tokens", "22"],
                ["Provider", "Google Gemini"],
                ["Model", "gemini-2.5-flash-lite"],
              ]}
            />
            <LedgerCol
              tone="muted"
              heading="○ Unknown"
              rows={[
                ["Cost", "unknown"],
                ["Energy", "unknown"],
                ["Heat", "unknown"],
                ["Production savings", "unknown"],
              ]}
            />
            <LedgerCol
              tone="white"
              heading="▣ Privacy"
              rows={[
                ["Raw prompt stored", "no"],
                ["API key stored", "no"],
              ]}
            />
          </div>
          <p className="text-xs text-muted leading-relaxed border-t border-[#1a1a1a] mt-4 pt-3">
            Measured values come from{" "}
            <code className="text-white">examples/gemini-live-smoke.normalized.example.json</code>.
            Cost and energy are <span className="font-mono">null</span> — never estimated.
          </p>
        </section>

        {/* 3. Trace-to-policy flow */}
        <section className="mb-10 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Trace-to-policy flow
          </div>
          <EvidenceFlow
            steps={[
              ["Provider response", "A real Gemini call returns explicit usage metadata."],
              ["Recorded session", "RunLeak stores safe summaries and usage fields only."],
              ["Normalized ledger", "Exact model calls and tokens are preserved."],
              ["Proof package", "Allowed/forbidden claims are attached to the trace."],
              ["Advisory policy", "Deterministic checks keep unknown cost/energy honest."],
              ["CI dry-run", "Gate result is non-blocking by default."],
            ]}
          />
        </section>

        {/* 4. Synthetic prevention example */}
        <section className="mb-10 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center justify-between gap-3 mb-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <span className="w-2 h-2 rounded-full bg-lime" />
              Synthetic prevention example
            </div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-orange-400 border border-orange-500/40 rounded px-2.5 py-1">
              Synthetic
            </span>
          </div>
          <p className="text-xs text-muted mb-4 leading-relaxed">
            Synthetic example — not customer data, not production validation. Source:{" "}
            <code className="text-white">examples/prevention-rules.example.json</code>. Format:
            Leak → Fix now → Policy rule.
          </p>
          <div className="space-y-3">
            {preventionRules.map((r) => (
              <div key={r.id} className="bg-[#111] border border-[#222] rounded-lg p-4">
                <div className="text-sm font-semibold mb-2 font-mono">{r.leakType ?? r.id}</div>
                <Row label="Fix now" value={r.fixNow ?? "—"} />
                <Row label="Policy rule" value={r.policyRule ?? "—"} />
              </div>
            ))}
          </div>
        </section>

        {/* 5. CI dry-run visual */}
        <section className="mb-10 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-4">
            <span className="w-2 h-2 rounded-full bg-lime" />
            CI dry-run
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <Note title="Dry-run does not block">
              The default mode always exits 0. It can report what <em>would</em> block without
              breaking anything.
            </Note>
            <Note title="Enforce is explicit">
              Blocking (exit 1) only happens in <span className="font-mono">--mode enforce</span>,
              when the threshold is met.
            </Note>
            <Note title="Deterministic thresholds">
              <span className="font-mono">fail</span> blocks fail checks;{" "}
              <span className="font-mono">warn</span> blocks warn or fail checks.
            </Note>
          </div>
          <p className="text-xs text-muted leading-relaxed border-t border-[#1a1a1a] mt-4 pt-3">
            Source:{" "}
            <code className="text-white">examples/gemini-live-smoke.ci-gate.example.json</code> and{" "}
            <code className="text-white">examples/prevention-rules.ci-gate.example.json</code>. Not
            an active production CI.
          </p>
        </section>

        {/* 6. Proves / does not prove */}
        <section className="grid sm:grid-cols-2 gap-4 mb-10">
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-lime mb-3 uppercase tracking-wider">
              ● What this proves
            </div>
            <ul className="space-y-1.5 text-sm">
              {[
                "Real provider usage can become a RunLeak trace.",
                "Exact model calls/tokens are preserved when explicit.",
                "Unknown cost/energy stay unknown.",
                "Traces can feed proof packages, advisory policy, and dry-run gates.",
                "Prevention rules can be deterministically mapped from findings.",
              ].map((m) => (
                <li key={m} className="flex items-start gap-2">
                  <span className="text-lime mt-0.5">✓</span>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-muted mb-3 uppercase tracking-wider">
              ○ What this does not prove
            </div>
            <ul className="space-y-1.5 text-sm text-muted">
              {[
                "Customer savings",
                "Production validation",
                "Energy measurement",
                "Complete provider coverage",
                "Complete waste detection on every agent run",
              ].map((m) => (
                <li key={m} className="flex items-start gap-2">
                  <span className="mt-0.5">○</span>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Detector coverage v1 */}
        <section className="mb-10 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-4">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Detector coverage v1
          </div>
          <ul className="grid sm:grid-cols-2 gap-2 text-sm">
            {[
              "Repeated context / redundant reads",
              "Build-fix loops",
              "Retry spirals",
              "Bloated tool output",
              "Model overkill",
              "Repeated tool calls",
              "Missing usage metadata",
              "Claims drift",
            ].map((m) => (
              <li key={m} className="flex items-start gap-2">
                <span className="text-lime mt-0.5">✓</span>
                <span>{m}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted leading-relaxed border-t border-[#1a1a1a] mt-4 pt-3">
            Deterministic detectors over structured evidence — no LLM, no estimated cost or energy.
          </p>
        </section>

        {/* Use this proof */}
        <section className="mb-10 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-4">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Use this proof
          </div>
          <div className="flex flex-wrap gap-3 mb-4">
            <Link
              href="/report/live-gemini"
              className="border border-[#333] text-white px-4 py-2 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              View proof
            </Link>
            <Link
              href="/trace-audit"
              className="border border-[#333] text-white px-4 py-2 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              Submit a trace
            </Link>
            <Link
              href="/sample-traces"
              className="border border-[#333] text-white px-4 py-2 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              Sample traces
            </Link>
          </div>
          <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
            Copy launch caption
          </div>
          <pre className="bg-[#0a0a0a] border border-[#1a1a1a] rounded-lg p-4 text-xs text-muted whitespace-pre-wrap leading-relaxed">
            {LAUNCH_CAPTION}
          </pre>
        </section>

        {/* 7. CTA */}
        <div className="text-center pt-2">
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              href="/trace-audit"
              className="bg-lime text-white px-6 py-3 rounded-md font-bold text-sm hover:bg-[#1648cc] transition-colors"
            >
              Submit a redacted trace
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

function LedgerCol({
  heading,
  rows,
  tone,
}: {
  heading: string;
  rows: Array<[string, string]>;
  tone: "lime" | "muted" | "white";
}) {
  const headColor =
    tone === "lime" ? "text-lime" : tone === "muted" ? "text-muted" : "text-white";
  const valColor =
    tone === "lime" ? "text-lime" : tone === "muted" ? "text-muted" : "text-white";
  return (
    <div className="bg-[#111] border border-[#222] rounded-lg p-4">
      <div className={`text-[11px] font-mono uppercase tracking-wider mb-3 ${headColor}`}>
        {heading}
      </div>
      <dl className="space-y-2">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between gap-2">
            <dt className="text-[11px] text-muted font-mono">{k}</dt>
            <dd className={`text-xs font-semibold ${valColor}`}>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="mb-2 last:mb-0">
      <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-0.5">
        {label}
      </div>
      <p className="text-xs text-muted leading-relaxed">{value}</p>
    </div>
  );
}

function Note({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-[#111] border border-[#222] rounded-lg p-4">
      <div className="text-sm font-medium mb-1">{title}</div>
      <p className="text-xs text-muted leading-relaxed">{children}</p>
    </div>
  );
}
