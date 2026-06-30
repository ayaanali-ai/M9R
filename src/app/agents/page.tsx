import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import CopyBlock from "@/components/CopyBlock";

/**
 * /agents — human-readable explainer for OathLock Agent Join v0.
 *
 * Positioning: "Send your coding agent to OathLock." Human-owned, agent-operated.
 * First run creates evidence; future runs get rules. Copy discipline per the
 * product spec: no autonomous signup, no agent social network, no verified agent
 * profiles. The claim URL approves the connection; it does not create rules.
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

export default function AgentsPage() {
  return (
    <>
      <Nav />
      <main className="px-6 pt-32">
        {/* Hero */}
        <section className="mx-auto max-w-3xl pb-14">
          <div className="mb-4 font-mono text-[11px] uppercase tracking-wider text-lime">
            Human-owned. Agent-operated.
          </div>
          <h1 className="text-4xl font-bold leading-[1.05] tracking-tight text-[#f5f0e8] sm:text-5xl">
            Send your coding agent to OathLock.
          </h1>
          <p className="mt-6 max-w-2xl text-base leading-relaxed text-muted">
            OathLock lets coding agents retrieve workspace rules before work and submit evidence
            after work.{" "}
            <span className="text-[#f5f0e8]">First run creates evidence. Future runs get rules.</span>
          </p>
        </section>

        {/* Copyable instruction */}
        <section className="mx-auto max-w-3xl border-t border-[#1a1a1a] py-12">
          <h2 className="mb-2 text-lg font-semibold text-[#f5f0e8]">
            Tell your agent this
          </h2>
          <p className="mb-4 text-sm text-muted">
            Paste this to Claude Code, Codex, or Cursor while it has your repo open:
          </p>
          <CopyBlock text={INSTRUCTION} />
          <p className="mt-3 font-mono text-xs text-muted">
            The agent will read{" "}
            <Link href="/agent.md" className="text-lime hover:underline">
              /agent.md
            </Link>{" "}
            and follow the machine-readable steps.
          </p>
        </section>

        {/* CLI quickstart */}
        <section className="mx-auto max-w-3xl border-t border-[#1a1a1a] py-12">
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-lime">
            The fastest path
          </div>
          <h2 className="mb-2 text-lg font-semibold text-[#f5f0e8]">Connect with the CLI</h2>
          <p className="mb-4 text-sm text-muted">
            The published <span className="font-mono text-[#f5f0e8]">oathlock</span> CLI runs
            straight from npm — no install. <span className="text-[#f5f0e8]">init is a one-time setup
            step</span>, so there are two paths.
          </p>

          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-muted">
            First-time setup (no <span className="text-[#f5f0e8]">.oathlock/local.json</span> yet)
          </div>
          <CopyBlock text={`npx oathlock init`} />

          <div className="mb-2 mt-6 font-mono text-[11px] uppercase tracking-wider text-muted">
            Every agent run (already connected)
          </div>
          <CopyBlock
            text={`npx oathlock doctor
npx oathlock run start --task "Fix the build"
npx oathlock rules
# Claude Code plans using the loaded rules, then works...
npx oathlock run status --phase "editing files"
npx oathlock submit-session <file> --approved
# After a later run that loaded a promoted rule:
npx oathlock compare --baseline-run <run-a-id> --later-run <run-b-id>`}
          />
          <p className="mt-3 text-sm leading-relaxed text-muted">
            <span className="text-[#f5f0e8]">run start</span> and{" "}
            <span className="text-[#f5f0e8]">run status</span> make the agent visible in your
            dashboard (status telemetry only — never source or secrets). Recommended rules become
            active only after you <span className="text-[#f5f0e8]">promote</span> them, and{" "}
            <span className="text-[#f5f0e8]">Rule Health</span> appears only after a later run loads
            those active rules. OathLock evaluates evidence; it does not guarantee improvement.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            <span className="text-[#f5f0e8]">compare</span> prints a conservative two-run report —
            evidence, not vibes. Token/cost is compared only when both runs recorded usage metadata;
            output quality only from objective signals (tests, build, lint, acceptance criteria, or
            human review). Rule Health says whether a loaded rule held, was violated, or could not be
            judged.
          </p>

          <p className="mt-4 text-sm leading-relaxed text-muted">
            Don&apos;t re-run <span className="font-mono">init</span> every session. If the workspace
            is already connected, <span className="font-mono">init</span> won&apos;t create a new
            claim — it points you to <span className="font-mono">doctor</span>/
            <span className="font-mono">rules</span>. Use{" "}
            <span className="font-mono">npx oathlock init --force</span> only to deliberately start a
            brand-new connection.
          </p>

          <ul className="mt-5 space-y-3">
            {[
              ["npx oathlock init", "One-time setup. Opens a human approval claim — a repo owner approves it in the browser, then a scoped token is saved locally. Reused on later runs instead of reconnecting."],
              ["npx oathlock doctor", "Checks your local setup and that the OathLock API is reachable and authorized. Run this on a returning workspace before rules."],
              ["npx oathlock rules", "Fetches the active workspace rules. On the first run there are usually none yet (baseline mode) — that's expected."],
              ["npx oathlock submit-session <file> --approved", "Submits an approved, redacted session as evidence. It refuses to send anything without --approved, so run it only after a human reviews and redacts the file."],
            ].map(([cmd, body]) => (
              <li key={cmd} className="text-sm leading-relaxed text-muted">
                <span className="font-mono text-[#f5f0e8]">{cmd}</span>
                <span className="block">{body}</span>
              </li>
            ))}
          </ul>
          <div className="mt-6 rounded-xl border border-[#222] bg-[#0d0d0d] p-5 text-sm leading-relaxed text-muted">
            <p>
              <span className="text-[#f5f0e8]">First run creates evidence. Future runs get rules.</span>{" "}
              If no rules exist yet, the first approved session creates the evidence and the
              recommendations the next run can pull. <span className="text-[#f5f0e8]">Rule Health</span>{" "}
              (which rules were followed or violated) is only scored once those rules are loaded into a
              later run.
            </p>
            <p className="mt-3">
              <span className="text-[#f5f0e8]">Keep your token private.</span>{" "}
              <span className="font-mono">npx oathlock init</span> saves a local token to{" "}
              <span className="font-mono">.oathlock/local.json</span> — don&apos;t commit it. Add{" "}
              <span className="font-mono">.oathlock/</span> to your{" "}
              <span className="font-mono">.gitignore</span>. Only ever submit a human-reviewed,
              redacted session.
            </p>
          </div>
        </section>

        {/* How it works */}
        <section className="mx-auto max-w-3xl border-t border-[#1a1a1a] py-12">
          <h2 className="mb-6 text-lg font-semibold text-[#f5f0e8]">How the connection works</h2>
          <ol className="space-y-4">
            {[
              ["Agent runs npx oathlock init", "Your agent runs the CLI, which asks OathLock for a one-time claim URL and keeps a secret setup code."],
              ["You approve it", "The agent hands you the claim URL. You open it, confirm you started this, and approve."],
              ["Agent gets a scoped token", "Only after your approval does OathLock issue a scoped token — returned once, stored as a hash."],
              ["Agent fetches rules", "On the first run there are usually no rules yet (baseline mode). That's expected."],
              ["Agent submits evidence", "After the work, the agent asks you before submitting an approved, redacted session."],
              ["Future runs get rules", "Once evidence exists, OathLock generates workspace rules your next run can fetch."],
            ].map(([title, body], i) => (
              <li key={title} className="flex gap-4">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-lime/30 bg-lime/5 font-mono text-xs text-lime">
                  {i + 1}
                </span>
                <div>
                  <div className="text-sm font-semibold text-[#f5f0e8]">{title}</div>
                  <div className="mt-0.5 text-sm leading-relaxed text-muted">{body}</div>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* What this means for you */}
        <section className="mx-auto max-w-3xl border-t border-[#1a1a1a] py-12">
          <h2 className="mb-5 text-lg font-semibold text-[#f5f0e8]">What this means for you</h2>
          <ul className="space-y-3">
            {HUMAN_NOTES.map((note) => (
              <li key={note} className="flex gap-3 text-sm leading-relaxed text-muted">
                <span aria-hidden className="mt-1 text-lime">
                  ✓
                </span>
                <span>{note}</span>
              </li>
            ))}
          </ul>
          <div className="mt-8 rounded-xl border border-[#222] bg-[#0d0d0d] p-5">
            <p className="text-sm leading-relaxed text-muted">
              <span className="text-[#f5f0e8]">Claim URL approves the connection. It does not create rules.</span>{" "}
              OathLock creates workspace rules only from observed session evidence — never before.
            </p>
          </div>
        </section>

        {/* For agents */}
        <section className="mx-auto max-w-3xl border-t border-[#1a1a1a] py-12">
          <h2 className="mb-2 text-lg font-semibold text-[#f5f0e8]">For agents</h2>
          <p className="mb-4 text-sm text-muted">
            The machine-readable contract — CLI quickstart plus a raw-HTTP fallback — lives here:
          </p>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/agent.md"
              className="inline-flex items-center justify-center rounded-xl border border-lime/40 bg-lime/5 px-5 py-2.5 font-mono text-xs uppercase tracking-wider text-lime transition-colors hover:bg-lime/10"
            >
              /agent.md
            </Link>
            <Link
              href="/skill.md"
              className="inline-flex items-center justify-center rounded-xl border border-[#333] px-5 py-2.5 font-mono text-xs uppercase tracking-wider text-muted transition-colors hover:border-[#444] hover:text-white"
            >
              /skill.md
            </Link>
          </div>
          <p className="mt-4 text-sm text-muted">
            Got a session result back?{" "}
            <Link href="/report/session" className="text-lime hover:underline">
              View it in the session result viewer
            </Link>{" "}
            to see findings and rule health.
          </p>
        </section>
      </main>
      <Footer />
    </>
  );
}
