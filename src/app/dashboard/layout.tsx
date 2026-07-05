import { redirect } from "next/navigation";
import ProductShell from "@/components/product/ProductShell";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspacePlanUsage, listProjects } from "@/lib/projects-service";
import { getActiveProjectId } from "@/lib/active-project";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  if (!supabase) redirect("/auth");
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth");

  // Workspaces for the switcher. Best-effort: a failure here must not block the
  // app, so we fall back to an empty list and let the shell show a default.
  const [projects, workspaceUsage] = await Promise.all([
    listProjects().catch(() => []),
    getCurrentWorkspacePlanUsage().catch(() => null),
  ]);
  const activeCookie = await getActiveProjectId();
  // Resolve the active workspace: the cookie if still valid, else the first project.
  const activeProjectId =
    (activeCookie && projects.some((p) => p.id === activeCookie) ? activeCookie : projects[0]?.id) ??
    null;

  return (
    <ProductShell
      email={user.email ?? "OathLock user"}
      userId={user.id}
      projects={projects}
      activeProjectId={activeProjectId}
      workspaceUsage={workspaceUsage}
    >
      {children}
    </ProductShell>
  );
}
