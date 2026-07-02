"use client";

/**
 * PricingPlans — the interactive heart of the pricing page (Linear-style).
 *
 * A monthly/annual billing toggle drives the tier cards and the comparison
 * matrix below them. Everything is framed around what each tier *proves* —
 * OathLock sells accountability, so price is anchored to evidence, not seats.
 */

import Link from "next/link";
import { useState } from "react";

type Billing = "monthly" | "annual";

type Tier = {
  name: string;
  // Price is a function of billing cadence; Free/Custom ignore it.
  price: (b: Billing) => string;
  cadence?: (b: Billing) => string | undefined;
  note?: (b: Billing) => string | undefined;
  tagline: string;
  proof: string;
  cta: { label: string; href: string };
  featured?: boolean;
  badge?: string;
  features: string[];
};

const TIERS: Tier[] = [
  {
    name: "Free",
    price: () => "$0",
    cadence: () => "forever",
    tagline: "Everything you need to understand and fix a single bad run.",
    proof: "Proves what happened in one run.",
    cta: { label: "Start analyzing", href: "/dashboard" },
    features: [
      "Unlimited Blackbox Reports",
      "Cost, token & waste analysis",
      "Retry-spiral & failure detection",
      "MTM security signals",
      "Prevention rules — create & manage",
      "In-browser — nothing leaves your machine",
    ],
  },
  {
    name: "Pro",
    price: (b) => (b === "annual" ? "$16" : "$20"),
    cadence: () => "/ month",
    note: (b) => (b === "annual" ? "$192 billed yearly" : undefined),
    tagline: "Persistent history and compounding improvement across every run.",
    proof: "Proves progress over time — not just one-offs.",
    cta: { label: "Start free, upgrade later", href: "/dashboard" },
    featured: true,
    badge: "Most popular",
    features: [
      "Everything in Free",
      "Persistent workspace history",
      "Rule-application tracking",
      "Improvement trends across runs",
      "Cross-run waste attribution",
      "Priority support",
    ],
  },
  {
    name: "Team",
    price: () => "Custom",
    tagline: "Shared workspaces, SSO, and a full chain-of-custody audit trail.",
    proof: "Proves accountability across a whole team.",
    cta: { label: "Talk to us", href: "mailto:hello@oathlock.dev" },
    features: [
      "Everything in Pro",
      "Shared workspaces & roles",
      "SSO / SAML",
      "Full audit log",
      "Data-residency options",
      "Dedicated onboarding",
    ],
  },
];

// Grouped comparison — only rows that change a buying decision.
const COMPARISON: { group: string; rows: { label: string; free: string; pro: string; team: string }[] }[] = [
  {
    group: "Evidence",
    rows: [
      { label: "Blackbox Reports", free: "Unlimited", pro: "Unlimited", team: "Unlimited" },
      { label: "Report history", free: "Session", pro: "Persistent", team: "Persistent" },
      { label: "Evidence levels on findings", free: "✓", pro: "✓", team: "✓" },
      { label: "MTM security signals", free: "✓", pro: "✓", team: "✓" },
    ],
  },
  {
    group: "Improvement",
    rows: [
      { label: "Prevention rules", free: "✓", pro: "✓", team: "✓" },
      { label: "Improvement trends", free: "—", pro: "✓", team: "✓" },
      { label: "Cross-run attribution", free: "—", pro: "✓", team: "✓" },
    ],
  },
  {
    group: "Team & governance",
    rows: [
      { label: "Shared workspaces", free: "—", pro: "—", team: "✓" },
      { label: "SSO / SAML", free: "—", pro: "—", team: "✓" },
      { label: "Full audit log", free: "—", pro: "—", team: "✓" },
      { label: "Support", free: "Community", pro: "Priority", team: "Dedicated" },
    ],
  },
];

