import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { AuditCTA, DetectorCard, EvidenceBadge, RiskFinding } from "@/components/CustodyUI";
import CleanVsMessyProof from "@/components/CleanVsMessyProof";

const detectorGroups = [
  {
    title: "Repeated context",
    category: "Cost/context leaks",
    status: "Live" as const,
    body: "Detects repeated prompt blocks across model calls using block IDs and similarity matching. The current sample report attributes only the waste supported by trace evidence.",
  },
  {
    title: "Bloated tool output",
    category: "Cost/context leaks",
    status: "Live" as const,
    body: "Flags oversized tool output carried into later model calls when the trace includes tool payloads.",
  },
  {
    title: "Retry spiral",
    category: "Cost/context leaks",
    status: "Live" as const,
    body: "Flags repeated attempts or near-identical loops after failures when the trace exposes step outcomes.",
  },
  {
    title: "Model overkill",
    category: "Cost/context leaks",
    status: "Live" as const,
    body: "Flags premium-model usage where task shape and metadata indicate a lower-cost model could have handled the step.",
  },
  {
    title: "Missing usage/model metadata",
    category: "Evidence gaps",
    status: "Live" as const,
    body: "Flags absent model IDs, token counts, cost fields, tool timings, or usage metadata needed for attribution.",
  },
];

const evidenceLevels = [
  ["Claimed", "A system or user says something happened. Useful context, weak proof."],
  ["Observed metadata", "The trace contains explicit fields such as model, tokens, tool name, or timestamps."],
  ["Correlated logs", "Multiple logs agree on the same action chain or cost event."],
  ["Unproven", "The trace does not contain enough evidence to support the claim."],
  ["Roadmap: signed receipt", "Future module when providers or tools expose signed evidence."],
  ["Roadmap: runtime attestation", "Future module for proving execution environment details."],
];

export default function Home() {
  return (
    <>
      <Nav />
      <main>
        <Hero />
        <Problem />
        <StartWithReport />
        <Detects />
        <WhatWeNeed />
        <WhatYouGet />
        <WhyNotObservability />
        <SampleBlackbox />
        <CleanVsMessyProofSection />
        <EvidenceLevels />
        <AuditOffer />
      </main>
      <Footer />
    </>
  );
}

function Hero() {
  return (
    <section className="px-6 pb-20 pt-32">
      <div className="mx-auto max-w-6xl">
        <div className="max-w-4xl">
          <div className="mb-5 inline-flex border border-[#24201f] bg-[#0d0d0d] px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-muted">
            Forensic auditor for AI-agent runs
          </div>
          <h1 className="max-w-4xl text-5xl font-bold leading-[1.02] tracking-tight text-[#f5f0e8] sm:text-6xl lg:text-7xl">
            Forensic audits for AI-agent runs.
          </h1>
          <p className="mt-6 max-w-3xl text-base leading-relaxed text-muted sm:text-lg">
            Upload traces/logs. Get a Blackbox Report showing cost leaks, retry loops, model
            overkill, missing metadata, and what cannot be proven.
          </p>
          <p className="mt-3 font-mono text-xs uppercase tracking-wider text-muted">
            Long term: chain of custody for autonomous AI.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/report/sample"
              className="inline-flex items-center justify-center rounded-md bg-lime px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
            >
              View sample Blackbox Report
            </Link>
            <Link
              href="/trace-audit"
              className="inline-flex items-center justify-center rounded-md border border-[#333] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#111]"
            >
              Upload trace/log
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

function Problem() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-16">
      <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[0.8fr_1.2fr]">
        <div>
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-red">The problem</div>
          <h2 className="text-3xl font-bold">Agent runs are expensive to debug after the fact.</h2>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            "Teams already have traces, spans, tool logs, and provider metadata, but they are hard to turn into a clear incident-style report.",
            "Waste often hides in repeated context, oversized tool output, retries, premium-model overuse, and missing usage fields.",
            "OathLock audits the run after the fact and labels what is confirmed, inferred, missing, or unproven.",
          ].map((copy) => (
            <div key={copy} className="border border-[#24201f] bg-[#0d0d0d] p-5 text-sm leading-relaxed text-muted">
              {copy}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function StartWithReport() {
  const steps = [
    "Upload anonymized trace/log",
    "OathLock runs forensic detectors and evidence checks",
    "Receive a Blackbox Report with findings, gaps, and prevention steps",
  ];

  return (
    <section className="border-t border-[#1a1a1a] px-6 py-16">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 max-w-3xl">
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-red">
            Core artifact
          </div>
          <h2 className="text-3xl font-bold">Start with the Blackbox Report</h2>
          <p className="mt-4 text-sm leading-relaxed text-muted">
            The day-one product is the Blackbox Report: a forensic audit artifact for one AI-agent
            run. It starts from anonymized traces/logs and shows cost/context leaks, retry loops,
            model overkill, missing metadata, and evidence gaps.
          </p>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {steps.map((step, index) => (
            <div key={step} className="border border-[#222] bg-[#0d0d0d] p-5">
              <div className="mb-3 font-mono text-[11px] text-lime">
                {String(index + 1).padStart(2, "0")}
              </div>
              <div className="text-sm font-semibold">{step}</div>
            </div>
          ))}
        </div>
        <Link
          href="/report/sample"
          className="mt-6 inline-flex rounded-md bg-lime px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
        >
          Open the proof artifact
        </Link>
      </div>
    </section>
  );
}

function CleanVsMessyProofSection() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-16">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 max-w-3xl">
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-red">
            Evidence
          </div>
          <h2 className="text-3xl font-bold">Clean vs messy, same analyzer.</h2>
          <p className="mt-4 text-sm leading-relaxed text-muted">
            OathLock distinguishes a clean AI-agent run from a messy one using the
            official anonymized coding-agent fixtures — no new instrumentation.
          </p>
        </div>
        <CleanVsMessyProof />
      </div>
    </section>
  );
}

function Detects() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-16">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div>
            <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-red">What OathLock detects</div>
            <h2 className="text-3xl font-bold">Cost/context forensics plus evidence gaps.</h2>
          </div>
          <p className="max-w-xl text-sm leading-relaxed text-muted">
            These detectors depend on what your trace contains. OathLock reports supported
            findings and labels missing fields instead of filling them in.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {detectorGroups.map((detector) => (
            <DetectorCard
              key={detector.title}
              title={detector.title}
              category={detector.category}
              status={detector.status}
            >
              {detector.body}
            </DetectorCard>
          ))}
        </div>
      </div>
    </section>
  );
}

