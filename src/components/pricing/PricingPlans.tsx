"use client";

/**
 * PricingPlans — the interactive heart of the pricing page.
 *
 * A monthly/annual billing toggle drives the tier cards and the comparison
 * matrix below them. Everything is framed around what each tier *proves* —
 * OathLock sells accountability, so price is anchored to evidence, not seats.
 *
 * Rebuilt on the DoD-hardened .lp-* system (gunmetal + brand red). Pro is the
 * featured tier — a restrained red hairline + badge, not a loud panel. All
 * prices, tiers, features, and copy are preserved verbatim.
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
      <div style={{ marginTop: 40, display: "flex", justifyContent: "center" }}>
        <div className="lp-toggle">
          {(["monthly", "annual"] as const).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setBilling(b)}
              aria-pressed={billing === b}
            >
              {b === "monthly" ? "Monthly" : "Annual"}
              {b === "annual" && <span className="lp-save">−20%</span>}
            </button>
          ))}
        </div>
      </div>

      {/* Tier cards */}
      <div
        style={{
          marginTop: 40,
          display: "grid",
          gap: 20,
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))",
        }}
      >
        {TIERS.map((tier) => {
          const cadence = tier.cadence?.(billing);
          const note = tier.note?.(billing);
          return (
            <article key={tier.name} className={`lp-tier${tier.featured ? " lp-tier--featured" : ""}`}>
              {tier.badge && <span className="lp-tier-badge">{tier.badge}</span>}

              <h2 className="lp-tier-name">{tier.name}</h2>

              <div className="lp-tier-price lp-price">
                <span className="lp-tier-amt">{tier.price(billing)}</span>
                {cadence && <span className="lp-tier-cad">{cadence}</span>}
              </div>
              <div className="lp-tier-note">{note ?? ""}</div>

              <p className="lp-tier-tag">{tier.tagline}</p>

              {/* What this tier proves — the differentiator. */}
              <div className="lp-tier-proof">
                <ShieldCheck />
                <span>{tier.proof}</span>
              </div>

              <Link
                href={tier.cta.href}
                className={`lp-btn ${tier.featured ? "lp-btn-primary" : "lp-btn-ghost"}`}
                style={{ marginTop: 22, width: "100%" }}
              >
                {tier.cta.label}
              </Link>

              <ul className="lp-tier-feats">
                {tier.features.map((feature) => (
                  <li key={feature}>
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
      <section className="lp-doc-section" style={{ borderTop: 0, marginTop: 40 }}>
        <div style={{ textAlign: "center", maxWidth: "34rem", marginInline: "auto" }}>
          <h2 className="lp-doc-h" style={{ fontSize: 22 }}>Compare every plan</h2>
          <p className="lp-doc-lede" style={{ marginInline: "auto" }}>
            The Free tier is genuinely generous. Paid tiers add persistence,
            trends, and team-grade governance.
          </p>
        </div>

        <div
          style={{
            marginInline: "auto",
            marginTop: 32,
            maxWidth: "56rem",
            overflow: "hidden",
            borderRadius: 6,
            border: "1px solid var(--lp-hair-strong)",
            overflowX: "auto",
          }}
        >
          <table className="lp-matrix">
            <thead>
              <tr>
                <th>Feature</th>
                <th>Free</th>
                <th className="lp-col-pro">Pro</th>
                <th>Team</th>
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
      <tr className="lp-group">
        <td colSpan={4}>{group}</td>
      </tr>
      {rows.map((row) => (
        <tr key={row.label} className="lp-mrow">
          <td>{row.label}</td>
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
    <td className={highlight ? "lp-cell-pro" : undefined}>
      {isYes ? (
        <span className="lp-yes" style={{ display: "inline-flex" }}><Check /></span>
      ) : isNo ? (
        <span className="lp-no">&mdash;</span>
      ) : (
        <span>{value}</span>
      )}
    </td>
  );
}

/* Inline icons — line-weight, never emoji. Colors inherit from the .lp-* rules. */
function Check() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
      <path d="m2.5 7 3 3L11.5 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function ShieldCheck() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
      <path d="M7 1 2 3v3.5c0 3 1.8 5 5 6.5 3.2-1.5 5-3.5 5-6.5V3L7 1Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="m4.5 7 1.8 1.8L9.5 5.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
