"use client";

import { useMemo, useState } from "react";
import PromoteRuleButton from "@/components/product/PromoteRuleButton";

export type AgentKindKey = "all" | "claude-code" | "codex" | "cursor" | "opencode" | "other";

export type AgentLaneConnection = {
  id: string;
  agentKind: string;
  repoHint: string;
  liveness: "active" | "stale" | "not_seen";
  livenessLabel: string;
  lastSeenAt: string | null;
};

export type AgentLaneRun = {
  id: string;
  agentKind: string | null;
  repoHint: string | null;
  taskTitle: string | null;
  status: string;
  currentPhase: string | null;
  rulesLoadedCount: number;
  latestSessionId: string | null;
  lastSeenAt: string;
};

export type AgentLaneSession = {
  id: string;
  agentKind: string | null;
  runId: string;
  runTaskTitle: string | null;
  sourceQuality: string | null;
  parserConfidence: string | null;
  findingsCount: number;
  rulesGenerated: number;
  summary: string | null;
  createdAt: string;
};

export type AgentLaneRule = {
  id: string;
  sourceReportId: string | null;
  sourceSessionName: string | null;
  title: string;
  ruleType: string;
  confidence: string;
  status: string;
  evidenceSummary: string;
  updatedAt: string;
  promotedAt: string | null;
};

export type AgentWorkspaceData = {
  connectedAgentsCount: number;
  activeRunsCount: number;
  pendingApprovalsCount: number;
  rulesForReviewCount: number;
  activeRulesCount: number;
  connections: AgentLaneConnection[];
  runs: AgentLaneRun[];
  linkedSessions: AgentLaneSession[];
  reviewRules: AgentLaneRule[];
  legacyReviewRules: AgentLaneRule[];
  activeRules: AgentLaneRule[];
  legacySessionsCount: number;
  legacyRecommendationsCount: number;
};

const AGENTS: Array<{ key: AgentKindKey; label: string; env: string }> = [
  { key: "all", label: "All agents", env: "other" },
  { key: "claude-code", label: "Claude Code", env: "claude-code" },
  { key: "codex", label: "Codex", env: "codex" },
  { key: "cursor", label: "Cursor", env: "cursor" },
  { key: "opencode", label: "OpenCode", env: "other" },
  { key: "other", label: "Other", env: "other" },
];

const FLOW_STEPS = ["Connected", "Run started", "Evidence submitted", "Rules reviewed", "Active rules", "Later proof"] as const;
const DISCONNECTED_FLOW_STEPS = ["Not connected", "Run started", "Evidence submitted", "Rules reviewed", "Active rules", "Later proof"] as const;

