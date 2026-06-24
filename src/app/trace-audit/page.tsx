import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import AuditRequestForm from "@/components/AuditRequestForm";
import TraceUploadAnalyzer from "@/components/TraceUploadAnalyzer";
import ReferralWidget from "@/components/ReferralWidget";

export const metadata: Metadata = {
  title: "Forensic AI-Agent Audit — OathLock",
  description:
    "Give OathLock one AI-agent trace. Get a Blackbox Report showing cost leaks, retry loops, model overkill, missing metadata, and evidence gaps.",
};

// One source of truth: each tier carries its price AND its deliverables, so the
// page renders a single pricing-and-deliverables row instead of two tables.
type Tier = {
  name: string;
  price: string;
  cadence: string;
  items: string[];
  state: "default" | "featured" | "waitlist";
};

const TIERS: Tier[] = [
  {
    name: "Early manual audit",
    price: "$49–$149",
    cadence: "one trace",
    state: "default",
    items: [
      "One reviewed trace or log excerpt",
      "Failure-mode summary",
      "Detector findings + evidence snippets",
      "Fix-first recommendation",
      "Short Blackbox Report",
    ],
  },
  {
    name: "Startup forensic audit",
    price: "$300–$750",
    cadence: "engagement",
    state: "featured",
    items: [
      "Deeper multi-run review",
      "Waste and failure pattern analysis",
      "Root-cause breakdown",
      "Prioritized prevention plan",
      "Founder/team-ready report",
    ],
  },
  {
    name: "Team subscription",
    price: "$99–$499",
    cadence: "per month · future",
    state: "waitlist",
    items: [
      "Recurring trace reviews",
      "Team reports",
      "Detector history",
      "Prevention tracking",
      "Not available yet — waitlist only",
    ],
  },
];

const sendItems = [
  "OathLock / LangSmith / OTel export",
  "Claude Code-style transcript",
  "Raw logs or tool-call logs",
  "Token/cost metadata if available",
];

const redactionRules = [
  "No secrets or private keys",
  "No PHI or customer-sensitive data",
  "Redacted traces only",
  "You must have permission to submit",
];

