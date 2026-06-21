"use client";

import { useState } from "react";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import TraceComparisonReport from "@/components/TraceComparisonReport";
import PreventionRulesPanel from "@/components/PreventionRulesPanel";
import { getPreventionRulesForFindings } from "@/lib/prevention-rules";
import {
  compareNormalizedRuns,
  type TraceComparison,
} from "@/lib/trace-comparison";
import type { NormalizedManualTrace } from "@/lib/manual-trace-normalizer";
import {
  SAMPLE_BASELINE_RUN,
  SAMPLE_CONTROLLED_RUN,
} from "@/lib/sample-normalized-runs";

export default function ComparePage() {
  const [baselineText, setBaselineText] = useState("");
  const [controlledText, setControlledText] = useState("");
  const [comparison, setComparison] = useState<TraceComparison | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCompare = () => {
    setError(null);
    let baseline: NormalizedManualTrace;
    let controlled: NormalizedManualTrace;
    try {
      baseline = JSON.parse(baselineText);
    } catch {
      setError("Baseline is not valid JSON.");
      return;
    }
    try {
      controlled = JSON.parse(controlledText);
    } catch {
      setError("Controlled is not valid JSON.");
      return;
    }
    if (!baseline || typeof baseline !== "object" || !controlled || typeof controlled !== "object") {
      setError("Both inputs must be normalized trace objects.");
      return;
    }
    try {
      setComparison(compareNormalizedRuns({ baseline, controlled }));
    } catch {
      setError("Could not compare these traces. Check that both match the NormalizedManualTrace shape.");
    }
  };

  const loadSample = () => {
    setBaselineText(JSON.stringify(SAMPLE_BASELINE_RUN, null, 2));
    setControlledText(JSON.stringify(SAMPLE_CONTROLLED_RUN, null, 2));
    setComparison(null);
    setError(null);
  };

  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-5xl px-6 pt-24 pb-16">
        <div className="mb-8">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Baseline vs Controlled Comparison
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">Compare two normalized runs</h1>
          <p className="text-muted text-sm leading-relaxed max-w-2xl">
            Paste two normalized manual traces (from the{" "}
            <a href="/normalize" className="text-lime hover:underline">Normalizer</a>) — a
            baseline run and a controlled run — to see whether the workflow improved, without
            inventing token, cost, or energy data.
          </p>
          <p className="text-muted text-xs leading-relaxed max-w-2xl mt-2">
            Provider wrapper comparison: the Anthropic-style and OpenAI-style mocked wrappers
            both normalize into this same pipeline — see{" "}
            <span className="font-mono">examples/provider-wrapper-comparison.report.json</span>{" "}
            (run <span className="font-mono">npm run example:wrapper-comparison</span>).
          </p>
        </div>

        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold">Input</h2>
          <button
            type="button"
            onClick={loadSample}
            className="text-xs border border-[#2a2a2a] rounded px-3 py-1.5 text-muted hover:text-white hover:border-[#444] transition-colors"
          >
            Load Test Case 002 sample
          </button>
        </div>

        <div className="grid lg:grid-cols-2 gap-4 mb-4">
          <label className="block">
            <span className="text-[11px] font-mono text-muted uppercase tracking-wider block mb-1">
              Baseline normalized JSON
            </span>
            <textarea
              value={baselineText}
              onChange={(e) => setBaselineText(e.target.value)}
              rows={12}
              placeholder="Paste baseline NormalizedManualTrace JSON…"
              className="w-full bg-[#0d0d0d] border border-[#2a2a2a] rounded-lg p-3 text-[11px] font-mono text-foreground outline-none focus:border-lime scrollbar-thin"
            />
          </label>
          <label className="block">
            <span className="text-[11px] font-mono text-muted uppercase tracking-wider block mb-1">
              Controlled normalized JSON
            </span>
            <textarea
              value={controlledText}
              onChange={(e) => setControlledText(e.target.value)}
              rows={12}
              placeholder="Paste controlled NormalizedManualTrace JSON…"
              className="w-full bg-[#0d0d0d] border border-[#2a2a2a] rounded-lg p-3 text-[11px] font-mono text-foreground outline-none focus:border-lime scrollbar-thin"
            />
          </label>
        </div>

        <div className="flex items-center gap-3 mb-8">
          <button
            type="button"
            onClick={handleCompare}
            className="bg-lime text-white px-5 py-2.5 rounded-md font-bold text-sm hover:bg-[#1648cc] transition-colors"
          >
            Compare runs
          </button>
          {error && <span className="text-xs text-red">{error}</span>}
        </div>

        {comparison && <TraceComparisonReport comparison={comparison} />}

        {comparison &&
          (() => {
            const rules = getPreventionRulesForFindings({
              findings: comparison.baselineFindings,
            });
            return rules.length > 0 ? (
              <div className="mt-6">
                <PreventionRulesPanel
                  rules={rules}
                  title="Prevention Rules (baseline findings)"
                />
              </div>
            ) : null;
          })()}
      </main>
      <Footer />
    </div>
  );
}
