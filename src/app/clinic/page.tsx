"use client";

import { useState } from "react";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import {
  analyzeRepeatedContext,
  buildSampleTrace,
  buildGenericCodingAgentSample,
  buildClaudeCodeStyleSample,
  buildCodexOtelStyleSample,
  buildOathlockCleanSample,
  buildOathlockMessySample,
  isOathlockTraceV0,
  analyzeOathlockTraceV0,
  TraceFormatError,
  type AnalyzeResult,
  type RepeatedContextFinding,
  type PreventionPlan,
  type OathlockClinicResult,
  type OathlockClinicFinding,
} from "@/lib/clinicAnalyzer";

const UNSUPPORTED_TRACE_MESSAGE =
  "This trace does not match the legacy prompt-block format or the OathLock trace v0 format. Use /trace-audit to submit it for manual review, or load a sample trace.";

const DEFAULT_PRICE = 2.5;
const MAX_BYTES = 2 * 1024 * 1024;

const statusBadges = [
  { label: "Instant analysis", dot: true },
  { label: "Legacy engine live", dot: false },
  { label: "Repeated-context detector only", dot: false },
  { label: "Client-side analysis", dot: false },
];

type SampleDef = {
  key: string;
  label: string;
  status: string;
  statusLive: boolean;
  caveat: string;
  build: () => unknown;
};

const SAMPLE_DEFS: SampleDef[] = [
  {
    key: "oathlock-clean",
    label: "Clean OathLock coding-agent trace",
    status: "OathLock trace v0",
    statusLive: true,
    caveat: "Synthetic OathLock trace v0. Clean run — few findings. Not customer data.",
    build: buildOathlockCleanSample,
  },
  {
    key: "oathlock-messy",
    label: "Messy OathLock coding-agent trace",
    status: "OathLock trace v0",
    statusLive: true,
    caveat: "Synthetic OathLock trace v0. Messy run — repeated context, retries, bloat. Not customer data.",
    build: buildOathlockMessySample,
  },
  {
    key: "runleak",
    label: "OathLock sample trace",
    status: "Live supported format",
    statusLive: true,
    caveat: "Synthetic repeated-context benchmark matching the CLI proof.",
    build: buildSampleTrace,
  },
  {
    key: "coding-agent",
    label: "Generic coding-agent trace",
    status: "Shape test",
    statusLive: false,
    caveat: "Synthetic shape test. Not customer data.",
    build: buildGenericCodingAgentSample,
  },
  {
    key: "claude-code-style",
    label: "Claude Code-style trace",
    status: "Shape test, not official integration",
    statusLive: false,
    caveat: "Shape test only. Not an official Claude Code integration.",
    build: buildClaudeCodeStyleSample,
  },
  {
    key: "codex-otel",
    label: "Codex / OTel-style trace",
    status: "Shape test, not official integration",
    statusLive: false,
    caveat: "Shape test only. Not an official Codex or OpenTelemetry integration.",
    build: buildCodexOtelStyleSample,
  },
];

function buildMarkdown(result: AnalyzeResult): string {
  const lines: string[] = [];
  lines.push("# OathLock Chain-of-Custody Audit Report");
  lines.push("");
  if (result.traceId) lines.push(`Trace ID: ${result.traceId}`);
  if (result.task) lines.push(`Task: ${result.task}`);
  lines.push(`Findings: ${result.findingCount}`);
  lines.push("");

  if (result.findingCount === 0) {
    lines.push("## No repeated-context leak detected");
    lines.push("");
    lines.push(
      "This does not mean the trace is risk-free — OathLock currently checks repeated context only, and other forms of custody risk are not yet detected.",
    );
    lines.push("");
  } else {
    result.findings.forEach((f, i) => {
      lines.push(`## Repeated-context leak detected (${f.blockId})`);
      lines.push("");
      lines.push(`- Severity: ${f.severity}`);
      lines.push(`- Confidence: ${f.confidence}`);
      lines.push(`- Block id: ${f.blockId}`);
      lines.push(
        `- Tokens × occurrences: ${f.repeatedBlockTokens.toLocaleString()} × ${f.occurrences}`,
      );
      lines.push(`- Wasted occurrences: ${f.wastedOccurrences}`);
      lines.push(`- First occurrence: ${f.firstOccurrenceStep}`);
      lines.push(`- Wasted steps: ${f.wastedSteps.join(", ")}`);
      lines.push(`- Estimated waste: $${f.estimatedWasteUsd.toFixed(2)}`);
      lines.push(`- ${f.costAssumption}`);
      lines.push("");

      const plan = result.preventionPlans[i];
      if (plan) {
        lines.push("### Prevention plan");
        lines.push("");
        lines.push(`**What happened:** ${plan.whatHappened}`);
        lines.push("");
        lines.push(`**What to stop:** ${plan.whatToStop}`);
        lines.push("");
        lines.push(`**What to do instead:** ${plan.whatToDoInstead}`);
        lines.push("");
        lines.push(`**Agent policy:** ${plan.agentPolicy}`);
        lines.push("");
        lines.push(`**Middleware rule:** ${plan.middlewareRule}`);
        lines.push("");
        lines.push("```");
        lines.push(plan.pseudoCodePatch);
        lines.push("```");
        lines.push("");
        lines.push(`> ${plan.caveat}`);
        lines.push("");
      }
    });
  }

  lines.push("## Caveats");
  lines.push("");
  result.caveats.forEach((c) => lines.push(`- ${c}`));
  lines.push("");
  return lines.join("\n");
}

