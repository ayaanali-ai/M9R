import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import CopyBlock from "@/components/CopyBlock";
import ScrollReveal from "@/components/ScrollReveal";

/**
 * /agents — human-readable explainer for OathLock Agent Join v0.
 *
 * Positioning: "Send your coding agent to OathLock." Human-owned, agent-operated.
 * First run creates evidence; future runs get rules. Copy discipline per the
 * product spec: no autonomous signup, no agent social network, no verified agent
 * profiles. The claim URL approves the connection; it does not create rules.
 *
 * Built on the DoD-hardened .lp-* system (gunmetal + brand red, ranged section
 * headers). Copy is preserved verbatim — this page is compliance-sensitive.
 */

export const metadata: Metadata = {
  title: "Send your coding agent to OathLock",
  description:
    "OathLock lets coding agents retrieve workspace rules before work and submit evidence after work. First run creates evidence. Future runs get rules.",
};

const INSTRUCTION =
  "Read https://oathlock.vercel.app/agent.md and follow the instructions to connect this repo to OathLock.";

const HUMAN_NOTES = [
  "The agent cannot connect permanently without your approval.",
  "The claim URL is used once per workspace–agent connection.",
  "The first run may have no rules yet.",
  "OathLock creates rules only after evidence exists.",
  "Future runs can fetch active workspace rules.",
];

const CMD_REFERENCE: [string, string][] = [
  ["npx oathlock init", "One-time setup. Opens a human approval claim — a repo owner approves it in the browser, then a scoped token is saved locally. Reused on later runs instead of reconnecting."],
  ["npx oathlock doctor", "Checks your local setup and that the OathLock API is reachable and authorized. Run this on a returning workspace before rules."],
  ["npx --yes oathlock@latest inbox", "Pull instructions with the CLI. The agent reads short dashboard instructions from its Agent inbox."],
  ["npx oathlock rules", "Fetches the active workspace rules. On the first run there are usually none yet (baseline mode) — that's expected."],
  ["npx oathlock submit-session <file> --approved", "Submits an approved, redacted session as evidence. It refuses to send anything without --approved, so run it only after a human reviews and redacts the file."],
];

