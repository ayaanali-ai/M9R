"use client";

/**
 * Improvement — OathLock Phase 1
 *
 * Shows honest trends across the runs a user has analyzed (recorded locally by
 * the upload page). The point is to make the value of OathLock visible over
 * time WITHOUT overclaiming:
 *   - We trend things we can actually measure: findings, high-severity count,
 *     retry rate, rules applied.
 *   - Cost is shown only when traces carried cost metadata; otherwise we say so.
 *
 * Data source: localStorage via run-history (no backend needed).
 */

import React, { useEffect, useMemo, useState } from "react";
import { getRuns, clearRuns, type RunRecord } from "@/lib/run-history";
import { formatTokens, formatUsd } from "@/lib/trace-metrics";

export default function ImprovementPage() {
  const [runs, setRuns] = useState<RunRecord[]>([]);

  // localStorage is client-only; load after mount (server renders the empty
  // state, then we hydrate the real history — avoids an SSR mismatch).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing from localStorage on mount
    setRuns(getRuns());
  }, []);

  const stats = useMemo(() => summarize(runs), [runs]);

  return (
    <main className="min-h-screen bg-[#0a0a0a] text-[#ededed]">
      <div className="mx-auto max-w-5xl px-6 py-12">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Improvement</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-400">
              How your agent runs are trending as you apply OathLock. We only chart what the traces
              actually contain — no estimated numbers.
            </p>
          </div>
          {runs.length > 0 && (
            <button
              onClick={() => {
                if (confirm("Clear local run history? This only affects this browser.")) {
                  clearRuns();
                  setRuns([]);
                }
              }}
              className="shrink-0 rounded border border-[#222] px-3 py-1.5 text-xs text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
            >
              Clear history
            </button>
          )}
        </div>

        {/* Empty / single-run states ------------------------------------- */}
        {runs.length === 0 && (
          <EmptyState
            title="No runs yet"
            body="Generate a Blackbox Report from a trace and it'll show up here. Trends appear once you've analyzed a couple of runs."
            cta
          />
        )}
        {runs.length === 1 && (
          <EmptyState
            title="One run recorded"
            body="Analyze another run to start seeing trends (before → after). A single run can't show improvement yet."
            cta
          />
        )}

        {runs.length >= 2 && stats && (
          <>
            {/* --- Headline metric cards (first → latest) ----------------- */}
            <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <TrendCard
                label="Findings / run"
                first={stats.first.findings}
                latest={stats.latest.findings}
                lowerIsBetter
              />
              <TrendCard
                label="High severity / run"
                first={stats.first.highSeverity}
                latest={stats.latest.highSeverity}
                lowerIsBetter
              />
              <TrendCard
                label="Retry rate"
                first={stats.first.retryRate}
                latest={stats.latest.retryRate}
                lowerIsBetter
                percent
              />
              <TrendCard
                label="Failed steps / run"
                first={stats.first.failedSteps}
                latest={stats.latest.failedSteps}
                lowerIsBetter
              />
            </div>

            {/* --- Cumulative value -------------------------------------- */}
            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <StatCard label="Runs analyzed" value={String(stats.count)} />
              <StatCard label="Rules applied" value={String(stats.totalRulesApplied)} />
              <StatCard label="High-sev addressed" value={String(stats.totalHighAddressed)} />
              <StatCard
                label="Measured cost"
                value={stats.anyCost ? formatUsd(stats.totalCost) : "—"}
                hint={stats.anyCost ? undefined : "no cost metadata"}
              />
            </div>

            {/* --- Trend chart: high-severity findings per run ----------- */}
            <div className="mt-8 rounded-xl border border-[#222] bg-[#111] p-5">
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-[1px] text-zinc-500">
                High-severity findings per run
              </div>
              <div className="mb-4 text-xs text-zinc-500">
                Oldest → newest. Lower is better.
              </div>
              <TrendBars
                values={runs.map((r) => r.highSeverity)}
                labels={runs.map((r) => new Date(r.createdAt).toLocaleDateString())}
              />
            </div>

            {/* --- Token coverage honesty note --------------------------- */}
            {!stats.anyTokens && (
              <p className="mt-4 text-xs text-amber-300/80">
                None of your runs carried token usage, so cost trends can&apos;t be shown. Add{" "}
                <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-300">token_usage</code> to
                your traces to unlock cost tracking.
              </p>
            )}
            {stats.anyTokens && (
              <p className="mt-4 text-xs text-zinc-500">
                Total measured tokens across runs with usage data:{" "}
                <span className="text-zinc-300">{formatTokens(stats.totalTokens)}</span>.
              </p>
            )}

            {/* --- Recent runs table ------------------------------------- */}
            <div className="mt-8">
              <div className="mb-3 text-[11px] font-semibold uppercase tracking-[1px] text-zinc-500">
                Recent runs
              </div>
              <div className="overflow-hidden rounded-xl border border-[#222]">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#0d0d0d] text-[10px] uppercase tracking-wide text-zinc-500">
                    <tr>
                      <Th>Run</Th>
                      <Th>Findings</Th>
                      <Th>High</Th>
                      <Th>Retry</Th>
                      <Th>Rules</Th>
                      <Th>Cost</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...runs].reverse().map((r) => (
                      <tr key={r.id} className="border-t border-[#1a1a1a]">
                        <Td>
                          <div className="font-mono text-xs text-zinc-300">{r.sessionId}</div>
                          <div className="text-[11px] text-zinc-600">
                            {new Date(r.createdAt).toLocaleString()}
                          </div>
                        </Td>
                        <Td>{r.findings}</Td>
                        <Td>{r.highSeverity}</Td>
                        <Td>{Math.round(r.retryRate * 100)}%</Td>
                        <Td>{r.rulesApplied}</Td>
                        <Td>{r.hasCostData ? formatUsd(r.costUsd) : "—"}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

/* -------------------------------------------------------------------------- */
/* Aggregation                                                                */
/* -------------------------------------------------------------------------- */

function summarize(runs: RunRecord[]) {
  if (runs.length === 0) return null;
  const first = runs[0];
  const latest = runs[runs.length - 1];
  return {
    count: runs.length,
    first,
    latest,
    totalRulesApplied: runs.reduce((a, r) => a + r.rulesApplied, 0),
    totalHighAddressed: runs.reduce((a, r) => a + r.highSeverityAddressed, 0),
    anyCost: runs.some((r) => r.hasCostData),
    totalCost: runs.reduce((a, r) => a + (r.costUsd ?? 0), 0),
    anyTokens: runs.some((r) => r.hasTokenUsage),
    totalTokens: runs.reduce((a, r) => a + (r.totalTokens ?? 0), 0),
  };
}

/* -------------------------------------------------------------------------- */
/* Presentational pieces                                                      */
/* -------------------------------------------------------------------------- */

/** Card comparing the first vs latest value of a metric, with honest deltas. */
function TrendCard({
  label,
  first,
  latest,
  lowerIsBetter,
  percent,
}: {
  label: string;
  first: number;
  latest: number;
  lowerIsBetter?: boolean;
  percent?: boolean;
}) {
  const fmt = (n: number) => (percent ? `${Math.round(n * 100)}%` : String(round(n)));
  const improved = lowerIsBetter ? latest < first : latest > first;
  const same = latest === first;
  const tone = same ? "text-zinc-400" : improved ? "text-emerald-400" : "text-red-400";

  return (
    <div className="rounded-xl border border-[#222] bg-[#111] p-4">
      <div className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-sm text-zinc-400">{fmt(first)}</span>
        <span className="text-zinc-600">→</span>
        <span className={`text-2xl font-semibold tabular-nums ${tone}`}>{fmt(latest)}</span>
      </div>
      <div className={`mt-1 text-[11px] ${tone}`}>
        {same ? "no change" : improved ? "improving" : "regressing"}
      </div>
    </div>
  );
}

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-[#222] bg-[#111] p-4">
      <div className="text-2xl font-semibold tabular-nums text-zinc-100">{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</div>
      {hint && <div className="mt-0.5 text-[10px] text-amber-300/70">{hint}</div>}
    </div>
  );
}

/** Minimal dependency-free bar chart. */
function TrendBars({ values, labels }: { values: number[]; labels: string[] }) {
  const max = Math.max(1, ...values);
  return (
    <div className="flex items-end gap-1.5" style={{ height: 120 }}>
      {values.map((v, i) => {
        const h = Math.round((v / max) * 100);
        return (
          <div key={i} className="group flex flex-1 flex-col items-center justify-end" title={`${labels[i]}: ${v}`}>
            <div
              className="w-full rounded-t bg-[#8f1d2c]/70 transition-colors group-hover:bg-[#8f1d2c]"
              style={{ height: `${Math.max(2, h)}%` }}
            />
          </div>
        );
      })}
    </div>
  );
}

function EmptyState({ title, body, cta }: { title: string; body: string; cta?: boolean }) {
  return (
    <div className="mt-10 rounded-xl border border-dashed border-[#222] px-6 py-14 text-center">
      <p className="text-sm font-medium text-zinc-200">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-zinc-500">{body}</p>
      {cta && (
        <a
          href="/dashboard#quick-upload"
          className="mt-5 inline-flex rounded-lg bg-[#8f1d2c] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#a52a3a]"
        >
          Upload a trace
        </a>
      )}
    </div>
  );
}

function Th({ children }: { children: React.ReactNode }) {
  return <th className="px-3 py-2 font-medium">{children}</th>;
}
function Td({ children }: { children: React.ReactNode }) {
  return <td className="px-3 py-2.5 text-zinc-300 align-top">{children}</td>;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
