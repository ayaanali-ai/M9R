import { PageHeader } from "@/components/product/WorkspaceUI";
import AgentWorkspaceClient from "@/components/product/AgentWorkspaceClient";
import { createClient } from "@/lib/supabase/server";
import { listAgentRunsForUser, getTrialComparisonForUser, type DashboardRun } from "@/lib/agent-run-service";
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
import { DEMO_TWO_RUN_PROOF, DEMO_PROOF_LABEL } from "@/lib/fixtures/agent-loop-demo";
import ReviewerDemoWorkspace from "@/components/product/ReviewerDemoWorkspace";
import { isReviewerDemoAppMetadata } from "@/lib/reviewer-demo-access";

/**
 * /dashboard/agents — the Agent Workspace command center.
 * ----------------------------------------------------------------------------
 * Organized by user workflow (agent → state → approval → rules → evidence →
 * proof → next action), not by database nouns. All data is real and owner-scoped
 * (RLS). Legacy/unlinked/synthetic data is quarantined inside the client's
 * collapsed "Advanced / legacy data" section and the synthetic toggle — never
 * shown as current activity.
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
          description="Seeded walkthrough of rules, controlled handoff, evidence, Run Passports, comparison, and human review."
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

  // Truthful connected-agents view: dedupe historical/test rows.
  const { groups: connectionGroups } = dedupeConnections(connections);

  // Run-linked vs legacy/unlinked sessions (via run.latest_session_id).
  const sessionLinks = sessionRunLinks(runs);
  const { linked: linkedSessions, unlinked: unlinkedSessions } = partitionSessionsByLink(sessions, sessionLinks);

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
  const archived = rules.filter((r) => r.status === "retired");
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
  const wsLegacySessions: WsSession[] = unlinkedSessions.map((s) => ({
    id: s.id,
    agent_kind: s.agent_kind,
    source_quality: s.source_quality,
    findings_count: s.findings_count,
    rules_generated: s.rules_generated,
    summary: s.summary,
    created_at: s.created_at,
    runId: null,
  }));
  const reviewRules = recommended.map(toWsRule);
  const activeRules = active.map(toWsRule);
  const archivedRules = archived.map(toWsRule);
  const legacyRules = legacyRecommended.map(toWsRule);

  const agents = buildAgentViews({
    connections: wsConnections,
    runs: wsRuns,
    sessions: wsLinkedSessions,
    reviewRules,
    activeRules,
    unassignedCandidates: legacyRules,
  });
  const status = buildWorkspaceStatus({
    agents,
    runs: wsRuns,
    reviewRules,
    activeRules,
    unassignedCandidates: legacyRules,
  });

  // Conservative two-run proof (real if a later run evaluated Rule Health).
  const trial = await getTrialComparisonForUser();
  const proof = trial
    ? { baseline_run_id: trial.baseline_run_id, later_run_id: trial.later_run_id, honest_verdict: trial.honest_verdict }
    : null;
  const demoProof = {
    rule: DEMO_TWO_RUN_PROOF.rule.title,
    health: DEMO_TWO_RUN_PROOF.health,
    copy: DEMO_TWO_RUN_PROOF.copy,
  };

  return (
    <>
      <PageHeader
        title="Agent Workspace"
        description="Connect coding agents, approve evidence, promote rules, and track whether later runs follow them."
      />

      <AgentWorkspaceClient
        agents={agents}
        status={status}
        activeRules={activeRules}
        archivedRules={archivedRules}
        legacyRecommendations={legacyRules}
        legacySessions={wsLegacySessions}
        proof={proof}
        demoProof={demoProof}
        demoLabel={DEMO_PROOF_LABEL}
      />

      <p className="mt-6 text-[11px] leading-relaxed text-zinc-600">
        OathLock evaluates evidence; it does not guarantee improvement or assert a rule is proven.
        Token/cost comparisons require explicit usage metadata; output quality requires tests, build
        results, acceptance criteria, or human review. Rule Health only appears once a later run loads
        active rules and submits evidence.
      </p>
    </>
  );
}
