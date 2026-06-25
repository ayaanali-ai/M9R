/**
 * Trace Metrics — OathLock Phase 1 (client-safe, pure)
 *
 * Derives honest, measurable numbers from a normalized Trace. The guiding rule:
 * never fabricate. Tokens and cost are `null` when the trace doesn't carry the
 * data — callers must render that as "not measurable", not as 0.
 *
 * Used by:
 *  - the upload page's honest "Token & cost" panel,
 *  - run-history recording (improvement tracking).
 */

import type { Trace } from "@/lib/oathlock";

export interface TraceMetrics {
  stepCount: number;
  failedSteps: number;
  retries: number;
  /** retries / stepCount, 0..1. 0 when no steps. */
  retryRate: number;

  /** True when at least one step (or totals) carried token usage. */
  hasTokenUsage: boolean;
  /** True when at least one step carried an explicit cost. */
  hasCostData: boolean;

  // Null = not present in the trace. Never invented.
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null;
  /** Fraction of steps carrying any token usage, 0..1. */
  tokenCoverage: number;
  /** Fraction of steps carrying explicit cost, 0..1. */
  costCoverage: number;
  /** Distinguishes measured totals from incomplete attribution. */
  usageCompleteness: "none" | "partial" | "complete";

  distinctModels: string[];
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * Compute measurable metrics from a normalized Trace.
 * Prefers explicit `totals` for tokens/cost, falling back to summing steps.
 */
export function computeTraceMetrics(trace: Trace): TraceMetrics {
  const steps = trace.steps ?? [];
  const stepCount = steps.length;

  let failedSteps = 0;
  const models = new Set<string>();

  // Token/cost accumulators. Kept null until we actually see data, so a trace
  // with no usage reports null (not 0).
  let stepInput: number | null = null;
  let stepOutput: number | null = null;
  let stepTotal: number | null = null;
  let stepCost: number | null = null;
  let sawTokenUsage = false;
  let sawCost = false;
  let usageSteps = 0;
  let completeUsageSteps = 0;
  let costSteps = 0;

  for (const s of steps) {
    if ((s.errors?.length ?? 0) > 0) failedSteps += 1;
    if (s.model && s.model.trim()) models.add(s.model.trim());

    const usage = s.tokenUsage;
    if (usage != null) {
      sawTokenUsage = true;
      usageSteps += 1;
      const i = num(usage.input);
      const o = num(usage.output);
      const t = num(usage.total);
      if (i != null) stepInput = (stepInput ?? 0) + i;
      if (o != null) stepOutput = (stepOutput ?? 0) + o;
      if (t != null) stepTotal = (stepTotal ?? 0) + t;
      if (i != null && o != null && t != null) completeUsageSteps += 1;
    }

    const cost = num(s.estimatedCostUsd);
    if (cost != null) {
      sawCost = true;
      costSteps += 1;
      stepCost = (stepCost ?? 0) + cost;
    }
  }

  // Prefer authoritative totals when present.
  const totals = trace.totals;
  const totalsTokens = totals?.tokenUsage ?? null;
  const totalsCost = num(totals?.estimatedCostUsd);

  const hasTokenUsage = sawTokenUsage || (num(totalsTokens?.total) ?? 0) > 0;
  const hasCostData = sawCost || totalsCost != null;

  const inputTokens = num(totalsTokens?.input) ?? stepInput;
  const outputTokens = num(totalsTokens?.output) ?? stepOutput;
  const totalTokens = num(totalsTokens?.total) ?? stepTotal;
  const costUsd = totalsCost ?? stepCost;

  const retries = num(totals?.retries) ?? steps.reduce((a, s) => a + (num(s.retries) ?? 0), 0);

  return {
    stepCount,
    failedSteps,
    retries,
    retryRate: stepCount > 0 ? retries / stepCount : 0,
    hasTokenUsage,
    hasCostData,
    inputTokens: hasTokenUsage ? inputTokens : null,
    outputTokens: hasTokenUsage ? outputTokens : null,
    totalTokens: hasTokenUsage ? totalTokens : null,
    costUsd: hasCostData ? costUsd : null,
    tokenCoverage: stepCount > 0 ? usageSteps / stepCount : 0,
    costCoverage: stepCount > 0 ? costSteps / stepCount : 0,
    usageCompleteness:
      !hasTokenUsage
        ? "none"
        : usageSteps === stepCount && completeUsageSteps === stepCount
          ? "complete"
          : "partial",
    distinctModels: [...models],
  };
}

/** Compact human formatting helpers (honest about unknowns). */
export function formatTokens(n: number | null): string {
  if (n == null) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function formatUsd(n: number | null): string {
  if (n == null) return "—";
  return `$${n.toFixed(n < 1 ? 4 : 2)}`;
}
