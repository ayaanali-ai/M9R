import { PageHeader, Section, Surface } from "@/components/product/WorkspaceUI";
import AgentWorkspaceClient from "@/components/product/AgentWorkspaceClient";
import CountUp from "@/components/product/CountUp";
import WirePanel from "@/components/product/WirePanel";
import { createClient } from "@/lib/supabase/server";
import { listAgentRunsForUser, type DashboardRun } from "@/lib/agent-run-service";
import { listWireForUser } from "@/lib/dispatch-service";
import { listWorkspaceRules } from "@/lib/workspace-rules-service";
import type { WorkspaceRule } from "@/lib/workspace-rule-matching";
import {
  dedupeConnections,
  sessionRunLinks,
  partitionSessionsByLink,
  partitionRecommendationsByLink,
  linkedSessionIdSet,
  type ConnectionRow,
} from "@/lib/agent-dashboard-presenter";
import {
  buildAgentViews,
  buildWorkspaceStatus,
  type WsConnection,
  type WsRun,
  type WsSession,
  type WsRule,
} from "@/lib/agent-workspace-data";
import { buildAgentApprovalCenter } from "@/lib/agent-approval-center";
import { loadAgentApprovalData } from "@/lib/agent-approval-center-data";
import ReviewerDemoWorkspace from "@/components/product/ReviewerDemoWorkspace";
import { isReviewerDemoAppMetadata } from "@/lib/reviewer-demo-access";

/**
 * /dashboard/agents — the Agent Workspace command center.
 * ----------------------------------------------------------------------------
 * Organized around current and historical run records, not database nouns.
 * Displayed data is run-linked and owner-scoped (RLS). Unlinked historical
 * records remain stored for audit, but are omitted from the normal workspace.
 */

export const dynamic = "force-dynamic";

type SessionRow = {
  id: string;
  agent_kind: string | null;
  source_quality: string | null;
  findings_count: number | null;
  rules_generated: number | null;
  summary: string | null;
  created_at: string;
};

function toWsRule(r: WorkspaceRule): WsRule {
  return {
    id: r.id,
    workspaceId: r.workspaceId,
    title: r.title,
    body: r.body,
    ruleType: r.ruleType,
    status: r.status,
    sourceReportId: r.sourceReportId,
    sourceSessionName: r.sourceSessionName,
    evidenceSummary: r.evidenceSummary ?? "",
    confidence: r.confidence,
    promotedAt: r.promotedAt,
    createdAt: r.createdAt,
  };
}

