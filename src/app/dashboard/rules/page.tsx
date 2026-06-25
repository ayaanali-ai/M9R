import Link from "next/link";
import { PageHeader } from "../page";
import { createClient } from "@/lib/supabase/server";

export default async function DashboardRulesPage() {
  const supabase = await createClient();
  const { data } = supabase ? await supabase.from("rules").select("id, title, leak_type, severity, is_active, created_at").is("deleted_at", null).order("created_at", { ascending: false }).limit(50) : { data: [] };
  return <><PageHeader title="Rules" description="Persistent controls created from report recommendations." action={<Link href="/rules" className="product-secondary">Open rule editor</Link>} /><div className="product-panel mt-7">{data?.length ? <div className="divide-y divide-white/[0.055]">{data.map((rule) => <div key={rule.id} className="flex items-center justify-between gap-4 py-4"><div><div className="text-sm text-zinc-200">{rule.title}</div><div className="mt-1 font-mono text-[10px] text-zinc-600">{rule.leak_type} · {rule.severity}</div></div><span className={`text-[10px] ${rule.is_active ? "text-emerald-400" : "text-zinc-600"}`}>{rule.is_active ? "Active" : "Inactive"}</span></div>)}</div> : <div className="py-14 text-center text-sm text-zinc-500">No rules have been created yet.</div>}</div></>;
}
