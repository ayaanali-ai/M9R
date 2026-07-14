import { redirect } from "next/navigation";
import { Meta, PageHeader, Section, Surface, StatusLozenge } from "@/components/product/WorkspaceUI";
import { createClient } from "@/lib/supabase/server";
import { listFindingsForUser, countAdoptions } from "@/lib/finding-service";
import {
  summarizeTokenEfficiency,
  summarizeFindingReuse,
  summarizeCoordinationCost,
  type RunTokenSample,
  type TokenEfficiencyReport,
  type FindingReuseReport,
  type CoordinationCostReport,
} from "@/lib/efficiency-metrics";
import { isRunMode } from "@/lib/run-mode";

/**
 * /dashboard/efficiency — the Phase 11 Efficiency Report.
 * ----------------------------------------------------------------------------
 * Read-only ruled numeric rows (Run Ledger material, not chart widgets).
 * Every number is a real count; unknown stays unknown — null renders as "—"
 * or "Not enough data yet", never as 0. The single permitted amber element is
 * the unresolved-coordination line, when present.
 */

export const dynamic = "force-dynamic";

const REQUEST_TYPES = ["HELP_REQUESTED", "CHECK_REQUESTED"];

async function loadEfficiencyReport(): Promise<{
  tokenEfficiency: TokenEfficiencyReport;
  findingReuse: FindingReuseReport;
  coordinationCost: CoordinationCostReport;
}> {
  const db = await createClient();
  if (!db) redirect("/auth");
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) redirect("/auth");

  // Same aggregation as GET /api/agent/efficiency, run server-side with the
  // cookie client (RLS-scoped) instead of a self-fetch.
  const { data: runRows, error: runError } = await db.from("agent_runs").select("id, run_mode, behavior").limit(500);
  if (runError && runError.code !== "42703" && !/column .* does not exist/i.test(runError.message ?? "")) throw runError;
  const runs = (runRows ?? []) as Array<{ id: string; run_mode?: string | null; behavior?: { totalTokens?: number | null; inputTokens?: number | null; outputTokens?: number | null; costUsd?: number | null } | null }>;

  const samples: RunTokenSample[] = runs.map((r) => ({
    mode: isRunMode(r.run_mode) ? r.run_mode : "solo",
    knownTokens: typeof r.behavior?.totalTokens === "number" ? r.behavior.totalTokens : null,
    knownInputTokens: typeof r.behavior?.inputTokens === "number" ? r.behavior.inputTokens : null,
    knownOutputTokens: typeof r.behavior?.outputTokens === "number" ? r.behavior.outputTokens : null,
    knownCostUsd: typeof r.behavior?.costUsd === "number" ? r.behavior.costUsd : null,
  }));
  const tokenEfficiency = summarizeTokenEfficiency(samples);

  const availableFindings = await listFindingsForUser({ onlyAvailable: true });
  const adoptionCounts = await Promise.all(availableFindings.map((f) => countAdoptions(f.id)));
  const findingReuse = summarizeFindingReuse(adoptionCounts.map((c) => ({ adoptedCount: c.totalAdoptions })));

  let coordinationCost: CoordinationCostReport = { coordinatedOrAssuranceRuns: 0, unresolvedCoordinationRuns: 0 };
  const runIds = runs.map((r) => r.id);
  if (runIds.length > 0) {
    const { data: dispatchRows, error: dispatchError } = await db
      .from("dispatches")
      .select("run_id, type, resolution_state")
      .in("run_id", runIds)
      .in("type", REQUEST_TYPES);
    if (!dispatchError) {
      const byRun = new Map<string, { issued: number; resolved: number }>();
      for (const row of (dispatchRows ?? []) as Array<{ run_id: string; resolution_state: string }>) {
        const entry = byRun.get(row.run_id) ?? { issued: 0, resolved: 0 };
        entry.issued += 1;
        if (row.resolution_state === "resolved") entry.resolved += 1;
        byRun.set(row.run_id, entry);
      }
      coordinationCost = summarizeCoordinationCost(
        runs.map((r) => {
          const usage = byRun.get(r.id) ?? { issued: 0, resolved: 0 };
          return {
            mode: isRunMode(r.run_mode) ? r.run_mode : ("solo" as const),
            requestsIssued: usage.issued,
            requestsResolved: usage.resolved,
          };
        }),
      );
    }
  }

  return { tokenEfficiency, findingReuse, coordinationCost };
}

const MODE_LABEL: Record<"solo" | "coordinated" | "assurance", string> = {
  solo: "Solo",
  coordinated: "Coordinated",
  assurance: "Assurance",
};

