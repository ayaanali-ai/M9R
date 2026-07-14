"use client";

import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import PromoteRuleButton from "@/components/product/PromoteRuleButton";
import ProductConfirmDialog from "@/components/product/ProductConfirmDialog";
import RunPassportDocument from "@/components/product/RunPassportDocument";
import WatchfloorOps from "@/components/product/WatchfloorOps";
import { AgentMark, Button, StatusLozenge, Meta, type LozengeTone } from "@/components/product/WorkspaceUI";
import {
  deriveRunDisplayState,
  selectCurrentRun,
  type AgentView,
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
import { runPassportHref, watchfloorHref } from "@/lib/run-navigation";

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
const LIVE_REFRESH_INTERVAL_MS = 5_000;
const IDLE_REFRESH_INTERVAL_MS = 30_000;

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

/** Adapts dashboard records to the one shared run-state classifier. */
function workspaceRunState(run: WsRun, agent: AgentView | null, passport: RunPassport | null, isCurrentRun: boolean) {
  return deriveRunDisplayState({
    run,
    evidence: {
      sessionId: passport?.latest_session_id ?? run.latest_session_id,
      approved: passport?.evidence.human_review_present === true,
    },
    passport: { status: passport?.passport_status ?? null },
    review: { decision: passport?.human_review.decision ?? null },
    connection: { status: agent?.connectionStatus ?? "unavailable" },
    isCurrentRun,
  });
}

export default function AgentWorkspaceClient({
  agents,
  activeRules,
  approvalRules,
  approvalCenter,
  passports,
  residentActivity,
  adoptionDecisions,
  residentAuthorizations,
}: {
  agents: AgentView[];
  activeRules: WsRule[];
  approvalRules: WsRule[];
  approvalCenter: AgentApprovalCenter;
  passports: RunPassport[];
  residentActivity: Array<{ id: string; connection_id: string; provider: string; lease_expires_at: string | null; last_seen_at: string | null; revoked_at: string | null }>;
  adoptionDecisions: Array<{ id: string; run_id: string; launch_grant_id: string; decision: string; rationale: string | null; plan_effect: string | null; created_at: string }>;
  residentAuthorizations: Array<{ id: string; resident_instance_id: string; repository_binding_id: string; approval_policy: string; revoked_at: string | null }>;
}) {
  // Agent selection is URL state (?agent=) so the sidebar picker, the floor
  // dock, and shared links are one system (see DESIGN.md).
  const searchParams = useSearchParams();
  const rawAgent = (searchParams.get("agent") ?? "all").trim().toLowerCase();
  const selected: Selected = agents.some((agent) => agent.key === rawAgent)
    ? (rawAgent as Selected)
    : "all";
  const [focusedPassportRunId, setFocusedPassportRunId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ runId: string; zone: RunZone; nonce: number } | null>(null);
  const [approvalDrawerOpen, setApprovalDrawerOpen] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(() => {
    const requestedRun = searchParams.get("run")?.trim();
    if (requestedRun && agents.some((agent) => agent.runs.some((run) => run.id === requestedRun))) {
      return requestedRun;
    }
    const initialRuns = agents.flatMap((agent) => agent.runs).sort(byLastSeen);
    return initialRuns[0]?.id ?? null;
  });
  const router = useRouter();
  const pendingDecisions = approvalCenter.counts.total;
  const prevPendingRef = useRef(pendingDecisions);
  const [, setClock] = useState(0);
  const hasLiveRun = agents.some((agent) =>
    selectCurrentRun(agent.runs, { agentConnected: agent.connected }) !== null,
  );

  // Liveness: the floor refreshes itself while visible, keeps relative times
  // ticking, badges the tab title, and (opt-in) notifies on new decisions.
  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const id = window.setInterval(() => {
      refreshWhenVisible();
    }, hasLiveRun ? LIVE_REFRESH_INTERVAL_MS : IDLE_REFRESH_INTERVAL_MS);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener("focus", refreshWhenVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener("focus", refreshWhenVisible);
    };
  }, [hasLiveRun, router]);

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
  // Every agent's live run counts as "current" for strip-bay placement.
  const currentRunIds = useMemo(() => new Set(
    agents
      .map((agent) => selectCurrentRun(agent.runs, { agentConnected: agent.connected })?.id)
      .filter((id): id is string => Boolean(id)),
  ), [agents]);
  const newestVisibleRunId = visibleRuns[0]?.id ?? null;
  const previousNewestRunIdRef = useRef(newestVisibleRunId);
  useEffect(() => {
    const previousNewestRunId = previousNewestRunIdRef.current;
    previousNewestRunIdRef.current = newestVisibleRunId;
    if (
      newestVisibleRunId &&
      newestVisibleRunId !== previousNewestRunId &&
      currentRunIds.has(newestVisibleRunId)
    ) {
      setSelectedRunId(newestVisibleRunId);
      const owner = agentForRun(agents, visibleRuns[0]);
      router.replace(watchfloorHref(owner?.key ?? selected, newestVisibleRunId), { scroll: false });
    }
  }, [agents, currentRunIds, newestVisibleRunId, router, selected, visibleRuns]);
  const passportsByRunId = useMemo(() => new Map(passports.map((p) => [p.run_id, p])), [passports]);
  // The Run Ledger is the RECORDED bay: reviewed/closed runs plus stale ones —
  // anything no longer on the active floor. History stays quiet.
  const runStateFor = (run: WsRun) =>
    workspaceRunState(run, agentForRun(agents, run), passportsByRunId.get(run.id) ?? null, currentRunIds.has(run.id));
  const isArchived = (state: ReturnType<typeof workspaceRunState>) =>
    state.stage === "record" || state.label === "Stale";
  const recordedRuns = visibleRuns.filter((run) => isArchived(runStateFor(run)));
  const floorRuns = visibleRuns.filter((run) => !isArchived(runStateFor(run)));
  function selectAgent(next: Selected) {
    const nextRuns = next === "all"
      ? allRuns
      : agents.find((agent) => agent.key === next)?.runs ?? [];
    const nextRunId = nextRuns[0]?.id ?? null;
    router.replace(watchfloorHref(next, nextRunId), { scroll: false });
    setSelectedRunId(nextRunId);
  }

  // The drill: a spotlight walkthrough of one full loop, on the real UI.
  // Offered when there is anything on the floor; replayable from the strip.
  const [drillOpen, setDrillOpen] = useState(false);

  // Operator keys: j/k walk the ledger, Enter opens the record, a opens the
  // Approval Center, r focuses the review block (decisions stay deliberate
  // clicks — no single-key review recording), ? shows the map.
  const [keyMapOpen, setKeyMapOpen] = useState(false);
  const focusNonceRef = useRef(0);
  const keyStateRef = useRef({ runs: visibleRuns, selectedRunId: resolvedSelectedRunId, drawerOpen: approvalDrawerOpen });

  useEffect(() => {
    keyStateRef.current = { runs: visibleRuns, selectedRunId: resolvedSelectedRunId, drawerOpen: approvalDrawerOpen };
  }, [visibleRuns, resolvedSelectedRunId, approvalDrawerOpen]);

  /** Select a run and visibly focus one zone — passport, evidence, or review. */
  function focusRun(runId: string, zone: RunZone) {
    const run = allRuns.find((candidate) => candidate.id === runId);
    const owner = run ? agentForRun(agents, run) : selectedAgent;
    focusNonceRef.current += 1;
    router.replace(watchfloorHref(owner?.key ?? selected, runId), { scroll: false });
    setSelectedRunId(runId);
    setFocusRequest({ runId, zone, nonce: focusNonceRef.current });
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

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const { runs, selectedRunId: current, drawerOpen } = keyStateRef.current;
      if (event.key === "?" ) {
        setKeyMapOpen((open) => !open);
        return;
      }
      if (event.key === "Escape") {
        setKeyMapOpen(false);
        return;
      }
      if (drawerOpen) return;
      if (event.key === "a") {
        setApprovalDrawerOpen(true);
      } else if (event.key === "j" || event.key === "k") {
        if (runs.length === 0) return;
        const index = Math.max(0, runs.findIndex((run) => run.id === current));
        const next = runs[Math.min(runs.length - 1, Math.max(0, index + (event.key === "j" ? 1 : -1)))];
        if (next) setSelectedRunId(next.id);
      } else if (event.key === "Enter" && current) {
        const run = runs.find((candidate) => candidate.id === current);
        const owner = run ? agentForRun(agents, run) : selectedAgent;
        router.push(runPassportHref(current, owner?.key));
      } else if (event.key === "r" && current) {
        focusRun(current, "review");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // The key handler intentionally reads the current focus helper through this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents, router, selectedAgent]);

  return (
    <div className="wf-board mt-2">
      {/* Agent selection lives in the sidebar (?agent= URL state); a compact
          mobile rail keeps it reachable when the sidebar is off-screen. */}
      <MobileAgentRail agents={agents} selected={selected} onSelect={selectAgent} />

      <div className="wf-main min-w-0">
        <ControlStrip
          agent={selectedAgent}
          activeRules={visibleActiveRules}
          pendingDecisions={approvalCenter.counts.total}
          onOpenDecisions={() => setApprovalDrawerOpen(true)}
        />

        <WatchfloorOps
          agents={agents}
          pendingDecisions={approvalCenter.counts.total}
          selectedKey={selected}
          onSelectAgent={(key) => selectAgent(key as Selected)}
          residentActivity={residentActivity}
          adoptionDecisions={adoptionDecisions}
          residentAuthorizations={residentAuthorizations}
        />

        {selectedAgent && !selectedAgent.connected && (
          <ConnectCeremony agent={selectedAgent} />
        )}

        {selectedAgent?.connected && selectedAgent.connectionId && (
          <AssignmentPanel key={`assignment-${selectedAgent.connectionId}`} agent={selectedAgent} />
        )}

        <StripBoard
          runs={floorRuns}
          agents={agents}
          passports={passports}
          currentRunIds={currentRunIds}
          selectedRunId={resolvedSelectedRunId}
          onSelect={(runId) => focusRun(runId, "passport")}
        />

        <div className="wf-workspace-grid mt-4">
          <section className="wf-section-activity min-w-0" aria-label="Run detail">
            <div className="wf-zone-label">Run Detail</div>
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
          </section>

          <aside className="wf-section-record min-w-0">
            <div className="wf-zone-label">Review Record</div>
            <RunPassportDocument
              runId={selectedRun?.id ?? null}
              taskTitle={selectedRun?.task_title ?? null}
              agentLabel={selectedRunAgent?.label ?? selectedRun?.agent_kind ?? "Agent"}
              passport={selectedPassport}
              displayState={selectedRun ? workspaceRunState(selectedRun, selectedRunAgent, selectedPassport, Boolean(currentRun && selectedRun.id === currentRun.id)) : null}
              rulesLoadedFallback={selectedRunAgent?.activeRulesCount ?? visibleActiveRules.length}
              variant="panel"
              highlighted={Boolean(focusedPassportRunId && selectedRun?.id === focusedPassportRunId)}
              detailHref={selectedRun ? runPassportHref(selectedRun.id, selectedRunAgent?.key) : undefined}
              onOpenEvidence={selectedRun ? () => focusRun(selectedRun.id, "evidence") : undefined}
            />
          </aside>

          <div className="wf-section-history">
            <RunLedgerPanel
              runs={recordedRuns}
              agents={agents}
              passports={passports}
              currentRunId={currentRun?.id ?? null}
              selectedRunId={resolvedSelectedRunId}
              onOpenRun={focusRun}
              emptyHint={selectedAgent ? "No recorded runs for this agent yet." : "No recorded runs yet."}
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
          runs={allRuns}
          residentActivity={residentActivity}
          onOpenRun={focusRun}
          onClose={() => setApprovalDrawerOpen(false)}
        />
      )}

      {keyMapOpen && <KeyMap onClose={() => setKeyMapOpen(false)} />}
      {drillOpen && <WatchfloorDrill onDone={() => setDrillOpen(false)} />}

      {visibleRuns.length > 0 && !drillOpen && (
        <button type="button" className="wf-drill-launch wf-micro" onClick={() => setDrillOpen(true)}>
          Run the drill
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The drill — learn by doing, on the real UI. A spotlight walks the operator
// through one full loop: strip → passport → Approval Center → rules. Every
// step advances on a real click of the real control; skippable at any time.
// ---------------------------------------------------------------------------

const DRILL_STEPS: Array<{ selector: string; title: string; body: string }> = [
  {
    selector: ".wf-strip",
    title: "The floor",
    body: "Every run is a strip sitting in the bay that matches its real state — Working, Evidence, or Decision. Click a strip to select it.",
  },
  {
    selector: "#wf-passport",
    title: "The Run Passport",
    body: "The record forming for that run: rules loaded, agent evidence, verification, and the human decision. Click the sheet to continue.",
  },
  {
    selector: ".wf-decisions-btn",
    title: "The Decision bay",
    body: "Strips in Decision are waiting on you. Open the Approval Center — every waiting human decision lives there.",
  },
  {
    selector: '[aria-labelledby="approval-center-heading"]',
    title: "Human decisions",
    body: "Mark reviewed, Needs follow-up, and Not accepted are real recorded actions — each one becomes part of the review record. Click anywhere in the drawer to continue.",
  },
  {
    selector: ".wf-rules-popover",
    title: "Operating memory",
    body: "Rules loaded is what the agent was bound by. Reviewed runs earn new rules — the loop compounds. That's the whole ritual.",
  },
];

function WatchfloorDrill({ onDone }: { onDone: () => void }) {
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = DRILL_STEPS[stepIndex];

  useEffect(() => {
    function measure() {
      const el = document.querySelector(step.selector);
      setRect(el ? el.getBoundingClientRect() : null);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    measure();
    const id = window.setInterval(measure, 400);
    window.addEventListener("resize", measure);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("resize", measure);
    };
  }, [step.selector]);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest(step.selector)) {
        window.setTimeout(() => {
          setStepIndex((index) => {
            if (index + 1 >= DRILL_STEPS.length) {
              onDone();
              return index;
            }
            return index + 1;
          });
        }, 250);
      }
    }
    window.addEventListener("click", onClick, true);
    return () => window.removeEventListener("click", onClick, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.selector]);

  return (
    <div className="wf-drill" aria-live="polite">
      {rect && (
        <div
          className="wf-drill-spotlight"
          style={{ top: rect.top - 6, left: rect.left - 6, width: rect.width + 12, height: rect.height + 12 }}
          aria-hidden
        />
      )}
      <div className="wf-drill-card" role="dialog" aria-label="Watchfloor drill">
        <div className="wf-micro text-[color:var(--ol-text-faint)]">
          Drill · step {stepIndex + 1} of {DRILL_STEPS.length}
        </div>
        <div className="wf-drill-title">{step.title}</div>
        <p className="wf-drill-body">{step.body}</p>
        <div className="mt-2 flex items-center justify-between gap-2">
          <button type="button" className="text-[11px] text-[color:var(--ol-text-faint)] hover:text-[color:var(--ol-text-primary)]" onClick={onDone}>
            Exit drill
          </button>
          <button
            type="button"
            className="text-[11px] font-medium text-[color:var(--ol-text-secondary)] hover:text-[color:var(--ol-text-primary)]"
            onClick={() => (stepIndex + 1 >= DRILL_STEPS.length ? onDone() : setStepIndex(stepIndex + 1))}
          >
            {stepIndex + 1 >= DRILL_STEPS.length ? "Finish" : "Skip step →"}
          </button>
        </div>
      </div>
    </div>
  );
}

