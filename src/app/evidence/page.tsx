import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { AuditCTA, EvidenceBadge } from "@/components/CustodyUI";

export const metadata: Metadata = {
  title: "Evidence — OathLock",
  description:
    "What OathLock can prove from traces today, what requires provider metadata, and what requires signed receipts or runtime attestation.",
};

const levels = [
  {
    title: "Claimed",
    status: "Available today",
    body: "A log, user, system, or agent says something happened. OathLock can preserve the claim, but it remains weak proof.",
  },
  {
    title: "Observed metadata",
    status: "Available today",
    body: "Trace fields explicitly include model calls, token counts, tool names, timing, or step IDs. OathLock can report these without guessing.",
  },
  {
    title: "Correlated logs",
    status: "Partial today",
    body: "Multiple records line up across a run, such as normalized trace, proof package, advisory policy, and CI dry-run artifacts.",
  },
  {
    title: "Tamper-evident chain",
    status: "Planned",
    body: "Events are linked after capture so modification becomes visible. This is not claimed as implemented.",
  },
  {
    title: "Signed receipt",
    status: "Planned",
    body: "A provider, tool, or runtime signs the fields it produced. Required for stronger model and tool proof.",
  },
  {
    title: "Runtime attestation",
    status: "Planned",
    body: "The runtime proves what code, identity, credential, and policy were active during execution.",
  },
];

export default function EvidencePage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-6xl px-6 pb-20 pt-28">
        <div className="mb-10 max-w-3xl">
          <div className="mb-2 flex items-center gap-2 font-mono text-xs text-muted">
            <span className="h-2 w-2 bg-lime" />
            Evidence
          </div>
          <h1 className="text-4xl font-bold">Evidence levels for autonomous AI custody</h1>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            OathLock does not invent proof. It labels what is claimed, observed, correlated,
            missing, or cryptographically proven.
          </p>
          <Link
            href="/report/sample"
            className="mt-5 inline-flex rounded-md bg-lime px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
          >
            View evidence levels in the sample Blackbox Report
          </Link>
        </div>

        <section className="mb-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {levels.map((level, index) => (
            <div key={level.title} className="border border-[#24201f] bg-[#0d0d0d] p-5">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div>
                  <div className="font-mono text-[11px] uppercase tracking-wider text-muted">
                    Level {index + 1}
                  </div>
                  <h2 className="mt-1 text-lg font-semibold">{level.title}</h2>
                </div>
                <EvidenceBadge level={level.status.includes("Planned") ? "planned" : "observed"}>
                  {level.status}
                </EvidenceBadge>
              </div>
              <p className="text-sm leading-relaxed text-muted">{level.body}</p>
            </div>
          ))}
        </section>

        <section className="mb-10 grid gap-4 lg:grid-cols-3">
          <ProofColumn
            title="Can prove today from traces"
            badge="Observed"
            rows={[
              "Repeated-context evidence when prompt blocks are present",
              "Explicit token counts and model calls when source metadata includes them",
              "Measured-vs-unknown ledger fields",
              "Advisory prevention rules mapped from supported findings",
            ]}
          />
          <ProofColumn
            title="Requires provider metadata"
            badge="Partial"
            rows={[
              "Exact model identity",
              "Provider token accounting",
              "Provider-returned cost fields",
              "Stronger tool-call timing and usage attribution",
            ]}
          />
          <ProofColumn
            title="Requires signed receipts or attestation"
            badge="Planned"
            rows={[
              "Full model verification",
              "Credential owner proof",
              "Tamper-evident custody chain",
              "Runtime policy enforcement proof",
            ]}
          />
        </section>

        <section className="mb-10 border border-[#24201f] bg-[#0d0d0d] p-6">
          <div className="mb-4 flex items-center gap-2">
            <EvidenceBadge level="observed">current artifacts</EvidenceBadge>
            <EvidenceBadge level="planned">stronger proof planned</EvidenceBadge>
          </div>
          <h2 className="text-2xl font-bold">Current proof artifacts</h2>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">
            Existing sample reports, normalized traces, proof packages, advisory policy reports,
            and CI dry-run outputs remain useful evidence. They are now presented as OathLock
            custody artifacts, with old engine schema names retained internally for compatibility.
            The canonical example is the Blackbox Report, where each evidence level is tied to a
            specific chain status and caveat.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/report/sample" className="rounded-md border border-[#333] px-4 py-2 text-sm font-semibold hover:bg-[#111]">
              Sample Blackbox Report
            </Link>
            <Link href="/report/live-gemini" className="rounded-md border border-[#333] px-4 py-2 text-sm font-semibold hover:bg-[#111]">
              Live Gemini proof
            </Link>
            <Link href="/sample-traces" className="rounded-md border border-[#333] px-4 py-2 text-sm font-semibold hover:bg-[#111]">
              Sample traces
            </Link>
          </div>
        </section>

        <AuditCTA />
      </main>
      <Footer />
    </div>
  );
}

function ProofColumn({
  title,
  badge,
  rows,
}: {
  title: string;
  badge: string;
  rows: string[];
}) {
  return (
    <div className="border border-[#24201f] bg-[#0d0d0d] p-5">
      <div className="mb-3 flex items-start justify-between gap-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        <EvidenceBadge level={badge === "Planned" ? "planned" : "observed"}>{badge}</EvidenceBadge>
      </div>
      <ul className="space-y-2 text-sm leading-relaxed text-muted">
        {rows.map((row) => (
          <li key={row} className="flex gap-2">
            <span className="mt-1 text-red">-</span>
            <span>{row}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
