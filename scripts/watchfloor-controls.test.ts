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

test("the Watchfloor has no blocking walkthrough overlay", () => {
  assert.ok(!existsSync(resolve(root, "src/components/product/DashboardWalkthrough.tsx")));
  assert.doesNotMatch(read("src/components/product/ProductShell.tsx"), /walkthrough|data-tour/i);
});

test("the Watchfloor is live: self-refresh, tab badge, ticking clocks, opt-in notifications", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  // Poll-refresh only while the tab is visible.
  assert.match(workspace, /document\.visibilityState === "visible"/);
  assert.match(workspace, /router\.refresh\(\)/);
  assert.match(workspace, /visibilitychange/);
  assert.match(workspace, /window\.addEventListener\("focus"/);
  assert.match(workspace, /LIVE_REFRESH_INTERVAL_MS/);
  assert.match(workspace, /IDLE_REFRESH_INTERVAL_MS/);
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

test("the strip board places every run in the bay matching its real state", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.match(workspace, /function StripBoard/);
  // Bays mirror the shared state machine; strips never claim a fake stage.
  assert.match(workspace, /\{ id: "working", label: "Working" \}/);
  assert.match(workspace, /\{ id: "evidence", label: "Evidence" \}/);
  assert.match(workspace, /\{ id: "approval", label: "Decision" \}/);
  assert.match(workspace, /item\.state\.stage === bay\.id/);
  // The DECISION bay is the human queue; the single Approval Center trigger
  // lives in the control strip, not duplicated per-bay.
  assert.match(workspace, /wf-decisions-btn/);
  assert.ok(!/wf-queue-open/.test(workspace), "the bay head must not duplicate the Approval Center button");
  // The RECORDED bay is the Run Ledger, fed only runs that left the floor.
  assert.match(workspace, /const recordedRuns = /);
  assert.match(workspace, /stage === "record"/);
});
