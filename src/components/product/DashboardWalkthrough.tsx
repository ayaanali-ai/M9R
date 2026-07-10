"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  DEMO_DECISIONS,
  WALKTHROUGH_DEMO_ACTION_EVENT,
  WALKTHROUGH_OPEN_EVENT,
  WALKTHROUGH_PROGRESS_EVENT,
  WALKTHROUGH_STORAGE_KEY,
  WALKTHROUGH_STEPS,
  applyWalkthroughAction,
  createWalkthroughProgress,
  shouldAutoStartWalkthrough,
  type DemoDecision,
  type WalkthroughActionId,
  type WalkthroughProgress,
} from "@/lib/dashboard-walkthrough";

type WalkthroughPersistence = "settings" | "local";
type WalkthroughMode = "first_time" | "reopened";

type DemoActionDetail = {
  actionId: WalkthroughActionId;
  decision?: DemoDecision;
};

const DEMO_PREVIEWS: Record<WalkthroughActionId, string[]> = {
  view_rules: [
    "Scope: dashboard onboarding only",
    "Evidence required: lint, typecheck, build, tests",
    "Restricted: auth, billing, secrets, production data",
  ],
  inspect_run: [
    "Run OL-DEMO-002",
    "3 active rules loaded",
    "Evidence submitted · awaiting human review",
  ],
  review_evidence: [
    "Lint passed · output redacted",
    "Tests passed · command summary only",
    "Diff scoped · secrets excluded",
  ],
  open_passport: [
    "3 active rules recorded",
    "Verification signals present",
    "Human review pending",
  ],
  compare_runs: [
    "Run A: rules missing, verification missing",
    "Run B: 3 rules loaded, verification present",
    "Changed signals only · no correctness claim",
  ],
  review_decision: [
    "Approve, Needs changes, or Reject",
    "Demo choice remains local-only",
    "No production record is changed",
  ],
};

