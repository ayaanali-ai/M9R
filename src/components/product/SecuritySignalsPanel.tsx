"use client";

/**
 * SecuritySignalsPanel — active MTM supervision surface on the dashboard.
 * ----------------------------------------------------------------------------
 * Model-to-model (MTM) signals are the output of OathLock's mechanical
 * supervision layer: each signal represents a verified or correlated
 * observation from an actual trace, not a heuristic guess.
 *
 * The panel communicates this honestly:
 *   1. Each signal shows its evidence basis (Observed / Correlated / Inferred)
 *      so builders know exactly how certain the claim is.
 *   2. The recommended action is framed as an attestation adjustment — the
 *      thing OathLock's supervisor would require before the run is signed off.
 *   3. Applying a signal creates a persistent rule, closing the supervision
 *      loop: signal → attested adjustment → rule → future protection.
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

// Human-readable labels for machine signal kinds.
const SIGNAL_LABELS: Record<string, string> = {
  unusual_model_switch:    "Unusual model switch",
  high_volume_queries:     "High-volume queries",
  possible_distillation:   "Possible distillation",
  missing_credentials:     "Missing credentials",
  secret_in_output:        "Secret in output",
  prompt_injection_risk:   "Prompt-injection risk",
  excessive_privilege:     "Excessive privilege",
  policy_violation:        "Policy violation",
  sensitive_data_access:   "Sensitive data access",
  other:                   "Security signal",
};

// Evidence basis per signal kind — maps to the EvidenceLevel framework.
// "Observed" = direct trace evidence. "Correlated" = cross-step pattern.
// "Inferred" = structural heuristic, noted as such.
const EVIDENCE_BASIS: Record<string, { label: string; tone: "observed" | "correlated" | "inferred" }> = {
  unusual_model_switch:  { label: "Observed",   tone: "observed"   },
  secret_in_output:      { label: "Observed",   tone: "observed"   },
  sensitive_data_access: { label: "Observed",   tone: "observed"   },
  prompt_injection_risk: { label: "Correlated", tone: "correlated" },
  high_volume_queries:   { label: "Correlated", tone: "correlated" },
  possible_distillation: { label: "Correlated", tone: "correlated" },
  policy_violation:      { label: "Correlated", tone: "correlated" },
  missing_credentials:   { label: "Inferred",   tone: "inferred"   },
  excessive_privilege:   { label: "Inferred",   tone: "inferred"   },
  other:                 { label: "Inferred",   tone: "inferred"   },
};

type ApplyState = "idle" | "applying" | "applied" | "error";

export default function SecuritySignalsPanel({ signals }: { signals: DashboardSignal[] }) {
  const highCount = signals.filter((s) => s.severity === "high").length;

  return (
    <article className="workspace-panel">
      <div className="workspace-panel-header">
        <div>
          <h2>MTM supervision</h2>
          <p>Mechanical signals from your agent runs &mdash; each with an evidence basis.</p>
        </div>
        {signals.length > 0 && (
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
              highCount > 0
                ? "bg-red-500/10 text-red-300/80 shadow-[inset_0_0_0_1px_rgba(239,68,68,0.2)]"
                : "bg-white/[0.05] text-zinc-400"
            }`}
          >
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
        /* All-clear state — keep it honest: no signals doesn't mean "safe",
           it means nothing rose above the detection threshold in recent runs. */
        <div className="mt-3 flex items-start gap-2.5 rounded-lg bg-emerald-500/[0.05] p-3 shadow-[inset_0_0_0_1px_rgba(52,211,153,0.12)]">
          <svg className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400/80" viewBox="0 0 16 16" fill="none" aria-hidden>
            <path d="M8 1.8 3 3.5v4c0 3 2.2 5.2 5 6.7 2.8-1.5 5-3.7 5-6.7v-4L8 1.8Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
            <path d="m6 8 1.5 1.5L10.5 6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <p className="text-[11px] leading-relaxed text-emerald-200/80">
            No MTM signals in your recent runs. When the supervisor detects an
            unusual model handoff, policy gap, or sensitive-data pattern, it surfaces
            here with an evidence basis and a suggested attestation adjustment.
          </p>
        </div>
      )}
    </article>
  );
}

