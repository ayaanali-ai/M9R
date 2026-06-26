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
  tag: string;
  body: string;
  glyph: React.ReactNode;
};

const PHASES: Phase[] = [
  {
    id: "custody",
    index: "01",
    title: "Broken chain of custody",
    tag: "Where we are",
    body: "An agent run is a black box. Logs scatter, evidence is unverifiable, and no one can prove what the agent actually did — or who's accountable when it goes wrong.",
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
    tag: "The foundation",
    body: "Every step earns a signed, tamper-evident receipt. Token usage, model identity, tool calls — claims become checkable facts instead of assertions you have to take on faith.",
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
    tag: "The Blackbox Report",
    body: "Findings labeled Observed, Correlated, or Unprovable — accountability that runs on evidence, never trust. If the trace can't support a claim, OathLock says so plainly.",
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
    tag: "Persistent rules",
    body: "Each finding becomes a durable rule that guards the next run. Waste caught once is prevented forever — the system compounds, getting cheaper and safer over time.",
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
    tag: "OathExchange",
    body: "Settlement gated on proof. Autonomous work gets paid only when it's cryptographically verified. Accountability stops being a dashboard and becomes economic.",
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
        <div className="font-mono text-[11px] uppercase tracking-[0.22em] text-lime">Roadmap</div>
        <h1 className="mt-4 text-4xl font-bold leading-[1.05] tracking-tight text-[#f5f0e8] sm:text-5xl lg:text-6xl">
          From black box to <span className="text-lime">verifiable proof</span>.
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-muted">
          OathLock is built on one idea: autonomous work should carry its own proof. Here&apos;s the
          path — from today&apos;s broken chain of custody to an economy where agents are paid only
          when the work is verified.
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
                    {phase.index} · {phase.tag}
                  </div>
                  <h2 className="mt-0.5 text-lg font-semibold tracking-tight text-zinc-100">
                    {phase.title}
                  </h2>
                </div>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-muted">{phase.body}</p>
            </article>
          </section>
        ))}
      </div>

      {/* ---- Finale: nodes converge into the OathLock mark ------------------- */}
      <section className="roadmap-finale" data-reveal>
        <div className="roadmap-finale-stage" aria-hidden>
          {/* The lock shield draws itself in. */}
          <svg className="roadmap-lock" viewBox="0 0 120 140" fill="none">
            <path
              className="roadmap-lock-shield"
              d="M60 8 18 24v44c0 32 22 52 42 60 20-8 42-28 42-60V24L60 8Z"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <rect className="roadmap-lock-body" x="42" y="64" width="36" height="30" rx="5" stroke="currentColor" strokeWidth="2" />
            <path className="roadmap-lock-shackle" d="M49 64v-7a11 11 0 0 1 22 0v7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <circle className="roadmap-lock-keyhole" cx="60" cy="77" r="3.5" stroke="currentColor" strokeWidth="2" />
          </svg>

          {/* Five nodes (one per phase) fly inward to "assemble" the mark. */}
          {[0, 1, 2, 3, 4].map((n) => (
            <span key={n} className={`roadmap-converge roadmap-converge-${n}`} />
          ))}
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
            Minimal, verifiable accountability for autonomous work. The proof travels with the run.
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
