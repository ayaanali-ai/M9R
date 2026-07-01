import { PageHeader } from "@/components/product/WorkspaceUI";
import DashboardOverview from "@/components/product/DashboardOverview";
import { loadWorkspaceOverview } from "@/lib/workspace-overview-data";

/**
 * /dashboard — the cross-agent Overview.
 * ----------------------------------------------------------------------------
 * The landing page after login. It answers "what needs me right now?" across
 * every agent: the status strip, live runs, the needs-approval roll-up, and Run
 * B readiness — each deep-linking into the per-agent Agent Workspace where the
 * actual approve/promote actions live. All data is real and owner-scoped (RLS).
 */

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const { status, agents, initialRuns } = await loadWorkspaceOverview();

  return (
    <>
      <PageHeader
        eyebrow="Overview"
        title="Command center"
        description="What needs you right now — across every connected agent."
      />
      <DashboardOverview status={status} agents={agents} initialRuns={initialRuns} />
    </>
  );
}