/** One MTM signal card: evidence badge + description + attestation adjustment. */
function SignalCard({ signal }: { signal: DashboardSignal }) {
  const [state, setState] = useState<ApplyState>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const evidence = EVIDENCE_BASIS[signal.kind] ?? EVIDENCE_BASIS.other;

  async function applyAsRule() {
    setState("applying");
    setMessage(null);
    try {
      const res = await fetch("/api/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `MTM guard: ${SIGNAL_LABELS[signal.kind] ?? signal.title}`,
          leakType: signal.kind,
          severity: signal.severity,
          description: signal.description,
          fixNow: signal.recommendedAction ?? undefined,
        }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        setState("error");
        setMessage(
          res.status === 401
            ? "Sign in to attest this adjustment."
            : json.error || "Could not create rule.",
        );
        return;
      }
      setState("applied");
    } catch {
      setState("error");
      setMessage("Network error — try again.");
    }
  }

  return (
    <div className="rounded-lg bg-white/[0.02] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.055)] transition-colors hover:bg-white/[0.035]">
      {/* Header row: severity dot + title + evidence badge + severity label */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
        aria-expanded={expanded}
      >
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${severityDot(signal.severity)}`} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-zinc-200">
          {SIGNAL_LABELS[signal.kind] ?? signal.title}
        </span>
        {/* Evidence basis pill — communicates how certain the claim is */}
        <span className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wide ${evidencePill(evidence.tone)}`}>
          {evidence.label}
        </span>
        <span className={`shrink-0 text-[9px] uppercase tracking-wide ${severityText(signal.severity)}`}>
          {signal.severity}
        </span>
        <svg
          className={`h-3 w-3 shrink-0 text-zinc-600 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
          viewBox="0 0 12 12" fill="none" aria-hidden
        >
          <path d="M3 4.5 6 7.5l3-3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {/* Expandable detail: description + attestation adjustment + apply action */}
      {expanded && (
        <div className="border-t border-white/[0.055] px-3 pb-3 pt-2.5">
          <p className="text-[11px] leading-relaxed text-zinc-500">{signal.description}</p>

          {signal.recommendedAction && (
            /* Attestation adjustment block — framed as what the supervisor requires */
            <div className="mt-2.5 rounded-md bg-black/30 px-2.5 py-2">
              <div className="mb-1 flex items-center gap-1.5">
                <svg className="h-3 w-3 text-[#8f1d2c]" viewBox="0 0 12 12" fill="none" aria-hidden>
                  <path d="M6 1.5 2 6.5h3.2L5 10.5 9.5 5H6.3L6 1.5Z" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
                </svg>
                <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-zinc-600">
                  Attestation adjustment
                </span>
              </div>
              <p className="text-[10.5px] leading-relaxed text-zinc-400">{signal.recommendedAction}</p>
            </div>
          )}

          <div className="mt-2.5 flex items-center gap-2">
            {state === "applied" ? (
              <span className="inline-flex items-center gap-1.5 text-[10px] font-medium text-emerald-300">
                <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" aria-hidden>
                  <path d="m2.5 6 2.2 2.2L9.5 3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Adjustment attested &amp; rule created
              </span>
            ) : (
              <button
                onClick={applyAsRule}
                disabled={state === "applying"}
                className="inline-flex items-center gap-1.5 rounded-md bg-white/[0.06] px-2.5 py-1 text-[10px] font-medium text-zinc-300 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)] transition-colors hover:bg-white/[0.1] hover:text-white disabled:opacity-50"
              >
                {state === "applying" ? (
                  <>
                    <span className="h-2.5 w-2.5 animate-spin rounded-full border border-zinc-600 border-t-zinc-300" aria-hidden />
                    Attesting&hellip;
                  </>
                ) : (
                  <>
                    <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" aria-hidden>
                      <path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                    </svg>
                    Attest as rule
                  </>
                )}
              </button>
            )}
            {message && <span className="text-[10px] text-red-300/80">{message}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function severityDot(severity: string) {
  if (severity === "high")   return "bg-red-400";
  if (severity === "medium") return "bg-amber-400";
  return "bg-zinc-600";
}
function severityText(severity: string) {
  if (severity === "high")   return "text-red-300/70";
  if (severity === "medium") return "text-amber-300/70";
  return "text-zinc-600";
}
function evidencePill(tone: "observed" | "correlated" | "inferred") {
  if (tone === "observed")   return "bg-emerald-500/10 text-emerald-400/80";
  if (tone === "correlated") return "bg-amber-500/10 text-amber-400/70";
  return "bg-zinc-800 text-zinc-500";
}
