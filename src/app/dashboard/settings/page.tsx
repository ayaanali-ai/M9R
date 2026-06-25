import { PageHeader } from "@/components/product/WorkspaceUI";
import { createClient } from "@/lib/supabase/server";

export default async function SettingsPage() {
  const supabase = await createClient();
  const { data: { user } } = supabase ? await supabase.auth.getUser() : { data: { user: null } };
  return <><PageHeader title="Settings" description="Account and workspace preferences." /><section className="product-panel mt-7 max-w-2xl"><h2 className="product-section-title">Account</h2><dl className="mt-5 space-y-4 text-sm"><div className="grid gap-1 sm:grid-cols-[9rem_1fr]"><dt className="text-zinc-600">Email</dt><dd className="text-zinc-300">{user?.email}</dd></div><div className="grid gap-1 sm:grid-cols-[9rem_1fr]"><dt className="text-zinc-600">User ID</dt><dd className="break-all font-mono text-xs text-zinc-500">{user?.id}</dd></div></dl></section></>;
}
