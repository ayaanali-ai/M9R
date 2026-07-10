import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  DEMO_DECISIONS,
  DEMO_CHECKLIST,
  WALKTHROUGH_STORAGE_KEY,
  WALKTHROUGH_STEPS,
  advanceWalkthroughStep,
  applyWalkthroughAction,
  createWalkthroughProgress,
  shouldAutoStartWalkthrough,
} from "../src/lib/dashboard-walkthrough.ts";
import {
  isReviewerDemoAppMetadata,
  isReviewerDemoClaims,
  reviewerDemoApiBlocked,
  reviewerDemoPageDestination,
} from "../src/lib/reviewer-demo-access.ts";

const root = process.cwd();
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

test("walkthrough uses the requested completion key and a click-gated product loop", () => {
  assert.equal(WALKTHROUGH_STORAGE_KEY, "oathlock_walkthrough_completed");
  assert.deepEqual(
    WALKTHROUGH_STEPS.filter((step) => step.kind === "navigation").map((step) => step.title),
    [
      "Open Rules",
      "Open Runs",
      "Open Evidence",
      "Open Run Passport",
      "Open Compare",
      "Open Review",
    ],
  );
  assert.equal(WALKTHROUGH_STEPS.length, 13);
  assert.deepEqual(WALKTHROUGH_STEPS.map((step) => step.target), [
    "nav-rules", "rules-panel", "nav-runs", "controlled-run-panel", "nav-evidence", "evidence-panel",
    "nav-passport", "run-passport-panel", "nav-compare", "comparison-panel", "nav-review",
    "review-decision-panel", "review-decision-panel",
  ]);
  assert.match(WALKTHROUGH_STEPS[5].body, /lint, test, build, diff/);
  assert.match(WALKTHROUGH_STEPS[11].body, /does not replace code review/);
});

test("demo checklist tracks every required task as an explicitly seeded action", () => {
  assert.deepEqual(
    DEMO_CHECKLIST.map((item) => item.label),
    [
      "Rules tab viewed",
      "Runs tab viewed",
      "Evidence tab viewed",
      "Run Passport tab viewed",
      "Compare tab viewed",
      "Review decision selected",
    ],
  );
  assert.ok(DEMO_CHECKLIST.every((item) => item.seeded));
});

test("first-time walkthrough auto-starts only when completion is false", () => {
  assert.equal(shouldAutoStartWalkthrough(false), true);
  assert.equal(shouldAutoStartWalkthrough(true), false);
});

test("navigation steps require the matching tab click and content steps advance only with Next", () => {
  let progress = createWalkthroughProgress();
  assert.equal(progress.stepIndex, 0);
  assert.deepEqual(progress.completedActionIds, []);

  const skipped = applyWalkthroughAction(progress, "inspect_run");
  assert.equal(skipped.stepIndex, 0, "users cannot skip directly to the final decision");

  progress = applyWalkthroughAction(progress, "view_rules");
  assert.equal(progress.stepIndex, 1);
  assert.deepEqual(progress.completedActionIds, ["view_rules"]);
  assert.deepEqual(
    applyWalkthroughAction(progress, "inspect_run"),
    progress,
    "content panels do not advance from unrelated clicks",
  );
  progress = advanceWalkthroughStep(progress);
  assert.equal(progress.stepIndex, 2);
});

test("human review decision is local-only state and completes the sixth task", () => {
  assert.deepEqual(DEMO_DECISIONS, ["Approve", "Needs changes", "Reject"]);
  let progress = createWalkthroughProgress();
  for (const actionId of ["view_rules", "inspect_run", "review_evidence", "open_passport", "compare_runs"] as const) {
    progress = applyWalkthroughAction(progress, actionId);
    progress = advanceWalkthroughStep(progress);
  }
  progress = applyWalkthroughAction(progress, "review_decision");
  assert.equal(progress.stepIndex, WALKTHROUGH_STEPS.length - 2);
  progress = applyWalkthroughAction(progress, "review_decision", "Needs changes");
  assert.equal(progress.stepIndex, WALKTHROUGH_STEPS.length - 1);
  assert.equal(progress.decision, "Needs changes");
  assert.equal(progress.complete, true);
});

test("reviewer_demo authorization accepts server-owned app metadata only", () => {
  assert.equal(isReviewerDemoAppMetadata({ role: "reviewer_demo" }), true);
  assert.equal(isReviewerDemoAppMetadata({ user_role: "reviewer_demo" }), true);
  assert.equal(isReviewerDemoClaims({ app_metadata: { role: "reviewer_demo" } }), true);
  assert.equal(
    isReviewerDemoClaims({ user_metadata: { role: "reviewer_demo" } }),
    false,
    "user-editable metadata must never grant reviewer access",
  );
});

test("reviewer_demo page access is limited to the seeded dashboard and public marketing", () => {
  assert.equal(reviewerDemoPageDestination("/dashboard"), null);
  assert.equal(reviewerDemoPageDestination("/dashboard/agents"), null);
  assert.equal(reviewerDemoPageDestination("/dashboard/help"), null);
  assert.equal(
    reviewerDemoPageDestination("/dashboard/settings"),
    "/dashboard/agents",
  );
  assert.equal(
    reviewerDemoPageDestination("/dashboard/projects"),
    "/dashboard/agents",
  );
  assert.equal(reviewerDemoPageDestination("/admin/submissions"), "/dashboard/agents");
  assert.equal(reviewerDemoPageDestination("/find-run-log"), "/dashboard/agents");
  assert.equal(reviewerDemoPageDestination("/pricing"), null);
  assert.equal(reviewerDemoPageDestination("/security"), null);
});

