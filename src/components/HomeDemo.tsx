"use client";

/**
 * HomeDemo — an interactive, no-friction walkthrough for the homepage.
 * ----------------------------------------------------------------------------
 * Inspired by Cursor's "try it right here" demos and Linear's guided-workspace
 * feel. This is intentionally a *simulation*: it never uploads or navigates
 * mid-flow. Visitors click "Run the sample", watch a calm analyze animation,
 * then see a representative Blackbox Report preview — and only then are invited
 * to "Try with your own trace", which hands off to the real dashboard upload.
 *
 * Everything here is self-contained and lightweight (no engine imports) so the
 * marketing page stays fast.
 */

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type Phase = "idle" | "analyzing" | "report";

// The sample run the demo "analyzes" — a believable messy coding-agent trace.
const SAMPLE = {
  name: "checkout-agent-run.json",
  size: "18.4 KB",
  task: "Fix failing build and ship the config change",
  steps: 14,
};

// Status lines that scroll by during the simulated analysis. Ordered to feel
// like real work: parse → cost → waste → security.
const ANALYZE_STEPS = [
  "Parsing 14 steps…",
  "Pricing token usage…",
  "Detecting retry spirals…",
  "Attributing cost waste…",
  "Scanning model handoffs…",
];

export default function HomeDemo() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [stepIndex, setStepIndex] = useState(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  // Clear any pending timers on unmount or restart so we never set state late.
  function clearTimers() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }
  useEffect(() => clearTimers, []);

  function run() {
    clearTimers();
    setPhase("analyzing");
    setStepIndex(0);
    // Advance the status lines, then reveal the report.
    ANALYZE_STEPS.forEach((_, i) => {
      timers.current.push(setTimeout(() => setStepIndex(i), i * 520));
    });
    timers.current.push(setTimeout(() => setPhase("report"), ANALYZE_STEPS.length * 520 + 300));
  }

  function restart() {
    clearTimers();
    setPhase("idle");
    setStepIndex(0);
  }

  return (
    <div className="home-demo" aria-label="Interactive Blackbox Report demo">
      {/* Window chrome — gives it a calm "app workspace" feel (Linear-ish). */}
      <div className="home-demo-bar">
        <span className="home-demo-dot" />
        <span className="home-demo-dot" />
        <span className="home-demo-dot" />
        <span className="ml-2 font-mono text-[10px] text-zinc-600">oathlock · blackbox report</span>
        <span className="ml-auto flex items-center gap-1.5 font-mono text-[10px] text-zinc-600">
          <StepPip active={phase === "idle"} done={phase !== "idle"} /> Drop
          <StepPip active={phase === "analyzing"} done={phase === "report"} /> Analyze
          <StepPip active={phase === "report"} done={false} /> Report
        </span>
      </div>

      <div className="home-demo-body">
        {phase === "idle" && <IdleView onRun={run} />}
        {phase === "analyzing" && <AnalyzingView stepIndex={stepIndex} />}
        {phase === "report" && <ReportView onRestart={restart} />}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Phase 1 — drop a sample                                                    */
/* -------------------------------------------------------------------------- */

function IdleView({ onRun }: { onRun: () => void }) {
  return (
    <div className="home-demo-fade flex flex-col items-center py-8 text-center">
      <div className="home-demo-drop">
        <span className="home-demo-glyph" aria-hidden>
          <svg viewBox="0 0 24 24" fill="none">
            <path d="M12 16V5m0 0L8 9m4-4 4 4M5 18v2h14v-2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        {/* The "file" — looks droppable, but this is a guided demo. */}
        <div className="home-demo-file">
          <FileGlyph />
          <div className="min-w-0 text-left">
            <div className="truncate text-xs font-medium text-zinc-200">{SAMPLE.name}</div>
            <div className="font-mono text-[10px] text-zinc-600">{SAMPLE.size} · {SAMPLE.steps} steps</div>
          </div>
        </div>
        <p className="mt-3 max-w-xs text-xs leading-relaxed text-zinc-500">
          A real, messy agent run — retries, repeated reads, a model escalation. See what OathLock
          pulls out of it.
        </p>
      </div>
      <button onClick={onRun} className="home-demo-cta mt-5">
        Run the sample
        <svg className="h-3.5 w-3.5" viewBox="0 0 14 14" fill="none" aria-hidden>
          <path d="M4 3l6 4-6 4V3Z" fill="currentColor" />
        </svg>
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Phase 2 — analyzing                                                        */
/* -------------------------------------------------------------------------- */

function AnalyzingView({ stepIndex }: { stepIndex: number }) {
  const progress = ((stepIndex + 1) / ANALYZE_STEPS.length) * 100;
  return (
    <div className="home-demo-fade py-10">
      <div className="mx-auto max-w-sm">
        <div className="flex items-center gap-2.5">
          <span className="home-demo-spinner" aria-hidden />
          <span className="text-sm text-zinc-300">Generating Blackbox Report…</span>
        </div>
        <div className="home-demo-track mt-4">
          <span style={{ width: `${progress}%` }} />
        </div>
        <ul className="mt-4 space-y-1.5">
          {ANALYZE_STEPS.map((label, i) => (
            <li
              key={label}
              className={`flex items-center gap-2 text-xs transition-colors ${
                i < stepIndex ? "text-zinc-500" : i === stepIndex ? "text-zinc-200" : "text-zinc-700"
              }`}
            >
              {i < stepIndex ? (
                <svg className="h-3 w-3 text-emerald-400" viewBox="0 0 12 12" fill="none" aria-hidden>
                  <path d="m2.5 6 2.2 2.2L9.5 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : (
                <span className={`h-1.5 w-1.5 rounded-full ${i === stepIndex ? "bg-zinc-300" : "bg-zinc-700"}`} />
              )}
              {label}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Phase 3 — report preview                                                   */
/* -------------------------------------------------------------------------- */

function ReportView({ onRestart }: { onRestart: () => void }) {
  return (
    <div className="home-demo-fade">
      {/* Header line */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.06] px-1 pb-3">
        <span className="home-demo-risk">Medium risk</span>
        <span className="text-xs font-medium text-zinc-200">{SAMPLE.task}</span>
        <span className="ml-auto font-mono text-[10px] text-zinc-600">ol_sess_demo_001</span>
      </div>

      {/* Honest metrics row */}
      <div className="mt-3 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-white/[0.06] bg-white/[0.06]">
        <Metric label="Tokens" value="48.2k" />
        <Metric label="Est. cost" value="~$0.21" />
        <Metric label="Waste" value="$0.06" warn />
      </div>

      {/* Findings — each carries an evidence level (the proof discipline). */}
      <div className="mt-3 space-y-1.5">
        <Finding severity="high" evidence="Correlated" title="Retry spiral — stuck on `npm run build`" detail="Same command failed 3× with no diagnosis between attempts." />
        <Finding severity="medium" evidence="Observed" title="Repeated file reads" detail="src/config.ts read 3 times unchanged — context bloat." />
        <Finding severity="medium" evidence="Observed" title="Model escalation to a stronger model" detail="gpt-4o-mini → claude-opus mid-run." mtm />
      </div>

      {/* Proof discipline — what makes the result defensible, not hand-wavy. */}
      <p className="mt-3 flex items-center gap-1.5 text-[10px] leading-relaxed text-zinc-600">
        <svg className="h-3 w-3 shrink-0 text-zinc-500" viewBox="0 0 12 12" fill="none" aria-hidden>
          <path d="M6 1 2 2.5v3c0 2.2 1.7 3.9 4 4.5 2.3-.6 4-2.3 4-4.5v-3L6 1Z" stroke="currentColor" strokeWidth="0.9" strokeLinejoin="round" />
        </svg>
        Every claim is labeled by evidence level — Observed, Correlated, or Unprovable. OathLock never invents proof.
      </p>

      {/* CTAs — the only real navigation in the whole demo. */}
      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-white/[0.06] pt-4">
        <Link href="/dashboard" className="home-demo-cta">
          Try with your own trace
          <svg className="h-3.5 w-3.5" viewBox="0 0 14 14" fill="none" aria-hidden>
            <path d="M3 7h8m0 0L7.5 3.5M11 7l-3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>
        <Link href="/report/sample" className="text-xs text-zinc-500 transition-colors hover:text-zinc-300">
          See the full report
        </Link>
        <button onClick={onRestart} className="ml-auto text-xs text-zinc-600 transition-colors hover:text-zinc-300">
          Replay
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Small atoms                                                                */
/* -------------------------------------------------------------------------- */

function Metric({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="bg-[#0d0d0d] px-3 py-2.5">
      <div className={`text-base font-semibold tabular-nums ${warn ? "text-amber-300" : "text-zinc-100"}`}>{value}</div>
      <div className="text-[9px] uppercase tracking-wide text-zinc-600">{label}</div>
    </div>
  );
}

function Finding({
  severity,
  evidence,
  title,
  detail,
  mtm,
}: {
  severity: "high" | "medium" | "low";
  evidence: string;
  title: string;
  detail: string;
  mtm?: boolean;
}) {
  const dot = severity === "high" ? "bg-red-400" : severity === "medium" ? "bg-amber-400" : "bg-zinc-500";
  return (
    <div className="flex items-start gap-2.5 rounded-lg bg-white/[0.02] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
      <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-zinc-200">{title}</span>
          {mtm && <span className="home-demo-mtm">MTM</span>}
        </div>
        <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-500">{detail}</p>
      </div>
      {/* Evidence level — the proof handle on every finding. */}
      <span className="shrink-0 rounded border border-white/[0.08] px-1.5 py-0.5 text-[9px] text-zinc-500">
        {evidence}
      </span>
    </div>
  );
}

function StepPip({ active, done }: { active: boolean; done: boolean }) {
  return (
    <span
      className={`inline-block h-1.5 w-1.5 rounded-full ${
        active ? "bg-[#b75b67]" : done ? "bg-emerald-400/70" : "bg-zinc-700"
      }`}
    />
  );
}

function FileGlyph() {
  return (
    <svg className="h-4 w-4 shrink-0 text-zinc-500" viewBox="0 0 14 14" fill="none" aria-hidden>
      <path d="M3 1.5h5L11 4.5v8h-8z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
      <path d="M8 1.5v3h3" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
    </svg>
  );
}
