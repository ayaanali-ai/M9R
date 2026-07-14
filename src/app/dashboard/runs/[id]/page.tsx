import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/product/WorkspaceUI";
import RunPassportDocument from "@/components/product/RunPassportDocument";
import RunRoomThread from "@/components/product/RunRoomThread";
import { loadRunPassportForUser } from "@/lib/run-passport-loader";
import { agentLabel, deriveRunDisplayState, normalizeAgentKind } from "@/lib/agent-workspace-data";
import { runPassportHref, watchfloorHref } from "@/lib/run-navigation";
import { listDispatchesForRun } from "@/lib/dispatch-service";
import { listResponsesForRun } from "@/lib/response-service";
import { buildRunThread } from "@/lib/run-thread";
import { createClient } from "@/lib/supabase/server";

/**
 * Read the run's coordination columns (Phase 8) through the signed-in user's
 * cookie client. Tolerates deployments where the columns are not migrated yet
 * (mirrors bounded-assistance-service.ts's missing-column handling).
 */
async function readRunCoordination(runId: string): Promise<{ runMode: string; parentRunId: string | null }> {
  const fallback = { runMode: "solo", parentRunId: null };
  const db = await createClient();
  if (!db) return fallback;
  const { data, error } = await db
    .from("agent_runs")
    .select("run_mode, parent_run_id")
    .eq("id", runId)
    .maybeSingle();
  if (error || !data) return fallback;
  const row = data as { run_mode?: string | null; parent_run_id?: string | null };
  return { runMode: row.run_mode ?? "solo", parentRunId: row.parent_run_id ?? null };
}

async function readResultAdoptions(runId: string): Promise<Array<{ id: string; decision: string; rationale: string; planEffect: string; createdAt: string }>> {
  const db = await createClient();
  if (!db) return [];
  const { data, error } = await db.from("result_adoptions")
    .select("id, decision, rationale, plan_effect, created_at").eq("run_id", runId).order("created_at");
  if (error) return [];
  return (data ?? []).map((row) => ({
    id: row.id as string,
    decision: row.decision as string,
    rationale: row.rationale as string,
    planEffect: row.plan_effect as string,
    createdAt: row.created_at as string,
  }));
}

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
  const [dispatches, responses, coordination, resultAdoptions] = await Promise.all([
    listDispatchesForRun(run.id),
    listResponsesForRun(run.id),
    readRunCoordination(run.id),
    readResultAdoptions(run.id),
  ]);
  const thread = buildRunThread(dispatches, responses);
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

        <RunRoomThread
          runId={run.id}
          thread={thread}
          runMode={coordination.runMode}
          parentRunId={coordination.parentRunId}
          resultAdoptions={resultAdoptions}
        />
      </div>
    </>
  );
}
