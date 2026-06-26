"use client";

/**
 * RoadmapJourney — the animated, first-principles vision of OathLock.
 * ----------------------------------------------------------------------------
 * A calm, scroll-triggered phase map (Linear/Cursor energy): a vertical "spine"
 * that fills as you scroll, five phases that ease in one by one, and a finale
 * where the phase nodes converge into a lock that resolves into the OathLock
 * logo — the story flowing from "broken chain of custody" to
 * "proof-before-payment".
 *
 * All motion is CSS-driven and progressive-enhancement friendly:
 *  - Reveal: an IntersectionObserver toggles `.is-visible` per element.
 *  - Spine fill + parallax: a rAF-throttled scroll handler sets `--progress`.
 *  - Reduced motion: everything is legible without animation (elements simply
 *    start visible if JS/observers don't run).
 */

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef } from "react";

type Phase = {
  id: string;
  index: string;
  title: string;
  principle: string;
  problem: string;
  solution: string;
  glyph: React.ReactNode;
};

const PHASES: Phase[] = [
  {
    id: "custody",
    index: "01",
    title: "Broken chain of custody",
    principle: "The problem begins when work leaves no reliable trail.",
    problem:
      "Agent runs scatter across chats, logs, tools, and billing screens. After the fact, teams argue from screenshots and summaries instead of a shared record.",
    solution:
      "OathLock normalizes the run into a custody trail: who asked, what executed, which tools moved, and where proof is missing.",
    glyph: (
      <>
        <path d="M5 9h3M16 9h3M9.5 9h5" strokeDasharray="0.1 3.4" />
        <circle cx="8" cy="9" r="2.4" />
        <circle cx="16" cy="9" r="2.4" />
      </>
    ),
  },
  {
    id: "attestations",
    index: "02",
    title: "Verifiable attestations",
    principle: "A claim is only useful when it can be checked.",
    problem:
      "Model names, token counts, tool calls, and timestamps are often asserted by the system that wants to be believed.",
    solution:
      "OathLock turns claims into attestations: explicit evidence levels, tamper-aware receipts, and facts that survive handoff.",
    glyph: (
      <>
        <path d="M12 3 5 6v4.5c0 4 3 6.7 7 8 4-1.3 7-4 7-8V6l-7-3Z" />
        <path d="m9 11 2 2 4-4.5" />
      </>
    ),
  },
  {
    id: "accountability",
    index: "03",
    title: "Mechanical accountability",
    principle: "Accountability should be computed, not negotiated.",
    problem:
      "When a run fails, postmortems drift toward blame, guesswork, or vendor dashboards that cannot explain the failure path.",
    solution:
      "The Blackbox Report labels what is observed, correlated, or unprovable, then ties every finding to the trace evidence behind it.",
    glyph: (
      <>
        <rect x="4" y="4" width="14" height="14" rx="2" />
        <path d="M7.5 9h7M7.5 12h4.5" />
      </>
    ),
  },
  {
    id: "improvement",
    index: "04",
    title: "Continuous improvement",
    principle: "A lesson has not landed until it changes the next run.",
    problem:
      "Teams fix the incident, but the same retry loop, missing metadata, or expensive model choice returns in a different shape.",
    solution:
      "OathLock converts findings into Rules that evaluate future traces, turning one Blackbox Report into a compounding control system.",
    glyph: (
      <>
        <path d="M5 11a6 6 0 0 1 10-4.5M19 7v3.5h-3.5" />
        <path d="M19 11a6 6 0 0 1-10 4.5M5 15v-3.5h3.5" />
      </>
    ),
  },
  {
    id: "oathexchange",
    index: "05",
    title: "Proof-before-payment",
    principle: "The end state is economic: payment follows proof.",
    problem:
      "Autonomous work will not scale if buyers pay for opaque effort and discover failure only after the invoice arrives.",
    solution:
      "OathExchange gates settlement on verifiable completion, so agents earn payment when the work and custody chain can prove themselves.",
    glyph: (
      <>
        <circle cx="12" cy="11" r="7" />
        <path d="M12 7.5v7M14 9c0-1-1-1.6-2-1.6S10 8 10 9s1 1.4 2 1.6 2 .7 2 1.6-1 1.6-2 1.6-2-.6-2-1.6" />
      </>
    ),
  },
];

