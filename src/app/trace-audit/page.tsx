import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { EvidenceBadge } from "@/components/CustodyUI";
import TraceAuditForm from "@/components/TraceAuditForm";

export const metadata: Metadata = {
  title: "Forensic AI-Agent Audit — OathLock",
  description:
    "Send one anonymized AI-agent trace/log. Get a Blackbox Report showing cost leaks, retry loops, model overkill, missing metadata, and evidence gaps.",
};

const sendItems = [
  "LangSmith export",
  "Langfuse export",
  "OpenTelemetry GenAI spans",
  "Raw JSON trace",
  "Generic JSON/CSV if supported",
  "Generic tool-call logs",
  "Token/cost metadata if available",
  "Model metadata if available",
  "No secrets, no API keys, no customer PII",
];

const getItems = [
  "Blackbox Report",
  "Detector findings",
  "Cost/context leak summary",
  "Evidence levels",
  "Missing metadata/gaps",
  "Prevention plan",
  "Clear labels for confirmed, inferred, missing, unproven",
];

const liveDetectors = [
  "Repeated context",
  "Bloated tool output",
  "Retry spiral",
  "Model overkill",
  "Missing usage/model metadata",
];

const roadmapModules = [
  "Identity gaps",
  "Credential chain",
  "Model receipts",
  "Data/policy gaps",
  "Live enforcement",
];

export default function TraceAuditPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-6xl px-6 pt-24 pb-16">
        <header className="border-b border-[#1a1a1a] pb-8">
          <div className="mb-3 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-muted">
            <span className="h-2 w-2 bg-lime" />
            Forensic intake
          </div>
          <h1 className="max-w-4xl text-4xl font-bold tracking-tight sm:text-5xl">
            Forensic AI-Agent Audit
          </h1>
          <p className="mt-4 max-w-3xl text-lg leading-relaxed text-white">
            Send one anonymized AI-agent trace/log. Get a Blackbox Report.
          </p>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">
            OathLock audits agent runs for cost leaks, retry loops, model overkill, missing
            metadata, and evidence gaps. Long term, this becomes chain-of-custody infrastructure
            for autonomous AI.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a
              href="#request-audit"
              className="inline-flex rounded-md bg-lime px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
            >
              Upload trace/log
            </a>
            <Link
              href="/report/sample"
              className="inline-flex rounded-md border border-[#333] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#111]"
            >
              View Blackbox Report
            </Link>
          </div>
        </header>

        <section className="mt-8 border border-[#222] bg-[#111] p-5">
          <p className="max-w-4xl text-sm leading-relaxed text-muted">
            Send one anonymized AI-agent trace/log. OathLock returns a Blackbox Report showing cost
            leaks, retry loops, model overkill, missing metadata, and what cannot be proven.
          </p>
        </section>

        <div className="mt-10 grid gap-8 lg:grid-cols-[1fr_0.95fr]">
          <div className="space-y-8">
            <ChecklistSection index="01" title="What to send" items={sendItems} />
            <ChecklistSection index="02" title="What you get" items={getItems} />

            <section className="border border-[#1a1a1a] bg-[#0d0d0d] p-6">
              <SectionHeader index="03" title="What OathLock detects today" />
              <div className="grid gap-4 md:grid-cols-2">
                <DetectorList title="Live" badge="available today" items={liveDetectors} live />
                <DetectorList title="Roadmap" badge="future modules" items={roadmapModules} />
              </div>
            </section>

            <section className="border border-[#1a1a1a] bg-[#0d0d0d] p-6">
              <SectionHeader index="04" title="Why not observability?" />
              <p className="text-sm leading-relaxed text-muted">
                OathLock does not replace LangSmith, Langfuse, Datadog, or your existing tracing
                stack. It audits traces after the fact and produces a forensic report showing
                waste, gaps, and missing proof.
              </p>
            </section>

            <section className="border border-[#1a1a1a] bg-[#0d0d0d] p-6">
              <SectionHeader index="05" title="Trust / caveat" />
              <p className="text-sm leading-relaxed text-muted">
                OathLock does not invent proof. It labels what is confirmed, inferred, missing, or
                unproven from the trace/logs provided.
              </p>
            </section>

            <section className="border border-[#1a1a1a] bg-[#0d0d0d] p-6">
              <SectionHeader index="06" title="Report examples" />
              <div className="flex flex-wrap gap-3">
                <Link
                  href="/report/sample"
                  className="rounded-md border border-lime/35 bg-lime/5 px-4 py-2 text-sm font-semibold text-lime hover:bg-lime/10"
                >
                  Current detector sample
                </Link>
                <Link
                  href="/report/full-chain-demo"
                  className="rounded-md border border-[#333] px-4 py-2 text-sm font-semibold text-white hover:bg-[#111]"
                >
                  Full synthetic chain demo
                </Link>
              </div>
            </section>
          </div>

          <div id="request-audit" className="lg:sticky lg:top-20 lg:self-start">
            <TraceAuditForm />
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}

function SectionHeader({ index, title }: { index: string; title: string }) {
  return (
    <div className="mb-4 border-b border-[#1a1a1a] pb-3">
      <div className="flex items-baseline gap-3">
        <span className="font-mono text-[11px] text-lime">{index}</span>
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      </div>
    </div>
  );
}

function ChecklistSection({ index, title, items }: { index: string; title: string; items: string[] }) {
  return (
    <section className="border border-[#1a1a1a] bg-[#0d0d0d] p-6">
      <SectionHeader index={index} title={title} />
      <ul className="grid gap-2 text-sm leading-relaxed text-muted sm:grid-cols-2">
        {items.map((item) => (
          <li key={item} className="flex gap-2">
            <span className="mt-1 text-lime">-</span>
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DetectorList({
  title,
  badge,
  items,
  live,
}: {
  title: string;
  badge: string;
  items: string[];
  live?: boolean;
}) {
  return (
    <div className="border border-[#222] bg-[#111] p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        <EvidenceBadge level={live ? "observed" : "planned"}>{badge}</EvidenceBadge>
      </div>
      <ul className="space-y-2 text-sm text-muted">
        {items.map((item) => (
          <li key={item} className="flex gap-2">
            <span className={live ? "text-lime" : "text-zinc-600"}>-</span>
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
