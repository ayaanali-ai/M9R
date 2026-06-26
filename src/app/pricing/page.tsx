import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import type { Metadata } from "next";

/**
 * Pricing — proof-focused, Linear/Cursor tone.
 *
 * Three tiers framed around what each one actually proves and protects.
 * The Free tier is genuinely generous (unlimited Blackbox Reports); paid
 * tiers unlock persistence and team-grade auditability. No dark patterns —
 * CTAs lead into the live product, billing is flagged as coming soon.
 */

export const metadata: Metadata = {
  title: "Pricing — OathLock",
  description:
    "Unlimited Blackbox Reports free, forever. Upgrade for persistent history, team workspaces, and enterprise auditability.",
};

type Tier = {
  name: string;
  price: string;
  cadence?: string;
  tagline: string;
  proof: string; // What this tier proves / protects
  cta: { label: string; href: string; primary?: boolean };
  featured?: boolean;
  badge?: string;
  features: string[];
};

const TIERS: Tier[] = [
  {
    name: "Free",
    price: "$0",
    cadence: "forever",
    tagline: "Everything you need to understand and fix a bad agent run.",
    proof: "Proves what happened in a single run.",
    cta: { label: "Start analyzing", href: "/dashboard" },
    features: [
      "Unlimited Blackbox Reports",
      "Cost, token & waste analysis",
      "Retry-spiral & failure detection",
      "MTM security signals",
      "Prevention rules (create & manage)",
      "In-browser, no data leaves your machine",
    ],
  },
  {
    name: "Pro",
    price: "$20",
    cadence: "/ month",
    tagline: "Persistent history and compounding improvement across every run.",
    proof: "Proves progress over time — not just one-offs.",
    cta: { label: "Start free, upgrade later", href: "/dashboard", primary: true },
    featured: true,
    badge: "Most popular",
    features: [
      "Everything in Free",
      "Persistent workspace history",
      "Rule application tracking",
      "Improvement trends across runs",
      "Cross-run waste attribution",
      "Priority support",
    ],
  },
  {
    name: "Team",
    price: "Custom",
    tagline: "Shared workspaces, SSO, and a full chain-of-custody audit trail.",
    proof: "Proves accountability across a whole team.",
    cta: { label: "Talk to us", href: "mailto:hello@oathlock.dev" },
    features: [
      "Everything in Pro",
      "Shared workspaces & roles",
      "SSO / SAML",
      "Full audit log",
      "Data residency options",
      "Dedicated onboarding",
    ],
  },
];

