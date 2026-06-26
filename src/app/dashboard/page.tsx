import Link from "next/link";
import { PageHeader, WorkspaceEmpty } from "@/components/product/WorkspaceUI";
import QuickUpload from "@/components/product/QuickUpload";
import DashboardWelcome from "@/components/product/DashboardWelcome";
import SecuritySignalsPanel, { type DashboardSignal } from "@/components/product/SecuritySignalsPanel";
import { createClient } from "@/lib/supabase/server";
import { formatTokens, formatUsd } from "@/lib/trace-metrics";

/**
 * Dashboard — the central hub users land on after login.
 * ----------------------------------------------------------------------------
 * Calm, Linear-inspired overview of the workspace. Everything here is read-only
 * and honest: numbers come straight from stored trace/report rows, and we show
 * "—" (never a fabricated 0) when the underlying data wasn't measurable.
 *
 * Layout (top → bottom):
 *   1. Header with a prominent "Upload trace" action.
 *   2. Three headline metric cards — Cost, Tokens, Waste.
 *   3. Two-column content grid:
 *        • Left  — Recent Blackbox Reports, each with a quick "View".
 *        • Right — MTM security signals + a Rules overview summary.
 *
 * The sidebar (with the active "Dashboard" state) is provided by ProductShell
 * in the dashboard layout, so this page focuses purely on the main area.
 */

// --- Small, dependency-free helpers ----------------------------------------

/** Coerce Supabase NUMERIC/BIGINT values (often strings) to a finite number. */
function num(v: unknown): number {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : 0;
}

/** Relative date for compact timestamps. */
function formatRelativeDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const SEVERITY_RANK: Record<string, number> = { high: 3, medium: 2, low: 1 };

// Signal kind → friendly label and severity styling now live in
// SecuritySignalsPanel (the active, client-side MTM surface).

type ReportRow = {
  id: string;
  failure_type: string | null;
  high_severity_count: number | null;
  cost_waste_value: number | string | null;
  cost_waste_known: boolean | null;
  created_at: string;
  traces: { session_id: string | null; task_summary: string | null } | null;
};

type SignalRow = {
  id: string;
  kind: string;
  title: string;
  description: string;
  severity: "low" | "medium" | "high";
  heuristic: boolean;
  recommended_action: string | null;
};

