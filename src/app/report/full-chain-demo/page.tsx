import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import {
  ChainTimeline,
  MetricTile,
  PreventionPlanList,
  ProofLevelBadge,
} from "@/components/Blackbox";
import {
  FULL_CHAIN_DEMO,
  FULL_CHAIN_DEMO_CHAIN,
  FULL_CHAIN_DEMO_CONTROLS,
  FULL_CHAIN_DEMO_EVENTS,
  FULL_CHAIN_DEMO_FINDINGS,
  FULL_CHAIN_DEMO_HONESTY_NOTICE,
  FULL_CHAIN_DEMO_PROOF_LEVELS,
} from "@/lib/full-chain-demo";

export const metadata: Metadata = {
  title: "OathLock Full Chain Demo",
  description: "Synthetic demonstration of a complete autonomous AI action chain.",
};

const usd = (n: number) => `$${n.toFixed(2)}`;

export default function FullChainDemoPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-6xl px-6 pt-24 pb-16">
        <header className="border-b border-[#1a1a1a] pb-6">
          <div className="mb-3 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-muted">
            <span className="inline-block h-2 w-2 bg-red" />
            Synthetic demo · full chain model
          </div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            {FULL_CHAIN_DEMO.title}
          </h1>
          <p className="mt-2 text-sm text-muted">{FULL_CHAIN_DEMO.subtitle}</p>
          <div className="mt-5 flex flex-wrap gap-2 font-mono text-[11px] uppercase tracking-wider">
            <span className="inline-flex items-center gap-2 border border-red/40 bg-red/5 px-3 py-1.5 text-red">
              <span className="inline-block h-1.5 w-1.5 bg-red" />
              Synthetic demonstration
            </span>
            <span className="inline-flex items-center border border-white/20 bg-white/5 px-3 py-1.5 text-white">
              Evidence: correlated synthetic logs (L2)
            </span>
          </div>
        </header>

        <section className="mt-8 border border-red/35 bg-red/5 p-5">
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-red">
            Synthetic Demo Banner
          </div>
          <p className="max-w-4xl text-sm leading-relaxed text-white">
            {FULL_CHAIN_DEMO_HONESTY_NOTICE}
          </p>
          <p className="mt-2 max-w-4xl text-xs leading-relaxed text-muted">
            This page is not customer data, not production evidence, and not a claim that signed
            receipts or runtime attestation are implemented.
          </p>
        </section>

        <Section index="01" title="Executive Summary">
          <div className="grid gap-3 md:grid-cols-2">
            <SummaryRow label="Chain status" value="Full synthetic chain reconstructed" tone="accent" />
            <SummaryRow label="Evidence level" value="L2 correlated logs" />
            <SummaryRow label="Main risks" value="Shared credential · PII access · CRM write · weak model receipt" tone="risk" />
            <SummaryRow label="Scenario" value="Sales research agent updates CRM from contract history" />
          </div>
          <div className="mt-3 border border-[#222] bg-[#111] p-4 text-sm leading-relaxed text-muted">
            <span className="font-semibold text-white">Outcome. </span>
            OathLock reconstructs who initiated the action, which agent acted, what credential it
            used, what model ran, what data was touched, and what final action happened.
          </div>
        </Section>

        <Section
          index="02"
          title="Full Chain Timeline"
          subtitle="human -> agent -> identity -> credential -> model -> tool -> data -> action -> cost -> policy -> proof"
        >
          <ChainTimeline nodes={FULL_CHAIN_DEMO_CHAIN} />
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[11px] text-muted">
            <Legend swatch="border-lime/50 bg-lime/5" label="Confirmed synthetic link" />
            <Legend swatch="border-red/40 bg-red/5" label="Violation / risk" />
          </div>
        </Section>

        <Section index="03" title="Event Ledger">
          <div className="overflow-x-auto border border-[#1a1a1a]">
            <table className="min-w-[900px] w-full border-collapse text-left text-xs">
              <thead className="bg-[#111] font-mono uppercase tracking-wider text-muted">
                <tr>
                  <Th>Timestamp</Th>
                  <Th>Event</Th>
                  <Th>Actor</Th>
                  <Th>Evidence source</Th>
                  <Th>Event hash</Th>
                </tr>
              </thead>
              <tbody>
                {FULL_CHAIN_DEMO_EVENTS.map((event) => (
                  <tr key={event.hash} className="border-t border-[#1a1a1a] bg-[#0d0d0d]">
                    <Td mono>{event.timestamp}</Td>
                    <Td mono>{event.type}</Td>
                    <Td>{event.actor}</Td>
                    <Td>{event.evidenceSource}</Td>
                    <Td mono>{event.hash}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section index="04" title="Findings">
          <div className="grid gap-3 md:grid-cols-2">
            {FULL_CHAIN_DEMO_FINDINGS.map((finding) => (
              <section key={finding.title} className="border border-[#262626] bg-[#0d0d0d] p-5">
                <div className="mb-3 flex items-start justify-between gap-3">
                  <h3 className="text-base font-semibold">{finding.title}</h3>
                  <span className={`shrink-0 border px-2 py-1 font-mono text-[10px] uppercase tracking-wider ${finding.status === "attributed" ? "border-lime/40 bg-lime/5 text-lime" : "border-red/40 bg-red/5 text-red"}`}>
                    {finding.status}
                  </span>
                </div>
                <p className="text-sm leading-relaxed text-muted">{finding.summary}</p>
                <div className="mt-4">
                  <div className="font-mono text-[11px] uppercase tracking-wider text-muted">
                    Synthetic evidence
                  </div>
                  <ul className="mt-1 list-inside list-disc text-xs leading-relaxed text-muted">
                    {finding.evidence.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              </section>
            ))}
          </div>
        </Section>

        <Section
          index="05"
          title="Evidence Levels"
          subtitle="This synthetic demo reaches L2 only. Signed receipt and runtime attestation remain not reached."
        >
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {FULL_CHAIN_DEMO_PROOF_LEVELS.map((level) => (
              <ProofLevelBadge key={level.level} level={level} />
            ))}
          </div>
          <div className="mt-3 border border-[#222] bg-[#111] p-4 text-xs leading-relaxed text-muted">
            This demo includes illustrative event hashes, but does not claim a real tamper-evident
            capture system, signed model/tool receipt, or runtime attestation.
          </div>
        </Section>

        <Section index="06" title="Cost and Policy Snapshot">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <MetricTile label="Total cost" value={usd(FULL_CHAIN_DEMO.cost.totalUsd)} tone="accent" />
            <MetricTile label="Input tokens" value={`${FULL_CHAIN_DEMO.cost.inputTokens.toLocaleString()} tok`} mono />
            <MetricTile label="Output tokens" value={`${FULL_CHAIN_DEMO.cost.outputTokens.toLocaleString()} tok`} mono />
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <InfoPanel title="Model">
              Provider: {FULL_CHAIN_DEMO.model.provider}. Claimed model:{" "}
              {FULL_CHAIN_DEMO.model.claimedModel}. Returned metadata:{" "}
              {FULL_CHAIN_DEMO.model.returnedMetadata}. Evidence level:{" "}
              {FULL_CHAIN_DEMO.model.evidenceLevel}.
            </InfoPanel>
            <InfoPanel title="Policy violations">
              {FULL_CHAIN_DEMO.policyViolations.join("; ")}.
            </InfoPanel>
          </div>
        </Section>

        <Section index="07" title="What OathLock Would Prevent Next">
          <PreventionPlanList controls={FULL_CHAIN_DEMO_CONTROLS} />
        </Section>

        <section className="mt-10 border border-lime/25 bg-lime/5 p-6">
          <div className="grid gap-5 md:grid-cols-[1fr_auto] md:items-center">
            <div>
              <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-lime">
                Chain-of-Custody Audit
              </div>
              <h2 className="text-2xl font-bold">Have a real trace/log?</h2>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                Request a Chain-of-Custody Audit. The current evidence-backed canonical sample
                remains available at{" "}
                <Link href="/report/sample" className="text-lime hover:underline">
                  /report/sample
                </Link>
                .
              </p>
            </div>
            <Link
              href="/trace-audit"
              className="inline-flex items-center justify-center rounded-md bg-lime px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
            >
              Request a Chain-of-Custody Audit
            </Link>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}

function Section({
  index,
  title,
  subtitle,
  children,
}: {
  index: string;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-10">
      <div className="mb-4 border-b border-[#1a1a1a] pb-3">
        <div className="flex items-baseline gap-3">
          <span className="font-mono text-[11px] text-lime">{index}</span>
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        </div>
        {subtitle ? (
          <p className="mt-1 font-mono text-[11px] leading-relaxed text-muted">{subtitle}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function SummaryRow({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "accent" | "risk";
}) {
  const color = tone === "accent" ? "text-lime" : tone === "risk" ? "text-red" : "text-white";
  return (
    <div className="flex items-center justify-between gap-3 border border-[#222] bg-[#111] px-4 py-3">
      <span className="font-mono text-[11px] uppercase tracking-wider text-muted">{label}</span>
      <span className={`text-right text-sm font-semibold ${color}`}>{value}</span>
    </div>
  );
}

function Th({ children }: { children: React.ReactNode }) {
  return <th className="border-r border-[#1a1a1a] px-3 py-3 last:border-r-0">{children}</th>;
}

function Td({ children, mono }: { children: React.ReactNode; mono?: boolean }) {
  return (
    <td className={`border-r border-[#1a1a1a] px-3 py-3 align-top text-muted last:border-r-0 ${mono ? "font-mono" : ""}`}>
      {children}
    </td>
  );
}

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className={`inline-block h-2.5 w-2.5 border ${swatch}`} />
      {label}
    </span>
  );
}

function InfoPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border border-[#222] bg-[#111] p-4 text-sm leading-relaxed text-muted">
      <div className="mb-1 font-mono text-[11px] uppercase tracking-wider text-white">
        {title}
      </div>
      {children}
    </div>
  );
}