export default function AgentWorkspaceClient({ data }: { data: AgentWorkspaceData }) {
  const [selected, setSelected] = useState<AgentKindKey>("all");
  const visibleAgents = selected === "all" ? AGENTS.filter((a) => a.key !== "all") : AGENTS.filter((a) => a.key === selected);
  const evidenceNoRule = data.linkedSessions.filter((s) => s.findingsCount > 0 && s.rulesGenerated === 0);

  return (
    <>
      <div className="mt-5 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
        <StatusTile label="Connected agents" value={data.connectedAgentsCount} />
        <StatusTile label="Active runs" value={data.activeRunsCount} />
        <StatusTile label="Pending approvals" value={data.pendingApprovalsCount} />
        <StatusTile label="Rules for review" value={data.rulesForReviewCount} />
        <StatusTile label="Active rules" value={data.activeRulesCount} />
      </div>

      <div className="mt-5 flex gap-1 overflow-x-auto rounded-lg bg-white/[0.025] p-1 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
        {AGENTS.map((agent) => (
          <button
            key={agent.key}
            type="button"
            onClick={() => setSelected(agent.key)}
            className={`shrink-0 rounded-md px-3 py-1.5 text-[12px] transition-colors ${
              selected === agent.key ? "bg-white/[0.11] text-zinc-100" : "text-zinc-500 hover:bg-white/[0.05] hover:text-zinc-300"
            }`}
            aria-pressed={selected === agent.key}
          >
            {agent.label}
          </button>
        ))}
      </div>

      <section className="mt-5 rounded-xl bg-white/[0.025] p-4 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">Approval center</h2>
            <p className="mt-1 text-[12px] text-zinc-500">Human actions that unblock the agent loop.</p>
          </div>
          <Badge tone={data.rulesForReviewCount > 0 ? "review" : "none"}>
            {data.rulesForReviewCount > 0 ? `${data.rulesForReviewCount} rule approval${data.rulesForReviewCount === 1 ? "" : "s"}` : "no rule approvals"}
          </Badge>
        </div>

        <div className="mt-4 grid gap-3 lg:grid-cols-3">
          <ApprovalColumn title="Connection approvals">
            <p className="text-[12px] leading-relaxed text-zinc-500">
              Pending agent claims are approved from their claim link. This workspace does not list
              unapproved claims here because they are not workspace-bound until the human approves them.
            </p>
          </ApprovalColumn>

          <ApprovalColumn title="Rule approvals">
            {data.reviewRules.length > 0 ? (
              <div className="space-y-2">
                {data.reviewRules.slice(0, 4).map((rule) => (
                  <RuleReviewCard key={rule.id} rule={rule} compact />
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-zinc-500">No reviewed rule candidates are waiting.</p>
            )}
          </ApprovalColumn>

          <ApprovalColumn title="Evidence review">
            {evidenceNoRule.length > 0 ? (
              <div className="space-y-2">
                {evidenceNoRule.slice(0, 3).map((session) => (
                  <div key={session.id} className="rounded-lg bg-white/[0.025] p-3">
                    <div className="text-[12px] text-zinc-300">{session.runTaskTitle || session.summary || "Session evidence"}</div>
                    <div className="mt-1 font-mono text-[10px] text-zinc-600">
                      {session.findingsCount} findings · no rule promoted
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-zinc-500">No run-linked evidence is waiting without a rule candidate.</p>
            )}
          </ApprovalColumn>
        </div>
      </section>

      <section className="mt-5 space-y-3">
        {visibleAgents.map((agent) => (
          <AgentLane key={agent.key} agent={agent} data={data} />
        ))}
      </section>
    </>
  );
}

function AgentLane({
  agent,
  data,
}: {
  agent: { key: AgentKindKey; label: string; env: string };
  data: AgentWorkspaceData;
}) {
  const [open, setOpen] = useState(agent.key === "codex" || agent.key === "claude-code");
  const scoped = useMemo(() => scopeForAgent(agent.key, data), [agent.key, data]);
  const latestRun = scoped.runs[0] ?? null;
  const latestSession = scoped.sessions[0] ?? null;
  const hasLaterProof = scoped.runs.some((r) => r.rulesLoadedCount > 0 && Boolean(r.latestSessionId));
  const nextAction = nextRecommendedAction(scoped, hasLaterProof);
  const command = `$env:OATHLOCK_AGENT_KIND="${agent.env}"; npx oathlock init`;
  const flowSteps = scoped.connection ? FLOW_STEPS : DISCONNECTED_FLOW_STEPS;

  return (
    <article className="rounded-xl bg-white/[0.025] p-4 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]" data-agent-lane={agent.key}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-start justify-between gap-4 text-left">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-zinc-100">{agent.label}</h2>
            <Badge tone={scoped.connection ? livenessTone(scoped.connection.liveness) : "none"}>
              {scoped.connection?.livenessLabel ?? "not connected"}
            </Badge>
            {agent.key === "codex" && scoped.sessions.length > 0 && scoped.reviewRules.length > 0 && scoped.activeRules.length === 0 && (
              <Badge tone="review">Run B blocked</Badge>
            )}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
            <span>{scoped.connection?.repoHint ?? "no connected repo"}</span>
            <span>last seen {rel(scoped.connection?.lastSeenAt ?? null)}</span>
            {latestRun && <span>run {shortId(latestRun.id)}</span>}
          </div>
        </div>
        <span className="text-[11px] text-zinc-500">{open ? "Collapse" : "Expand"}</span>
      </button>

      <div className="mt-4 overflow-x-auto">
        <div className="grid min-w-[760px] grid-cols-6 gap-2">
          {flowSteps.map((step) => (
            <FlowStep key={step} label={step} state={flowState(step, scoped, hasLaterProof)} />
          ))}
        </div>
      </div>

      {open && (
        <div className="mt-4 grid gap-3 lg:grid-cols-[1.1fr_1fr_1fr]">
          <div className="rounded-lg bg-black/10 p-3">
            <div className="text-[10px] uppercase tracking-wide text-zinc-600">Current agent state</div>
            {latestRun ? (
              <div className="mt-2">
                <div className="text-sm text-zinc-200">{latestRun.taskTitle || "Untitled run"}</div>
                <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
                  <span>{latestRun.status}</span>
                  <span>{latestRun.currentPhase || "no phase"}</span>
                  <span>{latestRun.rulesLoadedCount} rules loaded</span>
                  <span>{rel(latestRun.lastSeenAt)}</span>
                </div>
              </div>
            ) : scoped.connection ? (
              <p className="mt-2 text-[12px] text-zinc-500">
                No visible run yet. Run <Code>npx oathlock run start --task &quot;...&quot;</Code>.
              </p>
            ) : (
              <div className="mt-2">
                <p className="text-[12px] text-zinc-500">No data for this agent yet.</p>
                <p className="mt-1 text-[12px] text-zinc-500">
                  Connect this agent to start collecting approved session evidence.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Code>{command}</Code>
                  <CopyButton text={command} />
                </div>
              </div>
            )}
          </div>

          <div className="rounded-lg bg-black/10 p-3">
            <div className="text-[10px] uppercase tracking-wide text-zinc-600">Latest evidence</div>
            {latestSession ? (
              <div className="mt-2">
                <div className="text-sm text-zinc-200">{latestSession.runTaskTitle || latestSession.summary || "Submitted session"}</div>
                <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
                  <span>run {shortId(latestSession.runId)}</span>
                  <span>{latestSession.sourceQuality || "unknown"} source</span>
                  {latestSession.parserConfidence && <span>{latestSession.parserConfidence} parser</span>}
                  <span>{latestSession.findingsCount} findings</span>
                  <span>{latestSession.rulesGenerated > 0 ? `${latestSession.rulesGenerated} rule rec.` : "no rule recommended"}</span>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-[12px] text-zinc-500">No run-linked submitted evidence yet.</p>
            )}
          </div>

          <div className="rounded-lg bg-black/10 p-3">
            <div className="text-[10px] uppercase tracking-wide text-zinc-600">Next action</div>
            <p className="mt-2 text-sm text-zinc-300">{nextAction}</p>
          </div>

          {scoped.reviewRules.length > 0 && (
            <div className="lg:col-span-3">
              <div className="mb-2 text-[10px] uppercase tracking-wide text-zinc-600">Rules for review from this agent</div>
              <div className="grid gap-2 lg:grid-cols-2">
                {scoped.reviewRules.map((rule) => (
                  <RuleReviewCard key={rule.id} rule={rule} />
                ))}
              </div>
            </div>
          )}

          {scoped.activeRules.length > 0 && (
            <div className="lg:col-span-3">
              <div className="mb-2 text-[10px] uppercase tracking-wide text-zinc-600">Active rules for this workspace</div>
              <div className="grid gap-2 lg:grid-cols-2">
                {scoped.activeRules.slice(0, 4).map((rule) => (
                  <RuleActiveCard key={rule.id} rule={rule} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function scopeForAgent(kind: AgentKindKey, data: AgentWorkspaceData) {
  const match = (value: string | null | undefined) => normalizeAgentKind(value) === kind;
  const connection = data.connections.find((c) => match(c.agentKind)) ?? null;
  const runs = data.runs.filter((r) => match(r.agentKind));
  const sessions = data.linkedSessions.filter((s) => match(s.agentKind));
  const sessionIds = new Set(sessions.map((s) => s.id));
  const reviewRules = data.reviewRules.filter((r) => r.sourceReportId && sessionIds.has(r.sourceReportId));
  const activeRules = data.activeRules;
  return { connection, runs, sessions, reviewRules, activeRules };
}

function normalizeAgentKind(value: string | null | undefined): AgentKindKey {
  const v = (value || "other").toLowerCase();
  if (v === "claude-code" || v === "codex" || v === "cursor") return v;
  if (v === "opencode" || v === "open-code") return "opencode";
  return "other";
}

function flowState(
  step: (typeof FLOW_STEPS)[number] | (typeof DISCONNECTED_FLOW_STEPS)[number],
  scoped: ReturnType<typeof scopeForAgent>,
  hasLaterProof: boolean,
): "done" | "current" | "needs action" | "empty" {
  if (step === "Not connected") return "needs action";
  if (step === "Connected") return scoped.connection ? "done" : "needs action";
  if (step === "Run started") return scoped.runs.length > 0 ? "done" : scoped.connection ? "needs action" : "empty";
  if (step === "Evidence submitted") return scoped.sessions.length > 0 ? "done" : scoped.runs.length > 0 ? "current" : "empty";
  if (step === "Rules reviewed") return scoped.reviewRules.length > 0 ? "needs action" : scoped.sessions.length > 0 ? "done" : "empty";
  if (step === "Active rules") return scoped.activeRules.length > 0 ? "done" : scoped.reviewRules.length > 0 ? "needs action" : "empty";
  return hasLaterProof ? "done" : scoped.activeRules.length > 0 ? "current" : "empty";
}

function nextRecommendedAction(scoped: ReturnType<typeof scopeForAgent>, hasLaterProof: boolean): string {
  if (!scoped.connection) return "Connect this agent with the setup command.";
  if (scoped.runs.length === 0) return "Start a visible run from the connected repo.";
  if (scoped.sessions.length === 0) return "Submit approved, redacted evidence for the current run.";
  if (scoped.reviewRules.length > 0) return "Review and promote a rule to active. Run B should wait.";
  if (scoped.activeRules.length === 0) return "No active rule is available yet.";
  if (!hasLaterProof) return "Start a later run after loading active rules, then submit evidence.";
  return "Review the two-run proof.";
}

function RuleReviewCard({ rule, compact = false }: { rule: AgentLaneRule; compact?: boolean }) {
  return (
    <div className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="text-sm font-medium text-zinc-200">{rule.title}</div>
            <Badge tone="review">needs review</Badge>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
            <span>{rule.ruleType}</span>
            <span>{rule.confidence} confidence</span>
            {rule.sourceReportId && <span>session {shortId(rule.sourceReportId)}</span>}
          </div>
          {!compact && rule.evidenceSummary && <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500">{rule.evidenceSummary}</p>}
        </div>
        <PromoteRuleButton ruleId={rule.id} />
      </div>
    </div>
  );
}

function RuleActiveCard({ rule }: { rule: AgentLaneRule }) {
  return (
    <div className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-sm font-medium text-zinc-200">{rule.title}</div>
        <Badge tone="active">active</Badge>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
        <span>{rule.ruleType}</span>
        {rule.sourceReportId && <span>session {shortId(rule.sourceReportId)}</span>}
        <span>updated {rel(rule.updatedAt)}</span>
      </div>
    </div>
  );
}

function FlowStep({ label, state }: { label: string; state: "done" | "current" | "needs action" | "empty" }) {
  const tone = {
    done: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200",
    current: "border-sky-400/20 bg-sky-400/[0.07] text-sky-200",
    "needs action": "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
    empty: "border-white/[0.08] bg-white/[0.02] text-zinc-500",
  }[state];
  return (
    <div className={`rounded-lg border px-3 py-2 ${tone}`}>
      <div className="text-[11px] font-medium">{label}</div>
      <div className="mt-1 text-[10px] opacity-80">{state}</div>
    </div>
  );
}

function ApprovalColumn({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-black/10 p-3">
      <div className="mb-2 text-[10px] uppercase tracking-wide text-zinc-600">{title}</div>
      {children}
    </div>
  );
}

function StatusTile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg bg-white/[0.025] px-3 py-2 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
      <div className="text-[10px] uppercase tracking-wide text-zinc-600">{label}</div>
      <div className="mt-1 font-mono text-lg text-zinc-200">{value}</div>
    </div>
  );
}

const BADGE_TONE = {
  active: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200",
  review: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  legacy: "border-white/[0.08] bg-white/[0.035] text-zinc-400",
  stale: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  none: "border-white/[0.08] bg-white/[0.035] text-zinc-500",
} as const;

function Badge({ tone, children }: { tone: keyof typeof BADGE_TONE; children: React.ReactNode }) {
  return <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] ${BADGE_TONE[tone]}`}>{children}</span>;
}

function livenessTone(liveness: AgentLaneConnection["liveness"]): keyof typeof BADGE_TONE {
  return liveness === "active" ? "active" : liveness === "stale" ? "stale" : "none";
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-zinc-300">{children}</code>;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard?.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      }}
      className="rounded-md bg-white/[0.055] px-2 py-1 text-[10px] text-zinc-300 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)] hover:bg-white/[0.1]"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function shortId(id: string): string {
  return id.length > 8 ? id.slice(0, 8) : id;
}

function rel(value: string | null): string {
  if (!value) return "never";
  const secs = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (secs < 60) return `${secs}s ago`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  return `${Math.floor(secs / 86400)}d ago`;
}
