import { redirect } from "next/navigation";
import ProductShell from "@/components/product/ProductShell";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspacePlanUsage, listProjects } from "@/lib/projects-service";
import { getActiveProjectId } from "@/lib/active-project";
import { isReviewerDemoAppMetadata } from "@/lib/reviewer-demo-access";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  if (!supabase) redirect("/auth");
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth");

  const reviewerDemo = isReviewerDemoAppMetadata(user.app_metadata);
  let walkthroughCompleted = false;
  let walkthroughPersistence: "settings" | "local" = "local";

  if (!reviewerDemo) {
    const { data: settings, error: settingsError } = await supabase
      .from("user_settings")
      .select("walkthrough_completed")
      .eq("user_id", user.id)
      .maybeSingle();
    if (!settingsError) {
      walkthroughPersistence = "settings";
      walkthroughCompleted = settings?.walkthrough_completed === true;
    }
  }

  // Workspaces for the switcher. Best-effort: a failure here must not block the
  // app, so we fall back to an empty list and let the shell show a default.
  const [projects, workspaceUsage] = reviewerDemo
    ? [[], null]
    : await Promise.all([
        listProjects().catch(() => []),
        getCurrentWorkspacePlanUsage().catch(() => null),
      ]);
  const activeCookie = reviewerDemo ? null : await getActiveProjectId();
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
      reviewerDemo={reviewerDemo}
      walkthroughCompleted={walkthroughCompleted}
      walkthroughPersistence={walkthroughPersistence}
    >
      {children}
    </ProductShell>
  );
}
