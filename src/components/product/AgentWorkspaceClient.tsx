"use client";

import { type FormEvent, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import PromoteRuleButton from "@/components/product/PromoteRuleButton";
import { Button, StatusLozenge, Surface, Meta, type LozengeTone } from "@/components/product/WorkspaceUI";
import type { AgentView, WorkspaceStatus, WsRule, WsRun, WsSession, AgentKindKey } from "@/lib/agent-workspace-data";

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
  legacyRecommendations,
  legacySessions,
  proof,
  demoProof,
  demoLabel,
}: {
  agents: AgentView[];
  status: WorkspaceStatus;
  activeRules: WsRule[];
  legacyRecommendations: WsRule[];
  legacySessions: WsSession[];
  proof: { baseline_run_id: string; later_run_id: string; honest_verdict: string } | null;
  demoProof: DemoProofView;
  demoLabel: string;
}) {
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
      <Surface className="grid grid-cols-2 divide-x divide-y divide-[color:var(--ol-border-subtle)] sm:grid-cols-3 lg:grid-cols-5 lg:divide-y-0 overflow-hidden p-0">
        <Stat label="Connected agents" value={status.connectedAgents} />
        <Stat label="Active runs" value={status.activeRuns} tone={status.activeRuns > 0 ? "info" : "neutral"} />
        <Stat label="Needs approval" value={status.needsApproval} tone={status.needsApproval > 0 ? "warn" : "neutral"} />
        <Stat label="Rules for review" value={status.rulesForReview} tone={status.rulesForReview > 0 ? "warn" : "neutral"} />
        <Stat label="Active rules" value={status.activeRules} tone={status.activeRules > 0 ? "active" : "neutral"} />
      </Surface>

      <div className="mt-4 grid gap-4 lg:grid-cols-[200px_1fr_300px]">
        {/* 1. Agent rail */}
        <nav aria-label="Agents" className="space-y-1.5">
          <AgentRailItem label="All agents" initial="◆" selected={selected === "all"} onClick={() => setSelected("all")} sub={`${status.connectedAgents} connected`} />
          {agents.map((a) => (
            <AgentRailItem
              key={a.key}
              label={a.label}
              initial={a.initial}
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
              <AgentDetail agent={selectedAgent} tab={tab} activeRules={visibleActiveRules} proof={proof} demoProof={demoProof} demoLabel={demoLabel} />
            ) : (
              <AllAgentsDetail tab={tab} agents={agents} allRuns={allRuns} allSessions={allSessions} activeRules={activeRules} proof={proof} demoProof={demoProof} demoLabel={demoLabel} />
            )}
          </div>
        </section>

        {/* 3. Inspector — selection-aware context + approval queue. Sticky on
            desktop so the queue stays in view while the center scrolls. */}
        <aside aria-label="Needs approval" className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <Surface variant="elevated" className="p-3">
            <div className="flex items-center gap-2">
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold"
                style={{ background: "var(--ol-accent-soft)", color: "var(--ol-accent-text)" }}
              >
                {selectedAgent ? selectedAgent.initial : "◆"}
              </span>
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

function AgentDetail({ agent, tab, activeRules, proof, demoProof, demoLabel }: {
  agent: AgentView; tab: Tab; activeRules: WsRule[];
  proof: { baseline_run_id: string; later_run_id: string; honest_verdict: string } | null;
  demoProof: DemoProofView; demoLabel: string;
}) {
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
        <ReadinessBadge readiness={agent.readiness} />
      </div>

      {!agent.connected && <NotConnected agentKey={agent.key} setupCommand={agent.setupCommand} />}

      <WorkflowSteps agent={agent} />

      <div className="mt-5">
        {tab === "now" && <NowTab agent={agent} />}
        {tab === "runs" && <RunsList runs={agent.runs} emptyHint="No runs for this agent yet. Start one with npx oathlock run start." />}
        {tab === "evidence" && <EvidenceList sessions={agent.sessions} />}
        {tab === "rules" && <RulesTab reviewRules={agent.reviewRules} activeRules={activeRules} agent={agent} />}
        {tab === "proof" && <ProofTab proof={proof} demoProof={demoProof} demoLabel={demoLabel} />}
      </div>
    </div>
  );
}

function AllAgentsDetail({ tab, agents, allRuns, allSessions, activeRules, proof, demoProof, demoLabel }: {
  tab: Tab; agents: AgentView[]; allRuns: WsRun[]; allSessions: WsSession[]; activeRules: WsRule[];
  proof: { baseline_run_id: string; later_run_id: string; honest_verdict: string } | null;
  demoProof: DemoProofView; demoLabel: string;
}) {
  return (
    <div>
      <h2 className="text-lg font-semibold text-[color:var(--ol-text-primary)]">All agents</h2>
      <p className="mt-0.5 text-[12px] text-[color:var(--ol-text-muted)]">Pick an agent on the left to focus its workspace. Below is the workspace across all agents.</p>
      <div className="mt-5">
        {tab === "now" && (
          <div className="grid gap-2 sm:grid-cols-2">
            {agents.map((a) => (
              <Surface key={a.key} variant="row" className="p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[color:var(--ol-text-primary)]">{a.label}</span>
                  <StatusLozenge tone={LIVENESS_LOZ[a.liveness] ?? "neutral"} dot>
                    {LIVENESS_LABEL[a.liveness]}
                  </StatusLozenge>
                </div>
                <Meta className="mt-1.5">
                  <span>{a.runs.length} runs</span>
                  <span>{a.pendingApprovals} to review</span>
                  <span>{a.activeRulesCount} active rules</span>
                </Meta>
              </Surface>
            ))}
          </div>
        )}
        {tab === "runs" && <RunsList runs={allRuns} emptyHint="No runs yet. Start one with npx oathlock run start." />}
        {tab === "evidence" && <EvidenceList sessions={allSessions} />}
        {tab === "rules" && <RulesTab reviewRules={agents.flatMap((a) => a.reviewRules)} activeRules={activeRules} />}
        {tab === "proof" && <ProofTab proof={proof} demoProof={demoProof} demoLabel={demoLabel} />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

function NowTab({ agent }: { agent: AgentView }) {
  const latest = agent.runs[0];
  const latestSession = agent.sessions[0];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <MiniPanel title="Current run state">
        {latest
          ? <p className="text-[12px] text-[color:var(--ol-text-secondary)]">{latest.task_title || "Run"} — <span className="text-[color:var(--ol-text-secondary)]">{latest.status}</span>{latest.current_phase ? `, phase: ${latest.current_phase}` : ""}</p>
          : <p className="text-[12px] text-[color:var(--ol-text-muted)]">No runs yet.</p>}
      </MiniPanel>
      <MiniPanel title="Next recommended action"><p className="text-[12px] text-[color:var(--ol-text-secondary)]">{nextAction(agent)}</p></MiniPanel>
      <MiniPanel title="Approval queue">
        <p className="text-[12px] text-[color:var(--ol-text-secondary)]">{agent.pendingApprovals > 0 ? `${agent.pendingApprovals} rule(s) to review (see the inspector).` : "Nothing waiting on approval."}</p>
      </MiniPanel>
      <MiniPanel title="Active rules">
        <p className="text-[12px] text-[color:var(--ol-text-secondary)]">{agent.activeRulesCount} active workspace rule(s) returned by <Cmd>npx oathlock rules</Cmd>.</p>
      </MiniPanel>
      <MiniPanel title="Latest run-linked session">
        {latestSession
          ? <p className="text-[12px] text-[color:var(--ol-text-secondary)]">{latestSession.summary || "Session"} · source: {latestSession.source_quality || "unknown"} · {latestSession.findings_count ?? 0} findings</p>
          : <p className="text-[12px] text-[color:var(--ol-text-muted)]">No run-linked session yet.</p>}
      </MiniPanel>
      <MiniPanel title="Run B readiness">
        <ReadinessBadge readiness={agent.readiness} />
        <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">{agent.readiness.detail}</p>
      </MiniPanel>
    </div>
  );
}

function RunsList({ runs, emptyHint }: { runs: WsRun[]; emptyHint: string }) {
  if (runs.length === 0) return <Empty>{emptyHint}</Empty>;
  return (
    <div className="space-y-2">
      {runs.map((r) => (
        <Surface key={r.id} variant="row" className="p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="truncate text-sm text-[color:var(--ol-text-primary)]">{r.task_title || "Run"}</div>
            <StatusLozenge tone={runTone(r.status)}>{r.status}</StatusLozenge>
          </div>
          <Meta className="mt-1.5">
            <span>run {short(r.id)}</span>
            <span>{r.current_phase ? `phase: ${r.current_phase}` : "—"}</span>
            <span>{r.rules_loaded_count} rules loaded</span>
            <span>seen {rel(r.last_seen_at)}</span>
          </Meta>
        </Surface>
      ))}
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

function RulesTab({ reviewRules, activeRules, agent }: { reviewRules: WsRule[]; activeRules: WsRule[]; agent?: AgentView }) {
  const router = useRouter();
  const unassigned = agent?.unassignedCandidates ?? [];
  return (
    <div className="space-y-4">
      <RuleDraftTools onChanged={() => router.refresh()} />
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
              <Surface key={r.id} variant="row" className="p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[color:var(--ol-text-primary)]">{r.title}</span>
                  <StatusLozenge tone="active" dot>Active</StatusLozenge>
                </div>
                <Meta className="mt-1.5">
                  <span>{r.ruleType}</span>
                  {r.promotedAt && <span>promoted {rel(r.promotedAt)}</span>}
                </Meta>
              </Surface>
            ))}
          </div>
        ) : (
          <Empty>No active rules yet. Promote a reviewed rule to make it available to agents.</Empty>
        )}
      </div>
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
      <div className="text-[10px] uppercase tracking-wide text-[color:var(--ol-text-muted)]">{label}</div>
      <div className="ol-num mt-0.5 text-[20px] font-semibold leading-none" style={{ color: valueColor }}>
        {value}
      </div>
    </div>
  );
}

