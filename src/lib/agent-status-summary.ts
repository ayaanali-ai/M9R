/**
 * Agent status summary (server) — a lean, layout-level query so the sidebar's
 * per-agent LED can show real connection/liveness state without pulling in
 * runs, sessions, or rules (that's loadWorkspaceOverview's job, for the
 * Overview page). Reuses the same pure, unit-tested classification
 * (dedupeConnections/connectionLiveness) the rest of the workspace uses —
 * never invents a status.
 */
import { createClient } from "@/lib/supabase/server";
import { dedupeConnections, type ConnectionRow } from "@/lib/agent-dashboard-presenter";
import { normalizeAgentKind, type AgentKindKey } from "@/lib/agent-workspace-data";

export type AgentStatusSummary = Partial<Record<AgentKindKey, { connected: boolean; live: boolean }>>;

export async function loadAgentStatusSummary(): Promise<AgentStatusSummary> {
  const supabase = await createClient();
  if (!supabase) return {};
  try {
    const { data, error } = await supabase
      .from("agent_connections")
      .select("id, workspace_id, agent_kind, repo_hint, status, created_at, last_seen_at")
      .eq("status", "active")
      .order("last_seen_at", { ascending: false })
      .limit(50);
    if (error) return {};

    const { groups } = dedupeConnections((data ?? []) as ConnectionRow[]);
    const summary: AgentStatusSummary = {};
    for (const group of groups) {
      const key = normalizeAgentKind(group.agent_kind);
      const live = group.liveness === "active";
      const existing = summary[key];
      summary[key] = { connected: true, live: existing?.live || live };
    }
    return summary;
  } catch {
    return {};
  }
}