const CONNECTION_STEPS: [string, string][] = [
  ["Agent runs npx oathlock init", "Your agent runs the CLI, which asks OathLock for a one-time claim URL and keeps a secret setup code."],
  ["You approve it", "The agent hands you the claim URL. You open it, confirm you started this, and approve."],
  ["Agent gets a scoped token", "Only after your approval does OathLock issue a scoped token — returned once, stored as a hash."],
  ["Agent fetches rules", "On the first run there are usually no rules yet (baseline mode). That's expected."],
  ["Agent submits evidence", "After the work, the agent asks you before submitting an approved, redacted session."],
  ["Future runs get rules", "Once evidence exists, OathLock generates workspace rules your next run can fetch."],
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

export default function AgentsPage() {
  return (
    <div className="lp lp-page">
      <ScrollReveal />
      <div className="lp-atmos" aria-hidden />
      <Nav />
      <main className="lp-page-main lp-page-main--narrow">
        {/* Hero */}
        <header className="lp-page-head">
          <div className="lp-ph-eyebrow lp-ph-eyebrow--steel">
            <span className="lp-tick" aria-hidden />
            Human-owned · Agent-operated
          </div>
          <h1 className="lp-h-page">Send your coding agent to OathLock.</h1>
          <p className="lp-lede-page">
            OathLock lets coding agents retrieve workspace rules before work and submit evidence
            after work. <b>First run creates evidence. Future runs get rules.</b>
          </p>
        </header>

        {/* 01 — Tell your agent */}
        <section className="lp-doc-section lp-reveal">
          <Range no="01" label="Tell your agent" />
          <h2 className="lp-doc-h" style={{ marginTop: 14 }}>Tell your agent this</h2>
          <p className="lp-doc-lede">
            Paste this to Claude Code, Codex, or Cursor while it has your repo open:
          </p>
          <div style={{ marginTop: 16 }}>
            <CopyBlock text={INSTRUCTION} />
          </div>
          <p className="lp-updated" style={{ marginTop: 12 }}>
            The agent will read{" "}
            <Link href="/agent.md" style={{ color: "var(--lp-oxblood-lit)" }}>
              /agent.md
            </Link>{" "}
            and follow the machine-readable steps.
          </p>
        </section>

        {/* 02 — Connect with the CLI */}
        <section className="lp-doc-section lp-reveal">
          <Range no="02" label="The fastest path" />
          <h2 className="lp-doc-h" style={{ marginTop: 14 }}>Connect with the CLI</h2>
          <p className="lp-doc-lede">
            The published <span className="lp-inline-code">oathlock</span> CLI runs straight from
            npm — no install. <b style={{ color: "var(--lp-ink)" }}>init is a one-time setup step</b>,
            so there are two paths.
          </p>

          <div style={{ marginTop: 22 }}>
            <div className="lp-cmdgroup">
              <div className="lp-cmdgroup-label">
                <i aria-hidden />
                First-time setup — no <span className="lp-inline-code">.oathlock/local.json</span> yet
              </div>
              <CopyBlock text={`npx oathlock init`} />
            </div>

            <div className="lp-cmdgroup">
              <div className="lp-cmdgroup-label">
                <i className="muted" aria-hidden />
                Every agent run — already connected
              </div>
              <CopyBlock
                text={`npx oathlock doctor
npx oathlock run start --task "Fix the build"
npx --yes oathlock@latest inbox
npx oathlock rules
# Claude Code plans using the loaded rules, then works...
npx oathlock run status --phase "editing files"
npx oathlock submit-session <file> --approved
# After a later run that loaded a promoted rule:
npx oathlock compare --baseline-run <run-a-id> --later-run <run-b-id>`}
              />
              <p className="lp-cmdgroup-note">
                <b>run start</b> and <b>run status</b> make the agent visible in your dashboard
                (status telemetry only — never source or secrets). Recommended rules become active
                only after you <b>promote</b> them, and <b>Rule Health</b> appears only after a later
                run loads those active rules. OathLock evaluates evidence; it does not guarantee
                improvement.
              </p>
              <p className="lp-cmdgroup-note">
                <b>compare</b> prints a conservative two-run report — evidence, not vibes. Token/cost
                is compared only when both runs recorded usage metadata; output quality only from
                objective signals (tests, build, lint, acceptance criteria, or human review). Rule
                Health says whether a loaded rule held, was violated, or could not be judged.
              </p>
            </div>
          </div>

          <p className="lp-doc-lede" style={{ marginTop: 22 }}>
            Don&apos;t re-run <span className="lp-inline-code">init</span> every session. If the
            workspace is already connected, <span className="lp-inline-code">init</span> won&apos;t
            create a new claim — it points you to <span className="lp-inline-code">doctor</span>/
            <span className="lp-inline-code">rules</span>. Use{" "}
            <span className="lp-inline-code">npx oathlock init --force</span> only to deliberately
            start a brand-new connection.
          </p>

          {/* Command reference — one command per divided row */}
          <div className="lp-doc" style={{ marginTop: 20 }}>
            <div className="lp-doc-title">
              <span className="lp-dot" aria-hidden />
              Command reference
            </div>
            <ul className="lp-cmdref">
              {CMD_REFERENCE.map(([cmd, body]) => (
                <li key={cmd}>
                  <span className="lp-cmdref-cmd">{cmd}</span>
                  <p className="lp-cmdref-body">{body}</p>
                </li>
              ))}
            </ul>
          </div>

          <div className="lp-doc" style={{ marginTop: 16 }}>
            <p>
              <b style={{ color: "var(--lp-ink)" }}>First run creates evidence. Future runs get rules.</b>{" "}
              If no rules exist yet, the first approved session creates the evidence and the
              recommendations the next run can pull. <b style={{ color: "var(--lp-ink)" }}>Rule Health</b>{" "}
              (which rules were followed or violated) is only scored once those rules are loaded into a
              later run.
            </p>
          </div>

          <div className="lp-warn" style={{ marginTop: 16 }}>
            <h2>Keep your token private</h2>
            <p>
              <span className="lp-inline-code">npx oathlock init</span> saves a local token to{" "}
              <span className="lp-inline-code">.oathlock/local.json</span> — don&apos;t commit it. Add{" "}
              <span className="lp-inline-code">.oathlock/</span> to your{" "}
              <span className="lp-inline-code">.gitignore</span>. Only ever submit a human-reviewed,
              redacted session.
            </p>
          </div>
        </section>

        {/* 03 — How the connection works */}
        <section className="lp-doc-section lp-reveal">
          <Range no="03" label="Connection protocol" />
          <h2 className="lp-doc-h" style={{ marginTop: 14 }}>How the connection works</h2>
          <ol className="lp-steplist">
            {CONNECTION_STEPS.map(([title, body], i) => (
              <li key={title}>
                <span className="lp-sn">{i + 1}</span>
                <div>
                  <div className="lp-st">{title}</div>
                  <div className="lp-sd">{body}</div>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* 04 — What this means for you */}
        <section className="lp-doc-section lp-reveal">
          <Range no="04" label="What this means for you" />
          <h2 className="lp-doc-h" style={{ marginTop: 14 }}>What this means for you</h2>
          <ul className="lp-list lp-list--check" style={{ marginTop: 18 }}>
            {HUMAN_NOTES.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
          <div className="lp-doc" style={{ marginTop: 24 }}>
            <p>
              <b style={{ color: "var(--lp-ink)" }}>Claim URL approves the connection. It does not create rules.</b>{" "}
              OathLock creates workspace rules only from observed session evidence — never before.
            </p>
          </div>
        </section>

        {/* 05 — For agents */}
        <section className="lp-doc-section lp-reveal">
          <Range no="05" label="Machine-readable contract" />
          <h2 className="lp-doc-h" style={{ marginTop: 14 }}>For agents</h2>
          <p className="lp-doc-lede">
            The machine-readable contract — CLI quickstart plus a raw-HTTP fallback — lives here:
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 18 }}>
            <Link href="/agent.md" className="lp-chip-link lp-chip-link--accent">
              /agent.md
            </Link>
            <Link href="/skill.md" className="lp-chip-link">
              /skill.md
            </Link>
          </div>
          <p className="lp-doc-lede" style={{ marginTop: 18 }}>
            Got a session result back?{" "}
            <Link href="/report/session" style={{ color: "var(--lp-oxblood-lit)" }}>
              View it in the session result viewer
            </Link>{" "}
            to see findings and rule health.
          </p>
        </section>
      </main>
      <Footer />
    </div>
  );
}
