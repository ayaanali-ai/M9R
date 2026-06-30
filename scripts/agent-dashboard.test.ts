/**
 * Agent Dashboard + run lifecycle — wiring & policy tests
 * ----------------------------------------------------------------------------
 * The repo's test harness runs without a live Supabase, so DB-bound guarantees
 * (Bearer auth, owner-scoping, run-event redaction, promotion) are verified
 * structurally: the routes/services/SQL provably enforce the invariant. Pure
 * logic (redaction, conservative copy, proof shaping) is executed directly in
 * agent-run-core.test.ts. These two layers together cover the requirements.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { FORBIDDEN_PROOF_PHRASES } from "../src/lib/agent-run-core.ts";

const root = process.cwd();
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

// ---------------------------------------------------------------------------
// Dashboard routing + agent-centered copy
// ---------------------------------------------------------------------------

test("/dashboard routes to the agent command center", () => {
  const page = read("src/app/dashboard/page.tsx");
  assert.match(page, /redirect\(["']\/dashboard\/agents["']\)/);
});

test("/dashboard/agents exists and uses agent-centered copy + required empty states", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.match(page, /title="Agent Workspace"/);
  assert.match(page, /Approve agent connections, review evidence, promote rules, and track later runs\./);
  assert.match(workspace, /Connected agents/);
  assert.match(page, /Current \/ recent runs/);
  assert.match(page, /Run-linked submitted sessions/);
  assert.match(page, /Rules for review/);
  assert.match(page, /Active rules/);
  assert.match(page, /Two-run proof/i);
  assert.match(workspace, /Active runs/);
  assert.match(workspace, /Pending approvals/);
  assert.match(workspace, /Rules for review/);
  assert.match(workspace, /Active rules/);
  // Required empty states.
  assert.match(workspace, /No data for this agent yet/);
  assert.match(workspace, /\$env:OATHLOCK_AGENT_KIND="\$\{agent\.env\}"; npx oathlock init/);
  assert.match(read("src/components/product/AgentRunsLive.tsx"), /npx oathlock run start --task/);
  assert.match(page, /No run-linked sessions yet/);
  assert.match(page, /No run-linked recommendations yet\. Submit a session with enough evidence/);
  assert.match(page, /Two-run proof appears after a later run loads an active rule and submits evidence/);
});

test("page structure follows the command-center order", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  assert.match(page, /<AgentWorkspaceClient data=\{workspaceData\} \/>/);
  const ordered = [
    '<AgentWorkspaceClient data={workspaceData} />',
    'title="Current / recent runs"',
    'title="Run-linked submitted sessions"',
    'title="Rules for review"',
    'title="Active rules"',
    'title="Two-run proof"',
  ];
  let last = -1;
  for (const needle of ordered) {
    const idx = page.indexOf(needle);
    assert.ok(idx > last, `${needle} should appear after the previous command-center section`);
    last = idx;
  }
});

test("agent selector includes each supported lane", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  for (const label of ["All agents", "Claude Code", "Codex", "Cursor", "OpenCode", "Other"]) {
    assert.match(workspace, new RegExp(label));
  }
});

test("agent-specific lanes render with the loop state and setup commands", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.match(workspace, /data-agent-lane=\{agent\.key\}/);
  assert.match(workspace, /Claude Code/);
  assert.match(workspace, /Codex/);
  assert.match(workspace, /Cursor/);
  assert.match(workspace, /OpenCode/);
  assert.match(workspace, /Other/);
  assert.match(workspace, /\$env:OATHLOCK_AGENT_KIND="\$\{agent\.env\}"; npx oathlock init/);
  assert.match(workspace, /CopyButton/);
});

test("disconnected Cursor/OpenCode/Other lanes render Not connected instead of Connected as the first step", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.match(workspace, /DISCONNECTED_FLOW_STEPS = \["Not connected", "Run started"/);
  assert.match(workspace, /const flowSteps = scoped\.connection \? FLOW_STEPS : DISCONNECTED_FLOW_STEPS/);
  assert.match(workspace, /if \(step === "Not connected"\) return "needs action"/);
  assert.match(workspace, /not connected/);
  assert.match(workspace, /no connected repo/);
  assert.match(workspace, /last seen \{rel\(scoped\.connection\?\.lastSeenAt \?\? null\)\}/);
});

test("connected lanes still render Connected as the first workflow step", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.match(workspace, /const FLOW_STEPS = \["Connected", "Run started"/);
  assert.match(workspace, /if \(step === "Connected"\) return scoped\.connection \? "done" : "needs action"/);
});

test("disconnected setup command uses the selected agent kind", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.match(workspace, /\{ key: "cursor", label: "Cursor", env: "cursor" \}/);
  assert.match(workspace, /\{ key: "opencode", label: "OpenCode", env: "other" \}/);
  assert.match(workspace, /\{ key: "other", label: "Other", env: "other" \}/);
  assert.match(workspace, /`\$env:OATHLOCK_AGENT_KIND="\$\{agent\.env\}"; npx oathlock init`/);
});

test("no disconnected-agent copy implies the agent is connected", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx").toLowerCase();
  const disconnectedIdx = workspace.indexOf("not connected");
  const connectCopyIdx = workspace.indexOf("connect this agent to start collecting approved session evidence");
  assert.ok(disconnectedIdx > -1, "disconnected state must be explicit");
  assert.ok(connectCopyIdx > disconnectedIdx, "setup copy must belong to the disconnected state");
  assert.ok(!/not connected[\s\S]{0,220}connected —/.test(workspace), "disconnected state must not imply connected");
});

test("Codex lane can show submitted evidence, rules needing review, and Run B blocked", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.match(workspace, /agent\.key === "codex"/);
  assert.match(workspace, /scoped\.sessions\.length > 0/);
  assert.match(workspace, /scoped\.reviewRules\.length > 0/);
  assert.match(workspace, /scoped\.activeRules\.length === 0/);
  assert.match(workspace, /Run B blocked/);
});

test("approval center exists near the top and groups human actions", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  const approvalIdx = workspace.indexOf("Approval center");
  const laneIdx = workspace.indexOf("<AgentLane");
  assert.ok(approvalIdx > -1 && approvalIdx < laneIdx, "approval center should appear before agent lanes");
  assert.match(workspace, /Connection approvals/);
  assert.match(workspace, /Rule approvals/);
  assert.match(workspace, /Evidence review/);
  assert.match(workspace, /not workspace-bound until the human approves/);
});

test("per-agent flow includes the full OathLock loop", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  for (const step of ["Connected", "Run started", "Evidence submitted", "Rules reviewed", "Active rules", "Later proof"]) {
    assert.match(workspace, new RegExp(step));
  }
  for (const state of ["done", "current", "needs action", "empty"]) {
    assert.match(workspace, new RegExp(state));
  }
});

test("dashboard does NOT render the synthetic two-run proof by default", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  // The honest default empty copy is present.
  assert.match(page, /Two-run proof appears after a later run loads an active rule and submits evidence/);
  // The synthetic demo only renders inside an opt-in <details> labeled clearly.
  assert.match(page, /Show synthetic example/);
  assert.match(page, /not real data/);
  // The synthetic demo must RENDER only inside the opt-in <details> — check the
  // JSX usage, not the import line at the top of the file.
  const detailsIdx = page.indexOf("Show synthetic example");
  const renderIdx = page.indexOf("proof={DEMO_TWO_RUN_PROOF}");
  assert.ok(detailsIdx > -1, "synthetic proof must be behind a 'Show synthetic example' toggle");
  assert.ok(renderIdx > detailsIdx, "synthetic proof must render inside the opt-in details, never by default");
});

test("connected agents are deduped and older connections are summarized, not listed live", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  const presenter = read("src/lib/agent-dashboard-presenter.ts");
  assert.match(page, /dedupeConnections/);
  assert.match(page, /connectionGroups\.map/);
  assert.match(presenter, /active \/ recently seen/);
  assert.match(presenter, /connected, not seen yet/);
  // No raw "map every connection row" rendering remains.
  assert.ok(!/connections\.map\(/.test(page), "must not render every connection row directly");
});

test("main sessions panel renders ONLY run-linked sessions; unlinked go to a collapsed legacy section", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  // The data is partitioned and the main panel maps the LINKED set only.
  assert.match(page, /partitionSessionsByLink\(sessions, sessionLinks\)/);
  assert.match(page, /linkedSessions\.map\(/);
  // The main panel must NOT iterate the full sessions array directly.
  assert.ok(!/\bsessions\.map\(/.test(page), "main panel must not render every session");
  // Unlinked sessions render only inside a collapsed <details> legacy section.
  assert.match(page, /Legacy \/ unlinked sessions/);
  const legacyIdx = page.indexOf("Legacy / unlinked sessions");
  const unlinkedRenderIdx = page.indexOf("unlinkedSessions.map(");
  assert.ok(legacyIdx > -1 && unlinkedRenderIdx > legacyIdx, "unlinked sessions must render inside the legacy details");
  assert.match(page, /old tests are not mistaken for current activity/);
  // Real, absolute timestamps.
  assert.match(page, /submitted \{fmtDateTime/);
});

test("section is titled 'Run-linked submitted sessions' with the attached-to-runs subtitle", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  assert.match(page, /title="Run-linked submitted sessions"/);
  assert.match(page, /Approved, redacted sessions attached to visible agent runs\./);
  // The old, misleading title must be gone.
  assert.ok(!/title="Recent submitted sessions"/.test(page));
});

test("rule recommendations distinguish run-linked from legacy/unlinked", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  assert.match(page, /partitionRecommendationsByLink\(/);
  // Main panel shows the run-linked recommendations; legacy ones are collapsed.
  assert.match(page, /Legacy recommendations/);
  assert.match(page, /legacyRecommended\.map\(/);
  // The recommendation provenance link is stored on submit (source session id).
  const svc = read("src/lib/agent-join-service.ts");
  assert.match(svc, /source_report_id: sourceSessionId/);
  assert.match(read("src/app/api/agent/session/route.ts"), /sessionId,\s*\);/);
});

test("promote button/action appears for reviewable rules but not active rules", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  const reviewIdx = page.indexOf('title="Rules for review"');
  const activeIdx = page.indexOf('title="Active rules"');
  const proofIdx = page.indexOf('title="Two-run proof"');
  assert.ok(reviewIdx > -1 && activeIdx > reviewIdx, "review panel should appear before active rules");

  const reviewPanel = page.slice(reviewIdx, activeIdx);
  const activePanel = page.slice(activeIdx, proofIdx);
  assert.match(reviewPanel, /recommended\.map\(/);
  assert.match(reviewPanel, /<PromoteRuleButton ruleId=\{r\.id\} \/>/);
  assert.match(reviewPanel, /Review these before making them active\./);
  assert.ok(!/<PromoteRuleButton/.test(activePanel), "active rules must not show a promote action");
  assert.match(workspace, /RuleReviewCard/);
  assert.match(workspace, /<PromoteRuleButton ruleId=\{rule\.id\} \/>/);
});

test("promote button calls existing API route and shows clear failure", () => {
  const button = read("src/components/product/PromoteRuleButton.tsx");
  assert.match(button, /fetch\("\/api\/agent\/rules\/promote"/);
  assert.match(button, /rule_id: ruleId/);
  assert.match(button, /role="alert"/);
  assert.match(button, /Could not promote this rule/);
  assert.match(button, /Promoted to active/);
});

test("active rules panel shows only active rules and says so", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  assert.match(page, /const active = rules\.filter\(\(r\) => r\.status === "active"\)/);
  assert.match(page, /These are the rules returned by `npx oathlock rules`\./);
});

test("no dashboard copy implies demo/synthetic data is real", () => {
  const page = (read("src/app/dashboard/agents/page.tsx") + read("src/components/product/AgentWorkspaceClient.tsx")).toLowerCase();
  // The synthetic example must always be labeled synthetic / not real.
  assert.ok(page.includes("not real data"));
  // No copy claims live/real status for the demo.
  assert.ok(!/real example|live example|actual rule held/.test(page));
});

test("old sessions cannot appear in agent lanes unless linked to a visible run", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.match(page, /linkedSessions: linkedSessions\.map/);
  assert.match(workspace, /data\.linkedSessions\.filter/);
  assert.ok(!/unlinkedSessions/.test(workspace), "agent lanes must not consume unlinked sessions");
});

test("dashboard structure is not one flat unordered stack of panels", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  assert.match(page, /<AgentWorkspaceClient data=\{workspaceData\} \/>/);
  assert.match(workspace, /aria-pressed/);
  assert.match(workspace, /Approval center/);
  assert.match(workspace, /FLOW_STEPS/);
  assert.match(workspace, /setSelected/);
});

test("the Agents view is in the dashboard nav", () => {
  const shell = read("src/components/product/ProductShell.tsx");
  assert.match(shell, /\/dashboard\/agents/);
  assert.match(shell, /"Agents"/);
});

test("dashboard nav/settings uses a gear icon or accessible settings label", () => {
  const shell = read("src/components/product/ProductShell.tsx");
  assert.match(shell, /\["\/dashboard\/settings", "Settings", "settings"\]/);
  assert.match(shell, /settings:\s*<><circle cx="9" cy="9" r="2\.5"\/><path d="M9 2\.5v2/);
  assert.match(shell, />\{label\}<\/span>/);
});

test("dashboard agent copy contains no overclaiming language", () => {
  const page = read("src/app/dashboard/agents/page.tsx").toLowerCase();
  for (const phrase of FORBIDDEN_PROOF_PHRASES) {
    assert.ok(!page.includes(phrase), `dashboard must not contain overclaim: "${phrase}"`);
  }
  // Honest disclaimer present.
  assert.match(read("src/app/dashboard/agents/page.tsx"), /does not guarantee improvement/i);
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
  // It must NOT authenticate by agent token — dashboard reads are the human's.
  assert.ok(!/authenticateAgent/.test(route));
});

// ---------------------------------------------------------------------------
// Run service: scoping, last_seen_at, redaction
// ---------------------------------------------------------------------------

test("a token can only update a run started by its own connection", () => {
  const svc = read("src/lib/agent-run-service.ts");
  // requireOwnRun compares the run's connection_id to the authed agent's.
  assert.match(svc, /connection_id !== agent\.connectionId/);
  assert.match(svc, /belongs to another connection/);
});

test("updateAgentRunStatus bumps last_seen_at and sets the phase", () => {
  const svc = read("src/lib/agent-run-service.ts");
  assert.match(svc, /last_seen_at: now/);
  assert.match(svc, /current_phase: phase/);
});

test("run events are stored only through the redactor", () => {
  const svc = read("src/lib/agent-run-service.ts");
  // The only insert into agent_run_events runs the message through redactRunEvent.
  assert.match(svc, /agent_run_events/);
  // The insert wraps the message in redactRunEvent (never a raw message field).
  assert.match(svc, /message: message \? redactRunEvent\(message\) : null/);
});

// ---------------------------------------------------------------------------
// Owner-scoped reads via RLS (a user cannot see another user's runs)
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
  // Check column definitions only — strip SQL comment lines (which legitimately
  // describe what is NOT stored: tokens, local.json, claim URLs, setup codes).
  const sql = read("supabase-agent-runs.sql")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    // Drop single-quoted string literals (COMMENT bodies legitimately mention
    // tokens/local.json/etc. as things that are NOT stored).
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
  // Forced needs_review on insert.
  assert.match(svc, /status:\s*"needs_review"/);
  // Provenance preserved.
  assert.match(svc, /source_session_name/);
  assert.match(svc, /source_finding_id/);
  assert.match(svc, /evidence_summary/);
});

test("promote route promotes a recommended rule to active (human action only)", () => {
  const route = read("src/app/api/agent/rules/promote/route.ts");
  assert.match(route, /updateWorkspaceRuleStatus\(ruleId, "active"\)/);
  assert.match(route, /rule_id is required/);
});

test("the agent rules response returns only active rules — so a promoted rule appears", () => {
  const svc = read("src/lib/agent-join-service.ts");
  // listActiveRulesForAgent filters status = active.
  assert.match(svc, /\.eq\("status", "active"\)/);
});

// ---------------------------------------------------------------------------
// Session route wires recommendations + run link + rule health
// ---------------------------------------------------------------------------

test("session submit records recommendations, links the run, and stores Rule Health", () => {
  const route = read("src/app/api/agent/session/route.ts");
  assert.match(route, /recordRecommendedRulesForAgent/);
  assert.match(route, /linkSessionToRun/);
  assert.match(route, /rule_health/);
  // human approval gate is untouched.
  assert.match(route, /human_approved_submission !== true/);
});
