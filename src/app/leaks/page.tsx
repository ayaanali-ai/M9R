import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { DetectorCard, EvidenceBadge } from "@/components/CustodyUI";

export const metadata: Metadata = {
  title: "Detectors — OathLock",
  description:
    "Live, planned, and research detector coverage for OathLock chain-of-custody reports.",
};

const detectors = [
  {
    title: "Repeated context",
    category: "Cost/context leaks",
    status: "Live" as const,
    body: "Finds repeated or highly similar prompt blocks across model calls and attributes only the supported repeated-context waste.",
  },
  {
    title: "Bloated tool output",
    category: "Cost/context leaks",
    status: "Planned" as const,
    body: "Will flag oversized tool output that keeps riding along as input tokens after the useful part has passed.",
  },
  {
    title: "Retry spiral",
    category: "Cost/context leaks",
    status: "Planned" as const,
    body: "Will detect repeated full reruns or near-identical model-call sequences after recoverable failures.",
  },
  {
    title: "Model overkill",
    category: "Cost/context leaks",
    status: "Planned" as const,
    body: "Will compare task type against model tier when model metadata is present.",
  },
  {
    title: "Missing model metadata",
    category: "Model proof gaps",
    status: "Planned" as const,
    body: "Will distinguish a claimed model from observed provider metadata, signed receipts, or runtime attestation.",
  },
  {
    title: "Unverifiable model claim",
    category: "Model proof gaps",
    status: "Research" as const,
    body: "Requires stronger provider receipts or runtime evidence before OathLock can make a higher-confidence claim.",
  },
  {
    title: "Shared credential",
    category: "Identity/control gaps",
    status: "Planned" as const,
    body: "Will flag actions where a human credential appears to be used by an agent or where ownership is missing.",
  },
  {
    title: "Ownerless agent",
    category: "Identity/control gaps",
    status: "Planned" as const,
    body: "Will require agent identity and authorization metadata in the source log.",
  },
  {
    title: "Sensitive data touched",
    category: "Data/policy gaps",
    status: "Research" as const,
    body: "Requires safe data classification inputs. OathLock will not infer sensitive access without evidence.",
  },
  {
    title: "Action without approval",
    category: "Data/policy gaps",
    status: "Research" as const,
    body: "Requires policy and approval records to correlate against final actions.",
  },
];

export default function DetectorsPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-6xl px-6 pb-20 pt-28">
        <div className="mb-10 max-w-3xl">
          <div className="mb-2 flex items-center gap-2 font-mono text-xs text-muted">
            <span className="h-2 w-2 rounded-full bg-lime" />
            Detectors
          </div>
          <h1 className="text-4xl font-bold">Detector coverage</h1>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            OathLock groups the current legacy detector engine under broader custody risk
            categories. Live, planned, and research items are deliberately separated.
          </p>
        </div>

        <section className="mb-10 grid gap-3 sm:grid-cols-3">
          <StatusPanel label="Live" value="1" detail="Implemented in the current analyzer" />
          <StatusPanel label="Planned" value="6" detail="Roadmap, not presented as live" />
          <StatusPanel label="Research" value="3" detail="Requires stronger source evidence" />
        </section>

        <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {detectors.map((detector) => (
            <DetectorCard
              key={detector.title}
              title={detector.title}
              category={detector.category}
              status={detector.status}
            >
              {detector.body}
            </DetectorCard>
          ))}
        </section>

        <section className="mt-10 border border-[#24201f] bg-[#0d0d0d] p-6">
          <div className="mb-3 flex items-center gap-2">
            <EvidenceBadge level="observed">Live engine</EvidenceBadge>
            <EvidenceBadge level="planned">Custody modules planned</EvidenceBadge>
          </div>
          <p className="max-w-3xl text-sm leading-relaxed text-muted">
            The internal detector engine still powers repeated-context detection and sample cost
            attribution. Public OathLock copy uses broader custody language without claiming
            identity, model receipt, data, or policy detectors are implemented before they are.
          </p>
          <Link href="/report/sample" className="mt-5 inline-flex rounded-md border border-[#333] px-5 py-3 text-sm font-semibold hover:bg-[#111]">
            View sample blackbox report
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
