import { redirect } from "next/navigation";
import ProductShell from "@/components/product/ProductShell";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  if (!supabase) redirect("/auth");
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth");
  return <ProductShell email={user.email ?? "OathLock user"}>{children}</ProductShell>;
}
