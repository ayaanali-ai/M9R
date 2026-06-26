import Link from "next/link";
import { PageHeader, WorkspaceEmpty } from "@/components/product/WorkspaceUI";
import { createClient } from "@/lib/supabase/server";

export default async function TracesPage() {
  const supabase = await createClient();
  const { data } = supabase
    ? await supabase
        .from("traces")
        .select("id, session_id, task_summary, created_at, step_count, failed_step_count, has_cost_data")
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(50)
    : { data: [] };

  return (
    <>
      <PageHeader
        eyebrow="Workspace"
        title="Traces & reports"
        description="Execution history and the Blackbox Reports generated from it."
        action={
          <Link href="/dashboard#quick-upload" className="product-primary">
            Upload trace
          </Link>
        }
      />

      <div className="workspace-panel mt-7">
        {data?.length ? (
          <div className="divide-y divide-white/[0.055]">
            {data.map((trace) => {
              const failed = trace.failed_step_count ?? 0;
              return (
                <div
                  key={trace.id}
                  className="group grid gap-3 rounded-lg px-2 py-4 transition-colors hover:bg-white/[0.025] sm:grid-cols-[1fr_auto_auto] sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm text-zinc-200">
                      {trace.task_summary || trace.session_id || "Untitled trace"}
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-zinc-600">
                      {trace.session_id || trace.id}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-zinc-500">
                    <span className={`h-1.5 w-1.5 rounded-full ${failed > 0 ? "bg-amber-400" : "bg-emerald-400"}`} aria-hidden />
                    {trace.step_count ?? 0} steps · {failed} failed
                  </div>
                  <time className="text-xs text-zinc-600">
                    {new Date(trace.created_at).toLocaleDateString()}
                  </time>
                </div>
              );
            })}
          </div>
        ) : (
          <WorkspaceEmpty
            title="No runs here yet"
            body="Upload an agent run and OathLock builds an evidence-backed report you can come back to. Every trace you analyze lands here."
            action={
              <Link href="/dashboard#quick-upload" className="product-secondary">
                Analyze your first trace
              </Link>
            }
          />
        )}
      </div>
    </>
  );
}
