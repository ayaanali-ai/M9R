import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import HomeDemo from "@/components/HomeDemo";

/**
 * OathLock — public homepage (v5).
 *
 * Positioning: OathLock is the rule-quality and provenance layer for AI coding
 * agents. It analyzes Claude, Cursor, and Codex sessions, finds costly repeat
 * patterns, and turns them into portable, evidence-backed rules that make future
 * runs better. The page sells the *repeatable loop*, not a one-time postmortem.
 *
 * Copy rules: no "failed run" as the primary phrase, no guaranteed savings/
 * prevention, no cryptographic/real-time-supervision claims. Plain English.
 *
 * Reuses the existing dark theme tokens (bg #0a0a0a, accent via bg-lime/text-lime,
 * text-muted, mono eyebrows, #1a1a1a dividers).
 */

const PRIMARY_CTA = { href: "/analyze", label: "Analyze agent session" };
const SECONDARY_CTA = { href: "/agents", label: "Connect your coding agent" };
const SAMPLE_CTA = { href: "/report/sample", label: "View a sample report" };

export default function Home() {
  return (
    <>
      <Nav />
      <main>
        <Hero />
        <AgentCTA />
        <Problem />
        <Solution />
        <HowItWorks />
        <Benefits />
        <FinalCTA />
      </main>
      <Footer />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Small shared building blocks                                               */
/* -------------------------------------------------------------------------- */

function Eyebrow({ children, tone = "accent" }: { children: React.ReactNode; tone?: "accent" | "warn" }) {
  return (
    <div
      className={`mb-2 font-mono text-[11px] uppercase tracking-wider ${
        tone === "warn" ? "text-red" : "text-lime"
      }`}
    >
      {children}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 1. Hero                                                                     */
/* -------------------------------------------------------------------------- */

function Hero() {
  return (
    <section className="px-6 pb-20 pt-32">
      <div className="mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-[1.05fr_0.95fr]">
        <div>
          <div className="mb-5 inline-flex rounded-full border border-[#24201f] bg-[#0d0d0d] px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-muted">
            The rule-quality & provenance layer for AI coding agents
          </div>

          {/* Core homepage sentence — the loop in one line. */}
          <h1 className="text-4xl font-bold leading-[1.05] tracking-tight text-[#f5f0e8] sm:text-5xl lg:text-6xl">
            First run creates evidence.
            <br />
            <span className="text-lime">Future runs get rules.</span>
          </h1>

          <p className="mt-6 max-w-xl text-base leading-relaxed text-muted">
            OathLock is the rule-quality layer for AI coding agents. It turns an observed Claude,
            Cursor, or Codex session into an <span className="text-[#f5f0e8]">evidence report</span>,
            generates <span className="text-[#f5f0e8]">portable workspace rules</span>, and hands them
            back so your next run starts smarter.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              href={PRIMARY_CTA.href}
              className="inline-flex items-center justify-center rounded-xl bg-lime px-6 py-3 text-sm font-bold text-white shadow-[0_8px_24px_rgb(80_10_22/0.28)] transition-all hover:bg-[#64131f] active:scale-[0.98]"
            >
              {PRIMARY_CTA.label}
            </Link>
            <Link
              href={SECONDARY_CTA.href}
              className="inline-flex items-center justify-center rounded-xl border border-[#333] px-6 py-3 text-sm font-semibold text-white transition-all hover:border-[#444] hover:bg-[#111] active:scale-[0.98]"
            >
              {SECONDARY_CTA.label}
            </Link>
          </div>

          <p className="mt-4 font-mono text-xs text-muted">
            Paste or upload a Claude, Cursor, Codex, or other coding-agent session — or{" "}
            <Link href="/agents" className="text-lime hover:underline">
              connect your agent directly
            </Link>
            . OathLock finds repeat patterns, generates workspace rules, and checks whether future
            runs improve.{" "}
            <Link href={SAMPLE_CTA.href} className="text-lime hover:underline">
              See a sample report →
            </Link>
          </p>
        </div>

        <div>
          <p className="mb-3 text-center font-mono text-[11px] uppercase tracking-wider text-muted lg:text-left">
            Try it — no signup
          </p>
          <HomeDemo />
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 1b. Agent CTA — send your coding agent to OathLock                          */
/* -------------------------------------------------------------------------- */

function AgentCTA() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-16">
      <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 rounded-2xl border border-lime/20 bg-gradient-to-br from-lime/[0.06] to-transparent p-8 sm:flex-row sm:items-center">
        <div>
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-lime">
            Human-owned. Agent-operated.
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-[#f5f0e8]">
            Send your agent to OathLock
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            First run creates evidence. Future runs get rules. Connect this repo with{" "}
            <span className="font-mono text-[#f5f0e8]">npx oathlock init</span>, fetch workspace rules
            before work, and submit an approved, redacted session after — with your approval.
          </p>
        </div>
        <Link
          href="/agents"
          className="inline-flex shrink-0 items-center justify-center rounded-xl bg-lime px-6 py-3 text-sm font-bold text-white transition-all hover:bg-[#64131f] active:scale-[0.98]"
        >
          Send your agent →
        </Link>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Problem — repeat patterns across runs                                    */
/* -------------------------------------------------------------------------- */

const problems = [
  {
    title: "The same mistakes, every run",
    body: "Agents loop on the same failing command, re-edit the same file, and re-read the same context — run after run — because nothing carries the lesson forward.",
  },
  {
    title: "Long runs hide expensive habits",
    body: "On a messy or long session it's hard to see which behaviors actually cost you time and tokens, and which were one-offs worth ignoring.",
  },
  {
    title: "Generic advice doesn't change behavior",
    body: "\"Be careful\" and \"write clean code\" train nothing. Agents need specific, checkable rules tied to what actually went wrong.",
  },
  {
    title: "Rules drift and pile up",
    body: "Hand-written AGENTS.md and Cursor rules grow stale and contradictory. Without evidence, you can't tell which rules still earn their place.",
  },
];

function Problem() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-20">
      <div className="mx-auto max-w-6xl">
        <div className="mb-10 max-w-3xl">
          <Eyebrow tone="warn">The problem</Eyebrow>
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Your agent doesn&apos;t remember what it learned last run.
          </h2>
          <p className="mt-4 text-sm leading-relaxed text-muted sm:text-base">
            Every session starts from zero. The repeat patterns that waste the most time and budget are
            exactly the ones a good set of rules could prevent — if you could see them clearly and carry
            them forward.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {problems.map((p) => (
            <div key={p.title} className="home-card rounded-xl border border-[#24201f] bg-[#0d0d0d] p-5">
              <h3 className="text-sm font-semibold text-[#f5f0e8]">{p.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{p.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Solution — the rule-quality layer                                        */
/* -------------------------------------------------------------------------- */

const capabilities = [
  {
    label: "01",
    title: "Evidence report from each session",
    body: "Every session becomes a structured evidence report — repeat patterns, what was observed, and what each one likely cost. It's one artifact inside the loop, not the whole product.",
  },
  {
    label: "02",
    title: "Honest evidence levels",
    body: "Each finding is labeled Observed, Correlated, Claimed, or Unprovable. If the session can't support a claim, OathLock says so.",
  },
  {
    label: "03",
    title: "Specific, behavioral rules",
    body: "Findings become checkable rules — \"after a command fails twice, don't rerun it unless inputs changed\" — never vague platitudes.",
  },
  {
    label: "04",
    title: "Portable export formats",
    body: "Export to AGENTS.md, CLAUDE.md, a Cursor project rule, or a copy/paste instruction block for your next prompt.",
  },
  {
    label: "05",
    title: "Before / after comparison",
    body: "Upload a later session and see whether retries, edit-thrash, and repetition actually went down — described conservatively, never overclaimed.",
  },
  {
    label: "06",
    title: "Rule health & curation",
    body: "Keep, rewrite, or retire rules based on evidence. OathLock prioritizes fewer, higher-signal rules over a sprawling list.",
  },
];

function Solution() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-20">
      <div className="mx-auto max-w-6xl">
        <div className="mb-10 max-w-3xl">
          <Eyebrow>The solution</Eyebrow>
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
            A living rules system for your coding agents.
          </h2>
          <p className="mt-4 text-sm leading-relaxed text-muted sm:text-base">
            OathLock reads a session, identifies the repeat patterns with evidence, and turns them into
            portable rules. Apply them, run again, and compare — so each session improves the next.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {capabilities.map((c) => (
            <div key={c.title} className="home-card rounded-xl border border-[#222] bg-[#0d0d0d] p-6">
              <div className="mb-3 font-mono text-[11px] text-lime">{c.label}</div>
              <h3 className="text-base font-semibold text-[#f5f0e8]">{c.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{c.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. How It Works — the repeatable loop                                       */
/* -------------------------------------------------------------------------- */

const steps = [
  {
    n: "1",
    title: "Agent session",
    body: "Paste or upload a Claude, Cursor, or Codex session — or connect your agent so it submits an approved, redacted session after work.",
  },
  {
    n: "2",
    title: "Evidence report",
    body: "OathLock parses the run into a structured evidence report: the repeat patterns it observed and what each one likely cost.",
  },
  {
    n: "3",
    title: "Generated rules",
    body: "Findings become specific, checkable workspace rules — each one tied back to what was actually observed in the session.",
  },
  {
    n: "4",
    title: "Export to your workflow",
    body: "Send the rules to CLAUDE.md, AGENTS.md, a Cursor rule, or your prompt — so the next run starts with them and you can compare whether behavior improved.",
  },
];

function HowItWorks() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-20">
      <div className="mx-auto max-w-6xl">
        <div className="mb-10 max-w-3xl">
          <Eyebrow>How it works</Eyebrow>
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
            One loop that makes each run better than the last.
          </h2>
        </div>

        <div className="grid gap-px overflow-hidden rounded-xl border border-[#222] bg-[#222] md:grid-cols-2 lg:grid-cols-4">
          {steps.map((s) => (
            <div key={s.n} className="flex flex-col bg-[#0d0d0d] p-6 transition-colors duration-150 hover:bg-[#111]">
              <div className="flex h-9 w-9 items-center justify-center rounded-md border border-lime/40 bg-lime/5 font-mono text-sm font-bold text-lime">
                {s.n}
              </div>
              <h3 className="mt-4 text-base font-semibold text-[#f5f0e8]">{s.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{s.body}</p>
            </div>
          ))}
        </div>

        <Link
          href={PRIMARY_CTA.href}
          className="mt-6 inline-flex rounded-xl bg-lime px-5 py-3 text-sm font-bold text-white transition-all hover:bg-[#64131f] active:scale-[0.98]"
        >
          {PRIMARY_CTA.label}
        </Link>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Benefits / Outcomes                                                      */
/* -------------------------------------------------------------------------- */

const benefits = [
  {
    title: "Catch repeat patterns early",
    body: "See the retry loops, edit-thrash, and context bloat that quietly recur across your agent runs.",
  },
  {
    title: "Turn lessons into portable rules",
    body: "Specific, evidence-backed rules that travel with your project — not advice that gets forgotten next session.",
  },
  {
    title: "Prove whether rules helped",
    body: "Compare a follow-up run against the original and watch the behavioral metrics move, described honestly.",
  },
  {
    title: "Keep your rule set clean",
    body: "Fewer, sharper rules. Promote what works, retire what doesn't, and avoid the stale-rules pile-up.",
  },
];

function Benefits() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-20">
      <div className="mx-auto max-w-6xl">
        <div className="mb-10 max-w-3xl">
          <Eyebrow>Outcomes</Eyebrow>
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">What you get out of it.</h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {benefits.map((b) => (
            <div key={b.title} className="home-card flex gap-4 rounded-xl border border-[#222] bg-[#0d0d0d] p-6">
              <div className="mt-1 h-2 w-2 shrink-0 rounded-full bg-lime" aria-hidden />
              <div>
                <h3 className="text-base font-semibold text-[#f5f0e8]">{b.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted">{b.body}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. Final CTA                                                                */
/* -------------------------------------------------------------------------- */

function FinalCTA() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-24">
      <div className="mx-auto max-w-3xl text-center">
        <Eyebrow>Get started</Eyebrow>
        <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Make every coding session improve the next one.
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-sm leading-relaxed text-muted sm:text-base">
          Analyze a session, generate evidence-backed rules, export them into your workflow, and compare
          your next run. No instrumentation, no setup.
        </p>
        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link
            href={PRIMARY_CTA.href}
            className="inline-flex items-center justify-center rounded-xl bg-lime px-6 py-3 text-sm font-bold text-white shadow-[0_8px_24px_rgb(80_10_22/0.28)] transition-all hover:bg-[#64131f] active:scale-[0.98]"
          >
            {PRIMARY_CTA.label}
          </Link>
          <Link
            href={SECONDARY_CTA.href}
            className="inline-flex items-center justify-center rounded-xl border border-[#333] px-6 py-3 text-sm font-semibold text-white transition-all hover:border-[#444] hover:bg-[#111] active:scale-[0.98]"
          >
            {SECONDARY_CTA.label}
          </Link>
        </div>
      </div>
    </section>
  );
}
