"use client";

/**
 * OathLock Lab — Internal Blackbox Testbed
 *
 * A clean, fast, developer-focused testing page inspired by Cursor's minimalism.
 *
 * Goals:
 * - Quickly load a trace (samples or upload)
 * - Generate honest Blackbox Reports
 * - See strong Before vs After when rules are applied
 * - Capture proof easily for documentation / investors
 *
 * This page is intentionally focused and scannable. The Before/After comparison
 * is the hero feature.
 */

import React, { useState } from "react";
import {
  generateBlackboxReport,
  type BlackboxReport,
  type Finding,
  type Recommendation,
} from "@/lib/blackbox-report";
import {
  evaluateRulesForTraceSync,
  type Rule,
  type MatchedRule,
  type RuleApplicationResult,
} from "@/lib/rule-engine";
import type { Trace } from "@/lib/oathlock";
import { normalizeToTrace } from "@/lib/normalize-trace";
import {
  BlackboxReportView,
  ReportDelta,
  deriveAfterReport,
  addressedRecommendationIds,
} from "@/components/BlackboxReportView";

// ---------------------------------------------------------------------------
// Sample traces (loaded from repo root for convenience in dev)
// These are real oathlock.trace.v0 examples.
// ---------------------------------------------------------------------------

// We import raw JSON and normalize to the camelCase Trace shape used by the generators.
import cleanRaw from "../../../oathlock-trace.json";
import messyRaw from "../../../oathlock-trace.messy.json";

// ---------------------------------------------------------------------------
// Demo rules (minimal but valid Rule objects for Phase 1 testing)
// These are used when "Apply rules" is enabled.
// ---------------------------------------------------------------------------

