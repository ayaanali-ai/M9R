"use client";

/**
 * SecuritySignalsPanel — the *active* MTM surface on the dashboard.
 * ----------------------------------------------------------------------------
 * Model-to-model (MTM) security signals shouldn't just sit there. Each signal
 * carries a recommended adjustment, and builders can apply it in one click —
 * turning it into a persistent rule (POST /api/rules) that guards future runs.
 * That closes the loop MTM → adjustment → rule, so the panel feels alive.
 *
 * Server-rendered data is passed in as `signals`; all interactivity lives here.
 */

import { useState } from "react";

export type DashboardSignal = {
  id: string;
  kind: string;
  title: string;
  description: string;
  severity: "low" | "medium" | "high";
  recommendedAction: string | null;
};

// Friendly, plain-English labels for the machine-y signal kinds.
const SIGNAL_LABELS: Record<string, string> = {
  unusual_model_switch: "Unusual model switch",
  high_volume_queries: "High-volume queries",
  possible_distillation: "Possible distillation",
  missing_credentials: "Missing credentials",
  secret_in_output: "Secret in output",
  prompt_injection_risk: "Prompt-injection risk",
  excessive_privilege: "Excessive privilege",
  policy_violation: "Policy violation",
  sensitive_data_access: "Sensitive data access",
  other: "Security signal",
};

type ApplyState = "idle" | "applying" | "applied" | "error";

export default function SecuritySignalsPanel({ signals }: { signals: DashboardSignal[] }) {
  return (
    <article className="workspace-panel">
      <div className="workspace-panel-header">
        <div>
          <h2>Security signals</h2>
          <p>Model-to-model &amp; safety — with one-click adjustments.</p>
        </div>
        {signals.length > 0 && (
          <span className="rounded-full bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-zinc-400">
            {signals.length}
          </span>
        )}
      </div>

      {signals.length > 0 ? (
        <div className="mt-3 space-y-2">
          {signals.map((signal) => (
            <SignalCard key={signal.id} signal={signal} />
          ))}
        </div>
      ) : (
        <div className="mt-3 flex items-center gap-2.5 rounded-lg bg-emerald-500/[0.05] p-3 shadow-[inset_0_0_0_1px_rgba(52,211,153,0.12)]">
          <svg className="h-4 w-4 shrink-0 text-emerald-400/80" viewBox="0 0 16 16" fill="none" aria-hidden>
            <path d="M8 1.8 3 3.5v4c0 3 2.2 5.2 5 6.7 2.8-1.5 5-3.7 5-6.7v-4L8 1.8Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
            <path d="m6 8 1.5 1.5L10.5 6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <p className="text-[11px] leading-relaxed text-emerald-200/80">
            All clear — no model-to-model risks in your recent runs. New signals show up here with a
            suggested fix.
          </p>
        </div>
      )}
    </article>
  );
}

/** One signal: severity, plain-English title, description, and an apply action. */
function SignalCard({ signal }: { signal: DashboardSignal }) {
  const [state, setState] = useState<ApplyState>("idle");
  const [message, setMessage] = useState<string | null>(null);

  async function applyAsRule() {
    setState("applying");
    setMessage(null);
    try {
      const res = await fetch("/api/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `Guard: ${SIGNAL_LABELS[signal.kind] ?? signal.title}`,
          leakType: signal.kind,
          severity: signal.severity,
          description: signal.description,
          fixNow: signal.recommendedAction ?? undefined,
        }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        setState("error");
        setMessage(res.status === 401 ? "Sign in to save this adjustment." : json.error || "Couldn't apply.");
        return;
      }
      setState("applied");
    } catch {
      setState("error");
      setMessage("Network error — try again.");
    }
  }

  return (
    <div className="group rounded-lg bg-white/[0.02] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)] transition-colors hover:bg-white/[0.035]">
      <div className="flex items-center gap-2">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${severityDot(signal.severity)}`} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-zinc-200">
          {SIGNAL_LABELS[signal.kind] ?? signal.title}
        </span>
        <span className={`text-[9px] uppercase tracking-wide ${severityText(signal.severity)}`}>
          {signal.severity}
        </span>
      </div>

      <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-zinc-500">{signal.description}</p>

      {/* The "adjustment": the recommended action + a one-click apply. */}
      {signal.recommendedAction && (
        <div className="mt-2.5 flex items-start gap-2 rounded-md bg-black/30 px-2.5 py-2">
          <svg className="mt-0.5 h-3 w-3 shrink-0 text-zinc-600" viewBox="0 0 12 12" fill="none" aria-hidden>
            <path d="M6 1.5 2 6.5h3.2L5 10.5 9.5 5H6.3L6 1.5Z" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
          </svg>
          <p className="flex-1 text-[10.5px] leading-relaxed text-zinc-400">{signal.recommendedAction}</p>
        </div>
      )}

      <div className="mt-2 flex items-center gap-2">
        {state === "applied" ? (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-300">
            <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" aria-hidden>
              <path d="m2.5 6 2.2 2.2L9.5 3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Rule created
          </span>
        ) : (
          <button
            onClick={applyAsRule}
            disabled={state === "applying"}
            className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2 py-1 text-[10px] font-medium text-zinc-300 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)] transition-colors hover:bg-white/[0.1] hover:text-white disabled:opacity-50"
          >
            {state === "applying" ? "Applying…" : "Apply as rule"}
          </button>
        )}
        {message && <span className="text-[10px] text-red-300/80">{message}</span>}
      </div>
    </div>
  );
}

function severityDot(severity: string) {
  return severity === "high" ? "bg-red-400" : severity === "medium" ? "bg-amber-400" : "bg-zinc-500";
}
function severityText(severity: string) {
  return severity === "high" ? "text-red-300/70" : severity === "medium" ? "text-amber-300/70" : "text-zinc-600";
}
