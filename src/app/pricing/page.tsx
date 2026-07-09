import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import PricingPlans from "@/components/pricing/PricingPlans";
import ScrollReveal from "@/components/ScrollReveal";
import type { Metadata } from "next";

/**
 * Pricing — proof-focused, DoD-hardened.
 *
 * The interactive tiers + comparison live in <PricingPlans /> (client, for the
 * billing toggle). This server shell carries the metadata, the value strip,
 * an FAQ, and the closing CTA. Tone: confident, no dark patterns — the Free
 * tier is genuinely useful and billing is flagged as honest. Copy is verbatim.
 */

export const metadata: Metadata = {
  title: "Pricing — OathLock",
  description:
    "Unlimited Blackbox Reports free, forever. Upgrade for persistent history, improvement trends, and team-grade auditability.",
};

const VALUE_PROPS = [
  {
    title: "Evidence levels on every finding",
    body: "Observed, Correlated, Claimed, or Unprovable. OathLock never invents proof — you see exactly how sure it is.",
    icon: <IconGauge />,
  },
  {
    title: "Your traces stay yours",
    body: "Free-tier analysis runs fully in-browser. Nothing reaches our servers without an explicit workspace.",
    icon: <IconLock />,
  },
  {
    title: "Works with runs you already have",
    body: "LangSmith, Langfuse, OpenTelemetry, or raw JSON. No re-instrumentation, no SDK rewrite.",
    icon: <IconBolt />,
  },
];

const FAQ = [
  {
    q: "Is the Free tier actually free?",
    a: "Yes — unlimited Blackbox Reports, forever, no card. It runs in your browser, so your traces never leave your machine. Paid tiers exist for persistence and team governance, not to gate the core analysis.",
  },
  {
    q: "What does “proof-grade” mean?",
    a: "Every finding carries an evidence level — Observed, Correlated, Claimed, or Unprovable. We never present a guess as a fact, so a Blackbox Report holds up when someone asks “how do you know?”",
  },
  {
    q: "Can I switch between monthly and annual?",
    a: "Anytime. Annual saves 20%. Billing for paid tiers is rolling out — start on Free today and you’ll be able to upgrade in-product without losing any history.",
  },
  {
    q: "How is Team priced?",
    a: "Team is custom, based on seats and governance needs (SSO, audit log, data residency). Reach out and we’ll scope it with you directly.",
  },
];

/** Ranged defense-style section header (01 // LABEL). */
function Range({ no, label }: { no: string; label: string }) {
  return (
    <div className="lp-range" style={{ justifyContent: "center" }}>
      <span className="lp-range-no">{no}</span>
      <span className="lp-range-bar" aria-hidden />
      {label}
    </div>
  );
}

export default function PricingPage() {
  return (
    <div className="lp lp-page">
      <ScrollReveal />
      <div className="lp-atmos" aria-hidden />
      <Nav />
      <main className="lp-page-main lp-page-main--wide">
        {/* Header */}
        <header className="lp-page-head lp-page-head--center">
          <div className="lp-ph-eyebrow lp-ph-eyebrow--steel" style={{ justifyContent: "center" }}>
            <span className="lp-tick" aria-hidden />
            Pricing
          </div>
          <h1 className="lp-h-page">Pay for proof, not for seats.</h1>
          <p className="lp-lede-page">
            Start free — unlimited Blackbox Reports, no card, no expiry. Upgrade
            only when you need persistent history, improvement trends, or
            team-grade auditability.
          </p>
        </header>

        {/* Interactive tiers + comparison */}
        <PricingPlans />

        {/* Value strip */}
        <section className="lp-doc-section lp-reveal" style={{ borderTop: 0 }}>
          <Range no="01" label="Why teams choose OathLock" />
          <div
            className="lp-doc-grid lp-doc-grid--2"
            style={{ marginTop: 32, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))" }}
          >
            {VALUE_PROPS.map((item) => (
              <div key={item.title} className="lp-value">
                <span className="lp-cico" aria-hidden>{item.icon}</span>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* FAQ */}
        <section className="lp-doc-section lp-reveal">
          <Range no="02" label="Questions, answered" />
          <div className="lp-faq" style={{ marginTop: 32, marginInline: "auto", maxWidth: "48rem" }}>
            {FAQ.map((item) => (
              <div key={item.q} className="lp-faq-item">
                <div className="lp-faq-q">{item.q}</div>
                <p className="lp-faq-a">{item.a}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Closing CTA */}
        <section className="lp-doc-section lp-reveal" style={{ borderTop: 0, paddingBottom: 96 }}>
          <div className="lp-cta-panel" style={{ marginInline: "auto", maxWidth: "52rem" }}>
            <div className="lp-ph-eyebrow" style={{ justifyContent: "center", marginBottom: 16 }}>
              <span className="lp-tick" aria-hidden />
              Get started
            </div>
            <h2>Turn your next run into evidence.</h2>
            <p>
              Drop in a trace you already have and get a Blackbox Report in
              seconds. No card. No setup. No commitment.
            </p>
            <div className="lp-cta-row" style={{ marginTop: 28, justifyContent: "center" }}>
              <Link href="/dashboard" className="lp-btn lp-btn-primary">
                Open the dashboard
              </Link>
              <Link href="/analyze" className="lp-btn lp-btn-ghost">
                Analyze a session
              </Link>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}

/* Value-strip icons — clean line work, no emoji. Color inherits from .lp-cico. */
function IconGauge() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 13a7 7 0 0 1 7-7M12 13l4-4M5 18a8 8 0 1 1 14 0" />
    </svg>
  );
}
function IconLock() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="4" y="10" width="16" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  );
}
function IconBolt() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z" />
    </svg>
  );
}