function KeyMap({ onClose }: { onClose: () => void }) {
  const keys: Array<[string, string]> = [
    ["j / k", "Next / previous run"],
    ["Enter", "Open the selected Run Passport"],
    ["r", "Focus the review decision block"],
    ["a", "Open the Approval Center"],
    ["?", "Toggle this map"],
  ];
  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-end p-4" role="dialog" aria-label="Keyboard map">
      <button type="button" className="absolute inset-0" aria-label="Close keyboard map" onClick={onClose} />
      <div className="relative w-72 rounded-lg border border-[color:var(--ol-border-strong)] bg-[#0b0b0d] p-4 shadow-2xl">
        <div className="wf-micro text-[color:var(--ol-text-faint)]">Operator keys</div>
        <dl className="mt-2 space-y-1.5">
          {keys.map(([key, action]) => (
            <div key={key} className="flex items-center justify-between gap-3">
              <dt className="ol-mono rounded border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] px-1.5 py-0.5 text-[11px] text-[color:var(--ol-text-secondary)]">{key}</dt>
              <dd className="text-[12px] text-[color:var(--ol-text-muted)]">{action}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Agent dock — vertical on desktop, horizontal rail on smaller screens.
// ---------------------------------------------------------------------------

function MobileAgentRail({
  agents,
  selected,
  onSelect,
}: {
  agents: AgentView[];
  selected: Selected;
  onSelect: (next: Selected) => void;
}) {
  const entries: Array<[string, string]> = [["all", "All agents"], ...agents.map((agent) => [agent.key, agent.label] as [string, string])];
  return (
    <nav
      aria-label="Agent filters"
      className="flex gap-1.5 overflow-x-auto pb-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden lg:hidden"
    >
      {entries.map(([key, label]) => (
        <button
          key={key}
          type="button"
          onClick={() => onSelect(key as Selected)}
          aria-pressed={selected === key}
          className="wf-micro flex flex-none items-center gap-1.5 rounded border px-2 py-1.5 text-[color:var(--ol-text-muted)] aria-pressed:text-[color:var(--ol-text-primary)]"
          style={{ borderColor: selected === key ? "var(--ol-border-default)" : "var(--ol-border-subtle)" }}
        >
          <AgentMark agentKey={key} size={15} />
          {label}
        </button>
      ))}
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Connect ceremony — the guided first run. Every step is derived from real
// server state and lights as init progresses; nothing is faked.
// ---------------------------------------------------------------------------

function ConnectCeremony({ agent }: { agent: AgentView }) {
  // Step truth: 1–2 are done when a connection row exists (approval is what
  // creates it); 3 when the connection has been seen (the agent checked in).
  const approved = agent.connected;
  const seen = approved && Boolean(agent.lastSeenAt);
  const steps: Array<{ label: string; state: "done" | "active" | "pending"; detail: string }> = [
    {
      label: "Run the connect command",
      state: approved ? "done" : "active",
      detail: approved ? "Connection registered." : "Run this in the repo the agent works in.",
    },
    {
      label: "Approve in the browser",
      state: approved ? "done" : "pending",
      detail: approved
        ? "Approved. The automatic OathLock workflow was installed in the repo instructions."
        : "The connect command opens a claim page — a human approves it there.",
    },
    {
      label: "Agent verified on the floor",
      state: seen ? "done" : approved ? "active" : "pending",
      detail: seen
        ? `Seen ${rel(agent.lastSeenAt)}. Give the agent a normal task — the floor takes over.`
        : "Waiting for the agent's first check-in. This lights the moment it loads rules.",
    },
  ];

  return (
    <section className="wf-ceremony mt-4" aria-label="Connect this agent">
      <div className="wf-micro text-[color:var(--ol-text-faint)]">Bring {agent.label} onto the floor</div>
      <ol className="mt-3">
        {steps.map((step, index) => (
          <li key={step.label} className={`wf-ceremony-step wf-ceremony-step--${step.state}`}>
            <span className="wf-ceremony-marker" aria-hidden>{step.state === "done" ? "✓" : index + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="wf-ceremony-label">{step.label}</div>
              <p className="wf-ceremony-detail">{step.detail}</p>
              {index === 0 && !approved && (
                <div className="mt-2 flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded border border-[color:var(--ol-border-subtle)] bg-black/40 px-2.5 py-1.5 font-mono text-[12px] text-[color:var(--ol-text-secondary)]">
                    {agent.setupCommand}
                  </code>
                  <CopyButton text={agent.setupCommand} label={`Copy ${agent.key} setup command`} />
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
      <p className="wf-micro mt-3 text-[color:var(--ol-text-faint)]">
        This page refreshes itself — steps light as they complete. Nothing connects until a human approves.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Control strip — identity, rules loaded, revocation, and the decisions inbox.
// ---------------------------------------------------------------------------

function ControlStrip({
  agent,
  activeRules,
  pendingDecisions,
  onOpenDecisions,
}: {
  agent: AgentView | null;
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
          <span className="wf-micro text-[color:var(--ol-text-faint)]">All agents</span>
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

// ---------------------------------------------------------------------------
// Strip board — the floor itself. Each run is a strip sitting in the bay that
// matches its real state; strips advance as the state machine advances. The
// DECISION bay is the human's queue; the RECORDED bay is the Run Ledger below.
// ---------------------------------------------------------------------------

/**
 * FLIP strip advance — when a run crosses a trust boundary (Working → Evidence
 * → Decision) the strip physically travels to its new bay instead of teleporting.
 * Positions are recorded per run id across renders (server refreshes included —
 * run.id is the stable key); on re-parent, WAAPI plays the inverted delta.
 * Skipped under prefers-reduced-motion.
 */
const stripRects = new Map<string, DOMRect>();

function flipStrip(runId: string, el: HTMLElement | null) {
  if (!el) return;
  const prev = stripRects.get(runId);
  const next = el.getBoundingClientRect();
  stripRects.set(runId, next);
  if (!prev) return;
  const dx = prev.left - next.left;
  const dy = prev.top - next.top;
  if ((Math.abs(dx) < 1 && Math.abs(dy) < 1) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  el.animate(
    [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
    { duration: 220, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
  );
}

const STRIP_BAYS: Array<{ id: "working" | "evidence" | "approval"; label: string }> = [
  { id: "working", label: "Working" },
  { id: "evidence", label: "Evidence" },
  { id: "approval", label: "Decision" },
];

function StripBoard({
  runs,
  agents,
  passports,
  currentRunIds,
  selectedRunId,
  onSelect,
}: {
  runs: WsRun[];
  agents: AgentView[];
  passports: RunPassport[];
  currentRunIds: Set<string>;
  selectedRunId: string | null;
  onSelect: (runId: string) => void;
}) {
  const passportsByRunId = new Map(passports.map((passport) => [passport.run_id, passport]));
  const staged = runs.map((run) => {
    const owner = agentForRun(agents, run);
    return {
      run,
      owner,
      state: workspaceRunState(run, owner, passportsByRunId.get(run.id) ?? null, currentRunIds.has(run.id)),
    };
  });

  return (
    <section className="wf-lanes mt-4" aria-label="Agent Activity">
      {STRIP_BAYS.map((bay) => {
        const strips = staged.filter((item) => item.state.stage === bay.id);
        const attention = bay.id === "approval" && strips.length > 0;
        const live = bay.id === "working" && strips.length > 0;
        return (
          <div key={bay.id} className="wf-bay" data-bay={bay.id} data-attention={attention} data-live={live}>
            <div className="wf-bay-head">
              <span
                className={`wf-micro ${attention ? "wf-zone-label--attention" : live ? "wf-zone-label--live" : "text-[color:var(--ol-text-faint)]"}`}
              >
                {live && <span className="bs-pulse" aria-hidden />}
                {bay.label}
                <span className="ol-num ml-2">{strips.length}</span>
              </span>
            </div>
            {strips.length === 0 ? (
              <p className="wf-bay-empty ol-mono" aria-hidden>—</p>
            ) : (
              <div className="wf-bay-strips">
                {strips.map(({ run, owner, state }) => (
                  <button
                    key={run.id}
                    ref={(el) => flipStrip(run.id, el)}
                    type="button"
                    className="wf-strip"
                    data-selected={run.id === selectedRunId}
                    onClick={() => onSelect(run.id)}
                  >
                    <AgentMark agentKey={owner?.key ?? run.agent_kind ?? "other"} size={18} />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-[color:var(--ol-text-primary)]">
                      {bay.id === "working" && <span className="bs-pulse" aria-hidden />}
                      {run.task_title || "Run"}
                    </span>
                    <span className="ol-mono shrink-0 text-[10px] text-[color:var(--ol-text-faint)]">
                      {owner?.label ?? run.agent_kind ?? "agent"} · {rel(run.last_seen_at)} · {short(run.id)}
                      {bay.id === "working" && (
                        <>
                          {" · "}
                          <ElapsedTimer since={run.started_at ?? run.last_seen_at} />
                        </>
                      )}
                    </span>
                    <StatusLozenge tone={bay.id === "working" ? "ok" : bay.id === "approval" || state.tone === "danger" ? state.tone : "neutral"}>
                      {state.label}
                    </StatusLozenge>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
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

const PIPELINE_STAGES = [
  { id: "working", label: "Working" },
  { id: "evidence", label: "Evidence" },
  { id: "approval", label: "Approval" },
  { id: "record", label: "Record" },
];

function Pipeline({ stage, tone }: { stage: (typeof PIPELINE_STAGES)[number]["id"]; tone: LozengeTone }) {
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
  const [handoffOpen, setHandoffOpen] = useState(false);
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

  const state = workspaceRunState(run, agent, passport, isCurrentRun);
  const live = state.state === "working";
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

      <Pipeline stage={state.stage} tone={state.tone} />

      {live && (
        <div className="bs-term mt-3" aria-label="Live agent phase">
          <span className="bs-term-spin" aria-hidden />
          <span className="min-w-0 truncate">
            phase: {run.current_phase || "working"}
            <span className="bs-term-cursor" aria-hidden />
          </span>
          <span className="ml-auto shrink-0" style={{ color: "var(--bs-t3)" }}>
            seen {rel(run.last_seen_at)}
          </span>
        </div>
      )}

      <p className="mt-3 max-w-xl text-[13px] leading-relaxed text-[color:var(--ol-text-secondary)]">{activity}</p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <HeroPrimaryAction
          run={run}
          agent={agent}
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

      <div className="wf-fold mt-3">
        <button type="button" className="wf-fold-summary w-full text-left" onClick={() => setHandoffOpen(true)}>
          Controlled handoff packet
        </button>
      </div>

      {handoffOpen && (
        <HandoffDialog handoff={handoff} onViewPassport={() => onFocusRun(run.id, "passport")} onClose={() => setHandoffOpen(false)} />
      )}
    </div>
  );
}

function HandoffDialog({
  handoff,
  onViewPassport,
  onClose,
}: {
  handoff: RunHandoff;
  onViewPassport: () => void;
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
    <div className="wf-handoff-overlay" role="dialog" aria-modal="true" aria-label="Controlled handoff packet">
      <button type="button" className="wf-handoff-scrim" aria-label="Close controlled handoff packet" onClick={onClose} />
      <div className="wf-handoff-dialog">
        <button type="button" className="wf-handoff-close" aria-label="Close" onClick={onClose}>
          <svg viewBox="0 0 14 14" fill="none" aria-hidden>
            <path d="M2 2l10 10M12 2 2 12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </button>
        <ControlledRunHandoffPanel handoff={handoff} onViewPassport={() => { onViewPassport(); onClose(); }} />
      </div>
    </div>
  );
}

function HeroPrimaryAction({
  run,
  agent,
  state,
  evidenceDone,
  decisionDone,
  approval,
  onApproveEvidence,
  onRecordDecision,
}: {
  run: WsRun;
  agent: AgentView | null;
  state: string;
  evidenceDone: boolean;
  decisionDone: boolean;
  approval: ApprovalItem | null;
  onApproveEvidence: () => void;
  onRecordDecision: () => void;
}) {
  if (decisionDone || state === "Revoked") {
    return (
      <Link href={runPassportHref(run.id, agent?.key)} className="wf-cta wf-cta--quiet">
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

function AssignmentPanel({ agent }: { agent: AgentView }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [task, setTask] = useState("");
  const [scope, setScope] = useState("");
  const [prohibitedScope, setProhibitedScope] = useState("");
  const [durationMinutes, setDurationMinutes] = useState("60");
  const [tokenBudget, setTokenBudget] = useState("50000");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function createAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!agent.connectionId || !agent.repoHint || !task.trim() || !scope.trim() || busy) return;
    const minutes = Number(durationMinutes);
    const tokens = Number(tokenBudget);
    if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440 || !Number.isSafeInteger(tokens) || tokens < 1 || tokens > 1_000_000) {
      setError("Duration must be 1–1440 minutes and estimated tokens 1–1,000,000.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const expiresAt = new Date(Date.now() + Math.min(minutes * 2, 1440) * 60_000).toISOString();
      const res = await fetch("/api/assignments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          target_connection_id: agent.connectionId,
          repository: agent.repoHint,
          task: task.trim(),
          scope: scope.split(",").map((item) => item.trim()).filter(Boolean),
          prohibitedScope: prohibitedScope.split(",").map((item) => item.trim()).filter(Boolean),
          maxDurationMs: minutes * 60_000,
          maxEstimatedTokens: tokens,
          approvalPolicy: "human_before_start",
          evidenceRequired: true,
          expiresAt,
        }),
      });
      const json = await res.json().catch(() => ({})) as { assignment?: { id?: string }; error?: string };
      if (!res.ok) throw new Error(json.error || "Assignment could not be created.");
      setMessage(`Assignment ${json.assignment?.id ? short(json.assignment.id) : "created"} is waiting for ${agent.label} to accept.`);
      setTask("");
      setScope("");
      setProhibitedScope("");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Assignment could not be created.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="wf-fold mt-3" aria-label="Bounded assignment">
      <button type="button" className="wf-fold-summary w-full text-left" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        Assign bounded work to {agent.label}
      </button>
      {open && (
        <form onSubmit={createAssignment} className="mt-3 grid gap-2 px-3 pb-3">
          <p className="text-xs text-[color:var(--ol-text-muted)]">The agent must explicitly accept. Completion requires a run and reviewed evidence record.</p>
          <label className="grid gap-1 text-xs">Task<textarea value={task} onChange={(event) => setTask(event.target.value)} maxLength={500} required className="wf-textarea" /></label>
          <label className="grid gap-1 text-xs">Allowed paths or areas, comma separated<input value={scope} onChange={(event) => setScope(event.target.value)} required className="wf-input" /></label>
          <label className="grid gap-1 text-xs">Prohibited paths or areas, comma separated<input value={prohibitedScope} onChange={(event) => setProhibitedScope(event.target.value)} className="wf-input" /></label>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-xs">Maximum minutes<input type="number" min="1" max="1440" value={durationMinutes} onChange={(event) => setDurationMinutes(event.target.value)} className="wf-input" /></label>
            <label className="grid gap-1 text-xs">Agent-reported estimated-token budget<input type="number" min="1" max="1000000" value={tokenBudget} onChange={(event) => setTokenBudget(event.target.value)} className="wf-input" /></label>
          </div>
          <div className="flex items-center gap-2"><Button type="submit" size="sm" disabled={busy || !task.trim() || !scope.trim()}>{busy ? "Assigning…" : "Create assignment"}</Button><Meta>Human approval before start · evidence required · provider token enforcement unknown</Meta></div>
          {message && <p role="status" className="text-xs text-[color:var(--ol-success)]">{message}</p>}
          {error && <p role="alert" className="text-xs text-[color:var(--ol-danger)]">{error}</p>}
        </form>
      )}
    </section>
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
  const passportsByRunId = new Map(passports.map((passport) => [passport.run_id, passport]));
  const stateFor = (run: WsRun) =>
    workspaceRunState(run, agentForRun(agents, run), passportsByRunId.get(run.id) ?? null, run.id === currentRunId);
  const [stateFilter, setStateFilter] = useState<string>("all");
  const availableStates = [...new Map(runs.map((run) => stateFor(run)).map((state) => [state.label, state])).values()];
  const filteredRuns = stateFilter === "all" ? runs : runs.filter((run) => stateFor(run).label === stateFilter);
  const displayedRuns = showAllRuns ? filteredRuns : filteredRuns.slice(0, RUN_LEDGER_LIMIT);

  return (
    <section className="mt-5" aria-label="Run Ledger">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <div className="wf-zone-label">History</div>
          <h2 className="mt-0.5 text-[16px] font-semibold text-[color:var(--ol-text-primary)]">Run Ledger</h2>
          <p className="mt-0.5 text-[12px] text-[color:var(--ol-text-muted)]">Historical record of agent runs.</p>
        </div>
        <span className="ol-mono text-[11px] text-[color:var(--ol-text-faint)]">{filteredRuns.length}{stateFilter !== "all" ? ` of ${runs.length}` : ""}</span>
      </div>
      {availableStates.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Run state filters">
          <button
            type="button"
            aria-pressed={stateFilter === "all"}
            onClick={() => { setStateFilter("all"); setShowAllRuns(false); }}
            className="rounded border border-[color:var(--ol-border-subtle)] px-2 py-1 text-[11px] font-medium text-[color:var(--ol-text-muted)] transition-colors aria-pressed:border-[color:var(--ol-border-default)] aria-pressed:bg-[color:var(--ol-surface-2)] aria-pressed:text-[color:var(--ol-text-primary)]"
          >
            All
          </button>
          {availableStates.map((state) => (
            <button
              key={state.label}
              type="button"
              aria-pressed={stateFilter === state.label}
              onClick={() => { setStateFilter(state.label); setShowAllRuns(false); }}
              className="rounded border border-[color:var(--ol-border-subtle)] px-2 py-1 text-[11px] font-medium text-[color:var(--ol-text-muted)] transition-colors aria-pressed:border-[color:var(--ol-border-default)] aria-pressed:bg-[color:var(--ol-surface-2)] aria-pressed:text-[color:var(--ol-text-primary)]"
            >
              {state.label}
            </button>
          ))}
        </div>
      )}
      {displayedRuns.length === 0 ? (
        <p className="mt-3 text-[13px] text-[color:var(--ol-text-muted)]">
          {runs.length === 0 ? emptyHint : `No runs in state "${stateFilter}".`}
        </p>
      ) : (
        <div className="wf-ledger mt-3" role="table" aria-label="Run Ledger records">
          <div className="wf-ledger-head ol-mono" role="row" aria-hidden>
            <span />
            <span>Task</span>
            <span>Agent</span>
            <span>Age</span>
            <span>Run</span>
            <span>State</span>
            <span />
          </div>
          {displayedRuns.map((run) => {
            const owner = agentForRun(agents, run);
            const state = workspaceRunState(run, owner, passportsByRunId.get(run.id) ?? null, run.id === currentRunId);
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
                <StatusLozenge tone={stateTone}>
                  {state.label}
                </StatusLozenge>
                <Link
                  href={runPassportHref(run.id, owner?.key)}
                  className="justify-self-end rounded border border-[color:var(--ol-border-subtle)] px-2 py-0.5 text-[11px] font-medium text-[color:var(--ol-accent-text)] hover:border-[color:var(--ol-border-default)]"
                >
                  Open
                </Link>
              </div>
            );
          })}
        </div>
      )}
      {filteredRuns.length > RUN_LEDGER_LIMIT && (
        <button
          type="button"
          onClick={() => setShowAllRuns((value) => !value)}
          className="mt-3 text-[12px] font-medium text-[color:var(--ol-text-secondary)] hover:text-[color:var(--ol-text-primary)]"
        >
          {showAllRuns ? "Show fewer runs" : `Show more runs (${filteredRuns.length - RUN_LEDGER_LIMIT})`}
        </button>
      )}
    </section>
  );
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
  runs,
  residentActivity,
  onOpenRun,
  onClose,
}: {
  center: AgentApprovalCenter;
  approvals: ApprovalItem[];
  selected: Selected;
  agents: AgentView[];
  approvalRules: WsRule[];
  passports: RunPassport[];
  runs: WsRun[];
  residentActivity: Array<{ id: string; connection_id: string; provider: string; lease_expires_at: string | null; last_seen_at: string | null; revoked_at: string | null }>;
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
          runs={runs}
          residentActivity={residentActivity}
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
  runs,
  residentActivity,
  onOpenRun,
}: {
  center: AgentApprovalCenter;
  approvals: ApprovalItem[];
  selected: Selected;
  agents: AgentView[];
  approvalRules: WsRule[];
  passports: RunPassport[];
  runs: WsRun[];
  residentActivity: Array<{ id: string; connection_id: string; provider: string; lease_expires_at: string | null; last_seen_at: string | null; revoked_at: string | null }>;
  onOpenRun: (runId: string, zone: RunZone) => void;
}) {
  const router = useRouter();
  const [now] = useState(() => Date.now());
  // "0 live residents" already exists on the ops floor, but a queued instruction
  // gives no hint that nothing will act on it. Same liveness rule as
  // WatchfloorOps: not revoked, lease not expired.
  const liveResidentConnectionIds = new Set(
    residentActivity
      .filter((resident) => !resident.revoked_at && Date.parse(resident.lease_expires_at ?? "") > now)
      .map((resident) => resident.connection_id),
  );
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
  const isEvidenceType = (approval: ApprovalItem) => approval.type === "evidence" || approval.type === "passport";
  const evidenceGrouped = new Map<AgentKindKey, ApprovalItem[]>();
  const otherGrouped = new Map<AgentKindKey, ApprovalItem[]>();
  for (const approval of shownApprovals) {
    const bucket = isEvidenceType(approval) ? evidenceGrouped : otherGrouped;
    const group = bucket.get(approval.agent_id) ?? [];
    group.push(approval);
    bucket.set(approval.agent_id, group);
  }

  const rulesById = new Map(approvalRules.map((rule) => [rule.id, rule]));
  const passportsByRunId = new Map(passports.map((passport) => [passport.run_id, passport]));
  const runsById = new Map(runs.map((run) => [run.id, run]));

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

  function renderAgentGroup(agentKey: AgentKindKey, items: ApprovalItem[]) {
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
            const linkedRun = approval.run_id ? runsById.get(approval.run_id) : undefined;
            const runState = linkedRun
              ? workspaceRunState(linkedRun, agentForRun(agents, linkedRun), passport ?? null, false)
              : null;
            return (
              <div key={approval.approval_id} className="px-3.5 py-2.5">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusLozenge tone={runState?.tone ?? approvalTone(approval)}>
                        {runState?.label ?? approval.status.replaceAll("_", " ")}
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
                    {approval.type === "instruction" && !(agent?.connectionId && liveResidentConnectionIds.has(agent.connectionId)) && (
                      <p className="mt-1 text-[11px] text-[color:var(--ol-warn)]">
                        No resident is listening — nothing will happen until one connects.
                      </p>
                    )}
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
          <div className="wf-no-scrollbar min-h-0 flex-1 overflow-y-auto" aria-live="polite" aria-relevant="additions removals" role="log">
            {evidenceGrouped.size > 0 && (
              <div>
                <div className="wf-zone-label px-3.5 pt-2.5">Evidence &amp; Passport Review</div>
                {[...evidenceGrouped.entries()].map(([agentKey, items]) => renderAgentGroup(agentKey, items))}
              </div>
            )}
            {otherGrouped.size > 0 && (
              <div>
                <div className="wf-zone-label px-3.5 pt-2.5">Rules &amp; Instructions</div>
                {[...otherGrouped.entries()].map(([agentKey, items]) => renderAgentGroup(agentKey, items))}
              </div>
            )}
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
          <div className="text-[13px] font-semibold text-[color:var(--ol-text-primary)]">Run Handoff</div>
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
