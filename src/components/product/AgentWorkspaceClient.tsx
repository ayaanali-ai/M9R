"use client";

import { type FormEvent, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import PromoteRuleButton from "@/components/product/PromoteRuleButton";
import ProductConfirmDialog from "@/components/product/ProductConfirmDialog";
import { AgentMark, Button, StatusLozenge, Surface, Meta, type LozengeTone } from "@/components/product/WorkspaceUI";
import {
  runDisplayStatus,
  selectCurrentRun,
  type AgentView,
  type WorkspaceStatus,
  type WsRule,
  type WsRun,
  type WsSession,
  type AgentKindKey,
} from "@/lib/agent-workspace-data";
import type { PreflightDecision, PreflightStatus } from "@/lib/agent-preflight-service";
import type { PassportStatus, RunPassport } from "@/lib/run-passport-service";
import { buildRunHandoff, OATHLOCK_INBOX_COMMAND, type RunHandoff } from "@/lib/run-handoff-service";

/**
 * AgentWorkspaceClient — the interactive command center.
 * ----------------------------------------------------------------------------
 * Organized around run records: filter by agent in the top rail, identify the
 * current run, inspect recent runs, then open one record for instructions,
 * approved evidence, Run Passport, and human review. All displayed data is
 * run-linked and owner-scoped. Historical unlinked records remain stored for
 * audit, but are intentionally omitted from this normal workspace.
 */

type Selected = AgentKindKey | "all";

const DELETE_DRAFT_CONFIRM = "Delete this draft? The draft will be removed.";
const DELETE_ARCHIVED_CONFIRM = "Delete this archived rule? The archived rule will be removed from product views. Its audit history remains stored.";
const ARCHIVE_RULE_CONFIRM = "Archive this active rule? It will stop being returned to agents.";
const RESTORE_RULE_CONFIRM = "Restore this archived rule? It returns to review and must be promoted again before agents can load it.";
const DISCONNECT_AGENT_CONFIRM = "Disconnect this coding agent? Existing local tokens for this agent will be revoked. Historical runs, evidence, Run Passports, and review decisions will be preserved.";

const LIVENESS_LABEL: Record<string, string> = {
  active: "Connected",
  stale: "Stale",
  not_seen: "Connected, not seen yet",
  none: "Not connected",
};
const READINESS_LOZ: Record<string, LozengeTone> = {
  ready: "ok",
  blocked: "danger",
  mismatch: "warn",
};
const PREFLIGHT_STATUS_LABEL: Record<PreflightStatus, string> = {
  allowed: "Allowed to start",
  warned: "Start with caution",
  needs_approval: "Human approval required",
  blocked: "Blocked by policy",
};
const PREFLIGHT_STATUS_TONE: Record<PreflightStatus, LozengeTone> = {
  allowed: "ok",
  warned: "warn",
  needs_approval: "warn",
  blocked: "danger",
};
const PASSPORT_STATUS_LABEL: Record<PassportStatus, string> = {
  incomplete: "Incomplete",
  review_ready: "Review ready",
  needs_review: "Needs review",
  missing_evidence: "Missing evidence",
  blocked_or_failed: "Blocked or failed",
};
const PASSPORT_STATUS_TONE: Record<PassportStatus, LozengeTone> = {
  incomplete: "neutral",
  review_ready: "ok",
  needs_review: "warn",
  missing_evidence: "warn",
  blocked_or_failed: "danger",
};

type HumanReviewChoice = Exclude<RunPassport["human_review"]["decision"], null>;

const REVIEW_DECISION_LABEL: Record<HumanReviewChoice, string> = {
  reviewed: "Reviewed",
  needs_follow_up: "Needs follow-up",
  not_accepted: "Not accepted",
};

const REVIEW_DECISION_COPY: Record<HumanReviewChoice, string> = {
  reviewed: "I reviewed the Run Passport and evidence summary.",
  needs_follow_up: "This run needs more work or clearer evidence before it should be trusted.",
  not_accepted: "This run should not be accepted as-is.",
};

const REVIEW_DECISION_TONE: Record<HumanReviewChoice, LozengeTone> = {
  reviewed: "ok",
  needs_follow_up: "warn",
  not_accepted: "danger",
};

type StartRunResponse = {
  run_id?: string;
  status?: string;
  started_at?: string | null;
  error?: string;
  preflight?: {
    status?: string | null;
    risk_level?: string | null;
  };
};

type CreateInstructionResponse = {
  ok?: true;
  message?: string;
  error?: string;
  instruction?: {
    id: string;
    instruction: string;
    status: "queued" | "pulled";
    created_at: string;
    pulled_at: string | null;
  };
};

function rel(value: string | null): string {
  if (!value) return "never";
  const secs = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (secs < 60) return `${secs}s ago`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  return `${Math.floor(secs / 86400)}d ago`;
}
const short = (id: string) => (id.length > 8 ? id.slice(0, 8) : id);

export default function AgentWorkspaceClient({
  agents,
  status,
  activeRules,
  archivedRules,
  proof,
}: {
  agents: AgentView[];
  status: WorkspaceStatus;
  activeRules: WsRule[];
  archivedRules: WsRule[];
  legacyRecommendations: WsRule[];
  legacySessions: WsSession[];
  proof: { baseline_run_id: string; later_run_id: string; honest_verdict: string } | null;
}) {
  const [selected, setSelected] = useState<Selected>("all");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(() => {
    const initialRuns = agents.flatMap((agent) => agent.runs).sort(byLastSeen);
    return initialRuns[0]?.id ?? null;
  });

  const selectedAgent = selected === "all" ? null : agents.find((a) => a.key === selected) ?? null;
  const allRuns = useMemo(() => agents.flatMap((a) => a.runs).sort(byLastSeen), [agents]);
  const allSessions = useMemo(() => agents.flatMap((a) => a.sessions).sort(byCreated), [agents]);
  const visibleRuns = selectedAgent ? selectedAgent.runs : allRuns;
  const visibleSessions = selectedAgent ? selectedAgent.sessions : allSessions;
  const reviewRules = selectedAgent ? selectedAgent.reviewRules : agents.flatMap((a) => a.reviewRules);
  const visibleActiveRules = selectedAgent?.workspaceId
    ? activeRules.filter((r) => r.workspaceId === selectedAgent.workspaceId)
    : activeRules;
  const visibleArchivedRules = selectedAgent?.workspaceId
    ? archivedRules.filter((r) => r.workspaceId === selectedAgent.workspaceId)
    : archivedRules;
  const resolvedSelectedRunId = visibleRuns.some((run) => run.id === selectedRunId)
    ? selectedRunId
    : visibleRuns[0]?.id ?? null;
  const currentRun = selectedAgent
    ? selectCurrentRun(visibleRuns, { agentConnected: selectedAgent.connected })
    : null;
  const attentionRuns = selectedAgent
    ? currentRun
      ? [currentRun]
      : []
    : agents
        .map((agent) => selectCurrentRun(agent.runs, { agentConnected: agent.connected }))
        .filter((run): run is WsRun => Boolean(run))
        .slice(0, 3);

  function selectAgent(next: Selected) {
    setSelected(next);
    const nextRuns = next === "all"
      ? allRuns
      : agents.find((agent) => agent.key === next)?.runs ?? [];
    setSelectedRunId(nextRuns[0]?.id ?? null);
  }

  return (
    <div className="mt-5">
      <nav aria-label="Agent filters" className="flex gap-2 overflow-x-auto pb-2">
        <AgentRailItem
          label="All agents"
          agentKey="all"
          selected={selected === "all"}
          onClick={() => selectAgent("all")}
          sub={`${status.connectedAgents} connected`}
        />
        {agents.map((agent) => (
          <AgentRailItem
            key={agent.key}
            label={agent.label}
            agentKey={agent.key}
            selected={selected === agent.key}
            onClick={() => selectAgent(agent.key)}
            liveness={agent.liveness}
            pending={agent.pendingApprovals}
            activeRules={agent.activeRulesCount}
            sub={agent.connected ? `seen ${rel(agent.lastSeenAt)}` : "not connected"}
          />
        ))}
      </nav>

      <Surface className="ol-plate mt-3 grid grid-cols-2 divide-x divide-y divide-[color:var(--ol-border-subtle)] overflow-hidden p-0 sm:grid-cols-3 lg:grid-cols-5 lg:divide-y-0">
        <Stat label="Connected agents" value={status.connectedAgents} />
        <Stat label="Active runs" value={status.activeRuns} tone={status.activeRuns > 0 ? "info" : "neutral"} />
        <Stat label="Needs approval" value={status.needsApproval} tone={status.needsApproval > 0 ? "warn" : "neutral"} />
        <Stat label="Rules for review" value={status.rulesForReview} tone={status.rulesForReview > 0 ? "warn" : "neutral"} />
        <Stat label="Active rules" value={status.activeRules} tone={status.activeRules > 0 ? "active" : "neutral"} />
      </Surface>

      {selectedAgent && <AgentControlPanel agent={selectedAgent} />}

      <div className="mt-5 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <main className="min-w-0">
          <CurrentRunOverview
            agent={selectedAgent}
            agents={agents}
            runs={attentionRuns}
            onSelectRun={setSelectedRunId}
          />
          <RunWorkspace
            key={resolvedSelectedRunId ?? "no-run"}
            runs={visibleRuns}
            sessions={visibleSessions}
            agents={agents}
            selectedRunId={resolvedSelectedRunId}
            currentRunId={currentRun?.id ?? null}
            emptyHint={selectedAgent ? "No runs for this agent yet. Start one with npx oathlock run start." : "No runs yet. Start one with npx oathlock run start."}
          />
        </main>

        <aside className="space-y-4">
          <RulesSnapshotSummary
            activeRules={visibleActiveRules}
            reviewRules={reviewRules}
            archivedRules={visibleArchivedRules}
          />
          <RecentRunsPanel
            runs={visibleRuns}
            agents={agents}
            currentRunId={currentRun?.id ?? null}
            selectedRunId={resolvedSelectedRunId}
            onSelectRun={setSelectedRunId}
            emptyHint={selectedAgent ? "No runs for this agent yet." : "No runs yet."}
          />
          <details className="ol-panel p-4">
            <summary className="cursor-pointer text-[13px] font-semibold text-[color:var(--ol-text-primary)]">
              Rules maintenance ({reviewRules.length + visibleActiveRules.length + visibleArchivedRules.length})
            </summary>
            <p className="mt-2 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
              Review drafts, promote active repo rules, and archive rules without deleting audit history.
            </p>
            <div className="mt-4">
              <RulesTab
                reviewRules={reviewRules}
                activeRules={visibleActiveRules}
                archivedRules={visibleArchivedRules}
                agent={selectedAgent ?? undefined}
              />
            </div>
          </details>
          <details className="ol-panel p-4">
            <summary className="cursor-pointer text-[13px] font-semibold text-[color:var(--ol-text-primary)]">Compare runs</summary>
            <div className="mt-4"><ProofTab proof={proof} /></div>
          </details>
        </aside>
      </div>
    </div>
  );
}

function CurrentRunOverview({
  agent,
  agents,
  runs,
  onSelectRun,
}: {
  agent: AgentView | null;
  agents: AgentView[];
  runs: WsRun[];
  onSelectRun: (runId: string) => void;
}) {
  const title = agent ? "Current Run" : "Runs needing attention";
  return (
    <section className="mt-5" aria-labelledby="current-run-heading">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="current-run-heading" className="text-[14px] font-semibold text-[color:var(--ol-text-primary)]">{title}</h2>
          <p className="mt-0.5 text-[11px] text-[color:var(--ol-text-muted)]">
            {agent
              ? "The latest active or recently updated run for this agent."
              : "Active, waiting, stale, or evidence-incomplete runs across the workspace."}
          </p>
        </div>
        {agent && <ReadinessBadge readiness={agent.readiness} />}
      </div>

      {runs.length === 0 ? (
        <Surface className="p-4">
          <Empty>{agent ? "No current run for this agent." : "No runs currently need attention."}</Empty>
        </Surface>
      ) : (
        <div className="grid gap-2 lg:grid-cols-3">
          {runs.map((run) => {
            const owner = agent ?? agentForRun(agents, run);
            const operational = runDisplayStatus(run, {
              currentRunId: run.id,
              agentConnected: owner?.connected ?? false,
            });
            const passportReady = Boolean(run.latest_session_id);
            return (
              <Surface key={run.id} variant="elevated" className="p-3">
                <div className="flex items-start gap-3">
                  <AgentMark agentKey={owner?.key ?? run.agent_kind ?? "other"} size={30} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-semibold text-[color:var(--ol-text-primary)]">{run.task_title || "Run"}</div>
                    <Meta className="mt-1">
                      <span>run {short(run.id)}</span>
                      <span>{run.current_phase || "phase not reported"}</span>
                    </Meta>
                  </div>
                  <StatusLozenge tone={operational.tone}>{operational.label}</StatusLozenge>
                </div>
                <div className="mt-3 rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-2.5">
                  <div className="text-[11px] font-medium text-[color:var(--ol-text-primary)]">
                    {passportReady ? "Run Passport ready" : "Run Passport incomplete"}
                  </div>
                  <p className="mt-1 text-[10px] leading-relaxed text-[color:var(--ol-text-muted)]">
                    Next: {passportReady ? "Review the evidence record before making a human decision." : "Submit approved evidence after the agent finishes."}
                  </p>
                  <Button type="button" size="sm" variant="secondary" className="mt-2" onClick={() => onSelectRun(run.id)}>
                    {passportReady ? "View Run Passport" : "Submit approved evidence"}
                  </Button>
                </div>
              </Surface>
            );
          })}
        </div>
      )}
    </section>
  );
}

function RulesSnapshotSummary({
  activeRules,
  reviewRules,
  archivedRules,
}: {
  activeRules: WsRule[];
  reviewRules: WsRule[];
  archivedRules: WsRule[];
}) {
  return (
    <Surface className="p-4">
      <div className="ol-plate-label">Rules snapshot</div>
      <h2 className="mt-1 text-[14px] font-semibold text-[color:var(--ol-text-primary)]">Repo rule state</h2>
      <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
        Active rules are available before the next run. Drafts and archived rules stay out of the agent fetch path.
      </p>
      <dl className="mt-3 grid grid-cols-3 gap-2">
        <RuleCount label="Active" value={activeRules.length} />
        <RuleCount label="Review" value={reviewRules.length} />
        <RuleCount label="Archived" value={archivedRules.length} />
      </dl>
      <Link
        href="/dashboard/workspace-rules"
        className="mt-3 inline-flex text-[11px] font-medium text-[color:var(--ol-accent-text)] hover:underline"
      >
        Manage workspace rules
      </Link>
    </Surface>
  );
}

function RuleCount({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] px-2 py-2">
      <dt className="text-[9px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">{label}</dt>
      <dd className="ol-mono ol-num mt-1 text-[16px] text-[color:var(--ol-text-primary)]">{value}</dd>
    </div>
  );
}

