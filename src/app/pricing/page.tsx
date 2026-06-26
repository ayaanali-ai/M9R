import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

/**
 * Pricing — calm, Linear/Cursor-style tiers.
 *
 * Three plans with a clear value ladder, an honest "what's included" list, and
 * a comparison table. Tone matches the rest of the marketing site: confident,
 * grounded, no hype. Paid tiers are framed honestly while billing is in
 * progress (CTAs lead into the free product, not a dead checkout).
 */

export const metadata = {
  title: "Pricing — OathLock",
  description: "Simple, transparent pricing for agent accountability.",
};

type Tier = {
  name: string;
  price: string;
  cadence?: string;
  tagline: string;
  cta: { label: string; href: string };
  featured?: boolean;
  features: string[];
};

const TIERS: Tier[] = [
  {
    name: "Free",
    price: "$0",
    cadence: "forever",
    tagline: "Everything you need to analyze runs and catch waste.",
    cta: { label: "Start free", href: "/dashboard" },
    features: [
      "Unlimited Blackbox Reports",
      "Cost, token & waste detection",
      "MTM security signals",
      "Create & manage prevention rules",
      "Local, in-browser analysis",
    ],
  },
  {
    name: "Pro",
    price: "$20",
    cadence: "per month",
    tagline: "Persistent history and team-grade evidence for serious builders.",
    cta: { label: "Start free, upgrade later", href: "/dashboard" },
    featured: true,
    features: [
      "Everything in Free",
      "Persistent workspace history",
      "Rule application tracking over time",
      "Improvement trends across runs",
      "Priority support",
    ],
  },
  {
    name: "Team",
    price: "Custom",
    tagline: "Shared workspaces, SSO, and audit for whole agent teams.",
    cta: { label: "Talk to us", href: "/trace-audit" },
    features: [
      "Everything in Pro",
      "Shared workspaces & roles",
      "SSO / SAML",
      "Audit log & data residency",
      "Dedicated onboarding",
    ],
  },
];

// Compact comparison — the rows that actually drive a plan decision.
const COMPARISON: { label: string; free: string; pro: string; team: string }[] = [
  { label: "Blackbox Reports", free: "Unlimited", pro: "Unlimited", team: "Unlimited" },
  { label: "Report history", free: "Session", pro: "Persistent", team: "Persistent" },
  { label: "Prevention rules", free: "✓", pro: "✓", team: "✓" },
  { label: "MTM security signals", free: "✓", pro: "✓", team: "✓" },
  { label: "Improvement trends", free: "—", pro: "✓", team: "✓" },
  { label: "Shared workspaces", free: "—", pro: "—", team: "✓" },
  { label: "SSO / SAML", free: "—", pro: "—", team: "✓" },
  { label: "Support", free: "Community", pro: "Priority", team: "Dedicated" },
];

export default function PricingPage() {
  return (
    <>
      <Nav />
      <main className="mx-auto max-w-6xl px-6 pb-24 pt-32">
        {/* Header */}
        <div className="mx-auto max-w-2xl text-center">
          <div className="mb-3 font-mono text-[11px] uppercase tracking-wider text-lime">Pricing</div>
          <h1 className="text-4xl font-bold tracking-tight text-[#f5f0e8] sm:text-5xl">
            Simple pricing that scales with your agents
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            Start free and analyze as many runs as you like. Upgrade when you want persistent history
            and team features. No card required to begin.
          </p>
        </div>

        {/* Tiers */}
        <div className="mt-14 grid gap-4 lg:grid-cols-3">
          {TIERS.map((tier) => (
            <article
              key={tier.name}
              className={`relative flex flex-col rounded-2xl p-6 transition-transform duration-200 hover:-translate-y-0.5 ${
                tier.featured
                  ? "bg-[#121011] shadow-[inset_0_0_0_1px_rgba(183,91,103,0.35)]"
                  : "bg-[#0d0d0d] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)]"
              }`}
            >
              {tier.featured && (
                <span className="absolute right-5 top-5 rounded-full bg-lime/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-lime shadow-[inset_0_0_0_1px_rgba(183,91,103,0.3)]">
                  Most popular
                </span>
              )}
              <h2 className="text-sm font-semibold text-zinc-200">{tier.name}</h2>
              <div className="mt-3 flex items-baseline gap-1.5">
                <span className="text-4xl font-bold tracking-tight text-[#f5f0e8]">{tier.price}</span>
                {tier.cadence && <span className="text-xs text-zinc-600">{tier.cadence}</span>}
              </div>
              <p className="mt-3 min-h-[2.5rem] text-sm leading-relaxed text-muted">{tier.tagline}</p>

              <Link
                href={tier.cta.href}
                className={`mt-5 inline-flex items-center justify-center rounded-md px-5 py-2.5 text-sm font-semibold transition-colors ${
                  tier.featured
                    ? "bg-lime text-white hover:bg-[#64131f]"
                    : "border border-[#333] text-white hover:bg-[#161616]"
                }`}
              >
                {tier.cta.label}
              </Link>

              <ul className="mt-6 space-y-2.5 border-t border-white/[0.06] pt-5">
                {tier.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2.5 text-sm text-zinc-400">
                    <svg className="mt-0.5 h-3.5 w-3.5 shrink-0 text-lime" viewBox="0 0 14 14" fill="none" aria-hidden>
                      <path d="m2.5 7 3 3L11.5 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    {feature}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>

        {/* Comparison table */}
        <section className="mt-20">
          <h2 className="text-center text-lg font-semibold tracking-tight text-zinc-200">
            Compare plans
          </h2>
          <div className="mx-auto mt-7 max-w-4xl overflow-hidden rounded-xl shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/[0.06] bg-white/[0.015]">
                  <th className="px-4 py-3 text-left text-xs font-medium text-zinc-500">Feature</th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-zinc-400">Free</th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-lime">Pro</th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-zinc-400">Team</th>
                </tr>
              </thead>
              <tbody>
                {COMPARISON.map((row, i) => (
                  <tr key={row.label} className={i % 2 ? "bg-white/[0.012]" : ""}>
                    <td className="px-4 py-3 text-zinc-300">{row.label}</td>
                    <Cell value={row.free} />
                    <Cell value={row.pro} highlight />
                    <Cell value={row.team} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Closing CTA */}
        <section className="mt-20 rounded-2xl bg-[#0d0d0d] p-10 text-center shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)]">
          <h2 className="text-2xl font-bold tracking-tight text-[#f5f0e8]">
            Start analyzing in under a minute
          </h2>
          <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted">
            Drop in a trace you already have and get a Blackbox Report. No setup, no card, no
            commitment.
          </p>
          <Link
            href="/dashboard"
            className="mt-6 inline-flex items-center justify-center rounded-md bg-lime px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
          >
            Open the dashboard
          </Link>
        </section>
      </main>
      <Footer />
    </>
  );
}

function Cell({ value, highlight }: { value: string; highlight?: boolean }) {
  const isYes = value === "✓";
  const isNo = value === "—";
  return (
    <td className={`px-4 py-3 text-center ${highlight ? "bg-lime/[0.03]" : ""}`}>
      {isYes ? (
        <svg className="mx-auto h-3.5 w-3.5 text-lime" viewBox="0 0 14 14" fill="none" aria-hidden>
          <path d="m2.5 7 3 3L11.5 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : isNo ? (
        <span className="text-zinc-700">—</span>
      ) : (
        <span className="text-xs text-zinc-400">{value}</span>
      )}
    </td>
  );
}
