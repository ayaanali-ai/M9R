import Link from "next/link";
import { createClient } from "@/lib/supabase/server";

export default async function DashboardPage() {
  const supabase = await createClient();
  const [{ count: traces }, { count: reports }, { count: rules }, recent] = supabase
    ? await Promise.all([
        supabase.from("traces").select("*", { count: "exact", head: true }).is("deleted_at", null),
        supabase.from("blackbox_reports").select("*", { count: "exact", head: true }),
        supabase.from("rules").select("*", { count: "exact", head: true }).is("deleted_at", null),
        supabase.from("traces").select("id, session_id, task_summary, created_at, step_count, failed_step_count").is("deleted_at", null).order("created_at", { ascending: false }).limit(5),
      ])
    : [{ count: 0 }, { count: 0 }, { count: 0 }, { data: [] }];

  return (
    <>
      <PageHeader eyebrow="Workspace" title="Dashboard" description="Your latest traces, reports, and prevention rules." action={<Link href="/traces/upload" className="product-primary">Upload trace</Link>} />
      <section className="mt-7 grid gap-3 sm:grid-cols-3">
        <Metric label="Traces uploaded" value={traces ?? 0} />
        <Metric label="Reports generated" value={reports ?? 0} />
        <Metric label="Rules created" value={rules ?? 0} />
      </section>
      <section className="mt-8 grid gap-4 lg:grid-cols-[1.5fr_0.8fr]">
        <div className="product-panel">
          <div className="flex items-center justify-between"><h2 className="product-section-title">Recent traces</h2><Link href="/dashboard/traces" className="product-link">View all</Link></div>
          <div className="mt-4 divide-y divide-white/[0.055]">
            {(recent.data ?? []).length ? (recent.data ?? []).map((trace) => (
              <div key={trace.id} className="flex items-center justify-between gap-4 py-3.5">
                <div className="min-w-0"><div className="truncate text-sm text-zinc-200">{trace.task_summary || trace.session_id || "Untitled trace"}</div><div className="mt-1 font-mono text-[10px] text-zinc-600">{trace.step_count} steps · {trace.failed_step_count} failed</div></div>
                <time className="shrink-0 text-[11px] text-zinc-600">{new Date(trace.created_at).toLocaleDateString()}</time>
              </div>
            )) : <EmptyState title="No traces yet" body="Upload your first trace to generate a Blackbox Report." href="/traces/upload" action="Upload trace" />}
          </div>
        </div>
        <div className="product-panel">
          <h2 className="product-section-title">Quick actions</h2>
          <div className="mt-4 space-y-2">
            <QuickAction href="/traces/upload" title="Upload trace" body="Analyze a new agent run" />
            <QuickAction href="/dashboard/traces" title="View reports" body="Review evidence and findings" />
            <QuickAction href="/dashboard/rules" title="Manage rules" body="Inspect persistent controls" />
          </div>
        </div>
      </section>
    </>
  );
}

export function PageHeader({ eyebrow, title, description, action }: { eyebrow?: string; title: string; description: string; action?: React.ReactNode }) {
  return <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div>{eyebrow && <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.16em] text-[#b34a58]">{eyebrow}</div>}<h1 className="text-2xl font-semibold tracking-[-0.03em] sm:text-3xl">{title}</h1><p className="mt-2 text-sm text-zinc-500">{description}</p></div>{action}</header>;
}
function Metric({ label, value }: { label: string; value: number }) { return <div className="product-panel"><div className="font-mono text-2xl tabular-nums tracking-[-0.04em]">{value}</div><div className="mt-2 text-xs text-zinc-500">{label}</div></div>; }
function QuickAction({ href, title, body }: { href: string; title: string; body: string }) { return <Link href={href} className="group flex items-center justify-between rounded-xl px-3 py-3 ring-1 ring-inset ring-white/[0.055] transition hover:bg-white/[0.035] hover:ring-white/[0.09]"><div><div className="text-sm text-zinc-200">{title}</div><div className="mt-0.5 text-xs text-zinc-600">{body}</div></div><span className="text-zinc-700 transition group-hover:translate-x-0.5 group-hover:text-zinc-400">→</span></Link>; }
function EmptyState({ title, body, href, action }: { title: string; body: string; href: string; action: string }) { return <div className="py-10 text-center"><div className="text-sm text-zinc-300">{title}</div><p className="mt-1 text-xs text-zinc-600">{body}</p><Link href={href} className="product-link mt-4 inline-block">{action}</Link></div>; }
