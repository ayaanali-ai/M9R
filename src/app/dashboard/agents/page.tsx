import { PageHeader } from "@/components/product/WorkspaceUI";
import AgentRunsLive, { type LiveRun } from "@/components/product/AgentRunsLive";
import PromoteRuleButton from "@/components/product/PromoteRuleButton";
import { createClient } from "@/lib/supabase/server";
import { listAgentRunsForUser, getTrialComparisonForUser, type DashboardRun } from "@/lib/agent-run-service";
import type { ProductTrialComparison } from "@/lib/product-trial-compare";
import { listWorkspaceRules } from "@/lib/workspace-rules-service";
import type { WorkspaceRule } from "@/lib/workspace-rule-matching";
import {
  proofsFromRun,
  TWO_RUN_PROOF_COPY,
  PROOF_PENDING_COPY,
  type ProofRunRef,
  type TwoRunProof,
} from "@/lib/agent-run-core";
import {
  dedupeConnections,
  sessionRunLinks,
  sessionLink,
  partitionSessionsByLink,
  partitionRecommendationsByLink,
  linkedSessionIdSet,
  shortId,
  LIVENESS_LABEL,
  type ConnectionRow,
  type ConnectionLiveness,
} from "@/lib/agent-dashboard-presenter";
import { DEMO_TWO_RUN_PROOF, DEMO_PROOF_LABEL } from "@/lib/fixtures/agent-loop-demo";

/**
 * /dashboard/agents — the agent command center.
 * ----------------------------------------------------------------------------
 * Shows connected agents, current/recent runs (live-polled), recent submitted
 * sessions, rules recommended from agent sessions, active rules available to
 * agents, and a conservative two-run rule proof. Everything is honest: empty
 * states explain the next step, and proof copy never claims a rule "worked".
 */

export const dynamic = "force-dynamic";

type SessionRow = {
  id: string;
  agent_kind: string | null;
  source_quality: string | null;
  parser_confidence?: string | null;
  findings_count: number | null;
  rules_generated: number | null;
  summary: string | null;
  created_at: string;
};

function rel(value: string | null): string {
  if (!value) return "never";
  const secs = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (secs < 60) return `${secs}s ago`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  return `${Math.floor(secs / 86400)}d ago`;
}

