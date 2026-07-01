"use client";

import { type FormEvent, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import PromoteRuleButton from "@/components/product/PromoteRuleButton";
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

const LIVENESS_TONE: Record<string, string> = {
  active: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200",
  stale: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  not_seen: "border-white/[0.08] bg-white/[0.04] text-zinc-400",
  none: "border-white/[0.08] bg-white/[0.03] text-zinc-500",
};
const LIVENESS_LABEL: Record<string, string> = {
  active: "Connected",
  stale: "Stale",
  not_seen: "Connected, not seen yet",
  none: "Not connected",
};
const READINESS_TONE: Record<string, string> = {
  ready: "border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-200",
  blocked: "border-red-400/25 bg-red-400/[0.08] text-red-200",
  mismatch: "border-amber-400/25 bg-amber-400/[0.08] text-amber-200",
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
      {/* Status strip — compact pills, not cards. */}
      <div className="flex flex-wrap gap-2">
        <StatusPill label="Connected agents" value={status.connectedAgents} />
        <StatusPill label="Active runs" value={status.activeRuns} tone={status.activeRuns > 0 ? "live" : "neutral"} />
        <StatusPill label="Needs approval" value={status.needsApproval} tone={status.needsApproval > 0 ? "warn" : "neutral"} />
        <StatusPill label="Rules for review" value={status.rulesForReview} tone={status.rulesForReview > 0 ? "warn" : "neutral"} />
        <StatusPill label="Active rules" value={status.activeRules} tone={status.activeRules > 0 ? "good" : "neutral"} />
      </div>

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
          <div className="flex gap-1 border-b border-white/[0.06]" role="tablist" aria-label="Agent detail">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={`-mb-px border-b-2 px-3 py-2 text-[12px] transition-colors ${
                  tab === t.key ? "border-emerald-400/70 text-zinc-100" : "border-transparent text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {t.label}
                {tabBadge(t.key) !== null && (
                  <span className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[9px] tabular-nums ${t.key === "rules" ? "bg-amber-400/15 text-amber-200" : "bg-white/[0.08] text-zinc-400"}`}>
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

        {/* 3. Approval drawer */}
        <aside aria-label="Needs approval" className="space-y-3">
          <h2 className="text-sm font-semibold text-zinc-200">Needs approval</h2>
          <Drawer title="Connection approvals">
            <p className="text-[11px] leading-relaxed text-zinc-500">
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
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                      Unassigned rule candidates
                    </div>
                    <p className="mb-2 text-[11px] leading-relaxed text-zinc-500">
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
              <p className="text-[11px] leading-relaxed text-zinc-500">
                No pending approvals{selectedAgent ? " for this agent" : ""}. Next action depends on the selected agent state.
              </p>
            )}
          </Drawer>
          <Drawer title="Evidence needing review">
            {(selectedAgent?.sessions ?? allSessions).length > 0 ? (
              <p className="text-[11px] leading-relaxed text-zinc-500">Open the Evidence tab to review source quality and findings before promoting a recommendation.</p>
            ) : (
              <p className="text-[11px] leading-relaxed text-zinc-500">No run-linked evidence yet.</p>
            )}
          </Drawer>
        </aside>
      </div>

      {/* Advanced / legacy data — collapsed, at the bottom, clearly labeled. */}
      {(legacyRecommendations.length > 0 || legacySessions.length > 0) && (
        <details className="mt-6 rounded-xl border border-dashed border-white/10 p-4">
          <summary className="cursor-pointer text-[12px] font-medium text-zinc-400">
            Advanced / legacy data ({legacyRecommendations.length + legacySessions.length})
          </summary>
          <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
            Archived submissions and recommendations are shown here for debugging. Actionable rule
            candidates appear in the selected agent&apos;s approval flow above (drawer and Rules tab).
          </p>
          {legacyRecommendations.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 text-[10px] uppercase tracking-wide text-zinc-600">
                Archived recommendations (promote from the selected agent above)
              </div>
              <div className="space-y-2">
                {legacyRecommendations.map((r) => (
                  <div key={r.id} className="rounded-lg bg-white/[0.02] p-3">
                    <div className="text-sm text-zinc-300">{r.title}</div>
                    <div className="mt-1 font-mono text-[10px] text-zinc-600">{r.ruleType} · legacy / unlinked · candidate</div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {legacySessions.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 text-[10px] uppercase tracking-wide text-zinc-600">Legacy / unlinked sessions</div>
              <div className="space-y-2">
                {legacySessions.map((s) => (
                  <div key={s.id} className="rounded-lg bg-white/[0.02] p-3">
                    <div className="truncate text-sm text-zinc-400">{s.summary || "Session"}</div>
                    <div className="mt-1 font-mono text-[10px] text-zinc-600">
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
          <h2 className="text-lg font-semibold text-zinc-100">{agent.label}</h2>
          <div className="mt-0.5 text-[12px] text-zinc-500">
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
      <h2 className="text-lg font-semibold text-zinc-100">All agents</h2>
      <p className="mt-0.5 text-[12px] text-zinc-500">Pick an agent on the left to focus its workspace. Below is the workspace across all agents.</p>
      <div className="mt-5">
        {tab === "now" && (
          <div className="grid gap-2 sm:grid-cols-2">
            {agents.map((a) => (
              <div key={a.key} className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-zinc-200">{a.label}</span>
                  <span className={`rounded-full border px-2 py-0.5 text-[10px] ${LIVENESS_TONE[a.liveness]}`}>{LIVENESS_LABEL[a.liveness]}</span>
                </div>
                <div className="mt-1 font-mono text-[10px] text-zinc-600">{a.runs.length} runs · {a.pendingApprovals} to review · {a.activeRulesCount} active rules</div>
              </div>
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
          ? <p className="text-[12px] text-zinc-400">{latest.task_title || "Run"} — <span className="text-zinc-300">{latest.status}</span>{latest.current_phase ? `, phase: ${latest.current_phase}` : ""}</p>
          : <p className="text-[12px] text-zinc-500">No runs yet.</p>}
      </MiniPanel>
      <MiniPanel title="Next recommended action"><p className="text-[12px] text-zinc-400">{nextAction(agent)}</p></MiniPanel>
      <MiniPanel title="Approval queue">
        <p className="text-[12px] text-zinc-400">{agent.pendingApprovals > 0 ? `${agent.pendingApprovals} rule(s) to review (see the right drawer).` : "Nothing waiting on approval."}</p>
      </MiniPanel>
      <MiniPanel title="Active rules">
        <p className="text-[12px] text-zinc-400">{agent.activeRulesCount} active workspace rule(s) returned by <Cmd>npx oathlock rules</Cmd>.</p>
      </MiniPanel>
      <MiniPanel title="Latest run-linked session">
        {latestSession
          ? <p className="text-[12px] text-zinc-400">{latestSession.summary || "Session"} · source: {latestSession.source_quality || "unknown"} · {latestSession.findings_count ?? 0} findings</p>
          : <p className="text-[12px] text-zinc-500">No run-linked session yet.</p>}
      </MiniPanel>
      <MiniPanel title="Run B readiness">
        <ReadinessBadge readiness={agent.readiness} />
        <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">{agent.readiness.detail}</p>
      </MiniPanel>
    </div>
  );
}

function RunsList({ runs, emptyHint }: { runs: WsRun[]; emptyHint: string }) {
  if (runs.length === 0) return <Empty>{emptyHint}</Empty>;
  return (
    <div className="space-y-2">
      {runs.map((r) => (
        <div key={r.id} className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
          <div className="flex items-start justify-between gap-2">
            <div className="truncate text-sm text-zinc-200">{r.task_title || "Run"}</div>
            <span className="shrink-0 rounded-full border border-white/[0.08] bg-white/[0.035] px-2 py-0.5 text-[10px] text-zinc-400">{r.status}</span>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
            <span>run {short(r.id)}</span>
            <span>{r.current_phase ? `phase: ${r.current_phase}` : "—"}</span>
            <span>{r.rules_loaded_count} rules loaded</span>
            <span>seen {rel(r.last_seen_at)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function EvidenceList({ sessions }: { sessions: WsSession[] }) {
  if (sessions.length === 0)
    return <Empty>No run-linked sessions yet. Approved submissions appear here after npx oathlock submit-session completes inside a visible run.</Empty>;
  return (
    <div className="space-y-2">
      {sessions.map((s) => (
        <div key={s.id} className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
          <div className="flex items-start justify-between gap-2">
            <div className="truncate text-sm text-zinc-200">{s.summary || "Session analyzed"}</div>
            {s.runId && <span className="shrink-0 rounded-full border border-sky-400/20 bg-sky-400/[0.07] px-2 py-0.5 text-[10px] text-sky-200">run {short(s.runId)}</span>}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
            <span>source: {s.source_quality || "unknown"}</span>
            <span>{s.findings_count ?? 0} findings</span>
            <span>{(s.rules_generated ?? 0) > 0 ? `${s.rules_generated} rule rec.` : "no rule recommended"}</span>
          </div>
        </div>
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
        <div className="mb-1 text-[12px] font-semibold text-zinc-200">Rules for review</div>
        <p className="mb-2 text-[11px] text-zinc-500">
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
          <div className="mb-1 text-[12px] font-semibold text-zinc-200">Unassigned candidates</div>
          <p className="mb-2 text-[11px] text-zinc-500">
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
        <div className="mb-1 text-[12px] font-semibold text-zinc-200">Active rules</div>
        <p className="mb-2 text-[11px] text-zinc-500">
          These are the rules returned by <Cmd>npx oathlock rules</Cmd>{agent ? " for this agent workspace" : ""}.
        </p>
        {activeRules.length > 0 ? (
          <div className="space-y-2">
            {activeRules.map((r) => (
              <div key={r.id} className="rounded-lg border border-emerald-400/15 bg-emerald-400/[0.04] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-zinc-100">{r.title}</span>
                  <span className="shrink-0 rounded-full border border-emerald-400/25 bg-emerald-400/[0.08] px-2 py-0.5 text-[10px] text-emerald-200">Active</span>
                </div>
                <div className="mt-1 font-mono text-[10px] text-zinc-500">{r.ruleType}{r.promotedAt ? ` · promoted ${rel(r.promotedAt)}` : ""}</div>
              </div>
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
      <form onSubmit={submitManual} className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
        <div className="text-[12px] font-semibold text-zinc-200">Create rule</div>
        <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
          Human-written rules are saved as review drafts. Promote a draft to make it available through <Cmd>npx oathlock rules</Cmd>.
        </p>
        <label className="mt-3 block text-[10px] uppercase tracking-wide text-zinc-600">
          Title
          <input
            value={manualTitle}
            onChange={(e) => setManualTitle(e.target.value)}
            className="mt-1 w-full rounded-md border border-white/[0.08] bg-black/25 px-2 py-1.5 text-[12px] normal-case tracking-normal text-zinc-200 outline-none focus:border-emerald-400/45"
            required
          />
        </label>
        <label className="mt-2 block text-[10px] uppercase tracking-wide text-zinc-600">
          Rule text
          <textarea
            value={manualBody}
            onChange={(e) => setManualBody(e.target.value)}
            className="mt-1 min-h-24 w-full resize-y rounded-md border border-white/[0.08] bg-black/25 px-2 py-1.5 text-[12px] normal-case tracking-normal text-zinc-200 outline-none focus:border-emerald-400/45"
            required
          />
        </label>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <label className="block text-[10px] uppercase tracking-wide text-zinc-600">
            Scope/path patterns
            <input
              value={manualScope}
              onChange={(e) => setManualScope(e.target.value)}
              placeholder="src/**, scripts/**"
              className="mt-1 w-full rounded-md border border-white/[0.08] bg-black/25 px-2 py-1.5 text-[12px] normal-case tracking-normal text-zinc-200 outline-none focus:border-emerald-400/45"
            />
          </label>
          <label className="block text-[10px] uppercase tracking-wide text-zinc-600">
            Risk level
            <select
              value={manualRisk}
              onChange={(e) => setManualRisk(e.target.value)}
              className="mt-1 w-full rounded-md border border-white/[0.08] bg-black/25 px-2 py-1.5 text-[12px] normal-case tracking-normal text-zinc-200 outline-none focus:border-emerald-400/45"
            >
              <option value="">Not set</option>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </label>
        </div>
        <button
          type="submit"
          disabled={busy !== null}
          className="mt-3 rounded-md border border-emerald-400/25 bg-emerald-400/[0.08] px-3 py-1.5 text-[11px] font-medium text-emerald-200 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy === "manual" ? "Creating..." : "Create draft"}
        </button>
      </form>

      <form onSubmit={submitImport} className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
        <div className="text-[12px] font-semibold text-zinc-200">Import rules</div>
        <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
          Paste AGENTS.md, CLAUDE.md, Cursor rules, or repo instructions. Imports create review drafts only.
        </p>
        <label className="mt-3 block text-[10px] uppercase tracking-wide text-zinc-600">
          Source label
          <input
            value={importSource}
            onChange={(e) => setImportSource(e.target.value)}
            className="mt-1 w-full rounded-md border border-white/[0.08] bg-black/25 px-2 py-1.5 text-[12px] normal-case tracking-normal text-zinc-200 outline-none focus:border-emerald-400/45"
          />
        </label>
        <label className="mt-2 block text-[10px] uppercase tracking-wide text-zinc-600">
          Pasted instructions
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            className="mt-1 min-h-32 w-full resize-y rounded-md border border-white/[0.08] bg-black/25 px-2 py-1.5 text-[12px] normal-case tracking-normal text-zinc-200 outline-none focus:border-emerald-400/45"
            required
          />
        </label>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <label className="block text-[10px] uppercase tracking-wide text-zinc-600">
            Scope/path patterns
            <input
              value={importScope}
              onChange={(e) => setImportScope(e.target.value)}
              placeholder="app/**, api/**"
              className="mt-1 w-full rounded-md border border-white/[0.08] bg-black/25 px-2 py-1.5 text-[12px] normal-case tracking-normal text-zinc-200 outline-none focus:border-emerald-400/45"
            />
          </label>
          <label className="block text-[10px] uppercase tracking-wide text-zinc-600">
            Risk level
            <select
              value={importRisk}
              onChange={(e) => setImportRisk(e.target.value)}
              className="mt-1 w-full rounded-md border border-white/[0.08] bg-black/25 px-2 py-1.5 text-[12px] normal-case tracking-normal text-zinc-200 outline-none focus:border-emerald-400/45"
            >
              <option value="">Not set</option>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </label>
        </div>
        <button
          type="submit"
          disabled={busy !== null}
          className="mt-3 rounded-md border border-sky-400/25 bg-sky-400/[0.08] px-3 py-1.5 text-[11px] font-medium text-sky-200 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy === "import" ? "Importing..." : "Import drafts"}
        </button>
      </form>
      {status && (
        <div
          role={status.tone === "error" ? "alert" : "status"}
          className={`lg:col-span-2 rounded-md border px-3 py-2 text-[11px] ${
            status.tone === "ok"
              ? "border-emerald-400/25 bg-emerald-400/[0.07] text-emerald-200"
              : "border-red-400/25 bg-red-400/[0.07] text-red-200"
          }`}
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
      <div className="rounded-lg bg-white/[0.025] p-3 text-[12px] text-zinc-400 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
        <div className="text-zinc-300">Run A {short(proof.baseline_run_id)} → Run B {short(proof.later_run_id)}</div>
        <p className="mt-1 leading-relaxed">{proof.honest_verdict}</p>
      </div>
    );
  }
  return (
    <>
      <Empty>Two-run proof appears after a later run loads an active rule and submits evidence.</Empty>
      <details className="mt-3 rounded-lg border border-dashed border-white/10 p-3">
        <summary className="cursor-pointer text-[11px] text-zinc-500">Show synthetic example</summary>
        <div className="mt-2">
          <span className="inline-flex rounded-full border border-amber-400/20 bg-amber-400/[0.07] px-2 py-0.5 text-[10px] text-amber-200">{demoLabel} — not real data</span>
          <div className="mt-2 text-[12px] text-zinc-400">
            <div className="text-zinc-300">{demoProof.rule}</div>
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

function StatusPill({ label, value, tone = "neutral" }: { label: string; value: number; tone?: "neutral" | "good" | "warn" | "live" }) {
  const toneCls = tone === "good" ? "text-emerald-300" : tone === "warn" ? "text-amber-300" : tone === "live" ? "text-sky-300" : "text-zinc-300";
  return (
    <div className="inline-flex items-center gap-2 rounded-full bg-white/[0.04] px-3 py-1 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
      <span className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</span>
      <span className={`text-[12px] font-semibold tabular-nums ${toneCls}`}>{value}</span>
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
      className={`w-full rounded-lg p-2.5 text-left transition-all hover:-translate-y-px hover:bg-white/[0.05] ${
        selected ? "bg-white/[0.06] shadow-[inset_0_0_0_1px_rgba(110,231,183,0.25)]" : "shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]"
      }`}
    >
      <div className="flex items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white/[0.06] text-[10px] font-semibold text-zinc-300">{initial}</span>
        <span className="truncate text-[13px] font-medium text-zinc-200">{label}</span>
        {liveness && <span className={`ml-auto h-1.5 w-1.5 rounded-full ${liveness === "active" ? "bg-emerald-400" : liveness === "stale" ? "bg-amber-400" : "bg-zinc-600"}`} aria-hidden />}
      </div>
      <div className="mt-1 flex items-center gap-2 pl-8 font-mono text-[9px] text-zinc-600">
        <span>{sub}</span>
        {typeof pending === "number" && pending > 0 && <span className="text-amber-300/80">{pending} to review</span>}
        {typeof activeRules === "number" && activeRules > 0 && <span className="text-emerald-300/70">{activeRules} active</span>}
      </div>
    </button>
  );
}

function ReadinessBadge({ readiness }: { readiness: AgentView["readiness"] }) {
  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-medium ${READINESS_TONE[readiness.state]}`}>{readiness.title}</span>;
}

function NotConnected({ agentKey, setupCommand }: { agentKey: string; setupCommand: string }) {
  return (
    <div className="mt-3 rounded-lg border border-white/[0.08] bg-white/[0.02] p-3">
      <div className="text-sm font-medium text-zinc-200">Not connected</div>
      <p className="mt-1 text-[12px] text-zinc-500">Connect this agent to start collecting approved session evidence.</p>
      <div className="mt-2 flex items-center gap-2">
        <code className="flex-1 truncate rounded bg-black/30 px-2 py-1 font-mono text-[11px] text-zinc-300">{setupCommand}</code>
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
  const steps: Array<{ label: string; state: "done" | "current" | "needs" | "blocked" | "empty" }> = [
    { label: "Connect agent", state: agent.connected ? "done" : "needs" },
    { label: "Start run", state: hasRun ? "done" : agent.connected ? "current" : "empty" },
    { label: "Submit evidence", state: hasSession ? "done" : hasRun ? "current" : "empty" },
    { label: "Review rules", state: hasReview ? "needs" : hasSession ? "current" : "empty" },
    { label: "Active rules", state: hasActive ? "done" : hasReview ? "current" : "empty" },
    { label: "Later proof", state: hasActive ? "current" : "blocked" },
  ];
  const tone: Record<string, string> = {
    done: "text-emerald-300 border-emerald-400/25 bg-emerald-400/[0.06]",
    current: "text-sky-300 border-sky-400/25 bg-sky-400/[0.06]",
    needs: "text-amber-300 border-amber-400/25 bg-amber-400/[0.06]",
    blocked: "text-red-300 border-red-400/20 bg-red-400/[0.05]",
    empty: "text-zinc-500 border-white/[0.07] bg-white/[0.02]",
  };
  return (
    <ol className="mt-4 flex flex-wrap gap-1.5">
      {steps.map((s, i) => (
        <li key={s.label} className={`rounded-full border px-2.5 py-1 text-[10px] ${tone[s.state]}`}>{i + 1}. {s.label}</li>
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
    <div className="rounded-lg bg-white/[0.03] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-zinc-100">{rule.title}</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge tone="warn">{draft ? "Draft" : unassigned ? "Candidate" : "Needs review"}</Badge>
            <Badge tone="neutral">source: {sourceLabel}</Badge>
            {!unassigned && rule.sourceReportId && <Badge tone="sky">src {short(rule.sourceReportId)}</Badge>}
          </div>
          {rule.evidenceSummary && <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500">{rule.evidenceSummary}</p>}
          <p className="mt-1.5 text-[10px] text-zinc-600">Active rules are fetched by agents during npx oathlock rules.</p>
        </div>
        {canPromote ? (
          <PromoteRuleButton ruleId={rule.id} targetConnectionId={targetConnectionId} agentLabel={agentLabel} />
        ) : (
          <span className="shrink-0 text-right text-[10px] leading-snug text-zinc-600">
            Connect this agent to promote
          </span>
        )}
      </div>
    </div>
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
      className="shrink-0 rounded-md bg-white/[0.06] px-2 py-1 text-[10px] text-zinc-300 transition-colors hover:bg-white/[0.12]"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function Drawer({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">{title}</div>
      {children}
    </div>
  );
}

function MiniPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
      <div className="mb-1 text-[10px] uppercase tracking-wide text-zinc-600">{title}</div>
      {children}
    </div>
  );
}

function Badge({ tone, children }: { tone: "warn" | "neutral" | "sky"; children: React.ReactNode }) {
  const cls = tone === "warn" ? "border-amber-400/20 bg-amber-400/[0.07] text-amber-200"
    : tone === "sky" ? "border-sky-400/20 bg-sky-400/[0.07] text-sky-200"
    : "border-white/[0.08] bg-white/[0.04] text-zinc-400";
  return <span className={`rounded-full border px-1.5 py-0.5 text-[9px] ${cls}`}>{children}</span>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-[12px] leading-relaxed text-zinc-500">{children}</p>;
}

function Cmd({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-white/[0.06] px-1 py-0.5 font-mono text-[11px] text-zinc-300">{children}</code>;
}
