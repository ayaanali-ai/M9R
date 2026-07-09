"use client";

import { useEffect, useState } from "react";
import {
  WALKTHROUGH_OPEN_EVENT,
  WALKTHROUGH_STORAGE_KEY,
  WALKTHROUGH_STEPS,
} from "@/lib/dashboard-walkthrough";

type WalkthroughPersistence = "settings" | "local";

export function WalkthroughTrigger({
  children = "How OathLock works",
  className = "topbar-action",
}: {
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => window.dispatchEvent(new Event(WALKTHROUGH_OPEN_EVENT))}
    >
      {children}
    </button>
  );
}

export default function DashboardWalkthrough({
  initialCompleted,
  persistence,
  reviewerDemo,
}: {
  initialCompleted: boolean;
  persistence: WalkthroughPersistence;
  reviewerDemo: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const step = WALKTHROUGH_STEPS[stepIndex];
  const finalStep = stepIndex === WALKTHROUGH_STEPS.length - 1;

  useEffect(() => {
    const openWalkthrough = () => {
      setStepIndex(0);
      setOpen(true);
    };
    window.addEventListener(WALKTHROUGH_OPEN_EVENT, openWalkthrough);

    let completed = initialCompleted;
    if (persistence === "local") {
      try {
        completed = window.localStorage.getItem(WALKTHROUGH_STORAGE_KEY) === "true";
      } catch {
        completed = false;
      }
    }
    // reviewer_demo accounts always receive the walkthrough on entry, even if
    // another account completed it in the same browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first-entry state is client/storage dependent
    if (reviewerDemo || !completed) setOpen(true);

    return () => window.removeEventListener(WALKTHROUGH_OPEN_EVENT, openWalkthrough);
  }, [initialCompleted, persistence, reviewerDemo]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") void completeAndClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function saveLocalCompletion() {
    try {
      window.localStorage.setItem(WALKTHROUGH_STORAGE_KEY, "true");
    } catch {
      // Storage can be unavailable in hardened/private browser contexts.
    }
  }

  async function completeAndClose() {
    setOpen(false);
    if (persistence === "local" || reviewerDemo) {
      saveLocalCompletion();
      return;
    }

    try {
      const response = await fetch("/api/walkthrough", { method: "PATCH" });
      const body = (await response.json()) as { persistence?: WalkthroughPersistence };
      if (!response.ok || body.persistence !== "settings") saveLocalCompletion();
    } catch {
      saveLocalCompletion();
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex justify-end bg-black/75 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="oathlock-walkthrough-title"
    >
      <section className="flex h-full w-full max-w-[520px] flex-col border-l border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-1)] shadow-2xl">
        <header className="border-b border-[color:var(--ol-border-subtle)] px-6 py-5 sm:px-8">
          <div className="flex items-start justify-between gap-6">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[color:var(--ol-accent)]">
                OathLock walkthrough
              </p>
              <h2
                id="oathlock-walkthrough-title"
                className="mt-2 text-xl font-semibold tracking-[-0.02em] text-zinc-100"
              >
                Rules before the run. Evidence after the run.
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-500">
                Review record before trust.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void completeAndClose()}
              className="rounded border border-[color:var(--ol-border-default)] px-2 py-1 text-xs text-zinc-500 transition hover:text-zinc-200"
              aria-label="Close walkthrough"
            >
              Close
            </button>
          </div>
        </header>

        <div className="flex flex-1 flex-col px-6 py-7 sm:px-8">
          <div className="flex items-center gap-1.5" aria-label={`Step ${stepIndex + 1} of ${WALKTHROUGH_STEPS.length}`}>
            {WALKTHROUGH_STEPS.map((item, index) => (
              <span
                key={item.title}
                className={`h-1 flex-1 rounded-sm ${
                  index <= stepIndex ? "bg-[color:var(--ol-accent)]" : "bg-zinc-800"
                }`}
                aria-hidden
              />
            ))}
          </div>

          <div className="my-auto py-12">
            <p className="font-mono text-[11px] text-zinc-600">
              STEP {String(stepIndex + 1).padStart(2, "0")} / {String(WALKTHROUGH_STEPS.length).padStart(2, "0")}
            </p>
            <h3 className="mt-4 text-2xl font-semibold tracking-[-0.025em] text-zinc-100">
              {step.title}
            </h3>
            <p className="mt-4 max-w-md text-[14px] leading-7 text-zinc-400">
              {step.body}
            </p>

            <div className="mt-8 border-l-2 border-[color:var(--ol-accent)] bg-black/15 px-4 py-3">
              <p className="text-xs leading-relaxed text-zinc-500">
                OathLock records rules, evidence, and review decisions. It does not prove code correctness.
              </p>
            </div>
          </div>

          <footer className="flex items-center justify-between gap-4 border-t border-[color:var(--ol-border-subtle)] pt-5">
            <button
              type="button"
              onClick={() => setStepIndex((current) => Math.max(0, current - 1))}
              disabled={stepIndex === 0}
              className="text-xs font-medium text-zinc-500 transition hover:text-zinc-200 disabled:invisible"
            >
              Previous
            </button>
            {finalStep ? (
              <button
                type="button"
                onClick={() => void completeAndClose()}
                className="rounded-md bg-[color:var(--ol-accent)] px-4 py-2 text-xs font-semibold text-white transition hover:brightness-110"
              >
                Finish walkthrough
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIndex((current) => current + 1)}
                className="rounded-md bg-[color:var(--ol-accent)] px-4 py-2 text-xs font-semibold text-white transition hover:brightness-110"
              >
                Next step
              </button>
            )}
          </footer>
        </div>
      </section>
    </div>
  );
}