export default function PricingPlans() {
  const [billing, setBilling] = useState<Billing>("annual");

  return (
    <>
      {/* Billing toggle */}
      <div className="mt-10 flex items-center justify-center">
        <div className="inline-flex items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.02] p-1">
          {(["monthly", "annual"] as const).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setBilling(b)}
              aria-pressed={billing === b}
              className={`relative rounded-full px-4 py-1.5 text-[13px] font-medium transition-colors ${
                billing === b ? "bg-white/[0.08] text-white" : "text-muted hover:text-white"
              }`}
            >
              {b === "monthly" ? "Monthly" : "Annual"}
              {b === "annual" && (
                <span className="ml-1.5 rounded-full bg-lime/15 px-1.5 py-px text-[10px] font-semibold text-lime">
                  −20%
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Tier cards */}
      <div className="mt-10 grid gap-5 lg:grid-cols-3">
        {TIERS.map((tier) => {
          const cadence = tier.cadence?.(billing);
          const note = tier.note?.(billing);
          return (
            <article
              key={tier.name}
              className={`relative flex flex-col rounded-2xl p-6 transition-transform duration-200 hover:-translate-y-1 ${
                tier.featured
                  ? "bg-gradient-to-b from-[#16101200] to-[#120e0f] shadow-[inset_0_0_0_1px_rgba(183,91,103,0.45),0_24px_64px_-16px_rgba(120,20,35,0.45)]"
                  : "bg-[#0c0c0d] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)]"
              }`}
            >
              {tier.badge && (
                <span className="absolute right-5 top-5 rounded-full bg-lime/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-lime shadow-[inset_0_0_0_1px_rgba(183,91,103,0.35)]">
                  {tier.badge}
                </span>
              )}

              <h2 className="text-sm font-semibold text-zinc-200">{tier.name}</h2>

              <div className="mt-4 flex items-baseline gap-1.5">
                <span className="ol-num text-[2.75rem] font-semibold leading-none tracking-tight text-[#f5f0e8]">
                  {tier.price(billing)}
                </span>
                {cadence && <span className="text-sm text-zinc-600">{cadence}</span>}
              </div>
              <div className="mt-1.5 h-4 text-[11px] text-zinc-500">{note ?? ""}</div>

              <p className="mt-3 min-h-[2.75rem] text-sm leading-relaxed text-muted">{tier.tagline}</p>

              {/* What this tier proves — the differentiator. */}
              <div className="mt-4 flex items-center gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                <ShieldCheck />
                <span className="text-[11px] text-zinc-400">{tier.proof}</span>
              </div>

              <Link
                href={tier.cta.href}
                className={`mt-6 inline-flex items-center justify-center rounded-xl px-5 py-2.5 text-sm font-semibold transition-all active:scale-[0.98] ${
                  tier.featured
                    ? "bg-lime text-white shadow-[0_8px_24px_rgba(80,10,22,0.35)] hover:bg-[#64131f]"
                    : "border border-[#333] text-white hover:border-[#444] hover:bg-[#161616]"
                }`}
              >
                {tier.cta.label}
              </Link>

              <ul className="mt-6 space-y-2.5 border-t border-white/[0.06] pt-5">
                {tier.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2.5 text-sm text-zinc-400">
                    <Check />
                    {feature}
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
      </div>

      {/* Comparison matrix */}
      <section className="mt-24">
        <h2 className="text-center text-xl font-semibold tracking-tight text-zinc-100">
          Compare every plan
        </h2>
        <p className="mx-auto mt-2 max-w-md text-center text-sm text-muted">
          The Free tier is genuinely generous. Paid tiers add persistence,
          trends, and team-grade governance.
        </p>

        <div className="mx-auto mt-9 max-w-4xl overflow-hidden rounded-2xl shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)]">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-white/[0.07] bg-white/[0.015]">
                <th className="px-5 py-4 text-left text-xs font-medium text-zinc-500">Feature</th>
                <th className="px-4 py-4 text-center text-xs font-medium text-zinc-400">Free</th>
                <th className="px-4 py-4 text-center text-xs font-medium text-lime">Pro</th>
                <th className="px-4 py-4 text-center text-xs font-medium text-zinc-400">Team</th>
              </tr>
            </thead>
            <tbody>
              {COMPARISON.map((section) => (
                <FragmentGroup key={section.group} group={section.group} rows={section.rows} />
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function FragmentGroup({
  group,
  rows,
}: {
  group: string;
  rows: { label: string; free: string; pro: string; team: string }[];
}) {
  return (
    <>
      <tr>
        <td colSpan={4} className="bg-white/[0.025] px-5 pb-2 pt-5 font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
          {group}
        </td>
      </tr>
      {rows.map((row) => (
        <tr key={row.label} className="border-t border-white/[0.04]">
          <td className="px-5 py-3 text-zinc-300">{row.label}</td>
          <Cell value={row.free} />
          <Cell value={row.pro} highlight />
          <Cell value={row.team} />
        </tr>
      ))}
    </>
  );
}

function Cell({ value, highlight }: { value: string; highlight?: boolean }) {
  const isYes = value === "✓";
  const isNo = value === "—";
  return (
    <td className={`px-4 py-3 text-center ${highlight ? "bg-lime/[0.03]" : ""}`}>
      {isYes ? (
        <span className="mx-auto inline-flex"><Check /></span>
      ) : isNo ? (
        <span className="text-zinc-700">&mdash;</span>
      ) : (
        <span className="text-xs text-zinc-400">{value}</span>
      )}
    </td>
  );
}

/* Inline icons — line-weight, never emoji (which reads as AI-generated). */
function Check() {
  return (
    <svg className="mt-0.5 h-3.5 w-3.5 shrink-0 text-lime" viewBox="0 0 14 14" fill="none" aria-hidden>
      <path d="m2.5 7 3 3L11.5 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function ShieldCheck() {
  return (
    <svg className="h-3.5 w-3.5 shrink-0 text-lime" viewBox="0 0 14 14" fill="none" aria-hidden>
      <path d="M7 1 2 3v3.5c0 3 1.8 5 5 6.5 3.2-1.5 5-3.5 5-6.5V3L7 1Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="m4.5 7 1.8 1.8L9.5 5.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
