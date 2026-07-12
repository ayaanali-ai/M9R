import { redirect } from "next/navigation";
import { Space_Grotesk, JetBrains_Mono } from "next/font/google";
import ProductShell from "@/components/product/ProductShell";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspacePlanUsage, listProjects } from "@/lib/projects-service";
import { getActiveProjectId } from "@/lib/active-project";
import { isReviewerDemoAppMetadata } from "@/lib/reviewer-demo-access";
import { loadAgentStatusSummary } from "@/lib/agent-status-summary";

export const dynamic = "force-dynamic";

/**
 * Watchfloor type system (design constitution — see DESIGN.md):
 *  - Space Grotesk: display voice — masthead, state labels, document titles.
 *  - JetBrains Mono: instrument voice — ids, custody lines, microlabels, tables.
 *  - Geist (root layout) stays the body voice; Saira Stencil (root) stamps.
 */
const wfDisplay = Space_Grotesk({
  variable: "--wf-display",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});
const wfMono = JetBrains_Mono({
  variable: "--wf-mono",
  subsets: ["latin"],
  weight: ["400", "500", "700"],
});

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  if (!supabase) redirect("/auth");
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth");

  const reviewerDemo = isReviewerDemoAppMetadata(user.app_metadata);
  // Workspaces for the switcher. Best-effort: a failure here must not block the
  // app, so we fall back to an empty list and let the shell show a default.
  const [projects, workspaceUsage, agentStatus] = reviewerDemo
    ? [[], null, {}]
    : await Promise.all([
        listProjects().catch(() => []),
        getCurrentWorkspacePlanUsage().catch(() => null),
        loadAgentStatusSummary().catch(() => ({})),
      ]);
  const activeCookie = reviewerDemo ? null : await getActiveProjectId();
  // Resolve the active workspace: the cookie if still valid, else the first project.
  const activeProjectId =
    (activeCookie && projects.some((p) => p.id === activeCookie) ? activeCookie : projects[0]?.id) ??
    null;

  return (
    <div className={`${wfDisplay.variable} ${wfMono.variable} wf-root contents`} data-bs-mode="night" suppressHydrationWarning>
      {/* Pre-paint: restore the persisted Watchfloor mode before first render
          so Night Watch users never see a bone flash. */}
      <script
        dangerouslySetInnerHTML={{
          __html:
            "try{var m=localStorage.getItem('oathlock_mode');if(m==='night'||m==='day'){document.currentScript.parentElement.setAttribute('data-bs-mode',m);}}catch(e){}",
        }}
      />
      <ProductShell
        email={user.email ?? "OathLock user"}
        userId={user.id}
        projects={projects}
        activeProjectId={activeProjectId}
        workspaceUsage={workspaceUsage}
        agentStatus={agentStatus}
        reviewerDemo={reviewerDemo}
      >
        {children}
      </ProductShell>
    </div>
  );
}
