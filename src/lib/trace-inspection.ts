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
import { parseRawOutput } from "@/lib/raw-trace-parser";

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
      /** How the trace was obtained: structured JSON, or parsed from raw output. */
      source: "json" | "raw";
      /**
       * The JSON string to actually hand off to the report. For JSON input this
       * is the original text; for raw output it's the *parsed* trace JSON.
       */
      handoffJson: string;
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

  // Try structured JSON first. If it isn't usable trace JSON, fall back to
  // parsing it as raw agent/terminal output (the "vibe coder" path).
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return inspectRaw(raw, sizeBytes);
  }

  const obj = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  const steps = obj?.steps;
  if (!obj || !Array.isArray(steps) || steps.length === 0) {
    // Valid JSON, but not a trace (e.g. a raw provider response). Raw-parse it.
    return inspectRaw(raw, sizeBytes);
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

  const metrics = safeMetrics(parsed);
  const base = {
    stepCount: steps.length,
    sessionId,
    taskSummary,
    sizeBytes,
    source: "json" as const,
    handoffJson: raw,
    ...metrics,
  };
  if (!sessionId) {
    return { state: "warning", message: "Valid — but no session_id, so a placeholder will be used.", ...base };
  }
  return { state: "valid", message: "Looks like a valid trace.", ...base };
}

/**
 * Inspect non-JSON (or non-trace-JSON) input by parsing it as raw output. On
 * success we carry the *parsed* trace JSON as the hand-off payload.
 */
function inspectRaw(raw: string, sizeBytes: number): Inspection {
  const result = parseRawOutput(raw);
  if (!result.ok || !result.trace) {
    return { state: "invalid", message: result.note };
  }
  const handoffJson = JSON.stringify(result.trace);
  const trace = result.trace as { task_summary?: string; session_id?: string };
  return {
    state: "warning", // raw-parsed traces carry no usage data — flag as a soft note
    message: result.note,
    stepCount: result.stepCount,
    sessionId: trace.session_id ?? null,
    taskSummary: trace.task_summary ?? null,
    sizeBytes,
    source: "raw",
    handoffJson,
    ...safeMetrics(result.trace),
  };
}

/**
 * Run the real metrics pipeline so the preview shows the same token totals and
 * (recorded or estimated) cost the report will. Defensive: never crash on an
 * odd-but-parseable shape.
 */
function safeMetrics(parsed: unknown): {
  hasTokenUsage: boolean;
  totalTokens: number | null;
  costUsd: number | null;
  costIsEstimated: boolean;
} {
  try {
    const m = computeTraceMetrics(normalizeToTrace(parsed));
    return {
      hasTokenUsage: m.hasTokenUsage,
      totalTokens: m.totalTokens,
      costUsd: m.effectiveCostUsd,
      costIsEstimated: m.costIsEstimated,
    };
  } catch {
    return { hasTokenUsage: false, totalTokens: null, costUsd: null, costIsEstimated: false };
  }
}

/** Human-friendly byte formatting shared across upload surfaces. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(2)} MB`;
}