export default async function AgentsDashboardPage() {
  const supabase = await createClient();

  // Fetch connections + sessions via the cookie client (RLS → owner-scoped).
  const [connResult, sessionResult] = supabase
    ? await Promise.all([
        supabase
          .from("agent_connections")
          .select("id, agent_kind, repo_hint, status, created_at, last_seen_at")
          .eq("status", "active")
          .order("last_seen_at", { ascending: false })
          .limit(25),
        supabase
          .from("agent_sessions")
          .select("id, agent_kind, source_quality, findings_count, rules_generated, summary, created_at")
          .order("created_at", { ascending: false })
          .limit(10),
      ])
    : [
        { data: [], error: null },
        { data: [], error: null },
      ];

  const connections = (connResult.data ?? []) as ConnectionRow[];
  const sessions = (sessionResult.data ?? []) as SessionRow[];
  const runs = await listAgentRunsForUser();

  // Truthful connected-agents view: dedupe historical/test rows so they don't
  // render as many separate live agents.
  const { groups: connectionGroups, hiddenCount: hiddenConnections } = dedupeConnections(connections);

  // Tell run-linked sessions from unlinked ones (via run.latest_session_id).
  const sessionLinks = sessionRunLinks(runs);
  const { linked: linkedSessions, unlinked: unlinkedSessions } = partitionSessionsByLink(sessions, sessionLinks);
  // Map a linked session id → its run (for task title display).
  const runBySessionId = new Map<string, DashboardRun>();
  for (const r of runs) if (r.latest_session_id) runBySessionId.set(r.latest_session_id, r);

  let rules: WorkspaceRule[] = [];
  try {
    rules = await listWorkspaceRules();
  } catch {
    rules = [];
  }
  const allRecommended = rules.filter((r) => r.status === "needs_review");
  const active = rules.filter((r) => r.status === "active");
  // Recommendations from sessions attached to a visible run vs legacy/unlinked.
  const linkedSessionIds = linkedSessionIdSet(runs);
  const { linked: recommended, legacy: legacyRecommended } = partitionRecommendationsByLink(
    allRecommended,
    linkedSessionIds,
  );

  // --- Two-run proof: from a real later run that evaluated Rule Health, else
  //     fall back to a clearly-labeled synthetic example so the loop is visible.
  const baselineRunA: ProofRunRef = pickBaselineRunA(runs);
  const realProofs: TwoRunProof[] = runs
    .flatMap((run) =>
      proofsFromRun(
        {
          runId: run.id,
          taskTitle: run.task_title,
          rulesLoadedCount: run.rules_loaded_count,
          status: run.status,
          ruleHealth: run.rule_health
            ? { evaluated: run.rule_health.evaluated, items: run.rule_health.items ?? [] }
            : null,
        },
        baselineRunA,
      ),
    )
    .slice(0, 6);

  const liveRuns: LiveRun[] = runs.map(toLiveRun);
  const trial = await getTrialComparisonForUser();
  const openReviewCount = recommended.length;

  return (
    <>
      <PageHeader
        title="Agents"
        description="Connect coding agents, review submitted sessions, promote rules, and compare later runs."
      />

      <div className="mt-5 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <StatusTile label="Connected agents" value={connectionGroups.length} />
        <StatusTile label="Active rules" value={active.length} />
        <StatusTile label="Run-linked sessions" value={linkedSessions.length} />
        <StatusTile label="Open review rules" value={openReviewCount} />
      </div>

      <div className="mt-6 space-y-4">
        {/* Connected agents — deduped by repo + agent kind, one card per group. */}
        <Panel title="Connected agents" subtitle="One card per repo + agent kind. Older duplicate connections are hidden.">
          {connectionGroups.length > 0 ? (
            <div className="mt-3 space-y-2">
              {connectionGroups.map((g) => (
                <div key={g.key} className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-zinc-200">{g.repo_hint}</span>
                    <LivenessBadge liveness={g.liveness} />
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
                    <span>{g.agent_kind}</span>
                    <span>last seen {rel(g.latest.last_seen_at)}</span>
                    {g.total > 1 && <span>{g.total - 1} older in this repo</span>}
                  </div>
                </div>
              ))}
              {hiddenConnections > 0 && (
                <p className="pt-1 text-[10px] text-zinc-600">
                  {hiddenConnections} older test connection{hiddenConnections === 1 ? "" : "s"} hidden.
                </p>
              )}
            </div>
          ) : (
            <EmptyHint>
              No agents connected yet. Run <Code>npx oathlock init</Code> from a repo.
            </EmptyHint>
          )}
        </Panel>

        {/* Current / recent runs (live-polled) */}
        <Panel title="Current / recent runs" subtitle="Live phase from each agent run.">
          <AgentRunsLive initialRuns={liveRuns} />
        </Panel>

        {/* Run-linked submitted sessions — ONLY sessions attached to a visible run. */}
        <Panel title="Run-linked submitted sessions" subtitle="Approved, redacted sessions attached to visible agent runs.">
          {linkedSessions.length > 0 ? (
            <div className="mt-3 space-y-2">
              {linkedSessions.map((s) => {
                const link = sessionLink(s.id, sessionLinks);
                const run = runBySessionId.get(s.id);
                const recCount = s.rules_generated ?? 0;
                return (
                  <div key={s.id} className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm text-zinc-300">{run?.task_title || s.summary || "Session analyzed"}</div>
                      </div>
                      <span className="shrink-0 rounded-full border border-sky-400/20 bg-sky-400/[0.07] px-2 py-0.5 text-[10px] text-sky-200">
                        run {shortId(link.runId!)}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
                      <span>{s.agent_kind || "agent"}</span>
                      <span>source: {s.source_quality || "unknown"}</span>
                      {s.parser_confidence && <span>parser: {s.parser_confidence}</span>}
                      <span>{s.findings_count ?? 0} findings</span>
                      <span>{recCount > 0 ? `${recCount} rule rec.` : "no rule recommended"}</span>
                      <span title={new Date(s.created_at).toISOString()}>
                        submitted {fmtDateTime(s.created_at)} ({rel(s.created_at)})
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyHint>
              No run-linked sessions yet. Approved agent submissions will appear here after{" "}
              <Code>npx oathlock submit-session</Code> completes inside a visible run.
            </EmptyHint>
          )}

          {/* Legacy / unlinked sessions — collapsed, clearly separated. */}
          {unlinkedSessions.length > 0 && (
            <details className="mt-3 rounded-lg border border-dashed border-white/10 p-3">
              <summary className="cursor-pointer text-[11px] text-zinc-500">
                Legacy / unlinked sessions ({unlinkedSessions.length})
              </summary>
              <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
                These are older submissions that were not attached to a visible agent run. They are
                hidden from the main dashboard so old tests are not mistaken for current activity.
              </p>
              <div className="mt-2 space-y-2">
                {unlinkedSessions.map((s) => {
                  const recCount = s.rules_generated ?? 0;
                  return (
                    <div key={s.id} className="rounded-lg bg-white/[0.02] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
                      <div className="flex items-start justify-between gap-2">
                        <div className="truncate text-sm text-zinc-400">{s.summary || "Session analyzed"}</div>
                        <span className="shrink-0 rounded-full border border-white/[0.08] bg-white/[0.035] px-2 py-0.5 text-[10px] text-zinc-500">
                          unlinked session
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
                        <span>id {shortId(s.id)}</span>
                        <span>source: {s.source_quality || "unknown"}</span>
                        <span>{s.findings_count ?? 0} findings</span>
                        <span>{recCount > 0 ? `${recCount} rule rec.` : "no rule recommended"}</span>
                        <span title={new Date(s.created_at).toISOString()}>
                          submitted {fmtDateTime(s.created_at)} ({rel(s.created_at)})
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </details>
          )}
        </Panel>

        {/* Rules for review — human promotion gate. */}
        <Panel title="Rules for review" subtitle="Review these before making them active.">
          {recommended.length > 0 ? (
            <div className="mt-3 space-y-2">
              {recommended.map((r) => (
                <div key={r.id} className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="text-sm font-medium text-zinc-200">{r.title}</div>
                        <Badge tone="review">needs review</Badge>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
                        <span>{r.ruleType}</span>
                        <span>{r.confidence} confidence</span>
                        {r.sourceReportId && <span>session {shortId(r.sourceReportId)}</span>}
                        {r.sourceSessionName && <span>source {r.sourceSessionName}</span>}
                      </div>
                      {r.evidenceSummary && (
                        <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500">{r.evidenceSummary}</p>
                      )}
                    </div>
                    <PromoteRuleButton ruleId={r.id} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyHint>
              No run-linked recommendations yet. Submit a session with enough evidence (repeated edits,
              retries, or missed verification) inside a visible run, then promote a recommendation here.
            </EmptyHint>
          )}

          {/* Legacy recommendations — from sessions not attached to a visible run. */}
          {legacyRecommended.length > 0 && (
            <details className="mt-3 rounded-lg border border-dashed border-white/10 p-3">
              <summary className="cursor-pointer text-[11px] text-zinc-500">
                Legacy recommendations ({legacyRecommended.length})
              </summary>
              <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
                Older recommendations not attached to a visible agent run. Shown separately so old
                tests are not mistaken for current activity.
              </p>
              <div className="mt-2 space-y-2">
                {legacyRecommended.map((r) => (
                  <div key={r.id} className="rounded-lg bg-white/[0.02] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="text-sm font-medium text-zinc-300">{r.title}</div>
                          <Badge tone="legacy">legacy / unlinked</Badge>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
                          <span>{r.ruleType}</span>
                          {r.sourceReportId && <span>session {shortId(r.sourceReportId)}</span>}
                        </div>
                      </div>
                      <PromoteRuleButton ruleId={r.id} />
                    </div>
                  </div>
                ))}
              </div>
            </details>
          )}
        </Panel>

        {/* Active rules — ONLY rules npx oathlock rules will actually return. */}
        <Panel title="Active rules" subtitle="These are the rules returned by `npx oathlock rules`.">
          {active.length > 0 ? (
            <div className="mt-3 space-y-2">
              {active.map((r) => (
                <div key={r.id} className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="text-sm font-medium text-zinc-200">{r.title}</div>
                    <Badge tone="active">active</Badge>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
                    <span>{r.ruleType}</span>
                    {r.sourceReportId && <span>session {shortId(r.sourceReportId)}</span>}
                    {r.promotedAt && <span>promoted {rel(r.promotedAt)}</span>}
                    <span>updated {rel(r.updatedAt)}</span>
                  </div>
                  {r.evidenceSummary && (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500">{r.evidenceSummary}</p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <EmptyHint>
              No active rules yet. Promote a recommended rule above to make it available to agents.
            </EmptyHint>
          )}
        </Panel>

        {/* Two-run proof / comparison */}
        <Panel
          title="Two-run proof"
          subtitle="Did an active rule hold in a later run? Conservative evidence only."
        >
          {realProofs.length > 0 ? (
            <div className="mt-3 space-y-3">
              {realProofs.map((p, i) => (
                <ProofCard key={`${p.rule.id}-${i}`} proof={p} />
              ))}
            </div>
          ) : (
            <>
              <EmptyHint>
                Two-run proof appears after a later run loads an active rule and submits evidence.
              </EmptyHint>
              {/* Synthetic example is OPT-IN only — never shown by default, never
                  mixed with live data. Collapsed behind an explicit toggle. */}
              <details className="mt-3 rounded-lg border border-dashed border-white/10 p-3">
                <summary className="cursor-pointer text-[11px] text-zinc-500">Show synthetic example</summary>
                <div className="mt-2">
                  <div className="mb-2 inline-flex rounded-full border border-amber-400/20 bg-amber-400/[0.07] px-2 py-0.5 text-[10px] text-amber-200">
                    {DEMO_PROOF_LABEL} — not real data
                  </div>
                  <ProofCard proof={DEMO_TWO_RUN_PROOF} synthetic />
                </div>
              </details>
            </>
          )}
        </Panel>
      </div>

      {/* Product Trial / Two-Run Feedback — the full conservative comparison. */}
      <div className="mt-4">
        <Panel
          title="Product Trial / Two-Run Feedback"
          subtitle="Run A vs Run B — behavior, usage, and quality compared honestly. No improvement is claimed without evidence."
        >
          {trial ? (
            <TrialPanel trial={trial} />
          ) : (
            <EmptyHint>
              The trial comparison appears after a baseline run and a later run that loaded an active
              rule and submitted evidence. Run A → promote a rule → Run B.
            </EmptyHint>
          )}
        </Panel>
      </div>

      <p className="mt-6 text-[11px] leading-relaxed text-zinc-600">
        OathLock evaluates evidence; it does not guarantee improvement or assert a rule is proven.
        Token/cost comparisons require explicit usage metadata; output quality requires tests, build
        results, acceptance criteria, or human review. Rule Health only appears once a later run loads
        active rules and submits evidence.
      </p>
    </>
  );
}

function TrialPanel({ trial }: { trial: ProductTrialComparison }) {
  const u = trial.usage_delta;
  const q = trial.output_quality_delta;
  return (
    <div className="mt-3 space-y-3 text-[12px] text-zinc-400">
      <ol className="space-y-1 text-[11px] text-zinc-500">
        <li><span className="text-zinc-300">Run A</span> — {trial.baseline_run_id}</li>
        <li>
          <span className="text-zinc-300">Run B</span> — {trial.later_run_id} ·{" "}
          {trial.loaded_rules.length > 0 ? `loaded ${trial.loaded_rules.length} rule(s)` : "no rules loaded"}
        </li>
        <li>
          <span className="text-zinc-300">Rule Health</span> —{" "}
          {trial.rule_health_result?.evaluated ? trial.rule_health_result.dominant ?? "evaluated" : "not evaluated"}
        </li>
      </ol>

      <div>
        <div className="mb-1 text-[10px] uppercase tracking-wide text-zinc-600">Behavior (before → after)</div>
        <div className="space-y-1">
          {trial.behavioral_delta.map((m) => (
            <div key={m.key} className="flex items-center justify-between">
              <span>{m.label}</span>
              <span className="font-mono text-[10px] text-zinc-500">
                {String(m.before)} → {String(m.after)} ({m.change})
              </span>
            </div>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-1 text-[10px] uppercase tracking-wide text-zinc-600">Usage / cost</div>
        {u.available ? (
          <div className="font-mono text-[10px] text-zinc-500">
            tokens {String(u.totalTokensBefore)} → {String(u.totalTokensAfter)} · cost{" "}
            {String(u.costBefore)} → {String(u.costAfter)}
          </div>
        ) : (
          <p className="text-[11px] text-zinc-500">{u.message}</p>
        )}
      </div>

      <div>
        <div className="mb-1 text-[10px] uppercase tracking-wide text-zinc-600">Output quality</div>
        {q.judgeable ? (
          <div className="font-mono text-[10px] text-zinc-500">
            {q.signals.map((s) => `${s.key}: ${String(s.before)}→${String(s.after)}`).join(" · ")}
          </div>
        ) : (
          <>
            <p className="text-[11px] text-zinc-500">{q.message}</p>
            {q.hint && q.hint.length > 0 && (
              <div className="mt-1.5">
                <div className="text-[10px] uppercase tracking-wide text-zinc-600">How to make this measurable</div>
                <ul className="mt-1 space-y-0.5 text-[10px] text-zinc-500">
                  {q.hint.map((h) => (
                    <li key={h}>— {h}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>

      <div className="rounded-lg bg-white/[0.025] p-3 text-[11px] leading-relaxed text-zinc-400 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
        <span className="text-zinc-300">Verdict:</span> {trial.honest_verdict}
      </div>

      <ul className="space-y-1 text-[10px] text-zinc-600">
        {trial.limitations.map((l) => (
          <li key={l}>— {l}</li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Presentational helpers
// ---------------------------------------------------------------------------

function pickBaselineRunA(runs: DashboardRun[]): ProofRunRef {
  // The earliest submitted run is the closest stand-in for the evidence run.
  const submitted = runs.filter((r) => r.latest_session_id);
  const a = submitted[submitted.length - 1] ?? runs[runs.length - 1];
  return a
    ? { runId: a.id, taskTitle: a.task_title, rulesLoadedCount: a.rules_loaded_count, status: a.status }
    : { runId: "baseline", taskTitle: null, rulesLoadedCount: 0, status: "completed" };
}

function toLiveRun(r: DashboardRun): LiveRun {
  return {
    id: r.id,
    agent_kind: r.agent_kind,
    repo_hint: r.repo_hint,
    task_title: r.task_title,
    status: r.status,
    current_phase: r.current_phase,
    rules_loaded_count: r.rules_loaded_count,
    latest_session_id: r.latest_session_id,
    last_seen_at: r.last_seen_at,
  };
}

function Panel({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <article className="workspace-panel min-w-0">
      <div className="workspace-panel-header">
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
      </div>
      {children}
    </article>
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

function EmptyHint({ children }: { children: React.ReactNode }) {
  return <p className="mt-3 text-[12px] leading-relaxed text-zinc-500">{children}</p>;
}

const BADGE_TONE = {
  active: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200",
  review: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  legacy: "border-white/[0.08] bg-white/[0.035] text-zinc-400",
  stale: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  none: "border-white/[0.08] bg-white/[0.035] text-zinc-500",
} as const;

function Badge({ tone, children }: { tone: keyof typeof BADGE_TONE; children: React.ReactNode }) {
  return (
    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] ${BADGE_TONE[tone]}`}>
      {children}
    </span>
  );
}

const LIVENESS_TONE: Record<ConnectionLiveness, string> = {
  active: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200",
  stale: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  not_seen: "border-white/[0.08] bg-white/[0.035] text-zinc-400",
};

function LivenessBadge({ liveness }: { liveness: ConnectionLiveness }) {
  return (
    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] ${LIVENESS_TONE[liveness]}`}>
      {LIVENESS_LABEL[liveness]}
    </span>
  );
}

/** Absolute, locale-stable date-time for honest timestamps. */
function fmtDateTime(value: string): string {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "unknown time";
  return d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-zinc-300">{children}</code>;
}

const PROOF_TONE: Record<string, string> = {
  followed: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200",
  violated: "border-red-400/20 bg-red-400/[0.07] text-red-200",
  needs_review: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  too_vague: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  not_applicable: "border-white/[0.08] bg-white/[0.035] text-zinc-400",
  obsolete: "border-white/[0.08] bg-white/[0.035] text-zinc-400",
};

function ProofCard({ proof, synthetic = false }: { proof: TwoRunProof; synthetic?: boolean }) {
  const tone = proof.health ? PROOF_TONE[proof.health] ?? PROOF_TONE.needs_review : "border-white/[0.08] bg-white/[0.035] text-zinc-400";
  return (
    <div className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
      <div className="text-sm font-medium text-zinc-200">{proof.rule.title}</div>
      <ol className="mt-2 space-y-1 text-[11px] text-zinc-500">
        <li>
          <span className="text-zinc-400">Run A</span> — {proof.runA.taskTitle || "baseline run"} (evidence
          submitted{synthetic ? ", synthetic" : ""})
        </li>
        <li>
          <span className="text-zinc-400">Rule</span> — {proof.evaluated ? "loaded into a later run" : "promoted / awaiting a later run"}
        </li>
        <li>
          <span className="text-zinc-400">Run B</span> —{" "}
          {proof.runB ? `${proof.runB.taskTitle || "later run"} (${proof.runB.rulesLoadedCount} rules loaded)` : "not yet"}
        </li>
      </ol>
      <div className="mt-2 flex items-center gap-2">
        {proof.health && (
          <span className={`rounded-full border px-2 py-0.5 text-[10px] ${tone}`}>{proof.health}</span>
        )}
        <span className="text-[11px] leading-relaxed text-zinc-400">
          {proof.health ? TWO_RUN_PROOF_COPY[proof.health] : PROOF_PENDING_COPY}
        </span>
      </div>
    </div>
  );
}
