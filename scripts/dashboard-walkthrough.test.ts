import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  DEMO_CHECKLIST,
  WALKTHROUGH_STORAGE_KEY,
  WALKTHROUGH_STEPS,
} from "../src/lib/dashboard-walkthrough.ts";
import {
  isReviewerDemoAppMetadata,
  isReviewerDemoClaims,
  reviewerDemoApiBlocked,
  reviewerDemoPageDestination,
} from "../src/lib/reviewer-demo-access.ts";

const root = process.cwd();
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

test("walkthrough uses the requested completion key and six-step product loop", () => {
  assert.equal(WALKTHROUGH_STORAGE_KEY, "oathlock_walkthrough_completed");
  assert.deepEqual(
    WALKTHROUGH_STEPS.map((step) => step.title),
    [
      "Start with repo rules",
      "Run through controlled handoff",
      "Submit approved evidence",
      "Create a Run Passport",
      "Compare runs",
      "Human review before trust",
    ],
  );
  assert.equal(WALKTHROUGH_STEPS.length, 6);
  assert.match(WALKTHROUGH_STEPS[2].body, /approved\/redacted evidence/);
  assert.match(WALKTHROUGH_STEPS[5].body, /does not replace code review/);
});

test("demo checklist links every required task to an explicitly seeded workspace target", () => {
  assert.deepEqual(
    DEMO_CHECKLIST.map((item) => item.label),
    [
      "View active repo rules",
      "Start or inspect a controlled run",
      "Review submitted evidence",
      "Open a Run Passport",
      "Compare two runs",
      "Make a human review decision",
    ],
  );
  assert.ok(DEMO_CHECKLIST.every((item) => item.href.startsWith("/dashboard/agents#demo-")));
  assert.ok(DEMO_CHECKLIST.every((item) => item.seeded));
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
});

test("walkthrough persists to user settings with an explicit local fallback", () => {
  const component = read("src/components/product/DashboardWalkthrough.tsx");
  const route = read("src/app/api/walkthrough/route.ts");
  const schema = read("supabase-schema.sql");
  assert.match(component, /WALKTHROUGH_STORAGE_KEY/);
  assert.match(component, /window\.localStorage\.setItem\(WALKTHROUGH_STORAGE_KEY, "true"\)/);
  assert.match(component, /fetch\("\/api\/walkthrough"/);
  assert.match(route, /\.from\("user_settings"\)/);
  assert.match(route, /walkthrough_completed: true/);
  assert.match(route, /persistence: "local"/);
  assert.match(schema, /walkthrough_completed BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.match(schema, /Users can insert own settings/);
});

test("reviewer dashboard is seeded, redacted, and explicit about review-aid limits", () => {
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
  assert.doesNotMatch(demo, /fetch\(/);
});

test("proxy enforces reviewer_demo route and API restrictions server-side", () => {
  const proxy = read("src/lib/supabase/proxy.ts");
  assert.match(proxy, /isReviewerDemoClaims/);
  assert.match(proxy, /reviewerDemoPageDestination/);
  assert.match(proxy, /reviewerDemoApiBlocked/);
  assert.match(proxy, /status: 403/);
});