function WhatWeNeed() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-16">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 max-w-3xl">
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-red">
            What we need from you
          </div>
          <h2 className="text-3xl font-bold">One anonymized AI-agent trace/log.</h2>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {[
            "No secrets",
            "No customer PII",
            "Provider/model metadata if available",
            "Token/cost metadata if available",
            "Tool call logs if available",
            "LangSmith, Langfuse, OpenTelemetry GenAI, raw JSON, or generic logs",
          ].map((item) => (
            <div key={item} className="border border-[#222] bg-[#0d0d0d] p-4 text-sm text-muted">
              {item}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function WhatYouGet() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-16">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 max-w-3xl">
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-red">
            What you get
          </div>
          <h2 className="text-3xl font-bold">A Blackbox Report built for forensic review.</h2>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {[
            "Blackbox Report",
            "Detector findings",
            "Cost/context leak summary",
            "Evidence levels",
            "Missing metadata/gaps",
            "Prevention plan",
          ].map((item) => (
            <div key={item} className="border border-[#222] bg-[#111] p-4 text-sm font-semibold">
              {item}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function WhyNotObservability() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-16">
      <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[0.8fr_1.2fr]">
        <div>
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-red">
            Why not observability?
          </div>
          <h2 className="text-3xl font-bold">OathLock audits traces after the fact.</h2>
        </div>
        <p className="text-sm leading-relaxed text-muted">
          OathLock does not replace LangSmith, Langfuse, Datadog, or your existing tracing stack.
          It audits traces after the fact and produces a forensic report showing waste, gaps, and
          missing proof.
        </p>
      </div>
    </section>
  );
}

function SampleBlackbox() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-16">
      <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[0.9fr_1.1fr]">
        <div>
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-red">Sample Blackbox Report</div>
          <h2 className="text-3xl font-bold">OathLock Blackbox Report</h2>
          <p className="mt-4 text-sm leading-relaxed text-muted">
            This is the core proof artifact for the wedge: current detector evidence, cost/context
            findings, caveats, prevention plan, and evidence levels.
          </p>
          <Link href="/report/sample" className="mt-6 inline-flex rounded-md border border-[#333] px-5 py-3 text-sm font-semibold hover:bg-[#111]">
            View full report
          </Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <RiskFinding title="What happened" status="Sample">
            A synthetic run repeated the same 18,420-token context block across later model calls.
          </RiskFinding>
          <RiskFinding title="Chain reconstructed" status="Sample">
            Confirmed, inferred, missing, and unproven fields are labeled.
          </RiskFinding>
          <RiskFinding title="Cost/context finding" status="Live">
            The internal detector engine attributes $0.18 to repeated-context waste and leaves the remaining delta unattributed.
          </RiskFinding>
          <RiskFinding title="Policy gaps" status="Sample">
            Identity proof, signed receipts, and live enforcement remain roadmap modules.
          </RiskFinding>
        </div>
      </div>
    </section>
  );
}

function EvidenceLevels() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-16">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 max-w-3xl">
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-red">Evidence levels</div>
          <h2 className="text-3xl font-bold">We label what is confirmed, inferred, missing, or unproven.</h2>
          <p className="mt-4 text-sm leading-relaxed text-muted">
            OathLock does not invent proof. Stronger chain-of-custody modules are roadmap work,
            not the day-one forensic audit wedge.
          </p>
        </div>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {evidenceLevels.map(([title, desc], index) => (
            <div key={title} className="border border-[#24201f] bg-[#0d0d0d] p-5">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="font-semibold">{title}</h3>
                <EvidenceBadge level={index < 2 ? "observed" : index < 3 ? "correlated" : "planned"}>
                  Level {index + 1}
                </EvidenceBadge>
              </div>
              <p className="text-sm leading-relaxed text-muted">{desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function AuditOffer() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-16">
      <div className="mx-auto max-w-6xl">
        <AuditCTA />
      </div>
    </section>
  );
}

