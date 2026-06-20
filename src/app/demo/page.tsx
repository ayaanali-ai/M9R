"use client";

import { useState, useCallback, useRef } from "react";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { analyzeTrace, type AnalyzerResult } from "@/lib/analyzer";

const SAMPLE_TRACE = [
  "model=gpt-4o input_tokens=4500 output_tokens=1200 task=file_classification repeated_context=true",
  "model=gpt-4o input_tokens=3200 output_tokens=2800 raw_dump=true task=code_analysis",
  "model=claude-3-opus input_tokens=5600 output_tokens=3400 planning_loop=true retry=true task=research",
  "model=gpt-4o-mini input_tokens=800 output_tokens=200 cache_miss=true task=search",
  "model=gpt-4o input_tokens=4200 output_tokens=5100 task=code_generation",
  "model=claude-3-opus input_tokens=7800 output_tokens=4200 planning_loop=true task=planning",
  "model=gpt-4o input_tokens=1500 output_tokens=600 retry=true task=extract",
  "model=gpt-4o input_tokens=6400 output_tokens=3800 raw_dump=true task=code_review",
  "model=claude-3-opus input_tokens=8900 output_tokens=5600 repeated_context=true planning_loop=true task=analysis",
  "model=gpt-4o-mini input_tokens=400 output_tokens=150 cache_miss=true task=lookup",
].join("\n");

const severityColor: Record<string, string> = {
  "Repeated Context": "border-red/30 text-red",
  "Tool Output Bloat": "border-orange-500/30 text-orange-400",
  "Cache Misses": "border-yellow-500/30 text-yellow-400",
  "Model Overkill": "border-purple-500/30 text-purple-400",
  "Planning Loops": "border-red/30 text-red",
  "Raw File Dumps": "border-orange-500/30 text-orange-400",
  "Retries": "border-red/30 text-red",
};

