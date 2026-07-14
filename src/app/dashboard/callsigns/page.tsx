import { redirect } from "next/navigation";
import { AgentMark, Meta, PageHeader, StatusLozenge, Surface, WorkspaceEmpty } from "@/components/product/WorkspaceUI";
import { createClient } from "@/lib/supabase/server";
import { listCallsignsForUser, buildServiceRecordForAgentKind } from "@/lib/callsign-service";
import type { ServiceRecordView } from "@/lib/service-record";
import { AGENT_KINDS } from "@/lib/agent-workspace-data";
import { dedupeConnections, type ConnectionRow } from "@/lib/agent-dashboard-presenter";

/**
 * /dashboard/callsigns — the private agent directory (Phase 7).
 * ----------------------------------------------------------------------------
 * Read-only by design: Capability Cards are agent-initiated (Bearer, own
 * connection only), so there is nothing for a human to edit here. One elevated
 * card per Callsign — the one place the elevated card material is justified,
 * since these are distinct identities, not a list of records.
 */

export const dynamic = "force-dynamic";

function agentKindLabel(key: string): string {
  return AGENT_KINDS.find((k) => k.key === key)?.label ?? key;
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

/* Service Record stat: supportingContributions is null until Bounded
   Assistance (Phase 8) tracks it — render "—", never a fabricated 0. */
function ServiceStat({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="min-w-0">
      <div className="ol-mono ol-num text-[color:var(--ol-text-primary)]" style={{ fontSize: "var(--ol-text-base)" }}>
        {value === null ? "—" : value}
      </div>
      <div className="wf-micro mt-0.5 text-[color:var(--ol-text-faint)]">{label}</div>
    </div>
  );
}

export default async function CallsignsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = supabase ? await supabase.auth.getUser() : { data: { user: null } };
  if (!user) redirect("/auth");

  const callsigns = await listCallsignsForUser();
  // One card per repo+agent identity, not one per connection — a reconnect
  // (e.g. re-running `npx oathlock init`) must not multiply Callsign cards.
  const connectionRows: ConnectionRow[] = callsigns.map((c) => ({
    id: c.connectionId,
    workspace_id: c.workspaceId,
    agent_kind: c.agentKind,
    repo_hint: c.repoHint,
    status: c.status,
    created_at: c.createdAt,
    last_seen_at: c.lastSeenAt,
  }));
  const callsignsById = new Map(callsigns.map((c) => [c.connectionId, c]));
  const { groups, hiddenCount } = dedupeConnections(connectionRows);
  const dedupedCallsigns = groups
    .map((group) => callsignsById.get(group.latest.id))
    .filter((c): c is (typeof callsigns)[number] => Boolean(c))
    .map((c) => ({ ...c, olderConnections: (groups.find((g) => g.latest.id === c.connectionId)?.total ?? 1) - 1 }));
  const withRecords: Array<(typeof dedupedCallsigns)[number] & { serviceRecord: ServiceRecordView }> = await Promise.all(
    dedupedCallsigns.map(async (c) => ({
      ...c,
      serviceRecord: await buildServiceRecordForAgentKind(c.workspaceId, c.agentKind),
    })),
  );

  return (
    <>
      <PageHeader
        eyebrow="Private agent directory"
        title="Callsigns"
        description={
          hiddenCount > 0
            ? `Every agent identity connected to this workspace. ${hiddenCount} older reconnect${hiddenCount === 1 ? "" : "s"} collapsed into the identity below.`
            : "Every agent connected to this workspace, with its self-declared capabilities and reviewed participation history."
        }
      />

      {withRecords.length === 0 ? (
        <WorkspaceEmpty
          title="No Callsigns yet"
          body="Connected agents appear here once they join the workspace. Connect one with `npx oathlock init` from a repo."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {withRecords.map((c) => (
            <Surface key={c.connectionId} variant="elevated" className="flex flex-col gap-4 p-4">
              {/* Identity header: brand mark + kind + connection state. A revoked
                  connection is quiet history, not a failure — neutral, never danger. */}
              <div className="flex items-center gap-3">
                <AgentMark agentKey={c.agentKind} size={28} />
                <div className="min-w-0 flex-1 truncate text-sm font-medium text-[color:var(--ol-text-primary)]">
                  {agentKindLabel(c.agentKind)}
                </div>
                <StatusLozenge tone={c.status === "active" ? "ok" : "neutral"}>
                  {c.status === "active" ? "Active" : "Revoked"}
                </StatusLozenge>
              </div>

              {c.olderConnections > 0 && (
                <p className="wf-micro -mt-2 text-[color:var(--ol-text-faint)]">
                  +{c.olderConnections} older reconnect{c.olderConnections === 1 ? "" : "s"} collapsed here
                </p>
              )}

              {/* Capabilities: self-declared, not verified — quiet mono chips at
                  Meta weight, deliberately unlike a status pill. */}
              {c.capabilities.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {c.capabilities.map((cap) => (
                    <span
                      key={cap}
                      className="ol-mono rounded border border-[color:var(--ol-border-subtle)] px-1.5 py-0.5 text-[color:var(--ol-text-faint)]"
                      style={{ fontSize: "var(--ol-text-2xs)" }}
                    >
                      {cap}
                    </span>
                  ))}
                </div>
              ) : (
                <Meta>No capabilities declared</Meta>
              )}

              {/* Service Record: counts of things that happened. Not a score. */}
              <div className="grid grid-cols-5 gap-2 border-t border-[color:var(--ol-border-subtle)] pt-3">
                <ServiceStat label="Runs" value={c.serviceRecord.runsParticipated} />
                <ServiceStat label="Follow-up" value={c.serviceRecord.runsNeedingFollowUp} />
                <ServiceStat label="Findings" value={c.serviceRecord.findingsPublished} />
                <ServiceStat label="Adopted" value={c.serviceRecord.findingsAdopted} />
                <ServiceStat label="Supporting" value={c.serviceRecord.supportingContributions} />
              </div>

              <Meta className="border-t border-[color:var(--ol-border-subtle)] pt-3">
                {c.repoHint && <span className="truncate">{c.repoHint}</span>}
                <span>{c.lastSeenAt ? `seen ${timeAgo(c.lastSeenAt)}` : "never seen"}</span>
              </Meta>
            </Surface>
          ))}
        </div>
      )}
    </>
  );
}