// Only the rows that actually change a buying decision.
const COMPARISON: { label: string; free: string; pro: string; team: string }[] = [
  { label: "Blackbox Reports",        free: "Unlimited",  pro: "Unlimited",  team: "Unlimited"  },
  { label: "Report history",          free: "Session",    pro: "Persistent", team: "Persistent" },
  { label: "Prevention rules",        free: "✓",          pro: "✓",          team: "✓"          },
  { label: "MTM security signals",    free: "✓",          pro: "✓",          team: "✓"          },
  { label: "Improvement trends",      free: "—",          pro: "✓",          team: "✓"          },
  { label: "Cross-run attribution",   free: "—",          pro: "✓",          team: "✓"          },
  { label: "Shared workspaces",       free: "—",          pro: "—",          team: "✓"          },
  { label: "SSO / SAML",             free: "—",          pro: "—",          team: "✓"          },
  { label: "Audit log",              free: "—",          pro: "—",          team: "✓"          },
  { label: "Support",                free: "Community",  pro: "Priority",   team: "Dedicated"  },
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
            Proof-grade accountability at every scale
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            Start free &mdash; unlimited Blackbox Reports, no card, no expiry. Upgrade when you
            need persistence, trends, or team-grade auditability.
          </p>
        </div>

        {/* Tier cards */}
        <div className="mt-14 grid gap-5 lg:grid-cols-3">
          {TIERS.map((tier) => (
            <article
              key={tier.name}
              className={`relative flex flex-col rounded-2xl p-6 transition-all duration-200 hover:-translate-y-0.5 ${
                tier.featured
                  ? "bg-[#121011] shadow-[inset_0_0_0_1px_rgba(183,91,103,0.4),0_16px_48px_rgba(0,0,0,0.3)]"
                  : "bg-[#0d0d0d] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)]"
              }`}
            >
              {tier.badge && (
                <span className="absolute right-5 top-5 rounded-full bg-lime/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-lime shadow-[inset_0_0_0_1px_rgba(183,91,103,0.3)]">
                  {tier.badge}
                </span>
              )}

              <div>
                <h2 className="text-sm font-semibold text-zinc-200">{tier.name}</h2>
                <div className="mt-3 flex items-baseline gap-1.5">
                  <span className="text-4xl font-bold tracking-tight text-[#f5f0e8]">{tier.price}</span>
                  {tier.cadence && (
                    <span className="text-xs text-zinc-600">{tier.cadence}</span>
                  )}
                </div>
                <p className="mt-3 min-h-[2.5rem] text-sm leading-relaxed text-muted">{tier.tagline}</p>

                {/* What this tier proves — the key differentiator copy */}
                <div className="mt-3 flex items-center gap-2 rounded-lg border border-white/[0.055] bg-white/[0.02] px-3 py-2">
                  <svg className="h-3.5 w-3.5 shrink-0 text-lime" viewBox="0 0 14 14" fill="none" aria-hidden>
                    <path d="M7 1 2 3v3.5c0 3 1.8 5 5 6.5 3.2-1.5 5-3.5 5-6.5V3L7 1Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/>
                    <path d="m4.5 7 1.8 1.8L9.5 5.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                  <span className="text-[11px] text-zinc-400">{tier.proof}</span>
                </div>
              </div>

              <Link
                href={tier.cta.href}
                className={`mt-5 inline-flex items-center justify-center rounded-xl px-5 py-2.5 text-sm font-semibold transition-all active:scale-[0.98] ${
                  tier.featured
                    ? "bg-lime text-white shadow-[0_6px_20px_rgba(80,10,22,0.3)] hover:bg-[#64131f]"
                    : "border border-[#333] text-white hover:border-[#444] hover:bg-[#161616]"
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

        {/* Proof callout strip */}
        <div className="mt-12 grid gap-4 sm:grid-cols-3">
          {[
            {
              icon: "📋",
              title: "Evidence levels on every finding",
              body: "Observed, Correlated, Claimed, or Unprovable — OathLock never invents proof.",
            },
            {
              icon: "🔒",
              title: "Your traces stay yours",
              body: "Free-tier analysis is fully in-browser. Nothing reaches our servers without your workspace.",
            },
            {
              icon: "⚡",
              title: "Works with runs you already have",
              body: "LangSmith, Langfuse, OpenTelemetry, or raw JSON. No re-instrumentation.",
            },
          ].map((item) => (
            <div key={item.title} className="rounded-xl border border-[#1e1e1e] bg-[#0d0d0d] p-5">
              <div className="mb-3 text-xl">{item.icon}</div>
              <h3 className="text-sm font-semibold text-zinc-200">{item.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">{item.body}</p>
            </div>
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

        {/* Final CTA */}
        <section className="mt-20 rounded-2xl bg-[#0d0d0d] p-10 text-center shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)]">
          <div className="mb-3 font-mono text-[11px] uppercase tracking-wider text-lime">Get started</div>
          <h2 className="text-2xl font-bold tracking-tight text-[#f5f0e8]">
            Turn your next run into evidence.
          </h2>
          <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted">
            Drop in a trace you already have and get a Blackbox Report in seconds.
            No card. No setup. No commitment.
          </p>
          <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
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

function Cell({ value, highlight }: { value: string; highlight?: boolean }) {
  const isYes = value === "✓";
  const isNo  = value === "—";
  return (
    <td className={`px-4 py-3 text-center ${highlight ? "bg-lime/[0.03]" : ""}`}>
      {isYes ? (
        <svg className="mx-auto h-3.5 w-3.5 text-lime" viewBox="0 0 14 14" fill="none" aria-hidden>
          <path d="m2.5 7 3 3L11.5 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : isNo ? (
        <span className="text-zinc-700">&mdash;</span>
      ) : (
        <span className="text-xs text-zinc-400">{value}</span>
      )}
    </td>
  );
}
