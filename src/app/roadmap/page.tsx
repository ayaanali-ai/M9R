"use client";

/**
 * OathLock — Roadmap
 * ------------------------------------------------------------------------
 * A premium, scroll-animated product story. The page reads as a narrative
 * journey: from the problem (agents act in the dark) to the vision
 * (verifiable autonomy), where five phases finally converge into the
 * OathLock mark.
 *
 * Design notes
 *  - Dark theme reuses the product tokens from globals.css (#0a0a0a base,
 *    accent #8f1d2c, #888 muted, #1a1a1a borders).
 *  - A central glowing "spine" fills as you scroll. Fill height is driven by
 *    requestAnimationFrame reading the timeline's position in the viewport —
 *    cheap, smooth, and decoupled from React re-renders.
 *  - Phase cards alternate left/right and reveal on intersection. Their spine
 *    node lights up once the fill passes it.
 *  - The finale converges five scattered nodes into the real OathLock logo
 *    (drawn as inline SVG so it can animate, transparent background).
 *  - Background life: a quiet grid + slow-drifting micro-dots. Subtle, never
 *    a generic radial glow.
 *
 * All animation CSS is scoped to this file via a <style> tag with `rm-`
 * prefixed classes so nothing leaks into the global sheet.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

/* -------------------------------------------------------------------------- */
/* Phase data — a first-principles draft of the OathLock journey              */
/* -------------------------------------------------------------------------- */

type Phase = {
  id: string;
  tag: string;
  title: string;
  body: string;
  icon: React.ReactNode;
};

const PHASES: Phase[] = [
  {
    id: "01",
    tag: "The starting point",
    title: "Agents act in the dark",
    body: "Autonomous agents spend budget, reach for premium models, and touch data nobody approved — with no record you can point at. The journey begins by refusing to accept that opacity.",
    icon: <IconEyeOff />,
  },
  {
    id: "02",
    tag: "Capture",
    title: "Every run becomes evidence",
    body: "Ingest the traces you already have — LangSmith, Langfuse, OpenTelemetry, or raw JSON — and normalize them into one faithful timeline. Nothing inferred, nothing lost.",
    icon: <IconCapture />,
  },
  {
    id: "03",
    tag: "Illuminate",
    title: "The Blackbox Report",
    body: "A run turns into a forensic report: what the agent did, what it cost, and where it drifted. The story of an execution, told in full and readable at a glance.",
    icon: <IconReport />,
  },
  {
    id: "04",
    tag: "Detect & enforce",
    title: "Leaks named, rules that persist",
    body: "Retry loops, repeated context, and silent overspend get named — then captured as durable rules so the same failure never repeats. Lessons become guardrails.",
    icon: <IconShield />,
  },
  {
    id: "05",
    tag: "The vision",
    title: "Verifiable autonomy",
    body: "An unbroken chain of custody from prompt to outcome. Agents you can trust because you can prove what they did. Accountability becomes the default, not an afterthought.",
    icon: <IconVerify />,
  },
];

/* -------------------------------------------------------------------------- */
/* Page                                                                       */
/* -------------------------------------------------------------------------- */