test("reviewer_demo cannot call real workspace, account, admin, log, or auth-debug APIs", () => {
  for (const pathname of [
    "/api/agent/runs",
    "/api/projects",
    "/api/workspace-rules",
    "/api/rules",
    "/api/traces/upload",
    "/api/submit-trace",
    "/api/account/export",
    "/api/admin/submissions",
    "/api/auth/debug",
    "/api/walkthrough",
  ]) {
    assert.equal(reviewerDemoApiBlocked(pathname), true, pathname);
  }
  assert.equal(reviewerDemoApiBlocked("/api/referral"), false);
});

test("dashboard shell hosts the walkthrough and hides real workspace controls for reviewers", () => {
  const shell = read("src/components/product/ProductShell.tsx");
  assert.match(shell, /<DashboardWalkthrough/);
  assert.match(shell, /reviewerDemo=\{reviewerDemo\}/);
  assert.match(shell, /How OathLock works/);
  assert.match(shell, /reviewerDemo \? "YC demo workspace"/);
  assert.match(shell, /reviewerDemo \? reviewerItems : items/);
  assert.match(shell, /\["\/dashboard\/help", "Help", "help"\]/);
  assert.match(shell, /WalkthroughTrigger mode="reopened"/);
});

test("walkthrough has distinct first-time and reopened modes", () => {
  const component = read("src/components/product/DashboardWalkthrough.tsx");
  assert.match(component, /type WalkthroughMode/);
  assert.match(component, /setMode\("first_time"\)/);
  assert.match(component, /mode === "reopened"/);
  assert.match(component, /aria-label="Close walkthrough"/);
  assert.match(component, /data-tour/);
  assert.match(component, /scrollIntoView/);
  assert.match(component, /You completed the OathLock demo flow: rules, controlled run, evidence, Run Passport, comparison, and review decision\./);
  assert.match(component, /Go to Dashboard/);
});

test("walkthrough persists boolean and completion timestamp with an explicit local fallback", () => {
  const component = read("src/components/product/DashboardWalkthrough.tsx");
  const route = read("src/app/api/walkthrough/route.ts");
  const schema = read("supabase-schema.sql");
  assert.match(component, /WALKTHROUGH_STORAGE_KEY/);
  assert.match(component, /window\.localStorage\.setItem\(WALKTHROUGH_STORAGE_KEY, "true"\)/);
  assert.match(component, /fetch\("\/api\/walkthrough"/);
  assert.match(route, /\.from\("user_settings"\)/);
  assert.match(route, /walkthrough_completed: true/);
  assert.match(route, /walkthrough_completed_at: completedAt/);
  assert.match(route, /persistence: "local"/);
  assert.match(schema, /walkthrough_completed BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.match(schema, /walkthrough_completed_at TIMESTAMPTZ/);
  assert.match(schema, /Users can insert own settings/);
});

test("reviewer dashboard is interactive, seeded, redacted, and local-only", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  const demo = read("src/components/product/ReviewerDemoWorkspace.tsx");
  assert.match(page, /isReviewerDemoAppMetadata/);
  assert.match(page, /<ReviewerDemoWorkspace/);
  assert.match(demo, /Start demo walkthrough/);
  assert.match(demo, /Demo workspace\. Seeded\/redacted evidence\. Review aid only\./);
  assert.match(
    demo,
    /OathLock records rules, evidence, and review decisions\. It does not prove code correctness\./,
  );
  assert.match(demo, /Demo choice — stored only in this page state/);
  assert.match(demo, /completedActionIds/);
  assert.match(demo, /WALKTHROUGH_DEMO_ACTION_EVENT/);
  assert.match(demo, /DEMO_DECISIONS\.map/);
  for (const selector of [
    "nav-rules", "rules-panel", "nav-runs", "controlled-run-panel", "nav-evidence", "evidence-panel",
    "nav-passport", "run-passport-panel", "nav-compare", "comparison-panel", "nav-review",
    "review-decision-panel", "review-approve", "review-needs-changes", "review-reject",
  ]) {
    assert.match(demo, new RegExp(`"${selector}"`));
  }
  assert.doesNotMatch(demo, /fetch\(/);
});

test("Help page explains the product and relaunches in reopened mode", () => {
  const help = read("src/app/dashboard/help/page.tsx");
  assert.match(help, /How OathLock works/);
  assert.match(help, /Restart guided walkthrough/);
  assert.match(help, /tour="help-restart-walkthrough"/);
  assert.match(help, /mode="reopened"/);
  assert.match(help, /What is a Run Passport\?/);
  assert.match(help, /What evidence should I submit\?/);
  assert.match(help, /What rules should I create\?/);
  assert.match(help, /What does OathLock not prove\?/);
  assert.match(help, /A Run Passport is a review record for an AI coding-agent session/);
  assert.match(help, /OathLock does not prove code correctness, replace code review, or guarantee safety/);
});

test("proxy enforces reviewer_demo route and API restrictions server-side", () => {
  const proxy = read("src/lib/supabase/proxy.ts");
  assert.match(proxy, /isReviewerDemoClaims/);
  assert.match(proxy, /reviewerDemoPageDestination/);
  assert.match(proxy, /reviewerDemoApiBlocked/);
  assert.match(proxy, /status: 403/);
});