function AgentControlPanel({ agent }: { agent: AgentView }) {
  const router = useRouter();
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const [disconnectOpen, setDisconnectOpen] = useState(false);

  async function disconnectAgent() {
    if (!agent.connectionId || disconnectBusy) return;
    setDisconnectOpen(false);
    setDisconnectBusy(true);
    setDisconnectError(null);
    try {
      const res = await fetch(`/api/agent/connections/${agent.connectionId}/disconnect`, {
        method: "POST",
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Could not disconnect this coding agent.");
      router.refresh();
    } catch (err) {
      setDisconnectError(err instanceof Error ? err.message : "Could not disconnect this coding agent.");
    } finally {
      setDisconnectBusy(false);
    }
  }

  return (
    <Surface className="mt-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <AgentMark agentKey={agent.key} size={34} />
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold text-[color:var(--ol-text-primary)]">{agent.label}</h2>
            <div className="mt-0.5 text-[11px] text-[color:var(--ol-text-muted)]">
              {agent.connected
                ? <span>{LIVENESS_LABEL[agent.liveness]} · {agent.repoHint || "workspace"} · last seen {rel(agent.lastSeenAt)}</span>
                : <span>Not connected</span>}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ReadinessBadge readiness={agent.readiness} />
          {agent.connected && (
            <Button type="button" variant="secondary" size="sm" onClick={() => setDisconnectOpen(true)} disabled={disconnectBusy}>
              {disconnectBusy ? "Disconnecting" : "Disconnect coding agent"}
            </Button>
          )}
        </div>
      </div>

      {disconnectError && <p role="alert" className="mt-2 text-[11px] text-red-300/85">{disconnectError}</p>}
      {!agent.connected && <NotConnected agentKey={agent.key} setupCommand={agent.setupCommand} />}

      <details className="mt-4 rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-3">
        <summary className="cursor-pointer text-[12px] font-semibold text-[color:var(--ol-text-primary)]">Start a controlled run</summary>
        <PreflightPanel key={agent.connectionId ?? agent.key} agent={agent} />
      </details>

      <ProductConfirmDialog
        open={disconnectOpen}
        title={`Disconnect ${agent.label}?`}
        description={DISCONNECT_AGENT_CONFIRM}
        confirmLabel="Disconnect coding agent"
        busy={disconnectBusy}
        onCancel={() => setDisconnectOpen(false)}
        onConfirm={() => void disconnectAgent()}
      />
    </Surface>
  );
}

function PreflightPanel({ agent }: { agent: AgentView }) {
  const router = useRouter();
  const [taskDescription, setTaskDescription] = useState("");
  const [pathHints, setPathHints] = useState("");
  const [preflightDecision, setPreflightDecision] = useState<PreflightDecision | null>(null);
  const [approvalConfirmed, setApprovalConfirmed] = useState(false);
  const [approvalNote, setApprovalNote] = useState("");
  const [startedRunHandoff, setStartedRunHandoff] = useState<RunHandoff | null>(null);
  const [busy, setBusy] = useState(false);
  const [startBusy, setStartBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startDisabled =
    !preflightDecision ||
    preflightDecision.status === "blocked" ||
    (preflightDecision.status === "needs_approval" && !approvalConfirmed) ||
    !agent.connectionId ||
    !taskDescription.trim() ||
    startBusy;
  const canRunPreflight = Boolean(agent.connectionId && taskDescription.trim() && !busy && !startBusy);

  async function runPreflight(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!agent.connectionId) return;
    setBusy(true);
    setError(null);
    setPreflightDecision(null);
    setApprovalConfirmed(false);
    setApprovalNote("");
    setStartedRunHandoff(null);

    try {
      const res = await fetch("/api/agent/preflight", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          connection_id: agent.connectionId,
          task: taskDescription,
          path_hints: parsePathHints(pathHints),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as PreflightDecision | { error?: string };
      if (!res.ok || !("ok" in json)) {
        throw new Error("error" in json && json.error ? json.error : "Preflight check failed.");
      }
      setPreflightDecision(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Preflight check failed.");
    } finally {
      setBusy(false);
    }
  }

  async function startControlledRun() {
    if (startDisabled || !preflightDecision || !agent.connectionId) return;
    setStartBusy(true);
    setError(null);
    setStartedRunHandoff(null);

    try {
      const res = await fetch("/api/agent/run/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          connection_id: agent.connectionId,
          task: taskDescription,
          task_title: taskDescription,
          path_hints: parsePathHints(pathHints),
          approved_by_human: approvalConfirmed,
          approval_note: approvalNote,
          preflight: {
            status: preflightDecision.status,
            risk_level: preflightDecision.risk_level,
            sensitive_areas: preflightDecision.sensitive_areas,
            matched_rule_count: preflightDecision.matched_rules.length,
            approval_required: preflightDecision.approval_required,
          },
        }),
      });
      const json = (await res.json().catch(() => ({}))) as StartRunResponse;
      if (!res.ok || !json.run_id) throw new Error(json.error || "Could not start controlled run.");
      setStartedRunHandoff(buildRunHandoff({
        runId: json.run_id,
        agentName: agent.label,
        agentKind: agent.key,
        task: taskDescription,
        startedAt: json.started_at ?? null,
        preflightStatus: json.preflight?.status ?? preflightDecision.status,
        preflightRisk: json.preflight?.risk_level ?? preflightDecision.risk_level,
        hasEvidence: false,
      }));
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start controlled run.");
    } finally {
      setStartBusy(false);
    }
  }

  return (
    <Surface className="mt-4 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[12px] font-semibold text-[color:var(--ol-text-primary)]">Preflight</div>
          <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
            Check a proposed agent task against active repo rules before a run starts.
          </p>
        </div>
        {preflightDecision && (
          <StatusLozenge tone={PREFLIGHT_STATUS_TONE[preflightDecision.status]}>{PREFLIGHT_STATUS_LABEL[preflightDecision.status]}</StatusLozenge>
        )}
      </div>

      <form onSubmit={runPreflight} className="mt-3 grid gap-2">
        <label className="block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
          Task description
          <textarea
            value={taskDescription}
            onChange={(event) => setTaskDescription(event.target.value)}
            className="mt-1 min-h-20 w-full resize-y rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[12px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
            placeholder="Describe the agent task before it starts"
            required
          />
        </label>
        <label className="block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
          Path hints
          <textarea
            value={pathHints}
            onChange={(event) => setPathHints(event.target.value)}
            className="mt-1 min-h-16 w-full resize-y rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[12px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
            placeholder="src/app/api/auth/route.ts, supabase/migrations"
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="secondary" size="sm" disabled={!canRunPreflight}>
            {busy ? "Checking..." : "Run preflight"}
          </Button>
          {!agent.connectionId && (
            <span className="text-[11px] text-[color:var(--ol-text-muted)]">Connect this agent before running preflight for its workspace.</span>
          )}
        </div>
      </form>

      {error && <p role="alert" className="mt-2 text-[11px] text-red-300/85">{error}</p>}

      {preflightDecision && (
        <div className="mt-3 space-y-3 rounded-lg border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusLozenge tone={PREFLIGHT_STATUS_TONE[preflightDecision.status]}>{PREFLIGHT_STATUS_LABEL[preflightDecision.status]}</StatusLozenge>
            <StatusLozenge tone={preflightDecision.risk_level === "high" ? "danger" : preflightDecision.risk_level === "medium" ? "warn" : "ok"}>
              risk: {preflightDecision.risk_level}
            </StatusLozenge>
            <StatusLozenge>{preflightDecision.active_rule_count} active rules checked</StatusLozenge>
          </div>
          <p className="text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">{preflightDecision.summary}</p>

          <PreflightList
            title="Sensitive areas"
            items={preflightDecision.sensitive_areas}
            empty="None detected."
          />
          <PreflightMatchedRules rules={preflightDecision.matched_rules} />
          <PreflightList
            title="Missing requirements"
            items={preflightDecision.missing_requirements}
            empty="None."
          />
          <PreflightList
            title="Recommended requirements"
            items={preflightDecision.recommended_requirements}
            empty="None."
          />

          <div>
            <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Next step</div>
            <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">{preflightDecision.next_step}</p>
          </div>

          <div className="rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-0)] p-2">
            <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Dashboard run start</div>
            {preflightDecision.status === "blocked" ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="text-[11px] leading-relaxed text-[color:var(--ol-danger)]">Blocked by policy. This task cannot start from the dashboard.</p>
                <Button type="button" variant="secondary" size="sm" disabled>
                  Blocked by policy
                </Button>
              </div>
            ) : (
              <>
                {preflightDecision.status === "warned" && (
                  <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-warn)]">Start with caution. Review the listed requirements before starting the controlled run.</p>
                )}
                {preflightDecision.status === "needs_approval" && (
                  <div className="mt-2 space-y-2">
                    <label className="flex items-start gap-2 text-[11px] leading-relaxed text-[color:var(--ol-text-secondary)]">
                      <input
                        type="checkbox"
                        checked={approvalConfirmed}
                        onChange={(event) => setApprovalConfirmed(event.target.checked)}
                        className="mt-0.5"
                      />
                      <span>I approve starting this high-risk agent run.</span>
                    </label>
                    <label className="block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
                      Approval note (optional)
                      <input
                        value={approvalNote}
                        onChange={(event) => setApprovalNote(event.target.value)}
                        className="mt-1 w-full rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-1)] px-2 py-1.5 text-[12px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none"
                        placeholder="Short approval reference"
                      />
                    </label>
                  </div>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={() => void startControlledRun()} disabled={startDisabled}>
                    {startBusy ? "Starting" : startButtonLabel(preflightDecision.status, approvalConfirmed)}
                  </Button>
                </div>
                {startedRunHandoff && <ControlledRunHandoffPanel handoff={startedRunHandoff} />}
              </>
            )}
          </div>
        </div>
      )}
    </Surface>
  );
}

