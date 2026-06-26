"use client";

/**
 * Onboarding — OathLock
 *
 * A lightweight, dismissible welcome shown to first-time visitors on the
 * homepage. Goals: explain the core loop in a few steps, show what a Blackbox
 * Report looks like, and point at uploading a first trace — without feeling
 * like a long tutorial.
 *
 * State: a single localStorage flag (`oathlock-onboarded`) gates it. Closing
 * (any path) sets the flag so it won't reappear. No backend.
 */

import React, { useEffect, useState } from "react";
import Link from "next/link";

const FLAG = "oathlock-onboarded";

const steps = [
  { n: "1", title: "Upload a trace", body: "Drop in one agent run as JSON — no instrumentation." },
  { n: "2", title: "Get a Blackbox Report", body: "Findings, evidence levels, and recommendations." },
  { n: "3", title: "Create rules", body: "Turn a recommendation into a persistent rule." },
  { n: "4", title: "Improve over time", body: "Rules catch the same waste on future runs." },
];

export default function Onboarding() {
  // Default closed; reveal only after we confirm the flag is unset (client-only).
  const [open, setOpen] = useState(false);

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reading first-visit flag from localStorage on mount
      if (!window.localStorage.getItem(FLAG)) setOpen(true);
    } catch {
      /* storage disabled — just don't show it */
    }
  }, []);

  function dismiss() {
    try {
      window.localStorage.setItem(FLAG, "1");
    } catch {
      /* no-op */
    }
    setOpen(false);
  }

  // Allow Escape to close.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={dismiss}
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to OathLock"
    >
      {/* Stop backdrop clicks from closing when interacting with the panel. */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[#222] bg-[#0d0d0d] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#1a1a1a] px-6 py-5">
          <div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-lime">
              Welcome to OathLock
            </div>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">
              See what your AI agents actually did.
            </h2>
            <p className="mt-1 text-sm text-zinc-400">
              Turn one agent run into a forensic report, then make the next run cheaper and safer.
            </p>
          </div>
          <button
            onClick={dismiss}
            aria-label="Close"
            className="shrink-0 rounded p-1 text-zinc-500 hover:text-zinc-200"
          >
            ✕
          </button>
        </div>

        <div className="grid gap-6 px-6 py-6 sm:grid-cols-2">
          {/* The core loop */}
          <div>
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-[1px] text-zinc-500">
              The loop
            </div>
            <ol className="space-y-3">
              {steps.map((s) => (
                <li key={s.n} className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-lime/40 bg-lime/5 font-mono text-xs font-bold text-lime">
                    {s.n}
                  </span>
                  <div>
                    <div className="text-sm font-medium text-zinc-100">{s.title}</div>
                    <div className="text-xs text-zinc-500">{s.body}</div>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          {/* A tiny, static example of a Blackbox Report */}
          <div>
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-[1px] text-zinc-500">
              Example report
            </div>
            <DemoReport />
          </div>
        </div>

        {/* Footer CTAs */}
        <div className="flex flex-col gap-3 border-t border-[#1a1a1a] px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
          <button onClick={dismiss} className="text-sm text-zinc-500 hover:text-zinc-300">
            I&apos;ll explore on my own
          </button>
          <Link
            href="/dashboard#quick-upload"
            onClick={dismiss}
            className="inline-flex items-center justify-center rounded-lg bg-lime px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#64131f]"
          >
            Upload your first trace →
          </Link>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Static demo report — purely illustrative, clearly a sample.                */
/* -------------------------------------------------------------------------- */

function DemoReport() {
  return (
    <div className="rounded-xl border border-[#222] bg-[#111] p-4">
      <div className="flex items-center gap-2">
        <span className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
          medium risk
        </span>
        <span className="font-mono text-[10px] text-zinc-600">sample</span>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-zinc-300">
        2 findings — repeated context and a retry spiral. Cost waste not measurable (no usage
        metadata).
      </p>
      <div className="mt-3 space-y-2">
        <DemoFinding title="Repeated file reads" level="Observed" dot="bg-blue-400" sev="medium" />
        <DemoFinding title="Retry spiral" level="Correlated" dot="bg-emerald-400" sev="high" />
      </div>
    </div>
  );
}

function DemoFinding({
  title,
  level,
  dot,
  sev,
}: {
  title: string;
  level: string;
  dot: string;
  sev: "medium" | "high";
}) {
  const sevChip =
    sev === "high"
      ? "border-red-500/30 bg-red-500/10 text-red-300"
      : "border-amber-500/30 bg-amber-500/10 text-amber-300";
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-[#222] bg-[#0a0a0a] px-3 py-2">
      <span className="text-xs text-zinc-200">{title}</span>
      <span className="flex items-center gap-1.5">
        <span className="inline-flex items-center gap-1 rounded border border-[#2a2a2a] px-1.5 py-0.5 text-[10px] text-zinc-400">
          <span className={`h-1.5 w-1.5 rounded-full ${dot}`} /> {level}
        </span>
        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${sevChip}`}>{sev}</span>
      </span>
    </div>
  );
}