function severityClasses(severity: RepeatedContextFinding["severity"]): string {
  if (severity === "high") return "border-red/30 text-red";
  if (severity === "medium") return "border-yellow-500/30 text-yellow-400";
  return "border-zinc-700 text-muted";
}

export default function ClinicPage() {
  const [traceText, setTraceText] = useState("");
  const [priceInput, setPriceInput] = useState(String(DEFAULT_PRICE));
  const [result, setResult] = useState<AnalyzeResult | null>(null);
  const [oathlockResult, setOathlockResult] = useState<OathlockClinicResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loadedSample, setLoadedSample] = useState<string | null>(null);

  function handleLoadSample(key: string) {
    const sample = SAMPLE_DEFS.find((s) => s.key === key);
    if (!sample) return;
    setTraceText(JSON.stringify(sample.build(), null, 2));
    setLoadedSample(key);
    setResult(null);
    setOathlockResult(null);
    setError(null);
  }

  function clearAll() {
    setTraceText("");
    setLoadedSample(null);
    setResult(null);
    setOathlockResult(null);
    setError(null);
  }

  function handleAnalyze() {
    setCopied(false);
    // 1. Size cap.
    if (new TextEncoder().encode(traceText).length > MAX_BYTES) {
      setResult(null);
      setOathlockResult(null);
      setError(
        "Trace is too large to analyze in-browser (max 2 MB). Paste a smaller redacted excerpt.",
      );
      return;
    }
    // 2. Empty.
    if (!traceText.trim()) {
      setResult(null);
      setOathlockResult(null);
      setError("Paste a trace or load the sample first.");
      return;
    }
    // 3. Parse.
    let parsed: unknown;
    try {
      parsed = JSON.parse(traceText);
    } catch {
      setResult(null);
      setOathlockResult(null);
      setError(
        "That doesn't look like valid JSON. Check for a missing comma or bracket, or load the sample trace.",
      );
      return;
    }
    // 4. Format detection — OathLock trace v0 routes through the coding-agent
    //    detectors; everything else uses the legacy prompt-block path.
    if (isOathlockTraceV0(parsed)) {
      try {
        const res = analyzeOathlockTraceV0(parsed);
        setOathlockResult(res);
        setResult(null);
        setError(null);
      } catch {
        setResult(null);
        setOathlockResult(null);
        setError(UNSUPPORTED_TRACE_MESSAGE);
      }
      return;
    }
    // 5. Legacy prompt-block path.
    const parsedPrice = parseFloat(priceInput);
    const price = Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : DEFAULT_PRICE;
    try {
      const res = analyzeRepeatedContext(parsed, { inputPricePerMillion: price });
      setResult(res);
      setOathlockResult(null);
      setError(null);
    } catch (err) {
      setResult(null);
      setOathlockResult(null);
      if (err instanceof TraceFormatError) {
        setError(UNSUPPORTED_TRACE_MESSAGE);
      } else {
        setError("Unexpected analyzer error. Try the sample trace, or simplify your input.");
      }
    }
  }

  function handleCopyMarkdown() {
    if (!result) return;
    navigator.clipboard.writeText(buildMarkdown(result));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function handleDownloadJson() {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "oathlock-report.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const byteCount = new TextEncoder().encode(traceText).length;

  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-5xl px-6 pt-24 pb-16">
        {/* Header */}
        <div className="mb-8">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Chain-of-Custody Audit
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-2">OathLock Chain-of-Custody Audit</h1>
          <p className="text-sm text-muted leading-relaxed">
            Paste a redacted AI trace or log. OathLock reconstructs the available action chain and identifies supported cost/context findings.
          </p>
          <p className="mt-2 text-xs text-muted leading-relaxed">
            Supports OathLock trace v0 (coding-agent detectors) and legacy prompt-block JSON.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {statusBadges.map((b) => (
              <span
                key={b.label}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#222] bg-[#0d0d0d] font-mono text-[11px] text-muted"
              >
                {b.dot && <span className="text-lime">●</span>}
                {b.label}
              </span>
            ))}
          </div>
        </div>

        {/* Warning */}
        <div className="bg-red/5 border border-red/20 rounded-lg p-4 mb-8 text-xs leading-relaxed">
          <span className="text-red font-semibold">Do not paste </span>
          API keys, secrets, private keys, customer PII, PHI, payment data, or regulated sensitive
          data. Analysis runs client-side for this session.
        </div>

        <div className="grid lg:grid-cols-2 gap-8">
          {/* Input card */}
          <div>
            <div className="mb-3">
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-mono text-muted uppercase tracking-wider">
                  Trace JSON
                </label>
                <button
                  onClick={clearAll}
                  className="text-xs text-lime hover:underline font-mono"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SAMPLE_DEFS.map((s) => (
                  <button
                    key={s.key}
                    onClick={() => handleLoadSample(s.key)}
                    title={s.caveat}
                    className={`text-[11px] font-mono px-2 py-1 rounded border transition-colors ${
                      loadedSample === s.key
                        ? "border-lime/50 text-lime bg-lime/5"
                        : "border-[#222] text-muted hover:border-lime/30 hover:text-white bg-[#0d0d0d]"
                    }`}
                  >
                    {s.label}
                    {s.statusLive && <span className="ml-1 text-lime text-[9px]">●</span>}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <textarea
                value={traceText}
                onChange={(e) => {
                  setTraceText(e.target.value);
                  if (loadedSample) setLoadedSample(null);
                }}
                className="w-full h-64 md:h-80 bg-[#111] border border-[#222] rounded-lg p-4 text-sm font-mono text-white placeholder:text-muted focus:outline-none focus:border-lime/40 resize-y"
                placeholder="Paste your redacted trace JSON here…"
                spellCheck={false}
              />
              {traceText.trim() && (
                <div className="absolute bottom-3 right-3 text-[10px] font-mono text-muted bg-[#111] px-1.5 py-0.5 rounded">
                  {byteCount.toLocaleString()} bytes
                </div>
              )}
            </div>

            {loadedSample && (() => {
              const s = SAMPLE_DEFS.find((d) => d.key === loadedSample);
              return s ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center px-2 py-0.5 rounded border border-yellow-500/30 bg-yellow-500/5 text-[11px] font-mono text-yellow-400">
                    Synthetic sample. Not customer data.
                  </span>
                  <span className="text-[11px] text-muted font-mono">{s.caveat}</span>
                </div>
              ) : null;
            })()}

            <label className="block mt-4">
              <span className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1.5 block">
                Cost assumption (USD per 1M input tokens)
              </span>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                value={priceInput}
                onChange={(e) => setPriceInput(e.target.value)}
                className="w-full bg-[#111] border border-[#222] rounded-lg px-3 py-2.5 text-sm font-mono text-white focus:outline-none focus:border-lime/40"
              />
            </label>

            <button
              onClick={handleAnalyze}
              disabled={!traceText.trim()}
              className="mt-4 w-full bg-lime text-white px-6 py-3 rounded-md font-bold text-sm hover:bg-[#64131f] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Analyze trace
            </button>
            <p className="mt-2 text-[11px] text-muted">
              Analysis runs in your browser for this session. Nothing is uploaded or stored.
            </p>
          </div>

          {/* Results card */}
          <div>
            <h2 className="text-xs font-mono text-muted uppercase tracking-wider mb-3">
              {result || oathlockResult ? "Custody Report" : "Report"}
            </h2>

            {error ? (
              <div className="bg-red/5 border border-red/20 rounded-lg p-4">
                <div className="text-sm text-red leading-relaxed">{error}</div>
              </div>
            ) : oathlockResult ? (
              <OathlockReport result={oathlockResult} />
            ) : !result ? (
              <div className="h-64 md:h-80 bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg flex items-center justify-center">
                <p className="text-sm text-muted text-center px-6">
                  Paste a trace or load the sample to see a report.
                </p>
              </div>
            ) : result.findingCount === 0 ? (
              <div className="space-y-4">
                <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
                  <div className="flex items-center gap-2 text-sm font-semibold mb-3">
                    <span className="w-2 h-2 rounded-full bg-green" />
                    No repeated-context leak detected
                  </div>
                  <p className="text-xs text-muted leading-relaxed">
                    This does not mean the trace is risk-free — OathLock currently checks repeated
                    context only, and other custody gaps are not yet detected.
                  </p>
                </div>
                <CaveatsBox caveats={result.caveats} />
                <ExportRow
                  copied={copied}
                  onCopy={handleCopyMarkdown}
                  onDownload={handleDownloadJson}
                />
              </div>
            ) : (
              <div className="space-y-4 max-h-[40rem] overflow-y-auto pr-1">
                {result.findings.map((finding, i) => (
                  <FindingCard
                    key={finding.blockId + i}
                    finding={finding}
                    plan={result.preventionPlans[i]}
                    wasteCaveat={result.caveats[1]}
                  />
                ))}
                <CaveatsBox caveats={result.caveats} />
                <ExportRow
                  copied={copied}
                  onCopy={handleCopyMarkdown}
                  onDownload={handleDownloadJson}
                />
              </div>
            )}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}

function OathlockReport({ result }: { result: OathlockClinicResult }) {
  return (
    <div className="space-y-4 max-h-[40rem] overflow-y-auto pr-1">
      <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <span className="text-sm font-semibold">OathLock trace v0</span>
          {result.variant && (
            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono border border-lime/40 bg-lime/5 text-lime uppercase tracking-wider">
              {result.variant}
            </span>
          )}
          <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono border border-[#222] bg-[#0d0d0d] text-muted">
            {result.stepCount} steps
          </span>
          <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono border border-[#222] bg-[#0d0d0d] text-muted">
            {result.findingCount} findings
          </span>
        </div>
        {result.taskSummary && (
          <p className="text-xs text-muted leading-relaxed mb-2">
            <span className="text-white">Task: </span>
            {result.taskSummary}
          </p>
        )}
        <div className="bg-[#111] border border-[#222] rounded-lg p-3 text-xs text-muted leading-relaxed">
          <span className="text-white font-semibold">Missing metadata. </span>
          {result.missingMetadataNote}
        </div>
      </div>

      {result.findingCount === 0 ? (
        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
          <div className="flex items-center gap-2 text-sm font-semibold mb-3">
            <span className="w-2 h-2 rounded-full bg-green" />
            No coding-agent waste findings
          </div>
          <p className="text-xs text-muted leading-relaxed">
            No detector found evidence in this trace. This does not prove the run was clean — only
            that no supported detector fired on the provided fields.
          </p>
        </div>
      ) : (
        result.findings.map((f) => <OathlockFindingCard key={f.type} finding={f} />)
      )}

      <CaveatsBox caveats={result.caveats} />
    </div>
  );
}

function OathlockFindingCard({ finding }: { finding: OathlockClinicFinding }) {
  return (
    <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <span className="text-sm font-semibold">{finding.title}</span>
        <span className="font-mono text-[10px] text-muted">{finding.type}</span>
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono border ${severityClasses(
            finding.severity,
          )}`}
        >
          <span className="w-1 h-1 rounded-full bg-current" />
          {finding.severity}
        </span>
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono border border-[#222] bg-[#0d0d0d] text-muted">
          confidence: {finding.confidence}
        </span>
      </div>
      <p className="text-xs text-muted leading-relaxed mb-3">{finding.summary}</p>
      {finding.evidence.length > 0 && (
        <div className="mb-3">
          <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">Evidence</div>
          <ul className="space-y-1">
            {finding.evidence.map((e, i) => (
              <li key={i} className="text-xs text-muted flex items-start gap-2 leading-relaxed">
                <span className="text-muted shrink-0 mt-0.5">○</span>
                <span>{e}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {finding.affectedFields.length > 0 && (
        <p className="text-[11px] font-mono text-muted mb-3">
          Affected: {finding.affectedFields.join(", ")}
        </p>
      )}
      {finding.preventionPlan.length > 0 && (
        <div className="border-t border-[#1a1a1a] pt-3">
          <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">Prevention</div>
          <ul className="space-y-1">
            {finding.preventionPlan.map((p, i) => (
              <li key={i} className="text-xs text-muted flex items-start gap-2 leading-relaxed">
                <span className="text-lime shrink-0 mt-0.5">›</span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function FindingCard({
  finding,
  plan,
  wasteCaveat,
}: {
  finding: RepeatedContextFinding;
  plan?: PreventionPlan;
  wasteCaveat?: string;
}) {
  return (
    <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <span className="text-sm font-semibold">Repeated-context leak detected</span>
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono border ${severityClasses(
            finding.severity,
          )}`}
        >
          <span className="w-1 h-1 rounded-full bg-current" />
          {finding.severity}
        </span>
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono border border-[#222] bg-[#0d0d0d] text-muted">
          confidence: {finding.confidence}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 mb-4">
        <Stat label="Block id" value={finding.blockId} mono />
        <Stat
          label="Tokens × occurrences"
          value={`${finding.repeatedBlockTokens.toLocaleString()} × ${finding.occurrences}`}
          mono
        />
        <Stat label="Wasted occurrences" value={String(finding.wastedOccurrences)} mono />
        <Stat label="First occurrence" value={finding.firstOccurrenceStep} mono />
        <Stat label="Wasted steps" value={finding.wastedSteps.join(", ") || "—"} mono />
        <Stat
          label="Estimated waste"
          value={`$${finding.estimatedWasteUsd.toFixed(2)}`}
          tone="red"
        />
      </div>

      <p className="text-[11px] text-muted mb-3">{finding.costAssumption}</p>

      {wasteCaveat && (
        <div className="bg-[#111] border border-[#222] rounded-lg p-3 text-xs text-muted leading-relaxed mb-4">
          {wasteCaveat}
        </div>
      )}

      {plan && (
        <div className="border-t border-[#1a1a1a] pt-4">
          <div className="flex items-center gap-2 text-sm font-semibold mb-4">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Prevention plan
          </div>
          <div className="space-y-4 text-sm">
            <PlanField label="What happened" text={plan.whatHappened} />
            <PlanField label="What to stop" text={plan.whatToStop} />
            <PlanField label="What to do instead" text={plan.whatToDoInstead} />
            <PlanField label="Agent policy" text={plan.agentPolicy} />
            <PlanField label="Middleware rule" text={plan.middlewareRule} />
          </div>
          <pre className="mt-4 bg-[#111] border border-[#222] rounded-lg p-3 font-mono text-xs whitespace-pre-wrap text-muted overflow-x-auto">
            {plan.pseudoCodePatch}
          </pre>
          <div className="mt-4 bg-[#111] border border-[#222] rounded-lg p-3 text-xs text-muted leading-relaxed">
            {plan.caveat}
          </div>
        </div>
      )}
    </div>
  );
}

function PlanField({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">{label}</div>
      <p className="text-muted leading-relaxed">{text}</p>
    </div>
  );
}

function CaveatsBox({ caveats }: { caveats: string[] }) {
  return (
    <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
      <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-3">Caveats</div>
      <ul className="space-y-2">
        {caveats.map((c, i) => (
          <li key={i} className="text-xs text-muted flex items-start gap-2 leading-relaxed">
            <span className="text-muted shrink-0 mt-0.5">○</span>
            <span>{c}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ExportRow({
  copied,
  onCopy,
  onDownload,
}: {
  copied: boolean;
  onCopy: () => void;
  onDownload: () => void;
}) {
  return (
    <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
      <div className="flex flex-col sm:flex-row gap-3">
        <button
          onClick={onCopy}
          className="border border-[#333] text-white px-4 py-2.5 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
        >
          {copied ? "Copied!" : "Copy report as Markdown"}
        </button>
        <button
          onClick={onDownload}
          className="border border-[#333] text-white px-4 py-2.5 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
        >
          Download report JSON
        </button>
      </div>
      <p className="mt-4 text-xs text-muted">
        Want help interpreting this result?{" "}
        <a
          href="https://x.com/tysonali989"
          target="_blank"
          rel="noreferrer"
          className="text-lime hover:underline"
        >
          DM @tysonali989 on X
        </a>
      </p>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
  mono,
}: {
  label: string;
  value: string;
  tone?: "red";
  mono?: boolean;
}) {
  const color = tone === "red" ? "text-red" : "text-white";
  return (
    <div className="bg-[#111] border border-[#222] rounded-lg p-3">
      <div className="text-[10px] text-muted mb-1 font-mono">{label}</div>
      <div className={`${mono ? "text-sm font-mono" : "text-base font-bold"} ${color} break-words`}>
        {value}
      </div>
    </div>
  );
}

