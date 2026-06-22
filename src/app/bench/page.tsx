import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { REQUIRED_LEDGER_CAVEAT } from "@/lib/resource-ledger";
import { compareNormalizedRuns } from "@/lib/trace-comparison";
import {
  SAMPLE_BASELINE_RUN,
  SAMPLE_CONTROLLED_RUN,
} from "@/lib/sample-normalized-runs";
import PreventionRulesPanel from "@/components/PreventionRulesPanel";
import { getPreventionRulesForFindings } from "@/lib/prevention-rules";

// Computed at render time from existing sample runs — no invented numbers.
const sampleComparison = compareNormalizedRuns({
  baseline: SAMPLE_BASELINE_RUN,
  controlled: SAMPLE_CONTROLLED_RUN,
});

// Deterministic prevention rules mapped from the baseline run's detector findings.
const samplePreventionRules = getPreventionRulesForFindings({
  findings: sampleComparison.baselineFindings,
});

const workflowSteps = [
  {
    n: "1",
    title: "Normalize a baseline agent run",
    body: "Paste a raw agent run summary and structure it into a normalized trace.",
  },
  {
    n: "2",
    title: "Normalize a controlled agent run",
    body: "Do the same for the run made with tighter controls.",
  },
  {
    n: "3",
    title: "Detect coding-agent waste in both",
    body: "Run the coding-agent detectors over each normalized trace.",
  },
  {
    n: "4",
    title: "Compare quality preservation and waste reduction",
    body: "Compare detector counts, build/lint, correction loops, and quality guardrails.",
  },
  {
    n: "5",
    title: "Keep exact fields unknown unless measured",
    body: "Token, cost, energy, model-call, and heat stay unknown unless present in the source.",
  },
];

const canCompareNow = [
  "Build result",
  "Lint result",
  "Known errors (count)",
  "Correction loops (qualitative)",
  "Detector finding counts (6 types)",
  "Quality guardrails (preserved / findings reduced)",
];

const unknownWithoutTelemetry = [
  "Exact tokens",
  "Model calls",
  "Cost (USD)",
  "Energy (Wh)",
  "Heat",
  "Latency",
];

const roadmapNow = [
  "Manual normalization",
  "Coding-agent detectors",
  "Baseline-vs-controlled comparison",
  "Claude / Codex / OpenCode import adapters",
  "Recorder schema + CLI stub",
  "Strict recorded-session import (exact calls / tokens / cost)",
  "Recorder Lite (local session builder)",
  "Provider usage mappers (OpenAI / Anthropic / generic)",
  "Provider-agnostic recorder wrapper",
  "Anthropic-style wrapper prototype (mocked)",
  "OpenAI-style wrapper prototype (mocked)",
  "Provider wrapper comparison proof",
  "Gemini live smoke (opt-in, user-owned key)",
  "Live Gemini trace report",
  "Prevention rules (deterministic, finding-based)",
  "Local real-session recording recipe",
  "Local proof package workflow",
  "Advisory policy check v0",
  "CI gate dry-run v0",
  "Public proof page polish",
  "Public trace audit intake",
  "Evidence Gallery + Graphs v0",
  "Launch Pack + Audit Campaign Assets",
  "Sample Trace Library v0",
  "Detector Expansion v1",
  "Sample Trace Audit Report v0",
];

const roadmapNext = [
  "CI gate GitHub Action spec",
  "Real-session recording recipe refinement",
  "Hosted upload pipeline (future)",
];

// Compact subset of metrics for the inline preview.
const PREVIEW_METRIC_IDS = [
  "build_result",
  "lint_result",
  "correction_loops",
  "known_errors",
  "exact_token_count",
  "exact_cost_usd",
];

const DIRECTION_STYLE: Record<string, string> = {
  improved: "text-lime border-lime/40",
  regressed: "text-red border-red/40",
  unchanged: "text-muted border-[#2a2a2a]",
  unknown: "text-muted border-[#2a2a2a]",
};

