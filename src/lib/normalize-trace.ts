/**
 * Trace normalizer — OathLock Phase 1
 *
 * Maps a raw uploaded trace (which may use snake_case from external tools, or
 * camelCase) onto the canonical camelCase {@link Trace} shape consumed by
 * `generateBlackboxReport` and the rule engine.
 *
 * This is intentionally permissive and never throws: missing fields become
 * sensible defaults (null / empty arrays) so a partial trace still produces a
 * report. Structural validation belongs in the upload service; this only
 * reshapes.
 */

import type { Trace } from "@/lib/oathlock";

export function normalizeToTrace(raw: unknown): Trace {
  const r = (raw ?? {}) as Record<string, unknown>;
  const stepsRaw = Array.isArray(r.steps) ? r.steps : [];

  return {
    schema: (r.schema as string) ?? "oathlock.trace.v0",
    variant: ((r.variant as string) as "clean" | "messy" | null) ?? null,
    provenance: (r.provenance as string) ?? null,
    sessionId: (r.session_id as string) ?? (r.sessionId as string) ?? "unknown-session",
    taskSummary:
      (r.task_summary as string) ??
      (r.taskSummary as string) ??
      (r.task as string) ??
      "Unknown task",
    startedAt: (r.started_at as string) ?? (r.startedAt as string) ?? null,
    endedAt: (r.ended_at as string) ?? (r.endedAt as string) ?? null,
    actorsObserved: (r.actors_observed as string[]) ?? (r.actorsObserved as string[]) ?? [],
    steps: stepsRaw.map((s: Record<string, unknown>, index: number) => ({
      step: (s.step as number) ?? index + 1,
      timestamp: (s.timestamp as string) ?? null,
      actor: ((s.actor as string) as Trace["steps"][number]["actor"]) ?? null,
      model: (s.model as string) ?? (s.model_name as string) ?? null,
      tool: (s.tool as string) ?? (s.tool_name as string) ?? null,
      toolInputSummary: (s.tool_input_summary as string) ?? (s.toolInputSummary as string) ?? null,
      toolOutputSummary: (s.tool_output_summary as string) ?? (s.toolOutputSummary as string) ?? null,
      filesRead: (s.files_read as string[]) ?? (s.filesRead as string[]) ?? [],
      filesWritten: (s.files_written as string[]) ?? (s.filesWritten as string[]) ?? [],
      shellCommands: (s.shell_commands as string[]) ?? (s.shellCommands as string[]) ?? [],
      errors: (s.errors as string[]) ?? [],
      retries: (s.retries as number) ?? 0,
      tokenUsage: s.token_usage
        ? {
            input: ((s.token_usage as Record<string, number>)?.input) ?? 0,
            output: ((s.token_usage as Record<string, number>)?.output) ?? 0,
            total: ((s.token_usage as Record<string, number>)?.total) ?? 0,
          }
        : ((s.tokenUsage as { input?: number | null; output?: number | null; total?: number | null }) ?? null),
      estimatedCostUsd:
        (s.estimated_cost_usd as number) ?? (s.estimatedCostUsd as number) ?? null,
      missingMetadata: (s.missing_metadata as string[]) ?? (s.missingMetadata as string[]) ?? [],
    })) as Trace["steps"],
    totals: (r.totals
      ? {
          steps: ((r.totals as Record<string, number>).steps) ?? stepsRaw.length,
          failedCommands:
            ((r.totals as Record<string, number>).failed_commands) ??
            ((r.totals as Record<string, number>).failedCommands) ??
            0,
          retries: ((r.totals as Record<string, number>).retries) ?? 0,
          tokenUsage: (r.totals as Record<string, unknown>).token_usage
            ? {
                input: (((r.totals as Record<string, unknown>).token_usage as Record<string, number>)?.input) ?? 0,
                output: (((r.totals as Record<string, unknown>).token_usage as Record<string, number>)?.output) ?? 0,
                total: (((r.totals as Record<string, unknown>).token_usage as Record<string, number>)?.total) ?? 0,
              }
            : ((r.totals as Record<string, unknown>).tokenUsage as
                | { input?: number; output?: number; total?: number }
                | null) ?? null,
          estimatedCostUsd:
            ((r.totals as Record<string, number>).estimated_cost_usd) ??
            ((r.totals as Record<string, number>).estimatedCostUsd) ??
            null,
        }
      : undefined) as Trace["totals"],
    missingMetadataGlobal: (r.missing_metadata_global as string[]) ?? [],
    anonymization: (r.anonymization as { applied: boolean; notes: string[] }) ?? {
      applied: false,
      notes: [],
    },
  };
}
