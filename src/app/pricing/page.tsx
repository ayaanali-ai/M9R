import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import PricingPlans from "@/components/pricing/PricingPlans";
import type { Metadata } from "next";

/**
 * Pricing — proof-focused, Linear-grade.
 *
 * The interactive tiers + comparison live in <PricingPlans /> (client, for the
 * billing toggle). This server shell carries the metadata, the value strip,
 * an FAQ, and the closing CTA. Tone: confident, no dark patterns — the Free
 * tier is genuinely useful and billing is flagged as honest.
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

export default function PricingPage() {
  return (
    <>
      <Nav />
      <main className="mx-auto max-w-6xl px-6 pb-28 pt-32">
        {/* Header */}
        <div className="mx-auto max-w-2xl text-center">
          <div className="mb-3 font-mono text-[11px] uppercase tracking-[0.16em] text-lime">
            Pricing
          </div>
          <h1 className="text-4xl font-semibold tracking-tight text-[#f5f0e8] sm:text-[3.25rem] sm:leading-[1.05]">
            Pay for proof, not for seats.
          </h1>
          <p className="mt-5 text-base leading-relaxed text-muted">
            Start free — unlimited Blackbox Reports, no card, no expiry. Upgrade
            only when you need persistent history, improvement trends, or
            team-grade auditability.
          </p>
        </div>

        {/* Interactive tiers + comparison */}
        <PricingPlans />

        {/* Value strip */}
        <section className="mt-24 grid gap-4 sm:grid-cols-3">
          {VALUE_PROPS.map((item) => (
            <div key={item.title} className="rounded-2xl border border-white/[0.06] bg-[#0c0c0d] p-6">
              <span className="mb-4 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-lime/25 bg-gradient-to-br from-lime/15 to-transparent text-[#d4445a]">
                {item.icon}
              </span>
              <h3 className="text-sm font-semibold text-zinc-100">{item.title}</h3>
              <p className="mt-2 text-[13px] leading-relaxed text-muted">{item.body}</p>
            </div>
          ))}
        </section>

        {/* FAQ */}
        <section className="mx-auto mt-24 max-w-3xl">
          <h2 className="text-center text-xl font-semibold tracking-tight text-zinc-100">
            Questions, answered
          </h2>
          <dl className="mt-9 divide-y divide-white/[0.06] overflow-hidden rounded-2xl shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)]">
            {FAQ.map((item) => (
              <div key={item.q} className="px-6 py-5">
                <dt className="text-[15px] font-medium text-zinc-100">{item.q}</dt>
                <dd className="mt-2 text-sm leading-relaxed text-muted">{item.a}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* Closing CTA */}
        <section className="mt-24 overflow-hidden rounded-3xl bg-[#0c0c0d] p-12 text-center shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)]">
          <div className="mb-3 font-mono text-[11px] uppercase tracking-[0.16em] text-lime">
            Get started
          </div>
          <h2 className="text-2xl font-semibold tracking-tight text-[#f5f0e8] sm:text-3xl">
            Turn your next run into evidence.
          </h2>
          <p className="mx-auto mt-4 max-w-md text-sm leading-relaxed text-muted">
            Drop in a trace you already have and get a Blackbox Report in
            seconds. No card. No setup. No commitment.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link
              href="/dashboard"
              className="inline-flex items-center justify-center rounded-xl bg-lime px-6 py-3 text-sm font-bold text-white shadow-[0_8px_24px_rgba(80,10,22,0.3)] transition-all hover:bg-[#64131f] active:scale-[0.98]"
            >
              Open the dashboard
            </Link>
            <Link
              href="/report/sample"
              className="inline-flex items-center justify-center rounded-xl border border-[#333] px-6 py-3 text-sm font-semibold text-white transition-all hover:border-[#444] hover:bg-[#111] active:scale-[0.98]"
            >
              See a sample report
            </Link>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}

/* Value-strip icons — clean line work, no emoji. */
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
