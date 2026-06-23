import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { AuditCTA, CustodyChain, DetectorCard, EvidenceBadge, RiskFinding } from "@/components/CustodyUI";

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
    status: "Planned" as const,
    body: "Will compare tool output size against what downstream prompts actually use.",
  },
  {
    title: "Missing model metadata",
    category: "Model proof gaps",
    status: "Planned" as const,
    body: "Will flag model claims that cannot be verified from provider metadata, signed receipts, or runtime evidence.",
  },
  {
    title: "Shared credential",
    category: "Identity/control gaps",
    status: "Planned" as const,
    body: "Will distinguish a human token used by an agent, shared credentials, and ownerless agent actions when the source log contains identity fields.",
  },
  {
    title: "Action outside declared scope",
    category: "Data/policy gaps",
    status: "Research" as const,
    body: "Requires policy inputs and tool/action logs before OathLock can correlate a policy boundary to an agent action.",
  },
];

const evidenceLevels = [
  ["Claimed", "A system or user says something happened. Useful context, weak proof."],
  ["Observed metadata", "The trace contains explicit fields such as model, tokens, tool name, or timestamps."],
  ["Correlated logs", "Multiple logs agree on the same action chain or cost event."],
  ["Tamper-evident chain", "Events are linked so modification becomes visible after capture."],
  ["Signed receipt", "A provider, tool, or runtime signs the evidence it produced."],
  ["Runtime attestation", "The runtime proves what code, identity, and policy were active during execution."],
];

export default function Home() {
  return (
    <>
      <Nav />
      <main>
        <Hero />
        <Problem />
        <Chain />
        <Detects />
        <SampleBlackbox />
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
            Models think. Agents act. OathLock proves what happened.
          </div>
          <h1 className="max-w-4xl text-5xl font-bold leading-[1.02] tracking-tight text-[#f5f0e8] sm:text-6xl lg:text-7xl">
            OathLock is the black box layer for autonomous AI.
          </h1>
          <p className="mt-6 max-w-3xl text-base leading-relaxed text-muted sm:text-lg">
            AI agents can read files, call tools, use credentials, touch data, spend tokens, and
            trigger business actions. OathLock reconstructs the chain of custody behind every
            action: human &rarr; agent &rarr; model &rarr; tool &rarr; data &rarr; action &rarr; proof.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/report/sample"
              className="inline-flex items-center justify-center rounded-md bg-lime px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
            >
              View sample blackbox report
            </Link>
            <Link
              href="/trace-audit"
              className="inline-flex items-center justify-center rounded-md border border-[#333] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#111]"
            >
              Request chain-of-custody audit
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
          <h2 className="text-3xl font-bold">AI agents are getting access before accountability.</h2>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            "Companies have traces, logs, identities, invoices, and policies, but they are fragmented.",
            "After something happens, most teams cannot prove who authorized it, which agent acted, or what model ran.",
            "Data access, tool calls, cost, policy, and final action often live in separate systems with no shared custody record.",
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

function Chain() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-16">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 max-w-2xl">
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-red">Chain of custody</div>
          <h2 className="text-3xl font-bold">Turn fragmented traces, logs, identities, invoices, and policies into one chain of custody.</h2>
        </div>
        <CustodyChain />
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
            <h2 className="text-3xl font-bold">The legacy detector engine now sits inside OathLock.</h2>
          </div>
          <p className="max-w-xl text-sm leading-relaxed text-muted">
            Live detectors are separated from planned custody modules. OathLock does not pretend a
            source log proves fields it does not contain.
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

function SampleBlackbox() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-16">
      <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[0.9fr_1.1fr]">
        <div>
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-red">Sample blackbox report</div>
          <h2 className="text-3xl font-bold">OathLock Blackbox Report</h2>
          <p className="mt-4 text-sm leading-relaxed text-muted">
            The existing sample report is preserved, but framed as a custody report. It keeps the
            same cost numbers, caveats, prevention plan, and proof methodology.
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
            Human/agent/task/model/tool/cost/policy/proof fields are shown with unavailable fields labeled.
          </RiskFinding>
          <RiskFinding title="Cost/context finding" status="Live">
            The internal detector engine attributes $0.18 to repeated-context waste and leaves the remaining delta unattributed.
          </RiskFinding>
          <RiskFinding title="Policy gaps" status="Sample">
            Prevention rules are advisory. Runtime enforcement and signed policy receipts are planned.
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
          <h2 className="text-3xl font-bold">We show what is claimed, observed, correlated, missing, or cryptographically proven.</h2>
          <p className="mt-4 text-sm leading-relaxed text-muted">
            OathLock does not magically prove what logs do not contain. Stronger evidence requires
            provider metadata, signed receipts, or runtime attestation.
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
