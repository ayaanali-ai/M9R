/**
 * Trace hand-off between the upload page and the report page.
 *
 * The upload experience validates a trace entirely in the browser, then sends
 * the user to /report/uploaded with the trace "pre-loaded". We carry it across
 * the navigation via sessionStorage (survives the route change, dies with the
 * tab — the trace never silently persists or leaves the browser).
 *
 * Keep this tiny and dependency-free so both the client upload page and the
 * client report page can import it without pulling in heavy modules.
 */

const HANDOFF_KEY = "oathlock:pending-trace";

/** The coding agent a session came from / is headed to next. */
export type AgentKind = "claude-code" | "claude-app" | "cursor" | "codex" | "other";

export type PendingTrace = {
  /** Raw JSON text exactly as loaded/pasted (server stays source of truth). */
  raw: string;
  /** Original file name, when the trace came from a file (for display only). */
  fileName: string | null;
  /** Which agent produced this session, when identified in the guided flow. */
  agent?: AgentKind | null;
  /** When it was staged — lets the report page ignore very stale hand-offs. */
  stagedAt: number;
};

/** Stage a trace for the report page to pick up after navigation. */
export function stagePendingTrace(
  raw: string,
  fileName: string | null,
  agent?: AgentKind | null,
): void {
  if (typeof window === "undefined") return;
  const payload: PendingTrace = { raw, fileName, agent: agent ?? null, stagedAt: Date.now() };
  sessionStorage.setItem(HANDOFF_KEY, JSON.stringify(payload));
}

/** Read (and clear) the staged trace. Returns null when nothing is waiting. */
export function takePendingTrace(): PendingTrace | null {
  if (typeof window === "undefined") return null;
  const stored = sessionStorage.getItem(HANDOFF_KEY);
  if (!stored) return null;
  sessionStorage.removeItem(HANDOFF_KEY);
  try {
    const parsed = JSON.parse(stored) as PendingTrace;
    if (typeof parsed?.raw !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}