let idCounter = 0;
function nextId(prefix: string) {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

const demoRules: Rule[] = [
  {
    id: "demo-retry-spiral",
    title: "Prevent retry spirals",
    leakType: "retry_spiral",
    severity: "high",
    cause: "Agent repeatedly retries the same failing action without new information.",
    fixNow: "After two failures on the same action, switch to diagnostic mode.",
    promptFix: "Before retrying, state what changed or what you learned.",
    policyRule: "Cap identical retries at 2 and require a diagnosis step.",
    evidenceNeeded: ["Repeated errors on same command", "Retries >= 2"],
    limitations: ["Heuristic; works best with explicit error fields."],
    evidenceLevel: "Observed",
    sourceReportIds: [],
    createdAt: new Date().toISOString(),
  },
  {
    id: "demo-repeated-read",
    title: "Cache repeated file reads",
    leakType: "repeated_file_read",
    severity: "medium",
    cause: "The same file content is re-read multiple times without edits.",
    fixNow: "Read once, cache or summarize, then reuse.",
    promptFix: "Check if you already have the file content before reading again.",
    policyRule: "Warn when a file is read more than once with no edit between.",
    evidenceNeeded: ["Same path appears in files_read multiple times"],
    limitations: ["Does not detect semantic equivalence."],
    evidenceLevel: "Observed",
    sourceReportIds: [],
    createdAt: new Date().toISOString(),
  },
  {
    id: "demo-missing-metadata",
    title: "Require usage metadata",
    leakType: "missing_usage_metadata",
    severity: "medium",
    cause: "Model calls lack token/cost data, making waste analysis impossible.",
    fixNow: "Instrument every provider call to record usage.",
    promptFix: "Never summarize cost unless exact usage fields are present.",
    policyRule: "Block reporting if both token count and cost are null.",
    evidenceNeeded: ["No token_usage on model steps"],
    limitations: ["Only flags absence of data."],
    evidenceLevel: "Observed",
    sourceReportIds: [],
    createdAt: new Date().toISOString(),
  },
];

// ---------------------------------------------------------------------------
// Main Lab Page
// ---------------------------------------------------------------------------

export default function OathLockLabPage() {
  // --- State ---------------------------------------------------------------

  const [selectedTraceId, setSelectedTraceId] = useState<string>("messy");
  const [currentTrace, setCurrentTrace] = useState<Trace | null>(null);
  const [traceMeta, setTraceMeta] = useState<{
    label: string;
    steps: number;
    variant: string;
  } | null>(null);

  const [applyRules, setApplyRules] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);

  const [beforeReport, setBeforeReport] = useState<BlackboxReport | null>(null);
  const [afterReport, setAfterReport] = useState<BlackboxReport | null>(null);
  const [matchedRules, setMatchedRules] = useState<Rule[]>([]);
  const [matchedDetails, setMatchedDetails] = useState<MatchedRule[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Locally "created" rules during this session (via "Create Rule" buttons)
  const [capturedRules, setCapturedRules] = useState<Rule[]>([]);

  // Proof log (persisted to localStorage for easy copy/export)
  const [proofLogs, setProofLogs] = useState<Record<string, unknown>[]>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("oathlock-proof-logs");
      return saved ? JSON.parse(saved) : [];
    }
    return [];
  });

  // --- Sample trace options ------------------------------------------------

  const sampleOptions = [
    {
      id: "messy",
      label: "Messy Coding Agent",
      description: "Repeated reads + retry spiral + missing metadata",
      load: async () => normalizeToTrace(messyRaw),
    },
    {
      id: "clean",
      label: "Clean Coding Agent",
      description: "Efficient, low waste, good metadata",
      load: async () => normalizeToTrace(cleanRaw),
    },
  ];

  // --- Helpers -------------------------------------------------------------

  function updateProofLogs(logs: Record<string, unknown>[]) {
    setProofLogs(logs);
    if (typeof window !== "undefined") {
      localStorage.setItem("oathlock-proof-logs", JSON.stringify(logs));
    }
  }

  async function loadSample(id: string) {
    const option = sampleOptions.find((o) => o.id === id);
    if (!option) return;

    setSelectedTraceId(id);
    setBeforeReport(null);
    setAfterReport(null);
    setMatchedRules([]);
    setMatchedDetails([]);
    setError(null);

    const trace = await option.load();
    setCurrentTrace(trace);

    // Compute lightweight meta for the selector cards
    setTraceMeta({
      label: option.label,
      steps: trace.steps.length,
      variant: trace.variant || "unknown",
    });
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const raw = JSON.parse(text);
      const trace = normalizeToTrace(raw);

      setSelectedTraceId("custom");
      setCurrentTrace(trace);
      setTraceMeta({
        label: file.name,
        steps: trace.steps.length,
        variant: trace.variant || "custom",
      });

      // Clear previous reports and evaluation state
      setBeforeReport(null);
      setAfterReport(null);
      setMatchedRules([]);
      setMatchedDetails([]);
      setError(null);
    } catch {
      alert("Failed to parse trace file. Make sure it is valid JSON.");
    }

    // Reset the input so the same file can be chosen again
    e.target.value = "";
  }

  // Main generation entry point
  async function generateReport() {
    if (!currentTrace) {
      alert("Please select or upload a trace first.");
      return;
    }

    setError(null);
    setIsGenerating(true);

    try {
      // === REAL: Generate the Blackbox Report from the trace ===
      const before = await generateBlackboxReport(currentTrace);
      setBeforeReport(before);

      let after: BlackboxReport | null = null;

      if (applyRules) {
        // === REAL: Evaluate rules against the trace using actual logic ===
        // Pass the generated report so rules match what the report actually
        // surfaced (findings/signals/recommendations), not just re-derived
        // trace signals. This keeps rule triggering consistent with the report.
        const result: RuleApplicationResult = evaluateRulesForTraceSync(
          currentTrace,
          demoRules,
          before
        );

        // Store both the rules and the full details (incl. real reasons)
        const matched = result.matchedRules.map((m) => m.rule);
        setMatchedRules(matched);
        setMatchedDetails(result.matchedRules);

        // Build After view driven by the *real* evaluation results
        after = deriveAfterReport(before, result.matchedRules);
        setAfterReport(after);
      } else {
        setMatchedRules([]);
        setMatchedDetails([]);
        setAfterReport(null);
      }

      // Scroll the user down to the report area
      setTimeout(() => {
        document.getElementById("report-section")?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }, 50);
    } catch (err: unknown) {
      console.error(err);
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      alert("Error generating report: " + message);
    } finally {
      setIsGenerating(false);
    }
  }

  // One-click "Create Rule" from a recommendation or finding
  function createRuleFromItem(item: Recommendation | Finding) {
    const newRule: Rule = {
      id: nextId("captured"),
      title: "rule" in item ? item.title : `Address: ${item.title}`,
      leakType: "type" in item ? item.type : "custom",
      severity: "severity" in item ? item.severity : "medium",
      cause: "summary" in item ? item.summary : "Derived from test run",
      fixNow: "Apply the recommended action from the report.",
      promptFix: "Incorporate the lesson into the agent prompt.",
      policyRule: "Add a check that prevents this pattern.",
      evidenceNeeded: [],
      limitations: ["Captured manually in lab"],
      evidenceLevel: "Observed",
      sourceReportIds: beforeReport ? [beforeReport.id] : [],
      createdAt: new Date().toISOString(),
    };

    setCapturedRules((prev) => [...prev, newRule]);
  }

  // --- Proof Logging -------------------------------------------------------

  function saveProofLog() {
    if (!beforeReport) return;

    const beforeStats = getSimpleStats(beforeReport);
    const afterStats = afterReport ? getSimpleStats(afterReport) : null;

    const entry: Record<string, unknown> = {
      id: nextId("proof"),
      timestamp: new Date().toISOString(),
      trace: traceMeta?.label || currentTrace?.sessionId,
      before: beforeStats,
      after: afterStats,
      improvements: "", // user can fill later or we can enhance
      notes: "",
      matchedRuleCount: matchedRules.length,
    };

    // For now we just prefill a basic note
    const improvedFindings =
      beforeReport.findings.length -
      (afterReport?.findings.length ?? beforeReport.findings.length);

    entry.improvements = `Reduced findings by ${improvedFindings}. ${
      matchedRules.length
    } rule(s) matched.`;

    const newLogs = [entry, ...proofLogs];
    updateProofLogs(newLogs);

    alert("Proof entry saved to local log. You can edit notes and export below.");
  }

  function getSimpleStats(report: BlackboxReport) {
    return {
      findings: report.findings.length,
      highSeverity: report.findings.filter((f) => f.severity === "high").length,
      recommendations: report.recommendations.length,
      handoffs: report.modelHandoffs.length,
      signals: report.securitySignals.length,
    };
  }

  function exportProofs() {
    const blob = new Blob([JSON.stringify(proofLogs, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "oathlock-proof-logs.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  function copyLatestAsMarkdown() {
    if (proofLogs.length === 0) return;
    const log = proofLogs[0];

    const before = log.before as Record<string, unknown>;
    const after = log.after as Record<string, unknown> | null;

    const md = `# OathLock Proof — ${log.trace}

**Timestamp:** ${new Date(String(log.timestamp)).toLocaleString()}

## Before
- Findings: ${before.findings} (high: ${before.highSeverity})
- Recommendations: ${before.recommendations}
- Model Handoffs: ${before.handoffs}
- Security Signals: ${before.signals}

## After
${
  after
    ? `- Findings: ${after.findings} (high: ${after.highSeverity})
- Recommendations: ${after.recommendations}`
    : "_Rules not applied_"
}

**Matched Rules:** ${log.matchedRuleCount}

**Improvements noted:** ${log.improvements || "(none recorded)"}

**Notes:** ${log.notes || "(add your observations)"}
`;

    navigator.clipboard.writeText(md).then(() => {
      alert("Copied Markdown to clipboard. Great for docs or investor updates.");
    });
  }

  // Recommendations already addressed by a matched rule (for the Before view).
  const addressedRecIds = beforeReport
    ? addressedRecommendationIds(beforeReport, matchedDetails)
    : undefined;

  // --- UI ------------------------------------------------------------------

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-[#ededed] font-sans">
      {/* Top bar */}
      <div className="border-b border-[#222] bg-[#0d0d0d]">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
          <div>
            <div className="text-sm font-semibold tracking-tight">OathLock Lab</div>
            <div className="text-[10px] text-muted -mt-0.5">
              Phase 1 • Internal Blackbox Testing
            </div>
          </div>
          <div className="text-xs text-muted">
            Fast iteration • Honest evidence • Proof capture
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-6 py-8">
        <div className="mb-8">
          <h1 className="text-3xl font-semibold tracking-tighter">
            Blackbox Report Testbed
          </h1>
          <p className="text-muted mt-1 max-w-prose">
            Load a trace, generate a report, apply rules, and capture clear
            before/after proof. Designed to be fast to use and easy to present.
          </p>
        </div>

        {/* 1. Trace Selector */}
        <section className="mb-8">
          <div className="text-xs uppercase tracking-[1px] text-muted mb-3">
            1. TRACE SELECTOR
          </div>

          <div className="flex flex-wrap gap-3 mb-4">
            {sampleOptions.map((opt) => (
              <button
                key={opt.id}
                onClick={() => loadSample(opt.id)}
                className={`px-4 py-3 text-left rounded-xl border transition-colors ${
                  selectedTraceId === opt.id
                    ? "border-[#8f1d2c] bg-[#1a1a1a]"
                    : "border-[#222] hover:border-[#333] bg-[#111]"
                }`}
              >
                <div className="font-medium">{opt.label}</div>
                <div className="text-xs text-muted mt-0.5">{opt.description}</div>
              </button>
            ))}

            <label className="px-4 py-3 rounded-xl border border-[#222] hover:border-[#333] bg-[#111] cursor-pointer text-sm flex items-center">
              Upload custom JSON
              <input
                type="file"
                accept="application/json"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
          </div>

          {traceMeta && (
            <div className="text-xs text-muted">
              Loaded: <span className="text-foreground">{traceMeta.label}</span> •{" "}
              {traceMeta.steps} steps • variant: {traceMeta.variant}
            </div>
          )}
        </section>

        {/* 2. Run Controls */}
        <section className="mb-10">
          <div className="text-xs uppercase tracking-[1px] text-muted mb-3">
            2. RUN CONTROLS
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <button
              onClick={generateReport}
              disabled={!currentTrace || isGenerating}
              className="px-8 py-3 rounded-xl bg-[#8f1d2c] hover:bg-[#a52a3a] disabled:opacity-50 text-white font-medium transition-colors text-sm"
            >
              {isGenerating ? "Generating Report..." : "Generate Blackbox Report"}
            </button>

            <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
              <input
                type="checkbox"
                checked={applyRules}
                onChange={(e) => setApplyRules(e.target.checked)}
                className="accent-[#8f1d2c]"
              />
              Apply rules for Before / After comparison
            </label>

            {(beforeReport || afterReport) && (
              <button
                onClick={() => {
                  setBeforeReport(null);
                  setAfterReport(null);
                  setMatchedRules([]);
                  setMatchedDetails([]);
                  setError(null);
                }}
                className="text-xs px-4 py-2 border border-[#333] rounded hover:bg-[#111]"
              >
                Clear Results
              </button>
            )}
          </div>

          <div className="text-[10px] text-muted mt-2">
            When enabled, the page will run real rule evaluation (via evaluateRulesForTraceSync)
            and derive the After view from the actual BlackboxReport + matched rules.
          </div>

          {/* Error state */}
          {error && (
            <div className="mt-3 rounded border border-red-900 bg-red-950/40 p-3 text-sm text-red-400">
              <strong>Error:</strong> {error}
            </div>
          )}
        </section>

        {/* 3 + 4 + 5. Reports + Strong Before/After + Rules */}
        <section id="report-section">
          {!beforeReport && (
            <div className="text-muted text-sm py-12 text-center border border-dashed border-[#222] rounded-xl">
              Select a trace and click <span className="font-medium text-foreground">Generate Blackbox Report</span> to begin.
            </div>
          )}

          {beforeReport && (
            <div className="space-y-10">
              {/* Prominent Before / After Comparison */}
              <div className="space-y-4">
                <div className="flex items-baseline justify-between">
                  <div className="text-xl font-semibold tracking-tight">
                    {afterReport ? "Impact when rules are applied" : "Blackbox Report"}
                  </div>
                  {afterReport && matchedDetails.length > 0 && (
                    <div className="text-xs text-emerald-400">
                      {matchedDetails.length} rule(s) matched via real evaluation
                    </div>
                  )}
                </div>

                {/* Delta first — the change is the headline. */}
                {afterReport && <ReportDelta before={beforeReport} after={afterReport} />}

                {afterReport ? (
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <BlackboxReportView
                      report={beforeReport}
                      label="Before — baseline"
                      addressedRecIds={addressedRecIds}
                      compact
                    />
                    <BlackboxReportView report={afterReport} label="After — rules applied" compact />
                  </div>
                ) : (
                  <BlackboxReportView
                    report={beforeReport}
                    label="Blackbox Report"
                    onCreateRule={createRuleFromItem}
                  />
                )}
              </div>

              {/* 5. Rules Applied */}
              {(matchedDetails.length > 0 || matchedRules.length > 0 || capturedRules.length > 0) && (
                <div>
                  <div className="text-xs uppercase tracking-[1px] text-muted mb-3">
                    RULES TRIGGERED / CAPTURED (from real evaluation)
                  </div>
                  <div className="space-y-3">
                    {/* Real evaluated matches with reasons */}
                    {matchedDetails.length > 0 &&
                      matchedDetails.map((md, idx) => (
                        <div
                          key={md.rule.id + idx}
                          className="border border-[#222] bg-[#111] rounded-lg p-4 text-sm"
                        >
                          <div className="font-medium">{md.rule.title}</div>
                          <div className="text-muted text-xs">
                            leakType: {md.rule.leakType} • severity: {md.rule.severity} • signal: {md.signalStrength}
                          </div>
                          <div className="text-emerald-400 text-xs mt-1">Evaluation reason: {md.reason}</div>
                          <div className="text-muted mt-1 text-xs">{md.rule.cause}</div>
                        </div>
                      ))}

                    {/* Fallback to matchedRules if no details (should not normally happen) */}
                    {matchedDetails.length === 0 &&
                      matchedRules.map((rule, idx) => (
                        <div
                          key={rule.id + idx}
                          className="border border-[#222] bg-[#111] rounded-lg p-4 text-sm"
                        >
                          <div className="font-medium">{rule.title}</div>
                          <div className="text-muted text-xs">
                            leakType: {rule.leakType} • severity: {rule.severity}
                          </div>
                          <div className="text-muted mt-1 text-xs">{rule.cause}</div>
                        </div>
                      ))}

                    {/* Manually captured rules from "Create Rule" buttons */}
                    {capturedRules.map((rule, idx) => (
                      <div
                        key={rule.id + idx}
                        className="border border-amber-500/30 bg-[#111] rounded-lg p-4 text-sm"
                      >
                        <div className="font-medium">{rule.title} <span className="text-amber-400 text-xs">(captured)</span></div>
                        <div className="text-muted text-xs">
                          leakType: {rule.leakType} • severity: {rule.severity}
                        </div>
                        <div className="text-muted mt-1 text-xs">{rule.cause}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 6. Proof Logging */}
              <div className="border-t border-[#222] pt-8">
                <div className="text-xs uppercase tracking-[1px] text-muted mb-3">
                  6. PROOF LOGGING
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="border border-[#222] bg-[#111] rounded-xl p-5">
                    <div className="font-medium mb-3">Log this run</div>

                    <div className="space-y-3 text-sm">
                      <button
                        onClick={saveProofLog}
                        disabled={!beforeReport}
                        className="w-full py-2.5 border border-[#8f1d2c] hover:bg-[#8f1d2c]/10 rounded text-sm font-medium disabled:opacity-50"
                      >
                        Save Proof Entry (localStorage)
                      </button>

                      <div className="flex gap-2">
                        <button
                          onClick={copyLatestAsMarkdown}
                          disabled={proofLogs.length === 0}
                          className="flex-1 py-2 border border-[#333] rounded text-xs hover:bg-[#1a1a1a] disabled:opacity-50"
                        >
                          Copy Latest as Markdown
                        </button>
                        <button
                          onClick={exportProofs}
                          disabled={proofLogs.length === 0}
                          className="flex-1 py-2 border border-[#333] rounded text-xs hover:bg-[#1a1a1a] disabled:opacity-50"
                        >
                          Export All JSON
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="border border-[#222] bg-[#111] rounded-xl p-5 text-sm max-h-[220px] overflow-auto">
                    <div className="font-medium mb-2">
                      Saved Proofs ({proofLogs.length})
                    </div>
                    {proofLogs.length === 0 && (
                      <div className="text-muted">No logs yet. Run a test and save one.</div>
                    )}
                    {proofLogs.map((log, i) => (
                      <div key={i} className="mb-3 text-xs border-l-2 border-[#333] pl-3">
                        <div className="font-mono text-[10px] text-muted">
                          {new Date(String(log.timestamp)).toLocaleTimeString()}
                        </div>
                        <div>{String(log.trace)}</div>
                        <div className="text-muted">
                          {String(log.improvements)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      <div className="h-16" />
    </div>
  );
}
