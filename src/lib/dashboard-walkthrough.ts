export const WALKTHROUGH_STORAGE_KEY = "oathlock_walkthrough_completed";
export const WALKTHROUGH_OPEN_EVENT = "oathlock:open-walkthrough";

export const WALKTHROUGH_STEPS = [
  {
    title: "Start with repo rules",
    body: "OathLock loads active repo rules before an AI coding agent starts work. These rules define scope, evidence requirements, and what the agent should not do.",
  },
  {
    title: "Run through controlled handoff",
    body: "Agents connect through the OathLock CLI, pull the active rules, and begin a controlled session. The human stays in the approval path where needed.",
  },
  {
    title: "Submit approved evidence",
    body: "After the run, the agent or user submits approved/redacted evidence such as lint, test, build, diff, or command output. OathLock does not need secrets.",
  },
  {
    title: "Create a Run Passport",
    body: "OathLock turns the session into a Run Passport: active rules, evidence, verification signals, redactions, and review status in one record.",
  },
  {
    title: "Compare runs",
    body: "Teams can compare runs to see whether rules, evidence, and verification improved. Failed or weak runs can become better future rules.",
  },
  {
    title: "Human review before trust",
    body: "OathLock does not replace code review. It gives humans a structured record before they trust, merge, reject, or rerun agent work.",
  },
] as const;

export const DEMO_CHECKLIST = [
  {
    label: "View active repo rules",
    href: "/dashboard/agents#demo-rules",
    seeded: true,
  },
  {
    label: "Start or inspect a controlled run",
    href: "/dashboard/agents#demo-run",
    seeded: true,
  },
  {
    label: "Review submitted evidence",
    href: "/dashboard/agents#demo-evidence",
    seeded: true,
  },
  {
    label: "Open a Run Passport",
    href: "/dashboard/agents#demo-passport",
    seeded: true,
  },
  {
    label: "Compare two runs",
    href: "/dashboard/agents#demo-compare",
    seeded: true,
  },
  {
    label: "Make a human review decision",
    href: "/dashboard/agents#demo-review",
    seeded: true,
  },
] as const;

