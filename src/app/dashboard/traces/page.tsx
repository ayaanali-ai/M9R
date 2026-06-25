import Link from "next/link";
import { PageHeader } from "../page";
import { createClient } from "@/lib/supabase/server";

export default async function TracesPage() {
  const supabase = await createClient();
  const { data } = supabase ? await supabase.from("traces").select("id, session_id, task_summary, created_at, step_count, failed_step_count, has_cost_data").is("deleted_at", null).order("created_at", { ascending: false }).limit(50) : { data: [] };
  return <><PageHeader title="Traces & reports" description="Execution history and generated Blackbox Reports." action={<Link href="/traces/upload" className="product-primary">Upload trace</Link>} /><div className="product-panel mt-7">{data?.length ? <div className="divide-y divide-white/[0.055]">{data.map((trace) => <div key={trace.id} className="grid gap-3 py-4 sm:grid-cols-[1fr_auto_auto] sm:items-center"><div><div className="text-sm text-zinc-200">{trace.task_summary || trace.session_id || "Untitled trace"}</div><div className="mt-1 font-mono text-[10px] text-zinc-600">{trace.session_id || trace.id}</div></div><div className="text-xs text-zinc-500">{trace.step_count} steps · {trace.failed_step_count} failed</div><time className="text-xs text-zinc-600">{new Date(trace.created_at).toLocaleDateString()}</time></div>)}</div> : <div className="py-14 text-center text-sm text-zinc-500">No traces in this workspace yet.</div>}</div></>;
}
