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

        {/* How it works */}
        <section className="mx-auto max-w-3xl border-t border-[#1a1a1a] py-12">
          <h2 className="mb-6 text-lg font-semibold text-[#f5f0e8]">How the connection works</h2>
          <ol className="space-y-4">
            {[
              ["Agent requests a claim", "Your agent asks OathLock for a one-time claim URL and keeps a secret setup code."],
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
            The machine-readable contract and copyable curl commands live here:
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
