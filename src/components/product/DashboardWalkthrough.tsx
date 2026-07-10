"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  WALKTHROUGH_DEMO_ACTION_EVENT,
  WALKTHROUGH_OPEN_EVENT,
  WALKTHROUGH_PROGRESS_EVENT,
  WALKTHROUGH_STORAGE_KEY,
  WALKTHROUGH_STEPS,
  advanceWalkthroughStep,
  applyWalkthroughAction,
  createWalkthroughProgress,
  shouldAutoStartWalkthrough,
  type DemoDecision,
  type WalkthroughActionId,
  type WalkthroughMode,
  type WalkthroughProgress,
} from "@/lib/dashboard-walkthrough";

type WalkthroughPersistence = "settings" | "local";
type DemoActionDetail = { actionId: WalkthroughActionId; decision?: DemoDecision };
type TargetPosition = { top: number; left: number; width?: number; bottom?: number };

export function WalkthroughTrigger({
  children = "How OathLock works",
  className = "topbar-action",
  mode = "reopened",
  tour,
}: {
  children?: React.ReactNode;
  className?: string;
  mode?: WalkthroughMode;
  tour?: string;
}) {
  return (
    <button
      type="button"
      data-tour={tour}
      className={className}
      onClick={() => window.dispatchEvent(new CustomEvent(WALKTHROUGH_OPEN_EVENT, { detail: { mode } }))}
    >
      {children}
    </button>
  );
}

function targetFor(selector: string) {
  return (
    document.querySelector<HTMLElement>(`[data-tour="${selector}"]`) ??
    document.querySelector<HTMLElement>("[data-tour=\"demo-workspace\"]") ??
    document.getElementById("workspace-content")
  );
}

