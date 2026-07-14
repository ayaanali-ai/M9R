"use client";

import { useState } from "react";
import PixelOperator, { type OperatorState } from "@/components/product/PixelOperator";
import { selectCurrentRun, type AgentView } from "@/lib/agent-workspace-data";

/**
 * WatchfloorOps — the ops-floor view: every connected agent as a pixel
 * operator at a station on one shared floor, with the human at COMMAND.
 * ----------------------------------------------------------------------------
 * Truth contract (same rules as everywhere else):
 *  - A station only animates as WORKING when selectCurrentRun returns a fresh
 *    live run — the exact freshness gate the strip board already uses.
 *  - Telemetry traces render only from genuinely working stations; they
 *    represent real status reporting, not fabricated chatter.
 *  - Disconnected agents show an empty chair, not a dimmed "maybe".
 *
 * Dual register: Day Watch (bone/brass) and Night Watch (CRT/amber/phosphor),
 * toggled here and persisted. Scoped `.wo` tokens; never leaks into ol-*.
 */

const MODE_KEY = "oathlock-watch-mode";
type WatchMode = "day" | "night";

interface Station {
  key: string;
  label: string;
  state: OperatorState;
  stateLabel: string;
  task: string;
  confirmed: string | null;
  origin: string;
}

function rel(value: string | null): string | null {
  if (!value) return null;
  const secs = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (!Number.isFinite(secs)) return null;
  if (secs < 60) return `${secs}s ago`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  return `${Math.floor(secs / 86400)}d ago`;
}

/** Derive one station from real connection + run observations. Never invents a state. */
function toStation(agent: AgentView): Station {
  const current = selectCurrentRun(agent.runs, { agentConnected: agent.connected });
  if (!agent.connected) {
    return {
      key: agent.key,
      label: agent.label,
      state: "offline",
      stateLabel: agent.connectionStatus === "revoked" ? "Revoked" : "Off the floor",
      task: "Station unmanned",
      confirmed: rel(agent.lastSeenAt),
      origin: "—",
    };
  }
  if (current) {
    const status = current.status.toLowerCase();
    const waiting = status === "waiting_for_human" || status === "blocked";
    return {
      key: agent.key,
      label: agent.label,
      state: waiting ? "waiting" : "working",
      stateLabel: waiting ? (status === "blocked" ? "Blocked" : "Waiting on you") : "Working",
      task: current.task_title || "Untitled run",
      confirmed: rel(current.last_seen_at),
      origin: "Linked",
    };
  }
  return {
    key: agent.key,
    label: agent.label,
    state: "asleep",
    stateLabel: "Asleep",
    task: "No fresh event",
    confirmed: rel(agent.lastSeenAt),
    origin: "Linked",
  };
}