function AgentRailItem({ label, initial, selected, onClick, liveness, pending, activeRules, sub }: {
  label: string; initial: string; selected: boolean; onClick: () => void;
  liveness?: string; pending?: number; activeRules?: number; sub: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className="relative w-full rounded-lg border p-2.5 text-left transition-colors"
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
      <div className="flex items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold" style={{ background: "var(--ol-surface-3)", color: "var(--ol-text-secondary)" }}>{initial}</span>
        <span className="truncate text-[13px] font-medium text-[color:var(--ol-text-primary)]">{label}</span>
        {liveness && (
          <span
            className="ml-auto h-1.5 w-1.5 rounded-full"
            style={{ background: liveness === "active" ? "var(--ol-ok)" : liveness === "stale" ? "var(--ol-warn)" : "var(--ol-border-strong)" }}
            aria-hidden
          />
        )}
      </div>
      <Meta className="mt-1 pl-8">
        <span>{sub}</span>
        {typeof pending === "number" && pending > 0 && <span style={{ color: "var(--ol-warn)" }}>{pending} to review</span>}
        {typeof activeRules === "number" && activeRules > 0 && <span style={{ color: "var(--ol-accent-text)" }}>{activeRules} active</span>}
      </Meta>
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

function ReviewRuleCard({
  rule,
  targetConnectionId,
  agentLabel,
  source = "run-linked",
}: {
  rule: WsRule;
  targetConnectionId?: string | null;
  agentLabel?: string;
  source?: "run-linked" | "legacy / unlinked";
}) {
  const unassigned = source === "legacy / unlinked";
  const sourceLabel = unassigned ? rule.sourceSessionName || "legacy / unlinked" : rule.sourceSessionName || "agent session";
  const draft = /^manual$|^import:/i.test(sourceLabel);
  // A target connection is required to promote (adopt) — disconnected agents do
  // not receive promote actions.
  const canPromote = Boolean(targetConnectionId);
  return (
    <Surface variant="row" className="p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-[color:var(--ol-text-primary)]">{rule.title}</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <StatusLozenge tone={draft ? "draft" : "review"} dot={!draft}>
              {draft ? "Draft" : unassigned ? "Candidate" : "Needs review"}
            </StatusLozenge>
            <StatusLozenge>source: {sourceLabel}</StatusLozenge>
            {!unassigned && rule.sourceReportId && <StatusLozenge tone="info">src {short(rule.sourceReportId)}</StatusLozenge>}
          </div>
          {rule.evidenceSummary && <p className="mt-2 text-[11px] leading-relaxed text-[color:var(--ol-text-muted)]">{rule.evidenceSummary}</p>}
          <p className="mt-1.5 text-[10px] text-[color:var(--ol-text-faint)]">Active rules are fetched by agents during npx oathlock rules.</p>
        </div>
        {canPromote ? (
          <PromoteRuleButton ruleId={rule.id} targetConnectionId={targetConnectionId} agentLabel={agentLabel} />
        ) : (
          <span className="shrink-0 text-right text-[10px] leading-snug text-[color:var(--ol-text-faint)]">
            Connect this agent to promote
          </span>
        )}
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

function MiniPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Surface variant="row" className="p-3">
      <div className="mb-1 text-[10px] uppercase tracking-wide text-[color:var(--ol-text-faint)]">{title}</div>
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
