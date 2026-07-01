import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

/**
 * OathLock — public homepage. "Instrument of Record" (Linear/Cursor register).
 * ----------------------------------------------------------------------------
 * OathLock is the chain-of-custody layer for AI coding agents: it seals what an
 * agent did into tamper-evident, human-approved evidence, then turns that
 * evidence into rules the next run is bound by. The page is built around one
 * signature object — the sworn seal — with an oxblood-wax + steel ledger
 * voice and restrained motion. All landing styles are scoped under `.lp-*`.
 *
 * Copy rules (unchanged): no "failed run" as the primary phrase, no guaranteed
 * savings/prevention, no cryptographic/real-time-supervision overclaims.
 */

const CTA_PRIMARY = { href: "/analyze", label: "Seal a session" };
const CTA_SECONDARY = { href: "/report/sample", label: "Read a sworn report" };
const CTA_CONNECT = { href: "/agents", label: "Connect your agent" };

export default function Home() {
  return (
    <div className="lp">
      <div className="lp-atmos" aria-hidden />
      <Nav />
      <main>
        <Hero />
        <TrustBand />
        <Problem />
        <Custody />
        <Capabilities />
        <Assurance />
        <FinalCTA />
      </main>
      <Footer />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Hero                                                                       */
/* -------------------------------------------------------------------------- */

function Hero() {
  return (
    <section className="lp-wrap lp-hero">
      <div className="lp-chip animate-fade-in">
        <span className="lp-dot" aria-hidden />
        Chain-of-custody for AI coding agents
      </div>

      <h1 className="lp-h1 animate-fade-in">
        Every agent run,
        <br />
        <span className="lp-sworn">sworn</span> to the record.
      </h1>

      <p className="lp-lede animate-fade-in">
        OathLock takes what Claude, Cursor, or Codex actually did and <b>seals it into evidence</b> —
        redacted, human-approved, tamper-evident. Then it turns that evidence into <b>rules your next
        run is bound by</b>. Not a postmortem. A chain of custody.
      </p>

      <div className="lp-cta-row animate-fade-in">
        <Link href={CTA_PRIMARY.href} className="lp-btn lp-btn-primary">
          {CTA_PRIMARY.label} <span className="lp-kbd">⌘S</span>
        </Link>
        <Link href={CTA_SECONDARY.href} className="lp-btn lp-btn-ghost">
          {CTA_SECONDARY.label}
        </Link>
      </div>

      <p className="lp-microcopy animate-fade-in">
        No signup to analyze. Paste a session, or{" "}
        <Link href={CTA_CONNECT.href} style={{ color: "var(--lp-steel)" }}>
          connect your agent with <code>npx oathlock init</code>
        </Link>
        .
      </p>

      <SwornRecord />
    </section>
  );
}

/** The framed "Sworn Record" product visual — the hero's thesis object. */
function SwornRecord() {
  return (
    <div className="lp-record animate-fade-in">
      <div className="lp-record-bar">
        <span className="lp-tl" aria-hidden />
        <span className="lp-tl" aria-hidden />
        <span className="lp-tl" aria-hidden />
        <span className="lp-file">sworn-record · RUN-A77F3 · claude-code</span>
      </div>
      <div className="lp-record-body">
        <div className="lp-record-main">
          <div className="lp-eyebrow">
            <span className="lp-tick" aria-hidden />
            Chain of custody
          </div>

          <div className="lp-chain" style={{ marginTop: 18 }}>
            <ChainNode label="Run" step="observed" state="on" />
            <span className="lp-lk" aria-hidden />
            <ChainNode label="Evidence" step="redacted" state="on" />
            <span className="lp-lk" aria-hidden />
            <ChainNode label="Seal" step="approved" state="sealed" />
            <span className="lp-lk" aria-hidden />
            <ChainNode label="Rules" step="bound" state="on" />
          </div>

          <div className="lp-rule">
            <div className="lp-rt">
              Bound rule <span className="lp-rbadge">ACTIVE</span>
            </div>
            <p>After a command fails twice, don&apos;t rerun it unless the inputs changed.</p>
            <div className="lp-rmeta">evidence · 3 retries observed · promoted from RUN-A77F3</div>
          </div>
        </div>

        <div className="lp-record-side">
          <Seal />
          <div className="lp-plate">
            <span className="lp-stamp">SEALED</span>
            <div className="lp-phash">sha256 · a77f3e·9c21·b4d0 · 2 rules bound</div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ChainNode({ label, step, state }: { label: string; step: string; state: "on" | "sealed" }) {
  return (
    <div className={`lp-node ${state}`}>
      <span className="lp-nd" aria-hidden />
      <span className="lp-nl">{label}</span>
      <span className="lp-ns">{step}</span>
    </div>
  );
}

/** The signature: an engraved sworn-record seal. Ticks are pre-rendered (server). */
function Seal() {
  const ticks = Array.from({ length: 60 }, (_, i) => {
    const a = (i * 6 * Math.PI) / 180;
    const long = i % 5 === 0;
    const r1 = long ? 134 : 139;
    const r2 = 146;
    return {
      x1: 170 + Math.cos(a) * r1,
      y1: 170 + Math.sin(a) * r1,
      x2: 170 + Math.cos(a) * r2,
      y2: 170 + Math.sin(a) * r2,
      w: long ? 1.8 : 1.2,
    };
  });
  return (
    <svg className="lp-seal" viewBox="0 0 340 340" role="img" aria-label="OathLock sworn-record seal">
      <defs>
        <radialGradient id="lpWax" cx="40%" cy="34%" r="72%">
          <stop offset="0%" stopColor="#c23a50" />
          <stop offset="52%" stopColor="#8f1d2c" />
          <stop offset="100%" stopColor="#420d16" />
        </radialGradient>
        <radialGradient id="lpCore" cx="42%" cy="36%" r="70%">
          <stop offset="0%" stopColor="#d24a60" />
          <stop offset="60%" stopColor="#8f1d2c" />
          <stop offset="100%" stopColor="#380b12" />
        </radialGradient>
        <path id="lpArc" d="M170,170 m-118,0 a118,118 0 1,1 236,0 a118,118 0 1,1 -236,0" fill="none" />
      </defs>

      <circle cx="170" cy="170" r="164" fill="none" stroke="#64748b" strokeWidth="1" opacity="0.5" />
      <circle cx="170" cy="170" r="150" fill="url(#lpWax)" stroke="#8b949e" strokeWidth="1.5" />

      <g className="lp-spin" stroke="#f2ede4" strokeWidth="1.4" opacity="0.5">
        {ticks.map((t, i) => (
          <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} strokeWidth={t.w} />
        ))}
      </g>

      <g className="lp-spin-rev">
        <text fontFamily="var(--font-geist-mono), monospace" fontSize="10.5" letterSpacing="4.4" fill="#f2ede4" opacity="0.82">
          <textPath href="#lpArc" startOffset="0%">
            · OATHLOCK · SWORN RECORD · TAMPER-EVIDENT · CHAIN OF CUSTODY&nbsp;
          </textPath>
        </text>
      </g>

      <circle cx="170" cy="170" r="120" fill="none" stroke="#f2ede4" strokeWidth="1" opacity="0.22" />
      <circle cx="170" cy="170" r="112" fill="none" stroke="#f2ede4" strokeWidth="1" opacity="0.12" />
      <circle cx="170" cy="170" r="96" fill="url(#lpCore)" stroke="#8b949e" strokeWidth="1.2" />
      <circle cx="170" cy="170" r="96" fill="none" stroke="#000" strokeWidth="6" opacity="0.18" />

      {/* Monogram: a padlock inside an O — oath + lock. */}
      <g transform="translate(170,170)" fill="none" stroke="#f2ede4" strokeLinecap="round">
        <circle r="50" strokeWidth="6" opacity="0.92" />
        <path d="M0,-30 L0,26 L26,26" strokeWidth="7" opacity="0.92" />
        <path d="M-16,-30 a16,16 0 0,1 32,0" strokeWidth="5" opacity="0.7" />
      </g>
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Trust band                                                                 */
/* -------------------------------------------------------------------------- */

function TrustBand() {
  return (
    <div className="lp-band">
      <div className="lp-wrap lp-band-in">
        <span className="lp-who">Admissible across your agents</span>
        <div className="lp-logos">
          <span>Claude Code</span>
          <span>Codex</span>
          <span>Cursor</span>
          <span>OpenCode</span>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Problem                                                                    */
/* -------------------------------------------------------------------------- */

const problems = [
  {
    title: "No record survives the run",
    body: "The session ends and the reasoning evaporates. Nothing carries forward, so the same expensive habits recur run after run.",
  },
  {
    title: "Long runs hide the costly parts",
    body: "On a messy session it's hard to tell which behaviors actually burned time and tokens, and which were one-offs worth ignoring.",
  },
  {
    title: "Advice trains nothing",
    body: "\"Be careful\" and \"write clean code\" are not enforceable. Agents need specific, checkable rules tied to what actually went wrong.",
  },
  {
    title: "Hand-written rules drift",
    body: "AGENTS.md and Cursor rules grow stale and contradictory. Without evidence, you can't tell which rules still earn their place.",
  },
];

function Problem() {
  return (
    <section className="lp-section">
      <div className="lp-wrap">
        <div className="lp-section-head">
          <div className="lp-eyebrow" style={{ color: "var(--lp-oxblood-lit)" }}>
            <span className="lp-tick" style={{ background: "linear-gradient(90deg,var(--lp-oxblood-lit),transparent)" }} aria-hidden />
            The problem
          </div>
          <h2 className="lp-h2">Your agent forgets everything it just learned.</h2>
          <p className="lp-sub">
            Every session starts from zero. The repeat patterns that waste the most time and budget are
            exactly the ones a good rule could prevent — if the run left a record you could trust.
          </p>
        </div>
        <div className="lp-caps">
          {problems.map((p) => (
            <div key={p.title} className="lp-cap">
              <h3>{p.title}</h3>
              <p>{p.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Custody — how it works (a real 3-step sequence)                            */
/* -------------------------------------------------------------------------- */

const custody = [
  {
    idx: "01 — Observe",
    title: "Capture the run as evidence",
    body: "Paste a session or connect your agent. OathLock parses the run into a structured, redacted record of what was actually observed — no source, no secrets.",
    code: "npx oathlock init",
  },
  {
    idx: "02 — Seal",
    title: "Approve and seal it",
    body: "You review the evidence and approve it. Once sealed, the record is tamper-evident and admissible — the sworn account of that run.",
    code: "npx oathlock submit-session",
  },
  {
    idx: "03 — Bind",
    title: "Bind the next run to rules",
    body: "Findings become specific, checkable rules. Your next run fetches them before it starts, and OathLock tracks whether it actually followed them.",
    code: "npx oathlock rules",
  },
];

function Custody() {
  return (
    <section className="lp-section">
      <div className="lp-wrap">
        <div className="lp-section-head">
          <div className="lp-eyebrow">
            <span className="lp-tick" aria-hidden />
            How custody works
          </div>
          <h2 className="lp-h2">Observe, seal, bind — one loop that compounds.</h2>
          <p className="lp-sub">
            Each run leaves a sworn record. Each record produces rules. Each later run is measured
            against them. The chain of custody is the product.
          </p>
        </div>
        <div className="lp-steps">
          {custody.map((s) => (
            <div key={s.idx} className="lp-step">
              <div className="lp-idx">{s.idx}</div>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
              <span className="lp-code">{s.code}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Capabilities                                                               */
/* -------------------------------------------------------------------------- */

const capabilities = [
  {
    icon: "shield",
    title: "Tamper-evident by design",
    body: "Every sealed record is redacted and human-approved before it counts. Source and secrets never enter the evidence.",
  },
  {
    icon: "scale",
    title: "Honest evidence levels",
    body: "Findings are labeled Observed, Correlated, Claimed, or Unprovable. If the run can't support a claim, OathLock says so.",
  },
  {
    icon: "rule",
    title: "Behavioral, checkable rules",
    body: "\"After a command fails twice, don't rerun it unless inputs changed\" — specific and enforceable, never vague platitudes.",
  },
  {
    icon: "export",
    title: "Portable to your workflow",
    body: "Export the bound set to AGENTS.md, CLAUDE.md, a Cursor rule, or a copy-paste block for the next prompt.",
  },
  {
    icon: "compare",
    title: "Run A vs Run B, honestly",
    body: "Compare a later run against the sealed baseline and see whether retries and thrash actually fell — described conservatively.",
  },
  {
    icon: "health",
    title: "Rule health & curation",
    body: "Keep, rewrite, or retire rules on evidence. OathLock favors fewer, higher-signal rules over a sprawling list.",
  },
];

function Capabilities() {
  return (
    <section className="lp-section">
      <div className="lp-wrap">
        <div className="lp-section-head">
          <div className="lp-eyebrow">
            <span className="lp-tick" aria-hidden />
            The instrument
          </div>
          <h2 className="lp-h2">A living rules system, backed by evidence.</h2>
          <p className="lp-sub">
            OathLock reads a run, identifies the repeat patterns with proof, and turns them into
            portable rules. Apply, run again, compare — so each session binds the next.
          </p>
        </div>
        <div className="lp-caps">
          {capabilities.map((c) => (
            <div key={c.title} className="lp-cap">
              <div className="lp-cico" aria-hidden>
                <CapIcon name={c.icon} />
              </div>
              <h3>{c.title}</h3>
              <p>{c.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function CapIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    shield: <path d="M9 2.5 4 4.2v4.3c0 3 2.1 5.2 5 6.5 2.9-1.3 5-3.5 5-6.5V4.2z" />,
    scale: <><path d="M9 3v12M4 15h10" /><path d="M9 4 4.5 9h9zM4.5 9a2.5 2.5 0 0 0 5 0M13.5 9 9 4M9 4l4.5 5a2.5 2.5 0 0 1-5 0" /></>,
    rule: <><rect x="3.5" y="3.5" width="11" height="11" rx="2" /><path d="m6 9 1.6 1.6L12 6.5" /></>,
    export: <><path d="M9 11V3m0 0L6 6m3-3 3 3" /><path d="M3.5 11.5V14h11v-2.5" /></>,
    compare: <><path d="M9 3v12" /><rect x="3" y="6" width="4" height="6" rx="1" /><rect x="11" y="4.5" width="4" height="9" rx="1" /></>,
    health: <path d="M2.5 9h3l1.5-4 2.5 8 1.5-4h4" />,
  };
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Assurance                                                                  */
/* -------------------------------------------------------------------------- */

function Assurance() {
  return (
    <section className="lp-section">
      <div className="lp-wrap lp-quote">
        <div className="lp-eyebrow" style={{ justifyContent: "center", marginBottom: 22 }}>
          <span className="lp-tick" aria-hidden />
          The standard of proof
        </div>
        <blockquote>
          OathLock evaluates evidence. It never guarantees improvement or claims a rule is proven —
          usage and quality are only reported when the run carries real metadata and objective signals.
        </blockquote>
        <div className="lp-cite">Auth · RLS · redaction · human approval — never bypassed</div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Final CTA                                                                  */
/* -------------------------------------------------------------------------- */

function FinalCTA() {
  return (
    <section className="lp-final">
      <div className="lp-wrap">
        <div className="lp-eyebrow" style={{ justifyContent: "center", marginBottom: 20 }}>
          <span className="lp-tick" aria-hidden />
          Enter the record
        </div>
        <h2 className="lp-h2" style={{ marginInline: "auto", maxWidth: "20ch" }}>
          Make every run answer for itself.
        </h2>
        <p className="lp-sub" style={{ marginInline: "auto", maxWidth: "40rem" }}>
          Seal a session, bind the rules it earns, and hold your next run to them. No instrumentation,
          no setup — just a record you can trust.
        </p>
        <div className="lp-cta-row" style={{ marginTop: 30 }}>
          <Link href={CTA_PRIMARY.href} className="lp-btn lp-btn-primary">
            {CTA_PRIMARY.label} <span className="lp-kbd">⌘S</span>
          </Link>
          <Link href={CTA_CONNECT.href} className="lp-btn lp-btn-ghost">
            {CTA_CONNECT.label}
          </Link>
        </div>
      </div>
    </section>
  );
}