function tooltipPosition(target: HTMLElement): TargetPosition {
  const rect = target.getBoundingClientRect();
  if (window.innerWidth < 700) return { left: 16, bottom: 16, width: window.innerWidth - 32, top: 0 };
  const width = Math.min(480, window.innerWidth - 32);
  const top = rect.bottom + 18 + 250 < window.innerHeight ? rect.bottom + 18 : Math.max(16, rect.top - 270);
  const left = Math.max(16, Math.min(rect.left, window.innerWidth - width - 16));
  return { top, left, width };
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
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<WalkthroughMode>("first_time");
  const [progress, setProgress] = useState<WalkthroughProgress>(createWalkthroughProgress);
  const [position, setPosition] = useState<TargetPosition>({ top: 16, left: 16, width: 480 });
  const step = progress.complete ? null : WALKTHROUGH_STEPS[progress.stepIndex];

  useEffect(() => {
    let cancelled = false;
    const openWalkthrough = (event: Event) => {
      const requestedMode = (event as CustomEvent<{ mode?: WalkthroughMode }>).detail?.mode ?? "reopened";
      setMode(requestedMode);
      setProgress(createWalkthroughProgress());
      setOpen(true);
    };
    window.addEventListener(WALKTHROUGH_OPEN_EVENT, openWalkthrough);

    let completed = initialCompleted;
    if (persistence === "local") {
      try { completed = window.localStorage.getItem(WALKTHROUGH_STORAGE_KEY) === "true"; } catch { completed = false; }
    }
    if (shouldAutoStartWalkthrough(completed)) {
      queueMicrotask(() => {
        if (!cancelled) {
          setMode("first_time");
          setProgress(createWalkthroughProgress());
          setOpen(true);
        }
      });
    }
    return () => { cancelled = true; window.removeEventListener(WALKTHROUGH_OPEN_EVENT, openWalkthrough); };
  }, [initialCompleted, persistence]);

  useEffect(() => {
    const handleDemoAction = (event: Event) => {
      if (!open) return;
      const detail = (event as CustomEvent<DemoActionDetail>).detail;
      if (detail?.actionId) setProgress((current) => applyWalkthroughAction(current, detail.actionId, detail.decision));
    };
    window.addEventListener(WALKTHROUGH_DEMO_ACTION_EVENT, handleDemoAction);
    return () => window.removeEventListener(WALKTHROUGH_DEMO_ACTION_EVENT, handleDemoAction);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !step) return;
    let frame = 0;
    let attempts = 0;
    let target: HTMLElement | null = null;
    const clearActive = () => document.querySelectorAll(".walkthrough-target-active").forEach((element) => element.classList.remove("walkthrough-target-active"));
    const place = () => {
      target = targetFor(step.target);
      if (!target && attempts++ < 8) { frame = window.requestAnimationFrame(place); return; }
      if (!target) return;
      clearActive();
      target.classList.add("walkthrough-target-active");
      target.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      window.setTimeout(() => target && setPosition(tooltipPosition(target)), 180);
      if (!document.querySelector(`[data-tour="${step.target}"]`) && process.env.NODE_ENV === "development") {
        console.warn(`OathLock walkthrough target missing: ${step.target}`);
      }
    };
    place();
    const update = () => target && setPosition(tooltipPosition(target));
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      clearActive();
    };
  }, [open, step]);

  useEffect(() => {
    if (!open) return;
    window.dispatchEvent(new CustomEvent(WALKTHROUGH_PROGRESS_EVENT, { detail: progress }));
  }, [open, progress]);

  useEffect(() => {
    if (!open || mode !== "reopened") return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, open]);

  function saveLocalCompletion() {
    try { window.localStorage.setItem(WALKTHROUGH_STORAGE_KEY, "true"); } catch { /* Hardened browsers can block storage. */ }
  }

  async function persistCompletion() {
    if (persistence === "local" || reviewerDemo) return saveLocalCompletion();
    try {
      const response = await fetch("/api/walkthrough", { method: "PATCH" });
      const body = (await response.json()) as { persistence?: WalkthroughPersistence };
      if (!response.ok || body.persistence !== "settings") saveLocalCompletion();
    } catch { saveLocalCompletion(); }
  }

  async function finishWalkthrough() {
    await persistCompletion();
    setOpen(false);
    router.push("/dashboard/agents");
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[120]" role="dialog" aria-modal="true" aria-labelledby="oathlock-walkthrough-title">
      <div className="absolute inset-0 bg-black/75 backdrop-blur-[2px]" aria-hidden />
      {progress.complete ? (
        <section className="absolute left-1/2 top-1/2 z-[140] w-[min(500px,calc(100%-32px))] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-1)] p-7 shadow-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--ol-accent)]">Walkthrough complete</p>
          <h2 id="oathlock-walkthrough-title" className="mt-3 text-2xl font-semibold text-zinc-100">Demo flow complete</h2>
          <p className="mt-4 text-base leading-7 text-zinc-300">You completed the OathLock demo flow: rules, controlled run, evidence, Run Passport, comparison, and review decision.</p>
          <button type="button" onClick={() => void finishWalkthrough()} className="mt-7 w-full rounded-md bg-[color:var(--ol-accent)] px-4 py-3 text-base font-semibold text-white">Go to Dashboard</button>
        </section>
      ) : step ? (
        <section
          className="fixed z-[140] rounded-lg border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-1)] p-6 shadow-2xl"
          style={position.bottom ? { left: position.left, right: 16, bottom: position.bottom } : { top: position.top, left: position.left, width: position.width }}
        >
          <div className="flex items-start justify-between gap-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--ol-accent)]">Guided walkthrough · {progress.stepIndex + 1} / {WALKTHROUGH_STEPS.length}</p>
              <h2 id="oathlock-walkthrough-title" className="mt-2 text-2xl font-semibold tracking-tight text-zinc-100">{step.title}</h2>
            </div>
            {mode === "reopened" && <button type="button" onClick={() => setOpen(false)} className="shrink-0 rounded border border-[color:var(--ol-border-default)] px-3 py-2 text-sm text-zinc-300" aria-label="Close walkthrough">Close</button>}
          </div>
          <p className="mt-4 text-base leading-7 text-zinc-300">{step.body}</p>
          {step.kind === "navigation" && <p className="mt-5 rounded-md border border-[color:var(--ol-border-subtle)] bg-black/15 px-4 py-3 text-sm leading-6 text-zinc-400">Use the highlighted dashboard tab to continue.</p>}
          {step.kind === "content" && <button type="button" onClick={() => setProgress((current) => advanceWalkthroughStep(current))} className="mt-6 w-full rounded-md bg-[color:var(--ol-accent)] px-4 py-3 text-base font-semibold text-white">Next</button>}
          {step.kind === "decision" && <div className="mt-5 rounded-md border border-[color:var(--ol-border-subtle)] bg-black/15 px-4 py-3 text-sm leading-6 text-zinc-400">Choose Approve, Needs changes, or Reject in the highlighted local-only demo panel to continue.</div>}
        </section>
      ) : null}
    </div>
  );
}