export default function WatchfloorOps({
  agents,
  pendingDecisions,
  selectedKey,
  onSelectAgent,
  residentActivity = [],
  adoptionDecisions = [],
  residentAuthorizations = [],
}: {
  agents: AgentView[];
  pendingDecisions: number;
  selectedKey: string;
  onSelectAgent: (key: string) => void;
  residentActivity?: Array<{ id: string; connection_id: string; provider: string; lease_expires_at: string | null; last_seen_at: string | null; revoked_at: string | null }>;
  adoptionDecisions?: Array<{ id: string; run_id: string; launch_grant_id: string; decision: string; rationale: string | null; plan_effect: string | null; created_at: string }>;
  residentAuthorizations?: Array<{ id: string; resident_instance_id: string; repository_binding_id: string; approval_policy: string; revoked_at: string | null }>;
}) {
  // Lazy init reads the persisted register; SSR falls back to night watch.
  // suppressHydrationWarning on the section absorbs the one-attribute diff.
  const [mode, setMode] = useState<WatchMode>(() => {
    if (typeof window === "undefined") return "night";
    return window.localStorage.getItem(MODE_KEY) === "day" ? "day" : "night";
  });
  const [renderedAt] = useState(() => Date.now());
  const [bindingId, setBindingId] = useState("binding-gate11-readonly");
  const [authorizationBusy, setAuthorizationBusy] = useState<string | null>(null);
  const [authorizationError, setAuthorizationError] = useState<string | null>(null);
  const toggleMode = () => {
    const next: WatchMode = mode === "day" ? "night" : "day";
    setMode(next);
    window.localStorage.setItem(MODE_KEY, next);
  };

  const stations = agents.map(toStation);
  const workingCount = stations.filter((s) => s.state === "working").length;
  const mannedCount = stations.filter((s) => s.state !== "offline").length;
  const liveResidents = residentActivity.filter((resident) => !resident.revoked_at && Date.parse(resident.lease_expires_at ?? "") > renderedAt);
  const authorizedResidentIds = new Set(residentAuthorizations.filter((authorization) => !authorization.revoked_at).map((authorization) => authorization.resident_instance_id));

  async function authorizeResident(residentId: string) {
    setAuthorizationBusy(residentId);
    setAuthorizationError(null);
    try {
      const response = await fetch("/api/residents/authorizations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        residentInstanceId: residentId, repositoryBindingId: bindingId, capabilities: ["review"], approvalPolicy: "human_before_start",
        maxDurationMs: 600_000, maxEstimatedTokens: 10_000, maxDelegationDepth: 1,
      }) });
      if (!response.ok) { const body = await response.json().catch(() => ({})) as { error?: string }; throw new Error(body.error ?? "Authorization failed."); }
      window.location.reload();
    } catch (error) { setAuthorizationError(error instanceof Error ? error.message : "Authorization failed."); }
    finally { setAuthorizationBusy(null); }
  }

  async function revokeAuthorization(authorizationId: string) {
    setAuthorizationBusy(authorizationId);
    setAuthorizationError(null);
    try {
      const response = await fetch(`/api/residents/authorizations/${encodeURIComponent(authorizationId)}`, { method: "DELETE" });
      if (!response.ok) { const body = await response.json().catch(() => ({})) as { error?: string }; throw new Error(body.error ?? "Revocation failed."); }
      window.location.reload();
    } catch (error) { setAuthorizationError(error instanceof Error ? error.message : "Revocation failed."); }
    finally { setAuthorizationBusy(null); }
  }

  if (stations.length === 0) return null;

  return (
    <section className="wo mt-3" data-mode={mode} aria-label="The ops floor" suppressHydrationWarning>
      <header className="wo-head">
        <span className="wo-head-id">
          THE FLOOR · <b>{mannedCount}</b> manned · <b className="wo-head-live">{workingCount}</b> working
        </span>
        <button type="button" className="wo-mode-toggle" onClick={toggleMode}>
          {mode === "day" ? "NIGHT WATCH" : "DAY WATCH"}
        </button>
      </header>
      <div className="flex flex-wrap gap-2 border-x border-[color:var(--ol-border-subtle)] px-3 py-2 text-[10px] text-[color:var(--ol-text-muted)]" aria-label="Resident and adoption status">
        <span><b className="text-[color:var(--ol-text-primary)]">{liveResidents.length}</b> live resident{liveResidents.length === 1 ? "" : "s"}</span>
        {liveResidents.slice(0, 4).map((resident) => <span key={resident.id} className="ol-mono">{resident.provider} · lease live · {rel(resident.last_seen_at) ?? "unconfirmed"}</span>)}
        <span><b className="text-[color:var(--ol-text-primary)]">{adoptionDecisions.length}</b> retained adoption decision{adoptionDecisions.length === 1 ? "" : "s"}</span>
        {adoptionDecisions.slice(0, 3).map((decision) => <span key={decision.id} className="ol-mono">run {decision.run_id.slice(0, 8)} · {decision.decision.replaceAll("_", " ")}</span>)}
      </div>
      {residentAuthorizations.some((authorization) => !authorization.revoked_at) && (
        <div className="flex flex-wrap items-center gap-2 border-x border-[color:var(--ol-border-subtle)] px-3 pb-2 text-[10px] text-[color:var(--ol-text-muted)]" aria-label="Resident authorizations">
          <span>Resident authorization</span>
          {residentAuthorizations.filter((authorization) => !authorization.revoked_at).map((authorization) => (
            <button key={authorization.id} type="button" disabled={authorizationBusy !== null} onClick={() => void revokeAuthorization(authorization.id)} className="rounded border border-[color:var(--ol-border-default)] px-2 py-1 disabled:opacity-50">
              {authorizationBusy === authorization.id ? "Revoking" : `${liveResidents.some((resident) => resident.id === authorization.resident_instance_id) ? "Revoke active" : "Revoke stale"} · ${authorization.repository_binding_id}`}
            </button>
          ))}
        </div>
      )}
      {liveResidents.some((resident) => !authorizedResidentIds.has(resident.id)) && (
        <div className="flex flex-wrap items-center gap-2 border-x border-[color:var(--ol-border-subtle)] px-3 pb-2 text-[10px] text-[color:var(--ol-text-muted)]">
          <label htmlFor="resident-binding-id">Repository binding</label>
          <input id="resident-binding-id" value={bindingId} onChange={(event) => setBindingId(event.target.value)} minLength={8} maxLength={100} className="rounded border border-[color:var(--ol-border-subtle)] bg-transparent px-2 py-1 ol-mono" />
          {liveResidents.filter((resident) => !authorizedResidentIds.has(resident.id)).map((resident) => (
            <button key={resident.id} type="button" disabled={authorizationBusy !== null || bindingId.trim().length < 8} onClick={() => void authorizeResident(resident.id)} className="rounded border border-[color:var(--ol-border-default)] px-2 py-1 disabled:opacity-50">
              {authorizationBusy === resident.id ? "Authorizing" : `Authorize read-only resident · ${resident.provider}`}
            </button>
          ))}
          {authorizationError && <span role="alert" className="text-[color:var(--ol-danger)]">{authorizationError}</span>}
        </div>
      )}

      <div className="wo-room">
        <div className="wo-atmos" aria-hidden />
        <div className="wo-deck" aria-hidden>
          <div className="wo-grid-floor" />
        </div>
        <div className="wo-stations" style={{ gridTemplateColumns: `repeat(${stations.length}, minmax(0, 1fr))` }}>
          {stations.map((s) => (
            <button
              key={s.key}
              type="button"
              className="wo-station"
              data-state={s.state}
              data-selected={selectedKey === s.key ? "true" : undefined}
              onClick={() => onSelectAgent(s.key)}
            >
              <span className="wo-trace" data-live={s.state === "working" ? "true" : undefined} aria-hidden />
              <PixelOperator agentKey={s.key} state={s.state} size={72} />
              <span className="wo-plate">
                <span className="wo-callsign">{s.label}</span>
                <span className="wo-origin">{s.origin}</span>
              </span>
              <span className="wo-state">{s.stateLabel}</span>
              <span className="wo-task">{s.task}</span>
              <span className="wo-confirmed">{s.confirmed ? `confirmed ${s.confirmed}` : "never confirmed"}</span>
            </button>
          ))}
        </div>

        <div className="wo-command">
          <span className="wo-command-mark" aria-hidden>▲</span>
          <span className="wo-command-label">COMMAND · YOU</span>
          <CommandQueue count={pendingDecisions} />
        </div>
      </div>
    </section>
  );
}

const QUEUE_SLOTS = 5;

/** Pending decisions as a physical tray of slots — lit trays are real, waiting decisions, never a fabricated count. */
function CommandQueue({ count }: { count: number }) {
  const lit = Math.min(count, QUEUE_SLOTS);
  const overflow = count - QUEUE_SLOTS;
  return (
    <span className="wo-queue" data-hot={count > 0 ? "true" : undefined} aria-label={count > 0 ? `${count} decision${count === 1 ? "" : "s"} waiting` : "No decisions waiting"}>
      {Array.from({ length: QUEUE_SLOTS }, (_, i) => (
        <span key={i} className="wo-queue-slot" data-lit={i < lit ? "true" : undefined} aria-hidden />
      ))}
      {overflow > 0 && <span className="wo-queue-overflow">+{overflow}</span>}
      <span className="wo-command-count">{count > 0 ? `${count} waiting` : "clear"}</span>
    </span>
  );
}
