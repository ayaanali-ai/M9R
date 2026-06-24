"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import {
  buildBlackboxReport,
  detectorLayer,
  TraceValidationError,
  type BlackboxReport,
} from "@/lib/browser-trace-analysis";
import { DEMO_SAMPLE_TRACES } from "@/lib/demo-sample-traces";
import type { CodingAgentFinding } from "@/lib/coding-agent-detectors";

type State =
  | { phase: "idle" }
  | { phase: "analyzing"; source: string }
  | { phase: "error"; message: string }
  | { phase: "done"; report: BlackboxReport; source: string };

const severityCls: Record<CodingAgentFinding["severity"], string> = {
  high: "border-red/40 text-red",
  medium: "border-white/25 text-white",
  low: "border-zinc-700 text-muted",
};

const confidenceCls: Record<CodingAgentFinding["confidence"], string> = {
  high: "border-lime/50 text-lime",
  medium: "border-white/25 text-white",
  low: "border-zinc-700 text-muted",
};

const layerCls = {
  live: "border-lime/50 text-lime",
  demo: "border-amber-500/40 text-amber-400",
  roadmap: "border-zinc-700 text-muted",
} as const;

function Tag({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider ${className}`}
    >
      {children}
    </span>
  );
}

export default function TraceUploadAnalyzer() {
  const [state, setState] = useState<State>({ phase: "idle" });
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const analyze = useCallback((parsed: unknown, source: string) => {
    setState({ phase: "analyzing", source });
    // Small delay so the analyzing state is visible; analysis itself is sync.
    setTimeout(() => {
      try {
        const report = buildBlackboxReport(parsed);
        setState({ phase: "done", report, source });
      } catch (err) {
        const message =
          err instanceof TraceValidationError
            ? err.message
            : "Could not analyze this trace. It may be malformed.";
        setState({ phase: "error", message });
      }
    }, 450);
  }, []);

  const handleFile = useCallback(
    (file: File) => {
      if (!file.name.toLowerCase().endsWith(".json")) {
        setState({ phase: "error", message: "Please upload a .json trace file." });
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          analyze(parsed, file.name);
        } catch {
          setState({ phase: "error", message: "That file is not valid JSON." });
        }
      };
      reader.onerror = () => setState({ phase: "error", message: "Could not read that file." });
      reader.readAsText(file);
    },
    [analyze],
  );

  const reset = () => {
    setState({ phase: "idle" });
    if (inputRef.current) inputRef.current.value = "";
  };

  return (
    <section className="border border-[#1a1a1a] bg-[#0d0d0d]">
      <div className="border-b border-[#1a1a1a] p-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-lime">
          Self-serve demo
        </div>
        <h2 className="mt-1 text-2xl font-bold">Analyze a trace now</h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
          Upload a JSON agent trace or run a bundled sample. Analysis happens in your browser — the
          file is not uploaded to a server. This demo runs the same detectors as the real audit.
        </p>
      </div>

      <div className="p-6">
        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleFile(file);
          }}
          className={`flex flex-col items-center justify-center border border-dashed p-8 text-center transition-colors ${
            dragOver ? "border-lime/60 bg-lime/5" : "border-[#333] bg-[#111]"
          }`}
        >
          <p className="text-sm text-white">Drop a .json trace here</p>
          <p className="mt-1 text-xs text-muted">or</p>
          <button
            onClick={() => inputRef.current?.click()}
            className="mt-3 inline-flex rounded-md bg-lime px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
          >
            Upload a trace
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleFile(file);
            }}
          />
          <p className="mt-3 max-w-md font-mono text-[10px] leading-relaxed text-muted">
            Accepts oathlock.trace.v0, generic step/event arrays, Claude Code-style, and OTel GenAI
            spans. Do not upload secrets, API keys, or customer PII.
          </p>
        </div>

        {/* Sample buttons */}
        <div className="mt-5">
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-muted">
            Or run a bundled sample trace
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {DEMO_SAMPLE_TRACES.map((s) => (
              <button
                key={s.id}
                onClick={() => analyze(s.data, s.label)}
                className="group border border-[#222] bg-[#111] p-3 text-left transition-colors hover:border-lime/40"
              >
                <div className="text-sm font-semibold text-white group-hover:text-lime">
                  {s.label}
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-muted">{s.description}</div>
              </button>
            ))}
          </div>
        </div>

        {/* States */}
        {state.phase === "analyzing" && (
          <div className="mt-6 flex items-center gap-3 border border-lime/25 bg-lime/5 p-4 text-sm text-lime">
            <span className="h-2 w-2 animate-pulse rounded-full bg-lime" />
            Analyzing {state.source}…
          </div>
        )}

        {state.phase === "error" && (
          <div className="mt-6 border border-red/40 bg-red/5 p-4">
            <div className="font-mono text-[11px] uppercase tracking-wider text-red">
              Invalid trace
            </div>
            <p className="mt-1 text-sm leading-relaxed text-white">{state.message}</p>
            <button onClick={reset} className="mt-3 text-xs text-lime hover:underline">
              Try another trace →
            </button>
          </div>
        )}

        {state.phase === "done" && (
          <Report report={state.report} source={state.source} onReset={reset} />
        )}
      </div>
    </section>
  );
}

function WasteCell({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="border border-[#222] bg-[#111] p-3">
      <div className="font-mono text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-1 text-lg font-bold text-white">{value}</div>
      <div className="mt-1 text-[11px] leading-relaxed text-muted">{note}</div>
    </div>
  );
}

function Report({
  report,
  source,
  onReset,
}: {
  report: BlackboxReport;
  source: string;
  onReset: () => void;
}) {
  const tokenValue = report.tokenWaste.known
    ? `${report.tokenWaste.tokens?.toLocaleString()} tokens`
    : "Unknown";
  const costValue = report.costWaste.known ? `$${report.costWaste.costUsd?.toFixed(2)}` : "Unknown";

  return (
    <div className="mt-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1a1a1a] pb-3">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-lime">
            Blackbox Report
          </div>
          <div className="mt-0.5 text-xs text-muted">
            Source: <span className="text-white">{source}</span> · format{" "}
            <span className="text-white">{report.format}</span>
          </div>
        </div>
        <button onClick={onReset} className="text-xs text-lime hover:underline">
          Analyze another →
        </button>
      </div>

      {/* Verdict */}
      <div className="border border-lime/25 bg-lime/5 p-4">
        <div className="mb-1 font-mono text-[11px] uppercase tracking-wider text-lime">
          Likely failure mode
        </div>
        <div className="text-base font-semibold text-white">{report.failureType}</div>
        <p className="mt-2 text-sm leading-relaxed text-muted">{report.failureSummary}</p>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[11px] text-muted">
          <span>{report.findings.length} findings</span>
          <span className="text-red">{report.highSeverityCount} high severity</span>
          <span>{report.runSummary.steps} steps</span>
        </div>
      </div>

      {/* Run summary + waste */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="border border-[#222] bg-[#111] p-3">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted">
            Run summary
          </div>
          <dl className="mt-2 space-y-1 text-xs">
            <Row k="Task" v={report.runSummary.task} />
            <Row k="Session" v={report.runSummary.sessionId} />
            <Row k="Steps" v={String(report.runSummary.steps)} />
            <Row k="Failed commands" v={String(report.runSummary.failedCommands)} />
            <Row k="Retries" v={String(report.runSummary.retries)} />
            <Row k="Actors" v={report.runSummary.actors.join(", ") || "—"} />
          </dl>
        </div>
        <div className="grid grid-rows-2 gap-3">
          <WasteCell label="Estimated token waste" value={tokenValue} note={report.tokenWaste.note} />
          <WasteCell label="Estimated cost waste" value={costValue} note={report.costWaste.note} />
        </div>
      </div>

      {/* What to fix first */}
      {report.fixFirst && (
        <div className="border border-[#222] bg-[#111] p-4">
          <div className="font-mono text-[11px] uppercase tracking-wider text-lime">
            What to fix first
          </div>
          <p className="mt-1 flex items-start gap-2 text-sm leading-relaxed text-white">
            <span className="mt-0.5 shrink-0 text-lime">→</span>
            {report.fixFirst}
          </p>
        </div>
      )}

      {/* Detector findings */}
      <div>
        <div className="mb-3 font-mono text-[11px] uppercase tracking-wider text-muted">
          Detector findings
        </div>
        {report.findings.length === 0 ? (
          <div className="border border-[#222] bg-[#111] p-4 text-sm text-muted">
            No waste pattern fired from this trace&apos;s evidence. Absent metadata can still hide
            waste — a result, not a guarantee.
          </div>
        ) : (
          <div className="space-y-3">
            {report.findings.map((f) => {
              const layer = detectorLayer(f.type);
              return (
                <div key={f.id} className="border border-[#222] bg-[#111] p-4">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-white">{f.title}</span>
                    <Tag className={severityCls[f.severity]}>{f.severity}</Tag>
                    <Tag className={confidenceCls[f.confidence]}>conf: {f.confidence}</Tag>
                    <Tag className={layerCls[layer]}>{layer}</Tag>
                  </div>
                  <p className="text-sm leading-relaxed text-white">{f.summary}</p>
                  {f.evidence.length > 0 && (
                    <div className="mt-2">
                      <div className="font-mono text-[10px] uppercase tracking-wider text-muted">
                        Evidence found
                      </div>
                      <ul className="mt-1 space-y-1">
                        {f.evidence.slice(0, 5).map((e, i) => (
                          <li
                            key={i}
                            className="border border-[#222] bg-black px-2 py-1 font-mono text-[11px] leading-relaxed text-muted"
                          >
                            {e}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {f.preventionPlan.length > 0 && (
                    <p className="mt-2 text-xs leading-relaxed text-muted">
                      <span className="text-lime">Prevention: </span>
                      {f.preventionPlan[0]}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Prevention plan */}
      {report.preventionPlan.length > 0 && (
        <div>
          <div className="mb-3 font-mono text-[11px] uppercase tracking-wider text-muted">
            Prevention plan
          </div>
          <ul className="space-y-2">
            {report.preventionPlan.map((p, i) => (
              <li
                key={i}
                className="flex items-start gap-2 border border-[#222] bg-[#111] px-3 py-2.5 text-sm leading-relaxed text-white"
              >
                <span className="mt-0.5 shrink-0 text-lime">→</span>
                {p}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* CTA */}
      <div className="border border-lime/25 bg-lime/5 p-5">
        <div className="font-mono text-[11px] uppercase tracking-wider text-lime">
          Want a manual forensic audit?
        </div>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          This in-browser demo is automated and pattern-based. A manual OathLock audit reviews a real
          trace line by line and returns a written postmortem with prioritized fixes.
        </p>
        <div className="mt-3 flex flex-wrap gap-3">
          <a
            href="#request-audit"
            className="inline-flex rounded-md bg-lime px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
          >
            Request an audit
          </a>
          <Link
            href="/report/sample"
            className="inline-flex rounded-md border border-[#333] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#111]"
          >
            View sample Blackbox Report
          </Link>
        </div>
      </div>

      <p className="font-mono text-[11px] leading-relaxed text-muted">
        Demo analysis runs in your browser using OathLock&apos;s live detectors. It does not invent
        tokens or cost — values absent from the trace are reported as unknown.
      </p>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="font-mono text-[10px] uppercase tracking-wider text-muted">{k}</dt>
      <dd className="text-right text-xs text-white">{v}</dd>
    </div>
  );
}
