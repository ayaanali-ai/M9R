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
  connection_id?: string;
  agent_kind: string | null;
  repo_hint: string | null;
  task_title: string | null;
  status: string;
  current_phase: string | null;
  rules_loaded_count: number;
  latest_session_id: string | null;
  started_at: string | null;
  last_seen_at: string;
}

export const CURRENT_RUN_STALE_AFTER_MS = 6 * 60 * 60 * 1000;

const LIVE_RUN_STATUSES = new Set(["started", "working", "waiting_for_human", "waiting"]);

function runActivityMs(run: WsRun): number {
  return Math.max(Date.parse(run.last_seen_at) || 0, Date.parse(run.started_at ?? "") || 0);
}

function runIsFresh(run: WsRun, nowMs: number): boolean {
  const activityMs = runActivityMs(run);
  return activityMs > 0 && nowMs - activityMs <= CURRENT_RUN_STALE_AFTER_MS;
}

export function selectCurrentRun(
  runs: WsRun[],
  options: { nowMs?: number; agentConnected: boolean },
): WsRun | null {
  if (!options.agentConnected) return null;
  const nowMs = options.nowMs ?? Date.now();
  return [...runs]
    .filter((run) => LIVE_RUN_STATUSES.has(run.status) && !run.latest_session_id && runIsFresh(run, nowMs))
    .sort((a, b) => runActivityMs(b) - runActivityMs(a))[0] ?? null;
}

export interface RunDisplayStatus {
  label: "Active" | "Waiting" | "Stale" | "Previous" | "Review ready" | "Completed" | "Failed" | "Cancelled" | "Disconnected";
  tone: "ok" | "warn" | "neutral" | "danger";
}

export function runDisplayStatus(
  run: WsRun,
  options: { currentRunId: string | null; agentConnected: boolean; nowMs?: number },
): RunDisplayStatus {
  const status = run.status.toLowerCase();
  const nowMs = options.nowMs ?? Date.now();
  if (run.latest_session_id) return { label: "Review ready", tone: "ok" };
  if (status === "failed" || status === "error") return { label: "Failed", tone: "danger" };
  if (status === "cancelled") return { label: "Cancelled", tone: "neutral" };
  if (!options.agentConnected || status === "disconnected" || status === "stopped") {
    return { label: "Disconnected", tone: "neutral" };
  }
  if (status === "completed" || status === "submitted" || status === "done") {
    return { label: "Completed", tone: "neutral" };
  }
  if (LIVE_RUN_STATUSES.has(status) && !runIsFresh(run, nowMs)) return { label: "Stale", tone: "warn" };
  if (run.id === options.currentRunId) {
    return status === "waiting_for_human" || status === "waiting"
      ? { label: "Waiting", tone: "warn" }
      : { label: "Active", tone: "ok" };
  }
  return { label: "Previous", tone: "neutral" };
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
  body?: string;
  ruleType: string;
  status: string;
  sourceReportId: string | null;
  sourceSessionName: string | null;
  evidenceSummary: string;
  confidence: string;
  promotedAt: string | null;
  createdAt?: string;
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
  /** Run-linked reviewable rules (source session belongs to this agent). */
  reviewRules: WsRule[];
  /**
   * Legacy/unlinked rule candidates attributed to this agent (by their source
   * workspace). Actionable — promotable into this agent's workspace — but NOT
   * current run-linked evidence.
   */
  unassignedCandidates: WsRule[];
  /** Run-linked review rules visible in the normal Agent Workspace. */
  rulesForReviewCount: number;
  /** All actionable approvals for this agent (rulesForReviewCount + others). */
  approvalCount: number;
  /** Back-compat alias for approvalCount (rail badge). */
  pendingApprovals: number;
  /** Active rules in this agent connection's fetchable workspace. */
  activeRulesCount: number;
  readiness: RunBReadinessView;
}

function readinessFor(
  activeRulesCount: number,
  runs: WsRun[],
  rulesForReviewCount: number,
  label: string,
): RunBReadinessView {
  if (activeRulesCount === 0) {
    return {
      state: "blocked",
      title: "Run B blocked",
      detail:
        rulesForReviewCount > 0
          ? `${rulesForReviewCount} rule candidate${rulesForReviewCount === 1 ? "" : "s"} need review. Promote one for ${label} before starting Run B.`
          : "No active rules are available. Record approved agent evidence or promote a trusted candidate first.",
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
  /** Legacy/unlinked needs_review rules, attributed by their source workspace. */
  unassignedCandidates?: WsRule[];
}): AgentView[] {
  // Newest connection per kind (inputs are expected pre-deduped, but be safe).
  const connByKind = new Map<AgentKindKey, WsConnection>();
  const kindByWorkspace = new Map<string, AgentKindKey>();
  for (const c of input.connections) {
    const k = normalizeAgentKind(c.agent_kind);
    if (!connByKind.get(k)) connByKind.set(k, c);
    if (c.workspace_id && !kindByWorkspace.has(c.workspace_id)) kindByWorkspace.set(c.workspace_id, k);
  }

  // Attribute unassigned/legacy candidates to the agent kind of their source
  // workspace (the workspace that produced the rule). Orphans → "other".
  const unassignedByKind = new Map<AgentKindKey, WsRule[]>();
  for (const rule of input.unassignedCandidates ?? []) {
    const k = kindByWorkspace.get(rule.workspaceId) ?? "other";
    (unassignedByKind.get(k) ?? unassignedByKind.set(k, []).get(k)!).push(rule);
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
    const reviewRules = reviewByKind.get(key) ?? [];
    const unassignedCandidates = unassignedByKind.get(key) ?? [];
    const rulesForReviewCount = reviewRules.length;
    const approvalCount = rulesForReviewCount;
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
      reviewRules,
      unassignedCandidates,
      rulesForReviewCount,
      approvalCount,
      pendingApprovals: approvalCount,
      activeRulesCount,
      readiness: readinessFor(activeRulesCount, runs, rulesForReviewCount, label),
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
  /** Legacy/unlinked candidates — actionable, so they count toward approvals. */
  unassignedCandidates?: WsRule[];
  nowMs?: number;
}): WorkspaceStatus {
  const nowMs = input.nowMs ?? Date.now();
  const activeRuns = input.agents.filter(
    (agent) => selectCurrentRun(agent.runs, { nowMs, agentConnected: agent.connected }) !== null,
  ).length;
  const reviewable = input.reviewRules.length;
  return {
    connectedAgents: input.agents.filter((a) => a.connected).length,
    activeRuns,
    needsApproval: reviewable,
    rulesForReview: reviewable,
    activeRules: input.activeRules.filter((r) => r.status === "active").length,
  };
}