export function WalkthroughTrigger({
  children = "How OathLock works",
  className = "topbar-action",
  mode = "reopened",
}: {
  children?: React.ReactNode;
  className?: string;
  mode?: WalkthroughMode;
}) {
  return (
    <button
      type="button"
      className={className}
      onClick={() =>
        window.dispatchEvent(
          new CustomEvent(WALKTHROUGH_OPEN_EVENT, { detail: { mode } }),
        )
      }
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
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<WalkthroughMode>("first_time");
  const [progress, setProgress] = useState<WalkthroughProgress>(
    createWalkthroughProgress,
  );
  const step = progress.complete ? null : WALKTHROUGH_STEPS[progress.stepIndex];
  const actionLabel = progress.complete
    ? null
    : WALKTHROUGH_STEPS[progress.stepIndex].actionLabel;

  useEffect(() => {
    let cancelled = false;
    const openWalkthrough = (event: Event) => {
      const requestedMode =
        (event as CustomEvent<{ mode?: WalkthroughMode }>).detail?.mode ?? "reopened";
      setMode(requestedMode);
      setProgress(createWalkthroughProgress());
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
    if (shouldAutoStartWalkthrough(completed)) {
      queueMicrotask(() => {
        if (cancelled) return;
        setMode("first_time");
        setProgress(createWalkthroughProgress());
        setOpen(true);
      });
    }

    return () => {
      cancelled = true;
      window.removeEventListener(WALKTHROUGH_OPEN_EVENT, openWalkthrough);
    };
  }, [initialCompleted, persistence, reviewerDemo]);

  useEffect(() => {
    const handleDemoAction = (event: Event) => {
      if (!open) return;
      const detail = (event as CustomEvent<DemoActionDetail>).detail;
      if (!detail?.actionId) return;
      setProgress((current) =>
        applyWalkthroughAction(current, detail.actionId, detail.decision),
      );
    };
    window.addEventListener(WALKTHROUGH_DEMO_ACTION_EVENT, handleDemoAction);
    return () =>
      window.removeEventListener(WALKTHROUGH_DEMO_ACTION_EVENT, handleDemoAction);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    window.dispatchEvent(
      new CustomEvent(WALKTHROUGH_PROGRESS_EVENT, { detail: progress }),
    );

    document
      .querySelectorAll(".walkthrough-target-active")
      .forEach((element) => element.classList.remove("walkthrough-target-active"));
    if (!step) return;
    document.getElementById(step.targetId)?.classList.add("walkthrough-target-active");

    return () => {
      document
        .querySelectorAll(".walkthrough-target-active")
        .forEach((element) => element.classList.remove("walkthrough-target-active"));
    };
  }, [open, progress, step]);

  useEffect(() => {
    if (!open || mode !== "reopened") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, open]);

  function saveLocalCompletion() {
    try {
      window.localStorage.setItem(WALKTHROUGH_STORAGE_KEY, "true");
    } catch {
      // Storage can be unavailable in hardened/private browser contexts.
    }
  }

  async function persistCompletion() {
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

  function performAction(actionId: WalkthroughActionId, decision?: DemoDecision) {
    const target = step ? document.getElementById(step.targetId) : null;
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    setProgress((current) => applyWalkthroughAction(current, actionId, decision));
  }

  async function finishWalkthrough() {
    await persistCompletion();
    setOpen(false);
    router.push("/dashboard/agents");
  }

  async function dismissWalkthrough() {
    await persistCompletion();
    setOpen(false);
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
                Interactive OathLock walkthrough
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
              onClick={() => void dismissWalkthrough()}
              className="rounded border border-[color:var(--ol-border-default)] px-2 py-1 text-xs text-zinc-500 transition hover:text-zinc-200"
              aria-label="Close walkthrough"
            >
              Close walkthrough
            </button>
          </div>
        </header>

        <div className="flex flex-1 flex-col overflow-y-auto px-6 py-7 sm:px-8">
          <div
            className="flex items-center gap-1.5"
            aria-label={`Step ${Math.min(progress.stepIndex + 1, WALKTHROUGH_STEPS.length)} of ${WALKTHROUGH_STEPS.length}`}
          >
            {WALKTHROUGH_STEPS.map((item, index) => (
              <span
                key={item.actionId}
                className={`h-1 flex-1 rounded-sm ${
                  progress.completedActionIds.includes(item.actionId)
                    ? "bg-[color:var(--ol-accent)]"
                    : index === progress.stepIndex
                      ? "bg-zinc-500"
                      : "bg-zinc-800"
                }`}
                aria-hidden
              />
            ))}
          </div>

          {progress.complete ? (
            <div className="my-auto py-12">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[color:var(--ol-accent)]">
                Walkthrough complete
              </p>
              <h3 className="mt-4 text-2xl font-semibold tracking-[-0.025em] text-zinc-100">
                Review record ready.
              </h3>
              <p className="mt-4 text-[14px] leading-7 text-zinc-400">
                You completed the OathLock demo flow: rules, controlled run, evidence, Run Passport, comparison, and review decision.
              </p>
              {progress.decision && (
                <p className="mt-4 rounded border border-[color:var(--ol-border-subtle)] bg-black/15 px-4 py-3 text-xs text-zinc-400">
                  Demo review decision: <span className="text-zinc-200">{progress.decision}</span>
                </p>
              )}
              <button
                type="button"
                onClick={() => void finishWalkthrough()}
                className="mt-8 w-full rounded-md bg-[color:var(--ol-accent)] px-4 py-2.5 text-xs font-semibold text-white transition hover:brightness-110"
              >
                Go to Dashboard
              </button>
            </div>
          ) : step ? (
            <>
              <div className="py-8">
                <p className="font-mono text-[11px] text-zinc-600">
                  STEP {String(progress.stepIndex + 1).padStart(2, "0")} / {String(WALKTHROUGH_STEPS.length).padStart(2, "0")}
                </p>
                <h3 className="mt-4 text-2xl font-semibold tracking-[-0.025em] text-zinc-100">
                  {step.title}
                </h3>
                <p className="mt-4 max-w-md text-[14px] leading-7 text-zinc-400">
                  {step.body}
                </p>

                <div className="mt-6 rounded-md border border-[color:var(--ol-border-subtle)] bg-black/15 p-4">
                  <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-zinc-600">
                    Seeded demo object
                  </p>
                  <ul className="mt-3 space-y-2">
                    {DEMO_PREVIEWS[step.actionId].map((item) => (
                      <li key={item} className="flex gap-2 text-[11px] leading-5 text-zinc-400">
                        <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[color:var(--ol-accent)]" />
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>

                {step.actionId === "review_decision" ? (
                  <div className="mt-6 grid grid-cols-3 gap-2">
                    {DEMO_DECISIONS.map((decision) => (
                      <button
                        key={decision}
                        type="button"
                        onClick={() => performAction(step.actionId, decision)}
                        className="rounded border border-[color:var(--ol-border-default)] px-2 py-2.5 text-[10px] text-zinc-300 transition hover:border-[color:var(--ol-accent)] hover:bg-[color:var(--ol-accent-soft)]"
                      >
                        {decision}
                      </button>
                    ))}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => performAction(step.actionId)}
                    className="mt-6 w-full rounded-md bg-[color:var(--ol-accent)] px-4 py-2.5 text-xs font-semibold text-white transition hover:brightness-110"
                  >
                    {actionLabel}
                  </button>
                )}
              </div>

              <div className="mt-auto border-l-2 border-[color:var(--ol-accent)] bg-black/15 px-4 py-3">
                <p className="text-xs leading-relaxed text-zinc-500">
                  OathLock records rules, evidence, and review decisions. It does not prove code correctness.
                </p>
              </div>
            </>
          ) : null}
        </div>
      </section>
    </div>
  );
}
