import { redirect } from "next/navigation";
import { AgentMark, Meta, PageHeader, StatusLozenge, Surface, WorkspaceEmpty } from "@/components/product/WorkspaceUI";
import { createClient } from "@/lib/supabase/server";
import { listCallsignsForUser, buildServiceRecordForAgentKind } from "@/lib/callsign-service";
import type { ServiceRecordView } from "@/lib/service-record";
import { AGENT_KINDS } from "@/lib/agent-workspace-data";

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
  const withRecords: Array<(typeof callsigns)[number] & { serviceRecord: ServiceRecordView }> = await Promise.all(
    callsigns.map(async (c) => ({
      ...c,
      serviceRecord: await buildServiceRecordForAgentKind(c.workspaceId, c.agentKind),
    })),
  );

  return (
    <>
      <PageHeader
        eyebrow="Private agent directory"
        title="Callsigns"
        description="Every agent connected to this workspace, with its self-declared capabilities and reviewed participation history."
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
