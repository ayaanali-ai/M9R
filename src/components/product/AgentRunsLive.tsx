"use client";

import { useEffect, useState } from "react";

/**
 * AgentRunsLive — polls /api/agent/runs every 7s and renders the current/recent
 * runs. No WebSockets. Conservative, status-only telemetry: phase, rules loaded,
 * whether a session was submitted. Never shows source or secrets (the API never
 * returns them).
 */

export interface LiveRun {
  id: string;
  agent_kind: string | null;
  repo_hint: string | null;
  task_title: string | null;
  status: string;
  current_phase: string | null;
  rules_loaded_count: number;
  latest_session_id: string | null;
  last_seen_at: string;
}

const STATUS_LABEL: Record<string, string> = {
  started: "Started",
  working: "Working",
  waiting_for_human: "Waiting for human approval",
  submitted: "Session submitted",
  completed: "Analysis completed",
  failed: "Failed",
};

const STATUS_TONE: Record<string, string> = {
  started: "border-sky-400/20 bg-sky-400/[0.07] text-sky-200",
  working: "border-sky-400/20 bg-sky-400/[0.07] text-sky-200",
  waiting_for_human: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  submitted: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200",
  completed: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200",
  failed: "border-red-400/20 bg-red-400/[0.07] text-red-200",
};

function rel(ts: string): string {
  const secs = Math.max(0, Math.floor((Date.now() - new Date(ts).getTime()) / 1000));
  if (secs < 60) return `${secs}s ago`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  return `${Math.floor(secs / 3600)}h ago`;
}

export default function AgentRunsLive({ initialRuns }: { initialRuns: LiveRun[] }) {
  const [runs, setRuns] = useState<LiveRun[]>(initialRuns);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function poll() {
      try {
        const res = await fetch("/api/agent/runs", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { runs?: LiveRun[] };
        if (!cancelled && Array.isArray(data.runs)) {
          setRuns(data.runs);
          setLive(true);
        }
      } catch {
        /* transient — keep last known runs */
      }
    }
    const id = setInterval(poll, 7000);
    poll();
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  if (runs.length === 0) {
    return (
      <p className="mt-3 text-[12px] leading-relaxed text-zinc-500">
        No runs yet. After <code className="text-zinc-300">npx oathlock run start</code>, your agent
        appears here with its live phase. Run{" "}
        <code className="text-zinc-300">npx oathlock run start --task &quot;...&quot;</code>.
      </p>
    );
  }

  return (
    <div className="mt-3 space-y-2">
      <div className="flex items-center gap-1.5 text-[10px] text-zinc-600">
        <span className={`h-1.5 w-1.5 rounded-full ${live ? "bg-emerald-400" : "bg-zinc-600"}`} aria-hidden />
        {live ? "Live — updating every 7s" : "Showing the latest snapshot"}
      </div>
      {runs.map((run) => (
        <div
          key={run.id}
          className="rounded-lg bg-white/[0.025] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-zinc-200">
                {run.task_title || "Untitled run"}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] text-zinc-600">
                <span>{run.agent_kind || "agent"}</span>
                {run.repo_hint && <span>{run.repo_hint}</span>}
                <span>{run.rules_loaded_count} rules loaded</span>
                {run.latest_session_id && <span className="text-emerald-300/70">session submitted</span>}
              </div>
            </div>
            <span
              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] ${
                STATUS_TONE[run.status] ?? STATUS_TONE.working
              }`}
            >
              {STATUS_LABEL[run.status] ?? run.status}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[10px] text-zinc-600">
            <span className="truncate">
              {run.current_phase ? `phase: ${run.current_phase}` : "—"}
            </span>
            <time className="shrink-0">{rel(run.last_seen_at)}</time>
          </div>
        </div>
      ))}
    </div>
  );
}