export default async function DashboardPage() {
  const supabase = await createClient();

  // Fetch everything the dashboard needs in parallel. When Supabase isn't
  // configured we fall back to empty results so the page still renders calmly.
  const [metricRows, recentReports, securitySignals, ruleRows] = supabase
    ? await Promise.all([
        // Aggregate cost/token/waste across the workspace (summed below).
        supabase
          .from("traces")
          .select("total_input_tokens, total_output_tokens, total_estimated_cost_usd, has_cost_data, has_token_usage, cost_waste_value, cost_waste_known")
          .is("deleted_at", null)
          .limit(1000),
        // Recent Blackbox Reports, joined to their trace for a human title.
        supabase
          .from("blackbox_reports")
          .select("id, failure_type, high_severity_count, cost_waste_value, cost_waste_known, created_at, traces(session_id, task_summary)")
          .order("created_at", { ascending: false })
          .limit(5),
        // MTM / security signals — most operationally severe first. We pull the
        // recommended_action so each signal becomes a one-click adjustment.
        supabase
          .from("security_signals")
          .select("id, kind, title, description, severity, heuristic, recommended_action")
          .order("created_at", { ascending: false })
          .limit(12),
        // Rules, for the overview summary (active count + severity mix).
        supabase
          .from("rules")
          .select("severity, is_active")
          .is("deleted_at", null)
          .limit(1000),
      ])
    : [
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
      ];

  const hasDataError = Boolean(
    metricRows.error || recentReports.error || securitySignals.error || ruleRows.error,
  );

  // --- Headline metrics (honest: null when nothing was measurable) ---------
  const traceRows = metricRows.data ?? [];
  const anyCost = traceRows.some((r) => r.has_cost_data);
  const anyTokens = traceRows.some((r) => r.has_token_usage);
  const anyWaste = traceRows.some((r) => r.cost_waste_known);

  const totalCost = anyCost
    ? traceRows.reduce((sum, r) => sum + num(r.total_estimated_cost_usd), 0)
    : null;
  const totalTokens = anyTokens
    ? traceRows.reduce((sum, r) => sum + num(r.total_input_tokens) + num(r.total_output_tokens), 0)
    : null;
  const totalWaste = anyWaste
    ? traceRows.reduce((sum, r) => sum + (r.cost_waste_known ? num(r.cost_waste_value) : 0), 0)
    : null;

  // --- Security signals: rank by severity, map to the panel's shape --------
  const signals: DashboardSignal[] = ([...((securitySignals.data as SignalRow[]) ?? [])])
    .sort((a, b) => (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0))
    .slice(0, 4)
    .map((s) => ({
      id: s.id,
      kind: s.kind,
      title: s.title,
      description: s.description,
      severity: s.severity,
      recommendedAction: s.recommended_action,
    }));

  // --- Rules overview summary ----------------------------------------------
  const rules = (ruleRows.data ?? []) as { severity: string; is_active: boolean }[];
  const ruleSummary = {
    total: rules.length,
    active: rules.filter((r) => r.is_active).length,
    high: rules.filter((r) => r.severity === "high").length,
    medium: rules.filter((r) => r.severity === "medium").length,
    low: rules.filter((r) => r.severity === "low").length,
  };

  const reports = (recentReports.data as unknown as ReportRow[]) ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Default workspace"
        title="Dashboard"
        description="Cost, waste, and security at a glance — with your latest reports."
        action={
          <Link href="/traces/upload" className="product-primary">
            <PlusIcon />
            Upload trace
          </Link>
        }
      />

      {hasDataError && (
        <div className="product-error mt-6" role="status">
          <span className="product-error-mark" aria-hidden />
          <div>
            <div className="text-xs font-medium text-amber-100">Some workspace data is unavailable</div>
            <div className="mt-0.5 text-xs text-amber-100/55">The dashboard is showing the data it could load.</div>
          </div>
        </div>
      )}

      {/* ---- First-run guide for new users (dismissible, progress-aware).
          Renders nothing once dismissed or all steps are complete, so it
          leaves no gap. Its own top margin lives in `.dash-welcome`. --------- */}
      <DashboardWelcome hasReports={reports.length > 0} hasRules={ruleSummary.total > 0} />

      {/* ---- 0. Quick upload — the primary action, right on the hub -------- */}
      <div id="quick-upload" className="mt-7 scroll-mt-6">
        <QuickUpload />
      </div>

      {/* ---- 1. Headline metrics: Cost · Tokens · Waste --------------------- */}
      <section className="mt-4 grid gap-3 sm:grid-cols-3" aria-label="Workspace metrics">
        <MetricCard
          label="Estimated cost"
          icon="cost"
          value={formatUsd(totalCost)}
          caption={totalCost == null ? "No cost data recorded yet" : "Across all analyzed traces"}
        />
        <MetricCard
          label="Tokens used"
          icon="token"
          value={formatTokens(totalTokens)}
          caption={totalTokens == null ? "No token usage recorded yet" : "Input + output, all traces"}
        />
        <MetricCard
          label="Estimated waste"
          icon="waste"
          value={formatUsd(totalWaste)}
          caption={totalWaste == null ? "Nothing attributable yet" : "From failures & retries"}
          tone={totalWaste != null && totalWaste > 0 ? "warn" : "neutral"}
        />
      </section>

      {/* ---- 2. Main content grid ----------------------------------------- */}
      <section className="dashboard-content-grid mt-4">
        {/* Left: Recent Blackbox Reports with quick "View" buttons. */}
        <article className="workspace-panel min-w-0">
          <div className="workspace-panel-header">
            <div>
              <h2>Recent Blackbox Reports</h2>
              <p>Forensic reports generated from your agent runs.</p>
            </div>
            <Link href="/dashboard/traces" className="product-link">View all</Link>
          </div>

          {reports.length > 0 ? (
            <div className="dashboard-trace-list">
              {reports.map((report) => {
                const high = report.high_severity_count ?? 0;
                const title =
                  report.traces?.task_summary ||
                  report.traces?.session_id ||
                  report.failure_type ||
                  "Blackbox Report";
                return (
                  <div key={report.id} className="dashboard-trace-row">
                    <span className={`trace-status-dot ${high > 0 ? "trace-status-warn" : ""}`} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-zinc-300">{title}</div>
                      <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[9px] text-zinc-600">
                        <span>{report.failure_type || "no dominant failure"}</span>
                        <span>{high} high severity</span>
                        {report.cost_waste_known && (
                          <span className="text-amber-300/60">
                            {formatUsd(num(report.cost_waste_value))} waste
                          </span>
                        )}
                      </div>
                    </div>
                    <time className="shrink-0 text-[10px] text-zinc-600">
                      {formatRelativeDate(report.created_at)}
                    </time>
                    {/* Quick action — opens the reports history. */}
                    <Link
                      href="/dashboard/traces"
                      className="shrink-0 rounded-md bg-white/[0.055] px-2.5 py-1 text-[11px] font-medium text-zinc-300 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)] transition-colors hover:bg-white/[0.1] hover:text-white"
                    >
                      View
                    </Link>
                  </div>
                );
              })}
            </div>
          ) : (
            <WorkspaceEmpty
              title="Your first report starts above"
              body="Drop a trace into the box above and OathLock turns it into a Blackbox Report — findings, cost waste, and security signals in seconds. No setup, no card."
              action={<Link href="/traces/upload" className="product-secondary">Open the full uploader</Link>}
            />
          )}
        </article>

        {/* Right: MTM security signals + Rules overview. */}
        <aside className="space-y-4">
          {/* MTM Security Signals — active: each one is an applyable adjustment. */}
          <SecuritySignalsPanel signals={signals} />

          {/* Rules overview summary. */}
          <article className="workspace-panel">
            <div className="workspace-panel-header">
              <div>
                <h2>Rules overview</h2>
                <p>Persistent prevention controls.</p>
              </div>
              <Link href="/dashboard/rules" className="product-link">Manage</Link>
            </div>

            <div className="mt-4 flex items-baseline gap-2">
              <span className="dashboard-small-value">{ruleSummary.active}</span>
              <span className="text-xs text-zinc-600">of {ruleSummary.total} active</span>
            </div>

            {ruleSummary.total > 0 ? (
              <dl className="mt-4 space-y-2.5">
                <SeverityRow label="High severity" color="rule-severity-high" count={ruleSummary.high} />
                <SeverityRow label="Medium severity" color="rule-severity-medium" count={ruleSummary.medium} />
                <SeverityRow label="Low severity" color="rule-severity-low" count={ruleSummary.low} />
              </dl>
            ) : (
              <p className="mt-3 text-[11px] leading-relaxed text-zinc-600">
                Turn report recommendations into rules to start preventing repeat waste.
              </p>
            )}
          </article>
        </aside>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------
// Presentational sub-components
// ---------------------------------------------------------------------------

/** One headline metric card (Cost / Tokens / Waste). */
function MetricCard({
  label,
  icon,
  value,
  caption,
  tone = "neutral",
}: {
  label: string;
  icon: "cost" | "token" | "waste";
  value: string;
  caption: string;
  tone?: "neutral" | "warn";
}) {
  return (
    <article className="flex flex-col rounded-[0.875rem] bg-[#0f0f10] p-[1.125rem] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
      <div className="flex items-center justify-between">
        <span className="dashboard-metric-label">{label}</span>
        <MetricIcon name={icon} tone={tone} />
      </div>
      <div className={`mt-3 dashboard-small-value ${tone === "warn" ? "text-amber-200" : ""}`}>
        {value}
      </div>
      <div className="mt-1.5 text-[11px] leading-relaxed text-zinc-600">{caption}</div>
    </article>
  );
}

/** A single severity row in the Rules overview. */
function SeverityRow({ label, color, count }: { label: string; color: string; count: number }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="flex items-center gap-2 text-xs text-zinc-500">
        <span className={`rule-severity ${color}`} aria-hidden />
        {label}
      </dt>
      <dd className="font-mono text-xs text-zinc-400">{count}</dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------

function MetricIcon({ name, tone }: { name: "cost" | "token" | "waste"; tone: "neutral" | "warn" }) {
  const paths = {
    cost: <><circle cx="9" cy="9" r="6.5" /><path d="M9 5.5v7M11 7c0-.8-.9-1.4-2-1.4S7 6.2 7 7s.9 1.3 2 1.5 2 .7 2 1.5-.9 1.4-2 1.4-2-.6-2-1.4" /></>,
    token: <><circle cx="9" cy="9" r="6.5" /><path d="M9 5v8M6.5 6.5h3.2a1.6 1.6 0 0 1 0 3.2H6.5" /></>,
    waste: <><path d="M9 2.5 2.5 14.5h13L9 2.5Z" /><path d="M9 7v3.5M9 12.5h.01" /></>,
  };
  return (
    <span
      className={`flex h-7 w-7 items-center justify-center rounded-lg shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)] ${
        tone === "warn" ? "bg-amber-500/[0.08] text-amber-300/80" : "bg-white/[0.035] text-zinc-500"
      }`}
    >
      <svg className="h-4 w-4" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {paths[name]}
      </svg>
    </span>
  );
}

function PlusIcon() {
  return (
    <svg className="mr-1.5 h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
