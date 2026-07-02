import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import ScrollReveal from "@/components/ScrollReveal";
import type { Metadata } from "next";

/**
 * Roadmap — an honest ledger, not a vision arc.
 * ----------------------------------------------------------------------------
 * Three sections: Shipped (live today, each line links into the product as a
 * receipt), In progress, and Planned. No dates, no claims the product can't
 * back. Styled in the site-wide `.lp-*` language.
 */

export const metadata: Metadata = {
  title: "Roadmap — OathLock",
  description:
    "What's live in OathLock today, what's being built now, and what's planned next. Every shipped line links to the real thing.",
};

type Entry = {
  title: string;
  body: string;
  receipt?: { href: string; label: string };
};

const SHIPPED: Entry[] = [
  {
    title: "Trace ingest & normalization",
    body: "Paste a session or upload LangSmith, Langfuse, OpenTelemetry, or raw JSON. Runs are parsed into one structured, faithful timeline.",
    receipt: { href: "/analyze", label: "Analyze a session" },
  },
  {
    title: "Sworn records",
    body: "Runs are redacted, human-approved, and sealed tamper-evident. Source and secrets never enter the evidence.",
    receipt: { href: "/analyze", label: "Seal a session" },
  },
  {
    title: "Evidence levels on every finding",
    body: "Observed, Correlated, Claimed, or Unprovable. If a run can't support a claim, the record says so.",
  },
  {
    title: "Workspace rules registry",
    body: "Promote findings into rules; keep, rewrite, or retire them on evidence. Export the bound set to AGENTS.md, CLAUDE.md, or a Cursor rule.",
    receipt: { href: "/dashboard/workspace-rules", label: "Open Rules" },
  },
  {
    title: "Agent Workspace",
    body: "Per-agent runs, evidence, and approvals for Claude Code, Codex, Cursor, and OpenCode — one command center for the custody loop.",
    receipt: { href: "/dashboard/agents", label: "Open the workspace" },
  },
  {
    title: "The OathLock CLI",
    body: "npx oathlock init connects an agent; submit-session seals a run; rules binds the next one. No SDK, no re-instrumentation.",
    receipt: { href: "/agents", label: "Connect your agent" },
  },
  {
    title: "Run A vs Run B",
    body: "Compare a later run against the sealed baseline and see whether retries and thrash actually fell — described conservatively.",
  },
];

const IN_PROGRESS: Entry[] = [
  {
    title: "Billing for paid tiers",
    body: "Free stays free — unlimited in-browser analysis. Paid persistence and governance are rolling out in-product.",
    receipt: { href: "/pricing", label: "See pricing" },
  },
  {
    title: "Rule health signals",
    body: "Usage and quality reporting for bound rules — only when runs carry real metadata and objective signals.",
  },
  {
    title: "First-run onboarding",
    body: "Every empty screen teaches the same one command, so the path from zero to a sealed record is minutes, not a doc-dive.",
  },
];

const PLANNED: Entry[] = [
  {
    title: "Team workspaces",
    body: "Shared workspaces with SSO and an audit log, so evidence and rules are governed the same way the code is.",
  },
  {
    title: "CI gate & PR checks",
    body: "Block a merge when the run that produced it violated the rules it was bound to. The chain of custody meets the pipeline.",
  },
  {
    title: "More trace providers",
    body: "Broader ingestion across agent CLIs and observability formats, so any run can become a record.",
  },
  {
    title: "Hosted API & SDK",
    body: "Programmatic sealing and rules fetch for custom agents — the same custody loop, callable from your own harness.",
  },
];

const SECTIONS: Array<{
  key: string;
  eyebrow: string;
  glyph: string;
  glyphColor: string;
  heading: string;
  sub: string;
  entries: Entry[];
}> = [
  {
    key: "shipped",
    eyebrow: "Shipped — live today",
    glyph: "●",
    glyphColor: "#3fb27f",
    heading: "What already holds up in court.",
    sub: "Every line below links to the real thing. No mockups, no waitlists.",
    entries: SHIPPED,
  },
  {
    key: "now",
    eyebrow: "In progress",
    glyph: "◐",
    glyphColor: "var(--lp-brass)",
    heading: "On the bench right now.",
    sub: "Actively being built. Close enough to name, not close enough to link.",
    entries: IN_PROGRESS,
  },
  {
    key: "next",
    eyebrow: "Planned",
    glyph: "○",
    glyphColor: "var(--lp-muted)",
    heading: "Next in the chain.",
    sub: "Committed direction, honest about sequence — no dates we'd have to walk back.",
    entries: PLANNED,
  },
];

export default function RoadmapPage() {
  return (
    <div className="lp">
      <ScrollReveal />
      <div className="lp-atmos" aria-hidden />
      <Nav />
      <main>
        <section className="lp-wrap" style={{ paddingTop: 140, paddingBottom: 20 }}>
          <div className="lp-section-head lp-reveal" style={{ maxWidth: 560 }}>
            <div className="lp-eyebrow">
              <span className="lp-tick" aria-hidden />
              Roadmap
            </div>
            <h1 className="lp-h1" style={{ fontSize: "clamp(2.2rem, 5vw, 3.4rem)" }}>
              What&apos;s real, what&apos;s next.
            </h1>
            <p className="lp-sub">
              A ledger, not a promise reel: what&apos;s live in OathLock today, what&apos;s being
              built, and what comes after — in the order it will actually happen.
            </p>
          </div>
        </section>

        {SECTIONS.map((section) => (
          <section key={section.key} className="lp-section">
            <div className="lp-wrap">
              <div className="lp-section-head lp-reveal">
                <div className="lp-eyebrow">
                  <span style={{ color: section.glyphColor, fontSize: 11 }} aria-hidden>
                    {section.glyph}
                  </span>
                  {section.eyebrow}
                </div>
                <h2 className="lp-h2">{section.heading}</h2>
                <p className="lp-sub">{section.sub}</p>
              </div>
              <ul className="rmap-list">
                {section.entries.map((entry, i) => (
                  <li key={entry.title} className="lp-reveal" style={{ transitionDelay: `${i * 40}ms` }}>
                    <span className="rmap-glyph" style={{ color: section.glyphColor }} aria-hidden>
                      {section.glyph}
                    </span>
                    <div className="rmap-body">
                      <h3>{entry.title}</h3>
                      <p>{entry.body}</p>
                    </div>
                    {entry.receipt && (
                      <Link href={entry.receipt.href} className="rmap-receipt">
                        {entry.receipt.label} →
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ))}

        <section className="lp-final">
          <div className="lp-wrap lp-reveal">
            <div className="lp-eyebrow" style={{ justifyContent: "center", marginBottom: 20 }}>
              <span className="lp-tick" aria-hidden />
              Hold us to it
            </div>
            <h2 className="lp-h2" style={{ marginInline: "auto", maxWidth: "22ch" }}>
              The shipped column only grows.
            </h2>
            <p className="lp-sub" style={{ marginInline: "auto", maxWidth: "40rem" }}>
              Try what&apos;s live today — a sealed record takes minutes and doesn&apos;t need a
              signup.
            </p>
            <div className="lp-cta-row" style={{ marginTop: 30 }}>
              <Link href="/analyze" className="lp-btn lp-btn-primary">
                Seal a session
              </Link>
              <Link href="/agents" className="lp-btn lp-btn-ghost">
                Connect your agent
              </Link>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
