/**
 * Agent Workspace data model (pure, server-free)
 * ----------------------------------------------------------------------------
 * Reshapes the truthful, owner-scoped rows the page fetches into an AGENT-FIRST
 * model: one view per agent kind (Claude Code, Codex, Cursor, OpenCode, Other)
 * with its connection state, run-linked runs/sessions, the recommendations that
 * came from THIS agent's sessions, and a Run B readiness verdict.
 *
 * Attribution is real, not guessed:
 *  - A run/session belongs to an agent kind via its stored `agent_kind`.
 *  - A reviewable rule belongs to an agent via its source session id
 *    (source_report_id) → that session's agent_kind. Recommendations with no
 *    run-linked source session are workspace "legacy" and never attributed here.
 *  - Active rules are workspace-scoped (what `npx oathlock rules` returns for the
 *    workspace), so their count is shared across agents — labeled as such.
 *
 * IO-free so the workflow/readiness logic is unit-testable without a DB or React.
 */

import type { ConnectionLiveness } from "@/lib/agent-dashboard-presenter";

export const AGENT_KINDS = [
  { key: "claude-code", label: "Claude Code", initial: "C" },
  { key: "codex", label: "Codex", initial: "Cx" },
  { key: "cursor", label: "Cursor", initial: "Cu" },
  { key: "opencode", label: "OpenCode", initial: "O" },
  { key: "other", label: "Other", initial: "·" },
] as const;

export type AgentKindKey = (typeof AGENT_KINDS)[number]["key"];

const KNOWN_KEYS = new Set<string>(AGENT_KINDS.map((a) => a.key));

/** Map a stored agent_kind to one of the five workspace agent buckets. */
export function normalizeAgentKind(kind: string | null | undefined): AgentKindKey {
  const k = (kind ?? "").trim().toLowerCase();
  return (KNOWN_KEYS.has(k) ? k : "other") as AgentKindKey;
}

/** The exact setup command to connect a given agent kind (PowerShell form). */
export function setupCommandFor(kind: AgentKindKey): string {
  return `$env:OATHLOCK_AGENT_KIND="${kind}"; npx oathlock init`;
}

export function agentLabel(kind: AgentKindKey): string {
  return AGENT_KINDS.find((a) => a.key === kind)?.label ?? "Other";
}

// ---------------------------------------------------------------------------
// Input row shapes (serializable subsets of the DB rows)
// ---------------------------------------------------------------------------

export interface WsConnection {
  id: string;
  workspace_id: string;
  agent_kind: string;
  repo_hint: string | null;
  last_seen_at: string | null;
  liveness: ConnectionLiveness;
}

export interface WsRun {
  id: string;
  agent_kind: string | null;
  repo_hint: string | null;
  task_title: string | null;
  status: string;
  current_phase: string | null;
  rules_loaded_count: number;
  latest_session_id: string | null;
  last_seen_at: string;
}

export interface WsSession {
  id: string;
  agent_kind: string | null;
  source_quality: string | null;
  findings_count: number | null;
  rules_generated: number | null;
  summary: string | null;
  created_at: string;
  /** The run this session is attached to (run-linked only). */
  runId: string | null;
}

