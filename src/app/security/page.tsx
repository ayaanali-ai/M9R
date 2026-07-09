import type { Metadata } from "next";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import ScrollReveal from "@/components/ScrollReveal";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/contact";

export const metadata: Metadata = {
  title: "Security — OathLock",
  description: "OathLock security posture, data handling, and current limitations.",
};

const live = [
  {
    title: "Local-first analysis",
    desc: "The internal analyzer and redaction CLI run locally. You do not have to upload a trace to get value.",
  },
  {
    title: "Secret redaction (CLI)",
    desc: "The local CLI scans and redacts common secret patterns: OpenAI keys, Anthropic keys, Stripe keys, AWS keys, GitHub tokens, bearer tokens, JWTs, private keys, and common contact data.",
  },
  {
    title: "Client-side custody clinic",
    desc: "The browser custody clinic runs analysis for the current session. By default, traces are not uploaded or stored.",
  },
  {
    title: "Treat trace text as untrusted",
    desc: "Trace content is treated as data, never as instructions. Trace text is not used as a system prompt and cannot invoke tools.",
  },
];

const planned = [
  "Hardened hosted intake with explicit retention controls",
  "Automatic hosted redaction before storage",
  "User-initiated deletion of uploaded runs",
  "Account deletion on request",
  "Rate limiting and bot protection on public endpoints",
  "Audit logging for sensitive actions",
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

export default function SecurityPage() {
  return (
    <div className="lp lp-page">
      <ScrollReveal />
      <div className="lp-atmos" aria-hidden />
      <Nav />
      <main className="lp-page-main lp-page-main--narrow">
        <header className="lp-page-head">
          <div className="lp-ph-eyebrow lp-ph-eyebrow--steel">
            <span className="lp-tick" aria-hidden />
            Security
          </div>
          <h1 className="lp-h-page">Security &amp; Data Handling</h1>
          <p className="lp-lede-page">
            OathLock treats traces as sensitive. The custody clinic runs client-side by default, and
            the local CLI includes secret redaction. Hosted/manual intake is separate. Do not submit API
            keys, secrets, private keys, customer PII, PHI, payment data, or regulated sensitive
            data.
          </p>
        </header>

        {/* Live today */}
        <section className="lp-doc-section lp-reveal" style={{ borderTop: 0, paddingBottom: 8 }}>
          <Range no="01" label="Live today" />
          <div style={{ marginTop: 22, display: "flex", flexDirection: "column", gap: 14 }}>
            {live.map((item) => (
              <div key={item.title} className="lp-doc">
                <div className="lp-doc-title">
                  <span className="lp-dot" aria-hidden />
                  {item.title}
                </div>
                <p>{item.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Planned */}
        <section className="lp-doc-section lp-reveal" style={{ borderTop: 0, paddingBottom: 8 }}>
          <Range no="02" label="Planned — not yet implemented" />
          <div className="lp-doc" style={{ marginTop: 22 }}>
            <ul className="lp-list lp-list--planned">
              {planned.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        </section>

        {/* Do not submit */}
        <section className="lp-doc-section lp-reveal" style={{ borderTop: 0, paddingTop: 0, paddingBottom: 8 }}>
          <div className="lp-warn">
            <h2>Do not submit</h2>
            <p>
              API keys, secrets, private keys, customer PII, PHI, payment data, or regulated
              sensitive data. Redact before using any hosted/manual intake path.
            </p>
          </div>
        </section>

        {/* Compliance disclaimer + contact */}
        <section className="lp-doc-section lp-reveal" style={{ borderTop: 0, paddingTop: 0, paddingBottom: 96 }}>
          <div className="lp-legalese" style={{ fontSize: 12.5, lineHeight: 1.7, color: "var(--lp-muted)" }}>
            <p>
              OathLock does not claim SOC 2, HIPAA, GDPR, or enterprise compliance. The product is
              early. We will only add a security claim here once it is implemented and verifiable.
            </p>
            <p style={{ marginTop: 10 }}>
              Contact:{" "}
              <a href={CONTACT_MAILTO} style={{ color: "var(--lp-oxblood-lit)" }}>
                {CONTACT_EMAIL}
              </a>
            </p>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}

