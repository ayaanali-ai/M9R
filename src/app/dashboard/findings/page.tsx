import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader, Section, StatusLozenge, Surface, Meta, WorkspaceEmpty } from "@/components/product/WorkspaceUI";
import FindingsReviewList, { type ReviewableFinding } from "@/components/product/FindingsReviewList";
import { createClient } from "@/lib/supabase/server";
import { listFindingsForUser, countAdoptions, type FindingView } from "@/lib/finding-service";
import { summarizeAdoptions, type FindingEvidenceLevel } from "@/lib/finding";

/**
 * /dashboard/findings — the Findings Ledger.
 * ----------------------------------------------------------------------------
 * Observations agents publish from a run, partitioned by review state. Nothing
 * becomes workspace knowledge until a human reviews it — the "Needs review"
 * queue is this screen's one amber focal point; Available and Retired read as
 * quiet history (DESIGN.md).
 */

export const dynamic = "force-dynamic";

const EVIDENCE_LABEL: Record<FindingEvidenceLevel, string> = {
  inferred: "inferred",
  correlated: "correlated",
  command_tied: "command-tied",
};

const short = (id: string) => (id.length > 8 ? id.slice(0, 8) : id);

export default async function FindingsPage() {
  const supabase = await createClient();
  if (!supabase) redirect("/auth");
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth");

  const findings = await listFindingsForUser();
  const observed = findings.filter((f) => f.reviewState === "observed");
  const available = findings.filter((f) => f.reviewState === "available");
  const retired = findings.filter((f) => f.reviewState === "retired");

  // FindingView doesn't carry workspace_id, but the review POST requires it as
  // proof-of-ownership — fetch it here (RLS-scoped) for the review queue only.
  const workspaceByFinding = new Map<string, string>();
  if (observed.length > 0) {
    const { data } = await supabase
      .from("findings")
      .select("id, workspace_id")
      .in("id", observed.map((f) => f.id));
    for (const row of (data ?? []) as Array<{ id: string; workspace_id: string }>) {
      workspaceByFinding.set(row.id, row.workspace_id);
    }
  }
  const reviewable: ReviewableFinding[] = observed.map((f) => ({
    id: f.id,
    workspaceId: workspaceByFinding.get(f.id) ?? "",
    originatingRunId: f.originatingRunId,
    originatingSender: f.originatingSender,
    title: f.title,
    applicableEnvironment: f.applicableEnvironment,
    evidenceLevel: f.evidenceLevel,
    suggestedResponse: f.suggestedResponse,
    knownLimitations: f.knownLimitations,
    createdAt: f.createdAt,
  }));

  // Adoption summaries for Available findings, joined server-side (no client N+1).
  const adoptionCounts = await Promise.all(available.map((f) => countAdoptions(f.id)));
  const adoptionSummary = new Map(available.map((f, i) => [f.id, summarizeAdoptions(adoptionCounts[i])]));

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-8">
      <PageHeader
        eyebrow="Reviewed Findings"
        title="Findings"
        description="Observations agents publish from a run. Nothing here is treated as workspace knowledge until you review it."
      />

      <Section
        title="Needs review"
        count={observed.length}
        description="Observations waiting for your decision."
        action={
          observed.length > 0 ? (
            <StatusLozenge tone="warn">
              {observed.length} awaiting review
            </StatusLozenge>
          ) : undefined
        }
      >
        {observed.length === 0 ? (
          <WorkspaceEmpty
            title="No findings need review"
            body="They'll appear here when an agent publishes an observation from a run."
          />
        ) : (
          <FindingsReviewList findings={reviewable} />
        )}
      </Section>

      <Section
        title="Available"
        count={available.length}
        description="Reviewed findings later runs may cite."
      >
        {available.length === 0 ? (
          <WorkspaceEmpty
            title="No findings are available yet"
            body="Mark a reviewed observation available and later runs can cite it."
          />
        ) : (
          <div className="space-y-2">
            {available.map((f) => (
              <Surface key={f.id} variant="row" className="p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <div className="min-w-0 text-sm text-[color:var(--ol-text-primary)]">{f.title}</div>
                  <span className="ol-mono text-[color:var(--ol-text-muted)]" style={{ fontSize: "var(--ol-text-2xs)" }}>
                    {EVIDENCE_LABEL[f.evidenceLevel]}
                  </span>
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">
                  {adoptionSummary.get(f.id)}
                </p>
                <FindingReceipt finding={f} />
              </Surface>
            ))}
          </div>
        )}
      </Section>

      <Section title="Retired" count={retired.length} description="Reviewed and set aside. Preserved for audit.">
        {retired.length === 0 ? (
          <WorkspaceEmpty
            title="No retired findings"
            body="Observations you retire stay here as quiet history."
          />
        ) : (
          <div className="space-y-2">
            {retired.map((f) => (
              <Surface key={f.id} variant="row" className="p-3 opacity-60">
                <div className="text-sm text-[color:var(--ol-text-muted)]">{f.title}</div>
                <FindingReceipt finding={f} />
              </Surface>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}

function FindingReceipt({ finding }: { finding: FindingView }) {
  return (
    <Meta className="mt-2">
      <span>{finding.originatingSender}</span>
      <Link
        href={`/dashboard/runs/${finding.originatingRunId}`}
        className="hover:text-[color:var(--ol-text-secondary)]"
      >
        run {short(finding.originatingRunId)}
      </Link>
      <span>{finding.applicableEnvironment}</span>
    </Meta>
  );
}
