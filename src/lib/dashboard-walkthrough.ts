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

export const DEMO_DECISIONS = ["Approve", "Needs changes", "Reject"] as const;
export type DemoDecision = (typeof DEMO_DECISIONS)[number];

export const WALKTHROUGH_STEPS = [
  {
    actionId: "view_rules",
    actionLabel: "View Rules",
    targetId: "demo-rules",
    title: "Start with repo rules",
    body: "OathLock loads active repo rules before an AI coding agent starts work. These rules define scope, evidence requirements, and what the agent should not do.",
  },
  {
    actionId: "inspect_run",
    actionLabel: "Inspect Run",
    targetId: "demo-run",
    title: "Controlled agent handoff",
    body: "Agents connect through the OathLock CLI, pull the active rules, and begin a controlled run. Humans stay in the approval path where needed.",
  },
  {
    actionId: "review_evidence",
    actionLabel: "Review Evidence",
    targetId: "demo-evidence",
    title: "Approved evidence",
    body: "After the run, the agent or user submits approved/redacted evidence such as lint, test, build, diff, or command output. OathLock does not need secrets.",
  },
  {
    actionId: "open_passport",
    actionLabel: "Open Run Passport",
    targetId: "demo-passport",
    title: "Run Passport",
    body: "OathLock turns the session into a Run Passport: active rules, evidence, verification signals, redactions, and review status in one record.",
  },
  {
    actionId: "compare_runs",
    actionLabel: "Compare Runs",
    targetId: "demo-compare",
    title: "Compare agent work",
    body: "Teams can compare runs to see whether rules, evidence, and verification improved. Failed or weak runs can become better future rules.",
  },
  {
    actionId: "review_decision",
    actionLabel: "Choose a review decision",
    targetId: "demo-review",
    title: "Human review before trust",
    body: "OathLock does not replace code review. It gives humans a structured record before they trust, merge, reject, or rerun agent work.",
  },
] as const satisfies readonly {
  actionId: WalkthroughActionId;
  actionLabel: string;
  targetId: string;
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
  return {
    stepIndex: 0,
    completedActionIds: [],
    decision: null,
    complete: false,
  };
}

export function shouldAutoStartWalkthrough(completed: boolean) {
  return !completed;
}

export function applyWalkthroughAction(
  progress: WalkthroughProgress,
  actionId: WalkthroughActionId,
  decision?: DemoDecision,
): WalkthroughProgress {
  const expectedStep = WALKTHROUGH_STEPS[progress.stepIndex];
  if (!expectedStep || expectedStep.actionId !== actionId) return progress;
  if (actionId === "review_decision" && (!decision || !DEMO_DECISIONS.includes(decision))) {
    return progress;
  }

  const completedActionIds = progress.completedActionIds.includes(actionId)
    ? progress.completedActionIds
    : [...progress.completedActionIds, actionId];
  const stepIndex = progress.stepIndex + 1;

  return {
    stepIndex,
    completedActionIds,
    decision: actionId === "review_decision" ? decision ?? null : progress.decision,
    complete: stepIndex === WALKTHROUGH_STEPS.length,
  };
}

export const DEMO_CHECKLIST = [
  {
    actionId: "view_rules",
    label: "View active repo rules",
    href: "/dashboard/agents#demo-rules",
    seeded: true,
  },
  {
    actionId: "inspect_run",
    label: "Inspect controlled run",
    href: "/dashboard/agents#demo-run",
    seeded: true,
  },
  {
    actionId: "review_evidence",
    label: "Review submitted evidence",
    href: "/dashboard/agents#demo-evidence",
    seeded: true,
  },
  {
    actionId: "open_passport",
    label: "Open a Run Passport",
    href: "/dashboard/agents#demo-passport",
    seeded: true,
  },
  {
    actionId: "compare_runs",
    label: "Compare runs",
    href: "/dashboard/agents#demo-compare",
    seeded: true,
  },
  {
    actionId: "review_decision",
    label: "Make review decision",
    href: "/dashboard/agents#demo-review",
    seeded: true,
  },
] as const satisfies readonly {
  actionId: WalkthroughActionId;
  label: string;
  href: string;
  seeded: true;
}[];
