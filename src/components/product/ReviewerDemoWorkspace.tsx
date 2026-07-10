"use client";

import { useEffect, useState } from "react";
import { WalkthroughTrigger } from "@/components/product/DashboardWalkthrough";
import {
  DEMO_CHECKLIST,
  DEMO_DECISIONS,
  WALKTHROUGH_DEMO_ACTION_EVENT,
  WALKTHROUGH_PROGRESS_EVENT,
  type DemoDecision,
  type WalkthroughActionId,
  type WalkthroughProgress,
} from "@/lib/dashboard-walkthrough";

type DemoTab = {
  actionId: WalkthroughActionId;
  label: string;
  navTour: string;
  panelTour: string;
};

const TABS: DemoTab[] = [
  { actionId: "view_rules", label: "Rules", navTour: "nav-rules", panelTour: "rules-panel" },
  { actionId: "inspect_run", label: "Runs", navTour: "nav-runs", panelTour: "controlled-run-panel" },
  { actionId: "review_evidence", label: "Evidence", navTour: "nav-evidence", panelTour: "evidence-panel" },
  { actionId: "open_passport", label: "Run Passport", navTour: "nav-passport", panelTour: "run-passport-panel" },
  { actionId: "compare_runs", label: "Compare", navTour: "nav-compare", panelTour: "comparison-panel" },
  { actionId: "review_decision", label: "Review", navTour: "nav-review", panelTour: "review-decision-panel" },
];

function emitAction(actionId: WalkthroughActionId, decision?: DemoDecision) {
  window.dispatchEvent(new CustomEvent(WALKTHROUGH_DEMO_ACTION_EVENT, { detail: { actionId, decision } }));
}

export default function ReviewerDemoWorkspace() {
  const [activeActionId, setActiveActionId] = useState<WalkthroughActionId>("view_rules");
  const [decision, setDecision] = useState<DemoDecision | null>(null);
  const [completedActionIds, setCompletedActionIds] = useState<WalkthroughActionId[]>([]);

  useEffect(() => {
    const updateProgress = (event: Event) => {
      const progress = (event as CustomEvent<WalkthroughProgress>).detail;
      if (progress) setCompletedActionIds((current) => Array.from(new Set([...current, ...progress.completedActionIds])));
    };
    window.addEventListener(WALKTHROUGH_PROGRESS_EVENT, updateProgress);
    return () => window.removeEventListener(WALKTHROUGH_PROGRESS_EVENT, updateProgress);
  }, []);

  function openTab(actionId: WalkthroughActionId) {
    setActiveActionId(actionId);
    setCompletedActionIds((current) => current.includes(actionId) ? current : [...current, actionId]);
    emitAction(actionId);
  }

  function chooseDecision(nextDecision: DemoDecision) {
    setDecision(nextDecision);
    setCompletedActionIds((current) => current.includes("review_decision") ? current : [...current, "review_decision"]);
    emitAction("review_decision", nextDecision);
  }

  const activeTab = TABS.find((tab) => tab.actionId === activeActionId) ?? TABS[0];

  return (
    <div className="space-y-5" data-tour="demo-workspace">
      <section className="rounded-lg border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-2)] p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-2xl">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ol-accent)]">YC reviewer workspace</p>
            <h2 className="mt-2 text-xl font-semibold tracking-tight text-zinc-100">Follow one controlled agent run from rules to human review.</h2>
            <p className="mt-2 text-sm leading-6 text-zinc-400">Demo workspace. Seeded/redacted evidence. Review aid only.</p>
          </div>
          <WalkthroughTrigger mode="reopened" className="inline-flex shrink-0 items-center justify-center rounded-md bg-[color:var(--ol-accent)] px-4 py-2.5 text-sm font-semibold text-white">Start demo walkthrough</WalkthroughTrigger>
        </div>
      </section>

      <section className="rounded-lg border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-2)] p-3" aria-label="Demo workflow navigation">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {TABS.map((tab) => (
            <button key={tab.actionId} type="button" data-tour={tab.navTour} onClick={() => openTab(tab.actionId)} aria-current={activeActionId === tab.actionId ? "page" : undefined} className={`shrink-0 rounded-md border px-4 py-2.5 text-sm font-medium transition ${activeActionId === tab.actionId ? "border-[color:var(--ol-accent)] bg-[color:var(--ol-accent-soft)] text-zinc-100" : "border-[color:var(--ol-border-subtle)] text-zinc-400 hover:text-zinc-200"}`}>{tab.label}</button>
          ))}
        </div>
      </section>

      <section className="rounded-lg border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-5" aria-labelledby="demo-checklist-title">
        <div className="flex items-center justify-between gap-4"><div><p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-600">90-second path</p><h2 id="demo-checklist-title" className="mt-1 text-base font-semibold text-zinc-200">Demo checklist</h2></div><span className="rounded border border-zinc-800 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-zinc-600">Seeded</span></div>
        <ol className="mt-4 grid gap-2 md:grid-cols-2">
          {DEMO_CHECKLIST.map((item, index) => {
            const complete = completedActionIds.includes(item.actionId);
            return <li key={item.actionId} className={`flex items-center gap-3 rounded-md border px-3 py-3 text-sm ${complete ? "border-[color:var(--ol-accent-border)] bg-[color:var(--ol-accent-soft)] text-zinc-200" : "border-[color:var(--ol-border-subtle)] bg-black/10 text-zinc-400"}`}><span className="flex h-5 w-5 items-center justify-center rounded border font-mono text-[9px]" aria-hidden>{complete ? "✓" : String(index + 1).padStart(2, "0")}</span><span>{item.label}</span></li>;
          })}
        </ol>
      </section>

      <DemoPanel tab={activeTab} decision={decision} onDecision={chooseDecision} />
      <p className="border-l-2 border-[color:var(--ol-accent)] bg-black/10 px-4 py-3 text-sm leading-6 text-zinc-500">OathLock records rules, evidence, and review decisions. It does not prove code correctness.</p>
    </div>
  );
}