export default function RoadmapPage() {
  return (
    <>
      <ScopedStyles />
      <Nav />

      {/* Quiet living background: grid + drifting micro-dots, fixed behind all. */}
      <Backdrop />

      <main className="relative">
        <Hero />
        <Timeline />
        <Finale />
      </main>

      <Footer />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Hero                                                                       */
/* -------------------------------------------------------------------------- */

function Hero() {
  return (
    <section className="relative px-6 pb-10 pt-36 text-center">
      <div className="mx-auto max-w-3xl">
        <div className="rm-fade mb-5 inline-flex border border-[#24201f] bg-[#0d0d0d]/70 px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-muted">
          The OathLock roadmap
        </div>
        <h1 className="rm-fade rm-d1 text-4xl font-bold leading-[1.05] tracking-tight text-[#f5f0e8] sm:text-6xl">
          From opacity to proof.
        </h1>
        <p className="rm-fade rm-d2 mx-auto mt-6 max-w-xl text-base leading-relaxed text-muted sm:text-lg">
          A vision for accountable AI agents — built in five movements, each
          one earning the next, until autonomy is something you can verify.
        </p>
        <div className="rm-fade rm-d3 mt-10 flex flex-col items-center gap-1 text-muted">
          <span className="font-mono text-[11px] uppercase tracking-wider">
            Scroll to begin
          </span>
          <span className="rm-scroll-cue" aria-hidden />
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Timeline — spine + phase cards                                             */
/* -------------------------------------------------------------------------- */

function Timeline() {
  const trackRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  // 0..1 scroll progress through the timeline, used to light up nodes.
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let raf = 0;

    const update = () => {
      raf = 0;
      const el = trackRef.current;
      const fill = fillRef.current;
      if (!el || !fill) return;

      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight;
      // Begin filling when the track's top reaches the viewport middle, finish
      // as its bottom passes the middle. Clamped to [0,1].
      const start = vh * 0.5;
      const total = rect.height;
      const passed = start - rect.top;
      const p = Math.max(0, Math.min(1, passed / total));

      fill.style.height = `${p * 100}%`;
      setProgress(p);
    };

    const onScroll = () => {
      // Coalesce scroll/resize bursts into a single rAF-paced layout write.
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
    <section className="relative px-6 py-16">
      <div ref={trackRef} className="relative mx-auto max-w-5xl">
        {/* The spine. Centered on desktop, pinned left on mobile. */}
        <div className="rm-spine" aria-hidden>
          <div className="rm-spine-rail" />
          <div ref={fillRef} className="rm-spine-fill" />
        </div>

        <ol className="relative space-y-20 sm:space-y-28">
          {PHASES.map((phase, i) => {
            // A node is "lit" once the fill has scrolled past its row center.
            const nodeAt = (i + 0.5) / PHASES.length;
            const lit = progress >= nodeAt - 0.04;
            return (
              <PhaseRow
                key={phase.id}
                phase={phase}
                side={i % 2 === 0 ? "left" : "right"}
                lit={lit}
              />
            );
          })}
        </ol>
      </div>
    </section>
  );
}

function PhaseRow({
  phase,
  side,
  lit,
}: {
  phase: Phase;
  side: "left" | "right";
  lit: boolean;
}) {
  const rowRef = useRef<HTMLLIElement>(null);
  const [shown, setShown] = useState(false);

  // Reveal the card once it enters the viewport (one-shot).
  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.35, rootMargin: "0px 0px -10% 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <li ref={rowRef} className="rm-row">
      {/* Spine node — pulses, then locks lit as the fill passes. */}
      <span
        className={`rm-node ${lit ? "rm-node-lit" : ""}`}
        aria-hidden
      />

      {/* Card. Grid keeps it on one side of the spine on desktop. */}
      <div
        className={`rm-card-wrap rm-${side} ${
          shown ? "rm-in" : ""
        } rm-from-${side}`}
      >
        <article className="rm-card">
          <div className="rm-card-head">
            <span className="rm-icon">{phase.icon}</span>
            <span className="font-mono text-[11px] uppercase tracking-wider text-lime">
              Phase {phase.id} · {phase.tag}
            </span>
          </div>
          <h3 className="mt-3 text-xl font-semibold tracking-tight text-[#f5f0e8] sm:text-2xl">
            {phase.title}
          </h3>
          <p className="mt-3 text-sm leading-relaxed text-muted sm:text-[15px]">
            {phase.body}
          </p>
        </article>
      </div>
    </li>
  );
}

/* -------------------------------------------------------------------------- */
/* Finale — five nodes converge into the OathLock mark                        */
/* -------------------------------------------------------------------------- */

function Finale() {
  const ref = useRef<HTMLDivElement>(null);
  const [converged, setConverged] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => entry.isIntersecting && setConverged(true),
      { threshold: 0.5 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Scatter offsets for the five converging nodes (px from center).
  const scatter = [
    { x: -150, y: -90 },
    { x: 140, y: -70 },
    { x: -120, y: 80 },
    { x: 160, y: 70 },
    { x: 0, y: -130 },
  ];

  return (
    <section
      ref={ref}
      className="relative px-6 pb-40 pt-10 text-center"
    >
      <div
        className={`rm-stage mx-auto ${converged ? "rm-converged" : ""}`}
      >
        {/* Converging nodes — fly inward, then fade as the mark resolves. */}
        {scatter.map((s, i) => (
          <span
            key={i}
            className="rm-fly"
            style={
              {
                "--sx": `${s.x}px`,
                "--sy": `${s.y}px`,
                "--fd": `${i * 90}ms`,
              } as React.CSSProperties
            }
            aria-hidden
          />
        ))}

        {/* The real OathLock mark, drawn inline (transparent background). */}
        <OathLockMark className="rm-mark" />
      </div>

      <p className="rm-finale-copy mt-12 text-2xl font-semibold tracking-tight text-[#f5f0e8] sm:text-3xl">
        Accountability, by design.
      </p>
      <p className="rm-finale-copy rm-d1 mx-auto mt-4 max-w-md text-sm leading-relaxed text-muted">
        Five movements, one mark. The journey ends where trust begins —
        agents you can verify.
      </p>

      <div className="rm-finale-copy rm-d2 mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
        <Link
          href="/traces/upload"
          className="inline-flex items-center justify-center rounded-md bg-lime px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
        >
          Upload a trace
        </Link>
        <Link
          href="/report/sample"
          className="inline-flex items-center justify-center rounded-md border border-[#333] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#111]"
        >
          See a sample report
        </Link>
      </div>
    </section>
  );
}

/**
 * OathLock logo, reconstructed as inline SVG: an octagonal split "O" — two
 * facing brackets — with the signature red seam down the centre. Drawn so the
 * finale can fade/scale it in over a transparent background.
 */
function OathLockMark({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 140"
      className={className}
      role="img"
      aria-label="OathLock"
    >
      {/* Left bracket */}
      <path
        className="rm-bracket"
        d="M60 6 H30 L6 32 V108 L30 134 H60 V112 H42 L24 96 V44 L42 28 H60 Z"
        fill="#f5f0e8"
      />
      {/* Right bracket (mirror of the left across x=60) */}
      <path
        className="rm-bracket"
        d="M60 6 H90 L114 32 V108 L90 134 H60 V112 H78 L96 96 V44 L78 28 H60 Z"
        fill="#f5f0e8"
      />
      {/* Red seam */}
      <rect className="rm-seam" x="57" y="46" width="6" height="48" rx="2" fill="#8f1d2c" />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Backdrop — quiet grid + slow-drifting micro-dots                           */
/* -------------------------------------------------------------------------- */

function Backdrop() {
  // A small, stable set of dots. Positions/durations are deterministic so the
  // server and client render identically (no hydration mismatch).
  const dots = Array.from({ length: 18 }, (_, i) => ({
    left: `${(i * 53) % 100}%`,
    top: `${(i * 31 + 7) % 100}%`,
    delay: `${(i % 6) * 1.7}s`,
    duration: `${22 + (i % 5) * 6}s`,
    size: i % 3 === 0 ? 2 : 1,
  }));

  return (
    <div className="rm-backdrop" aria-hidden>
      <div className="rm-grid" />
      <div className="rm-dots">
        {dots.map((d, i) => (
          <span
            key={i}
            className="rm-dot"
            style={
              {
                left: d.left,
                top: d.top,
                width: d.size,
                height: d.size,
                animationDelay: d.delay,
                animationDuration: d.duration,
              } as React.CSSProperties
            }
          />
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Icons — small, line-weight, on-brand                                       */
/* -------------------------------------------------------------------------- */

function IconEyeOff() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c7 0 10 8 10 8a18 18 0 0 1-2.16 3.19M6.6 6.6A18 18 0 0 0 2 12s3 8 10 8a9.3 9.3 0 0 0 5.4-1.6" />
      <path d="M14.12 14.12A3 3 0 1 1 9.88 9.88" />
      <path d="M3 3l18 18" />
    </svg>
  );
}
function IconCapture() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" />
      <path d="M7 12h10M9 9h6M9 15h6" />
    </svg>
  );
}
function IconReport() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
      <path d="M14 3v6h6M8 13h8M8 17h5" />
    </svg>
  );
}
function IconShield() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}
function IconVerify() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12l2.5 2.5L16 9" />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Scoped styles                                                              */
/* -------------------------------------------------------------------------- */

function ScopedStyles() {
  return (
    <style>{`
      /* ---- Background: grid + drifting dots ---- */
      .rm-backdrop {
        position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden;
      }
      .rm-grid {
        position: absolute; inset: -2px;
        background-image:
          linear-gradient(to right, rgba(255,255,255,0.025) 1px, transparent 1px),
          linear-gradient(to bottom, rgba(255,255,255,0.025) 1px, transparent 1px);
        background-size: 64px 64px;
        /* Fade the grid toward the edges so it reads as atmosphere, not a table. */
        -webkit-mask-image: radial-gradient(ellipse 80% 70% at 50% 40%, #000 30%, transparent 100%);
        mask-image: radial-gradient(ellipse 80% 70% at 50% 40%, #000 30%, transparent 100%);
      }
      .rm-dots { position: absolute; inset: 0; }
      .rm-dot {
        position: absolute; border-radius: 9999px;
        background: rgba(245,240,232,0.35);
        box-shadow: 0 0 6px rgba(245,240,232,0.15);
        animation-name: rm-drift; animation-timing-function: ease-in-out;
        animation-iteration-count: infinite; will-change: transform, opacity;
      }
      @keyframes rm-drift {
        0%   { transform: translateY(0) translateX(0); opacity: 0; }
        15%  { opacity: 0.7; }
        50%  { transform: translateY(-34px) translateX(10px); opacity: 0.5; }
        85%  { opacity: 0.6; }
        100% { transform: translateY(-70px) translateX(-6px); opacity: 0; }
      }

      /* ---- Hero intro ---- */
      .rm-fade { opacity: 0; transform: translateY(14px); animation: rm-rise 0.9s var(--ease-out-ui, cubic-bezier(0.23,1,0.32,1)) forwards; }
      .rm-d1 { animation-delay: 0.12s; } .rm-d2 { animation-delay: 0.24s; } .rm-d3 { animation-delay: 0.36s; }
      @keyframes rm-rise { to { opacity: 1; transform: translateY(0); } }

      .rm-scroll-cue {
        width: 1px; height: 46px; margin-top: 4px;
        background: linear-gradient(to bottom, #8f1d2c, transparent);
        position: relative;
      }
      .rm-scroll-cue::after {
        content: ""; position: absolute; left: -2px; top: 0;
        width: 5px; height: 5px; border-radius: 9999px; background: #8f1d2c;
        box-shadow: 0 0 10px #8f1d2c;
        animation: rm-cue 2.2s ease-in-out infinite;
      }
      @keyframes rm-cue { 0% { top: 0; opacity: 0; } 25% { opacity: 1; } 100% { top: 42px; opacity: 0; } }

      /* ---- Spine ---- */
      .rm-spine {
        position: absolute; top: 0; bottom: 0; width: 2px;
        left: 18px;
      }
      @media (min-width: 640px) { .rm-spine { left: 50%; transform: translateX(-50%); } }
      .rm-spine-rail {
        position: absolute; inset: 0; border-radius: 2px;
        background: linear-gradient(to bottom, transparent, #1f1a1a 8%, #1f1a1a 92%, transparent);
      }
      .rm-spine-fill {
        position: absolute; top: 0; left: 0; right: 0; height: 0;
        border-radius: 2px;
        background: linear-gradient(to bottom, #8f1d2c, #d4445a);
        box-shadow: 0 0 14px rgba(143,29,44,0.65), 0 0 30px rgba(143,29,44,0.35);
        will-change: height;
      }
      /* The bright comet at the leading edge of the fill. */
      .rm-spine-fill::after {
        content: ""; position: absolute; left: 50%; bottom: -3px;
        width: 9px; height: 9px; transform: translateX(-50%); border-radius: 9999px;
        background: #ff6b7e; box-shadow: 0 0 12px #ff6b7e, 0 0 24px rgba(143,29,44,0.7);
      }

      /* ---- Rows + nodes ---- */
      .rm-row { position: relative; }
      .rm-node {
        position: absolute; top: 6px; left: 18px;
        width: 14px; height: 14px; margin-left: -7px; margin-top: -1px;
        border-radius: 9999px; background: #0a0a0a;
        border: 2px solid #2a2a2a; z-index: 2;
        transition: border-color 0.5s ease, box-shadow 0.5s ease, background 0.5s ease;
      }
      @media (min-width: 640px) { .rm-node { left: 50%; } }
      .rm-node::before {
        content: ""; position: absolute; inset: -6px; border-radius: 9999px;
        border: 1px solid rgba(143,29,44,0.4); opacity: 0;
        animation: rm-pulse 2.8s ease-out infinite;
      }
      @keyframes rm-pulse { 0% { transform: scale(0.6); opacity: 0.7; } 100% { transform: scale(1.6); opacity: 0; } }
      .rm-node-lit {
        background: #8f1d2c; border-color: #ff6b7e;
        box-shadow: 0 0 12px rgba(143,29,44,0.8), 0 0 22px rgba(143,29,44,0.4);
      }

      /* ---- Cards ---- */
      .rm-card-wrap {
        padding-left: 46px;
        opacity: 0; transition: opacity 0.7s ease, transform 0.7s var(--ease-out-ui, cubic-bezier(0.23,1,0.32,1));
      }
      .rm-from-left  { transform: translateX(-26px); }
      .rm-from-right { transform: translateX(26px); }
      .rm-card-wrap.rm-in { opacity: 1; transform: translateX(0); }

      @media (min-width: 640px) {
        .rm-card-wrap { width: 50%; padding-left: 0; }
        .rm-left  { margin-right: 50%; padding-right: 48px; text-align: right; }
        .rm-right { margin-left: 50%;  padding-left: 48px; }
        .rm-left .rm-card-head { flex-direction: row-reverse; }
      }

      .rm-card {
        position: relative;
        border: 1px solid #1a1a1a; border-radius: 14px;
        background: linear-gradient(180deg, rgba(17,17,17,0.92), rgba(10,10,10,0.92));
        padding: 22px 22px 24px;
        backdrop-filter: blur(2px);
        transition: border-color 0.4s ease, transform 0.4s ease;
      }
      .rm-card:hover { border-color: #3a2a2d; transform: translateY(-3px); }
      .rm-card-head { display: flex; align-items: center; gap: 10px; }
      .rm-icon {
        display: inline-flex; align-items: center; justify-content: center;
        width: 34px; height: 34px; flex: none;
        border-radius: 9px; color: #d4445a;
        border: 1px solid rgba(143,29,44,0.35);
        background: radial-gradient(circle at 30% 25%, rgba(143,29,44,0.25), rgba(143,29,44,0.05));
      }
      .rm-icon svg { width: 18px; height: 18px; }

      /* ---- Finale ---- */
      .rm-stage {
        position: relative; width: 120px; height: 150px;
        display: flex; align-items: center; justify-content: center;
      }
      .rm-mark {
        width: 96px; height: auto;
        opacity: 0; transform: scale(0.7);
        transition: opacity 1s ease 0.35s, transform 1.1s var(--ease-out-ui, cubic-bezier(0.23,1,0.32,1)) 0.35s;
        filter: drop-shadow(0 0 22px rgba(143,29,44,0.35));
      }
      .rm-converged .rm-mark { opacity: 1; transform: scale(1); }
      .rm-bracket { opacity: 0.96; }
      .rm-seam { transform-box: fill-box; transform-origin: center; }
      .rm-converged .rm-seam { animation: rm-seam 1.4s ease 0.6s both; }
      @keyframes rm-seam { 0% { transform: scaleY(0); opacity: 0; } 60% { opacity: 1; } 100% { transform: scaleY(1); opacity: 1; } }

      /* Five nodes that start scattered and fly into the centre. */
      .rm-fly {
        position: absolute; left: 50%; top: 50%;
        width: 12px; height: 12px; margin: -6px 0 0 -6px; border-radius: 9999px;
        background: #d4445a; box-shadow: 0 0 12px rgba(143,29,44,0.8);
        transform: translate(var(--sx), var(--sy)); opacity: 0;
      }
      .rm-converged .rm-fly {
        animation: rm-fly-in 1s var(--ease-in-out-ui, cubic-bezier(0.77,0,0.175,1)) var(--fd) forwards;
      }
      @keyframes rm-fly-in {
        0%   { transform: translate(var(--sx), var(--sy)); opacity: 0; }
        25%  { opacity: 1; }
        80%  { transform: translate(0, 0); opacity: 1; }
        100% { transform: translate(0, 0) scale(0.2); opacity: 0; }
      }

      .rm-finale-copy { opacity: 0; transform: translateY(12px); animation: rm-rise 0.9s var(--ease-out-ui, cubic-bezier(0.23,1,0.32,1)) 0.9s forwards; }
      .rm-finale-copy.rm-d1 { animation-delay: 1.05s; }
      .rm-finale-copy.rm-d2 { animation-delay: 1.2s; }

      /* ---- Respect reduced-motion ---- */
      @media (prefers-reduced-motion: reduce) {
        .rm-fade, .rm-finale-copy, .rm-card-wrap, .rm-mark { opacity: 1 !important; transform: none !important; animation: none !important; }
        .rm-dot, .rm-node::before, .rm-scroll-cue::after, .rm-fly { animation: none !important; }
        .rm-fly { opacity: 0 !important; }
        .rm-mark { transform: scale(1) !important; }
      }
    `}</style>
  );
}