function LeakBadge({ type }: { type: string }) {
  const colors = severityColor[type] || "border-zinc-700 text-zinc-400";
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono border ${colors}`}>
      <span className="w-1 h-1 rounded-full bg-current" />
      {type}
    </span>
  );
}

export default function DemoPage() {
  const [traceText, setTraceText] = useState(SAMPLE_TRACE);
  const [result, setResult] = useState<AnalyzerResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [detectionSummary, setDetectionSummary] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const validateTrace = useCallback((text: string): string | null => {
    const lines = text.split("\n").filter((l) => l.trim());
    if (lines.length === 0) return null;

    let modelCalls = 0;
    let toolCalls = 0;
    let retries = 0;
    let inputTokens = 0;
    let outputTokens = 0;

    for (const line of lines) {
      if (/model\s*[:=]/i.test(line)) modelCalls++;
      if (/\btool\b.*call/i.test(line) || /tool_call/i.test(line)) toolCalls++;
      if (/retry\s*[:=]\s*true/i.test(line) || /retry/i.test(line)) retries++;
      const inputMatch = line.match(/input_tokens\s*[:=]\s*(\d+)/i);
      const outputMatch = line.match(/output_tokens\s*[:=]\s*(\d+)/i);
      if (inputMatch) inputTokens += parseInt(inputMatch[1]);
      if (outputMatch) outputTokens += parseInt(outputMatch[1]);
    }

    const hasModelData = modelCalls > 0;
    const hasTokenData = inputTokens > 0 || outputTokens > 0;

    if (!hasModelData && !hasTokenData) return null;

    const parts: string[] = [];
    if (modelCalls > 0) parts.push(`${modelCalls} model call${modelCalls !== 1 ? "s" : ""}`);
    if (toolCalls > 0) parts.push(`${toolCalls} tool call${toolCalls !== 1 ? "s" : ""}`);
    if (retries > 0) parts.push(`${retries} retr${retries !== 1 ? "ies" : "y"}`);
    if (inputTokens > 0) parts.push(`${(inputTokens / 1000).toFixed(1)}k input tokens`);
    if (outputTokens > 0) parts.push(`${(outputTokens / 1000).toFixed(1)}k output tokens`);

    return parts.length > 0 ? parts.join(", ") : null;
  }, []);

  const handleFileUpload = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      const ext = file.name.split(".").pop()?.toLowerCase();
      const validExts = ["json", "txt", "csv", "ndjson", "jsonl", "log"];

      if (!validExts.includes(ext || "")) {
        setValidationError("Unsupported file type. Accepted: .json, .txt, .csv, .ndjson, .jsonl, .log");
        return;
      }

      if (file.size > 10 * 1024 * 1024) {
        setValidationError("File too large. Maximum size is 10 MB.");
        return;
      }

      setValidationError(null);

      const reader = new FileReader();
      reader.onload = (event) => {
        const text = event.target?.result as string;
        setTraceText(text);
        const summary = validateTrace(text);
        setDetectionSummary(summary);
      };
      reader.readAsText(file);
    },
    [validateTrace],
  );

  const handleAnalyze = useCallback(() => {
    const lines = traceText.split("\n").filter((l) => l.trim());
    const summary = validateTrace(traceText);
    if (!summary) {
      setValidationError(
        "We could not detect enough model/tool step data in this file. RunLeak needs at least one model call and one of: token usage, prompt text, tool call data, retry data, or latency data.",
      );
      return;
    }
    setValidationError(null);
    setDetectionSummary(summary);
    setAnalyzing(true);
    const res = analyzeTrace({ lines });
    setResult(res);
    setAnalyzing(false);
  }, [traceText, validateTrace]);

  const handleCopy = useCallback(() => {
    if (!result) return;
    const text = [
      `RunLeak Leak Report`,
      `Leak Score: ${result.leakScore}/100`,
      `Baseline Cost: $${result.baselineCost}`,
      `Optimized Cost: $${result.optimizedCost}`,
      `Net Savings: $${result.netSavings} (${result.savingsPercent}%)`,
      `Waste: ${result.wastePercent}%`,
      `Top Leak: ${result.topLeakCategory}`,
      ``,
      `Fix Plan:`,
      ...result.fixPlan.map((f) => `  \u2022 ${f}`),
    ].join("\n");
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [result]);

  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-6xl px-6 pt-24 pb-12">
        <div className="mb-10">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Analysis
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-2">Demo analyzer</h1>
          <p className="text-muted text-sm max-w-2xl leading-relaxed">
            Demo only. Do not upload secrets or customer data. RunLeak analysis is currently
            handled through private trace audits while the hosted analyzer is being hardened.
            For a real audit, <Link href="/clinic" className="text-lime hover:underline">submit a redacted trace</Link>.
          </p>
          <div className="mt-3 inline-flex items-center gap-2 text-[11px] font-mono text-yellow-400 bg-yellow-400/5 border border-yellow-400/20 rounded px-2 py-1">
            ⚠ Demo only — do not paste real production traces, API keys, or PII.
          </div>
        </div>

        <div className="grid lg:grid-cols-2 gap-8">
          <div>
            <div className="flex items-center justify-between mb-3">
              <label className="text-xs font-mono text-muted uppercase tracking-wider">
                Agent Run Log
              </label>
              <div className="flex gap-3">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="text-xs text-lime hover:underline font-mono"
                >
                  Upload file
                </button>
                <button
                  onClick={() => {
                    setTraceText(SAMPLE_TRACE);
                    setDetectionSummary(null);
                    setResult(null);
                    setValidationError(null);
                  }}
                  className="text-xs text-lime hover:underline font-mono"
                >
                  Load sample
                </button>
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.txt,.csv,.ndjson,.jsonl,.log"
              onChange={handleFileUpload}
              className="hidden"
            />
            <div className="relative">
              <textarea
                value={traceText}
                onChange={(e) => {
                  setTraceText(e.target.value);
                  const summary = validateTrace(e.target.value);
                  setDetectionSummary(summary);
                  if (summary) setValidationError(null);
                }}
                className="w-full h-64 md:h-80 bg-[#111] border border-[#222] rounded-lg p-4 text-sm font-mono text-white placeholder:text-muted focus:outline-none focus:border-lime/40 resize-y scrollbar-thin"
                placeholder="Paste your agent run log here..."
                spellCheck={false}
              />
              <div className="absolute bottom-3 right-3 text-[10px] font-mono text-muted bg-[#111] px-1.5 py-0.5 rounded">
                {traceText.split("\n").filter((l) => l.trim()).length} lines
              </div>
            </div>

            {detectionSummary && !validationError && (
              <div className="mt-3 bg-lime/5 border border-lime/20 rounded-lg p-3">
                <div className="text-[11px] font-mono text-lime">Detected: {detectionSummary}</div>
              </div>
            )}

            {validationError && (
              <div className="mt-3 bg-red/5 border border-red/20 rounded-lg p-3">
                <div className="text-[11px] font-mono text-red leading-relaxed">{validationError}</div>
              </div>
            )}

            <button
              onClick={handleAnalyze}
              disabled={analyzing || !traceText.trim()}
              className="mt-3 w-full bg-lime text-black px-6 py-3 rounded-md font-bold text-sm hover:bg-[#b8e030] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {analyzing ? "Analyzing..." : "Analyze trace"}
            </button>
          </div>

          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-xs font-mono text-muted uppercase tracking-wider">
                {result ? "Leak Report" : "Waiting for trace..."}
              </h2>
              {result && (
                <button onClick={handleCopy} className="text-xs text-lime hover:underline font-mono">
                  {copied ? "Copied!" : "Copy report"}
                </button>
              )}
            </div>

            {!result ? (
              <div className="h-64 md:h-80 bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg flex items-center justify-center">
                <div className="text-center text-muted">
                  <p className="text-sm">Paste a trace or upload a file</p>
                  <p className="text-xs mt-2">or load the sample trace to see a demo</p>
                </div>
              </div>
            ) : (
              <div className="space-y-3 max-h-[32rem] overflow-y-auto pr-1 scrollbar-thin">
                <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg p-4">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <div className="text-[11px] text-muted mb-0.5 font-mono">Leak Score</div>
                      <div
                        className={`text-2xl font-bold ${
                          result.leakScore > 60 ? "text-red" : result.leakScore > 30 ? "text-yellow-400" : "text-green"
                        }`}
                      >
                        {result.leakScore}/100
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-muted mb-1 font-mono">Top leak</div>
                      <LeakBadge type={result.topLeakCategory} />
                    </div>
                  </div>

                  <div className="text-[11px] font-mono text-muted mb-2 uppercase tracking-wider">What happened</div>
                  <div className="grid grid-cols-2 gap-2 mb-4">
                    <div className="bg-[#111] border border-[#222] rounded p-2.5">
                      <div className="text-[10px] text-muted">Run cost</div>
                      <div className="text-base font-bold">${result.baselineCost}</div>
                    </div>
                    <div className="bg-[#111] border border-[#222] rounded p-2.5">
                      <div className="text-[10px] text-muted">Estimated waste</div>
                      <div className="text-base font-bold text-red">${(result.baselineCost - result.optimizedCost + result.optimizerOverhead).toFixed(2)}</div>
                    </div>
                    <div className="bg-[#111] border border-[#222] rounded p-2.5">
                      <div className="text-[10px] text-muted">Waste</div>
                      <div className="text-base font-bold text-red">{result.wastePercent}%</div>
                    </div>
                    <div className="bg-[#111] border border-[#222] rounded p-2.5">
                      <div className="text-[10px] text-muted">Est. savings range</div>
                      <div className="text-base font-bold text-green">${result.netSavings.toFixed(2)}</div>
                    </div>
                  </div>

                  <div className="text-[10px] text-muted font-mono">Analysis overhead: ${result.optimizerOverhead.toFixed(4)}</div>
                </div>

                {result.categories.length > 0 && (
                  <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg p-4">
                    <div className="text-[11px] font-mono text-muted mb-3 uppercase tracking-wider">Where it leaked</div>
                    <div className="space-y-1.5">
                      {result.categories.map((cat) => (
                        <div key={cat.name} className="flex items-center justify-between bg-[#111] border border-[#222] rounded p-2.5">
                          <LeakBadge type={cat.name} />
                          <div className="text-right">
                            <div className="text-xs font-mono">{cat.wasteTokens.toLocaleString()} tokens</div>
                            <div className="text-[10px] text-muted">${cat.wasteCost.toFixed(4)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg p-4">
                  <div className="text-[11px] font-mono text-muted mb-3 uppercase tracking-wider">Fix Plan</div>
                  <ul className="space-y-2">
                    {result.fixPlan.map((fix, i) => (
                      <li key={i} className="text-xs text-muted flex items-start gap-2 leading-relaxed">
                        <span className="text-green shrink-0 mt-0.5">→</span>
                        <span>{fix}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {result.timeline.length > 0 && (
                  <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg p-4">
                    <div className="text-[11px] font-mono text-muted mb-3 uppercase tracking-wider">Timeline</div>
                    <div className="space-y-0.5 max-h-40 overflow-y-auto scrollbar-thin">
                      {result.timeline.map((entry) => (
                        <div
                          key={entry.step}
                          className={`flex items-center gap-2.5 text-[11px] font-mono p-1.5 rounded ${entry.isLeak ? "bg-red/[0.03]" : ""}`}
                        >
                          <span className="text-muted w-5 shrink-0 text-[10px]">#{entry.step}</span>
                          {entry.isLeak ? <span className="text-red shrink-0">●</span> : <span className="text-muted shrink-0">○</span>}
                          <span className="text-muted truncate flex-1">{entry.description}</span>
                          <span className="text-muted shrink-0">{entry.tokens}t</span>
                          <span className="text-muted shrink-0 w-10 text-right">${entry.cost.toFixed(4)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="text-center pt-3">
                  <Link
                    href="/find-run-log"
                    className="text-lime text-sm hover:underline font-mono"
                  >
                    Not sure what to upload? Find your run log →
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
