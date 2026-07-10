import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { buildRunContract } from "../src/lib/run-contract-service.ts";

const root = process.cwd();
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

test("Run Contract v1 describes a bounded permission mode without claiming enforcement", () => {
  const contract = buildRunContract({
    task: "Update the Approval Center layout",
    preflightStatus: "warned",
    preflightRisk: "medium",
    activeRuleCount: 3,
  });

  assert.equal(contract.permissionMode, "Guarded change");
  assert.match(contract.summary, /3 active rules/i);
  assert.match(contract.prompt, /Permission mode: Guarded change/);
  assert.match(contract.prompt, /This is a run contract, not an execution sandbox\./);
  assert.ok(!contract.prompt.includes("guaranteed"));
});

test("the Run Contract permission mode surfaces in the controlled handoff", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.match(workspace, /Run Contract/);
  assert.match(workspace, /handoff\.runContract\.permissionMode/);
  assert.match(workspace, /Copy Run Contract prompt/);
});

test("the Watchfloor stays opinionated: no layout preferences, no bulk review", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.ok(!/watchfloor-preferences|WATCHFLOOR_PREFERENCES|Arrange Watchfloor/.test(workspace), "layout preference chrome must stay removed");
  assert.ok(!/review-bulk|Approve all routine|isRoutineApproval/.test(workspace), "bulk review must stay removed — every review record is an individual human decision");
  assert.ok(!existsSync(resolve(root, "src/lib/watchfloor-preferences.ts")));
  assert.ok(!existsSync(resolve(root, "src/app/api/watchfloor-preferences")));
  assert.ok(!existsSync(resolve(root, "src/app/api/agent/runs/review-bulk")));
  assert.ok(!/watchfloor_preferences/.test(read("supabase-schema.sql")));
});

test("the first-run walkthrough stays open while reopened mode can close", () => {
  const walkthrough = read("src/components/product/DashboardWalkthrough.tsx");
  assert.match(walkthrough, /aria-label="Close walkthrough"/);
  assert.match(walkthrough, /mode === "reopened"/);
  assert.match(walkthrough, /onClick=\{\(\) => setOpen\(false\)\}/);
});

test("the Watchfloor is live: self-refresh, tab badge, ticking clocks, opt-in notifications", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  // Poll-refresh only while the tab is visible.
  assert.match(workspace, /document\.visibilityState === "visible"/);
  assert.match(workspace, /router\.refresh\(\)/);
  // Tab title carries the pending-decision count.
  assert.match(workspace, /\(\$\{pendingDecisions\}\) OathLock — The Watchfloor/);
  // Elapsed timer on the live run and a relative-time tick.
  assert.match(workspace, /function ElapsedTimer/);
  assert.match(workspace, /setClock/);
  // Notifications are opt-in and only fire when the pending count rises.
  assert.match(workspace, /Notification\.requestPermission/);
  assert.match(workspace, /Notification\.permission === "granted"/);
  assert.match(workspace, /pendingDecisions > prevPendingRef\.current/);
});

test("the Decision Queue surfaces waiting human decisions without duplicating the drawer", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.match(workspace, /function DecisionQueue/);
  assert.match(workspace, /if \(visible\.length === 0\) return null;/);
  assert.match(workspace, /Human Decision · \{approvals\.length\} waiting/);
  assert.match(workspace, /Open Approval Center/);
});
