import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/product/WorkspaceUI";
import RunPassportDocument from "@/components/product/RunPassportDocument";
import { loadRunPassportForUser } from "@/lib/run-passport-loader";
import { agentLabel, deriveRunDisplayState, normalizeAgentKind } from "@/lib/agent-workspace-data";
import { runPassportHref, watchfloorHref } from "@/lib/run-navigation";

/**
 * /dashboard/runs/[id] — the full Run Passport record page.
 * ----------------------------------------------------------------------------
 * The Review Record as an addressable document. Cookie-authenticated and
 * owner-scoped through run-passport-loader; a run outside the signed-in user's
 * RLS scope 404s. Read-only apart from the human review decision, which posts
 * to the existing review route.
 */

export const dynamic = "force-dynamic";

export default async function RunPassportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ agent?: string; run?: string }>;
}) {
  const { id } = await params;
  const loaded = await loadRunPassportForUser(id);
  if (!loaded) notFound();

  const { run, passport } = loaded;
  const agentKind = normalizeAgentKind(run.agent_kind);
  const selection = await searchParams;
  if (selection.agent !== agentKind || selection.run !== run.id) {
    redirect(runPassportHref(run.id, agentKind));
  }
  const label = agentLabel(agentKind);
  const displayState = deriveRunDisplayState({
    run,
    evidence: {
      sessionId: passport.latest_session_id ?? run.latest_session_id,
      approved: passport.evidence.human_review_present,
    },
    passport: { status: passport.passport_status },
    review: { decision: passport.human_review.decision },
    // The record route loads one preserved run, not a live connection.
    connection: { status: "unavailable" },
    isCurrentRun: false,
  });

  return (
    <>
      <PageHeader
        eyebrow="Review Record"
        title="Run Passport"
        description="Agents work. Humans approve. OathLock records."
        action={
          <Link
            href={watchfloorHref(agentKind, run.id)}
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
          displayState={displayState}
          rulesLoadedFallback={run.rules_loaded_count}
          variant="page"
        />
      </div>
    </>
  );
}