function InstructionChannelPanel({ agent }: { agent: AgentView }) {
  const router = useRouter();
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const disabled = !agent.connectionId || !instruction.trim() || busy;

  async function sendInstruction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !agent.connectionId) return;

    setBusy(true);
    setError(null);
    setNote(null);

    try {
      const res = await fetch("/api/agent/inbox", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          connection_id: agent.connectionId,
          instruction,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as CreateInstructionResponse;
      if (!res.ok || !json.instruction) {
        throw new Error(json.error || "Could not send instruction.");
      }

      setInstruction("");
      setNote("Instruction queued for the Agent inbox.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send instruction.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Surface className="mt-4 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[12px] font-semibold text-[color:var(--ol-text-primary)]">Instruction channel</div>
          <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
            Send instruction to agent. The connected agent reads it from the Agent inbox.
          </p>
        </div>
        <StatusLozenge tone={agent.connectionId ? "info" : "neutral"}>Agent inbox</StatusLozenge>
      </div>

      <div className="mt-3 rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Pull instructions with the CLI</div>
            <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
              Run this in the same repo when the agent should check its inbox.
            </p>
          </div>
          <CopyButton text={OATHLOCK_INBOX_COMMAND} label="Copy Agent inbox command" />
        </div>
        <code className="mt-2 block overflow-x-auto rounded bg-black/30 px-2 py-1.5 font-mono text-[11px] text-[color:var(--ol-text-secondary)]">
          {OATHLOCK_INBOX_COMMAND}
        </code>
      </div>

      <form onSubmit={sendInstruction} className="mt-3 grid gap-2">
        <label className="block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
          Instruction
          <textarea
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            maxLength={1000}
            className="mt-1 min-h-20 w-full resize-y rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[12px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
            placeholder="Short instruction for the connected coding agent"
            disabled={!agent.connectionId || busy}
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="secondary" size="sm" disabled={disabled}>
            {busy ? "Sending" : "Send instruction to agent"}
          </Button>
          {!agent.connectionId && (
            <span className="text-[11px] text-[color:var(--ol-text-muted)]">Connect this agent before using the instruction channel.</span>
          )}
        </div>
      </form>

      {note && <p className="mt-2 text-[11px] text-[color:var(--ol-ok)]">{note}</p>}
      {error && <p role="alert" className="mt-2 text-[11px] text-red-300/85">{error}</p>}
    </Surface>
  );
}

function parsePathHints(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function startButtonLabel(status: PreflightStatus, approved: boolean): string {
  if (status === "allowed") return "Start controlled run";
  if (status === "warned") return "Start controlled run with caution";
  if (status === "needs_approval") return approved ? "Start approved run" : "Start approved run";
  return "Blocked by policy";
}

function PreflightList({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">{title}</div>
      {items.length > 0 ? (
        <ul className="mt-1 space-y-1">
          {items.map((item) => (
            <li key={item} className="text-[11px] leading-relaxed text-[color:var(--ol-text-secondary)]">{item}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-[11px] text-[color:var(--ol-text-muted)]">{empty}</p>
      )}
    </div>
  );
}

function PreflightMatchedRules({ rules }: { rules: PreflightDecision["matched_rules"] }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Matched rules</div>
      {rules.length > 0 ? (
        <ul className="mt-1 space-y-1">
          {rules.map((rule) => (
            <li key={rule.id} className="text-[11px] leading-relaxed text-[color:var(--ol-text-secondary)]">
              <span className="font-medium text-[color:var(--ol-text-primary)]">{rule.title}</span>
              <span className="text-[color:var(--ol-text-muted)]"> — {rule.reason}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-[11px] text-[color:var(--ol-text-muted)]">No active repo rules matched.</p>
      )}
    </div>
  );
}

const RECENT_RUN_LIMIT = 5;

function RecentRunsPanel({
  runs,
  agents,
  currentRunId,
  selectedRunId,
  onSelectRun,
  emptyHint,
}: {
  runs: WsRun[];
  agents: AgentView[];
  currentRunId: string | null;
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
  emptyHint: string;
}) {
  const [showAllRuns, setShowAllRuns] = useState(false);
  const displayedRuns = showAllRuns ? runs : runs.slice(0, RECENT_RUN_LIMIT);

  return (
    <Surface className="p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="ol-plate-label">History</div>
          <h2 className="mt-1 text-[14px] font-semibold text-[color:var(--ol-text-primary)]">Recent Runs</h2>
        </div>
        <span className="ol-mono text-[10px] text-[color:var(--ol-text-faint)]">{runs.length}</span>
      </div>
      {displayedRuns.length === 0 ? (
        <div className="mt-3"><Empty>{emptyHint}</Empty></div>
      ) : (
        <div className="mt-3 divide-y divide-[color:var(--ol-border-subtle)] border-y border-[color:var(--ol-border-subtle)]">
          {displayedRuns.map((run) => {
            const owner = agentForRun(agents, run);
            const state = runDisplayStatus(run, {
              currentRunId,
              agentConnected: owner?.connected ?? false,
            });
            return (
              <div
                key={run.id}
                className="py-2.5"
                style={{ background: run.id === selectedRunId ? "var(--ol-surface-2)" : "transparent" }}
              >
                <div className="flex items-start gap-2">
                  <AgentMark agentKey={owner?.key ?? run.agent_kind ?? "other"} size={24} />
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onSelectRun(run.id)}>
                    <span className="block truncate text-[11px] font-medium text-[color:var(--ol-text-primary)]">{run.task_title || "Run"}</span>
                    <span className="mt-0.5 block text-[9px] text-[color:var(--ol-text-faint)]">
                      {rel(run.last_seen_at)} · {run.latest_session_id ? "evidence submitted" : "evidence waiting"}
                    </span>
                  </button>
                  <StatusLozenge tone={state.tone}>{state.label}</StatusLozenge>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectRun(run.id)}
                  className="mt-1.5 text-[10px] font-medium text-[color:var(--ol-accent-text)] hover:underline"
                >
                  {run.latest_session_id ? "View Run Passport" : "Open run record"}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {runs.length > RECENT_RUN_LIMIT && (
        <button
          type="button"
          onClick={() => setShowAllRuns((value) => !value)}
          className="mt-3 text-[11px] font-medium text-[color:var(--ol-text-secondary)] hover:text-[color:var(--ol-text-primary)]"
        >
          {showAllRuns ? "Show fewer runs" : `Show more runs (${runs.length - RECENT_RUN_LIMIT})`}
        </button>
      )}
    </Surface>
  );
}

type RunRecordTab = "evidence" | "instructions" | "passport" | "review";

function RunWorkspace({
  runs,
  sessions,
  agents,
  selectedRunId,
  currentRunId,
  emptyHint,
}: {
  runs: WsRun[];
  sessions: WsSession[];
  agents: AgentView[];
  selectedRunId: string | null;
  currentRunId: string | null;
  emptyHint: string;
}) {
  const router = useRouter();
  const [passport, setPassport] = useState<RunPassport | null>(null);
  const [passportError, setPassportError] = useState<string | null>(null);
  const [loadingPassportRunId, setLoadingPassportRunId] = useState<string | null>(null);
  const [evidenceText, setEvidenceText] = useState("");
  const [evidenceApproved, setEvidenceApproved] = useState(false);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitNote, setSubmitNote] = useState<string | null>(null);
  const [recordTab, setRecordTab] = useState<RunRecordTab>("evidence");
  const selectedRun = runs.find((run) => run.id === selectedRunId) ?? runs[0] ?? null;
  const selectedAgent = selectedRun ? agentForRun(agents, selectedRun) : null;
  const connectionId = selectedAgent?.connectionId ?? null;
  const isCurrentRun = Boolean(selectedRun && selectedRun.id === currentRunId);
  const selectedSessions = selectedRun
    ? sessions.filter((session) => session.runId === selectedRun.id)
    : [];

  function resetEvidenceForm() {
    setEvidenceText("");
    setEvidenceApproved(false);
    setSubmitError(null);
    setSubmitNote(null);
  }

  async function loadPassport(run: WsRun, force = false) {
    if (force || passport?.run_id !== run.id) setPassport(null);
    setPassportError(null);
    setLoadingPassportRunId(run.id);

    try {
      const res = await fetch(`/api/agent/runs/${run.id}/passport`);
      const json = (await res.json().catch(() => ({}))) as { ok?: true; passport?: RunPassport; error?: string };
      if (!res.ok || !json.passport) throw new Error(json.error || "Could not load run passport.");
      setPassport(json.passport);
    } catch (err) {
      setPassportError(err instanceof Error ? err.message : "Could not load run passport.");
    } finally {
      setLoadingPassportRunId(null);
    }
  }

  async function submitEvidence(run: WsRun) {
    if (!connectionId) {
      setSubmitError("Connect this agent before submitting evidence.");
      return;
    }
    if (!evidenceText.trim()) {
      setSubmitError("Evidence is required.");
      return;
    }
    if (!evidenceApproved) {
      setSubmitError("Approve the evidence before submitting.");
      return;
    }

    setSubmitBusy(true);
    setSubmitError(null);
    setSubmitNote(null);

    try {
      const res = await fetch("/api/agent/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          run_id: run.id,
          connection_id: connectionId,
          human_approved_submission: true,
          session_text: evidenceText,
          agent_kind: run.agent_kind,
          redaction_status: "human_reviewed",
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Could not submit evidence.");

      resetEvidenceForm();
      await loadPassport(run, true);
      router.refresh();
      setSubmitNote("Evidence submitted. Run Passport updated.");
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not submit evidence.");
    } finally {
      setSubmitBusy(false);
    }
  }

  if (runs.length === 0) {
    return (
      <section className="mt-4">
        <h2 className="text-[14px] font-semibold text-[color:var(--ol-text-primary)]">Run record</h2>
        <Surface className="mt-2 p-4"><Empty>{emptyHint}</Empty></Surface>
      </section>
    );
  }

  if (!selectedRun) return null;

  const handoff = buildRunHandoff({
    runId: selectedRun.id,
    agentName: selectedAgent?.label,
    agentKind: selectedRun.agent_kind,
    task: selectedRun.task_title,
    startedAt: selectedRun.started_at,
    hasEvidence: Boolean(selectedRun.latest_session_id),
  });
  const operational = runDisplayStatus(selectedRun, {
    currentRunId,
    agentConnected: selectedAgent?.connected ?? false,
  });
  const submitAnchorId = `submit-evidence-${selectedRun.id}`;
  const tabs: Array<{ id: RunRecordTab; label: string }> = [
    { id: "evidence", label: "Evidence" },
    { id: "instructions", label: "Instruction Channel" },
    { id: "passport", label: "Run Passport" },
    { id: "review", label: "Human Review Decision" },
  ];

  return (
      <section className="mt-4" aria-labelledby="run-record-heading">
        <Surface variant="elevated" className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <AgentMark agentKey={selectedAgent?.key ?? selectedRun.agent_kind ?? "other"} size={34} />
              <div className="min-w-0">
                <div className="ol-plate-label">Run record</div>
                <h2 id="run-record-heading" className="mt-1 truncate text-[15px] font-semibold text-[color:var(--ol-text-primary)]">
                  {selectedRun.task_title || "Run"}
                </h2>
                <Meta className="mt-1">
                  <span>run {short(selectedRun.id)}</span>
                  <span>{selectedRun.rules_loaded_count} rules loaded</span>
                  <span>{selectedRun.current_phase || "phase not reported"}</span>
                </Meta>
              </div>
            </div>
            <StatusLozenge tone={operational.tone}>{operational.label}</StatusLozenge>
          </div>

          <RunSection title="Rules snapshot" className="mt-4">
            <p className="text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
              {selectedRun.rules_loaded_count} active repo rule{selectedRun.rules_loaded_count === 1 ? "" : "s"} recorded for this run.
              Private rule bodies are not repeated in this record.
            </p>
            <Link href="/dashboard/workspace-rules" className="mt-2 inline-flex text-[11px] font-medium text-[color:var(--ol-accent-text)] hover:underline">
              Manage workspace rules
            </Link>
          </RunSection>

          <div className="mt-4 flex gap-1 overflow-x-auto rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-1">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={recordTab === tab.id}
                onClick={() => setRecordTab(tab.id)}
                className="whitespace-nowrap rounded px-2.5 py-1.5 text-[11px] font-medium transition-colors"
                style={{
                  background: recordTab === tab.id ? "var(--ol-surface-3)" : "transparent",
                  color: recordTab === tab.id ? "var(--ol-text-primary)" : "var(--ol-text-muted)",
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {recordTab === "evidence" && (
            <RunSection title="Evidence" className="mt-4">
              {selectedSessions.length > 0 ? <EvidenceList sessions={selectedSessions} /> : <Empty>No run-linked evidence has been submitted for this run.</Empty>}
              {connectionId && !selectedRun.latest_session_id && (
                <SubmitEvidenceCard
                  id={submitAnchorId}
                  evidenceText={evidenceText}
                  evidenceApproved={evidenceApproved}
                  submitBusy={submitBusy}
                  submitError={submitError}
                  submitNote={submitNote}
                  onEvidenceText={setEvidenceText}
                  onEvidenceApproved={setEvidenceApproved}
                  onSubmit={() => void submitEvidence(selectedRun)}
                />
              )}
              {!connectionId && !selectedRun.latest_session_id && (
                <p className="mt-2 text-[11px] text-[color:var(--ol-text-muted)]">Reconnect this agent before submitting evidence from the dashboard.</p>
              )}
            </RunSection>
          )}

          {recordTab === "instructions" && (
            <div className="mt-4 space-y-4">
              <RunSection title="Instruction Channel">
                {isCurrentRun && selectedAgent ? (
                  <InstructionChannelPanel key={`instruction-${selectedAgent.connectionId ?? selectedAgent.key}`} agent={selectedAgent} />
                ) : (
                  <Empty>This is a historical run. Select the agent&apos;s Current Run before sending a new instruction.</Empty>
                )}
              </RunSection>
              <RunSection title="Controlled handoff">
                <ControlledRunHandoffPanel
                  handoff={handoff}
                  submitAnchorId={!selectedRun.latest_session_id ? submitAnchorId : undefined}
                  onViewPassport={() => {
                    setRecordTab("passport");
                    void loadPassport(selectedRun);
                  }}
                />
              </RunSection>
            </div>
          )}

          {recordTab === "passport" && (
            <RunSection title="Run Passport" className="mt-4">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void loadPassport(selectedRun)}
                  disabled={loadingPassportRunId === selectedRun.id}
                >
                  {loadingPassportRunId === selectedRun.id ? "Loading" : passport?.run_id === selectedRun.id ? "Refresh Run Passport" : "View Run Passport"}
                </Button>
                <span className="text-[10px] text-[color:var(--ol-text-faint)]">Review aid only. It does not establish code correctness.</span>
              </div>
              {passportError && <p role="alert" className="mt-3 text-[11px] text-[color:var(--ol-danger)]">{passportError}</p>}
              {passport?.run_id === selectedRun.id && (
                <RunPassportCard passport={passport} />
              )}
            </RunSection>
          )}

          {recordTab === "review" && (
            <RunSection title="Human Review Decision" className="mt-4">
            {passport?.run_id === selectedRun.id && passport.latest_session_id ? (
              <ReviewDecisionPanel passport={passport} onReviewSaved={() => loadPassport(selectedRun, true)} />
            ) : (
              <div>
                <Empty>Open a Run Passport with submitted evidence before recording a human review decision.</Empty>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="mt-2"
                  onClick={() => {
                    setRecordTab("passport");
                    void loadPassport(selectedRun);
                  }}
                >
                  View Run Passport
                </Button>
              </div>
            )}
            </RunSection>
          )}
        </Surface>
      </section>
  );
}

function RunSection({
  title,
  className = "",
  children,
}: {
  title: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={`rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-3 ${className}`.trim()}>
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--ol-text-muted)]">{title}</h3>
      <div className="mt-2">{children}</div>
    </section>
  );
}

function ControlledRunHandoffPanel({
  handoff,
  submitAnchorId,
  onViewPassport,
}: {
  handoff: RunHandoff;
  submitAnchorId?: string;
  onViewPassport?: () => void;
}) {
  const identityRows: Array<[string, string | null]> = [
    ["Run ID", handoff.identity.runId],
    ["Agent", handoff.identity.agent],
    ["Task", handoff.identity.task],
    ["Started", handoff.identity.startedAt],
    ["Preflight", handoff.identity.preflight],
  ].filter((row): row is [string, string] => Boolean(row[1]));

  return (
    <div className="mt-3 border-t border-[color:var(--ol-border-subtle)] pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[12px] font-semibold text-[color:var(--ol-text-primary)]">Controlled Run Handoff</div>
          <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
            Use this packet to run the agent session under OathLock control and submit evidence afterward.
          </p>
        </div>
        <StatusLozenge tone={handoff.evidenceState === "submitted" ? "ok" : "warn"}>
          {handoff.evidenceStatusLabel}
        </StatusLozenge>
      </div>

      <div className="mt-3 grid gap-2 md:grid-cols-2">
        {identityRows.map(([label, value]) => (
          <div key={label} className="rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-2">
            <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">{label}</div>
            <div className="mt-1 break-words text-[12px] text-[color:var(--ol-text-secondary)]">{value}</div>
          </div>
        ))}
      </div>

      <div className="mt-3 rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Agent setup command</div>
            <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">{handoff.rulesCommandHelp}</p>
          </div>
          <CopyButton text={handoff.rulesCommand} label="Copy rules command" />
        </div>
        <code className="mt-2 block overflow-x-auto rounded bg-black/30 px-2 py-1.5 font-mono text-[11px] text-[color:var(--ol-text-secondary)]">
          {handoff.rulesCommand}
        </code>
      </div>

      <div className="mt-3 rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Pull instructions with the CLI</div>
            <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">{handoff.inboxCommandHelp}</p>
          </div>
          <CopyButton text={handoff.inboxCommand} label="Copy Agent inbox command" />
        </div>
        <code className="mt-2 block overflow-x-auto rounded bg-black/30 px-2 py-1.5 font-mono text-[11px] text-[color:var(--ol-text-secondary)]">
          {handoff.inboxCommand}
        </code>
      </div>

      <HandoffCopyBlock title="Agent instruction prompt" text={handoff.agentPrompt} copyLabel="Copy agent instruction prompt" />
      <HandoffCopyBlock title="Evidence template" text={handoff.evidenceTemplate} copyLabel="Copy evidence template" />

      <div className="mt-3 rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-2">
        <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Handoff state</div>
        <p className="mt-1 text-[12px] font-medium text-[color:var(--ol-text-primary)]">{handoff.evidenceStatusLabel}</p>
        {handoff.evidenceState === "waiting" ? (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <p className="text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
              After the agent finishes, paste the completed evidence summary into the Submit Evidence form.
            </p>
            {submitAnchorId && (
              <a href={`#${submitAnchorId}`} className="text-[11px] font-medium text-[color:var(--ol-accent-text)] hover:underline">
                Submit Evidence
              </a>
            )}
          </div>
        ) : (
          <div className="mt-2">
            {onViewPassport && (
              <Button type="button" size="sm" variant="secondary" onClick={onViewPassport}>
                {handoff.passportActionLabel}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function HandoffCopyBlock({ title, text, copyLabel }: { title: string; text: string; copyLabel: string }) {
  return (
    <div className="mt-3 rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">{title}</div>
        <CopyButton text={text} label={copyLabel} />
      </div>
      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded bg-black/30 px-2 py-1.5 font-mono text-[11px] leading-relaxed text-[color:var(--ol-text-secondary)]">
        {text}
      </pre>
    </div>
  );
}

function SubmitEvidenceCard({
  id,
  evidenceText,
  evidenceApproved,
  submitBusy,
  submitError,
  submitNote,
  onEvidenceText,
  onEvidenceApproved,
  onSubmit,
}: {
  id?: string;
  evidenceText: string;
  evidenceApproved: boolean;
  submitBusy: boolean;
  submitError: string | null;
  submitNote: string | null;
  onEvidenceText: (value: string) => void;
  onEvidenceApproved: (value: boolean) => void;
  onSubmit: () => void;
}) {
  const submitDisabled = !evidenceText.trim() || !evidenceApproved || submitBusy;

  return (
    <div id={id} className="mt-3 border-t border-[color:var(--ol-border-subtle)] pt-3">
      <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Submit session evidence</div>
      <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
        Do not paste secrets, tokens, private keys, customer data, or raw .env values.
      </p>
      <textarea
        value={evidenceText}
        onChange={(e) => onEvidenceText(e.target.value)}
        placeholder="Paste approved, redacted session evidence here."
        maxLength={500000}
        className="mt-2 h-32 w-full resize-y rounded-md border border-[color:var(--ol-border-default)] bg-black/20 px-2 py-1.5 text-[12px] text-[color:var(--ol-text-secondary)] outline-none"
      />
      <label className="mt-2 flex items-start gap-2 text-[11px] leading-relaxed text-[color:var(--ol-text-secondary)]">
        <input
          type="checkbox"
          checked={evidenceApproved}
          onChange={(e) => onEvidenceApproved(e.target.checked)}
          className="mt-0.5 shrink-0"
        />
        <span>I confirm this evidence is approved for OathLock review.</span>
      </label>
      {submitError && <p role="alert" className="mt-2 text-[11px] text-[color:var(--ol-danger)]">{submitError}</p>}
      {submitNote && <p className="mt-2 text-[11px] text-[color:var(--ol-accent-text)]">{submitNote}</p>}
      <button
        type="button"
        onClick={onSubmit}
        disabled={submitDisabled}
        className="mt-3 rounded-md bg-white/[0.055] px-3 py-1.5 text-[11px] font-medium text-zinc-200 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)] hover:bg-white/[0.1] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {submitBusy ? "Submitting" : "Submit evidence"}
      </button>
    </div>
  );
}

function RunPassportCard({ passport }: { passport: RunPassport }) {
  const health_counts = passport.rules.health_counts;
  const changed_files = passport.evidence.changed_files;
  const failed_commands = passport.evidence.verification.failed_commands;
  const verificationSignals = [
    ...passport.evidence.verification.tests,
    ...passport.evidence.verification.lint,
    ...passport.evidence.verification.build,
    ...failed_commands,
  ];
  const missing_requirements = passport.review.missing_requirements;
  const next_step = passport.review.next_step;
  const counts = Object.entries(health_counts) as Array<[keyof typeof health_counts, number]>;

  return (
    <div className="mt-3 border-t border-[color:var(--ol-border-subtle)] pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusLozenge tone={PASSPORT_STATUS_TONE[passport.passport_status]}>
          {PASSPORT_STATUS_LABEL[passport.passport_status]}
        </StatusLozenge>
        <span className="text-[11px] text-[color:var(--ol-text-muted)]">This is a review aid, not a correctness verdict.</span>
      </div>
      <p className="mt-2 text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">{passport.summary}</p>

      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div>
          <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Rule Health</div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {counts.map(([status, count]) => (
              <span key={status} className="rounded border border-[color:var(--ol-border-subtle)] px-2 py-1 text-[11px] text-[color:var(--ol-text-secondary)]">
                {status.replace(/_/g, " ")}: {count}
              </span>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-[color:var(--ol-text-muted)]">
            {passport.rules.evaluated_rule_count} evaluated · {passport.rules.active_rule_count ?? "unknown"} active
          </p>
        </div>

        <div>
          <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Verification</div>
          {verificationSignals.length > 0 ? (
            <ul className="mt-1 space-y-1">
              {verificationSignals.map((signal) => (
                <li key={signal} className="text-[11px] text-[color:var(--ol-text-secondary)]">{signal}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[11px] text-[color:var(--ol-text-muted)]">No verification signals stored.</p>
          )}
        </div>

        <div>
          <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Changed files</div>
          {changed_files.length > 0 ? (
            <ul className="mt-1 space-y-1">
              {changed_files.map((file) => (
                <li key={file} className="font-mono text-[11px] text-[color:var(--ol-text-secondary)]">{file}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[11px] text-[color:var(--ol-text-muted)]">
              No changed-file list stored. Count: {passport.behavior.changed_files ?? "unknown"}.
            </p>
          )}
        </div>

        <div>
          <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Next step</div>
          {missing_requirements.length > 0 && (
            <ul className="mt-1 space-y-1">
              {missing_requirements.map((item) => (
                <li key={item} className="text-[11px] text-[color:var(--ol-text-secondary)]">{item}</li>
              ))}
            </ul>
          )}
          <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-secondary)]">{next_step}</p>
        </div>
      </div>

    </div>
  );
}

function ReviewDecisionPanel({
  passport,
  onReviewSaved,
}: {
  passport: RunPassport;
  onReviewSaved?: () => Promise<void> | void;
}) {
  const [selectedDecision, setSelectedDecision] = useState<HumanReviewChoice | null>(passport.human_review.decision);
  const [reviewerNote, setReviewerNote] = useState("");
  const [savedReview, setSavedReview] = useState(passport.human_review);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const saveDisabled = !selectedDecision || busy;
  const decisionOptions = Object.keys(REVIEW_DECISION_LABEL) as HumanReviewChoice[];

  async function saveReviewDecision() {
    if (!selectedDecision) {
      setError("Choose a review decision.");
      return;
    }

    setBusy(true);
    setError(null);
    setSavedMessage(null);

    try {
      const res = await fetch(`/api/agent/runs/${passport.run_id}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: selectedDecision, note: reviewerNote }),
      });
      const json = (await res.json().catch(() => ({}))) as { human_review?: RunPassport["human_review"]; error?: string };
      if (!res.ok || !json.human_review) throw new Error(json.error || "Could not save review decision.");

      setSavedReview(json.human_review);
      setReviewerNote("");
      setSavedMessage("Review decision saved.");
      await onReviewSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save review decision.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 border-t border-[color:var(--ol-border-subtle)] pt-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-[12px] font-semibold text-[color:var(--ol-text-primary)]">Review Decision</div>
          <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
            Record the final human decision for this completed run.
          </p>
        </div>
        {savedReview.decision && (
          <StatusLozenge tone={REVIEW_DECISION_TONE[savedReview.decision]}>
            {REVIEW_DECISION_LABEL[savedReview.decision]}
          </StatusLozenge>
        )}
      </div>

      {savedReview.decision && (
        <div className="mt-3 rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-2">
          <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Saved decision</div>
          <p className="mt-1 text-[12px] font-medium text-[color:var(--ol-text-primary)]">
            {REVIEW_DECISION_LABEL[savedReview.decision]}
          </p>
          {savedReview.reviewed_at && (
            <p className="mt-1 text-[11px] text-[color:var(--ol-text-muted)]">Reviewed at {savedReview.reviewed_at}</p>
          )}
          {savedReview.note_present && (
            <p className="mt-1 text-[11px] text-[color:var(--ol-text-muted)]">Reviewer note recorded. Note text is not shown here.</p>
          )}
        </div>
      )}

      <div className="mt-3 grid gap-2">
        {decisionOptions.map((decision) => (
          <button
            key={decision}
            type="button"
            aria-pressed={selectedDecision === decision}
            onClick={() => setSelectedDecision(decision)}
            className="rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-2 text-left transition-colors hover:border-[color:var(--ol-border-default)] aria-pressed:border-[color:var(--ol-accent)]"
          >
            <span className="block text-[12px] font-medium text-[color:var(--ol-text-primary)]">{REVIEW_DECISION_LABEL[decision]}</span>
            <span className="mt-1 block text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">{REVIEW_DECISION_COPY[decision]}</span>
          </button>
        ))}
      </div>

      <label className="mt-3 block text-[11px] font-medium text-[color:var(--ol-text-secondary)]" htmlFor={`review-note-${passport.run_id}`}>
        Reviewer note optional
      </label>
      <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
        Do not paste secrets, tokens, private keys, customer data, or raw .env values.
      </p>
      <textarea
        id={`review-note-${passport.run_id}`}
        value={reviewerNote}
        onChange={(e) => setReviewerNote(e.target.value)}
        maxLength={1000}
        className="mt-2 h-24 w-full resize-y rounded-md border border-[color:var(--ol-border-default)] bg-black/20 px-2 py-1.5 text-[12px] text-[color:var(--ol-text-secondary)] outline-none"
      />

      {error && <p role="alert" className="mt-2 text-[11px] text-[color:var(--ol-danger)]">{error}</p>}
      {savedMessage && <p className="mt-2 text-[11px] text-[color:var(--ol-accent-text)]">{savedMessage}</p>}
      <button
        type="button"
        onClick={() => void saveReviewDecision()}
        disabled={saveDisabled}
        className="mt-3 rounded-md bg-white/[0.055] px-3 py-1.5 text-[11px] font-medium text-zinc-200 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)] hover:bg-white/[0.1] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? "Saving" : "Save review decision"}
      </button>
    </div>
  );
}

function agentForRun(agents: AgentView[], run: WsRun): AgentView | null {
  return agents.find((agent) => agent.runs.some((candidate) => candidate.id === run.id))
    ?? agents.find((agent) => agent.key === run.agent_kind)
    ?? null;
}

function EvidenceList({ sessions }: { sessions: WsSession[] }) {
  if (sessions.length === 0)
    return <Empty>No run-linked sessions yet. Approved submissions appear here after npx oathlock submit-session completes inside a visible run.</Empty>;
  return (
    <div className="space-y-2">
      {sessions.map((s) => (
        <Surface key={s.id} variant="row" className="p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="truncate text-sm text-[color:var(--ol-text-primary)]">{s.summary || "Session analyzed"}</div>
            {s.runId && <StatusLozenge tone="info">run {short(s.runId)}</StatusLozenge>}
          </div>
          <Meta className="mt-1.5">
            <span>source: {s.source_quality || "unknown"}</span>
            <span>{s.findings_count ?? 0} findings</span>
            <span>{(s.rules_generated ?? 0) > 0 ? `${s.rules_generated} rule rec.` : "no rule recommended"}</span>
          </Meta>
        </Surface>
      ))}
    </div>
  );
}

function RulesTab({ reviewRules, activeRules, archivedRules, agent }: { reviewRules: WsRule[]; activeRules: WsRule[]; archivedRules: WsRule[]; agent?: AgentView }) {
  const router = useRouter();
  const [showForms, setShowForms] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[13px] font-semibold text-[color:var(--ol-text-primary)]">Rule registry</div>
          <p className="mt-0.5 text-[11px] text-[color:var(--ol-text-muted)]">Review, promote, and retire the rules agents load.</p>
        </div>
        <Button variant={showForms ? "secondary" : "primary"} size="sm" onClick={() => setShowForms((v) => !v)}>
          {showForms ? "Close" : "New / import rules"}
        </Button>
      </div>
      {showForms && <RuleDraftTools onChanged={() => router.refresh()} />}
      <div>
        <div className="mb-1 text-[12px] font-semibold text-[color:var(--ol-text-primary)]">Rules for review</div>
        <p className="mb-2 text-[11px] text-[color:var(--ol-text-muted)]">
          Review these before making them active{agent ? " for this agent" : ""}.
        </p>
        {reviewRules.length > 0
          ? <div className="space-y-2">
              {reviewRules.map((r) => (
                <ReviewRuleCard
                  key={r.id}
                  rule={r}
                  targetConnectionId={agent?.connectionId ?? null}
                  agentLabel={agent?.label}
                  onChanged={() => router.refresh()}
                />
              ))}
            </div>
          : <Empty>No run-linked rules to review yet.</Empty>}
      </div>
      <div>
        <div className="mb-1 text-[12px] font-semibold text-[color:var(--ol-text-primary)]">Active rules</div>
        <p className="mb-2 text-[11px] text-[color:var(--ol-text-muted)]">
          These are the rules returned by <Cmd>npx oathlock rules</Cmd>{agent ? " for this agent workspace" : ""}.
        </p>
        {activeRules.length > 0 ? (
          <div className="space-y-2">
            {activeRules.map((r) => (
              <ActiveRuleCard key={r.id} rule={r} onChanged={() => router.refresh()} />
            ))}
          </div>
        ) : (
          <Empty>No active rules yet. Promote a reviewed rule to make it available to agents.</Empty>
        )}
      </div>
      {archivedRules.length > 0 && (
        <div>
          <div className="mb-1 text-[12px] font-semibold text-[color:var(--ol-text-primary)]">Archived rules</div>
          <p className="mb-2 text-[11px] text-[color:var(--ol-text-muted)]">
            Restore returns a rule to review. It must be promoted again before agents can load it.
          </p>
          <div className="space-y-2">
            {archivedRules.map((r) => (
              <ArchivedRuleCard key={r.id} rule={r} onChanged={() => router.refresh()} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function RuleDraftTools({ onChanged }: { onChanged: () => void }) {
  const [manualTitle, setManualTitle] = useState("");
  const [manualBody, setManualBody] = useState("");
  const [manualScope, setManualScope] = useState("");
  const [manualRisk, setManualRisk] = useState("");
  const [importText, setImportText] = useState("");
  const [importSource, setImportSource] = useState("AGENTS.md");
  const [importScope, setImportScope] = useState("");
  const [importRisk, setImportRisk] = useState("");
  const [status, setStatus] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState<"manual" | "import" | null>(null);

  async function submitManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("manual");
    setStatus(null);
    try {
      const res = await fetch("/api/agent/rules/manual", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: manualTitle,
          body: manualBody,
          risk_level: manualRisk || null,
          path_patterns: manualScope,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Could not create the rule draft.");
      setManualTitle("");
      setManualBody("");
      setManualScope("");
      setManualRisk("");
      setStatus({ tone: "ok", text: "Manual rule draft created for review." });
      onChanged();
    } catch (err) {
      setStatus({ tone: "error", text: err instanceof Error ? err.message : "Could not create the rule draft." });
    } finally {
      setBusy(null);
    }
  }

  async function submitImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("import");
    setStatus(null);
    try {
      const res = await fetch("/api/agent/rules/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: importText,
          source_label: importSource || "repo instructions",
          risk_level: importRisk || null,
          path_patterns: importScope,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { created?: number; error?: string };
      if (!res.ok) throw new Error(json.error || "Could not import rule drafts.");
      setImportText("");
      setImportScope("");
      setImportRisk("");
      setStatus({ tone: "ok", text: `${json.created ?? 0} imported rule draft(s) created for review.` });
      onChanged();
    } catch (err) {
      setStatus({ tone: "error", text: err instanceof Error ? err.message : "Could not import rule drafts." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <form onSubmit={submitManual} className="rounded-lg bg-[color:var(--ol-surface-2)] p-3 border border-[color:var(--ol-border-subtle)]">
        <div className="text-[12px] font-semibold text-[color:var(--ol-text-primary)]">Create rule</div>
        <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
          Human-written rules are saved as review drafts. Promote a draft to make it available through <Cmd>npx oathlock rules</Cmd>.
        </p>
        <label className="mt-3 block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
          Title
          <input
            value={manualTitle}
            onChange={(e) => setManualTitle(e.target.value)}
            className="mt-1 w-full rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[12px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
            required
          />
        </label>
        <label className="mt-2 block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
          Rule text
          <textarea
            value={manualBody}
            onChange={(e) => setManualBody(e.target.value)}
            className="mt-1 min-h-24 w-full resize-y rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[12px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
            required
          />
        </label>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <label className="block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
            Scope/path patterns
            <input
              value={manualScope}
              onChange={(e) => setManualScope(e.target.value)}
              placeholder="src/**, scripts/**"
              className="mt-1 w-full rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[12px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
            />
          </label>
          <label className="block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
            Risk level
            <select
              value={manualRisk}
              onChange={(e) => setManualRisk(e.target.value)}
              className="mt-1 w-full rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[12px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
            >
              <option value="">Not set</option>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </label>
        </div>
        <Button type="submit" variant="primary" size="sm" disabled={busy !== null} className="mt-3">
          {busy === "manual" ? "Creating…" : "Create draft"}
        </Button>
      </form>

      <form onSubmit={submitImport} className="rounded-lg bg-[color:var(--ol-surface-2)] p-3 border border-[color:var(--ol-border-subtle)]">
        <div className="text-[12px] font-semibold text-[color:var(--ol-text-primary)]">Import rules</div>
        <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
          Paste AGENTS.md, CLAUDE.md, Cursor rules, or repo instructions. Imports create review drafts only.
        </p>
        <label className="mt-3 block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
          Source label
          <input
            value={importSource}
            onChange={(e) => setImportSource(e.target.value)}
            className="mt-1 w-full rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[12px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
          />
        </label>
        <label className="mt-2 block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
          Pasted instructions
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            className="mt-1 min-h-32 w-full resize-y rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[12px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
            required
          />
        </label>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <label className="block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
            Scope/path patterns
            <input
              value={importScope}
              onChange={(e) => setImportScope(e.target.value)}
              placeholder="app/**, api/**"
              className="mt-1 w-full rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[12px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
            />
          </label>
          <label className="block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
            Risk level
            <select
              value={importRisk}
              onChange={(e) => setImportRisk(e.target.value)}
              className="mt-1 w-full rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[12px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
            >
              <option value="">Not set</option>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </label>
        </div>
        <Button type="submit" variant="secondary" size="sm" disabled={busy !== null} className="mt-3">
          {busy === "import" ? "Importing…" : "Import drafts"}
        </Button>
      </form>
      {status && (
        <div
          role={status.tone === "error" ? "alert" : "status"}
          className="lg:col-span-2 rounded-md border px-3 py-2 text-[11px]"
          style={
            status.tone === "ok"
              ? { borderColor: "var(--ol-ok-border)", background: "var(--ol-ok-soft)", color: "var(--ol-ok)" }
              : { borderColor: "var(--ol-danger-border)", background: "var(--ol-danger-soft)", color: "var(--ol-danger)" }
          }
        >
          {status.text}
        </div>
      )}
    </div>
  );
}

function ProofTab({ proof }: {
  proof: { baseline_run_id: string; later_run_id: string; honest_verdict: string } | null;
}) {
  if (proof) {
    return (
      <div className="rounded-lg bg-[color:var(--ol-surface-2)] p-3 text-[12px] text-[color:var(--ol-text-secondary)] border border-[color:var(--ol-border-subtle)]">
        <div className="text-[color:var(--ol-text-secondary)]">Run A {short(proof.baseline_run_id)} → Run B {short(proof.later_run_id)}</div>
        <p className="mt-1 leading-relaxed">{proof.honest_verdict}</p>
      </div>
    );
  }
  return <Empty>Compare runs after a later run loads an active rule and submits evidence.</Empty>;
}

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

function byLastSeen(a: WsRun, b: WsRun) { return new Date(b.last_seen_at).getTime() - new Date(a.last_seen_at).getTime(); }
function byCreated(a: WsSession, b: WsSession) { return new Date(b.created_at).getTime() - new Date(a.created_at).getTime(); }

function Stat({ label, value, tone = "neutral" }: { label: string; value: number; tone?: LozengeTone }) {
  const valueColor =
    tone === "active"
      ? "var(--ol-accent-text)"
      : tone === "warn"
        ? "var(--ol-warn)"
        : tone === "info"
          ? "var(--ol-info)"
          : tone === "ok"
            ? "var(--ol-ok)"
            : "var(--ol-text-primary)";
  return (
    <div className="px-3.5 py-3">
      <div className="ol-plate-label">{label}</div>
      <div className="ol-num ol-mono mt-1 text-[22px] font-medium leading-none" style={{ color: valueColor }}>
        {value}
      </div>
    </div>
  );
}

function AgentRailItem({ label, agentKey, selected, onClick, liveness, pending, activeRules, sub }: {
  label: string; agentKey: string; selected: boolean; onClick: () => void;
  liveness?: string; pending?: number; activeRules?: number; sub: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      title={sub}
      className="relative min-w-[180px] flex-none rounded-md border px-2.5 py-2 text-left transition-colors"
      style={{
        background: selected ? "var(--ol-surface-2)" : "transparent",
        borderColor: selected ? "var(--ol-border-default)" : "transparent",
      }}
    >
      {selected && (
        <span
          className="absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full"
          style={{ background: "var(--ol-accent)", boxShadow: "0 0 8px color-mix(in srgb, var(--accent) 55%, transparent)" }}
          aria-hidden
        />
      )}
      <div className="flex flex-nowrap items-center gap-2.5">
        <AgentMark agentKey={agentKey} />
        <span className="min-w-0 truncate text-[13px] font-medium text-[color:var(--ol-text-primary)]">{label}</span>
        {liveness && (
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ background: liveness === "active" ? "var(--ol-ok)" : liveness === "stale" ? "var(--ol-warn)" : "var(--ol-border-strong)" }}
            aria-hidden
          />
        )}
        {typeof pending === "number" && pending > 0 && (
          <span
            className="ol-num ml-auto shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold"
            style={{ background: "var(--ol-warn-soft)", color: "var(--ol-warn)" }}
            title={`${pending} to review`}
          >
            {pending}
          </span>
        )}
        {(typeof pending !== "number" || pending === 0) && typeof activeRules === "number" && activeRules > 0 && (
          <span className="ol-num ml-auto shrink-0 text-[10px]" style={{ color: "var(--ol-text-faint)" }} title={`${activeRules} active rules`}>
            {activeRules}
          </span>
        )}
      </div>
    </button>
  );
}

function ReadinessBadge({ readiness }: { readiness: AgentView["readiness"] }) {
  return (
    <StatusLozenge tone={READINESS_LOZ[readiness.state] ?? "neutral"} dot>
      {readiness.title}
    </StatusLozenge>
  );
}

function NotConnected({ agentKey, setupCommand }: { agentKey: string; setupCommand: string }) {
  return (
    <div className="mt-3 rounded-lg border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-2)] p-3">
      <div className="text-sm font-medium text-[color:var(--ol-text-primary)]">Not connected</div>
      <p className="mt-1 text-[12px] text-[color:var(--ol-text-muted)]">Connect this agent to start collecting approved session evidence.</p>
      <div className="mt-2 flex items-center gap-2">
        <code className="flex-1 truncate rounded bg-black/30 px-2 py-1 font-mono text-[11px] text-[color:var(--ol-text-secondary)]">{setupCommand}</code>
        <CopyButton text={setupCommand} label={`Copy ${agentKey} setup command`} />
      </div>
    </div>
  );
}

async function ruleAction(path: string, init: RequestInit): Promise<string | null> {
  const res = await fetch(path, init);
  if (res.ok) return null;
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  return json.error || "Rule action failed.";
}

function ReviewRuleCard({
  rule,
  targetConnectionId,
  agentLabel,
  onChanged,
}: {
  rule: WsRule;
  targetConnectionId?: string | null;
  agentLabel?: string;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(rule.title);
  const [body, setBody] = useState(rule.body ?? rule.title);
  const [error, setError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const sourceLabel = rule.sourceSessionName || "agent session";
  const draft = /^manual$|^import:/i.test(sourceLabel);
  // A target connection is required to promote (adopt) — disconnected agents do
  // not receive promote actions.
  const canPromote = Boolean(targetConnectionId);

  async function saveEdit() {
    setError(null);
    const message = await ruleAction(`/api/workspace-rules/${rule.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title, body }),
    });
    if (message) {
      setError(message);
      return;
    }
    setEditing(false);
    onChanged();
  }

  async function deleteDraft() {
    setDeleteOpen(false);
    setError(null);
    const message = await ruleAction(`/api/workspace-rules/${rule.id}`, { method: "DELETE" });
    if (message) setError(message);
    else onChanged();
  }

  return (
    <Surface variant="row" className="p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {editing ? (
            <div className="space-y-2">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-md border border-[color:var(--ol-border-default)] bg-black/20 px-2 py-1.5 text-sm text-[color:var(--ol-text-primary)] outline-none"
              />
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="h-20 w-full resize-y rounded-md border border-[color:var(--ol-border-default)] bg-black/20 px-2 py-1.5 text-[12px] text-[color:var(--ol-text-secondary)] outline-none"
              />
            </div>
          ) : (
            <>
              <div className="text-sm font-medium text-[color:var(--ol-text-primary)]">{rule.title}</div>
              {rule.body && <p className="mt-1.5 text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">{rule.body}</p>}
            </>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <StatusLozenge tone={draft ? "draft" : "review"} dot={!draft}>
              {draft ? "Draft" : "Needs review"}
            </StatusLozenge>
            <StatusLozenge>source: {sourceLabel}</StatusLozenge>
            {rule.sourceReportId && <StatusLozenge tone="info">src {short(rule.sourceReportId)}</StatusLozenge>}
          </div>
          {rule.evidenceSummary && <p className="mt-2 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">{rule.evidenceSummary}</p>}
          <p className="mt-1.5 text-[10px] text-[color:var(--ol-text-faint)]">Active rules are fetched by agents during npx oathlock rules.</p>
          {error && <p role="alert" className="mt-2 text-[10px] text-red-300/85">{error}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {draft && editing ? (
            <>
              <button type="button" onClick={() => void saveEdit()} className="rounded-md bg-white/[0.055] px-2.5 py-1 text-[11px] font-medium text-zinc-200 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)] hover:bg-white/[0.1]">
                Save
              </button>
              <button type="button" onClick={() => { setTitle(rule.title); setBody(rule.body ?? rule.title); setEditing(false); }} className="px-2 py-1 text-[11px] text-[color:var(--ol-text-muted)] hover:text-[color:var(--ol-text-secondary)]">
                Cancel
              </button>
            </>
          ) : (
            <>
              {draft && (
                <button type="button" onClick={() => setEditing(true)} className="rounded-md bg-white/[0.035] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.08]">
                  Edit
                </button>
              )}
              {canPromote ? (
                <PromoteRuleButton ruleId={rule.id} targetConnectionId={targetConnectionId} agentLabel={agentLabel} />
              ) : (
                <span className="text-right text-[10px] leading-snug text-[color:var(--ol-text-faint)]">
                  Connect this agent to promote
                </span>
              )}
              {draft && (
                <button type="button" onClick={() => setDeleteOpen(true)} className="rounded-md px-2.5 py-1 text-[11px] font-medium text-red-300/85 hover:bg-red-400/[0.08] hover:text-red-200">
                  Delete
                </button>
              )}
            </>
          )}
        </div>
      </div>
      <ProductConfirmDialog
        open={deleteOpen}
        title="Delete this rule draft?"
        description={DELETE_DRAFT_CONFIRM}
        confirmLabel="Delete draft"
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void deleteDraft()}
      />
    </Surface>
  );
}

function ActiveRuleCard({ rule, onChanged }: { rule: WsRule; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(rule.title);
  const [body, setBody] = useState(rule.body ?? rule.title);
  const [error, setError] = useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);

  async function saveEdit() {
    setError(null);
    const message = await ruleAction(`/api/workspace-rules/${rule.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title, body }),
    });
    if (message) {
      setError(message);
      return;
    }
    setEditing(false);
    onChanged();
  }

  async function archiveRule() {
    setArchiveOpen(false);
    setError(null);
    const message = await ruleAction(`/api/workspace-rules/${rule.id}/archive`, { method: "POST" });
    if (message) setError(message);
    else onChanged();
  }

  return (
    <Surface variant="row" className="p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {editing ? (
            <div className="space-y-2">
              <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full rounded-md border border-[color:var(--ol-border-default)] bg-black/20 px-2 py-1.5 text-sm text-[color:var(--ol-text-primary)] outline-none" />
              <textarea value={body} onChange={(e) => setBody(e.target.value)} className="h-20 w-full resize-y rounded-md border border-[color:var(--ol-border-default)] bg-black/20 px-2 py-1.5 text-[12px] text-[color:var(--ol-text-secondary)] outline-none" />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-[color:var(--ol-text-primary)]">{rule.title}</span>
                <StatusLozenge tone="active" dot>Active</StatusLozenge>
              </div>
              {rule.body && <p className="mt-1.5 text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">{rule.body}</p>}
            </>
          )}
          <Meta className="mt-1.5">
            <span>{rule.ruleType}</span>
            {rule.promotedAt && <span>promoted {rel(rule.promotedAt)}</span>}
          </Meta>
          {error && <p role="alert" className="mt-2 text-[10px] text-red-300/85">{error}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {editing ? (
            <>
              <button type="button" onClick={() => void saveEdit()} className="rounded-md bg-white/[0.055] px-2.5 py-1 text-[11px] font-medium text-zinc-200 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)] hover:bg-white/[0.1]">
                Save
              </button>
              <button type="button" onClick={() => { setTitle(rule.title); setBody(rule.body ?? rule.title); setEditing(false); }} className="px-2 py-1 text-[11px] text-[color:var(--ol-text-muted)] hover:text-[color:var(--ol-text-secondary)]">
                Cancel
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => setEditing(true)} className="rounded-md bg-white/[0.035] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.08]">
                Edit
              </button>
              <button type="button" onClick={() => setArchiveOpen(true)} className="rounded-md px-2.5 py-1 text-[11px] font-medium text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200">
                Archive
              </button>
            </>
          )}
        </div>
      </div>
      <ProductConfirmDialog
        open={archiveOpen}
        title="Archive this active rule?"
        description={ARCHIVE_RULE_CONFIRM}
        confirmLabel="Archive rule"
        tone="secondary"
        onCancel={() => setArchiveOpen(false)}
        onConfirm={() => void archiveRule()}
      />
    </Surface>
  );
}

function ArchivedRuleCard({ rule, onChanged }: { rule: WsRule; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  async function restoreRule() {
    setRestoreOpen(false);
    setError(null);
    const message = await ruleAction(`/api/workspace-rules/${rule.id}/restore`, { method: "POST" });
    if (message) setError(message);
    else onChanged();
  }

  async function deleteArchivedRule() {
    setDeleteOpen(false);
    setError(null);
    const message = await ruleAction(`/api/workspace-rules/${rule.id}`, { method: "DELETE" });
    if (message) setError(message);
    else onChanged();
  }

  return (
    <Surface variant="row" className="p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-[color:var(--ol-text-primary)]">{rule.title}</span>
            <StatusLozenge>Archived</StatusLozenge>
          </div>
          {rule.body && <p className="mt-1.5 text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">{rule.body}</p>}
          <p className="mt-1.5 text-[10px] text-[color:var(--ol-text-faint)]">
            Restore returns this rule to review before agents can load it.
          </p>
          {error && <p role="alert" className="mt-2 text-[10px] text-red-300/85">{error}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <button type="button" onClick={() => setRestoreOpen(true)} className="rounded-md bg-white/[0.035] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.08]">
            Restore
          </button>
          <button type="button" onClick={() => setDeleteOpen(true)} className="rounded-md px-2.5 py-1 text-[11px] font-medium text-red-300/85 hover:bg-red-400/[0.08] hover:text-red-200">
            Delete archived rule
          </button>
        </div>
      </div>
      <ProductConfirmDialog
        open={restoreOpen}
        title="Restore this archived rule?"
        description={RESTORE_RULE_CONFIRM}
        confirmLabel="Restore to review"
        tone="secondary"
        onCancel={() => setRestoreOpen(false)}
        onConfirm={() => void restoreRule()}
      />
      <ProductConfirmDialog
        open={deleteOpen}
        title="Delete this archived rule?"
        description={DELETE_ARCHIVED_CONFIRM}
        confirmLabel="Delete archived rule"
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void deleteArchivedRule()}
      />
    </Surface>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard unavailable */ }
      }}
      className="shrink-0 rounded-md bg-[color:var(--ol-surface-2)] px-2 py-1 text-[10px] text-[color:var(--ol-text-secondary)] transition-colors hover:bg-[color:var(--ol-surface-3)]"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">{children}</p>;
}

function Cmd({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-[color:var(--ol-surface-2)] px-1 py-0.5 font-mono text-[11px] text-[color:var(--ol-text-secondary)]">{children}</code>;
}