function DemoPanel({ tab, decision, onDecision }: { tab: DemoTab; decision: DemoDecision | null; onDecision: (decision: DemoDecision) => void }) {
  const content: Record<WalkthroughActionId, { eyebrow: string; title: string; rows: [string, string][] }> = {
    view_rules: { eyebrow: "Before the run", title: "Active repo rules", rows: [["Scope", "Dashboard walkthrough and reviewer demo only"], ["Evidence", "Lint, typecheck, build, tests, and diff review"], ["Do not", "Change auth, billing, secrets, or production data"]] },
    inspect_run: { eyebrow: "Controlled handoff", title: "Run OL-DEMO-002", rows: [["Agent", "Codex CLI · connected"], ["Rules loaded", "3 active rules"], ["State", "Evidence submitted · awaiting human review"]] },
    review_evidence: { eyebrow: "After the run", title: "Approved evidence", rows: [["Lint", "Passed · output redacted"], ["Typecheck", "Passed · 0 errors"], ["Tests", "Targeted walkthrough checks passed"], ["Diff", "Scoped files · secrets excluded"]] },
    open_passport: { eyebrow: "Review record", title: "Run Passport", rows: [["Rule state", "3 loaded · review record available"], ["Verification", "Lint, typecheck, build, and test signals present"], ["Redactions", "Private values removed before submission"], ["Review status", "Needs human decision"]] },
    compare_runs: { eyebrow: "Two-run comparison", title: "Baseline vs controlled run", rows: [["Rules loaded", "0 → 3"], ["Verification", "Missing → present"], ["Human review", "None → pending"]] },
    review_decision: { eyebrow: "Human decision", title: "Review before trust", rows: [] },
  };
  const panel = content[tab.actionId];
  return (
    <section data-tour={tab.panelTour} className="scroll-mt-20 rounded-lg border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-2)] p-5 sm:p-6">
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ol-accent)]">{panel.eyebrow}</p>
      <h3 className="mt-2 text-xl font-semibold text-zinc-100">{panel.title}</h3>
      {panel.rows.length > 0 && <dl className="mt-5 divide-y divide-[color:var(--ol-border-subtle)]">{panel.rows.map(([label, value]) => <div key={label} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6"><dt className="text-sm text-zinc-500">{label}</dt><dd className="max-w-xl text-sm leading-6 text-zinc-200">{value}</dd></div>)}</dl>}
      {tab.actionId === "review_decision" && <><p className="mt-4 text-base leading-7 text-zinc-300">Choose a local-only demo decision. No production record changes.</p><div className="mt-5 grid gap-3 sm:grid-cols-3">{DEMO_DECISIONS.map((option) => <button key={option} type="button" data-tour={option === "Approve" ? "review-approve" : option === "Needs changes" ? "review-needs-changes" : "review-reject"} onClick={() => onDecision(option)} aria-pressed={decision === option} className={`rounded-md border px-4 py-3 text-base font-medium ${decision === option ? "border-[color:var(--ol-accent)] bg-[color:var(--ol-accent-soft)] text-zinc-100" : "border-[color:var(--ol-border-default)] text-zinc-300"}`}>{option}</button>)}</div><p className="mt-4 text-sm text-zinc-500">Selected: <span className="text-zinc-200">{decision ?? "No decision"}</span></p><p className="mt-1 text-xs text-zinc-600">Demo choice — stored only in this page state. No production record is changed.</p></>}
    </section>
  );
}
