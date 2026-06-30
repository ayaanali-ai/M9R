/**
 * Agent dashboard presenter (pure)
 * ----------------------------------------------------------------------------
 * IO-free helpers that keep /dashboard/agents strictly truthful:
 *  - de-duplicate connected agents so historical test rows don't look like many
 *    separate live agents,
 *  - classify connection liveness honestly (active / stale / not-seen),
 *  - tell run-linked sessions from unlinked ones.
 *
 * Kept separate from the React page so the truthfulness rules are unit-testable.
 */

export interface ConnectionRow {
  id: string;
  agent_kind: string;
  repo_hint: string;
  status: string;
  created_at: string;
  last_seen_at: string | null;
}

export type ConnectionLiveness = "active" | "stale" | "not_seen";

/** A connection is "stale" once it has not been seen for this long. */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000; // 24h

/**
 * Classify a connection's liveness from last_seen_at. Never reports a stale or
 * never-seen connection as an active live agent.
 */
export function connectionLiveness(lastSeenAt: string | null, now = Date.now()): ConnectionLiveness {
  if (!lastSeenAt) return "not_seen";
  const seen = new Date(lastSeenAt).getTime();
  if (!Number.isFinite(seen)) return "not_seen";
  return now - seen > STALE_AFTER_MS ? "stale" : "active";
}

export const LIVENESS_LABEL: Record<ConnectionLiveness, string> = {
  active: "connected",
  stale: "stale",
  not_seen: "connected, not seen yet",
};

export interface ConnectionGroup {
  key: string;
  repo_hint: string;
  agent_kind: string;
  /** The most recent connection in this group. */
  latest: ConnectionRow;
  liveness: ConnectionLiveness;
  /** How many connections in this group (including the latest). */
  total: number;
}

export interface DedupedConnections {
  groups: ConnectionGroup[];
  /** Connections hidden because they are older duplicates within their group. */
  hiddenCount: number;
}

/** Sort key: most recent last_seen_at, then created_at. Nulls sort last. */
function recencyTs(c: ConnectionRow): number {
  const seen = c.last_seen_at ? new Date(c.last_seen_at).getTime() : NaN;
  if (Number.isFinite(seen)) return seen;
  const created = new Date(c.created_at).getTime();
  return Number.isFinite(created) ? created : 0;
}

/**
 * Group connections by repo_hint + agent_kind and keep only the most recent one
 * per group. Returns the deduped groups (sorted most-recent first) and the count
 * of older connections hidden. This stops historical test rows from rendering as
 * many separate live agents.
 */
export function dedupeConnections(connections: ConnectionRow[], now = Date.now()): DedupedConnections {
  const byKey = new Map<string, ConnectionRow[]>();
  for (const c of connections) {
    const key = `${(c.repo_hint || "workspace").trim().toLowerCase()}||${(c.agent_kind || "agent").trim().toLowerCase()}`;
    const list = byKey.get(key) ?? [];
    list.push(c);
    byKey.set(key, list);
  }

  const groups: ConnectionGroup[] = [];
  let hiddenCount = 0;
  for (const [key, list] of byKey) {
    list.sort((a, b) => recencyTs(b) - recencyTs(a));
    const latest = list[0];
    hiddenCount += list.length - 1;
    groups.push({
      key,
      repo_hint: latest.repo_hint || "workspace",
      agent_kind: latest.agent_kind || "agent",
      latest,
      liveness: connectionLiveness(latest.last_seen_at, now),
      total: list.length,
    });
  }

  groups.sort((a, b) => recencyTs(b.latest) - recencyTs(a.latest));
  return { groups, hiddenCount };
}

// ---------------------------------------------------------------------------
// Sessions: run-linked vs unlinked
// ---------------------------------------------------------------------------

export interface SessionLinkInfo {
  /** The run id this session is attached to, or null when unlinked. */
  runId: string | null;
  linked: boolean;
}

/**
 * Build a map of session id → the run that links it (via latest_session_id).
 * Sessions not referenced by any run are "unlinked".
 */
export function sessionRunLinks(
  runs: Array<{ id: string; latest_session_id: string | null }>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const r of runs) {
    if (r.latest_session_id) map.set(r.latest_session_id, r.id);
  }
  return map;
}

export function sessionLink(sessionId: string, links: Map<string, string>): SessionLinkInfo {
  const runId = links.get(sessionId) ?? null;
  return { runId, linked: runId !== null };
}

/** Short, stable id for display (first 8 chars). */
export function shortId(id: string): string {
  return id.length > 8 ? id.slice(0, 8) : id;
}
