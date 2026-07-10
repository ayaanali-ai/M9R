export const WALKTHROUGH_STORAGE_KEY = "oathlock_walkthrough_completed";
export const WALKTHROUGH_OPEN_EVENT = "oathlock:open-walkthrough";
export const WALKTHROUGH_PROGRESS_EVENT = "oathlock:walkthrough-progress";
export const WALKTHROUGH_DEMO_ACTION_EVENT = "oathlock:demo-action";

export type WalkthroughMode = "first_time" | "reopened";
export type WalkthroughActionId =
  | "view_rules"
  | "inspect_run"
  | "review_evidence"
  | "open_passport"
  | "compare_runs"
  | "review_decision";
export type WalkthroughStepKind = "navigation" | "content" | "decision";

export const DEMO_DECISIONS = ["Approve", "Needs changes", "Reject"] as const;
export type DemoDecision = (typeof DEMO_DECISIONS)[number];

export const WALKTHROUGH_STEPS = [
  { kind: "navigation", actionId: "view_rules", target: "nav-rules", title: "Open Rules", body: "Click Rules. This is where OathLock shows the repo rules an AI coding agent must follow before work starts." },
  { kind: "content", target: "rules-panel", title: "Repo rules before the run", body: "These rules define scope, evidence requirements, and what the agent should not do. Good OathLock rules prevent weak agent behavior before it happens." },
  { kind: "navigation", actionId: "inspect_run", target: "nav-runs", title: "Open Runs", body: "Click Runs. This is where you inspect controlled AI coding-agent sessions." },
  { kind: "content", target: "controlled-run-panel", title: "Controlled agent run", body: "A controlled run shows the agent session, active rules, handoff state, and whether the work is ready for evidence review." },
  { kind: "navigation", actionId: "review_evidence", target: "nav-evidence", title: "Open Evidence", body: "Click Evidence. This is where approved and redacted evidence from the run is reviewed." },
  { kind: "content", target: "evidence-panel", title: "Approved evidence", body: "Evidence can include lint, test, build, diff, and command output. OathLock should not need secrets or raw private data to create a review record." },
  { kind: "navigation", actionId: "open_passport", target: "nav-passport", title: "Open Run Passport", body: "Click Run Passport. This is the record humans review before trusting the agent’s work." },
  { kind: "content", target: "run-passport-panel", title: "Run Passport", body: "A Run Passport combines active rules, submitted evidence, verification signals, redactions, and review status in one place." },
  { kind: "navigation", actionId: "compare_runs", target: "nav-compare", title: "Open Compare", body: "Click Compare. This shows how one agent run differs from another." },
  { kind: "content", target: "comparison-panel", title: "Compare runs", body: "Run comparison helps teams see whether rules, evidence, and verification improved. Weak runs can become stronger future rules." },
  { kind: "navigation", actionId: "review_decision", target: "nav-review", title: "Open Review", body: "Click Review. This is where a human makes the trust decision." },
  { kind: "decision", actionId: "review_decision", target: "review-decision-panel", title: "Human review before trust", body: "OathLock does not replace code review. It gives humans a structured record before they approve, reject, or rerun agent work." },
  { kind: "content", target: "review-decision-panel", title: "Demo flow complete", body: "You completed the OathLock flow: rules, controlled run, evidence, Run Passport, comparison, and human review decision." },
] as const satisfies readonly {
  kind: WalkthroughStepKind;
  actionId?: WalkthroughActionId;
  target: string;
  title: string;
  body: string;
}[];

export interface WalkthroughProgress {
  stepIndex: number;
  completedActionIds: WalkthroughActionId[];
  decision: DemoDecision | null;
  complete: boolean;
}

export function createWalkthroughProgress(): WalkthroughProgress {
  return { stepIndex: 0, completedActionIds: [], decision: null, complete: false };
}

export function shouldAutoStartWalkthrough(completed: boolean) {
  return !completed;
}

function advance(progress: WalkthroughProgress, completedActionIds = progress.completedActionIds, decision = progress.decision, complete = false): WalkthroughProgress {
  const stepIndex = progress.stepIndex + 1;
  return { stepIndex, completedActionIds, decision, complete: complete || stepIndex >= WALKTHROUGH_STEPS.length };
}

export function advanceWalkthroughStep(progress: WalkthroughProgress): WalkthroughProgress {
  const expectedStep = WALKTHROUGH_STEPS[progress.stepIndex];
  return expectedStep?.kind === "content" ? advance(progress) : progress;
}

export function applyWalkthroughAction(
  progress: WalkthroughProgress,
  actionId: WalkthroughActionId,
  decision?: DemoDecision,
): WalkthroughProgress {
  const expectedStep = WALKTHROUGH_STEPS[progress.stepIndex];
  if (!expectedStep || !("actionId" in expectedStep) || expectedStep.actionId !== actionId) return progress;
  if (expectedStep.kind === "decision" && (!decision || !DEMO_DECISIONS.includes(decision))) return progress;

  const completedActionIds = progress.completedActionIds.includes(actionId)
    ? progress.completedActionIds
    : [...progress.completedActionIds, actionId];
  return advance(
    progress,
    completedActionIds,
    expectedStep.kind === "decision" ? decision ?? null : progress.decision,
    expectedStep.kind === "decision",
  );
}

export const DEMO_CHECKLIST = [
  { actionId: "view_rules", label: "Rules tab viewed", seeded: true },
  { actionId: "inspect_run", label: "Runs tab viewed", seeded: true },
  { actionId: "review_evidence", label: "Evidence tab viewed", seeded: true },
  { actionId: "open_passport", label: "Run Passport tab viewed", seeded: true },
  { actionId: "compare_runs", label: "Compare tab viewed", seeded: true },
  { actionId: "review_decision", label: "Review decision selected", seeded: true },
] as const satisfies readonly { actionId: WalkthroughActionId; label: string; seeded: true }[];
