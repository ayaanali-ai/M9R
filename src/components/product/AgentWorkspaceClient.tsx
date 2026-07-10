"use client";

import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import PromoteRuleButton from "@/components/product/PromoteRuleButton";
import ProductConfirmDialog from "@/components/product/ProductConfirmDialog";
import RunPassportDocument from "@/components/product/RunPassportDocument";
import { AgentMark, Button, StatusLozenge, Meta, type LozengeTone } from "@/components/product/WorkspaceUI";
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
import type { RunPassport } from "@/lib/run-passport-service";
import { buildRunHandoff, OATHLOCK_INBOX_COMMAND, type RunHandoff } from "@/lib/run-handoff-service";
import {
  DEFAULT_APPROVAL_LIMIT,
  filterApprovalsForAgent,
  type AgentApprovalCenter,
  type ApprovalItem,
} from "@/lib/agent-approval-center";

/**
 * AgentWorkspaceClient — The Watchfloor.
 * ----------------------------------------------------------------------------
 * The operating surface where agents work under supervision. Three zones the
 * structure itself teaches: Agent Activity (dock + the live run process in the
 * center), Human Decision (the Approval Center drawer + decision block), and
 * the Review Record (the Run Passport document forming on the right, with the
 * Run Ledger as history below). All displayed data is run-linked and
 * owner-scoped; unlinked historical records stay stored for audit but out of
 * the normal floor.
 */

type Selected = AgentKindKey | "all";
type RunZone = "evidence" | "passport" | "review";

const DELETE_DRAFT_CONFIRM = "Delete this draft? The draft will be removed.";
const DISCONNECT_AGENT_CONFIRM = "Disconnect / revoke this coding agent? Existing local access for this agent will be revoked. Historical runs, evidence, Run Passports, and review decisions will be preserved.";