export interface WsRule {
  id: string;
  workspaceId: string;
  title: string;
  ruleType: string;
  status: string;
  sourceReportId: string | null;
  sourceSessionName: string | null;
  evidenceSummary: string;
  confidence: string;
  promotedAt: string | null;
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

export type RunBReadiness = "blocked" | "ready" | "mismatch";

export interface RunBReadinessView {
  state: RunBReadiness;
  title: string;
  detail: string;
}

export interface AgentView {
  key: AgentKindKey;
  label: string;
  initial: string;
  connectionId: string | null;
  workspaceId: string | null;
  setupCommand: string;
  connected: boolean;
  liveness: ConnectionLiveness | "none";
  repoHint: string | null;
  lastSeenAt: string | null;
  runs: WsRun[];
  /** Run-linked sessions from this agent kind. */
  sessions: WsSession[];
  /** Reviewable rules whose source session belongs to this agent. */
  reviewRules: WsRule[];
  pendingApprovals: number;
  /** Active rules in this agent connection's fetchable workspace. */
  activeRulesCount: number;
  readiness: RunBReadinessView;
}

function readinessFor(activeRulesCount: number, runs: WsRun[]): RunBReadinessView {
  if (activeRulesCount === 0) {
    return {
      state: "blocked",
      title: "Run B blocked",
      detail: "No active rules are available for this agent/workspace. Promote a reviewed rule first.",
    };
  }
  // Active rules exist. If the agent's most recent run never loaded them, flag it.
  const latest = runs[0];
  if (latest && latest.rules_loaded_count === 0) {
    return {
      state: "mismatch",
      title: "Rules mismatch",
      detail:
        "Dashboard shows active rules, but the agent's last run loaded 0. Run npx oathlock rules again, and check promotion/workspace scoping before continuing.",
    };
  }
  return {
    state: "ready",
    title: "Ready for Run B",
    detail: "This agent should load active rules with npx oathlock rules.",
  };
}

/**
 * Build one AgentView per agent kind from already-truthful inputs (connections
 * deduped + liveness-classified, runs owner-scoped, sessions run-linked,
 * reviewRules = run-linked recommendations). `activeRulesCount` is workspace-wide.
 */
export function buildAgentViews(input: {
  connections: WsConnection[];
  runs: WsRun[];
  sessions: WsSession[];
  reviewRules: WsRule[];
  activeRules: WsRule[];
}): AgentView[] {
  // Newest connection per kind (inputs are expected pre-deduped, but be safe).
  const connByKind = new Map<AgentKindKey, WsConnection>();
  for (const c of input.connections) {
    const k = normalizeAgentKind(c.agent_kind);
    const existing = connByKind.get(k);
    if (!existing) connByKind.set(k, c);
  }

  // Index sessions by id to attribute review rules to an agent kind.
  const sessionById = new Map<string, WsSession>();
  for (const s of input.sessions) sessionById.set(s.id, s);

  const runsByKind = new Map<AgentKindKey, WsRun[]>();
  for (const r of input.runs) {
    const k = normalizeAgentKind(r.agent_kind);
    (runsByKind.get(k) ?? runsByKind.set(k, []).get(k)!).push(r);
  }

  const sessionsByKind = new Map<AgentKindKey, WsSession[]>();
  for (const s of input.sessions) {
    const k = normalizeAgentKind(s.agent_kind);
    (sessionsByKind.get(k) ?? sessionsByKind.set(k, []).get(k)!).push(s);
  }

  const reviewByKind = new Map<AgentKindKey, WsRule[]>();
  for (const rule of input.reviewRules) {
    const srcSession = rule.sourceReportId ? sessionById.get(rule.sourceReportId) : undefined;
    const k = normalizeAgentKind(srcSession?.agent_kind);
    (reviewByKind.get(k) ?? reviewByKind.set(k, []).get(k)!).push(rule);
  }

  return AGENT_KINDS.map(({ key, label, initial }) => {
    const conn = connByKind.get(key);
    const runs = runsByKind.get(key) ?? [];
    const activeRulesCount = conn
      ? input.activeRules.filter((r) => r.workspaceId === conn.workspace_id && r.status === "active").length
      : 0;
    return {
      key,
      label,
      initial,
      connectionId: conn?.id ?? null,
      workspaceId: conn?.workspace_id ?? null,
      setupCommand: setupCommandFor(key),
      connected: Boolean(conn),
      liveness: conn ? conn.liveness : "none",
      repoHint: conn?.repo_hint ?? null,
      lastSeenAt: conn?.last_seen_at ?? null,
      runs,
      sessions: sessionsByKind.get(key) ?? [],
      reviewRules: reviewByKind.get(key) ?? [],
      pendingApprovals: (reviewByKind.get(key) ?? []).length,
      activeRulesCount,
      readiness: readinessFor(activeRulesCount, runs),
    };
  });
}

// ---------------------------------------------------------------------------
// Workspace status strip
// ---------------------------------------------------------------------------

export interface WorkspaceStatus {
  connectedAgents: number;
  activeRuns: number;
  needsApproval: number;
  rulesForReview: number;
  activeRules: number;
}

export function buildWorkspaceStatus(input: {
  agents: AgentView[];
  runs: WsRun[];
  reviewRules: WsRule[];
  activeRules: WsRule[];
}): WorkspaceStatus {
  const activeRuns = input.runs.filter(
    (r) => r.status === "started" || r.status === "working" || r.status === "waiting_for_human",
  ).length;
  return {
    connectedAgents: input.agents.filter((a) => a.connected).length,
    activeRuns,
    needsApproval: input.reviewRules.length,
    rulesForReview: input.reviewRules.length,
    activeRules: input.activeRules.filter((r) => r.status === "active").length,
  };
}
