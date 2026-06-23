import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { DetectorCard, EvidenceBadge } from "@/components/CustodyUI";

export const metadata: Metadata = {
  title: "Detectors — OathLock",
  description:
    "Live and roadmap detector coverage for OathLock forensic AI-agent audits.",
};

const detectorGroups = [
  {
    category: "Cost/context leaks",
    detectors: [
      {
        title: "Repeated context",
        status: "Live" as const,
        body: "Finds repeated or highly similar prompt blocks across model calls and attributes only the supported repeated-context waste.",
      },
      {
        title: "Bloated tool output",
        status: "Live" as const,
        body: "Flags oversized tool output that keeps riding along as input tokens after the useful part has passed, when tool payloads are present.",
      },
      {
        title: "Retry spiral",
        status: "Live" as const,
        body: "Flags repeated full reruns or near-identical model-call sequences after recoverable failures.",
      },
      {
        title: "Model overkill",
        status: "Live" as const,
        body: "Compares task shape against model tier when model metadata is present.",
      },
      {
        title: "Missing usage/model metadata",
        status: "Live" as const,
        body: "Flags missing model IDs, usage fields, token counts, cost metadata, or provider details needed for attribution.",
      },
    ],
  },
  {
    category: "Roadmap: identity gaps",
    detectors: [
      {
        title: "Shared credential",
        status: "Planned" as const,
        body: "Will flag actions where a human credential appears to be used by an agent or where ownership is missing.",
      },
      {
        title: "Ownerless agent",
        status: "Planned" as const,
        body: "Will require agent identity and authorization metadata in the source log.",
      },
    ],
  },
  {
    category: "Roadmap: credential chain and model receipts",
    detectors: [
      {
        title: "Credential chain",
        status: "Planned" as const,
        body: "Future module for connecting agent actions to credential issuance, scope, and owner.",
      },
      {
        title: "Model receipts",
        status: "Planned" as const,
        body: "Future module for signed provider/tool receipts when those receipts are available.",
      },
    ],
  },
  {
    category: "Roadmap: data/policy gaps and live enforcement",
    detectors: [
      {
        title: "Sensitive data touched",
        status: "Planned" as const,
        body: "Future module for safe data classification and policy correlation.",
      },
      {
        title: "Action without approval",
        status: "Planned" as const,
        body: "Future module for matching final actions against approval records.",
      },
      {
        title: "Live enforcement",
        status: "Planned" as const,
        body: "Future module. The current product audits completed traces after the fact.",
      },
    ],
  },
];

export default function DetectorsPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-6xl px-6 pb-20 pt-28">
        <div className="mb-10 max-w-3xl">
          <div className="mb-2 flex items-center gap-2 font-mono text-xs text-muted">
            <span className="h-2 w-2 bg-lime" />
            Detectors
          </div>
          <h1 className="text-4xl font-bold">Detector coverage</h1>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            OathLock starts with forensic AI-agent audits: cost/context leaks and evidence gaps in
            traces/logs. Roadmap modules are deliberately separated from live detectors.
          </p>
        </div>

        <section className="mb-10 grid gap-3 sm:grid-cols-3">
          <StatusPanel label="Live" value="5" detail="Day-one forensic audit detectors" />
          <StatusPanel label="Roadmap" value="7" detail="Future chain-of-custody modules" />
          <StatusPanel label="Mode" value="Audit" detail="After-the-fact report, not live enforcement" />
        </section>

        <section className="space-y-8">
          {detectorGroups.map((group) => (
            <div key={group.category}>
              <div className="mb-3 border-b border-[#1a1a1a] pb-2">
                <h2 className="font-mono text-[11px] uppercase tracking-wider text-lime">
                  {group.category}
                </h2>
              </div>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {group.detectors.map((detector) => (
                  <DetectorCard
                    key={detector.title}
                    title={detector.title}
                    category={group.category}
                    status={detector.status}
                  >
                    {detector.body}
                  </DetectorCard>
                ))}
              </div>
            </div>
          ))}
        </section>

        <section className="mt-10 border border-[#24201f] bg-[#0d0d0d] p-6">
          <div className="mb-3 flex items-center gap-2">
            <EvidenceBadge level="observed">Live engine</EvidenceBadge>
            <EvidenceBadge level="planned">Custody modules planned</EvidenceBadge>
          </div>
          <p className="max-w-3xl text-sm leading-relaxed text-muted">
            OathLock does not currently provide full identity proof, signed receipts, live
            enforcement, or complete chain of custody. Those are roadmap modules. The first wedge is
            forensic audit of AI-agent traces/logs.
          </p>
          <Link
            href="/report/sample"
            className="mt-5 inline-flex rounded-md border border-[#333] px-5 py-3 text-sm font-semibold hover:bg-[#111]"
          >
            View sample Blackbox Report
          </Link>
        </section>
      </main>
      <Footer />
    </div>
  );
}

function StatusPanel({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="border border-[#24201f] bg-[#0d0d0d] p-5">
      <div className="font-mono text-[11px] uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-2 text-3xl font-bold">{value}</div>
      <p className="mt-2 text-xs leading-relaxed text-muted">{detail}</p>
    </div>
  );
}
