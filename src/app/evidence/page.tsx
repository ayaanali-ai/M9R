import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import ScrollReveal from "@/components/ScrollReveal";
import { AuditCTA, EvidenceBadge } from "@/components/CustodyUI";

/**
 * Evidence — the classification ladder for what OathLock can prove.
 * Built on the DoD-hardened .lp-* system. Status color: red = available today,
 * steel = partial, muted = planned. Copy is preserved verbatim.
 */

// Map a human status string to an EvidenceBadge level (red / steel / muted).
type BadgeLevel = "observed" | "correlated" | "planned";
function statusLevel(status: string): BadgeLevel {
  if (status.includes("Planned")) return "planned";
  if (status.includes("Partial")) return "correlated";
  return "observed";
}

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

/** Ranged defense-style section header (01 // LABEL). */
function Range({ no, label }: { no: string; label: string }) {
  return (
    <div className="lp-range">
      <span className="lp-range-no">{no}</span>
      <span className="lp-range-bar" aria-hidden />
      {label}
    </div>
  );
}

export default function EvidencePage() {
  return (
    <div className="lp lp-page">
      <ScrollReveal />
      <div className="lp-atmos" aria-hidden />
      <Nav />
      <main className="lp-page-main lp-page-main--wide">
        <header className="lp-page-head">
          <div className="lp-ph-eyebrow lp-ph-eyebrow--steel">
            <span className="lp-tick" aria-hidden />
            Evidence
          </div>
          <h1 className="lp-h-page">Evidence levels for autonomous AI custody</h1>
          <p className="lp-lede-page">
            OathLock does not invent proof. It labels what is claimed, observed, correlated,
            missing, or cryptographically proven.
          </p>
          <div style={{ marginTop: 22 }}>
            <Link href="/analyze" className="lp-btn lp-btn-primary">
              View evidence levels in the sample Blackbox Report
            </Link>
          </div>
        </header>

        {/* Evidence levels */}
        <section className="lp-doc-section lp-reveal" style={{ borderTop: 0, paddingBottom: 8 }}>
          <Range no="01" label="Evidence levels" />
          <div className="lp-caps" style={{ marginTop: 26 }}>
            {levels.map((level, index) => (
              <div key={level.title} className="lp-cap">
                <div className="lp-detector-head">
                  <div>
                    <div className="lp-detector-cat">Level {index + 1}</div>
                    <h3>{level.title}</h3>
                  </div>
                  <EvidenceBadge level={statusLevel(level.status)}>{level.status}</EvidenceBadge>
                </div>
                <p>{level.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Proof boundaries */}
        <section className="lp-doc-section lp-reveal" style={{ borderTop: 0, paddingBottom: 8 }}>
          <Range no="02" label="Proof boundaries" />
          <div
            className="lp-doc-grid"
            style={{ marginTop: 26, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))" }}
          >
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
          </div>
        </section>

        {/* Current artifacts */}
        <section className="lp-doc-section lp-reveal" style={{ borderTop: 0, paddingBottom: 8 }}>
          <Range no="03" label="Current artifacts" />
          <div className="lp-doc" style={{ marginTop: 26 }}>
            <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
              <EvidenceBadge level="observed">current artifacts</EvidenceBadge>
              <EvidenceBadge level="planned">stronger proof planned</EvidenceBadge>
            </div>
            <h2 style={{ fontSize: 18 }}>Current proof artifacts</h2>
            <p style={{ maxWidth: "70ch" }}>
              Existing sample reports, normalized traces, proof packages, advisory policy reports,
              and CI dry-run outputs remain useful evidence. They are now presented as OathLock
              custody artifacts, with old engine schema names retained internally for compatibility.
              The canonical example is the Blackbox Report, where each evidence level is tied to a
              specific chain status and caveat.
            </p>
            <div style={{ marginTop: 20, display: "flex", flexWrap: "wrap", gap: 12 }}>
              <Link href="/analyze" className="lp-chip-link">Sample Blackbox Report</Link>
              <Link href="/report/live-gemini" className="lp-chip-link">Live Gemini proof</Link>
              <Link href="/sample-traces" className="lp-chip-link">Sample traces</Link>
            </div>
          </div>
        </section>

        <section className="lp-doc-section lp-reveal" style={{ borderTop: 0, paddingBottom: 96 }}>
          <AuditCTA />
        </section>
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
  const level: BadgeLevel =
    badge === "Planned" ? "planned" : badge === "Partial" ? "correlated" : "observed";
  return (
    <div className="lp-doc">
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <h2 style={{ fontSize: 15 }}>{title}</h2>
        <EvidenceBadge level={level}>{badge}</EvidenceBadge>
      </div>
      <ul className="lp-list" style={{ marginTop: 14 }}>
        {rows.map((row) => (
          <li key={row}>{row}</li>
        ))}
      </ul>
    </div>
  );
}
