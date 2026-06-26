"use client";

/**
 * DashboardWelcome — a first-run guide for new users (e.g. arriving from X).
 * ----------------------------------------------------------------------------
 * A calm, dismissible banner that orients someone in seconds: a 3-step guide
 * with live progress (driven by real workspace state), a clear "start here"
 * action that points at the quick-upload box just below, and a one-click
 * dismiss. It hides automatically once all steps are done or the user closes it.
 *
 * Progress is computed from props the dashboard already has (hasReports /
 * hasRules), so the checklist reflects what the user has actually accomplished
 * — not a fake tour.
 */

import { useEffect, useState } from "react";

const DISMISS_KEY = "oathlock:dash-welcome-dismissed";

export default function DashboardWelcome({
  hasReports,
  hasRules,
}: {
  hasReports: boolean;
  hasRules: boolean;
}) {
  // Steps complete from real state. Uploading a trace produces a report, so the
  // first two steps light up together; saving a rule completes the loop.
  const steps = [
    {
      title: "Upload a trace",
      body: "Drop a JSON agent run into the box below.",
      done: hasReports,
    },
    {
      title: "Read your Blackbox Report",
      body: "Findings, cost waste, and security signals.",
      done: hasReports,
    },
    {
      title: "Save a prevention rule",
      body: "Turn a recommendation into a lasting guard.",
      done: hasRules,
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const allDone = doneCount === steps.length;

  // Show only after we've confirmed it isn't dismissed (client-only), and never
  // once everything's complete.
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let dismissed = false;
      try {
        dismissed = window.localStorage.getItem(DISMISS_KEY) === "1";
      } catch {
        /* storage disabled — show by default */
      }
      // Defer past a tick so we never set state synchronously during the effect.
      await Promise.resolve();
      if (!cancelled) setVisible(!dismissed && !allDone);
    })();
    return () => {
      cancelled = true;
    };
  }, [allDone]);

  function dismiss() {
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* no-op */
    }
    setVisible(false);
  }

  // Smoothly scroll the quick-upload box into view and nudge attention to it.
  function startHere() {
    const el = document.getElementById("quick-upload");
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("quick-upload-attention");
    window.setTimeout(() => el.classList.remove("quick-upload-attention"), 1600);
  }

  if (!visible) return null;

  return (
    <section className="dash-welcome" aria-label="Getting started">
      <button onClick={dismiss} className="dash-welcome-close" aria-label="Dismiss getting started">
        <svg viewBox="0 0 14 14" fill="none" aria-hidden>
          <path d="m4 4 6 6M10 4l-6 6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      </button>

      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="max-w-md">
          <div className="font-mono text-[10px] uppercase tracking-[1.5px] text-[#d78691]">
            Welcome to OathLock
          </div>
          <h2 className="mt-1.5 text-lg font-semibold tracking-tight text-zinc-100">
            See what your agents actually did — in three steps.
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-500">
            Drop in one run, get a forensic Blackbox Report, and capture the fix as a rule. No
            instrumentation, no setup.
          </p>

          <div className="mt-4 flex items-center gap-3">
            <button onClick={startHere} className="dash-welcome-cta">
              Start with a trace
              <svg className="h-3.5 w-3.5" viewBox="0 0 14 14" fill="none" aria-hidden>
                <path d="M7 3v8m0 0L3.5 7.5M7 11l3.5-3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <span className="text-[11px] text-zinc-600">
              {doneCount} of {steps.length} done
            </span>
          </div>
        </div>

        {/* 3-step checklist with live progress. */}
        <ol className="dash-welcome-steps">
          {steps.map((step, i) => (
            <li key={step.title} className={`dash-welcome-step ${step.done ? "is-done" : ""}`}>
              <span className="dash-welcome-step-mark" aria-hidden>
                {step.done ? (
                  <svg viewBox="0 0 12 12" fill="none">
                    <path d="m2.5 6 2.2 2.2L9.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  i + 1
                )}
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-medium text-zinc-200">{step.title}</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-zinc-600">{step.body}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>

      {/* Slim progress bar across the bottom. */}
      <div className="dash-welcome-track mt-5" aria-hidden>
        <span style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </div>
    </section>
  );
}
