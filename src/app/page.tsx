import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import HomeDemo from "@/components/HomeDemo";

/**
 * OathLock — public homepage.
 *
 * Goals (in order): instant clarity, problem awareness, clear solution, simple
 * journey. Tone is confident, grounded, and technical — no hype. The page reuses
 * the existing dark theme tokens from globals.css:
 *   - bg #0a0a0a / surface #0d0d0d / cards #111
 *   - accent red via `bg-lime` / `text-lime` (= --accent #8f1d2c)
 *   - `text-muted` for secondary copy, mono uppercase eyebrows
 *   - `border-[#1a1a1a]` section dividers
 *
 * Section order matches the brief:
 *   Hero → Problem → Solution → How It Works → Benefits → Final CTA
 */

// The homepage invites exploration via the interactive demo below; the buttons
// lead into the real product (dashboard) and proof (sample report) rather than
// a standalone upload page — keeping upload consolidated in one place.
const PRIMARY_CTA = { href: "/dashboard", label: "Open the dashboard" };
const SECONDARY_CTA = { href: "/report/sample", label: "See a sample report" };

export default function Home() {
  return (
    <>
      {/* The interactive demo in the hero is the first-run experience now —
          no blocking modal, so X visitors land straight on something to try. */}
      <Nav />
      <main>
        <Hero />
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

/** Mono uppercase eyebrow label that sits above each section heading. */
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
/* 1. Hero — instant clarity: what it is, who it's for, what to do next       */
/* -------------------------------------------------------------------------- */

function Hero() {
  return (
    <section className="px-6 pb-20 pt-32">
      <div className="mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-[1.05fr_0.95fr]">
        {/* Left: the message. */}
        <div>
          <div className="mb-5 inline-flex rounded-full border border-[#24201f] bg-[#0d0d0d] px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-muted">
            Accountability layer for AI agents
          </div>

          {/* Headline: understandable in ~5 seconds. */}
          <h1 className="text-4xl font-bold leading-[1.05] tracking-tight text-[#f5f0e8] sm:text-5xl lg:text-6xl">
            Know exactly what your AI agents did — and make them better.
          </h1>

          {/* Subheadline: speaks directly to the pain. */}
          <p className="mt-6 max-w-xl text-base leading-relaxed text-muted">
            Agents burn budget on retry loops, re-read the same context, reach for premium models
            they don&apos;t need, and touch data nobody approved. OathLock turns a run into a forensic{" "}
            <span className="text-[#f5f0e8]">Blackbox Report</span>, then captures the lessons as
            persistent rules so the same failures don&apos;t repeat.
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
            Works from traces you already have — LangSmith, Langfuse, OpenTelemetry, or raw JSON.
          </p>
        </div>

        {/* Right: interactive, no-friction demo (Cursor-style "try it here"). */}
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
/* 2. Problem — make the current state feel real                              */
/* -------------------------------------------------------------------------- */

const problems = [
  {
    title: "Spend leaks quietly",
    body: "Repeated context, oversized tool output, and premium-model overuse inflate token bills run after run — and never show up as a single line item you can point at.",
  },
  {
    title: "Agents loop on failure",
    body: "After an error, agents retry near-identical actions instead of diagnosing. A stuck run can spend for minutes with nothing to show for it.",
  },
  {
    title: "No record of what happened",
    body: "When a run goes wrong, you scroll thousands of trace lines by hand. There's no incident-style summary of what the agent actually did, or why.",
  },
  {
    title: "Security gaps go unseen",
    body: "Model-to-model handoffs and access to sensitive data happen mid-run with no flag — so unauthorized or unusual behavior passes silently.",
  },
];

function Problem() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-20">
      <div className="mx-auto max-w-6xl">
        <div className="mb-10 max-w-3xl">
          <Eyebrow tone="warn">The problem</Eyebrow>
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Agents are autonomous. Your visibility into them isn&apos;t.
          </h2>
          <p className="mt-4 text-sm leading-relaxed text-muted sm:text-base">
            Teams ship agents fast, then struggle to answer basic questions after the fact: where did
            the money go, why did it fail, and did it stay inside the lines?
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {problems.map((p) => (
            <div
              key={p.title}
              className="home-card rounded-xl border border-[#24201f] bg-[#0d0d0d] p-5"
            >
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
/* 3. Solution — OathLock as the accountability + improvement layer           */
/* -------------------------------------------------------------------------- */

const capabilities = [
  {
    label: "01",
    title: "Forensic Blackbox Reports",
    body: "Every run becomes a structured report: findings, cost/context leaks, model handoffs, and a prevention plan — not a wall of logs.",
  },
  {
    label: "02",
    title: "Honest evidence levels",
    body: "Each finding is labeled Observed, Correlated, Claimed, or Unprovable. OathLock never invents proof — if the trace can't support a claim, it says so.",
  },
  {
    label: "03",
    title: "Persistent rules from failures",
    body: "Turn any finding into a durable rule. Rules carry the cause, the immediate fix, a prompt change, and a policy — ready to apply to future runs.",
  },
  {
    label: "04",
    title: "Compounding improvement",
    body: "Rules are evaluated against new traces automatically, so the same waste and failure patterns get caught before they cost you again.",
  },
  {
    label: "05",
    title: "Model-to-model security signals",
    body: "Conservative, evidence-backed flags for unusual model switching and sensitive-data access — surfacing risk without crying wolf.",
  },
  {
    label: "06",
    title: "Works with what you have",
    body: "Start from existing traces. No new SDK, no re-instrumentation — upload a run and get a report in seconds.",
  },
];

function Solution() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-20">
      <div className="mx-auto max-w-6xl">
        <div className="mb-10 max-w-3xl">
          <Eyebrow>The solution</Eyebrow>
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
            An accountability and improvement layer for agents.
          </h2>
          <p className="mt-4 text-sm leading-relaxed text-muted sm:text-base">
            OathLock audits a run after the fact, tells you what actually happened with explicit
            evidence, and converts the lessons into rules that make the next run cheaper and safer.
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
/* 4. How It Works — simple 4-step journey                                    */
/* -------------------------------------------------------------------------- */

const steps = [
  {
    n: "1",
    title: "Upload a trace",
    body: "Drop in an agent run as JSON, or paste it directly. No instrumentation required.",
  },
  {
    n: "2",
    title: "Get a Blackbox Report",
    body: "OathLock runs its detectors and returns findings, evidence levels, handoffs, and security signals.",
  },
  {
    n: "3",
    title: "Create rules from insights",
    body: "Capture any recommendation as a persistent rule with a cause, fix, and policy.",
  },
  {
    n: "4",
    title: "Agents get better and safer",
    body: "Rules are evaluated against future runs, so repeated waste and risk get caught early.",
  },
];

function HowItWorks() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-20">
      <div className="mx-auto max-w-6xl">
        <div className="mb-10 max-w-3xl">
          <Eyebrow>How it works</Eyebrow>
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
            From a raw run to a safer agent in four steps.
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
/* 5. Benefits / Outcomes                                                     */
/* -------------------------------------------------------------------------- */

const benefits = [
  {
    title: "Reduce wasted spend",
    body: "Find the repeated context, oversized output, and model overkill that quietly inflate every run.",
  },
  {
    title: "Stop repeated failures",
    body: "Catch retry spirals and known failure patterns before they burn time and budget again.",
  },
  {
    title: "Build compounding gains",
    body: "Each rule you capture keeps paying off — improvements accumulate instead of resetting every run.",
  },
  {
    title: "Add visibility and security",
    body: "Get an incident-style record of every run, with conservative flags for unusual model and data behavior.",
  },
];

function Benefits() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-20">
      <div className="mx-auto max-w-6xl">
        <div className="mb-10 max-w-3xl">
          <Eyebrow>Outcomes</Eyebrow>
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
            What you get out of it.
          </h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {benefits.map((b) => (
            <div
              key={b.title}
              className="home-card flex gap-4 rounded-xl border border-[#222] bg-[#0d0d0d] p-6"
            >
              {/* Simple accent marker — grounded, not flashy. */}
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
/* 6. Final CTA                                                               */
/* -------------------------------------------------------------------------- */

function FinalCTA() {
  return (
    <section className="border-t border-[#1a1a1a] px-6 py-24">
      <div className="mx-auto max-w-3xl text-center">
        <Eyebrow>Get started</Eyebrow>
        <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Turn your next agent run into evidence.
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-sm leading-relaxed text-muted sm:text-base">
          Upload a single trace and get a Blackbox Report in seconds. No instrumentation, no setup —
          just a clear, honest read on what your agent did.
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
