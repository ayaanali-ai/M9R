import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import ScrollReveal from "@/components/ScrollReveal";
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
    <div className="lp lp-page">
      <ScrollReveal />
      <div className="lp-atmos" aria-hidden />
      <Nav />
      <main className="lp-page-main lp-page-main--wide">
        <header className="lp-page-head">
          <div className="lp-ph-eyebrow lp-ph-eyebrow--steel">
            <span className="lp-tick" aria-hidden />
            Detectors
          </div>
          <h1 className="lp-h-page">Detector coverage</h1>
          <p className="lp-lede-page">
            OathLock starts with forensic AI-agent audits: cost/context leaks and evidence gaps in
            traces/logs. Roadmap modules are deliberately separated from live detectors.
          </p>
        </header>

        {/* Telemetry readout */}
        <section className="lp-reveal" style={{ marginTop: 8 }}>
          <div className="lp-tele lp-tele-3col">
            <div className="lp-tele-cell">
              <div className="lp-tele-v"><span>5</span></div>
              <div className="lp-tele-l">Live detectors</div>
              <p className="lp-tele-note">Day-one forensic audit detectors</p>
            </div>
            <div className="lp-tele-cell">
              <div className="lp-tele-v">7</div>
              <div className="lp-tele-l">Roadmap modules</div>
              <p className="lp-tele-note">Future chain-of-custody modules</p>
            </div>
            <div className="lp-tele-cell">
              <div className="lp-tele-v">Audit</div>
              <div className="lp-tele-l">Mode</div>
              <p className="lp-tele-note">After-the-fact report, not live enforcement</p>
            </div>
          </div>
        </section>

        <section className="lp-doc-section" style={{ borderTop: 0, paddingBottom: 0 }}>
          {detectorGroups.map((group) => {
            const live = !group.category.startsWith("Roadmap");
            return (
              <div key={group.category} className="lp-reveal" style={{ marginBottom: 40 }}>
                <div className="lp-group-div">
                  <span className={`lp-gd-dot ${live ? "live" : "plan"}`} aria-hidden />
                  <h2>{group.category}</h2>
                </div>
                <div className="lp-caps">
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
            );
          })}
        </section>

        <section className="lp-doc-section lp-reveal" style={{ borderTop: 0, paddingBottom: 96 }}>
          <div className="lp-doc">
            <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
              <EvidenceBadge level="observed">Live engine</EvidenceBadge>
              <EvidenceBadge level="planned">Custody modules planned</EvidenceBadge>
            </div>
            <p style={{ maxWidth: "62ch" }}>
              OathLock does not currently provide full identity proof, signed receipts, live
              enforcement, or complete chain of custody. Those are roadmap modules. The first wedge is
              forensic audit of AI-agent traces/logs.
            </p>
            <Link href="/analyze" className="lp-btn lp-btn-ghost" style={{ marginTop: 20 }}>
              View sample Blackbox Report
            </Link>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