const LIVENESS_LABEL: Record<string, string> = {
  active: "Connected",
  stale: "Stale",
  not_seen: "Connected, not seen yet",
  none: "Not connected",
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

type HumanReviewChoice = Exclude<RunPassport["human_review"]["decision"], null>;

const REVIEW_DECISION_LABEL: Record<HumanReviewChoice, string> = {
  reviewed: "Reviewed",
  needs_follow_up: "Needs follow-up",
  not_accepted: "Not accepted",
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
  approvalRules,
  approvalCenter,
  passports,
}: {
  agents: AgentView[];
  status: WorkspaceStatus;
  activeRules: WsRule[];
  approvalRules: WsRule[];
  approvalCenter: AgentApprovalCenter;
  passports: RunPassport[];
}) {
  const [selected, setSelected] = useState<Selected>("all");
  const [focusedPassportRunId, setFocusedPassportRunId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ runId: string; zone: RunZone; nonce: number } | null>(null);
  const [approvalDrawerOpen, setApprovalDrawerOpen] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(() => {
    const initialRuns = agents.flatMap((agent) => agent.runs).sort(byLastSeen);
    return initialRuns[0]?.id ?? null;
  });
  const router = useRouter();
  const pendingDecisions = approvalCenter.counts.total;
  const prevPendingRef = useRef(pendingDecisions);
  const [, setClock] = useState(0);

  // Liveness: the floor refreshes itself while visible, keeps relative times
  // ticking, badges the tab title, and (opt-in) notifies on new decisions.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [router]);

  useEffect(() => {
    const id = window.setInterval(() => setClock((tick) => tick + 1), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    document.title = pendingDecisions > 0
      ? `(${pendingDecisions}) OathLock — The Watchfloor`
      : "OathLock — The Watchfloor";
    return () => {
      document.title = "OathLock";
    };
  }, [pendingDecisions]);

  useEffect(() => {
    if (
      pendingDecisions > prevPendingRef.current &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      new Notification("OathLock — decision waiting", {
        body: `${pendingDecisions} human decision${pendingDecisions === 1 ? "" : "s"} waiting on the Watchfloor.`,
      });
    }
    prevPendingRef.current = pendingDecisions;
  }, [pendingDecisions]);

  const selectedAgent = selected === "all" ? null : agents.find((a) => a.key === selected) ?? null;
  const allRuns = useMemo(() => agents.flatMap((a) => a.runs).sort(byLastSeen), [agents]);
  const visibleRuns = selectedAgent ? selectedAgent.runs : allRuns;
  const visibleActiveRules = selectedAgent?.workspaceId
    ? activeRules.filter((r) => r.workspaceId === selectedAgent.workspaceId)
    : activeRules;
  const visibleApprovals = filterApprovalsForAgent(approvalCenter.approvals, selected);
  const resolvedSelectedRunId = visibleRuns.some((run) => run.id === selectedRunId)
    ? selectedRunId
    : visibleRuns[0]?.id ?? null;
  const selectedRun = visibleRuns.find((run) => run.id === resolvedSelectedRunId) ?? null;
  const selectedRunAgent = selectedRun ? agentForRun(agents, selectedRun) : selectedAgent;
  const selectedPassport = passports.find((passport) => passport.run_id === resolvedSelectedRunId) ?? null;
  const currentRun = selectedAgent
    ? selectCurrentRun(selectedAgent.runs, { agentConnected: selectedAgent.connected })
    : null;
  // Other live processes: each agent's current run, excluding the hero.
  const otherLiveRuns = agents
    .map((agent) => selectCurrentRun(agent.runs, { agentConnected: agent.connected }))
    .filter((run): run is WsRun => Boolean(run && run.id !== resolvedSelectedRunId))
    .slice(0, 4);
  function selectAgent(next: Selected) {
    setSelected(next);
    const nextRuns = next === "all"
      ? allRuns
      : agents.find((agent) => agent.key === next)?.runs ?? [];
    setSelectedRunId(nextRuns[0]?.id ?? null);
  }

  /** Select a run and visibly focus one zone — passport, evidence, or review. */
  function focusRun(runId: string, zone: RunZone) {
    setSelectedRunId(runId);
    setFocusRequest({ runId, zone, nonce: Date.now() });
    window.setTimeout(() => {
      const targetId = zone === "evidence" ? "wf-evidence" : zone === "review" ? "wf-review" : "wf-passport";
      const target = document.getElementById(targetId) ?? document.getElementById("wf-passport");
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
      target?.focus({ preventScroll: true });
      if (zone === "passport" || zone === "review") {
        setFocusedPassportRunId(runId);
        window.setTimeout(() => setFocusedPassportRunId(null), 1400);
      }
    }, 0);
  }

  return (
    <div className="wf-board mt-2">
      <AgentDock
        agents={agents}
        selected={selected}
        connectedCount={status.connectedAgents}
        totalPending={approvalCenter.counts.total}
        onSelect={selectAgent}
      />

      <div className="wf-main min-w-0">
        <ControlStrip
          agent={selectedAgent}
          status={status}
          activeRules={visibleActiveRules}
          pendingDecisions={approvalCenter.counts.total}
          onOpenDecisions={() => setApprovalDrawerOpen(true)}
        />

        {selectedAgent && !selectedAgent.connected && (
          <NotConnected agentKey={selectedAgent.key} setupCommand={selectedAgent.setupCommand} />
        )}

        <DecisionQueue
          approvals={visibleApprovals}
          selectedRunId={resolvedSelectedRunId}
          onFocusRun={focusRun}
          onOpenDecisions={() => setApprovalDrawerOpen(true)}
        />

        <div className="wf-workspace-grid mt-4">
          <section className="wf-section-activity min-w-0" aria-label="Agent Activity">
            <div className="wf-zone-label">Agent Activity</div>
            <HeroRun
              key={`${resolvedSelectedRunId ?? "no-run"}:${focusRequest?.runId === resolvedSelectedRunId ? focusRequest.nonce : 0}`}
              run={selectedRun}
              agent={selectedRunAgent}
              fallbackAgent={selectedAgent}
              passport={selectedPassport}
              approval={visibleApprovals.find((item) => item.run_id === resolvedSelectedRunId) ?? null}
              isCurrentRun={Boolean(selectedRun && currentRun && selectedRun.id === currentRun.id)}
              initialZone={focusRequest?.runId === resolvedSelectedRunId ? focusRequest.zone : null}
              onFocusRun={focusRun}
            />
            {otherLiveRuns.length > 0 && (
              <div className="mt-3 space-y-2" aria-label="Other live runs">
                {otherLiveRuns.map((run) => (
                  <ProcessRow
                    key={run.id}
                    run={run}
                    agent={agentForRun(agents, run)}
                    passport={passports.find((p) => p.run_id === run.id) ?? null}
                    onSelect={() => focusRun(run.id, "passport")}
                  />
                ))}
              </div>
            )}
          </section>

          <aside className="wf-section-record min-w-0">
            <div className="wf-zone-label">Review Record</div>
            <RunPassportDocument
              runId={selectedRun?.id ?? null}
              taskTitle={selectedRun?.task_title ?? null}
              agentLabel={selectedRunAgent?.label ?? selectedRun?.agent_kind ?? "Agent"}
              passport={selectedPassport}
              rulesLoadedFallback={selectedRunAgent?.activeRulesCount ?? visibleActiveRules.length}
              variant="panel"
              highlighted={Boolean(focusedPassportRunId && selectedRun?.id === focusedPassportRunId)}
              detailHref={selectedRun ? `/dashboard/runs/${selectedRun.id}` : undefined}
              onOpenEvidence={selectedRun ? () => focusRun(selectedRun.id, "evidence") : undefined}
            />
          </aside>

          <div className="wf-section-history">
            <RunLedgerPanel
              runs={visibleRuns}
              agents={agents}
              passports={passports}
              currentRunId={currentRun?.id ?? null}
              selectedRunId={resolvedSelectedRunId}
              onOpenRun={focusRun}
              emptyHint={selectedAgent ? "No runs for this agent yet." : "No runs yet."}
            />
          </div>
        </div>
      </div>

      {approvalDrawerOpen && (
        <ApprovalDrawer
          center={approvalCenter}
          approvals={visibleApprovals}
          selected={selected}
          agents={agents}
          approvalRules={approvalRules}
          passports={passports}
          onOpenRun={focusRun}
          onClose={() => setApprovalDrawerOpen(false)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Agent dock — vertical on desktop, horizontal rail on smaller screens.
// ---------------------------------------------------------------------------

function AgentDock({
  agents,
  selected,
  connectedCount,
  totalPending,
  onSelect,
}: {
  agents: AgentView[];
  selected: Selected;
  connectedCount: number;
  totalPending: number;
  onSelect: (next: Selected) => void;
}) {
  return (
    <div className="wf-dock-wrap">
      <nav
        aria-label="Agent filters"
        className="wf-dock flex gap-2 overflow-x-auto pb-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden lg:flex-col lg:overflow-x-visible lg:pb-0"
      >
        <DockItem
          label="All agents"
          agentKey="all"
          selected={selected === "all"}
          onClick={() => onSelect("all")}
          pending={totalPending}
          sub={`${connectedCount} connected`}
        />
        {agents.map((agent) => (
          <DockItem
            key={agent.key}
            label={agent.label}
            agentKey={agent.key}
            selected={selected === agent.key}
            onClick={() => onSelect(agent.key)}
            liveness={agent.liveness}
            pending={agent.pendingApprovals}
            sub={agent.connected ? `seen ${rel(agent.lastSeenAt)}` : "not connected"}
          />
        ))}
      </nav>
      <div className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[color:var(--ol-bg)] to-transparent lg:hidden" aria-hidden />
    </div>
  );
}

function DockItem({ label, agentKey, selected, onClick, liveness, pending, sub }: {
  label: string; agentKey: string; selected: boolean; onClick: () => void;
  liveness?: string; pending?: number; sub: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      title={sub}
      className="wf-dock-item relative min-w-[172px] flex-none rounded-md border px-2.5 py-2 text-left transition-colors lg:min-w-0"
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
        <span className="min-w-0 flex-1 truncate">
          <span className="block truncate text-[13px] font-medium text-[color:var(--ol-text-primary)]">{label}</span>
          <span className="block truncate text-[11px] text-[color:var(--ol-text-faint)]">{sub}</span>
        </span>
        {liveness && (
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ background: liveness === "active" ? "var(--ol-ok)" : liveness === "stale" ? "var(--ol-warn)" : "var(--ol-border-strong)" }}
            aria-hidden
          />
        )}
        {typeof pending === "number" && pending > 0 && (
          <span
            className="ol-num shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold"
            style={{ background: "var(--ol-surface-2)", color: "var(--ol-text-muted)" }}
            title={`${pending} decision${pending === 1 ? "" : "s"} waiting`}
          >
            {pending}
          </span>
        )}
      </div>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Control strip — identity, rules loaded, revocation, and the decisions inbox.
// ---------------------------------------------------------------------------

function ControlStrip({
  agent,
  status,
  activeRules,
  pendingDecisions,
  onOpenDecisions,
}: {
  agent: AgentView | null;
  status: WorkspaceStatus;
  activeRules: WsRule[];
  pendingDecisions: number;
  onOpenDecisions: () => void;
}) {
  const router = useRouter();
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const [disconnectOpen, setDisconnectOpen] = useState(false);

  async function disconnectAgent() {
    if (!agent?.connectionId || disconnectBusy) return;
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
    <div className="wf-strip" aria-label="Agent Identity">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
        {agent ? (
          <>
            <span className="flex min-w-0 items-center gap-2">
              <AgentMark agentKey={agent.key} size={24} />
              <span className="truncate text-[13px] font-medium text-[color:var(--ol-text-primary)]">{agent.label}</span>
            </span>
            <span className="ol-mono text-[11px] text-[color:var(--ol-text-muted)]">
              {agent.connected
                ? `${LIVENESS_LABEL[agent.liveness]} · ${agent.repoHint || "workspace"} · seen ${rel(agent.lastSeenAt)}`
                : "Not connected"}
            </span>
          </>
        ) : (
          <span className="ol-mono text-[11px] text-[color:var(--ol-text-muted)]">
            {status.connectedAgents} agent{status.connectedAgents === 1 ? "" : "s"} connected · {status.activeRuns} live run{status.activeRuns === 1 ? "" : "s"}
          </span>
        )}

        <details className="wf-rules-popover relative">
          <summary className="ol-mono cursor-pointer list-none text-[11px] text-[color:var(--ol-text-secondary)] hover:text-[color:var(--ol-text-primary)]">
            Rules loaded: <span className="ol-num">{activeRules.length}</span> ▾
          </summary>
          <div className="absolute left-0 top-full z-30 mt-1 w-72 rounded-md border border-[color:var(--ol-border-strong)] bg-[#0b0b0d] p-3 shadow-2xl">
            {activeRules.length > 0 ? (
              <ul className="space-y-1.5">
                {activeRules.slice(0, 3).map((rule) => (
                  <li key={rule.id} className="truncate text-[12px] text-[color:var(--ol-text-secondary)]">{rule.title}</li>
                ))}
              </ul>
            ) : (
              <p className="text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
                No active rules yet. Promote a reviewed rule, then agents load it with <Cmd>npx oathlock rules</Cmd>.
              </p>
            )}
            <Link
              href="/dashboard/workspace-rules"
              className="mt-2 inline-flex text-[12px] font-medium text-[color:var(--ol-accent-text)] hover:underline"
            >
              Manage rules
            </Link>
          </div>
        </details>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <NotifyOptIn />
        {agent?.connected && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setDisconnectOpen(true)} disabled={disconnectBusy}>
            {disconnectBusy ? "Disconnecting" : "Disconnect / revoke"}
          </Button>
        )}
        <button
          type="button"
          onClick={onOpenDecisions}
          aria-haspopup="dialog"
          className="wf-decisions-btn"
          data-pending={pendingDecisions > 0}
        >
          Approval Center
          <span className="ol-num wf-decisions-count">{pendingDecisions}</span>
        </button>
      </div>

      {disconnectError && <p role="alert" className="w-full text-[12px] text-red-300/85">{disconnectError}</p>}

      <ProductConfirmDialog
        open={disconnectOpen}
        title={`Disconnect ${agent?.label ?? "this agent"}?`}
        description={DISCONNECT_AGENT_CONFIRM}
        confirmLabel="Disconnect / revoke"
        busy={disconnectBusy}
        onCancel={() => setDisconnectOpen(false)}
        onConfirm={() => void disconnectAgent()}
      />
    </div>
  );
}

function NotifyOptIn() {
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("unsupported");

  useEffect(() => {
    // Defer off the synchronous effect body (repo lint: no cascading renders).
    queueMicrotask(() => {
      if (typeof Notification !== "undefined") setPermission(Notification.permission);
    });
  }, []);

  if (permission !== "default") return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={() => {
        void Notification.requestPermission().then(setPermission);
      }}
    >
      Notify me
    </Button>
  );
}

function DecisionQueue({
  approvals,
  selectedRunId,
  onFocusRun,
  onOpenDecisions,
}: {
  approvals: ApprovalItem[];
  selectedRunId: string | null;
  onFocusRun: (runId: string, zone: RunZone) => void;
  onOpenDecisions: () => void;
}) {
  const visible = approvals.slice(0, 3);
  if (visible.length === 0) return null;
  const overflow = approvals.length - visible.length;
  return (
    <section className="wf-decision-queue" aria-label="Decision Queue">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="wf-zone-label wf-zone-label--attention">Human Decision · {approvals.length} waiting</div>
        <button type="button" className="wf-queue-open" onClick={onOpenDecisions}>
          {overflow > 0 ? `Open Approval Center (+${overflow})` : "Open Approval Center"}
        </button>
      </div>
      <div className="mt-2 space-y-1">
        {visible.map((approval) => {
          const selected = approval.run_id === selectedRunId;
          return (
            <button
              key={approval.approval_id}
              type="button"
              className="wf-queue-item flex w-full items-center gap-3 text-left"
              data-selected={selected}
              onClick={() => approval.run_id ? onFocusRun(approval.run_id, zoneForApproval(approval.primary_action.kind)) : onOpenDecisions()}
            >
              <StatusLozenge tone={approvalTone(approval)}>{approval.status.replaceAll("_", " ")}</StatusLozenge>
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-[color:var(--ol-text-primary)]">{approval.title}</span>
              <span className="ol-mono ol-num shrink-0 text-[10px] text-[color:var(--ol-text-faint)]">{rel(approval.created_at)}</span>
              <span className="shrink-0 text-[11px] font-medium text-[color:var(--ol-accent-text)]">{approval.primary_action.label} →</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Hero run — the active agent process: pipeline, state, one primary action.
// ---------------------------------------------------------------------------

/** Live clock for the active run — seconds resolution, self-contained tick. */
function ElapsedTimer({ since }: { since: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const startedMs = since ? Date.parse(since) : Number.NaN;
  if (!Number.isFinite(startedMs)) return null;
  const secs = Math.max(0, Math.floor((now - startedMs) / 1000));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return (
    <span className="ol-mono ol-num wf-elapsed" title="Elapsed since run start">
      {h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s).padStart(2, "0")}s`}
    </span>
  );
}

type PipelineStage = "working" | "evidence" | "approval" | "record";

function heroPipeline(run: WsRun, passport: RunPassport | null, live: boolean): {
  stage: PipelineStage;
  state: { label: string; tone: LozengeTone };
} {
  const evidenceDone = Boolean(run.latest_session_id || passport?.latest_session_id);
  const decision = passport?.human_review.decision ?? null;
  if (decision) {
    return {
      stage: "record",
      state: decision === "reviewed"
        ? { label: "Reviewed", tone: "ok" }
        : decision === "needs_follow_up"
          ? { label: "Needs follow-up", tone: "warn" }
          : { label: "Not accepted", tone: "danger" },
    };
  }
  if (evidenceDone) {
    return {
      stage: "approval",
      state: passport?.passport_status === "needs_review"
        ? { label: "Review needed", tone: "warn" }
        : { label: "Evidence ready", tone: "warn" },
    };
  }
  if (!live) return { stage: "evidence", state: { label: "Waiting for agent evidence", tone: "warn" } };
  return { stage: "working", state: { label: "Active", tone: "ok" } };
}

const PIPELINE_STAGES: Array<{ id: PipelineStage; label: string }> = [
  { id: "working", label: "Working" },
  { id: "evidence", label: "Evidence" },
  { id: "approval", label: "Approval" },
  { id: "record", label: "Record" },
];

function Pipeline({ stage, tone }: { stage: PipelineStage; tone: LozengeTone }) {
  const activeIndex = PIPELINE_STAGES.findIndex((s) => s.id === stage);
  return (
    <ol className="wf-pipeline" aria-label="Run pipeline">
      {PIPELINE_STAGES.map((s, index) => {
        const phase = index < activeIndex ? "done" : index === activeIndex ? "active" : "pending";
        return (
          <li key={s.id} className={`wf-stage wf-stage--${phase}`} data-tone={phase === "active" ? tone : undefined}>
            <span className="wf-stage-marker" aria-hidden />
            <span className="wf-stage-label">{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function HeroRun({
  run,
  agent,
  fallbackAgent,
  passport,
  approval,
  isCurrentRun,
  initialZone,
  onFocusRun,
}: {
  run: WsRun | null;
  agent: AgentView | null;
  fallbackAgent: AgentView | null;
  passport: RunPassport | null;
  approval: ApprovalItem | null;
  isCurrentRun: boolean;
  initialZone: RunZone | null;
  onFocusRun: (runId: string, zone: RunZone) => void;
}) {
  const [evidenceOpen, setEvidenceOpen] = useState(initialZone === "evidence");
  const startAgent = agent ?? fallbackAgent;

  if (!run) {
    return (
      <div className="wf-hero" data-state="empty">
        <div className="wf-hero-state">
          <span className="wf-hero-state-label text-[color:var(--ol-text-muted)]">No current run</span>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ol-text-secondary)]">
          Start a controlled run and the agent works in here — rules loaded, inbox open, record forming.
        </p>
        {startAgent ? (
          <StartRunSlot agent={startAgent} />
        ) : (
          <p className="mt-3 text-[12px] text-[color:var(--ol-text-muted)]">Select an agent in the dock to start a controlled run.</p>
        )}
      </div>
    );
  }

  const operational = runDisplayStatus(run, {
    currentRunId: isCurrentRun ? run.id : null,
    agentConnected: agent?.connected ?? false,
  });
  const revoked = operational.label === "Disconnected";
  const stale = operational.label === "Stale";
  const live = isCurrentRun && !revoked && !stale;
  const { stage, state } = revoked
    ? { stage: "record" as PipelineStage, state: { label: "Revoked", tone: "neutral" as LozengeTone } }
    : stale
      ? { stage: "evidence" as PipelineStage, state: { label: "Stale", tone: "warn" as LozengeTone } }
      : heroPipeline(run, passport, live);
  const evidenceDone = Boolean(run.latest_session_id || passport?.latest_session_id);
  const decisionDone = Boolean(passport?.human_review.decision);
  const activity = decisionDone
    ? "Review decision recorded. Audit history preserved."
    : evidenceDone
      ? "Agent evidence is ready for approval. Review what the agent prepared."
      : live
        ? "Agent is working inside a controlled run. Work continues under loaded rules."
        : "This run has not recorded approved agent evidence. Ask the agent to prepare a redacted evidence summary.";

  const handoff = buildRunHandoff({
    runId: run.id,
    agentName: agent?.label,
    agentKind: run.agent_kind,
    task: run.task_title,
    startedAt: run.started_at,
    activeRuleCount: agent?.activeRulesCount,
    hasEvidence: evidenceDone,
  });

  return (
    <div className="wf-hero" data-state={state.tone}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <AgentMark agentKey={agent?.key ?? run.agent_kind ?? "other"} size={38} />
          <div className="min-w-0">
            <div className="truncate text-[16px] font-semibold text-[color:var(--ol-text-primary)]">
              {run.task_title || "Run"}
            </div>
            <Meta className="mt-1">
              <span>{agent?.label ?? run.agent_kind ?? "agent"}</span>
              <span>run {short(run.id)}</span>
              <span>{rel(run.last_seen_at)}</span>
              <span>{run.rules_loaded_count} rules loaded</span>
            </Meta>
          </div>
        </div>
        <div className="wf-hero-state text-right">
          <span className={`wf-hero-state-label wf-hero-state-label--${state.tone} ${state.tone === "ok" && live ? "wf-live" : ""}`.trim()}>
            {state.label}
          </span>
          {live && <ElapsedTimer since={run.started_at ?? run.last_seen_at} />}
        </div>
      </div>

      <Pipeline stage={stage} tone={state.tone} />

      <p className="mt-3 max-w-xl text-[13px] leading-relaxed text-[color:var(--ol-text-secondary)]">{activity}</p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <HeroPrimaryAction
          run={run}
          state={state.label}
          evidenceDone={evidenceDone}
          decisionDone={decisionDone}
          approval={approval}
          onApproveEvidence={() => setEvidenceOpen(true)}
          onRecordDecision={() => onFocusRun(run.id, "review")}
        />
        {!decisionDone && evidenceDone && (
          <Button type="button" size="sm" variant="ghost" onClick={() => onFocusRun(run.id, "passport")}>
            View Run Passport
          </Button>
        )}
      </div>

      {(evidenceOpen || !evidenceDone) && (
        <EvidenceZone
          run={run}
          agent={agent}
          open={evidenceOpen}
          onToggle={() => setEvidenceOpen((v) => !v)}
        />
      )}

      {live && agent && (
        <InstructionChannelPanel key={`instruction-${agent.connectionId ?? agent.key}`} agent={agent} />
      )}

      <details className="wf-fold mt-3" open={false}>
        <summary className="wf-fold-summary">Controlled handoff packet</summary>
        <ControlledRunHandoffPanel
          handoff={handoff}
          onViewPassport={() => onFocusRun(run.id, "passport")}
        />
      </details>
    </div>
  );
}

function HeroPrimaryAction({
  run,
  state,
  evidenceDone,
  decisionDone,
  approval,
  onApproveEvidence,
  onRecordDecision,
}: {
  run: WsRun;
  state: string;
  evidenceDone: boolean;
  decisionDone: boolean;
  approval: ApprovalItem | null;
  onApproveEvidence: () => void;
  onRecordDecision: () => void;
}) {
  if (decisionDone || state === "Revoked") {
    return (
      <Link href={`/dashboard/runs/${run.id}`} className="wf-cta wf-cta--quiet">
        Open Run Passport
      </Link>
    );
  }
  if (evidenceDone) {
    return (
      <button type="button" className="wf-cta" onClick={onRecordDecision}>
        Record review decision
      </button>
    );
  }
  if (approval?.type === "instruction") {
    return (
      <CopyButton text={OATHLOCK_INBOX_COMMAND} label="Copy inbox command" className="wf-cta" copiedLabel="Inbox command copied" >
        Copy inbox command
      </CopyButton>
    );
  }
  return (
    <button type="button" className="wf-cta" onClick={onApproveEvidence}>
      Approve agent evidence
    </button>
  );
}

// ---------------------------------------------------------------------------
// Agent Evidence zone — the agent prepares evidence; the human approves it.
// ---------------------------------------------------------------------------

function EvidenceZone({
  run,
  agent,
  open,
  onToggle,
}: {
  run: WsRun;
  agent: AgentView | null;
  open: boolean;
  onToggle: () => void;
}) {
  const router = useRouter();
  const [evidenceText, setEvidenceText] = useState("");
  const [evidenceApproved, setEvidenceApproved] = useState(false);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitNote, setSubmitNote] = useState<string | null>(null);
  const connectionId = agent?.connectionId ?? null;
  const sessions = (agent?.sessions ?? []).filter((session) => session.runId === run.id);

  async function submitEvidence() {
    if (!connectionId) {
      setSubmitError("Connect this agent before recording approved evidence.");
      return;
    }
    if (!evidenceText.trim()) {
      setSubmitError("Agent evidence is required.");
      return;
    }
    if (!evidenceApproved) {
      setSubmitError("Approve the agent evidence before recording it.");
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
      if (!res.ok) throw new Error(json.error || "Could not record approved evidence.");

      setEvidenceText("");
      setEvidenceApproved(false);
      setSubmitNote("Approved agent evidence recorded. Run Passport is ready for review.");
      router.refresh();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not record approved evidence.");
    } finally {
      setSubmitBusy(false);
    }
  }

  return (
    <section id="wf-evidence" tabIndex={-1} className="wf-fold mt-3 scroll-mt-4 outline-none" aria-label="Agent Evidence">
      <button type="button" className="wf-fold-summary w-full text-left" aria-expanded={open} onClick={onToggle}>
        Agent Evidence — agent prepares evidence. You approve it.
      </button>
      {open && (
        <div className="wf-fold-body">
          {sessions.length > 0 ? (
            <EvidenceList sessions={sessions} />
          ) : run.latest_session_id ? (
            <p className="text-[13px] text-[color:var(--ol-text-secondary)]">Approved agent evidence recorded. Run Passport is ready for review.</p>
          ) : (
            <p className="text-[13px] leading-relaxed text-[color:var(--ol-text-muted)]">
              No approved agent evidence recorded yet. Ask the agent to prepare a redacted evidence summary, then approve what OathLock records.
            </p>
          )}
          {connectionId && !run.latest_session_id && (
            <SubmitEvidenceCard
              evidenceText={evidenceText}
              evidenceApproved={evidenceApproved}
              submitBusy={submitBusy}
              submitError={submitError}
              submitNote={submitNote}
              onEvidenceText={setEvidenceText}
              onEvidenceApproved={setEvidenceApproved}
              onSubmit={() => void submitEvidence()}
            />
          )}
          {!connectionId && !run.latest_session_id && (
            <p className="mt-2 text-[12px] text-[color:var(--ol-text-muted)]">Reconnect this agent before recording approved evidence from the Watchfloor.</p>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Other live processes — compact rows that promote to hero on click.
// ---------------------------------------------------------------------------

function ProcessRow({
  run,
  agent,
  passport,
  onSelect,
}: {
  run: WsRun;
  agent: AgentView | null;
  passport: RunPassport | null;
  onSelect: () => void;
}) {
  const { state } = heroPipeline(run, passport, true);
  return (
    <button type="button" onClick={onSelect} className="wf-process w-full text-left">
      <AgentMark agentKey={agent?.key ?? run.agent_kind ?? "other"} size={24} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium text-[color:var(--ol-text-primary)]">{run.task_title || "Run"}</span>
        <span className="ol-mono block text-[11px] text-[color:var(--ol-text-faint)]">
          {agent?.label ?? run.agent_kind ?? "Agent"} · {rel(run.last_seen_at)} · run {short(run.id)}
        </span>
      </span>
      <StatusLozenge tone={state.tone}>{state.label}</StatusLozenge>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Start a controlled run — preflight gate in the empty process slot.
// ---------------------------------------------------------------------------

function StartRunSlot({ agent }: { agent: AgentView }) {
  const [open, setOpen] = useState(false);
  if (!agent.connected) {
    return (
      <p className="mt-3 text-[12px] text-[color:var(--ol-text-muted)]">
        Connect this agent first — the setup command is above.
      </p>
    );
  }
  return (
    <div className="mt-4">
      {!open ? (
        <button type="button" className="wf-cta" onClick={() => setOpen(true)}>
          Start controlled run
        </button>
      ) : (
        <PreflightPanel key={agent.connectionId ?? agent.key} agent={agent} />
      )}
    </div>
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
        activeRuleCount: preflightDecision.active_rule_count,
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
    <div className="wf-fold-body mt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[13px] font-semibold text-[color:var(--ol-text-primary)]">Preflight</div>
          <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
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
            className="mt-1 min-h-20 w-full resize-y rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[13px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
            placeholder="Describe the agent task before it starts"
            required
          />
        </label>
        <label className="block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
          Path hints
          <textarea
            value={pathHints}
            onChange={(event) => setPathHints(event.target.value)}
            className="mt-1 min-h-16 w-full resize-y rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[13px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
            placeholder="src/app/api/auth/route.ts, supabase/migrations"
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="secondary" size="sm" disabled={!canRunPreflight}>
            {busy ? "Checking..." : "Run preflight"}
          </Button>
          {!agent.connectionId && (
            <span className="text-[12px] text-[color:var(--ol-text-muted)]">Connect this agent before running preflight for its workspace.</span>
          )}
        </div>
      </form>

      {error && <p role="alert" className="mt-2 text-[12px] text-red-300/85">{error}</p>}

      {preflightDecision && (
        <div className="mt-3 space-y-3 rounded-lg border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusLozenge tone={PREFLIGHT_STATUS_TONE[preflightDecision.status]}>{PREFLIGHT_STATUS_LABEL[preflightDecision.status]}</StatusLozenge>
            <StatusLozenge tone={preflightDecision.risk_level === "high" ? "danger" : preflightDecision.risk_level === "medium" ? "warn" : "ok"}>
              risk: {preflightDecision.risk_level}
            </StatusLozenge>
            <StatusLozenge>{preflightDecision.active_rule_count} active rules checked</StatusLozenge>
          </div>
          <p className="text-[13px] leading-relaxed text-[color:var(--ol-text-secondary)]">{preflightDecision.summary}</p>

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
            <p className="mt-1 text-[13px] leading-relaxed text-[color:var(--ol-text-secondary)]">{preflightDecision.next_step}</p>
          </div>

          <div className="rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-0)] p-2">
            <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Dashboard run start</div>
            {preflightDecision.status === "blocked" ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="text-[12px] leading-relaxed text-[color:var(--ol-danger)]">Blocked by policy. This task cannot start from the dashboard.</p>
                <Button type="button" variant="secondary" size="sm" disabled>
                  Blocked by policy
                </Button>
              </div>
            ) : (
              <>
                {preflightDecision.status === "warned" && (
                  <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--ol-warn)]">Start with caution. Review the listed requirements before starting the controlled run.</p>
                )}
                {preflightDecision.status === "needs_approval" && (
                  <div className="mt-2 space-y-2">
                    <label className="flex items-start gap-2 text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">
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
                        className="mt-1 w-full rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-1)] px-2 py-1.5 text-[13px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none"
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
    </div>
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
      setNote("Instruction queued. Waiting for agent pull.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send instruction.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="wf-fold mt-3" aria-label="Agent Inbox">
      <div className="wf-fold-body">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-[color:var(--ol-text-primary)]">Instruction channel</div>
            <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
              Send an instruction for the agent to pull. Instruction history is preserved.
            </p>
          </div>
          <StatusLozenge tone={agent.connectionId ? "info" : "neutral"}>Agent inbox</StatusLozenge>
        </div>

        <form onSubmit={sendInstruction} className="mt-3 grid gap-2">
          <label className="block text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
            Instruction
            <textarea
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              maxLength={1000}
              className="mt-1 min-h-16 w-full resize-y rounded-md border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-0)] px-2 py-1.5 text-[13px] normal-case tracking-normal text-[color:var(--ol-text-primary)] outline-none focus:border-[color:var(--ol-accent-border)]"
              placeholder="Short instruction for the connected coding agent"
              disabled={!agent.connectionId || busy}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="secondary" size="sm" disabled={disabled}>
              {busy ? "Sending" : "Send instruction to agent"}
            </Button>
            <CopyButton text={OATHLOCK_INBOX_COMMAND} label="Copy Agent inbox command">Copy inbox command</CopyButton>
            {!agent.connectionId && (
              <span className="text-[12px] text-[color:var(--ol-text-muted)]">Connect this agent before using the instruction channel.</span>
            )}
          </div>
        </form>
        <p className="mt-2 text-[11px] text-[color:var(--ol-text-faint)]">
          Pull instructions with the CLI: <Cmd>{OATHLOCK_INBOX_COMMAND}</Cmd>
        </p>

        {note && <p className="mt-2 text-[12px] text-[color:var(--ol-ok)]">{note}</p>}
        {error && <p role="alert" className="mt-2 text-[12px] text-red-300/85">{error}</p>}
      </div>
    </section>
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
            <li key={item} className="text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">{item}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-[12px] text-[color:var(--ol-text-muted)]">{empty}</p>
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
            <li key={rule.id} className="text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">
              <span className="font-medium text-[color:var(--ol-text-primary)]">{rule.title}</span>
              <span className="text-[color:var(--ol-text-muted)]"> — {rule.reason}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-[12px] text-[color:var(--ol-text-muted)]">No active repo rules matched.</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Run Ledger — the historical record. Five rows by default, never "active".
// ---------------------------------------------------------------------------

const RUN_LEDGER_LIMIT = 5;

function RunLedgerPanel({
  runs,
  agents,
  passports,
  currentRunId,
  selectedRunId,
  onOpenRun,
  emptyHint,
}: {
  runs: WsRun[];
  agents: AgentView[];
  passports: RunPassport[];
  currentRunId: string | null;
  selectedRunId: string | null;
  onOpenRun: (runId: string, zone: RunZone) => void;
  emptyHint: string;
}) {
  const [showAllRuns, setShowAllRuns] = useState(false);
  const displayedRuns = showAllRuns ? runs : runs.slice(0, RUN_LEDGER_LIMIT);
  const passportsByRunId = new Map(passports.map((passport) => [passport.run_id, passport]));

  return (
    <section className="mt-5" aria-label="Run Ledger">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <div className="wf-zone-label">History</div>
          <h2 className="mt-0.5 text-[16px] font-semibold text-[color:var(--ol-text-primary)]">Run Ledger</h2>
          <p className="mt-0.5 text-[12px] text-[color:var(--ol-text-muted)]">Historical record of agent runs.</p>
        </div>
        <span className="ol-mono text-[11px] text-[color:var(--ol-text-faint)]">{runs.length}</span>
      </div>
      {displayedRuns.length === 0 ? (
        <p className="mt-3 text-[13px] text-[color:var(--ol-text-muted)]">{emptyHint}</p>
      ) : (
        <div className="wf-ledger mt-3" role="table" aria-label="Run Ledger records">
          <div className="wf-ledger-head ol-mono" role="row" aria-hidden>
            <span />
            <span>Task</span>
            <span>Agent</span>
            <span>Age</span>
            <span>Run</span>
            <span>Passport</span>
            <span>State</span>
            <span />
          </div>
          {displayedRuns.map((run) => {
            const owner = agentForRun(agents, run);
            const state = runDisplayStatus(run, {
              currentRunId,
              agentConnected: owner?.connected ?? false,
            });
            const passportState = passportStatusForRun(run, passportsByRunId.get(run.id) ?? null);
            const isSelected = run.id === selectedRunId;
            const isCurrent = run.id === currentRunId;
            // History stays quiet: only the current run and genuine failures carry color.
            const stateTone: LozengeTone = isCurrent ? state.tone : state.tone === "danger" ? "danger" : "neutral";
            return (
              <div key={run.id} className="wf-ledger-row" role="row" data-selected={isSelected}>
                <AgentMark agentKey={owner?.key ?? run.agent_kind ?? "other"} size={22} />
                <button type="button" className="min-w-0 truncate text-left text-[13px] font-medium text-[color:var(--ol-text-primary)] hover:underline" onClick={() => onOpenRun(run.id, "passport")}>
                  {run.task_title || "Run"}
                </button>
                <span className="ol-mono truncate text-[11px] text-[color:var(--ol-text-muted)]">{owner?.label ?? run.agent_kind ?? "Agent"}</span>
                <span className="ol-mono ol-num text-[11px] text-[color:var(--ol-text-muted)]">{rel(run.last_seen_at)}</span>
                <span className="ol-mono text-[11px] text-[color:var(--ol-text-faint)]">{short(run.id)}</span>
                <span className="ol-mono truncate text-[11px] text-[color:var(--ol-text-secondary)]">{passportState.label}</span>
                <StatusLozenge tone={stateTone}>
                  {isCurrent ? state.label : state.label === "Active" ? "Previous" : state.label}
                </StatusLozenge>
                <Link
                  href={`/dashboard/runs/${run.id}`}
                  className="justify-self-end rounded border border-[color:var(--ol-border-subtle)] px-2 py-0.5 text-[11px] font-medium text-[color:var(--ol-accent-text)] hover:border-[color:var(--ol-border-default)]"
                >
                  Open
                </Link>
              </div>
            );
          })}
        </div>
      )}
      {runs.length > RUN_LEDGER_LIMIT && (
        <button
          type="button"
          onClick={() => setShowAllRuns((value) => !value)}
          className="mt-3 text-[12px] font-medium text-[color:var(--ol-text-secondary)] hover:text-[color:var(--ol-text-primary)]"
        >
          {showAllRuns ? "Show fewer runs" : `Show more runs (${runs.length - RUN_LEDGER_LIMIT})`}
        </button>
      )}
    </section>
  );
}

function passportStatusForRun(run: WsRun, passport: RunPassport | null): { label: string; tone: LozengeTone } {
  if (passport?.human_review.decision === "reviewed") return { label: "Reviewed", tone: "ok" };
  if (passport?.human_review.decision === "needs_follow_up") return { label: "Needs follow-up", tone: "warn" };
  if (passport?.human_review.decision === "not_accepted") return { label: "Not accepted", tone: "danger" };
  if (passport?.passport_status === "needs_review") return { label: "Needs follow-up", tone: "warn" };
  if (passport?.passport_status === "blocked_or_failed") return { label: "Blocked / failed", tone: "danger" };
  if (run.latest_session_id || passport?.latest_session_id) return { label: "Passport ready", tone: "ok" };
  return { label: "Passport incomplete", tone: "warn" };
}

// ---------------------------------------------------------------------------
// Approval Center — the Human Decision inbox. Drawer-only, opaque, grouped.
// ---------------------------------------------------------------------------

function zoneForApproval(kind: ApprovalItem["primary_action"]["kind"]): RunZone {
  if (kind === "submit_evidence") return "evidence";
  if (kind === "record_review_decision") return "review";
  if (kind === "review_run_passport" || kind === "view_run_passport") return "passport";
  return "evidence";
}

function approvalTone(approval: ApprovalItem): LozengeTone {
  if (approval.priority === "critical") return "danger";
  if (approval.type === "evidence" || approval.type === "passport" || approval.type === "rule") return "warn";
  if (approval.type === "instruction") return "info";
  return "neutral";
}

function ApprovalDrawer({
  center,
  approvals,
  selected,
  agents,
  approvalRules,
  passports,
  onOpenRun,
  onClose,
}: {
  center: AgentApprovalCenter;
  approvals: ApprovalItem[];
  selected: Selected;
  agents: AgentView[];
  approvalRules: WsRule[];
  passports: RunPassport[];
  onOpenRun: (runId: string, zone: RunZone) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[80]" role="dialog" aria-modal="true" aria-labelledby="approval-center-heading">
      <button
        type="button"
        className="absolute inset-0 bg-black/75"
        aria-label="Close Approval Center"
        onClick={onClose}
      />
      <aside className="absolute right-0 top-0 flex h-full w-full max-w-[520px] flex-col border-l border-[color:var(--ol-border-strong)] bg-[#09090b] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[color:var(--ol-border-subtle)] px-4 py-4">
          <div>
            <div className="wf-zone-label">Human Decision</div>
            <h2 id="approval-center-heading" className="mt-0.5 text-[15px] font-semibold text-[color:var(--ol-text-primary)]">
              Approval Center
            </h2>
            <p className="mt-1 text-[12px] text-[color:var(--ol-text-muted)]">Decisions waiting across agents.</p>
          </div>
          <Button type="button" size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
        <ApprovalCenter
          center={center}
          approvals={approvals}
          selected={selected}
          agents={agents}
          approvalRules={approvalRules}
          passports={passports}
          onOpenRun={(runId, zone) => {
            onClose();
            onOpenRun(runId, zone);
          }}
        />
      </aside>
    </div>
  );
}

type ApprovalTypeFilter = ApprovalItem["type"] | "all";

function ApprovalCenter({
  center,
  approvals,
  selected,
  agents,
  approvalRules,
  passports,
  onOpenRun,
}: {
  center: AgentApprovalCenter;
  approvals: ApprovalItem[];
  selected: Selected;
  agents: AgentView[];
  approvalRules: WsRule[];
  passports: RunPassport[];
  onOpenRun: (runId: string, zone: RunZone) => void;
}) {
  const router = useRouter();
  const [showAllApprovals, setShowAllApprovals] = useState(false);
  const [expandedApprovalId, setExpandedApprovalId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ApprovalItem | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [reviewBusy, setReviewBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<ApprovalTypeFilter>("all");
  const filteredApprovals = typeFilter === "all" ? approvals : approvals.filter((approval) => approval.type === typeFilter);
  const shownApprovals = showAllApprovals
    ? filteredApprovals
    : filteredApprovals.slice(0, DEFAULT_APPROVAL_LIMIT);
  const grouped = new Map<AgentKindKey, ApprovalItem[]>();
  for (const approval of shownApprovals) {
    const group = grouped.get(approval.agent_id) ?? [];
    group.push(approval);
    grouped.set(approval.agent_id, group);
  }

  const rulesById = new Map(approvalRules.map((rule) => [rule.id, rule]));
  const passportsByRunId = new Map(passports.map((passport) => [passport.run_id, passport]));

  function toggleDetails(approvalId: string) {
    setExpandedApprovalId((current) => current === approvalId ? null : approvalId);
  }

  function runAction(approval: ApprovalItem, kind = approval.primary_action.kind) {
    if (!approval.run_id) {
      toggleDetails(approval.approval_id);
      return;
    }
    onOpenRun(approval.run_id, zoneForApproval(kind));
  }

  async function deleteRuleDraft() {
    const ruleId = deleteTarget?.metadata.rule_id;
    if (!ruleId || deleteBusy) return;
    setDeleteBusy(true);
    setActionError(null);
    const message = await ruleAction(`/api/workspace-rules/${ruleId}`, { method: "DELETE" });
    if (message) {
      setActionError(message);
      setDeleteBusy(false);
      return;
    }
    setDeleteTarget(null);
    setDeleteBusy(false);
    router.refresh();
  }

  async function saveApprovalReviewDecision(approval: ApprovalItem, decision: HumanReviewChoice) {
    if (!approval.run_id || reviewBusy) return;
    setReviewBusy(`${approval.approval_id}:${decision}`);
    setActionError(null);
    try {
      const res = await fetch(`/api/agent/runs/${approval.run_id}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, note: "" }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Could not save review decision.");
      router.refresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not save review decision.");
    } finally {
      setReviewBusy(null);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <section className="flex min-h-0 flex-1 flex-col" aria-labelledby="approval-center-heading">
        <div className="border-b border-[color:var(--ol-border-subtle)] px-4 py-3">
          <p className="text-[11px] text-[color:var(--ol-text-muted)]">
            {selected === "all" ? "All agents" : agents.find((agent) => agent.key === selected)?.label ?? "Selected agent"}
            {" · "}{filteredApprovals.length} in this view · {center.counts.total} workspace total
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Approval type filters">
            {(["all", "rule", "evidence", "passport", "run", "instruction"] as ApprovalTypeFilter[]).map((type) => (
              <button
                key={type}
                type="button"
                aria-pressed={typeFilter === type}
                onClick={() => {
                  setTypeFilter(type);
                  setShowAllApprovals(false);
                }}
                className="rounded border border-[color:var(--ol-border-subtle)] px-2 py-1 text-[11px] font-medium text-[color:var(--ol-text-muted)] transition-colors aria-pressed:border-[color:var(--ol-border-default)] aria-pressed:bg-[color:var(--ol-surface-2)] aria-pressed:text-[color:var(--ol-text-primary)]"
              >
                {type === "all" ? "All" : type === "evidence" ? "Agent evidence" : type[0].toUpperCase() + type.slice(1)}
              </button>
            ))}
          </div>
        </div>

        {filteredApprovals.length === 0 ? (
          <p className="px-4 py-4 text-[13px] text-[color:var(--ol-text-muted)]">
            No human decisions pending. Current run records and audit history are preserved.
          </p>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            {[...grouped.entries()].map(([agentKey, items]) => {
              const agent = agents.find((candidate) => candidate.key === agentKey);
              return (
                <div key={agentKey} className="border-b border-[color:var(--ol-border-subtle)] last:border-b-0">
                  <div className="flex items-center gap-2 bg-[color:var(--ol-surface-2)] px-3.5 py-1.5">
                    <AgentMark agentKey={agentKey} size={20} />
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-[color:var(--ol-text-secondary)]">
                      {agent?.label ?? items[0]?.agent_label}
                    </span>
                    <span className="ol-num text-[10px] text-[color:var(--ol-text-faint)]">
                      {center.by_agent[agentKey]} pending
                    </span>
                  </div>
                  <div className="divide-y divide-[color:var(--ol-border-subtle)]">
                    {items.map((approval) => {
                      const expanded = expandedApprovalId === approval.approval_id;
                      const rule = approval.metadata.rule_id
                        ? rulesById.get(approval.metadata.rule_id)
                        : undefined;
                      const passport = approval.run_id
                        ? passportsByRunId.get(approval.run_id)
                        : undefined;
                      return (
                        <div key={approval.approval_id} className="px-3.5 py-2.5">
                          <div className="flex flex-wrap items-start gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <StatusLozenge tone={approvalTone(approval)}>
                                  {approval.status.replaceAll("_", " ")}
                                </StatusLozenge>
                                {approval.run_id && <span className="ol-mono text-[10px] text-[color:var(--ol-text-faint)]">run {short(approval.run_id)}</span>}
                                <span className="text-[10px] text-[color:var(--ol-text-faint)]">{rel(approval.created_at)}</span>
                              </div>
                              <div className="mt-1 truncate text-[13px] font-medium text-[color:var(--ol-text-primary)]">
                                {approval.title}
                              </div>
                              <p className="mt-0.5 line-clamp-1 text-[11px] text-[color:var(--ol-text-muted)]">
                                {approval.description}
                              </p>
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                              {approval.type === "rule" && rule ? (
                                agent?.connectionId ? (
                                  <PromoteRuleButton
                                    ruleId={rule.id}
                                    targetConnectionId={agent.connectionId}
                                    agentLabel={agent.label}
                                  />
                                ) : (
                                  <span className="max-w-28 text-right text-[10px] text-[color:var(--ol-text-faint)]">
                                    Connect this agent to promote
                                  </span>
                                )
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => runAction(approval)}
                                >
                                  {approval.primary_action.label}
                                </Button>
                              )}
                              {approval.secondary_actions.map((action) => {
                                if (action.kind === "delete_rule_draft") {
                                  return (
                                    <Button key={action.kind} type="button" size="sm" variant="ghost" onClick={() => setDeleteTarget(approval)}>
                                      Delete draft
                                    </Button>
                                  );
                                }
                                if (action.kind === "copy_inbox_command") {
                                  return <CopyButton key={action.kind} text={OATHLOCK_INBOX_COMMAND} label="Copy inbox command">Copy inbox command</CopyButton>;
                                }
                                return (
                                  <Button
                                    key={action.kind}
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => action.kind === "view_details" || action.kind === "view_instruction"
                                      ? toggleDetails(approval.approval_id)
                                      : runAction(approval, action.kind)}
                                  >
                                    {action.label}
                                  </Button>
                                );
                              })}
                            </div>
                          </div>

                          {(approval.type === "evidence" || approval.type === "passport") && passport?.latest_session_id && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {(["reviewed", "needs_follow_up", "not_accepted"] as HumanReviewChoice[]).map((decision) => (
                                <Button
                                  key={decision}
                                  type="button"
                                  size="sm"
                                  variant={decision === "reviewed" ? "secondary" : "ghost"}
                                  onClick={() => void saveApprovalReviewDecision(approval, decision)}
                                  disabled={Boolean(reviewBusy)}
                                >
                                  {reviewBusy === `${approval.approval_id}:${decision}` ? "Saving" : decision === "reviewed" ? "Mark reviewed" : REVIEW_DECISION_LABEL[decision]}
                                </Button>
                              ))}
                            </div>
                          )}

                          {expanded && (
                            <div className="mt-2 rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-2.5">
                              {rule && (
                                <>
                                  <p className="text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">{rule.body || rule.title}</p>
                                  {rule.evidenceSummary && <p className="mt-1.5 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">{rule.evidenceSummary}</p>}
                                </>
                              )}
                              {approval.type === "instruction" && (
                                <>
                                  <p className="text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">{approval.metadata.instruction_text}</p>
                                  <p className="mt-1.5 text-[11px] text-[color:var(--ol-text-faint)]">
                                    Waiting for agent pull. The connected agent reads this with <Cmd>{OATHLOCK_INBOX_COMMAND}</Cmd>.
                                  </p>
                                </>
                              )}
                              {passport && approval.run_id && (
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="text-[11px] text-[color:var(--ol-text-muted)]">{passport.review.next_step}</p>
                                  <Button type="button" size="sm" variant="secondary" onClick={() => onOpenRun(approval.run_id as string, "review")}>
                                    Add review decision
                                  </Button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {filteredApprovals.length > DEFAULT_APPROVAL_LIMIT && (
          <div className="border-t border-[color:var(--ol-border-subtle)] px-3.5 py-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowAllApprovals((value) => !value)}>
              {showAllApprovals ? "Show fewer approvals" : `Show all approvals (${filteredApprovals.length})`}
            </Button>
          </div>
        )}
        {actionError && <p role="alert" className="border-t border-[color:var(--ol-border-subtle)] px-3.5 py-2 text-[11px] text-[color:var(--ol-danger)]">{actionError}</p>}
      </section>

      <ProductConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete this rule draft?"
        description={DELETE_DRAFT_CONFIRM}
        confirmLabel="Delete draft"
        busy={deleteBusy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void deleteRuleDraft()}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Controlled handoff + evidence intake (kept mechanics, folded presentation).
// ---------------------------------------------------------------------------

function ControlledRunHandoffPanel({
  handoff,
  onViewPassport,
}: {
  handoff: RunHandoff;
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
          <div className="text-[13px] font-semibold text-[color:var(--ol-text-primary)]">Controlled Run Handoff</div>
          <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
            Use this packet to run the agent session and have the agent prepare evidence for approval.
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
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Run Contract</div>
            <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">{handoff.runContract.summary}</p>
          </div>
          <StatusLozenge tone={handoff.runContract.permissionMode === "Blocked" ? "danger" : handoff.runContract.permissionMode === "Elevated run" ? "warn" : "info"}>
            {handoff.runContract.permissionMode}
          </StatusLozenge>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
          {handoff.runContract.verificationExpectation}
        </p>
        <HandoffCopyBlock title="Run Contract prompt" text={handoff.runContract.prompt} copyLabel="Copy Run Contract prompt" />
      </div>

      <div className="mt-3 rounded-md border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Agent setup command</div>
            <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">{handoff.rulesCommandHelp}</p>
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
            <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">{handoff.inboxCommandHelp}</p>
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
        <p className="mt-1 text-[13px] font-medium text-[color:var(--ol-text-primary)]">{handoff.evidenceStatusLabel}</p>
        {handoff.evidenceState === "waiting" ? (
          <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
            Ask the agent to prepare a redacted evidence summary, then approve what OathLock records.
          </p>
        ) : (
          onViewPassport && (
            <div className="mt-2">
              <Button type="button" size="sm" variant="secondary" onClick={onViewPassport}>
                {handoff.passportActionLabel}
              </Button>
            </div>
          )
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
  evidenceText,
  evidenceApproved,
  submitBusy,
  submitError,
  submitNote,
  onEvidenceText,
  onEvidenceApproved,
  onSubmit,
}: {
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
    <div className="mt-3 border-t border-[color:var(--ol-border-subtle)] pt-3">
      <p className="text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
        Paste the agent-prepared redacted evidence summary. Evidence is a review aid; do not paste secrets, private keys, customer data, or raw .env values.
      </p>
      <textarea
        value={evidenceText}
        onChange={(e) => onEvidenceText(e.target.value)}
        placeholder="Agent-prepared redacted evidence summary."
        maxLength={500000}
        className="mt-2 h-32 w-full resize-y rounded-md border border-[color:var(--ol-border-default)] bg-black/20 px-2 py-1.5 text-[13px] text-[color:var(--ol-text-secondary)] outline-none"
      />
      <label className="mt-2 flex items-start gap-2 text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">
        <input
          type="checkbox"
          checked={evidenceApproved}
          onChange={(e) => onEvidenceApproved(e.target.checked)}
          className="mt-0.5 shrink-0"
        />
        <span>I approve this agent evidence for OathLock to record.</span>
      </label>
      {submitError && <p role="alert" className="mt-2 text-[12px] text-[color:var(--ol-danger)]">{submitError}</p>}
      {submitNote && <p className="mt-2 text-[12px] text-[color:var(--ol-accent-text)]">{submitNote}</p>}
      <button
        type="button"
        onClick={onSubmit}
        disabled={submitDisabled}
        className="mt-3 rounded-md bg-white/[0.055] px-3 py-1.5 text-[12px] font-medium text-zinc-200 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)] hover:bg-white/[0.1] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {submitBusy ? "Recording approved evidence" : "Record approved evidence"}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

function byLastSeen(a: WsRun, b: WsRun) { return new Date(b.last_seen_at).getTime() - new Date(a.last_seen_at).getTime(); }

function agentForRun(agents: AgentView[], run: WsRun): AgentView | null {
  return agents.find((agent) => agent.runs.some((candidate) => candidate.id === run.id))
    ?? agents.find((agent) => agent.key === run.agent_kind)
    ?? null;
}

function EvidenceList({ sessions }: { sessions: WsSession[] }) {
  if (sessions.length === 0)
    return (
      <p className="text-[13px] leading-relaxed text-[color:var(--ol-text-muted)]">
        No approved agent evidence recorded yet. Approved agent evidence appears here after it is recorded for a visible run.
      </p>
    );
  return (
    <div className="space-y-2">
      {sessions.map((s) => (
        <div key={s.id} className="ol-row p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="truncate text-sm text-[color:var(--ol-text-primary)]">{s.summary || "Session analyzed"}</div>
            {s.runId && <StatusLozenge tone="info">run {short(s.runId)}</StatusLozenge>}
          </div>
          <Meta className="mt-1.5">
            <span>source: {s.source_quality || "unknown"}</span>
            <span>{s.findings_count ?? 0} findings</span>
            <span>{(s.rules_generated ?? 0) > 0 ? `${s.rules_generated} rule rec.` : "no rule recommended"}</span>
          </Meta>
        </div>
      ))}
    </div>
  );
}

function NotConnected({ agentKey, setupCommand }: { agentKey: string; setupCommand: string }) {
  return (
    <div className="mt-3 rounded-lg border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-2)] p-3">
      <div className="text-sm font-medium text-[color:var(--ol-text-primary)]">Not connected</div>
      <p className="mt-1 text-[12px] text-[color:var(--ol-text-muted)]">Connect this agent to start collecting approved agent evidence.</p>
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

function CopyButton({ text, label, className, copiedLabel, children }: {
  text: string;
  label: string;
  className?: string;
  copiedLabel?: string;
  children?: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard unavailable */ }
      }}
      className={className ?? "shrink-0 rounded-md bg-[color:var(--ol-surface-2)] px-2 py-1 text-[11px] text-[color:var(--ol-text-secondary)] transition-colors hover:bg-[color:var(--ol-surface-3)]"}
    >
      {copied ? (copiedLabel ?? "Copied") : (children ?? "Copy")}
    </button>
  );
}

function Cmd({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-[color:var(--ol-surface-2)] px-1 py-0.5 font-mono text-[11px] text-[color:var(--ol-text-secondary)]">{children}</code>;
}
