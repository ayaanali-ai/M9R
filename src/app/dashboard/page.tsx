import Link from "next/link";
import { PageHeader, WorkspaceEmpty } from "@/components/product/WorkspaceUI";
import { createClient } from "@/lib/supabase/server";

export default async function DashboardPage() {
  const supabase = await createClient();
  const [traceResult, reportResult, ruleResult, recentTraces, recentRules] = supabase
    ? await Promise.all([
        supabase.from("traces").select("*", { count: "exact", head: true }).is("deleted_at", null),
        supabase.from("blackbox_reports").select("*", { count: "exact", head: true }),
        supabase.from("rules").select("*", { count: "exact", head: true }).is("deleted_at", null),
        supabase
          .from("traces")
          .select("id, session_id, task_summary, created_at, step_count, failed_step_count, retry_count")
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
          .limit(6),
        supabase
          .from("rules")
          .select("id, title, severity, is_active, created_at")
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
          .limit(4),
      ])
    : [
        { count: 0, error: null },
        { count: 0, error: null },
        { count: 0, error: null },
        { data: [], error: null },
        { data: [], error: null },
      ];

  const traces = traceResult.count ?? 0;
  const reports = reportResult.count ?? 0;
  const rules = ruleResult.count ?? 0;
  const reportCoverage = traces > 0 ? Math.min(100, Math.round((reports / traces) * 100)) : 0;
  const hasDataError = Boolean(
    traceResult.error ||
      reportResult.error ||
      ruleResult.error ||
      recentTraces.error ||
      recentRules.error,
  );

  return (
    <>
      <PageHeader
        eyebrow="Default workspace"
        title="Workspace overview"
        description="Recent execution activity, report coverage, and prevention rules."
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

      <nav className="dashboard-command-row mt-7" aria-label="Quick actions">
        <DashboardAction href="/traces/upload" icon="upload" title="Upload trace" hint="New analysis" />
        <DashboardAction href="/dashboard/traces" icon="report" title="View reports" hint="Evidence history" />
        <DashboardAction href="/dashboard/rules" icon="rule" title="Manage rules" hint="Persistent controls" />
      </nav>

      <section className="dashboard-overview-grid mt-4" aria-label="Workspace summary">
        <article className="dashboard-primary-metric">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="dashboard-metric-label">Traces analyzed</div>
              <div className="dashboard-metric-value">{traces}</div>
            </div>
            <span className="workspace-status">
              <span />
              Workspace active
            </span>
          </div>
          <div className="mt-auto pt-8">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-zinc-600">Report coverage</span>
              <span className="font-mono text-zinc-400">{reportCoverage}%</span>
            </div>
            <div className="dashboard-coverage-track mt-2">
              <span style={{ transform: `scaleX(${reportCoverage / 100})` }} />
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-zinc-600">
              {traces === 0
                ? "Upload a trace to establish the first workspace baseline."
                : `${reports} of ${traces} trace${traces === 1 ? "" : "s"} have generated reports.`}
            </p>
          </div>
        </article>

        <article className="dashboard-secondary-metric">
          <MetricIcon name="report" />
          <div className="mt-auto">
            <div className="dashboard-small-value">{reports}</div>
            <div className="dashboard-metric-label mt-1">Blackbox reports</div>
          </div>
        </article>

        <article className="dashboard-secondary-metric">
          <MetricIcon name="rule" />
          <div className="mt-auto">
            <div className="dashboard-small-value">{rules}</div>
            <div className="dashboard-metric-label mt-1">Prevention rules</div>
          </div>
        </article>
      </section>

      <section className="dashboard-content-grid mt-4">
        <article className="workspace-panel min-w-0">
          <div className="workspace-panel-header">
            <div>
              <h2>Recent traces</h2>
              <p>Latest agent runs added to this workspace.</p>
            </div>
            <Link href="/dashboard/traces" className="product-link">View all</Link>
          </div>

          {(recentTraces.data ?? []).length > 0 ? (
            <div className="dashboard-trace-list">
              {(recentTraces.data ?? []).map((trace) => {
                const failures = trace.failed_step_count ?? 0;
                const retries = trace.retry_count ?? 0;
                return (
                  <Link href="/dashboard/traces" key={trace.id} className="group dashboard-trace-row">
                    <span className={`trace-status-dot ${failures > 0 ? "trace-status-warn" : ""}`} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-zinc-300">
                        {trace.task_summary || trace.session_id || "Untitled trace"}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[9px] text-zinc-600">
                        <span>{trace.step_count ?? 0} steps</span>
                        <span>{failures} failed</span>
                        <span>{retries} retries</span>
                      </div>
                    </div>
                    <time className="shrink-0 text-[10px] text-zinc-600">
                      {formatRelativeDate(trace.created_at)}
                    </time>
                    <ArrowIcon />
                  </Link>
                );
              })}
            </div>
          ) : (
            <WorkspaceEmpty
              title="No traces yet"
              body="Upload an execution trace to generate your first evidence-backed report."
              action={<Link href="/traces/upload" className="product-secondary">Upload first trace</Link>}
            />
          )}
        </article>

        <aside className="space-y-4">
          <article className="workspace-panel">
            <div className="workspace-panel-header">
              <div>
                <h2>Recent rules</h2>
                <p>Controls created from findings.</p>
              </div>
              <Link href="/dashboard/rules" className="product-link">Manage</Link>
            </div>
            {(recentRules.data ?? []).length > 0 ? (
              <div className="mt-3 space-y-1">
                {(recentRules.data ?? []).map((rule) => (
                  <Link href="/dashboard/rules" key={rule.id} className="dashboard-rule-row">
                    <span className={`rule-severity rule-severity-${rule.severity}`} aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-xs text-zinc-400">{rule.title}</span>
                    <span className={`text-[9px] ${rule.is_active ? "text-emerald-300/70" : "text-zinc-700"}`}>
                      {rule.is_active ? "Active" : "Off"}
                    </span>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="mt-4 text-xs leading-relaxed text-zinc-600">
                Rules appear here when you turn report recommendations into persistent controls.
              </p>
            )}
          </article>

          <article className="workspace-panel">
            <div className="workspace-panel-header">
              <div>
                <h2>Workspace state</h2>
                <p>Phase 1 operating status.</p>
              </div>
            </div>
            <dl className="mt-4 space-y-3">
              <StatusRow label="Trace intake" value="Ready" />
              <StatusRow label="Report engine" value="Ready" />
              <StatusRow label="Rule evaluation" value="Advisory" muted />
            </dl>
          </article>
        </aside>
      </section>
    </>
  );
}

function DashboardAction({
  href,
  icon,
  title,
  hint,
}: {
  href: string;
  icon: "upload" | "report" | "rule";
  title: string;
  hint: string;
}) {
  return (
    <Link href={href} className="group dashboard-action">
      <MetricIcon name={icon} />
      <span className="min-w-0">
        <span className="block text-xs font-medium text-zinc-300">{title}</span>
        <span className="mt-0.5 block text-[10px] text-zinc-600">{hint}</span>
      </span>
      <ArrowIcon />
    </Link>
  );
}

function MetricIcon({ name }: { name: "upload" | "report" | "rule" }) {
  const paths = {
    upload: <><path d="M9 12V3m0 0L5.5 6.5M9 3l3.5 3.5"/><path d="M3 11.5V15h12v-3.5"/></>,
    report: <><path d="M4 2.5h7l3 3V15.5H4z"/><path d="M11 2.5v3h3M6.5 9h5M6.5 12h3.5"/></>,
    rule: <><path d="M3.5 3.5h11v11h-11z"/><path d="m6 9 2 2 4-5"/></>,
  };
  return <span className="dashboard-action-icon"><svg viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{paths[name]}</svg></span>;
}

function PlusIcon() {
  return <svg className="mr-1.5 h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>;
}

function ArrowIcon() {
  return <svg className="h-3.5 w-3.5 shrink-0 text-zinc-700 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-zinc-400" viewBox="0 0 16 16" fill="none" aria-hidden><path d="m6 3.5 4.5 4.5L6 12.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>;
}

function StatusRow({ label, value, muted = false }: { label: string; value: string; muted?: boolean }) {
  return <div className="flex items-center justify-between gap-3"><dt className="text-xs text-zinc-600">{label}</dt><dd className={`flex items-center gap-1.5 text-[10px] ${muted ? "text-zinc-500" : "text-emerald-300/70"}`}><span className={`h-1.5 w-1.5 rounded-full ${muted ? "bg-zinc-600" : "bg-emerald-400"}`} />{value}</dd></div>;
}

function formatRelativeDate(value: string) {
  const date = new Date(value);
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
