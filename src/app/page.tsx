import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import ScrollReveal from "@/components/ScrollReveal";

/**
 * OathLock — public homepage. DoD-hardened register.
 * ----------------------------------------------------------------------------
 * OathLock is the agent-native control and review layer for AI coding agents:
 * agents load active workspace rules, prepare redacted evidence, and carry
 * human-reviewed rules into later runs. The page is built as a defense
 * instrument — a classification masthead, a live custody console (status LEDs +
 * scan telemetry), an engraved custody stamp, and ranged section headers.
 * Gunmetal near-black + steel with a single signal-amber accent. Scoped .lp-*.
 *
 * Copy rules (unchanged): no "failed run" as the primary phrase, no guaranteed
 * savings/prevention, no cryptographic/real-time-supervision overclaims.
 */

const CTA_PRIMARY = { href: "/analyze", label: "Seal a session" };
const CTA_SECONDARY = { href: "/agents", label: "Connect your agent" };
const CTA_CONNECT = { href: "/agents", label: "Connect your agent" };

export default function Home() {
  return (
    <div className="lp">
      <ScrollReveal />
      <div className="lp-atmos" aria-hidden />
      <ClassificationBar />
      <Nav />
      <main>
        <Hero />
        <TrustBand />
        <Problem />
        <Custody />
        <Anatomy />
        <Capabilities />
        <Assurance />
        <FinalCTA />
      </main>
      <Footer />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Classification masthead                                                    */
/* -------------------------------------------------------------------------- */

function ClassificationBar() {
  return (
    <div className="lp-classbar" role="presentation">
      <div className="lp-classbar-in">
        <span className="lp-cbar-tick">{"//"}</span>
        <span>Chain-of-Custody Control System</span>
        <span className="lp-cbar-tick">·</span>
        <b>Evidence Grade</b>
        <span className="lp-cbar-tick">·</span>
        <span>Human-Approved</span>
        <span className="lp-cbar-tick">{"//"}</span>
      </div>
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
        Agent-native control and review for AI coding agents
      </div>

      <h1 className="lp-h1 animate-fade-in">
        Every agent run,
        <br />
        held to the <span className="lp-hot">record</span>.
      </h1>

      <p className="lp-lede animate-fade-in">
        OathLock connects to Claude Code, Cursor, Codex, and OpenCode workflows. Agents load
        <b> active workspace rules</b>, prepare redacted evidence, and wait for a human to approve
        what OathLock records. Reviewed rules carry into later runs for Rule Health evaluation.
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

      <CustodyConsole />
    </section>
  );
}

/** The live controlled-run console — the hero's thesis object. */
function CustodyConsole() {
  return (
    <div className="lp-con animate-fade-in">
      <div className="lp-con-head">
        <span className="lp-con-id">
          <b>RUN-A77F3</b> · claude-code · sworn-record.v1
        </span>
        <div className="lp-con-leds">
          <span className="lp-led lp-led--live">
            <i aria-hidden />
            System online
          </span>
          <span className="lp-led lp-led--signal">
            <i aria-hidden />
            Sealed
          </span>
        </div>
      </div>

      <div className="lp-con-body">
        <div className="lp-con-main">
          <div className="lp-con-scan" aria-hidden />

          <div className="lp-cc">
            <ChainStage label="Observe" sub="run captured" state="on" tag="OK" />
            <ChainStage label="Redact" sub="source · secrets stripped" state="on" tag="OK" />
            <ChainStage label="Seal" sub="human-approved" state="sealed" tag="Sealed" />
            <ChainStage label="Bind" sub="rules issued to next run" state="on" tag="Active" />
          </div>

          <div className="lp-con-rule">
            <div className="lp-crt">
              Active rule <b>Loaded</b>
            </div>
            <p>After a command fails twice, don&apos;t rerun it unless the inputs changed.</p>
            <div className="lp-crm">evidence · 3 retries observed · promoted from RUN-A77F3</div>
          </div>
        </div>

        <div className="lp-con-side">
          <div className="lp-estamp">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/oathlock-logo-transparent.png" alt="OathLock" className="lp-estamp-logo" />
            <span className="lp-estamp-tag">SEALED</span>
          </div>
          <div className="lp-estamp-meta">
            <div className="lp-em1">sha256 · a77f3e·9c21·b4d0</div>
            <div className="lp-em2">2 active rules loaded</div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ChainStage({
  label,
  sub,
  state,
  tag,
}: {
  label: string;
  sub: string;
  state: "on" | "sealed";
  tag: string;
}) {
  return (
    <div className={`lp-cc-stage ${state}`}>
      <span className="lp-cc-node" aria-hidden />
      <span className="lp-cc-label">
        {label}
        <span className="lp-cc-sub">{sub}</span>
      </span>
      <span className="lp-cc-state">{tag}</span>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Ranged section header                                                      */
/* -------------------------------------------------------------------------- */

function Range({ no, label }: { no: string; label: string }) {
  return (
    <div className="lp-range">
      <span className="lp-range-no">{no}</span>
      <span className="lp-range-bar" aria-hidden />
      {label}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Trust band                                                                 */
/* -------------------------------------------------------------------------- */

function TrustBand() {
  return (
    <div className="lp-band">
      <div className="lp-wrap lp-band-in">
        <span className="lp-who">Cleared across your agents</span>
        <div className="lp-logos">
          {[
            ["claude-code", "Claude Code"],
            ["codex", "Codex"],
            ["cursor", "Cursor"],
            ["opencode", "OpenCode"],
          ].map(([slug, name]) => (
            <span key={slug} className="lp-logo-item">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/logos/${slug}.svg`} alt="" width={16} height={16} />
              {name}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Problem — threat model                                                     */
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
        <div className="lp-section-head lp-reveal">
          <Range no="01" label="Threat model" />
          <h2 className="lp-h2">Your agent forgets everything it just learned.</h2>
          <p className="lp-sub">
            Every session starts from zero. The repeat patterns that waste the most time and budget are
            exactly the ones a good rule could prevent — if the run left a record you could trust.
          </p>
        </div>
        <div className="lp-caps">
          {problems.map((p, i) => (
            <div key={p.title} className="lp-cap lp-reveal" style={{ transitionDelay: `${i * 70}ms` }}>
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
/* Custody — operating procedure                                              */
/* -------------------------------------------------------------------------- */

const custody = [
  {
    idx: "OP-01 · Observe",
    title: "Capture the run as evidence",
    body: "Paste a session or connect your agent. OathLock parses the run into a structured, redacted record of what was actually observed — no source, no secrets.",
    code: "npx oathlock init",
  },
  {
    idx: "OP-02 · Seal",
    title: "Approve and record it",
    body: "You review the agent-prepared evidence and approve what OathLock records. The Run Passport remains a review aid, not automatic proof of correctness.",
    code: "npx oathlock submit-session",
  },
  {
    idx: "OP-03 · Bind",
    title: "Bind the next run to rules",
    body: "Findings become specific, checkable rules. Your next run fetches them before it starts, and OathLock tracks whether it actually followed them.",
    code: "npx oathlock rules",
  },
];

function Custody() {
  return (
    <section className="lp-section">
      <div className="lp-wrap">
        <div className="lp-section-head lp-reveal">
          <Range no="02" label="Operating procedure" />
          <h2 className="lp-h2">Observe, seal, bind — one loop that compounds.</h2>
          <p className="lp-sub">
            Each run leaves a sworn record. Each record produces rules. Each later run is measured
            against them. The chain of custody is the product.
          </p>
        </div>
        <div className="lp-steps">
          {custody.map((s, i) => (
            <div key={s.idx} className="lp-step lp-reveal" style={{ transitionDelay: `${i * 90}ms` }}>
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
/* Anatomy — record specification                                             */
/* -------------------------------------------------------------------------- */

const anatomyClauses = [
  { n: "01", title: "Identity", body: "Which run, which agent, which repo. A record answers for one run and nothing else." },
  { n: "02", title: "Run context", body: "The record keeps the connected agent, workspace, task, rules loaded, and run timestamps together." },
  { n: "03", title: "Evidence level", body: "Every finding is labeled Observed, Correlated, Claimed, or Unprovable — the record never overstates." },
  { n: "04", title: "Redaction", body: "Source and secrets are stripped before anything is stored. The evidence describes behavior, not code." },
  { n: "05", title: "Human approval", body: "Nothing counts until a person reviews and approves it. The seal is an act, not a default." },
  { n: "06", title: "Reviewed rule", body: "A promoted finding becomes a specific, checkable rule the next run fetches before it starts." },
];

function Anatomy() {
  return (
    <section className="lp-section">
      <div className="lp-wrap">
        <div className="lp-section-head lp-reveal">
          <Range no="03" label="Record specification" />
          <h2 className="lp-h2">Six clauses. Nothing on faith.</h2>
          <p className="lp-sub">
            A sworn record is small on purpose — every line either carries proof or names its own
            uncertainty. Here is one, dissected.
          </p>
        </div>

        <div className="lp-anatomy">
          <div className="lp-anat-doc lp-reveal" aria-hidden>
            <div className="lp-anat-row"><span className="lp-anat-n">01</span><span>sworn-record · RUN-A77F3 · claude-code</span></div>
            <div className="lp-anat-row"><span className="lp-anat-n">02</span><span>sha256 a77f3e·9c21·b4d0 · sealed</span></div>
            <div className="lp-anat-row"><span className="lp-anat-n">03</span><span>finding: retry-loop ×3 — OBSERVED</span></div>
            <div className="lp-anat-row"><span className="lp-anat-n">04</span><span>source: <span className="lp-anat-redact">██████████</span> redacted</span></div>
            <div className="lp-anat-row"><span className="lp-anat-n">05</span><span>approved evidence · human decision recorded</span></div>
            <div className="lp-anat-row"><span className="lp-anat-n">06</span><span>→ rule: no rerun unless inputs changed</span></div>
          </div>

          <ol className="lp-anat-clauses">
            {anatomyClauses.map((c, i) => (
              <li key={c.n} className="lp-reveal" style={{ transitionDelay: `${i * 60}ms` }}>
                <span className="lp-anat-n">{c.n}</span>
                <div>
                  <h3>{c.title}</h3>
                  <p>{c.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Capabilities — system capabilities                                         */
/* -------------------------------------------------------------------------- */

const capabilities = [
  {
    icon: "shield",
    title: "Human-controlled by design",
    body: "Agent-prepared evidence is redacted and requires human approval before OathLock records it. Raw source and secrets stay out of the Run Passport.",
  },
  {
    icon: "scale",
    title: "Honest evidence levels",
    body: "Findings are labeled Observed, Correlated, Claimed, or Unprovable. If the run can't support a claim, OathLock says so.",
  },
  {
    icon: "rule",
    title: "Behavioral, checkable rules",
    body: "\"After a command fails twice, don't rerun it unless inputs changed\" — specific and reviewable, never a vague platitude.",
  },
  {
    icon: "export",
    title: "Portable to your workflow",
    body: "Export the active set to AGENTS.md, CLAUDE.md, a Cursor rule, or a copy-paste block for the next prompt.",
  },
  {
    icon: "compare",
    title: "Run A vs Run B, honestly",
    body: "Compare a later run against the recorded baseline and see whether retries and thrash fell — described conservatively.",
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
        <div className="lp-section-head lp-reveal">
          <Range no="04" label="System capabilities" />
          <h2 className="lp-h2">A living rules system, backed by evidence.</h2>
          <p className="lp-sub">
            OathLock reads a run, identifies the repeat patterns with proof, and turns them into
            portable rules. Apply, run again, compare — so each session binds the next.
          </p>
        </div>
        <div className="lp-caps">
          {capabilities.map((c, i) => (
            <div key={c.title} className="lp-cap lp-reveal" style={{ transitionDelay: `${(i % 3) * 70}ms` }}>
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
/* Assurance — standard of proof                                              */
/* -------------------------------------------------------------------------- */

function Assurance() {
  return (
    <section className="lp-section">
      <div className="lp-wrap lp-quote lp-reveal">
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 22 }}>
          <Range no="05" label="Standard of proof" />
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
      <div className="lp-wrap lp-reveal">
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 20 }}>
          <Range no="06" label="Enter the record" />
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
