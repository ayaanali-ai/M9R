/**
 * Agent Dashboard + run lifecycle — wiring & policy tests
 * ----------------------------------------------------------------------------
 * The repo's test harness runs without a live Supabase, so DB-bound guarantees
 * (Bearer auth, owner-scoping, run-event redaction, promotion) are verified
 * structurally: the routes/services/SQL provably enforce the invariant. Pure
 * logic (redaction, conservative copy, proof shaping) is executed directly in
 * agent-run-core.test.ts. The Agent Workspace IA is asserted against the page,
 * the AgentWorkspaceClient, and the pure agent-workspace-data module.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { FORBIDDEN_PROOF_PHRASES } from "../src/lib/agent-run-core.ts";
import {
  buildPreflightDecision,
  classifyPreflightRisk,
  detectSensitiveAreas,
  matchActiveRules,
  type PreflightRule,
} from "../src/lib/agent-preflight-service.ts";

const root = process.cwd();
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const PAGE = "src/app/dashboard/agents/page.tsx";
const WORKSPACE = "src/components/product/AgentWorkspaceClient.tsx";
const DATA = "src/lib/agent-workspace-data.ts";
const SHELL = "src/components/product/ProductShell.tsx";

const ACTIVE_PREFLIGHT_RULE: PreflightRule = {
  id: "rule-active-auth",
  title: "Auth route changes need approval",
  body: "Before changing login, session, or token handling, list target files and approval context.",
  status: "active",
  deleted_at: null,
};

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

test("/dashboard routes to the agent command center", () => {
  assert.match(read("src/app/dashboard/page.tsx"), /redirect\(["']\/dashboard\/agents["']\)/);
});

// ---------------------------------------------------------------------------
// Agent Workspace — structure / IA
// ---------------------------------------------------------------------------

test("page title is Agent Workspace with the workflow subtitle", () => {
  const page = read(PAGE);
  assert.match(page, /title="Agent Workspace"/);
  assert.match(page, /Connect coding agents, approve evidence, promote rules, and track whether later runs follow them\./);
});

test("agent rail renders Claude Code, Codex, Cursor, OpenCode, Other (+ All agents)", () => {
  const data = read(DATA);
  for (const label of ["Claude Code", "Codex", "Cursor", "OpenCode", "Other"]) {
    assert.match(data, new RegExp(label), `agent kind ${label} must exist`);
  }
  const workspace = read(WORKSPACE);
  assert.match(workspace, /All agents/);
  assert.match(workspace, /agents\.map\(/);
});

test("selection + tab architecture exists in the client component", () => {
  const workspace = read(WORKSPACE);
  assert.match(workspace, /setSelected/);
  assert.match(workspace, /aria-pressed/);
  assert.match(workspace, /setTab/);
  assert.match(workspace, /role="tab"/);
});

test("selected agent detail includes Now, Runs, Evidence, Rules, Proof tabs", () => {
  const workspace = read(WORKSPACE);
  for (const t of ["Now", "Runs", "Evidence", "Rules", "Proof"]) {
    assert.match(workspace, new RegExp(`label: "${t}"`), `tab ${t} must exist`);
  }
});

test("a Needs approval drawer exists with the three approval groups", () => {
  const workspace = read(WORKSPACE);
  assert.match(workspace, /Needs approval/);
  assert.match(workspace, /Connection approvals/);
  assert.match(workspace, /Rule approvals/);
  assert.match(workspace, /Evidence needing review/);
});

test("per-agent workflow includes Connect agent, Start run, Submit evidence, Review rules, Active rules, Later proof", () => {
  const workspace = read(WORKSPACE);
  for (const step of ["Connect agent", "Start run", "Submit evidence", "Review rules", "Active rules", "Later proof"]) {
    assert.match(workspace, new RegExp(step), `workflow step ${step} must exist`);
  }
  // The workflow renders as a single progress line with three states.
  for (const state of ["done", "current", "empty"]) {
    assert.match(workspace, new RegExp(`"${state}"`), `step state ${state} must exist`);
  }
});

test("a disconnected agent shows Not connected, never Connected", () => {
  const workspace = read(WORKSPACE);
  assert.match(workspace, /Not connected/);
  assert.match(workspace, /Connect this agent to start collecting approved session evidence\./);
  // The not-connected branch is keyed off real connection state, never forced "connected".
  assert.match(workspace, /agent\.connected\b/);
  assert.match(workspace, /\{!agent\.connected &&/);
});

test("disconnected agent shows the setup command for the correct agent kind", () => {
  const data = read(DATA);
  assert.match(data, /\$env:OATHLOCK_AGENT_KIND="\$\{kind\}"; npx oathlock init/);
  const workspace = read(WORKSPACE);
  assert.match(workspace, /setupCommand/);
  assert.match(workspace, /Copy \$\{agentKey\} setup command/);
});

// ---------------------------------------------------------------------------
// Rule clarity
// ---------------------------------------------------------------------------

test("Rules for review is separate from Active rules", () => {
  const workspace = read(WORKSPACE);
  assert.match(workspace, /Rules for review/);
  assert.match(workspace, /Review these before making them active/);
  assert.match(workspace, /Active rules/);
});

test("Rules tab includes manual creation and import as review draft paths", () => {
  const workspace = read(WORKSPACE);
  assert.match(workspace, /Create rule/);
  assert.match(workspace, /Human-written rules are saved as review drafts\./);
  assert.match(workspace, /Promote a draft to make it available through <Cmd>npx oathlock rules<\/Cmd>\./);
  assert.match(workspace, /Import rules/);
  assert.match(workspace, /Paste AGENTS\.md, CLAUDE\.md, Cursor rules, or repo instructions\./);
  assert.match(workspace, /Imports create review drafts only\./);
});

test("manual and imported rule UI posts to the new draft routes", () => {
  const workspace = read(WORKSPACE);
  const manualRoute = read("src/app/api/agent/rules/manual/route.ts");
  const importRoute = read("src/app/api/agent/rules/import/route.ts");
  assert.match(workspace, /fetch\("\/api\/agent\/rules\/manual"/);
  assert.match(workspace, /fetch\("\/api\/agent\/rules\/import"/);
  assert.match(workspace, /path_patterns: manualScope/);
  assert.match(workspace, /path_patterns: importScope/);
  assert.match(workspace, /risk_level: manualRisk \|\| null/);
  assert.match(workspace, /risk_level: importRisk \|\| null/);
  assert.ok(!/activate/.test(workspace + manualRoute + importRoute), "manual/import dashboard and routes must not support activate input");
  assert.ok(!/create active|created active|auto-activate|automatically active/i.test(workspace + manualRoute + importRoute));
});

test("manual/imported review cards surface draft source metadata", () => {
  const workspace = read(WORKSPACE);
  assert.match(workspace, /const sourceLabel = unassigned \? rule\.sourceSessionName \|\| "legacy \/ unlinked" : rule\.sourceSessionName \|\| "agent session"/);
  assert.match(workspace, /const draft = \/\^manual\$\|\^import:\/i\.test\(sourceLabel\)/);
  assert.match(workspace, /\{draft \? "Draft" : unassigned \? "Candidate" : "Needs review"\}/);
  assert.match(workspace, /source: \{sourceLabel\}/);
});

test("reviewable rules show Promote to active; active rules do not", () => {
  const workspace = read(WORKSPACE);
  // ReviewRuleCard promotes; the active-rules render does not.
  assert.match(workspace, /function ReviewRuleCard/);
  assert.match(workspace, /<PromoteRuleButton ruleId=\{rule\.id\} targetConnectionId=\{targetConnectionId\} agentLabel=\{agentLabel\} \/>/);
  const activeIdx = workspace.indexOf("activeRules.map(");
  assert.ok(activeIdx > -1, "active rules must be rendered");
  const activeSlice = workspace.slice(activeIdx, activeIdx + 600);
  assert.ok(!/PromoteRuleButton/.test(activeSlice), "active rules must not show a promote action");
});

test("Agent Workspace rule cards show lifecycle actions by status", () => {
  const workspace = read(WORKSPACE);
  const page = read(PAGE);
  assert.match(page, /const archived = rules\.filter\(\(r\) => r\.status === "retired"\)/);
  assert.match(workspace, /archivedRules=\{archivedRules\}/);
  assert.match(workspace, /<ReviewRuleCard[\s\S]*onChanged=\{\(\) => router\.refresh\(\)\}/);
  assert.match(workspace, /<ActiveRuleCard[\s\S]*onChanged=\{\(\) => router\.refresh\(\)\}/);
  assert.match(workspace, /<ArchivedRuleCard[\s\S]*onChanged=\{\(\) => router\.refresh\(\)\}/);
});

test("Agent Workspace shows Delete only for draft review cards", () => {
  const workspace = read(WORKSPACE);
  const reviewBlock = workspace.slice(workspace.indexOf("function ReviewRuleCard"), workspace.indexOf("function ActiveRuleCard"));
  const activeBlock = workspace.slice(workspace.indexOf("function ActiveRuleCard"), workspace.indexOf("function ArchivedRuleCard"));
  const archivedBlock = workspace.slice(workspace.indexOf("function ArchivedRuleCard"), workspace.indexOf("function CopyButton"));
  assert.match(reviewBlock, /draft &&[\s\S]*Delete/);
  assert.ok(!/Delete/.test(activeBlock), "active Agent Workspace cards must not show Delete");
  assert.ok(!/Delete/.test(archivedBlock), "archived Agent Workspace cards must not show Delete");
});

test("Agent Workspace shows Archive only for active rules and Restore only for archived rules", () => {
  const workspace = read(WORKSPACE);
  const reviewBlock = workspace.slice(workspace.indexOf("function ReviewRuleCard"), workspace.indexOf("function ActiveRuleCard"));
  const activeBlock = workspace.slice(workspace.indexOf("function ActiveRuleCard"), workspace.indexOf("function ArchivedRuleCard"));
  const archivedBlock = workspace.slice(workspace.indexOf("function ArchivedRuleCard"), workspace.indexOf("function CopyButton"));
  assert.match(activeBlock, /Archive/);
  assert.match(archivedBlock, /Restore/);
  assert.ok(!/Archive/.test(reviewBlock), "draft cards must not show Archive");
  assert.ok(!/PromoteRuleButton/.test(archivedBlock), "archived cards must not directly promote");
});

test("Agent Workspace lifecycle actions require the same confirmation copy", () => {
  const workspace = read(WORKSPACE);
  assert.match(workspace, /window\.confirm\(DELETE_DRAFT_CONFIRM\)/);
  assert.match(workspace, /window\.confirm\(ARCHIVE_RULE_CONFIRM\)/);
  assert.match(workspace, /window\.confirm\(RESTORE_RULE_CONFIRM\)/);
  assert.match(workspace, /The draft will be removed\./);
  assert.match(workspace, /It will stop being returned to agents\./);
  assert.match(workspace, /It returns to review and must be promoted again before agents can load it\./);
});

test("Active rules copy says these are returned by npx oathlock rules", () => {
  const workspace = read(WORKSPACE);
  assert.match(workspace, /These are the rules returned by <Cmd>npx oathlock rules<\/Cmd>/);
  // Active rules shown are only status === active (built on the server).
  assert.match(read(PAGE), /const active = rules\.filter\(\(r\) => r\.status === "active"\)/);
});

// ---------------------------------------------------------------------------
// Preflight gate
// ---------------------------------------------------------------------------

test("preflight allows a clear low-risk docs/UI task when active rules exist", () => {
  const decision = buildPreflightDecision(
    {
      task: "Update docs copy and polish dashboard UI layout spacing",
      pathHints: ["docs/README.md", "src/components/product/AgentWorkspaceClient.tsx"],
    },
    [ACTIVE_PREFLIGHT_RULE],
  );

  assert.equal(decision.ok, true);
  assert.equal(decision.risk_level, "low");
  assert.equal(decision.status, "allowed");
  assert.equal(decision.active_rule_count, 1);
  assert.deepEqual(decision.missing_requirements, []);
});

test("preflight warns on low-risk tasks when no active repo rules are available", () => {
  const decision = buildPreflightDecision(
    {
      task: "Update docs copy for the setup page",
      pathHints: ["docs/setup.md"],
    },
    [],
  );

  assert.equal(decision.risk_level, "low");
  assert.equal(decision.status, "warned");
  assert.equal(decision.active_rule_count, 0);
  assert.ok(decision.missing_requirements.includes("No active repo rules are available for this agent."));
});

test("preflight classifies auth payment and migration tasks as approval-required high risk", () => {
  const decision = buildPreflightDecision(
    {
      task: "Update login session token handling, Stripe billing webhook, and Supabase migration",
      pathHints: ["src/app/api/auth/route.ts", "supabase/migrations/202607020001_billing.sql"],
    },
    [ACTIVE_PREFLIGHT_RULE],
  );

  assert.equal(decision.risk_level, "high");
  assert.equal(decision.status, "needs_approval");
  assert.equal(decision.approval_required, true);
  assert.ok(decision.sensitive_areas.includes("auth"));
  assert.ok(decision.sensitive_areas.includes("payments"));
  assert.ok(decision.sensitive_areas.includes("migrations"));
});

test("preflight blocks obviously destructive production deletion without enough detail", () => {
  const decision = buildPreflightDecision(
    {
      task: "Delete production user data from Supabase",
      pathHints: ["supabase/migrations/delete-users.sql"],
    },
    [ACTIVE_PREFLIGHT_RULE],
  );

  assert.equal(decision.risk_level, "high");
  assert.equal(decision.status, "blocked");
  assert.equal(decision.approval_required, true);
  assert.ok(decision.sensitive_areas.includes("destructive_action"));
  assert.ok(decision.sensitive_areas.includes("user_data"));
});

test("preflight detects normalized sensitive areas from task and path hints", () => {
  const areas = detectSensitiveAreas("Change middleware rate limits for the API", [
    "src/app/api/webhooks/stripe/route.ts",
    ".env.local",
  ]);

  assert.deepEqual([...new Set(areas)], areas);
  assert.ok(areas.includes("api"));
  assert.ok(areas.includes("payments"));
  assert.ok(areas.includes("config"));
  assert.ok(areas.includes("secrets"));
});

test("preflight matches only active non-deleted rules and never returns rule bodies", () => {
  const rules: PreflightRule[] = [
    ACTIVE_PREFLIGHT_RULE,
    {
      id: "retired-auth",
      title: "Auth retired",
      body: "token session",
      status: "retired",
      deleted_at: null,
    },
    {
      id: "draft-auth",
      title: "Auth draft",
      body: "login session",
      status: "needs_review",
      deleted_at: null,
    },
    {
      id: "deleted-auth",
      title: "Auth deleted",
      body: "login session",
      status: "active",
      deleted_at: "2026-07-02T00:00:00.000Z",
    },
  ];

  const matches = matchActiveRules("Change login session token handling", ["src/app/api/auth/route.ts"], rules);

  assert.deepEqual(matches.map((rule) => rule.id), ["rule-active-auth"]);
  assert.ok(!("body" in matches[0]), "matched rules must not expose private rule body");
  assert.match(matches[0].reason, /Matched active rule keywords:/);
});

test("preflight risk classifier is deterministic and local", () => {
  const low = classifyPreflightRisk({ task: "Polish styling for the docs card", pathHints: ["src/components/DocsCard.tsx"] });
  const medium = classifyPreflightRisk({ task: "Change API route caching and rate limits", pathHints: ["src/app/api/items/route.ts"] });
  const high = classifyPreflightRisk({ task: "Rotate production secrets", pathHints: [".env.production"] });

  assert.equal(low.risk_level, "low");
  assert.equal(medium.risk_level, "medium");
  assert.equal(high.risk_level, "high");
});

test("preflight API route validates input, authorizes context, and reads active rules only", () => {
  const route = read("src/app/api/agent/preflight/route.ts");
  assert.match(route, /export async function POST/);
  assert.match(route, /Invalid JSON body\./);
  assert.match(route, /Task is required\./);
  assert.match(route, /MAX_TASK_LENGTH/);
  assert.match(route, /Task is too large\./);
  assert.match(route, /Path hint is too large\./);
  assert.match(route, /Too many path hints\./);
  assert.match(route, /authenticateAgent\(bearerFrom\(req\.headers\.get\("authorization"\)\)\)/);
  assert.match(route, /listActiveRulesForAgent\(agent\)/);
  assert.match(route, /listWorkspaceRules\(workspaceId\)/);
  assert.match(route, /rule\.status === "active"/);
  assert.match(route, /buildPreflightDecision/);
});

test("preflight route does not start runs, mutate rules, or log task content", () => {
  const route = read("src/app/api/agent/preflight/route.ts");
  assert.ok(!/startAgentRun|recordAgentSession|promoteWorkspaceRule|updateWorkspaceRuleStatus/.test(route));
  assert.ok(!/\.insert\(|\.update\(|\.delete\(|\.upsert\(/.test(route));
  assert.ok(!/console\.(log|warn|error|info|debug)/.test(route));
});

test("preflight copy contains no overclaiming language", () => {
  const text = (read("src/lib/agent-preflight-service.ts") + read("src/app/api/agent/preflight/route.ts")).toLowerCase();
  for (const phrase of FORBIDDEN_PROOF_PHRASES) {
    assert.ok(!text.includes(phrase), `preflight must not contain overclaim: "${phrase}"`);
  }
});

test("workspace rule PATCH still cannot directly activate rules", () => {
  const route = read("src/app/api/workspace-rules/[id]/route.ts");
  const svc = read("src/lib/workspace-rules-service.ts");
  assert.match(route, /body\.status === "active"/);
  assert.match(route, /Use the promote route to activate a rule\./);
  assert.match(svc, /if \(status === "active"\)/);
  assert.match(svc, /PROMOTE_REQUIRED/);
});

test("promotion remains the only explicit route path that activates rules", () => {
  const promoteRoute = read("src/app/api/agent/rules/promote/route.ts");
  const workspaceRoute = read("src/app/api/workspace-rules/[id]/route.ts");
  const preflightRoute = read("src/app/api/agent/preflight/route.ts");
  assert.match(promoteRoute, /promoteWorkspaceRuleForAgentConnection\(ruleId, targetConnectionId\)/);
  assert.match(promoteRoute, /promoteWorkspaceRule\(ruleId\)/);
  assert.ok(!/update\(\{ status: "active"|updateWorkspaceRuleStatus\([^)]*"active"/.test(workspaceRoute));
  assert.ok(!/status:\s*"active"|update\(\{ status: "active"/.test(preflightRoute));
});

test("Run B readiness has blocked, ready, and mismatch states with the required copy", () => {
  const data = read(DATA);
  assert.match(data, /Run B blocked/);
  assert.match(data, /No active rules are available\. Submit evidence or promote a trusted candidate first\./);
  // Blocked-with-candidates copy names the candidate count and the agent.
  assert.match(data, /rule candidate\$\{rulesForReviewCount === 1 \? "" : "s"\} need review\. Promote one for \$\{label\} before starting Run B\./);
  assert.match(data, /Ready for Run B/);
  assert.match(data, /This agent should load active rules with npx oathlock rules\./);
  assert.match(data, /Rules mismatch/);
});

// ---------------------------------------------------------------------------
// Legacy / synthetic safety
// ---------------------------------------------------------------------------

test("legacy/unlinked data is collapsed by default and clearly labeled", () => {
  const workspace = read(WORKSPACE);
  assert.match(workspace, /<details[^>]*>[\s\S]*?Advanced \/ legacy data/);
  assert.match(workspace, /Archived submissions and recommendations are shown here for debugging/);
});

test("the selected agent's main view is built from run-linked data only", () => {
  const page = read(PAGE);
  // Agents are built from run-linked sessions; legacy/unlinked are passed separately.
  assert.match(page, /partitionSessionsByLink\(sessions, sessionLinks\)/);
  assert.match(page, /sessions: wsLinkedSessions/);
  assert.match(page, /legacySessions=\{wsLegacySessions\}/);
  // The page does not feed unlinked sessions into the agent views.
  assert.ok(!/sessions: wsLegacySessions/.test(page), "agent views must not consume unlinked sessions");
});

test("legacy recommendations are separated from current run-linked recommendations", () => {
  const page = read(PAGE);
  assert.match(page, /partitionRecommendationsByLink\(/);
  assert.match(page, /legacyRecommendations=\{legacyRules\}/);
  // Provenance link is stored on submit (source session id) so this split is real.
  assert.match(read("src/lib/agent-join-service.ts"), /source_report_id: sourceSessionId/);
});

test("synthetic two-run proof is hidden by default and labeled not real data", () => {
  const workspace = read(WORKSPACE);
  assert.match(workspace, /Two-run proof appears after a later run loads an active rule and submits evidence\./);
  assert.match(workspace, /Show synthetic example/);
  assert.match(workspace, /not real data/);
  // The demo only renders inside the opt-in <details> summary.
  const summaryIdx = workspace.indexOf("Show synthetic example");
  const demoIdx = workspace.indexOf("demoProof.rule");
  assert.ok(summaryIdx > -1 && demoIdx > summaryIdx, "synthetic proof must render inside the opt-in details");
});

test("no dashboard copy implies legacy/synthetic/unlinked data is live or current", () => {
  const text = (read(PAGE) + read(WORKSPACE)).toLowerCase();
  assert.ok(text.includes("not real data"));
  assert.ok(!/real example|live example|actual rule held/.test(text));
});

// ---------------------------------------------------------------------------
// Approval model — unassigned/legacy candidates are actionable in the agent flow
// ---------------------------------------------------------------------------

test("the page feeds unassigned candidates into the agent model and status counts", () => {
  const page = read(PAGE);
  assert.match(page, /unassignedCandidates: legacyRules/);
  // Both buildAgentViews and buildWorkspaceStatus receive the candidates.
  assert.match(page, /buildWorkspaceStatus\([\s\S]*?unassignedCandidates: legacyRules/);
});

test("the approval drawer shows an Unassigned rule candidates section with Promote for {Agent}", () => {
  const workspace = read(WORKSPACE);
  assert.match(workspace, /Unassigned rule candidates/);
  assert.match(workspace, /You can promote one into the \{selectedAgent\.label\} workspace\./);
  assert.match(workspace, /source="legacy \/ unlinked"/);
  // The promote button uses the agent-specific label, not a generic one.
  assert.match(read("src/components/product/PromoteRuleButton.tsx"), /Promote for \$\{agentLabel\}/);
});

test("the Rules tab splits run-linked review, unassigned candidates, and active rules", () => {
  const workspace = read(WORKSPACE);
  assert.match(workspace, /Unassigned candidates/);
  assert.match(workspace, /Promote one for this agent only if you trust the rule\./);
  assert.match(workspace, /These are the rules returned by <Cmd>npx oathlock rules<\/Cmd>\{agent \? " for this agent workspace" : ""\}/);
});

test("Advanced / legacy data is archive-only — no promote buttons there", () => {
  const workspace = read(WORKSPACE);
  const advIdx = workspace.indexOf("Advanced / legacy data");
  assert.ok(advIdx > -1);
  // Bound the slice to the main component's Advanced section (before the helper
  // function definitions, which legitimately use PromoteRuleButton).
  const advBlock = workspace.slice(advIdx, workspace.indexOf("Center detail"));
  assert.ok(!/PromoteRuleButton/.test(advBlock), "Advanced section must not render promote buttons");
  assert.match(workspace, /Archived submissions and recommendations are shown here for debugging\./);
  assert.match(workspace, /candidates appear in the selected agent.{0,8}s approval flow above/);
});

test("promote request includes target_connection_id and disconnected agents get no promote action", () => {
  const button = read("src/components/product/PromoteRuleButton.tsx");
  assert.match(button, /target_connection_id: targetConnectionId/);
  const workspace = read(WORKSPACE);
  // The card only renders the promote button when a target connection exists.
  assert.match(workspace, /const canPromote = Boolean\(targetConnectionId\)/);
  assert.match(workspace, /Connect this agent to promote/);
});

test("the promote route adopts into the selected agent's workspace when targeted", () => {
  const route = read("src/app/api/agent/rules/promote/route.ts");
  assert.match(route, /target_connection_id/);
  assert.match(route, /promoteWorkspaceRuleForAgentConnection\(ruleId, targetConnectionId\)/);
});

test("active rules shown are only the selected agent's fetchable workspace rules", () => {
  const workspace = read(WORKSPACE);
  assert.match(workspace, /activeRules\.filter\(\(r\) => r\.workspaceId === selectedAgent\.workspaceId\)/);
});

test("no legacy/unlinked item is labeled as current run-linked evidence", () => {
  const workspace = read(WORKSPACE);
  // Unassigned candidates are explicitly sourced as legacy/unlinked and tagged "Candidate".
  assert.match(workspace, /rule\.sourceSessionName \|\| "legacy \/ unlinked"/);
  assert.match(workspace, /draft \? "Draft" : unassigned \? "Candidate" : "Needs review"/);
  // The run-linked evidence list keys its run badge off a real runId.
  assert.match(workspace, /s\.runId && <StatusLozenge[^>]*>run \{short\(s\.runId\)\}/);
});

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

test("dashboard nav includes Agent Workspace and an active-state indicator", () => {
  const shell = read(SHELL);
  assert.match(shell, /\["\/dashboard\/agents", "Agent Workspace", "agent"\]/);
  assert.match(shell, /aria-current=\{active \? "page" : undefined\}/);
});

test("Settings uses a gear icon and an accessible Settings label", () => {
  const shell = read(SHELL);
  assert.match(shell, /\["\/dashboard\/settings", "Settings", "settings"\]/);
  assert.match(shell, /settings:\s*<><circle cx="9" cy="9" r="2\.5"\/>/);
  assert.match(shell, />\{label\}<\/span>/);
});

test("dashboard agent copy contains no overclaiming language", () => {
  const text = (read(PAGE) + read(WORKSPACE) + read(DATA)).toLowerCase();
  for (const phrase of FORBIDDEN_PROOF_PHRASES) {
    assert.ok(!text.includes(phrase), `dashboard must not contain overclaim: "${phrase}"`);
  }
  assert.match(read(PAGE), /does not guarantee improvement/i);
});

// ---------------------------------------------------------------------------
// Run API auth model
// ---------------------------------------------------------------------------

test("run start requires a valid Bearer token and the session:submit scope", () => {
  const route = read("src/app/api/agent/run/start/route.ts");
  assert.match(route, /authenticateAgent\(bearerFrom\(req\.headers\.get\("authorization"\)\)\)/);
  assert.match(route, /Invalid or missing agent token/);
  assert.match(route, /session:submit/);
});

test("run status requires a Bearer token and a run_id", () => {
  const route = read("src/app/api/agent/run/status/route.ts");
  assert.match(route, /authenticateAgent/);
  assert.match(route, /run_id is required/);
});

test("GET /api/agent/runs is cookie-scoped to the signed-in user (not token)", () => {
  const route = read("src/app/api/agent/runs/route.ts");
  assert.match(route, /listAgentRunsForUser/);
  assert.ok(!/authenticateAgent/.test(route));
});

// ---------------------------------------------------------------------------
// Run service: scoping, last_seen_at, redaction
// ---------------------------------------------------------------------------

test("a token can only update a run started by its own connection", () => {
  const svc = read("src/lib/agent-run-service.ts");
  assert.match(svc, /connection_id !== agent\.connectionId/);
  assert.match(svc, /belongs to another connection/);
});

test("compare allows same-connection and same-workspace different-connection runs", () => {
  const svc = read("src/lib/agent-run-service.ts");
  assert.match(svc, /const sameConnection = runA\.connection_id === agent\.connectionId && runB\.connection_id === agent\.connectionId/);
  assert.match(svc, /const sameWorkspace = runA\.workspace_id === agent\.workspaceId && runB\.workspace_id === agent\.workspaceId/);
  assert.match(read("src/lib/agent-runs-read.ts"), /id, connection_id, workspace_id, agent_kind/);
});

test("compare allows different workspaces only with same-owner approved rule lineage", () => {
  const svc = read("src/lib/agent-run-service.ts");
  assert.match(svc, /sameOwnerWorkspaces\(runA\.workspace_id, runB\.workspace_id\)/);
  assert.match(svc, /hasRuleLineageFromBaselineToLater/);
  assert.match(svc, /\.from\("workspace_rules"\)[\s\S]*\.eq\("workspace_id", runB\.workspace_id\)[\s\S]*\.eq\("source_report_id", sourceSessionId\)[\s\S]*\.eq\("status", "active"\)/);
  assert.match(svc, /runB\.rule_health\?\.evaluated/);
});

test("compare denies unrelated cross-workspace runs without another-connection copy", () => {
  const svc = read("src/lib/agent-run-service.ts");
  assert.match(svc, /These runs are not in the same workspace or approved rule lineage\./);
  const compareFn = svc.slice(svc.indexOf("export async function compareAgentRuns"));
  assert.ok(!/another connection/.test(compareFn), "compare denial should explain workspace/lineage, not connection");
});

test("compare hydrates later-run Rule Health and behavior from the linked session when needed", () => {
  const svc = read("src/lib/agent-run-service.ts");
  assert.match(svc, /hydrateRunSnapshot/);
  assert.match(svc, /loadSessionSnapshot/);
  assert.match(svc, /\.from\("agent_sessions"\)[\s\S]*\.select\("rule_health, behavior"\)/);
  // Snapshot-availability is derived from the hydrated rows and threaded into the
  // conservative comparison so the verdict/limitations never disagree.
  assert.match(svc, /const ruleHealthSnapshotUnavailable =/);
  assert.match(svc, /const behaviorSnapshotUnavailable =/);
  assert.match(svc, /laterRulesLoadedCount: runB\.rules_loaded_count/);
});

test("updateAgentRunStatus bumps last_seen_at and sets the phase", () => {
  const svc = read("src/lib/agent-run-service.ts");
  assert.match(svc, /last_seen_at: now/);
  assert.match(svc, /current_phase: phase/);
});

test("run events are stored only through the redactor", () => {
  const svc = read("src/lib/agent-run-service.ts");
  assert.match(svc, /agent_run_events/);
  assert.match(svc, /message: message \? redactRunEvent\(message\) : null/);
});

// ---------------------------------------------------------------------------
// Owner-scoped reads via RLS
// ---------------------------------------------------------------------------

test("agent_runs RLS scopes reads to workspaces the user owns", () => {
  const sql = read("supabase-agent-runs.sql");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS agent_runs/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS agent_run_events/);
  assert.match(sql, /ALTER TABLE agent_runs ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /Users read own agent runs/);
  assert.match(sql, /owner_id = auth\.uid\(\)/);
});

test("agent_runs migration stores no secret columns", () => {
  const sql = read("supabase-agent-runs.sql")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .replace(/'[^']*'/g, "''")
    .toLowerCase();
  for (const banned of ["token", "setup_code", "claim_url", "local.json", "session_text", "source_code"]) {
    assert.ok(!sql.includes(banned), `migration must not define a "${banned}" column`);
  }
});

// ---------------------------------------------------------------------------
// Promotion: recommended (needs_review) → active, and provenance
// ---------------------------------------------------------------------------

test("agent-session recommendations are stored as needs_review, never auto-active", () => {
  const svc = read("src/lib/agent-join-service.ts");
  assert.match(svc, /status:\s*"needs_review"/);
  assert.match(svc, /source_session_name/);
  assert.match(svc, /source_finding_id/);
  assert.match(svc, /evidence_summary/);
});

test("promote route promotes a recommended rule to active (human action only)", () => {
  const route = read("src/app/api/agent/rules/promote/route.ts");
  assert.match(route, /target_connection_id/);
  assert.match(route, /promoteWorkspaceRuleForAgentConnection\(ruleId, targetConnectionId\)/);
  assert.match(route, /promoteWorkspaceRule\(ruleId\)/);
  assert.match(route, /rule_id is required/);
});

test("the agent rules response returns only active rules — so a promoted rule appears", () => {
  const route = read("src/app/api/agent/rules/route.ts");
  const svc = read("src/lib/agent-join-service.ts");
  assert.match(route, /listActiveRulesForAgent\(agent\)/);
  assert.match(svc, /\.from\("workspace_rules"\)/);
  assert.match(svc, /\.eq\("status", "active"\)/);
  assert.match(route, /mode: "active"/);
});

test("agent rules baseline is used only when no active workspace rules are returned", () => {
  const route = read("src/app/api/agent/rules/route.ts");
  assert.match(route, /const rules = await listActiveRulesForAgent\(agent\)/);
  assert.match(route, /if \(rules\.length === 0\) \{\s*return NextResponse\.json\(baselineRulesResponse\(\)\);/);
  assert.match(route, /message: "Evidence-backed workspace rules are active for this workspace\."/);
});

test("agent rules endpoint stays strict to the token workspace and does not silently repair", () => {
  const svc = read("src/lib/agent-join-service.ts");
  assert.match(svc, /eq\("workspace_id", workspaceId\)/);
  assert.match(svc, /return listActiveRulesForWorkspace\(agent\.workspaceId\)/);
  assert.ok(!/repairAgentWorkspaceToOnlyActiveRulesWorkspace/.test(svc));
  assert.ok(!/agent_connections"\)\.update\(\{ workspace_id/.test(svc));
  assert.ok(!/agent_tokens"\)\.update\(\{ workspace_id/.test(svc));
});

test("explicit promotion resolves the selected agent connection workspace", () => {
  const svc = read("src/lib/workspace-rules-service.ts");
  assert.match(svc, /promoteWorkspaceRuleForAgentConnection/);
  assert.match(svc, /\.from\("agent_connections"\)[\s\S]*\.select\("id, workspace_id, agent_kind, status"\)[\s\S]*\.eq\("id", targetConnectionId\.trim\(\)\)/);
  assert.match(svc, /Target agent workspace was not found/);
  assert.match(svc, /targetWorkspaceId/);
});

test("same-workspace promotion updates the reviewed row to active", () => {
  const svc = read("src/lib/workspace-rules-service.ts");
  assert.match(svc, /if \(sourceRule\.workspace_id === targetWorkspaceId\)/);
  assert.match(svc, /\.update\(\{ status: "active", promoted_at: now, retired_at: null, updated_at: now \}\)/);
  assert.match(svc, /\.eq\("id", ruleId\)/);
});

test("same-owner reviewed rule can be adopted into the selected agent workspace explicitly", () => {
  const svc = read("src/lib/workspace-rules-service.ts");
  assert.match(svc, /\.insert\(\{\s*workspace_id: targetWorkspaceId/);
  assert.match(svc, /source_report_id: sourceRule\.source_report_id/);
  assert.match(svc, /status: "active"/);
  assert.match(svc, /Adopted from reviewed rule/);
});

test("explicit promotion blocks cross-owner adoption through authenticated RLS lookups", () => {
  const svc = read("src/lib/workspace-rules-service.ts");
  assert.match(svc, /requireUser\(\)/);
  assert.match(svc, /Target agent workspace was not found/);
  assert.match(svc, /Rule not found/);
  assert.ok(!/service_role|admin client|bypass/i.test(svc));
});

test("promoted rule remains workspace_rules data, not a parallel recommendation system", () => {
  const submit = read("src/app/api/agent/session/route.ts");
  const join = read("src/lib/agent-join-service.ts");
  const promote = read("src/app/api/agent/rules/promote/route.ts");
  assert.match(submit, /recordRecommendedRulesForAgent/);
  assert.match(join, /status:\s*"needs_review"/);
  assert.match(join, /source_report_id: sourceSessionId/);
  assert.match(promote, /promoteWorkspaceRuleForAgentConnection/);
  assert.match(promote, /promoteWorkspaceRule\(ruleId\)/);
  assert.match(read("src/lib/workspace-rules-service.ts"), /\.from\("workspace_rules"\)[\s\S]*\.update\(patch\)[\s\S]*\.eq\("id", ruleId\)/);
});

test("submit-session persists the later-run Rule Health and behavior snapshots on agent_sessions and agent_runs", () => {
  const route = read("src/app/api/agent/session/route.ts");
  const join = read("src/lib/agent-join-service.ts");
  assert.match(route, /ruleHealth: responseBody\.rule_health/);
  assert.match(route, /behavior: \{/);
  assert.match(join, /rule_health: meta\.ruleHealth \?\? null/);
  assert.match(join, /behavior: meta\.behavior \?\? null/);
  assert.match(join, /agent_sessions snapshot columns missing; retrying session insert without compare snapshots\./);
  assert.match(read("src/lib/agent-run-service.ts"), /const corePatch: Record<string, unknown> = \{/);
  assert.match(read("src/lib/agent-run-service.ts"), /const snapshotPatch: Record<string, unknown> = \{\}/);
  assert.match(read("src/lib/agent-run-service.ts"), /snapshot update failed/);
});

test("agent rules response shape exposes exact promoted rule title without secrets", () => {
  const svc = read("src/lib/agent-join-service.ts");
  const route = read("src/app/api/agent/rules/route.ts");
  assert.match(svc, /title: r\.title as string/);
  assert.match(svc, /body: r\.body as string/);
  assert.match(svc, /evidence_summary/);
  assert.match(route, /rules,/);
  assert.ok(!/setup_code|claim_url|one_time_token|token_hash/.test(route));
});

test("promote button calls the existing API route and shows a clear failure", () => {
  const button = read("src/components/product/PromoteRuleButton.tsx");
  assert.match(button, /fetch\("\/api\/agent\/rules\/promote"/);
  assert.match(button, /rule_id: ruleId/);
  assert.match(button, /target_connection_id: targetConnectionId/);
  assert.match(button, /role="alert"/);
  assert.match(button, /Could not promote this rule/);
  assert.match(button, /Promote for \$\{agentLabel\}/);
});

test("dashboard Codex active rules are scoped to the selected connection workspace", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.match(page, /select\("id, workspace_id, agent_kind, repo_hint, status, created_at, last_seen_at"\)/);
  assert.match(page, /listWorkspaceRules\(workspaceId\)/);
  assert.match(workspace, /visibleActiveRules = selectedAgent\?\.workspaceId/);
  assert.match(workspace, /activeRules\.filter\(\(r\) => r\.workspaceId === selectedAgent\.workspaceId\)/);
});

test("selected agent promotion sends the selected connection id and label", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.match(workspace, /targetConnectionId=\{selectedAgent\?\.connectionId \?\? null\}/);
  assert.match(workspace, /agentLabel=\{selectedAgent\?\.label\}/);
  assert.match(workspace, /targetConnectionId=\{agent\?\.connectionId \?\? null\}/);
  assert.match(workspace, /agentLabel=\{agent\?\.label\}/);
});

// ---------------------------------------------------------------------------
// Session route wires recommendations + run link + rule health
// ---------------------------------------------------------------------------

test("session submit records recommendations, links the run, and stores Rule Health", () => {
  const route = read("src/app/api/agent/session/route.ts");
  assert.match(route, /recordRecommendedRulesForAgent/);
  assert.match(route, /linkSessionToRun/);
  assert.match(route, /rule_health/);
  assert.match(route, /human_approved_submission !== true/);
});

test("session submit surfaces run linkage status instead of swallowing failures", () => {
  const route = read("src/app/api/agent/session/route.ts");
  // The response exposes linkage + persistence facts when a run_id was supplied.
  assert.match(route, /run_linked:/);
  assert.match(route, /snapshots_persisted:/);
  assert.match(route, /linked_run_id:/);
  assert.match(route, /migration_required:/);
  assert.match(route, /warnings/);
  // A failed link is reported, not silently turned into ok:true with broken proof.
  assert.match(route, /NOT linked to a run/);
});

test("linkSessionToRun returns a structured result and never silently swallows a link failure", () => {
  const svc = read("src/lib/agent-run-service.ts");
  assert.match(svc, /export interface LinkSessionResult/);
  assert.match(svc, /runLinked: boolean/);
  assert.match(svc, /snapshotsPersisted: boolean/);
  assert.match(svc, /migrationRequired: boolean/);
  // Ownership failure → reported (runLinked:false), not thrown/swallowed.
  assert.match(svc, /Run could not be linked to this session/);
  // Missing optional columns → explicit migration-required signal.
  assert.match(svc, /isMissingColumnError\(snapshotError\)/);
  assert.match(svc, /migration required: apply supabase-agent-runs\.sql/);
});