export default async function AgentsDashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = supabase ? await supabase.auth.getUser() : { data: { user: null } };

  if (isReviewerDemoAppMetadata(user?.app_metadata)) {
    return (
      <>
        <PageHeader
          title="Agent Workspace"
          description="Seeded run-control record with rules, controlled handoff, evidence, Run Passports, comparison, and human review."
        />
        <ReviewerDemoWorkspace />
      </>
    );
  }

  // Fetch connections + sessions via the cookie client (RLS → owner-scoped).
  const [connResult, sessionResult] = supabase
    ? await Promise.all([
        supabase
          .from("agent_connections")
          .select("id, workspace_id, agent_kind, repo_hint, status, created_at, last_seen_at")
          .eq("status", "active")
          .order("last_seen_at", { ascending: false })
          .limit(50),
        supabase
          .from("agent_sessions")
          .select("id, agent_kind, source_quality, findings_count, rules_generated, summary, created_at")
          .order("created_at", { ascending: false })
          .limit(25),
      ])
    : [
        { data: [], error: null },
        { data: [], error: null },
      ];

  const connections = (connResult.data ?? []) as ConnectionRow[];
  const sessions = (sessionResult.data ?? []) as SessionRow[];
  const runs = await listAgentRunsForUser();
  const dispatches = await listWireForUser({ limit: 20 });
  const [residentResult, adoptionResult, residentAuthorizationResult] = supabase ? await Promise.all([
    supabase.from("resident_instances").select("id, connection_id, provider, lease_expires_at, last_seen_at, revoked_at").order("last_seen_at", { ascending: false }).limit(50),
    supabase.from("result_adoptions").select("id, run_id, launch_grant_id, decision, rationale, plan_effect, created_at").order("created_at", { ascending: false }).limit(20),
    supabase.from("resident_provider_authorizations").select("id, resident_instance_id, repository_binding_id, approval_policy, revoked_at").is("revoked_at", null),
  ]) : [{ data: [] }, { data: [] }, { data: [] }];

  // Truthful connected-agents view: dedupe historical/test rows.
  const { groups: connectionGroups } = dedupeConnections(connections);

  // Run-linked vs legacy/unlinked sessions (via run.latest_session_id).
  // Unlinked sessions remain stored for audit; the Watchfloor shows only
  // run-linked evidence.
  const sessionLinks = sessionRunLinks(runs);
  const { linked: linkedSessions } = partitionSessionsByLink(sessions, sessionLinks);

  const workspaceIds = Array.from(
    new Set(connectionGroups.map((g) => g.latest.workspace_id).filter((id): id is string => Boolean(id))),
  );
  let rules: WorkspaceRule[] = [];
  try {
    const ruleLists = await Promise.all([
      listWorkspaceRules(),
      ...workspaceIds.map((workspaceId) => listWorkspaceRules(workspaceId)),
    ]);
    const byId = new Map<string, WorkspaceRule>();
    for (const rule of ruleLists.flat()) byId.set(rule.id, rule);
    rules = [...byId.values()];
  } catch {
    rules = [];
  }
  const allRecommended = rules.filter((r) => r.status === "needs_review");
  const active = rules.filter((r) => r.status === "active");
  // Run-linked recommendations vs legacy (by stored source session id).
  const linkedSessionIds = linkedSessionIdSet(runs);
  const { linked: recommended, legacy: legacyRecommended } = partitionRecommendationsByLink(
    allRecommended,
    linkedSessionIds,
  );

  // --- Shape inputs for the agent-first workspace model ---------------------
  const wsConnections: WsConnection[] = connectionGroups.map((g) => ({
    id: g.latest.id,
    workspace_id: g.latest.workspace_id,
    agent_kind: g.agent_kind,
    repo_hint: g.repo_hint,
    last_seen_at: g.latest.last_seen_at,
    liveness: g.liveness,
  }));
  const wsRuns: WsRun[] = runs.map((r: DashboardRun) => ({
    id: r.id,
    connection_id: r.connection_id,
    agent_kind: r.agent_kind,
    repo_hint: r.repo_hint,
    task_title: r.task_title,
    status: r.status,
    current_phase: r.current_phase,
    rules_loaded_count: r.rules_loaded_count,
    latest_session_id: r.latest_session_id,
    started_at: r.started_at,
    last_seen_at: r.last_seen_at,
  }));
  const wsLinkedSessions: WsSession[] = linkedSessions.map((s) => ({
    id: s.id,
    agent_kind: s.agent_kind,
    source_quality: s.source_quality,
    findings_count: s.findings_count,
    rules_generated: s.rules_generated,
    summary: s.summary,
    created_at: s.created_at,
    runId: sessionLinks.get(s.id) ?? null,
  }));
  const reviewRules = recommended.map(toWsRule);
  const activeRules = active.map(toWsRule);
  const legacyRules = legacyRecommended.map(toWsRule);

  const baseAgents = buildAgentViews({
    connections: wsConnections,
    runs: wsRuns,
    sessions: wsLinkedSessions,
    reviewRules,
    activeRules,
    unassignedCandidates: legacyRules,
  });
  const approvalData = await loadAgentApprovalData({
    runs,
    activeRules: active,
    connectionIds: wsConnections.map((connection) => connection.id),
  });
  const approvalCenter = buildAgentApprovalCenter({
    agents: baseAgents,
    passports: approvalData.passports,
    instructions: approvalData.instructions,
  });
  const agents = baseAgents.map((agent) => ({
    ...agent,
    approvalCount: approvalCenter.by_agent[agent.key],
    pendingApprovals: approvalCenter.by_agent[agent.key],
  }));
  const baseStatus = buildWorkspaceStatus({
    agents,
    runs: wsRuns,
    reviewRules,
    activeRules,
    unassignedCandidates: legacyRules,
  });
  const status = {
    ...baseStatus,
    needsApproval: approvalCenter.counts.total,
    rulesForReview: approvalCenter.counts.rules,
  };

  return (
    <div className="wf-atmosphere -m-6 p-6">
      <div className="mx-auto w-full max-w-[1400px]">
        {/* Hero-first: one slim masthead status line; the live run owns the viewport. */}
        <header className="wf-masthead">
          <h1 className="wf-masthead-title">The Watchfloor</h1>
          <span className="wf-masthead-status wf-micro">
            <CountUp value={status.connectedAgents} /> agent{status.connectedAgents === 1 ? "" : "s"} connected · <CountUp value={status.activeRuns} /> live run{status.activeRuns === 1 ? "" : "s"} · <CountUp value={approvalCenter.counts.total} /> decision{approvalCenter.counts.total === 1 ? "" : "s"} waiting
          </span>
          <span className="wf-masthead-tag ol-mono">Agents work under rules. Humans approve the record. OathLock preserves it.</span>
        </header>

        <AgentWorkspaceClient
          agents={agents}
          activeRules={activeRules}
          approvalRules={[...reviewRules, ...legacyRules]}
          approvalCenter={approvalCenter}
          passports={approvalData.passports}
          residentActivity={residentResult.data ?? []}
          adoptionDecisions={adoptionResult.data ?? []}
          residentAuthorizations={residentAuthorizationResult.data ?? []}
        />

        <Surface className="mt-4 p-4">
          <Section title="The Wire" description="Structured Dispatches as runs start, change phase, or record evidence.">
            <WirePanel initialDispatches={dispatches} />
          </Section>
        </Surface>

        <p className="wf-micro mt-8 text-[color:var(--ol-text-faint)]">
          Audit history is preserved for review.
        </p>
      </div>
    </div>
  );
}