/** Whole-number average with grouping; null (no known-token runs) renders as an em dash. */
function formatTokens(avg: number | null): string {
  return avg === null ? "—" : Math.round(avg).toLocaleString("en-US");
}

function formatPercent(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

/** USD with cents; null (no known-cost runs) renders as an em dash — never $0.00. */
function formatCost(totalUsd: number | null): string {
  return totalUsd === null ? "—" : `$${totalUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** One ruled numeric row: label left, mono numerals right-aligned in fixed columns. */
function LedgerRow({ label, cells }: { label: string; cells: Array<{ caption: string; value: string }> }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <span className="text-[13px] text-[color:var(--ol-text-secondary)]">{label}</span>
      <span className="flex items-baseline gap-6">
        {cells.map((cell) => (
          <span key={cell.caption} className="flex min-w-[110px] items-baseline justify-between gap-2">
            <span className="wf-micro text-[color:var(--ol-text-faint)]">{cell.caption}</span>
            <span className="ol-mono ol-num text-[13px] text-[color:var(--ol-text-primary)]">{cell.value}</span>
          </span>
        ))}
      </span>
    </div>
  );
}

export default async function EfficiencyPage() {
  const { tokenEfficiency, findingReuse, coordinationCost } = await loadEfficiencyReport();
  const unknownPct = Math.round(tokenEfficiency.unknownTokenCoverage * 100);
  const unresolved = coordinationCost.unresolvedCoordinationRuns;

  return (
    <>
      <PageHeader
        eyebrow="Coordination cost"
        title="Efficiency"
        description="What coordination actually cost, only where the data is known. Unknown stays unknown — nothing here is estimated."
      />

      <div className="mt-6 flex flex-col gap-8">
        <Section title="Token usage by Run Mode" description="Averages cover known-token runs only.">
          <Surface className="divide-y divide-[color:var(--ol-border-subtle)] px-4 py-1">
            {(["solo", "coordinated", "assurance"] as const).map((mode) => {
              const row = tokenEfficiency.byMode[mode];
              return (
                <LedgerRow
                  key={mode}
                  label={MODE_LABEL[mode]}
                  cells={[
                    { caption: "runs", value: String(row.runCount) },
                    { caption: "known-token runs", value: String(row.knownTokenRuns) },
                    { caption: "avg tokens", value: formatTokens(row.averageKnownTokens) },
                    { caption: "avg input", value: formatTokens(row.averageKnownInputTokens) },
                    { caption: "avg output", value: formatTokens(row.averageKnownOutputTokens) },
                    { caption: "known cost", value: formatCost(row.totalKnownCostUsd) },
                  ]}
                />
              );
            })}
          </Surface>
          {/* Data-completeness fact, not a decision signal — stays faint, never amber. */}
          <Meta className="mt-2">
            <span>
              {unknownPct}% of runs have unknown token usage ({tokenEfficiency.totalRuns} run
              {tokenEfficiency.totalRuns === 1 ? "" : "s"} recorded)
            </span>
            <span>Total known cost: {formatCost(tokenEfficiency.totalKnownCostUsd)}</span>
          </Meta>
        </Section>

        <Section title="Finding reuse" description="Reviewed Findings adopted by later runs.">
          <Surface className="divide-y divide-[color:var(--ol-border-subtle)] px-4 py-1">
            <LedgerRow
              label="Available Findings"
              cells={[{ caption: "count", value: String(findingReuse.totalAvailable) }]}
            />
            <LedgerRow label="Adopted" cells={[{ caption: "count", value: String(findingReuse.adoptedCount) }]} />
            <LedgerRow
              label="Reuse rate"
              cells={[
                {
                  caption: "share",
                  // Null means no available Findings to have a rate over — never "0%".
                  value: findingReuse.reuseRate === null ? "Not enough data yet" : formatPercent(findingReuse.reuseRate),
                },
              ]}
            />
          </Surface>
        </Section>

        <Section title="Coordination cost" description="Runs that requested help or a check from another agent.">
          <Surface className="divide-y divide-[color:var(--ol-border-subtle)] px-4 py-1">
            <LedgerRow
              label="Coordinated or assurance runs with requests"
              cells={[{ caption: "count", value: String(coordinationCost.coordinatedOrAssuranceRuns) }]}
            />
          </Surface>
          {unresolved > 0 && (
            <div className="mt-3 flex items-center gap-2">
              {/* The one amber decision signal on this screen. */}
              <StatusLozenge tone="warn">
                {unresolved} run{unresolved === 1 ? "" : "s"} requested help that was never resolved
              </StatusLozenge>
            </div>
          )}
        </Section>
      </div>
    </>
  );
}
