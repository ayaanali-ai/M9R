/**
 * Agent Workspace data model — pure tests
 * ----------------------------------------------------------------------------
 * Proves the agent-first reshaping is truthful: connection state per kind,
 * run/session/recommendation attribution by agent_kind (recommendations via
 * their source session id), Run B readiness states, and the workspace status
 * strip — all without a DB or React.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  AGENT_KINDS,
  normalizeAgentKind,
  setupCommandFor,
  buildAgentViews,
  buildWorkspaceStatus,
  type WsConnection,
  type WsRun,
  type WsSession,
  type WsRule,
} from "../src/lib/agent-workspace-data.ts";

const now = "2026-06-30T03:00:00Z";

function run(p: Partial<WsRun>): WsRun {
  return {
    id: "run-1",
    agent_kind: "codex",
    repo_hint: "runleak",
    task_title: "task",
    status: "completed",
    current_phase: "completed",
    rules_loaded_count: 0,
    latest_session_id: "sess-1",
    last_seen_at: now,
    ...p,
  };
}
function session(p: Partial<WsSession>): WsSession {
  return {
    id: "sess-1",
    agent_kind: "codex",
    source_quality: "limited",
    findings_count: 1,
    rules_generated: 1,
    summary: "session",
    created_at: now,
    runId: "run-1",
    ...p,
  };
}
function rule(p: Partial<WsRule>): WsRule {
  return {
    id: "rule-1",
    workspaceId: "ws-codex",
    title: "Inspect root cause",
    ruleType: "edit_thrash_prevention",
    status: "needs_review",
    sourceReportId: "sess-1",
    sourceSessionName: "agent session",
    evidenceSummary: "",
    confidence: "medium",
    promotedAt: null,
    ...p,
  };
}

test("the five agent kinds are the supported set", () => {
  assert.deepEqual(AGENT_KINDS.map((a) => a.key), ["claude-code", "codex", "cursor", "opencode", "other"]);
  assert.deepEqual(AGENT_KINDS.map((a) => a.label), ["Claude Code", "Codex", "Cursor", "OpenCode", "Other"]);
});

test("normalizeAgentKind maps unknowns to other", () => {
  assert.equal(normalizeAgentKind("codex"), "codex");
  assert.equal(normalizeAgentKind("CLAUDE-CODE"), "claude-code");
  assert.equal(normalizeAgentKind("gemini-cli"), "other");
  assert.equal(normalizeAgentKind(null), "other");
});

test("setupCommandFor uses the agent kind in the PowerShell env form", () => {
  assert.equal(setupCommandFor("cursor"), '$env:OATHLOCK_AGENT_KIND="cursor"; npx oathlock init');
});

test("buildAgentViews attributes runs/sessions/recommendations to the right agent", () => {
  const connections: WsConnection[] = [
    { id: "conn-codex", workspace_id: "ws-codex", agent_kind: "codex", repo_hint: "runleak", last_seen_at: now, liveness: "active" },
  ];
  const views = buildAgentViews({
    connections,
    runs: [run({ id: "rA", agent_kind: "codex", latest_session_id: "sess-codex" })],
    sessions: [session({ id: "sess-codex", agent_kind: "codex" })],
    reviewRules: [rule({ id: "rec-codex", sourceReportId: "sess-codex" })],
    activeRules: [],
  });
  const codex = views.find((v) => v.key === "codex")!;
  assert.equal(codex.connected, true);
  assert.equal(codex.liveness, "active");
  assert.equal(codex.runs.length, 1);
  assert.equal(codex.sessions.length, 1);
  assert.equal(codex.pendingApprovals, 1, "the recommendation is attributed to codex via its source session");

  // Claude Code has nothing and is not connected.
  const claude = views.find((v) => v.key === "claude-code")!;
  assert.equal(claude.connected, false);
  assert.equal(claude.liveness, "none");
  assert.equal(claude.pendingApprovals, 0);
  assert.match(claude.setupCommand, /claude-code/);
});

test("Run B readiness is blocked with no active rules", () => {
  const views = buildAgentViews({ connections: [], runs: [], sessions: [], reviewRules: [], activeRules: [] });
  const v = views[0];
  assert.equal(v.readiness.state, "blocked");
  assert.match(v.readiness.title, /Run B blocked/);
});

test("Run B readiness is ready when active rules exist and the last run loaded them", () => {
  const views = buildAgentViews({
    connections: [{ id: "conn-codex", workspace_id: "ws-codex", agent_kind: "codex", repo_hint: "r", last_seen_at: now, liveness: "active" }],
    runs: [run({ agent_kind: "codex", rules_loaded_count: 1 })],
    sessions: [],
    reviewRules: [],
    activeRules: [rule({ status: "active", workspaceId: "ws-codex" })],
  });
  const codex = views.find((v) => v.key === "codex")!;
  assert.equal(codex.readiness.state, "ready");
  assert.match(codex.readiness.title, /Ready for Run B/);
});

test("Run B readiness is mismatch when active rules exist but the last run loaded 0", () => {
  const views = buildAgentViews({
    connections: [{ id: "conn-codex", workspace_id: "ws-codex", agent_kind: "codex", repo_hint: "r", last_seen_at: now, liveness: "active" }],
    runs: [run({ agent_kind: "codex", rules_loaded_count: 0 })],
    sessions: [],
    reviewRules: [],
    activeRules: [
      rule({ status: "active", workspaceId: "ws-codex" }),
      rule({ id: "rule-other", status: "active", workspaceId: "ws-other" }),
    ],
  });
  const codex = views.find((v) => v.key === "codex")!;
  assert.equal(codex.readiness.state, "mismatch");
  assert.match(codex.readiness.detail, /did not load|loaded 0/i);
});

test("buildWorkspaceStatus counts connected agents, active runs, and approvals", () => {
  const connections: WsConnection[] = [
    { id: "conn-codex", workspace_id: "ws-codex", agent_kind: "codex", repo_hint: "r", last_seen_at: now, liveness: "active" },
    { id: "conn-claude", workspace_id: "ws-claude", agent_kind: "claude-code", repo_hint: "r", last_seen_at: now, liveness: "stale" },
  ];
  const runs = [run({ status: "working" }), run({ id: "r2", status: "completed" })];
  const reviewRules = [rule({}), rule({ id: "rec2" })];
  const activeRules = [
    rule({ id: "active-codex", status: "active", workspaceId: "ws-codex" }),
    rule({ id: "active-claude", status: "active", workspaceId: "ws-claude" }),
    rule({ id: "active-other", status: "active", workspaceId: "ws-other" }),
  ];
  const agents = buildAgentViews({ connections, runs, sessions: [session({})], reviewRules, activeRules });
  const status = buildWorkspaceStatus({ agents, runs, reviewRules, activeRules });
  assert.equal(status.connectedAgents, 2);
  assert.equal(status.activeRuns, 1, "only started/working/waiting runs are active");
  assert.equal(status.needsApproval, 2);
  assert.equal(status.rulesForReview, 2);
  assert.equal(status.activeRules, 3);
});