export default function TraceAuditPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-5xl px-6 pt-24 pb-16">
        {/* Hero */}
        <header className="border-b border-[#1a1a1a] pb-10">
          <div className="mb-3 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-muted">
            <span className="h-2 w-2 bg-lime" />
            Forensic intake
          </div>
          <h1 className="max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl">
            Forensic AI-agent audit
          </h1>
          <p className="mt-4 max-w-2xl text-lg leading-relaxed text-white">
            Give OathLock one agent trace. Get a Blackbox Report: what failed, where tokens and
            money were wasted, the evidence that proves it, and what to change.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a
              href="#analyze"
              className="inline-flex rounded-md bg-lime px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
            >
              Upload a trace
            </a>
            <Link
              href="/report/sample"
              className="inline-flex rounded-md border border-[#333] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#111]"
            >
              View sample report
            </Link>
          </div>
          <p className="mt-5 max-w-2xl text-sm leading-relaxed text-muted">
            Not observability. LangSmith, Langfuse, Helicone, Braintrust, and AgentOps show live
            dashboards while a run happens. OathLock is the postmortem layer for{" "}
            <span className="text-white">after</span> a run fails or runs expensive.
          </p>
        </header>

        {/* 01 — Self-serve analyzer */}
        <Section id="analyze" index="01" title="Try it now — runs in your browser">
          <p className="mb-5 max-w-2xl text-sm leading-relaxed text-muted">
            Drop a JSON trace or run a bundled sample. Nothing is uploaded — analysis happens in your
            browser using the same detectors as the paid audit.
          </p>
          <TraceUploadAnalyzer />
        </Section>

        {/* 02 — Pricing + deliverables (merged) */}
        <Section index="02" title="Pricing & what you get">
          <p className="mb-5 max-w-2xl text-sm leading-relaxed text-muted">
            Price and deliverables together. Reports show estimated waste and likely failure modes —
            never guaranteed savings.
          </p>
          <div className="grid gap-4 md:grid-cols-3">
            {TIERS.map((tier) => (
              <TierCard key={tier.name} tier={tier} />
            ))}
          </div>
        </Section>

        {/* Referral offer */}
        <div className="mt-8">
          <ReferralWidget />
        </div>

        {/* Why not observability — slim strip */}
        <section className="mt-8 flex items-start gap-4 border border-[#1a1a1a] bg-[#0d0d0d] p-5">
          <div className="mt-0.5 shrink-0 font-mono text-[11px] uppercase tracking-wider text-lime">
            Why not
            <br />
            observability?
          </div>
          <p className="text-sm leading-relaxed text-muted">
            OathLock does not replace LangSmith, Langfuse, Datadog, or your tracing stack. It audits
            traces after the fact and returns evidence-backed findings — clearly labeled confirmed,
            inferred, missing, or unproven. It never invents proof.
          </p>
        </section>

        {/* 03 — Request audit + rules sidebar */}
        <Section index="03" title="Request a manual audit">
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <div id="request-audit">
              <AuditRequestForm />
            </div>
            <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
              <RuleCard title="What to send" icon="-" items={sendItems} />
              <div className="border border-amber-500/30 bg-amber-500/5 p-5">
                <div className="mb-3 font-mono text-[11px] uppercase tracking-wider text-amber-400">
                  Redaction rules
                </div>
                <ul className="space-y-2 text-sm leading-relaxed text-muted">
                  {redactionRules.map((r) => (
                    <li key={r} className="flex gap-2">
                      <span className="mt-0.5 text-amber-400">-</span>
                      <span>{r}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <p className="px-1 text-xs leading-relaxed text-muted">
                OathLock is collecting real, redacted AI-agent traces to study how runs fail. A
                sanitized trace from coding, research, support, or workflow agents helps — and earns
                a forensic look in return.
              </p>
            </aside>
          </div>
        </Section>

        {/* Footer band — finished report examples */}
        <div className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-[#1a1a1a] pt-6">
          <span className="text-sm text-muted">See a finished report</span>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/report/sample"
              className="inline-flex items-center gap-2 rounded-md border border-lime/35 bg-lime/5 px-4 py-2 text-sm font-semibold text-lime hover:bg-lime/10"
            >
              Sample Blackbox Report
              <Arrow />
            </Link>
            <Link
              href="/report/full-chain-demo"
              className="inline-flex items-center gap-2 rounded-md border border-[#333] px-4 py-2 text-sm font-semibold text-white hover:bg-[#111]"
            >
              Full-chain demo
              <Arrow />
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}

function Section({
  id,
  index,
  title,
  children,
}: {
  id?: string;
  index: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="mt-12 scroll-mt-20">
      <div className="mb-4 flex items-baseline gap-3">
        <span className="font-mono text-[12px] text-lime">{index}</span>
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function TierCard({ tier }: { tier: Tier }) {
  const featured = tier.state === "featured";
  const waitlist = tier.state === "waitlist";
  return (
    <div
      className={`relative flex flex-col border p-5 ${
        featured ? "border-lime/50 bg-lime/5" : "border-[#222] bg-[#111]"
      }`}
    >
      {featured && (
        <span className="absolute -top-2.5 left-5 bg-lime px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-white">
          Most popular
        </span>
      )}
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-semibold text-white">{tier.name}</div>
        {waitlist && (
          <span className="border border-zinc-700 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted">
            Waitlist
          </span>
        )}
      </div>
      <div className={`mt-2 text-2xl font-bold ${waitlist ? "text-muted" : "text-white"}`}>
        {tier.price}
      </div>
      <div className="font-mono text-[10px] uppercase tracking-wider text-muted">{tier.cadence}</div>
      <div className="my-4 h-px bg-[#1f1f1f]" />
      <ul className="space-y-2 text-xs leading-relaxed text-muted">
        {tier.items.map((item) => (
          <li key={item} className="flex gap-2">
            <span className={`mt-0.5 ${waitlist ? "text-zinc-600" : "text-lime"}`}>
              {waitlist ? "·" : "✓"}
            </span>
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RuleCard({ title, icon, items }: { title: string; icon: string; items: string[] }) {
  return (
    <div className="border border-[#222] bg-[#111] p-5">
      <div className="mb-3 font-mono text-[11px] uppercase tracking-wider text-muted">{title}</div>
      <ul className="space-y-2 text-sm leading-relaxed text-muted">
        {items.map((item) => (
          <li key={item} className="flex gap-2">
            <span className="mt-0.5 text-lime">{icon}</span>
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Arrow() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6 3L11 8L6 13"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
