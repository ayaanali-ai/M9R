import { PageHeader } from "@/components/product/WorkspaceUI";
import { createClient } from "@/lib/supabase/server";

export default async function ProjectsPage() {
  const supabase = await createClient();
  const { data } = supabase ? await supabase.from("projects").select("id, name, description, created_at").is("deleted_at", null).order("created_at", { ascending: true }) : { data: [] };
  return <><PageHeader title="Projects" description="Keep traces and rules grouped by product or environment." /><div className="mt-7 grid gap-3 sm:grid-cols-2">{data?.length ? data.map((project) => <article key={project.id} className="product-panel"><div className="text-sm font-medium">{project.name}</div><p className="mt-2 text-xs leading-relaxed text-zinc-500">{project.description || "Private OathLock workspace"}</p></article>) : <article className="product-panel"><div className="text-sm font-medium">Default workspace</div><p className="mt-2 text-xs text-zinc-500">Your first project will be created when the database migration is applied.</p></article>}</div></>;
}
