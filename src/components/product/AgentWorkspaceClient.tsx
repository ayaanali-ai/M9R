"use client";

import { type FormEvent, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import PromoteRuleButton from "@/components/product/PromoteRuleButton";
import { AgentMark, Button, StatusLozenge, Surface, Meta, type LozengeTone } from "@/components/product/WorkspaceUI";
import type { AgentView, WorkspaceStatus, WsRule, WsRun, WsSession, AgentKindKey } from "@/lib/agent-workspace-data";
import type { PreflightDecision, PreflightStatus } from "@/lib/agent-preflight-service";
import type { PassportStatus, RunPassport } from "@/lib/run-passport-service";
import { buildRunHandoff, OATHLOCK_INBOX_COMMAND, type RunHandoff } from "@/lib/run-handoff-service";

/**
 * AgentWorkspaceClient — the interactive command center.
 * ----------------------------------------------------------------------------
 * Organized by workflow, not DB nouns: pick an agent (left rail) → see its state
 * via tabs (Now / Runs / Evidence / Rules / Proof) → approve evidence and promote
 * rules from the right drawer → read Run B readiness. All data is real and
 * owner-scoped (passed from the server). Legacy/unlinked/synthetic data is
 * quarantined to an explicit, collapsed "Advanced / legacy data" section and a
 * synthetic toggle — nothing here implies they are current activity.
 */

type Selected = AgentKindKey | "all";
type Tab = "now" | "runs" | "evidence" | "rules" | "proof";

const DELETE_DRAFT_CONFIRM = "Delete this draft? The draft will be removed.";
const ARCHIVE_RULE_CONFIRM = "Archive this active rule? It will stop being returned to agents.";
const RESTORE_RULE_CONFIRM = "Restore this archived rule? It returns to review and must be promoted again before agents can load it.";
const DISCONNECT_AGENT_CONFIRM = "Disconnect this coding agent? Existing local tokens for this agent will be revoked. Historical runs, evidence, Run Passports, and review decisions will be preserved.";

const TABS: Array<{ key: Tab; label: string }> = [
  { key: "now", label: "Now" },
  { key: "runs", label: "Runs" },
  { key: "evidence", label: "Evidence" },
  { key: "rules", label: "Rules" },
  { key: "proof", label: "Proof" },
];

const LIVENESS_LOZ: Record<string, LozengeTone> = {
  active: "ok",
  stale: "warn",
  not_seen: "info",
  none: "neutral",
};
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

export interface DemoProofView {
  rule: string;
  health: string | null;
  copy: string;
}

export default function AgentWorkspaceClient({
  agents,
  status,
  activeRules,
  archivedRules,
  legacyRecommendations,
  legacySessions,
  proof,
  demoProof,
  demoLabel,
}: {
  agents: AgentView[];
  status: WorkspaceStatus;
  activeRules: WsRule[];
  archivedRules: WsRule[];
  legacyRecommendations: WsRule[];
  legacySessions: WsSession[];
  proof: { baseline_run_id: string; later_run_id: string; honest_verdict: string } | null;
  demoProof: DemoProofView;
  demoLabel: string;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Selected>("all");
  const [tab, setTab] = useState<Tab>("now");

  const selectedAgent = selected === "all" ? null : agents.find((a) => a.key === selected) ?? null;
  const allRuns = useMemo(() => agents.flatMap((a) => a.runs).sort(byLastSeen), [agents]);
  const allSessions = useMemo(() => agents.flatMap((a) => a.sessions).sort(byCreated), [agents]);
  const reviewRules = selectedAgent ? selectedAgent.reviewRules : agents.flatMap((a) => a.reviewRules);
  const drawerUnassigned = selectedAgent ? selectedAgent.unassignedCandidates : [];
  const drawerApprovalCount = reviewRules.length + drawerUnassigned.length;
  const visibleActiveRules = selectedAgent?.workspaceId
    ? activeRules.filter((r) => r.workspaceId === selectedAgent.workspaceId)
    : activeRules;
  const visibleArchivedRules = selectedAgent?.workspaceId
    ? archivedRules.filter((r) => r.workspaceId === selectedAgent.workspaceId)
    : archivedRules;
  const tabBadge = (key: Tab): number | null => {
    if (!selectedAgent) return null;
    if (key === "runs") return selectedAgent.runs.length || null;
    if (key === "evidence") return selectedAgent.sessions.length || null;
    if (key === "rules") return selectedAgent.rulesForReviewCount || null;
    return null;
  };

  return (
    <div className="mt-5">
      {/* Status row — quiet stat cells with tabular numbers, not pill soup. */}
      <Surface className="ol-plate grid grid-cols-2 divide-x divide-y divide-[color:var(--ol-border-subtle)] sm:grid-cols-3 lg:grid-cols-5 lg:divide-y-0 overflow-hidden p-0">
        <Stat label="Connected agents" value={status.connectedAgents} />
        <Stat label="Active runs" value={status.activeRuns} tone={status.activeRuns > 0 ? "info" : "neutral"} />
        <Stat label="Needs approval" value={status.needsApproval} tone={status.needsApproval > 0 ? "warn" : "neutral"} />
        <Stat label="Rules for review" value={status.rulesForReview} tone={status.rulesForReview > 0 ? "warn" : "neutral"} />
        <Stat label="Active rules" value={status.activeRules} tone={status.activeRules > 0 ? "active" : "neutral"} />
      </Surface>

      <div className="mt-4 grid gap-4 lg:grid-cols-[200px_1fr_300px]">
        {/* 1. Agent rail */}
        <nav aria-label="Agents" className="space-y-1.5">
          <AgentRailItem label="All agents" agentKey="all" selected={selected === "all"} onClick={() => setSelected("all")} sub={`${status.connectedAgents} connected`} />
          {agents.map((a) => (
            <AgentRailItem
              key={a.key}
              label={a.label}
              agentKey={a.key}
              selected={selected === a.key}
              onClick={() => { setSelected(a.key); setTab("now"); }}
              liveness={a.liveness}
              pending={a.pendingApprovals}
              activeRules={a.activeRulesCount}
              sub={a.connected ? `seen ${rel(a.lastSeenAt)}` : "not connected"}
            />
          ))}
        </nav>

        {/* 2. Center detail */}
        <section className="min-w-0">
          <div className="flex gap-1 border-b border-[color:var(--ol-border-subtle)]" role="tablist" aria-label="Agent detail">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className="-mb-px border-b-2 px-3 py-2 text-[12px] transition-colors"
                style={{
                  borderColor: tab === t.key ? "var(--ol-accent)" : "transparent",
                  color: tab === t.key ? "var(--ol-text-primary)" : "var(--ol-text-muted)",
                }}
              >
                {t.label}
                {tabBadge(t.key) !== null && (
                  <span
                    className="ol-num ml-1.5 rounded-full px-1.5 py-0.5 text-[9px]"
                    style={
                      t.key === "rules"
                        ? { background: "var(--ol-warn-soft)", color: "var(--ol-warn)" }
                        : { background: "var(--ol-surface-3)", color: "var(--ol-text-muted)" }
                    }
                  >
                    {tabBadge(t.key)}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="mt-4">
            {selectedAgent ? (
              <AgentDetail agent={selectedAgent} tab={tab} activeRules={visibleActiveRules} archivedRules={visibleArchivedRules} proof={proof} demoProof={demoProof} demoLabel={demoLabel} />
            ) : (
              <AllAgentsDetail tab={tab} agents={agents} allRuns={allRuns} allSessions={allSessions} activeRules={activeRules} archivedRules={archivedRules} proof={proof} demoProof={demoProof} demoLabel={demoLabel} />
            )}
          </div>
        </section>

        {/* 3. Inspector — selection-aware context + approval queue. Sticky on
            desktop so the queue stays in view while the center scrolls. */}
        <aside aria-label="Needs approval" className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <Surface variant="elevated" className="p-3">
            <div className="flex items-center gap-2">
              <AgentMark agentKey={selectedAgent ? selectedAgent.key : "all"} size={24} />
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold text-[color:var(--ol-text-primary)]">
                  {selectedAgent ? selectedAgent.label : "All agents"}
                </div>
                <div className="text-[10px] text-[color:var(--ol-text-faint)]">
                  {selectedAgent ? "Inspector" : `${status.connectedAgents} connected`}
                </div>
              </div>
              {selectedAgent && (
                <span className="ml-auto">
                  <ReadinessBadge readiness={selectedAgent.readiness} />
                </span>
              )}
            </div>
          </Surface>
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--ol-text-muted)]">Needs approval</h2>
          <Drawer title="Connection approvals">
            <p className="text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
              Connections are approved in the browser when an agent runs <Cmd>npx oathlock init</Cmd>. Nothing to approve here.
            </p>
          </Drawer>
          <Drawer title={`Rule approvals (${drawerApprovalCount})`}>
            {drawerApprovalCount > 0 ? (
              <div className="space-y-3">
                {reviewRules.length > 0 && (
                  <div className="space-y-2">
                    {reviewRules.map((r) => (
                      <ReviewRuleCard
                        key={r.id}
                        rule={r}
                        source="run-linked"
                        targetConnectionId={selectedAgent?.connectionId ?? null}
                        agentLabel={selectedAgent?.label}
                        onChanged={() => router.refresh()}
                      />
                    ))}
                  </div>
                )}
                {drawerUnassigned.length > 0 && selectedAgent && (
                  <div>
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[color:var(--ol-text-muted)]">
                      Unassigned rule candidates
                    </div>
                    <p className="mb-2 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
                      These came from older or unlinked evidence. You can promote one into the {selectedAgent.label} workspace.
                    </p>
                    <div className="space-y-2">
                      {drawerUnassigned.map((r) => (
                        <ReviewRuleCard
                          key={r.id}
                          rule={r}
                          source="legacy / unlinked"
                          targetConnectionId={selectedAgent.connectionId}
                          agentLabel={selectedAgent.label}
                          onChanged={() => router.refresh()}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">
                No pending approvals{selectedAgent ? " for this agent" : ""}. Next action depends on the selected agent state.
              </p>
            )}
          </Drawer>
          <Drawer title="Evidence needing review">
            {(selectedAgent?.sessions ?? allSessions).length > 0 ? (
              <p className="text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">Open the Evidence tab to review source quality and findings before promoting a recommendation.</p>
            ) : (
              <p className="text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">No run-linked evidence yet.</p>
            )}
          </Drawer>
        </aside>
      </div>

      {/* Advanced / legacy data — collapsed, at the bottom, clearly labeled. */}
      {(legacyRecommendations.length > 0 || legacySessions.length > 0) && (
        <details className="mt-6 rounded-xl border border-dashed border-[color:var(--ol-border-subtle)] p-4">
          <summary className="cursor-pointer text-[12px] font-medium text-[color:var(--ol-text-secondary)]">
            Advanced / legacy data ({legacyRecommendations.length + legacySessions.length})
          </summary>
          <p className="mt-2 text-[11px] leading-relaxed text-[color:var(--ol-text-faint)]">
            Archived submissions and recommendations are shown here for debugging. Actionable rule
            candidates appear in the selected agent&apos;s approval flow above (drawer and Rules tab).
          </p>
          {legacyRecommendations.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">
                Archived recommendations (promote from the selected agent above)
              </div>
              <div className="space-y-2">
                {legacyRecommendations.map((r) => (
                  <div key={r.id} className="rounded-lg bg-[color:var(--ol-surface-2)] p-3">
                    <div className="text-sm text-[color:var(--ol-text-secondary)]">{r.title}</div>
                    <div className="mt-1 font-mono text-[10px] text-[color:var(--ol-text-faint)]">{r.ruleType} · legacy / unlinked · candidate</div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {legacySessions.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">Legacy / unlinked sessions</div>
              <div className="space-y-2">
                {legacySessions.map((s) => (
                  <div key={s.id} className="rounded-lg bg-[color:var(--ol-surface-2)] p-3">
                    <div className="truncate text-sm text-[color:var(--ol-text-secondary)]">{s.summary || "Session"}</div>
                    <div className="mt-1 font-mono text-[10px] text-[color:var(--ol-text-faint)]">
                      id {short(s.id)} · source: {s.source_quality || "unknown"} · {s.findings_count ?? 0} findings · unlinked session
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </details>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Center detail
// ---------------------------------------------------------------------------

function AgentDetail({ agent, tab, activeRules, archivedRules, proof, demoProof, demoLabel }: {
  agent: AgentView; tab: Tab; activeRules: WsRule[]; archivedRules: WsRule[];
  proof: { baseline_run_id: string; later_run_id: string; honest_verdict: string } | null;
  demoProof: DemoProofView; demoLabel: string;
}) {
  const router = useRouter();
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);

  async function disconnectAgent() {
    if (!agent.connectionId || disconnectBusy) return;
    if (!confirm(DISCONNECT_AGENT_CONFIRM)) return;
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
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-[color:var(--ol-text-primary)]">{agent.label}</h2>
          <div className="mt-0.5 text-[12px] text-[color:var(--ol-text-muted)]">
            {agent.connected
              ? <span>{LIVENESS_LABEL[agent.liveness]} · {agent.repoHint || "workspace"} · last seen {rel(agent.lastSeenAt)}</span>
              : <span>Not connected</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ReadinessBadge readiness={agent.readiness} />
          {agent.connected && (
            <Button type="button" variant="secondary" size="sm" onClick={() => void disconnectAgent()} disabled={disconnectBusy}>
              {disconnectBusy ? "Disconnecting" : "Disconnect coding agent"}
            </Button>
          )}
        </div>
      </div>

      {disconnectError && <p role="alert" className="mt-2 text-[11px] text-red-300/85">{disconnectError}</p>}
      {!agent.connected && <NotConnected agentKey={agent.key} setupCommand={agent.setupCommand} />}

      <WorkflowSteps agent={agent} />
      <PreflightPanel key={agent.connectionId ?? agent.key} agent={agent} />
      <InstructionChannelPanel key={`instruction-${agent.connectionId ?? agent.key}`} agent={agent} />

      <div className="mt-5">
        {tab === "now" && <NowTab agent={agent} />}
        {tab === "runs" && <RunsList runs={agent.runs} connectionId={agent.connectionId} emptyHint="No runs for this agent yet. Start one with npx oathlock run start." />}
        {tab === "evidence" && <EvidenceList sessions={agent.sessions} />}
        {tab === "rules" && <RulesTab reviewRules={agent.reviewRules} activeRules={activeRules} archivedRules={archivedRules} agent={agent} />}
        {tab === "proof" && <ProofTab proof={proof} demoProof={demoProof} demoLabel={demoLabel} />}
      </div>
    </div>
  );
}

function AllAgentsDetail({ tab, agents, allRuns, allSessions, activeRules, archivedRules, proof, demoProof, demoLabel }: {
  tab: Tab; agents: AgentView[]; allRuns: WsRun[]; allSessions: WsSession[]; activeRules: WsRule[]; archivedRules: WsRule[];
  proof: { baseline_run_id: string; later_run_id: string; honest_verdict: string } | null;
  demoProof: DemoProofView; demoLabel: string;
}) {
  return (
    <div>
      <h2 className="text-lg font-semibold text-[color:var(--ol-text-primary)]">All agents</h2>
      <p className="mt-0.5 text-[12px] text-[color:var(--ol-text-muted)]">Pick an agent on the left to focus its workspace. Below is the workspace across all agents.</p>
      <div className="mt-5">
        {tab === "now" && (
          <div className="ol-panel overflow-hidden">
            {agents.map((a, i) => (
              <div
                key={a.key}
                className={`ol-hoverable flex flex-nowrap items-center gap-3 px-3 py-2.5 transition-colors hover:bg-white/[0.02] ${i > 0 ? "border-t border-[color:var(--ol-border-subtle)]" : ""}`}
              >
                <AgentMark agentKey={a.key} />
                <span className="min-w-0 truncate text-[13px] font-medium text-[color:var(--ol-text-primary)]">{a.label}</span>
                <StatusLozenge tone={LIVENESS_LOZ[a.liveness] ?? "neutral"}>{LIVENESS_LABEL[a.liveness]}</StatusLozenge>
                <div
                  className="ol-mono ol-num ml-auto flex flex-nowrap items-center gap-x-3 whitespace-nowrap text-[color:var(--ol-text-faint)]"
                  style={{ fontSize: "var(--ol-text-2xs)" }}
                >
                  <span>{a.runs.length} runs</span>
                  <span className="hidden md:inline">{a.pendingApprovals} to review</span>
                  <span className="hidden sm:inline">{a.activeRulesCount} rules</span>
                </div>
              </div>
            ))}
          </div>
        )}
        {tab === "runs" && <RunsList runs={allRuns} connectionId={null} emptyHint="No runs yet. Start one with npx oathlock run start." />}
        {tab === "evidence" && <EvidenceList sessions={allSessions} />}
        {tab === "rules" && <RulesTab reviewRules={agents.flatMap((a) => a.reviewRules)} activeRules={activeRules} archivedRules={archivedRules} />}
        {tab === "proof" && <ProofTab proof={proof} demoProof={demoProof} demoLabel={demoLabel} />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

// Tile status → LED color. Kept local so the "Now" console reads as one system.
type TileTone = "red" | "ok" | "warn" | "steel" | "muted";
const TILE_LED: Record<TileTone, string> = {
  red: "var(--ol-accent)",
  ok: "var(--ol-ok)",
  warn: "var(--ol-warn)",
  steel: "var(--ol-text-secondary)",
  muted: "var(--ol-border-strong)",
};

function StatusTile({
  label,
  value,
  sub,
  tone = "muted",
}: {
  label: string;
  value: React.ReactNode;
  sub?: string;
  tone?: TileTone;
}) {
  const led = TILE_LED[tone];
  const lit = tone !== "muted" && tone !== "steel";
  return (
    <div className="ol-elevated" style={{ padding: "12px 14px" }}>
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          style={{ width: 7, height: 7, borderRadius: "50%", background: led, boxShadow: lit ? `0 0 8px ${led}` : "none", flex: "none" }}
        />
        <span className="ol-plate-label">{label}</span>
      </div>
      <div
        className="mt-2 text-[15px] font-medium leading-tight text-[color:var(--ol-text-primary)]"
        style={{ letterSpacing: "-0.01em", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
      >
        {value}
      </div>
      {sub && <div className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">{sub}</div>}
    </div>
  );
}

function readinessTone(state: string): TileTone {
  if (state === "ready") return "ok";
  if (state === "mismatch") return "warn";
  if (state === "blocked") return "red";
  return "steel";
}

/** The one always-actionable callout — pulled out of the tile grid so the next
 *  step reads as a directive, not another info box. */
function NextActionBanner({ agent }: { agent: AgentView }) {
  return (
    <div
      style={{
        border: "1px solid var(--ol-accent-border)",
        borderLeft: "2px solid var(--ol-accent)",
        borderRadius: 6,
        background: "var(--ol-accent-soft)",
        padding: "12px 14px",
      }}
    >
      <div className="flex items-center gap-2">
        <span aria-hidden style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--ol-accent)", boxShadow: "0 0 8px var(--ol-accent)", flex: "none" }} />
        <span className="ol-plate-label" style={{ color: "var(--ol-accent-text)" }}>Next recommended action</span>
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ol-text-primary)]">{nextAction(agent)}</p>
    </div>
  );
}

function NowTab({ agent }: { agent: AgentView }) {
  const latest = agent.runs[0];
  const latestSession = agent.sessions[0];
  const runTone: TileTone = latest
    ? latest.status === "completed"
      ? "ok"
      : latest.status === "running" || latest.status === "active"
        ? "warn"
        : "steel"
    : "muted";
  return (
    <div className="grid gap-3">
      <NextActionBanner agent={agent} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <StatusTile
          label="Current run"
          tone={runTone}
          value={latest ? latest.task_title || "Run" : "No runs yet"}
          sub={latest ? `${latest.status}${latest.current_phase ? ` · ${latest.current_phase}` : ""}` : "Start one with npx oathlock run start"}
        />
        <StatusTile
          label="Approval queue"
          tone={agent.pendingApprovals > 0 ? "warn" : "ok"}
          value={agent.pendingApprovals > 0 ? `${agent.pendingApprovals} to review` : "Clear"}
          sub={agent.pendingApprovals > 0 ? "Rules waiting in the inspector" : "Nothing waiting on approval"}
        />
        <StatusTile
          label="Active rules"
          tone={agent.activeRulesCount > 0 ? "red" : "muted"}
          value={agent.activeRulesCount}
          sub="returned by npx oathlock rules"
        />
        <StatusTile
          label="Run B readiness"
          tone={readinessTone(agent.readiness.state)}
          value={agent.readiness.title}
          sub={agent.readiness.detail}
        />
        <StatusTile
          label="Latest session"
          tone={latestSession ? "steel" : "muted"}
          value={latestSession ? latestSession.summary || "Session" : "None yet"}
          sub={latestSession ? `source: ${latestSession.source_quality || "unknown"} · ${latestSession.findings_count ?? 0} findings` : "No run-linked session yet"}
        />
      </div>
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

function RunsList({ runs, emptyHint, connectionId }: { runs: WsRun[]; emptyHint: string; connectionId: string | null }) {
  const router = useRouter();
  const [openPassportRunId, setOpenPassportRunId] = useState<string | null>(null);
  const [openHandoffRunId, setOpenHandoffRunId] = useState<string | null>(null);
  const [passport, setPassport] = useState<RunPassport | null>(null);
  const [passportError, setPassportError] = useState<string | null>(null);
  const [loadingPassportRunId, setLoadingPassportRunId] = useState<string | null>(null);
  const [evidenceText, setEvidenceText] = useState("");
  const [evidenceApproved, setEvidenceApproved] = useState(false);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitNote, setSubmitNote] = useState<string | null>(null);

  function resetEvidenceForm() {
    setEvidenceText("");
    setEvidenceApproved(false);
    setSubmitError(null);
    setSubmitNote(null);
  }

  function toggleHandoff(run: WsRun) {
    const nextRunId = openHandoffRunId === run.id ? null : run.id;
    setOpenHandoffRunId(nextRunId);
    if (nextRunId) resetEvidenceForm();
  }

  async function loadPassport(run: WsRun, force = false) {
    if (!force && openPassportRunId === run.id && passport?.run_id === run.id) {
      setOpenPassportRunId(null);
      return;
    }

    setOpenPassportRunId(run.id);
    setPassport(null);
    setPassportError(null);
    setLoadingPassportRunId(run.id);
    resetEvidenceForm();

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

  if (runs.length === 0) return <Empty>{emptyHint}</Empty>;
  return (
    <div className="space-y-2">
      {runs.map((run) => {
        const isHandoffOpen = openHandoffRunId === run.id;
        const submitAnchorId = `submit-evidence-${run.id}`;
        const handoff = buildRunHandoff({
          runId: run.id,
          agentKind: run.agent_kind,
          task: run.task_title,
          startedAt: run.started_at,
          hasEvidence: Boolean(run.latest_session_id),
        });

        return (
          <Surface key={run.id} variant="row" className="p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-sm text-[color:var(--ol-text-primary)]">{run.task_title || "Run"}</div>
                <Meta className="mt-1.5">
                  <span>run {short(run.id)}</span>
                  <span>{run.current_phase ? `phase: ${run.current_phase}` : "-"}</span>
                  <span>{run.rules_loaded_count} rules loaded</span>
                  <span>seen {rel(run.last_seen_at)}</span>
                </Meta>
              </div>
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                <StatusLozenge tone={runTone(run.status)}>{run.status}</StatusLozenge>
                <Button size="sm" variant="secondary" onClick={() => toggleHandoff(run)}>
                  {isHandoffOpen ? "Hide Handoff" : "Handoff"}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => void loadPassport(run)} disabled={loadingPassportRunId === run.id}>
                  {loadingPassportRunId === run.id ? "Loading" : "View Run Passport"}
                </Button>
              </div>
            </div>
            {isHandoffOpen && (
              <ControlledRunHandoffPanel
                handoff={handoff}
                submitAnchorId={!run.latest_session_id ? submitAnchorId : undefined}
                onViewPassport={() => void loadPassport(run)}
              />
            )}
            {openPassportRunId === run.id && passportError && (
              <p role="alert" className="mt-3 text-[11px] text-[color:var(--ol-danger)]">{passportError}</p>
            )}
            {openPassportRunId === run.id && passport?.run_id === run.id && (
              <RunPassportCard passport={passport} onReviewSaved={() => loadPassport(run, true)} />
            )}
            {(isHandoffOpen || openPassportRunId === run.id) && connectionId && !run.latest_session_id && (
              <SubmitEvidenceCard
                id={submitAnchorId}
                evidenceText={evidenceText}
                evidenceApproved={evidenceApproved}
                submitBusy={submitBusy}
                submitError={submitError}
                submitNote={submitNote}
                onEvidenceText={setEvidenceText}
                onEvidenceApproved={setEvidenceApproved}
                onSubmit={() => void submitEvidence(run)}
              />
            )}
          </Surface>
        );
      })}
    </div>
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

function RunPassportCard({
  passport,
  onReviewSaved,
}: {
  passport: RunPassport;
  onReviewSaved?: () => Promise<void> | void;
}) {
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

      {passport.latest_session_id && <ReviewDecisionPanel passport={passport} onReviewSaved={onReviewSaved} />}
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

/** Map a run status to a lozenge tone — semantic only where it means something. */
function runTone(status: string): LozengeTone {
  if (/complete|done/i.test(status)) return "ok";
  if (/fail|error/i.test(status)) return "danger";
  if (/wait|review/i.test(status)) return "warn";
  if (/work|run|submit/i.test(status)) return "info";
  return "neutral";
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
  const unassigned = agent?.unassignedCandidates ?? [];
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
                  source="run-linked"
                  targetConnectionId={agent?.connectionId ?? null}
                  agentLabel={agent?.label}
                  onChanged={() => router.refresh()}
                />
              ))}
            </div>
          : <Empty>No run-linked rules to review yet.</Empty>}
      </div>
      {unassigned.length > 0 && (
        <div>
          <div className="mb-1 text-[12px] font-semibold text-[color:var(--ol-text-primary)]">Unassigned candidates</div>
          <p className="mb-2 text-[11px] text-[color:var(--ol-text-muted)]">
            These came from older or unlinked evidence. Promote one for this agent only if you trust the rule.
          </p>
          <div className="space-y-2">
            {unassigned.map((r) => (
              <ReviewRuleCard
                key={r.id}
                rule={r}
                source="legacy / unlinked"
                targetConnectionId={agent?.connectionId ?? null}
                agentLabel={agent?.label}
                onChanged={() => router.refresh()}
              />
            ))}
          </div>
        </div>
      )}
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

function ProofTab({ proof, demoProof, demoLabel }: {
  proof: { baseline_run_id: string; later_run_id: string; honest_verdict: string } | null;
  demoProof: DemoProofView; demoLabel: string;
}) {
  if (proof) {
    return (
      <div className="rounded-lg bg-[color:var(--ol-surface-2)] p-3 text-[12px] text-[color:var(--ol-text-secondary)] border border-[color:var(--ol-border-subtle)]">
        <div className="text-[color:var(--ol-text-secondary)]">Run A {short(proof.baseline_run_id)} → Run B {short(proof.later_run_id)}</div>
        <p className="mt-1 leading-relaxed">{proof.honest_verdict}</p>
      </div>
    );
  }
  return (
    <>
      <Empty>Two-run proof appears after a later run loads an active rule and submits evidence.</Empty>
      <details className="mt-3 rounded-lg border border-dashed border-[color:var(--ol-border-subtle)] p-3">
        <summary className="cursor-pointer text-[11px] text-[color:var(--ol-text-muted)]">Show synthetic example</summary>
        <div className="mt-2">
          <span className="inline-flex rounded-full border border-amber-400/20 bg-amber-400/[0.07] px-2 py-0.5 text-[10px] text-amber-200">{demoLabel} — not real data</span>
          <div className="mt-2 text-[12px] text-[color:var(--ol-text-secondary)]">
            <div className="text-[color:var(--ol-text-secondary)]">{demoProof.rule}</div>
            <p className="mt-1">{demoProof.copy}</p>
          </div>
        </div>
      </details>
    </>
  );
}

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

function nextAction(agent: AgentView): string {
  if (!agent.connected) return `Connect this agent: ${agent.setupCommand}`;
  if (agent.pendingApprovals > 0) return "Review and promote a recommended rule in the right drawer.";
  if (agent.readiness.state === "blocked") return "No active rules yet — submit an evidence run that produces a recommendation.";
  if (agent.readiness.state === "mismatch") return "Run npx oathlock rules again so the agent loads the active rules.";
  return "Ready for a later run: npx oathlock run start, then npx oathlock rules.";
}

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
      className="relative w-full rounded-md border px-2.5 py-2 text-left transition-colors"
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

function WorkflowSteps({ agent }: { agent: AgentView }) {
  const hasRun = agent.runs.length > 0;
  const hasSession = agent.sessions.length > 0;
  const hasReview = agent.reviewRules.length > 0;
  const hasActive = agent.activeRulesCount > 0;
  const steps: Array<{ label: string; state: "done" | "current" | "empty" }> = [
    { label: "Connect agent", state: agent.connected ? "done" : "current" },
    { label: "Start run", state: hasRun ? "done" : agent.connected ? "current" : "empty" },
    { label: "Submit evidence", state: hasSession ? "done" : hasRun ? "current" : "empty" },
    { label: "Review rules", state: hasReview ? "current" : hasSession ? "current" : "empty" },
    { label: "Active rules", state: hasActive ? "done" : hasReview ? "current" : "empty" },
    { label: "Later proof", state: hasActive ? "current" : "empty" },
  ];
  const dot = (state: string) =>
    state === "done"
      ? "var(--ol-accent)"
      : state === "current"
        ? "var(--ol-text-secondary)"
        : "var(--ol-border-strong)";
  return (
    <ol className="mt-4 flex items-center gap-0 overflow-x-auto pb-1">
      {steps.map((s, i) => (
        <li key={s.label} className="flex items-center">
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: dot(s.state) }} aria-hidden />
            <span
              className="text-[11px]"
              style={{ color: s.state === "empty" ? "var(--ol-text-faint)" : "var(--ol-text-secondary)" }}
            >
              {s.label}
            </span>
          </span>
          {i < steps.length - 1 && (
            <span className="mx-2 h-px w-5 shrink-0" style={{ background: "var(--ol-border-subtle)" }} aria-hidden />
          )}
        </li>
      ))}
    </ol>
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
  source = "run-linked",
  onChanged,
}: {
  rule: WsRule;
  targetConnectionId?: string | null;
  agentLabel?: string;
  source?: "run-linked" | "legacy / unlinked";
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(rule.title);
  const [body, setBody] = useState(rule.body ?? rule.title);
  const [error, setError] = useState<string | null>(null);
  const unassigned = source === "legacy / unlinked";
  const sourceLabel = unassigned ? rule.sourceSessionName || "legacy / unlinked" : rule.sourceSessionName || "agent session";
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
    if (!window.confirm(DELETE_DRAFT_CONFIRM)) return;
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
              {draft ? "Draft" : unassigned ? "Candidate" : "Needs review"}
            </StatusLozenge>
            <StatusLozenge>source: {sourceLabel}</StatusLozenge>
            {!unassigned && rule.sourceReportId && <StatusLozenge tone="info">src {short(rule.sourceReportId)}</StatusLozenge>}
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
                <button type="button" onClick={() => void deleteDraft()} className="rounded-md px-2.5 py-1 text-[11px] font-medium text-red-300/85 hover:bg-red-400/[0.08] hover:text-red-200">
                  Delete
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </Surface>
  );
}

function ActiveRuleCard({ rule, onChanged }: { rule: WsRule; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(rule.title);
  const [body, setBody] = useState(rule.body ?? rule.title);
  const [error, setError] = useState<string | null>(null);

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
    if (!window.confirm(ARCHIVE_RULE_CONFIRM)) return;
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
              <button type="button" onClick={() => void archiveRule()} className="rounded-md px-2.5 py-1 text-[11px] font-medium text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200">
                Archive
              </button>
            </>
          )}
        </div>
      </div>
    </Surface>
  );
}

function ArchivedRuleCard({ rule, onChanged }: { rule: WsRule; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null);

  async function restoreRule() {
    if (!window.confirm(RESTORE_RULE_CONFIRM)) return;
    setError(null);
    const message = await ruleAction(`/api/workspace-rules/${rule.id}/restore`, { method: "POST" });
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
        <button type="button" onClick={() => void restoreRule()} className="shrink-0 rounded-md bg-white/[0.035] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.08]">
          Restore
        </button>
      </div>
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

function Drawer({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Surface className="p-3">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--ol-text-muted)]">{title}</div>
      {children}
    </Surface>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">{children}</p>;
}

function Cmd({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-[color:var(--ol-surface-2)] px-1 py-0.5 font-mono text-[11px] text-[color:var(--ol-text-secondary)]">{children}</code>;
}
