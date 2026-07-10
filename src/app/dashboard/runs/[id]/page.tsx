import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/product/WorkspaceUI";
import RunPassportDocument from "@/components/product/RunPassportDocument";
import { loadRunPassportForUser } from "@/lib/run-passport-loader";
import { agentLabel, normalizeAgentKind } from "@/lib/agent-workspace-data";

/**
 * /dashboard/runs/[id] — the full Run Passport record page.
 * ----------------------------------------------------------------------------
 * The Review Record as an addressable document. Cookie-authenticated and
 * owner-scoped through run-passport-loader; a run outside the signed-in user's
 * RLS scope 404s. Read-only apart from the human review decision, which posts
 * to the existing review route.
 */

export const dynamic = "force-dynamic";

export default async function RunPassportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const loaded = await loadRunPassportForUser(id);
  if (!loaded) notFound();

  const { run, passport } = loaded;
  const label = agentLabel(normalizeAgentKind(run.agent_kind));

  return (
    <>
      <PageHeader
        eyebrow="Review Record"
        title="Run Passport"
        description="Agents work. Humans approve. OathLock records."
        action={
          <Link
            href="/dashboard/agents"
            className="text-[12px] font-medium text-[color:var(--ol-accent-text)] hover:underline"
          >
            ← Back to the Watchfloor
          </Link>
        }
      />

      <div className="mx-auto mt-5 max-w-3xl">
        <RunPassportDocument
          runId={run.id}
          taskTitle={run.task_title}
          agentLabel={label}
          passport={passport}
          rulesLoadedFallback={run.rules_loaded_count}
          variant="page"
        />
      </div>
    </>
  );
}
