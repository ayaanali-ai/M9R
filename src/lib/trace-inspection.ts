/**
 * Trace inspection — shared client-side validation for upload surfaces.
 * ----------------------------------------------------------------------------
 * One implementation powers both the full /traces/upload page and the embedded
 * dashboard QuickUpload, so validation, the metadata preview, and the size
 * limit never drift between them.
 *
 * The server remains the source of truth; this exists purely for instant,
 * trustworthy feedback as the user drops/pastes a trace.
 */

import { normalizeToTrace } from "@/lib/normalize-trace";
import { computeTraceMetrics } from "@/lib/trace-metrics";

// Keep in sync with MAX_TRACE_BYTES on the server (2 MB).
export const MAX_TRACE_BYTES = 2_000_000;
export const MAX_MB = MAX_TRACE_BYTES / 1_000_000;

export type Inspection =
  | { state: "idle" }
  | { state: "invalid"; message: string }
  | {
      state: "valid" | "warning";
      message: string;
      stepCount: number;
      sessionId: string | null;
      taskSummary: string | null;
      hasTokenUsage: boolean;
      sizeBytes: number;
      /** Real metrics from the report pipeline, so the preview matches the report. */
      totalTokens: number | null;
      /** Best-available cost (recorded or model-estimated), null when neither. */
      costUsd: number | null;
      /** True when costUsd is a model-pricing estimate, not a recorded value. */
      costIsEstimated: boolean;
    };

/** True when a trace is loaded and structurally usable. */
export function canGenerate(inspection: Inspection): boolean {
  return inspection.state === "valid" || inspection.state === "warning";
}

/**
 * Instant, client-side structural validation. Mirrors (loosely) the server's
 * checks and returns a friendly, specific message plus a metadata preview.
 */
export function inspectTraceInput(raw: string): Inspection {
  if (!raw.trim()) return { state: "idle" };

  // Size is measured the same way the server does (UTF-8 byte length).
  const sizeBytes = new TextEncoder().encode(raw).length;
  if (sizeBytes > MAX_TRACE_BYTES) {
    return {
      state: "invalid",
      message: `Too large (${(sizeBytes / 1_000_000).toFixed(2)} MB). The limit is ${MAX_MB} MB.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { state: "invalid", message: "This isn't valid JSON yet — check for a stray comma or quote." };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { state: "invalid", message: "The top level must be a JSON object, not an array or value." };
  }

  const obj = parsed as Record<string, unknown>;
  const steps = obj.steps;
  if (!Array.isArray(steps)) {
    return { state: "invalid", message: "Couldn't find a steps[] array — that's the one field we need." };
  }
  if (steps.length === 0) {
    return { state: "invalid", message: "steps[] is empty — a trace needs at least one step." };
  }

  const sessionId =
    typeof obj.session_id === "string"
      ? obj.session_id
      : typeof obj.sessionId === "string"
        ? obj.sessionId
        : null;
  const taskSummary =
    typeof obj.task_summary === "string"
      ? obj.task_summary
      : typeof obj.taskSummary === "string"
        ? obj.taskSummary
        : null;

  // Run the real metrics pipeline so the preview shows the same token totals
  // and (recorded or estimated) cost the report will. Defensive: validation
  // must never crash on an odd-but-parseable shape.
  let totalTokens: number | null = null;
  let costUsd: number | null = null;
  let costIsEstimated = false;
  let hasTokenUsage = false;
  try {
    const metrics = computeTraceMetrics(normalizeToTrace(parsed));
    hasTokenUsage = metrics.hasTokenUsage;
    totalTokens = metrics.totalTokens;
    costUsd = metrics.effectiveCostUsd;
    costIsEstimated = metrics.costIsEstimated;
  } catch {
    hasTokenUsage = steps.some((s) => {
      if (typeof s !== "object" || s === null) return false;
      const step = s as Record<string, unknown>;
      return step.token_usage != null || step.tokenUsage != null;
    });
  }

  const base = { stepCount: steps.length, sessionId, taskSummary, hasTokenUsage, sizeBytes, totalTokens, costUsd, costIsEstimated };
  if (!sessionId) {
    return { state: "warning", message: "Valid — but no session_id, so a placeholder will be used.", ...base };
  }
  return { state: "valid", message: "Looks like a valid trace.", ...base };
}

/** Human-friendly byte formatting shared across upload surfaces. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(2)} MB`;
}