export default function RoadmapJourney() {
  const journeyRef = useRef<HTMLDivElement>(null);

  // Reveal-on-scroll for any element marked [data-reveal].
  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]"));
    if (!("IntersectionObserver" in window)) {
      // No observer support — just show everything.
      els.forEach((el) => el.classList.add("is-visible"));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("is-visible");
            io.unobserve(e.target); // reveal once, then stop watching
          }
        }
      },
      { rootMargin: "0px 0px -18% 0px", threshold: 0.2 },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  // Drive the spine fill (`--progress`) from how far the journey has scrolled
  // through the viewport. rAF-throttled so it stays smooth.
  useEffect(() => {
    const node = journeyRef.current;
    if (!node) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const rect = node.getBoundingClientRect();
      const vh = window.innerHeight;
      // 0 when the top reaches the viewport middle, 1 when the bottom does.
      const total = rect.height + vh * 0.5;
      const scrolled = Math.min(Math.max(vh * 0.55 - rect.top, 0), total);
      node.style.setProperty("--progress", `${(scrolled / total) * 100}%`);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div className="roadmap">
      {/* ---- Intro ----------------------------------------------------------- */}
      <header className="roadmap-intro" data-reveal>
        <div className="roadmap-kicker">Roadmap</div>
        <h1 className="mt-4 text-4xl font-bold leading-[1.05] tracking-tight text-[#f5f0e8] sm:text-5xl lg:text-6xl">
          From opaque agent work to <span className="text-lime">proof that carries value</span>.
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-muted">
          OathLock is built from first principles: if autonomous work changes the world, it needs a
          chain of custody, evidence, accountability, memory, and finally settlement. The roadmap is
          the journey from unreliable claims to proof-before-payment.
        </p>
        <div className="roadmap-scroll-hint mt-10" aria-hidden>
          <span>Scroll the journey</span>
          <svg viewBox="0 0 12 18" fill="none">
            <rect x="1" y="1" width="10" height="16" rx="5" stroke="currentColor" strokeWidth="1" />
            <circle cx="6" cy="6" r="1.4" fill="currentColor" />
          </svg>
        </div>
      </header>

      {/* ---- The journey ----------------------------------------------------- */}
      <div className="roadmap-journey" ref={journeyRef}>
        {/* The spine: a track + a fill that grows with scroll progress. */}
        <div className="roadmap-spine" aria-hidden>
          <span className="roadmap-spine-fill" />
        </div>

        {PHASES.map((phase, i) => (
          <section
            key={phase.id}
            className={`roadmap-phase ${i % 2 === 0 ? "is-left" : "is-right"}`}
            data-reveal
            style={{ ["--delay" as string]: `${(i % 2) * 60}ms` }}
          >
            {/* Node on the spine */}
            <div className="roadmap-node" aria-hidden>
              <span className="roadmap-node-ring" />
              <span className="roadmap-node-dot" />
            </div>

            {/* Card */}
            <article className="roadmap-card">
              <div className="flex items-center gap-3">
                <span className="roadmap-card-glyph" aria-hidden>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    {phase.glyph}
                  </svg>
                </span>
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-600">
                    Phase {phase.index}
                  </div>
                  <h2 className="mt-0.5 text-lg font-semibold tracking-tight text-zinc-100">
                    {phase.title}
                  </h2>
                </div>
              </div>
              <p className="roadmap-principle">{phase.principle}</p>
              <p className="roadmap-problem">{phase.problem}</p>
              <div className="roadmap-solution">
                <span>OathLock solves it</span>
                <p>{phase.solution}</p>
              </div>
            </article>
          </section>
        ))}
      </div>

      {/* ---- Finale: nodes converge into the OathLock mark ------------------- */}
      <section className="roadmap-finale" data-reveal>
        <div className="roadmap-finale-stage" aria-hidden>
          {/* Five phase nodes fly inward and settle into the real OathLock logo. */}
          {[0, 1, 2, 3, 4].map((n) => (
            <span key={n} className={`roadmap-converge roadmap-converge-${n}`} />
          ))}
          <div className="roadmap-logo-assembly">
            <Image
              src="/oathlock-logo.png"
              alt=""
              width={112}
              height={112}
              className="object-contain"
              aria-hidden
            />
          </div>
        </div>

        <div className="roadmap-finale-reveal">
          <Image
            src="/oathlock-logo.png"
            alt="OathLock"
            width={64}
            height={64}
            className="mx-auto object-contain"
            style={{ width: 64, height: 64 }}
          />
          <div className="mt-4 text-2xl font-semibold tracking-tight text-[#f5f0e8]">OathLock</div>
          <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted">
            The proof travels with the run. The report becomes a rule. The rule becomes settlement.
          </p>
          <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link
              href="/dashboard"
              className="inline-flex items-center justify-center rounded-md bg-lime px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
            >
              Try it on your own trace
            </Link>
            <Link
              href="/report/sample"
              className="inline-flex items-center justify-center rounded-md border border-[#333] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#111]"
            >
              See a sample report
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
