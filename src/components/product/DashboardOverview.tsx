import Link from "next/link";
import { Surface, StatusLozenge, Meta, Section, type LozengeTone } from "@/components/product/WorkspaceUI";
import LiveRunsPanel from "@/components/product/LiveRunsPanel";
import type { AgentView, WorkspaceStatus } from "@/lib/agent-workspace-data";
import type { LiveRun } from "@/components/product/LiveRunsPanel";

/**
 * DashboardOverview — the cross-agent command center shown at /dashboard.
 * ----------------------------------------------------------------------------
 * A layer ABOVE the per-agent workspace: it answers "what needs me right now?"
 * across every agent. Server-rendered from truthful, owner-scoped data; the only
 * client island is the live-runs poller. Every panel deep-links into the Agent
 * Workspace where the actual approve/promote actions live.
 */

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

export default function DashboardOverview({
  status,
  agents,
  initialRuns,
}: {
  status: WorkspaceStatus;
  agents: AgentView[];
  initialRuns: LiveRun[];
}) {
  const needsApproval = agents.filter((a) => a.pendingApprovals > 0);
  const connected = agents.filter((a) => a.connected);
  const notReady = connected.filter((a) => a.readiness.state !== "ready");

  return (
    <div className="mt-5 space-y-4">
      {/* Status strip — quiet stat cells, tabular numbers. */}
      <Surface className="grid grid-cols-2 divide-x divide-y divide-[color:var(--ol-border-subtle)] sm:grid-cols-3 lg:grid-cols-5 lg:divide-y-0 overflow-hidden p-0">
        <Stat label="Connected agents" value={status.connectedAgents} />
        <Stat label="Active runs" value={status.activeRuns} tone={status.activeRuns > 0 ? "info" : "neutral"} />
        <Stat label="Needs approval" value={status.needsApproval} tone={status.needsApproval > 0 ? "warn" : "neutral"} />
        <Stat label="Rules for review" value={status.rulesForReview} tone={status.rulesForReview > 0 ? "warn" : "neutral"} />
        <Stat label="Active rules" value={status.activeRules} tone={status.activeRules > 0 ? "active" : "neutral"} />
      </Surface>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        {/* Left — live runs across all agents. */}
        <Surface className="p-4">
          <Section title="Live runs" description="Status-only telemetry across all agents.">
            <LiveRunsPanel
              initialRuns={initialRuns}
              emptyHint="No runs yet. After npx oathlock run start, your agents appear here with their live phase."
            />
          </Section>
        </Surface>

        {/* Right — what needs a human, and readiness. */}
        <div className="space-y-4">
          <Surface variant="elevated" className="p-3">
            <div className="mb-2 flex items-center gap-2">
              <h2 className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--ol-text-muted)]">
                Needs approval
              </h2>
              {status.needsApproval > 0 && (
                <StatusLozenge tone="warn" dot>
                  {status.needsApproval}
                </StatusLozenge>
              )}
            </div>
            {needsApproval.length > 0 ? (
              <ul className="space-y-2">
                {needsApproval.map((a) => (
                  <li key={a.key}>
                    <Link
                      href="/dashboard/agents"
                      className="block rounded-lg bg-[color:var(--ol-surface-2)] p-2.5 transition-colors hover:bg-[color:var(--ol-surface-3)]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-medium text-[color:var(--ol-text-primary)]">
                          {a.label}
                        </span>
                        <StatusLozenge tone="warn">{a.pendingApprovals} to review</StatusLozenge>
                      </div>
                      <Meta className="mt-1">
                        <span>{a.activeRulesCount} active rules</span>
                        <span>seen {rel(a.lastSeenAt)}</span>
                      </Meta>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
                Nothing waiting on approval. New rule candidates appear here as agents submit evidence.
              </p>
            )}
          </Surface>

          <Surface className="p-3">
            <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--ol-text-muted)]">
              Run B readiness
            </h2>
            {connected.length > 0 ? (
              <ul className="space-y-2">
                {connected.map((a) => (
                  <li key={a.key} className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] text-[color:var(--ol-text-secondary)]">{a.label}</span>
                    <StatusLozenge tone={READINESS_LOZ[a.readiness.state] ?? "neutral"} dot>
                      {a.readiness.title}
                    </StatusLozenge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
                No connected agents yet. Connect one from the Agent Workspace.
              </p>
            )}
            {notReady.length > 0 && (
              <p className="mt-2.5 text-[11px] leading-relaxed text-[color:var(--ol-text-faint)]">
                {notReady.length} connected agent{notReady.length === 1 ? "" : "s"} not yet ready for a later run.
              </p>
            )}
          </Surface>

          <Link href="/dashboard/agents" className="ol-btn ol-btn--secondary w-full">
            Open Agent Workspace
          </Link>
        </div>
      </div>
    </div>
  );
}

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
