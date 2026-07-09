"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { WalkthroughTrigger } from "@/components/product/DashboardWalkthrough";
import {
  DEMO_CHECKLIST,
  DEMO_DECISIONS,
  WALKTHROUGH_DEMO_ACTION_EVENT,
  WALKTHROUGH_PROGRESS_EVENT,
  WALKTHROUGH_STEPS,
  type DemoDecision,
  type WalkthroughActionId,
  type WalkthroughProgress,
} from "@/lib/dashboard-walkthrough";

const cardClass =
  "scroll-mt-20 rounded-lg border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-5 transition-[outline,box-shadow] duration-200";

function actionLabel(actionId: WalkthroughActionId) {
  return WALKTHROUGH_STEPS.find((step) => step.actionId === actionId)?.actionLabel ?? "Continue";
}

export default function ReviewerDemoWorkspace() {
  const [decision, setDecision] = useState<DemoDecision | null>(null);
  const [completedActionIds, setCompletedActionIds] = useState<WalkthroughActionId[]>([]);

  useEffect(() => {
    const updateProgress = (event: Event) => {
      const progress = (event as CustomEvent<WalkthroughProgress>).detail;
      if (!progress) return;
      setCompletedActionIds(progress.completedActionIds);
      setDecision(progress.decision);
    };
    window.addEventListener(WALKTHROUGH_PROGRESS_EVENT, updateProgress);
    return () => window.removeEventListener(WALKTHROUGH_PROGRESS_EVENT, updateProgress);
  }, []);

  function performDemoAction(actionId: WalkthroughActionId, nextDecision?: DemoDecision) {
    setCompletedActionIds((current) =>
      current.includes(actionId) ? current : [...current, actionId],
    );
    if (nextDecision) setDecision(nextDecision);
    window.dispatchEvent(
      new CustomEvent(WALKTHROUGH_DEMO_ACTION_EVENT, {
        detail: { actionId, decision: nextDecision },
      }),
    );
  }

  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-2)] p-5 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-2xl">
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[color:var(--ol-accent)]">
              YC reviewer workspace
            </p>
            <h2 className="mt-2 text-xl font-semibold tracking-tight text-zinc-100">
              Follow one controlled agent run from rules to human review.
            </h2>
            <p className="mt-2 text-sm leading-6 text-zinc-400">
              Demo workspace. Seeded/redacted evidence. Review aid only.
            </p>
            <p className="mt-1 text-xs leading-5 text-zinc-500">
              OathLock records rules, evidence, and review decisions. It does not prove code correctness.
            </p>
          </div>
          <WalkthroughTrigger
            mode="reopened"
            className="inline-flex shrink-0 items-center justify-center rounded-md bg-[color:var(--ol-accent)] px-4 py-2.5 text-xs font-semibold text-white transition hover:brightness-110"
          >
            Start demo walkthrough
          </WalkthroughTrigger>
        </div>
      </section>

      <section className={cardClass} aria-labelledby="demo-checklist-title">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-600">
              90-second path
            </p>
            <h2 id="demo-checklist-title" className="mt-1 text-base font-semibold text-zinc-200">
              Demo checklist
            </h2>
          </div>
          <span className="rounded border border-zinc-800 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-zinc-600">
            Seeded
          </span>
        </div>
        <ol className="mt-4 grid gap-2 md:grid-cols-2">
          {DEMO_CHECKLIST.map((item, index) => {
            const complete = completedActionIds.includes(item.actionId);
            return (
              <li key={item.label}>
                <Link
                  href={item.href}
                  className={`flex h-full items-center gap-3 rounded-md border px-3 py-3 text-xs transition ${
                    complete
                      ? "border-[color:var(--ol-accent-border)] bg-[color:var(--ol-accent-soft)] text-zinc-200"
                      : "border-[color:var(--ol-border-subtle)] bg-black/10 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                  }`}
                >
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded border font-mono text-[9px] ${
                      complete
                        ? "border-[color:var(--ol-accent)] text-[color:var(--ol-accent-text)]"
                        : "border-zinc-800 text-zinc-600"
                    }`}
                    aria-hidden
                  >
                    {complete ? "✓" : String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="flex-1">{item.label}</span>
                  <span className="text-[9px] uppercase tracking-wider text-zinc-700">
                    {complete ? "Complete" : "Demo/seeded"}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </section>

      <div className="grid gap-5 xl:grid-cols-2">
        <DemoCard
          id="demo-rules"
          eyebrow="Before the run"
          title="Active repo rules"
          actionId="view_rules"
          complete={completedActionIds.includes("view_rules")}
          onAction={performDemoAction}
        >
          <DemoRow label="Scope" value="Dashboard walkthrough and reviewer demo only" />
          <DemoRow label="Evidence" value="Lint, typecheck, build, tests, diff review" />
          <DemoRow label="Do not" value="Change auth, billing, secrets, or production data" />
        </DemoCard>

        <DemoCard
          id="demo-run"
          eyebrow="Controlled handoff"
          title="Run OL-DEMO-002"
          actionId="inspect_run"
          complete={completedActionIds.includes("inspect_run")}
          onAction={performDemoAction}
        >
          <DemoRow label="Agent" value="Codex CLI · connected" />
          <DemoRow label="Rules loaded" value="3 active rules" />
          <DemoRow label="State" value="Evidence submitted · awaiting human review" />
        </DemoCard>

        <DemoCard
          id="demo-evidence"
          eyebrow="After the run"
          title="Approved evidence"
          actionId="review_evidence"
          complete={completedActionIds.includes("review_evidence")}
          onAction={performDemoAction}
        >
          <DemoRow label="Lint" value="Passed · output redacted" />
          <DemoRow label="Typecheck" value="Passed · 0 errors" />
          <DemoRow label="Tests" value="Targeted walkthrough checks passed" />
          <DemoRow label="Diff" value="7 scoped files · secrets excluded" />
        </DemoCard>

        <DemoCard
          id="demo-passport"
          eyebrow="Review record"
          title="Run Passport"
          actionId="open_passport"
          complete={completedActionIds.includes("open_passport")}
          onAction={performDemoAction}
        >
          <DemoRow label="Rule state" value="3 loaded · 3 followed" />
          <DemoRow label="Verification" value="Lint, typecheck, build, test signals present" />
          <DemoRow label="Redactions" value="2 values removed before submission" />
          <DemoRow label="Review status" value="Needs human decision" />
        </DemoCard>

        <DemoCard
          id="demo-compare"
          eyebrow="Two-run comparison"
          title="Baseline vs controlled run"
          actionId="compare_runs"
          complete={completedActionIds.includes("compare_runs")}
          onAction={performDemoAction}
        >
          <div className="grid grid-cols-3 gap-2 border-b border-[color:var(--ol-border-subtle)] pb-2 font-mono text-[9px] uppercase tracking-wider text-zinc-700">
            <span>Signal</span><span>Run A</span><span>Run B</span>
          </div>
          <CompareRow label="Rules loaded" before="0" after="3" />
          <CompareRow label="Verification" before="Missing" after="Present" />
          <CompareRow label="Human review" before="None" after="Pending" />
          <p className="mt-3 text-[10px] leading-5 text-zinc-600">
            The comparison records changed signals; it does not establish causation or correctness.
          </p>
        </DemoCard>

        <section
          id="demo-review"
          className={`${cardClass} ${
            completedActionIds.includes("review_decision")
              ? "border-[color:var(--ol-accent-border)]"
              : ""
          }`}
        >
          <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ol-accent)]">
            Human decision
          </p>
          <h3 className="mt-1.5 text-sm font-semibold text-zinc-200">Review before trust</h3>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {DEMO_DECISIONS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => performDemoAction("review_decision", option)}
                aria-pressed={decision === option}
                className={`rounded border px-2 py-2 text-[10px] transition ${
                  decision === option
                    ? "border-[color:var(--ol-accent)] bg-[color:var(--ol-accent-soft)] text-zinc-200"
                    : "border-[color:var(--ol-border-default)] text-zinc-600 hover:text-zinc-300"
                }`}
              >
                {option}
              </button>
            ))}
          </div>
          <p className="mt-4 text-xs text-zinc-400">
            Selected: <span className="font-medium text-zinc-200">{decision ?? "No decision"}</span>
          </p>
          <p className="mt-1 text-[10px] text-zinc-600">
            Demo choice — stored only in this page state. No production record is changed.
          </p>
        </section>
      </div>
    </div>
  );
}

function DemoCard({
  id,
  eyebrow,
  title,
  actionId,
  complete,
  onAction,
  children,
}: {
  id: string;
  eyebrow: string;
  title: string;
  actionId: WalkthroughActionId;
  complete: boolean;
  onAction: (actionId: WalkthroughActionId) => void;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className={`${cardClass} ${complete ? "border-[color:var(--ol-accent-border)]" : ""}`}
    >
      <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ol-accent)]">
        {eyebrow}
      </p>
      <h3 className="mt-1.5 text-sm font-semibold text-zinc-200">{title}</h3>
      <div className="mt-4 space-y-2">{children}</div>
      <button
        type="button"
        onClick={() => onAction(actionId)}
        className="mt-4 w-full rounded border border-[color:var(--ol-border-default)] px-3 py-2 text-[10px] font-medium text-zinc-300 transition hover:border-[color:var(--ol-accent)] hover:bg-[color:var(--ol-accent-soft)]"
      >
        {complete ? "Viewed" : actionLabel(actionId)}
      </button>
    </section>
  );
}

function DemoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-[color:var(--ol-border-subtle)] py-2 last:border-0">
      <span className="text-[11px] text-zinc-600">{label}</span>
      <span className="max-w-[68%] text-right text-[11px] leading-5 text-zinc-300">{value}</span>
    </div>
  );
}

function CompareRow({ label, before, after }: { label: string; before: string; after: string }) {
  return (
    <div className="grid grid-cols-3 gap-2 border-b border-[color:var(--ol-border-subtle)] py-2 text-[11px] last:border-0">
      <span className="text-zinc-600">{label}</span>
      <span className="text-zinc-500">{before}</span>
      <span className="text-zinc-300">{after}</span>
    </div>
  );
}