export default function BenchPage() {
  const previewMetrics = sampleComparison.metrics.filter((m) =>
    PREVIEW_METRIC_IDS.includes(m.id),
  );

  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-4xl px-6 pt-24 pb-16">
        <div className="mb-10">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Benchmark Mode
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">Benchmark Mode</h1>
          <p className="text-muted text-sm leading-relaxed max-w-2xl">
            The front door for the baseline-vs-controlled workflow. Normalize two agent runs,
            detect coding-agent waste in each, and compare whether quality was preserved and
            waste was reduced — using structured manual evidence, not invented numbers.
          </p>
        </div>

        {/* CTAs */}
        <div className="flex flex-wrap items-center gap-3 mb-12">
          <Link
            href="/normalize"
            className="bg-lime text-white px-5 py-2.5 rounded-md font-bold text-sm hover:bg-[#1648cc] transition-colors"
          >
            Normalize a trace
          </Link>
          <Link
            href="/compare"
            className="border border-[#333] text-white px-5 py-2.5 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
          >
            Compare two runs
          </Link>
          <Link
            href="/import"
            className="border border-[#333] text-white px-5 py-2.5 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
          >
            Import an agent log
          </Link>
          <Link
            href="/report/live-gemini"
            className="border border-[#333] text-white px-5 py-2.5 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
          >
            Live Gemini trace report
          </Link>
          <a href="#sample-comparison" className="text-sm text-lime hover:underline">
            View sample comparison ↓
          </a>
        </div>

        {/* Workflow */}
        <section className="mb-12">
          <h2 className="text-lg font-semibold mb-4">The workflow</h2>
          <ol className="space-y-2">
            {workflowSteps.map((s) => (
              <li
                key={s.n}
                className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg p-4 flex gap-4"
              >
                <span className="text-[11px] font-mono text-lime shrink-0 mt-0.5">
                  Step {s.n}
                </span>
                <div>
                  <div className="text-sm font-medium">{s.title}</div>
                  <p className="text-xs text-muted leading-relaxed mt-0.5">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* Sample comparison preview */}
        <section id="sample-comparison" className="mb-12 scroll-mt-20">
          <h2 className="text-lg font-semibold mb-1">Try Test Case 002 sample comparison</h2>
          <p className="text-xs text-muted mb-4 leading-relaxed">
            Manual normalized comparison, not a measured benchmark.
          </p>

          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
            <div className="grid sm:grid-cols-2 gap-3 mb-5">
              <div className="bg-[#111] border border-[#222] rounded-lg p-4">
                <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
                  Baseline
                </div>
                <div className="text-sm">{sampleComparison.baselineRunName}</div>
                <div className="text-[11px] text-muted font-mono mt-1">
                  {sampleComparison.baselineFindings.length} findings
                </div>
              </div>
              <div className="bg-[#111] border border-[#222] rounded-lg p-4">
                <div className="text-[11px] font-mono text-lime uppercase tracking-wider mb-1">
                  Controlled
                </div>
                <div className="text-sm">{sampleComparison.controlledRunName}</div>
                <div className="text-[11px] text-muted font-mono mt-1">
                  {sampleComparison.controlledFindings.length} findings
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-4 mb-5 text-sm">
              <Guardrail label="Quality preserved" value={sampleComparison.qualityPreserved} />
              <Guardrail label="Findings reduced" value={sampleComparison.findingsReduced} />
            </div>

            <div className="overflow-x-auto scrollbar-thin">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="text-[11px] font-mono text-muted uppercase tracking-wider text-left">
                    <th className="py-2 pr-4 font-medium">Metric</th>
                    <th className="py-2 pr-4 font-medium">Baseline</th>
                    <th className="py-2 pr-4 font-medium">Controlled</th>
                    <th className="py-2 font-medium">Direction</th>
                  </tr>
                </thead>
                <tbody>
                  {previewMetrics.map((m) => (
                    <tr key={m.id} className="border-t border-[#1a1a1a]">
                      <td className="py-2 pr-4">{m.label}</td>
                      <td className="py-2 pr-4 font-mono text-xs">
                        {m.baselineValue === null ? "null" : String(m.baselineValue)}
                      </td>
                      <td className="py-2 pr-4 font-mono text-xs">
                        {m.controlledValue === null ? "null" : String(m.controlledValue)}
                      </td>
                      <td className="py-2">
                        <span
                          className={`text-[10px] font-mono uppercase tracking-wider border rounded px-1.5 py-0.5 ${DIRECTION_STYLE[m.direction]}`}
                        >
                          {m.direction}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="text-xs text-muted leading-relaxed border-t border-[#1a1a1a] mt-4 pt-3">
              {sampleComparison.summary}
            </p>
            <Link
              href="/compare"
              className="inline-block text-xs text-lime hover:underline mt-3"
            >
              Open the full comparison (loads this sample) →
            </Link>
          </div>
        </section>

        {/* Prevention rules from the baseline sample findings */}
        {samplePreventionRules.length > 0 && (
          <section className="mb-12">
            <h2 className="text-lg font-semibold mb-1">Prevention Rules</h2>
            <p className="text-xs text-muted mb-4 leading-relaxed">
              Deterministic rules mapped from the baseline run&apos;s detector findings — Leak →
              Cause → Fix → Prevention Rule. Not LLM-generated; no measured cost or energy implied.
            </p>
            <PreventionRulesPanel rules={samplePreventionRules} />
          </section>
        )}

        {/* What can be compared now vs unknown */}
        <section className="grid sm:grid-cols-2 gap-4 mb-12">
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-lime mb-3 uppercase tracking-wider">
              ● Can compare now
            </div>
            <ul className="space-y-1.5 text-sm">
              {canCompareNow.map((m) => (
                <li key={m} className="flex items-center gap-2">
                  <span className="text-lime">✓</span>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-muted mb-3 uppercase tracking-wider">
              ○ Unknown without telemetry
            </div>
            <ul className="space-y-1.5 text-sm text-muted">
              {unknownWithoutTelemetry.map((m) => (
                <li key={m} className="flex items-center gap-2">
                  <span>○</span>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Limitations */}
        <section className="bg-[#111] border border-[#222] rounded-xl p-6 mb-12">
          <div className="text-sm font-semibold mb-2">Limitations</div>
          <p className="text-xs text-muted leading-relaxed">
            Benchmark Mode currently compares normalized manual evidence. It does not measure
            token, cost, latency, model-call, energy, or heat data unless those values are
            present in source traces.
          </p>
          <p className="text-xs text-muted leading-relaxed mt-3">
            <span className="text-white">New:</span> strict recorded-session imports on{" "}
            <Link href="/import" className="text-lime hover:underline">/import</Link> are now
            the first path to <span className="text-white">measured</span> model calls, tokens,
            and cost — populated from explicit per-call metadata only. Energy stays a
            configurable estimate; a live recorder / SDK remains next.
          </p>
          <p className="text-xs text-muted leading-relaxed border-t border-[#1a1a1a] mt-3 pt-3">
            {REQUIRED_LEDGER_CAVEAT}
          </p>
        </section>

        {/* Roadmap */}
        <section className="grid sm:grid-cols-2 gap-4">
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-lime mb-3 uppercase tracking-wider">
              Current
            </div>
            <ul className="space-y-1.5 text-sm">
              {roadmapNow.map((m) => (
                <li key={m} className="flex items-center gap-2">
                  <span className="text-lime">✓</span>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-muted mb-3 uppercase tracking-wider">
              Next
            </div>
            <ul className="space-y-1.5 text-sm text-muted">
              {roadmapNext.map((m) => (
                <li key={m} className="flex items-center gap-2">
                  <span>○</span>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}

function Guardrail({ label, value }: { label: string; value: boolean | null }) {
  const text = value === true ? "yes" : value === false ? "no" : "unknown";
  const style =
    value === true
      ? "text-lime border-lime/40"
      : value === false
        ? "text-red border-red/40"
        : "text-muted border-[#2a2a2a]";
  return (
    <span className="flex items-center gap-2">
      {label}
      <span className={`text-[11px] font-mono uppercase tracking-wider border rounded px-2 py-0.5 ${style}`}>
        {text}
      </span>
    </span>
  );
}
