"use client";

/**
 * Trace Upload UI — OathLock Phase 1
 *
 * Flow: Upload → Generate Blackbox Report → see Before/After.
 *
 * 1. Pick (or drag in) a .json trace file, or paste raw JSON.
 * 2. Supply userId + projectId (no auth wired yet) and upload to
 *    POST /api/traces/upload — the server validates, stores JSONB, returns meta.
 * 3. Immediately generate a real Blackbox Report from the same trace (no copy
 *    elsewhere), with an optional rule-evaluation toggle that produces an
 *    "After" view and lets you capture rules from recommendations.
 *
 * Validation, size limits, and persistence live server-side; report generation
 * and rule evaluation run client-side via the real shared functions.
 */

import React, { useMemo, useRef, useState } from "react";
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
} from "@/lib/rule-engine";
import type { Trace } from "@/lib/oathlock";
import { normalizeToTrace } from "@/lib/normalize-trace";
import {
  BlackboxReportView,
  ReportDelta,
  deriveAfterReport,
  addressedRecommendationIds,
} from "@/components/BlackboxReportView";
import { computeTraceMetrics, formatTokens, formatUsd, type TraceMetrics } from "@/lib/trace-metrics";
import { recordRun, buildRunRecord } from "@/lib/run-history";

// Keep in sync with MAX_TRACE_BYTES on the server (2 MB).
const MAX_TRACE_BYTES = 2_000_000;

type UploadedTrace = {
  id: string;
  sessionId: string | null;
  taskSummary: string | null;
  projectId: string | null;
  stepCount: number;
  hasTokenUsage: boolean;
  byteSize: number;
  createdAt: string;
};

// ---------------------------------------------------------------------------
// Demo rules used for the Before/After comparison (mirrors /lab).
// ---------------------------------------------------------------------------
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

let idCounter = 0;
function nextId(prefix: string) {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

// ---------------------------------------------------------------------------
// A small, runnable sample so first-time users can try the flow in one click.
// Exercises several detectors: repeated reads, a retry spiral, and missing
// usage metadata.
// ---------------------------------------------------------------------------
const SAMPLE_TRACE = JSON.stringify(
  {
    schema: "oathlock.trace.v0",
    session_id: "ol_sess_demo_001",
    task_summary: "Fix failing build and update config",
    variant: "messy",
    steps: [
      { step: 1, actor: "agent", files_read: ["src/config.ts"], errors: ["build failed"], retries: 1 },
      { step: 2, actor: "agent", files_read: ["src/config.ts"], errors: ["build failed"], retries: 1 },
      { step: 3, actor: "agent", files_read: ["src/config.ts"], errors: ["build failed"], retries: 1 },
      { step: 4, actor: "agent", shell_commands: ["npm run build"] },
    ],
    totals: { steps: 4, failed_commands: 3, retries: 3 },
  },
  null,
  2,
);

// ---------------------------------------------------------------------------
// Instant, client-side structural validation.
//
// Mirrors (loosely) the server's validateAndExtractTraceMeta so the user gets
// immediate feedback as they paste/drop — before any network call. The server
// remains the source of truth; this is purely for fast, trustworthy UX.
// ---------------------------------------------------------------------------
type TraceInspection =
  | { state: "idle" }
  | { state: "invalid"; message: string }
  | {
      state: "valid" | "warning";
      message: string;
      stepCount: number;
      sessionId: string | null;
      hasTokenUsage: boolean;
      sizeBytes: number;
    };

function inspectTraceInput(raw: string): TraceInspection {
  if (!raw.trim()) return { state: "idle" };

  // Size is measured the same way the server does (UTF-8 byte length).
  const sizeBytes = new TextEncoder().encode(raw).length;
  if (sizeBytes > MAX_TRACE_BYTES) {
    return {
      state: "invalid",
      message: `Too large (${(sizeBytes / 1_000_000).toFixed(2)} MB). Limit is ${MAX_TRACE_BYTES / 1_000_000} MB.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { state: "invalid", message: "Not valid JSON yet." };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { state: "invalid", message: "The top level must be a JSON object." };
  }

  const obj = parsed as Record<string, unknown>;
  const steps = obj.steps;
  if (!Array.isArray(steps)) {
    return { state: "invalid", message: "Missing a steps[] array." };
  }
  if (steps.length === 0) {
    return { state: "invalid", message: "steps[] is empty — need at least one step." };
  }

  const sessionId =
    typeof obj.session_id === "string"
      ? obj.session_id
      : typeof obj.sessionId === "string"
        ? obj.sessionId
        : null;

  const hasTokenUsage = steps.some((s) => {
    if (typeof s !== "object" || s === null) return false;
    const step = s as Record<string, unknown>;
    return step.token_usage != null || step.tokenUsage != null;
  });

  // A missing session id is a soft warning: report generation still works
  // (a placeholder id is used), but it's worth flagging.
  if (!sessionId) {
    return {
      state: "warning",
      message: "No session_id — a placeholder will be used.",
      stepCount: steps.length,
      sessionId: null,
      hasTokenUsage,
      sizeBytes,
    };
  }

  return {
    state: "valid",
    message: "Looks like a valid trace.",
    stepCount: steps.length,
    sessionId,
    hasTokenUsage,
    sizeBytes,
  };
}

export default function TraceUploadPage() {
  // --- Upload state --------------------------------------------------------
  const [userId, setUserId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [rawJson, setRawJson] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState<UploadedTrace | null>(null);
  const [error, setError] = useState<string | null>(null);

  // --- Report state --------------------------------------------------------
  const [applyRules, setApplyRules] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [beforeReport, setBeforeReport] = useState<BlackboxReport | null>(null);
  const [afterReport, setAfterReport] = useState<BlackboxReport | null>(null);
  const [matchedDetails, setMatchedDetails] = useState<MatchedRule[]>([]);
  const [capturedRules, setCapturedRules] = useState<Rule[]>([]);
  const [reportError, setReportError] = useState<string | null>(null);
  const [usage, setUsage] = useState<TraceMetrics | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // --- Helpers -------------------------------------------------------------

  // Clears any generated report (e.g. when the trace input changes).
  function resetReport() {
    setBeforeReport(null);
    setAfterReport(null);
    setMatchedDetails([]);
    setCapturedRules([]);
    setReportError(null);
    setUsage(null);
  }

  async function loadFile(file: File) {
    setError(null);
    if (!file.name.endsWith(".json") && file.type !== "application/json") {
      setError("Please choose a .json trace file.");
      return;
    }
    if (file.size > MAX_TRACE_BYTES) {
      setError(`File is too large (${file.size} bytes). Limit is ${MAX_TRACE_BYTES} bytes.`);
      return;
    }
    const text = await file.text();
    setFileName(file.name);
    setRawJson(text);
    // A new trace invalidates any prior upload/report.
    setResult(null);
    resetReport();
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void loadFile(file);
  }

  // One-click sample so new users can see the whole flow immediately.
  function loadSample() {
    setError(null);
    setFileName("sample-trace.json");
    setRawJson(SAMPLE_TRACE);
    setResult(null);
    resetReport();
  }

  // Full reset — ready to upload another trace.
  function uploadAnother() {
    setFileName(null);
    setRawJson("");
    setResult(null);
    setError(null);
    resetReport();
    if (fileInputRef.current) fileInputRef.current.value = "";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleSubmit() {
    setError(null);
    setResult(null);
    resetReport();

    if (!userId.trim()) return setError("userId is required.");
    if (!projectId.trim())
      return setError("projectId is required (Phase 1: traces.project_id is NOT NULL).");
    if (!rawJson.trim()) return setError("Provide a trace — choose a file or paste JSON.");

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return setError("The trace is not valid JSON.");
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/traces/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-user-id": userId.trim() },
        body: JSON.stringify({ trace: parsed, projectId: projectId.trim() }),
      });
      const json = (await res.json()) as
        | { ok: true; trace: UploadedTrace }
        | { error: string; code?: string };

      if (!res.ok || !("ok" in json)) {
        setError(("error" in json && json.error) || `Upload failed (${res.status}).`);
        return;
      }
      setResult(json.trace);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setIsSubmitting(false);
    }
  }

  // Parse + normalize the currently loaded JSON into a Trace (no DB needed).
  // Returns null and sets a report error when the JSON is invalid.
  function getLoadedTrace(): Trace | null {
    if (!rawJson.trim()) {
      setReportError("Provide a trace — choose a file or paste JSON.");
      return null;
    }
    try {
      return normalizeToTrace(JSON.parse(rawJson));
    } catch {
      setReportError("The trace is not valid JSON.");
      return null;
    }
  }

  // Generate the real Blackbox Report (+ optional Before/After via rules).
  // Decoupled from DB upload: works directly from the loaded/pasted trace, so
  // you can test reports without valid Supabase user/project IDs.
  async function generateReport() {
    setReportError(null);
    const trace = getLoadedTrace();
    if (!trace) return;

    setIsGenerating(true);
    try {
      const before = await generateBlackboxReport(trace);
      setBeforeReport(before);

      // Honest token/cost + run characteristics (null where not measurable).
      const metrics = computeTraceMetrics(trace);
      setUsage(metrics);

      let matched: MatchedRule[] = [];
      let after = null;
      if (applyRules) {
        // Pass the report so rule matching is consistent with what it surfaced.
        const evald = evaluateRulesForTraceSync(trace, demoRules, before);
        matched = evald.matchedRules;
        after = deriveAfterReport(before, matched);
        setMatchedDetails(matched);
        setAfterReport(after);
      } else {
        setMatchedDetails([]);
        setAfterReport(null);
      }

      // Record this run for the Improvement view (trends over time).
      const beforeHigh = before.findings.filter((f) => f.severity === "high").length;
      const afterHigh = (after ?? before).findings.filter((f) => f.severity === "high").length;
      recordRun(
        buildRunRecord({
          metrics,
          sessionId: before.traceSessionId,
          taskSummary: trace.taskSummary || "Untitled run",
          findings: before.findings.length,
          highSeverity: beforeHigh,
          rulesApplied: matched.length,
          highSeverityAddressed: Math.max(0, beforeHigh - afterHigh),
        }),
      );

      setTimeout(() => {
        document.getElementById("report-section")?.scrollIntoView({ behavior: "smooth" });
      }, 50);
    } catch (err) {
      // Friendly, specific message; the raw error is still logged for devs.
      console.error("Report generation failed:", err);
      setReportError(
        err instanceof Error
          ? `Could not generate the report: ${err.message}`
          : "Could not generate the report. Check that the trace has a non-empty steps[] array.",
      );
    } finally {
      setIsGenerating(false);
    }
  }

  // Capture a rule from a recommendation or finding (mirrors /lab).
  function createRuleFromItem(item: Recommendation | Finding) {
    const newRule: Rule = {
      id: nextId("captured"),
      title: "title" in item ? `Address: ${item.title}` : "Captured rule",
      leakType: "type" in item ? item.type : "custom",
      severity: "severity" in item ? item.severity : "medium",
      cause: "summary" in item ? item.summary : "Derived from recommendation",
      fixNow: "Apply the recommended action from the report.",
      promptFix: "Incorporate the lesson into the agent prompt.",
      policyRule: "Add a check that prevents this pattern.",
      evidenceNeeded: [],
      limitations: ["Captured manually from upload report"],
      evidenceLevel: "Observed",
      sourceReportIds: result ? [result.id] : [],
      createdAt: new Date().toISOString(),
    };
    setCapturedRules((prev) => [...prev, newRule]);
  }

  // Recommendations already covered by a matched rule (for the Before view).
  const addressedRecIds = beforeReport
    ? addressedRecommendationIds(beforeReport, matchedDetails)
    : undefined;

  // Live structural validation of whatever is currently in the editor.
  const inspection = useMemo(() => inspectTraceInput(rawJson), [rawJson]);
  const canGenerate = inspection.state === "valid" || inspection.state === "warning";

  // --- UI ------------------------------------------------------------------
  return (
    <main className="min-h-screen bg-[#0a0a0a] text-[#ededed]">
      <div className="mx-auto max-w-5xl px-6 py-12">
        <h1 className="text-2xl font-semibold tracking-tight">Upload a trace</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-400">
          Drop in a single agent run and OathLock turns it into a Blackbox Report —
          findings, evidence levels, model handoffs, and recommendations. Nothing leaves
          your browser until you generate the report. It takes a few seconds.
        </p>

        {/* ===================== 1. LOAD A TRACE ======================== */}
        <section className="mt-8">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="text-xs uppercase tracking-[1px] text-zinc-500">1. Load a trace</div>
            {/* Low-friction entry point for first-time / semi-technical users. */}
            <button
              onClick={loadSample}
              className="text-xs text-zinc-400 underline-offset-2 hover:text-zinc-200 hover:underline"
            >
              Load a sample
            </button>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={onDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer rounded-xl border border-dashed px-6 py-8 text-center transition-colors ${
              isDragging ? "border-blue-500 bg-blue-500/5" : "border-zinc-700 bg-zinc-900/40 hover:border-zinc-600"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void loadFile(f);
              }}
            />
            <p className="text-sm text-zinc-300">
              {fileName ? (
                <>
                  Loaded <span className="font-medium text-zinc-100">{fileName}</span>
                </>
              ) : (
                <>
                  <span className="font-medium text-zinc-200">Drag a .json trace here</span>, or click to
                  choose a file
                </>
              )}
            </p>
            <p className="mt-1 text-xs text-zinc-500">JSON only · max {MAX_TRACE_BYTES / 1_000_000} MB</p>
          </div>

          {/* What we accept — sets expectations up front. */}
          <p className="mt-2 text-xs leading-relaxed text-zinc-500">
            Works with any JSON run that has a{" "}
            <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-300">steps[]</code> array —
            OathLock traces, or exports from LangSmith, Langfuse, OpenTelemetry, or raw logs.
            snake_case and camelCase are both fine.
          </p>

          <label className="mt-6 block">
            <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">
              Trace JSON {fileName ? "(from file — editable)" : "(or paste here)"}
            </span>
            <textarea
              value={rawJson}
              onChange={(e) => {
                setRawJson(e.target.value);
                if (fileName) setFileName(null);
              }}
              spellCheck={false}
              rows={12}
              placeholder='{ "session_id": "ol_sess_1", "task_summary": "…", "steps": [ … ] }'
              className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs leading-relaxed outline-none focus:border-zinc-600"
            />
          </label>

          {/* Live structural validation — instant, before any network call. */}
          <TraceStatus inspection={inspection} />
        </section>

        {/* ===================== 2. GENERATE REPORT ===================== */}
        {/* Decoupled from DB upload: works as soon as a trace is loaded. */}
        <section className="mt-6">
          <div className="text-xs uppercase tracking-[1px] text-zinc-500 mb-3">
            2. Generate Blackbox Report
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <button
              onClick={() => void generateReport()}
              disabled={isGenerating || !canGenerate}
              title={!canGenerate ? "Load a valid trace first" : undefined}
              className="px-6 py-2.5 rounded-lg bg-[#8f1d2c] hover:bg-[#a52a3a] disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium transition-colors"
            >
              {isGenerating ? "Generating Report…" : "Generate Blackbox Report"}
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
            {(beforeReport || rawJson) && (
              <button
                onClick={uploadAnother}
                className="text-xs px-3 py-1.5 rounded border border-zinc-700 text-zinc-300 hover:border-zinc-500"
              >
                Clear / start over
              </button>
            )}
          </div>
          {/* Sets expectations for the next step. */}
          <p className="mt-2 text-xs text-zinc-500">
            {canGenerate
              ? "Runs in your browser — no upload required. You can save the trace to your project afterward."
              : "Load a valid trace above to enable report generation."}
          </p>
          {reportError && (
            <div className="mt-3 rounded border border-red-900 bg-red-950/40 p-3 text-sm text-red-400">
              <strong>Error:</strong> {reportError}
            </div>
          )}
        </section>

        {/* ========================== REPORT ======================== */}
        <section id="report-section" className="mt-8">
          {beforeReport && (
            <div className="space-y-6">
              {/* Honest token & cost panel — shows real numbers or says why not. */}
              {usage && <UsagePanel usage={usage} />}

              {/* Delta first when rules applied: the change is the headline. */}
              {afterReport && <ReportDelta before={beforeReport} after={afterReport} />}

              {afterReport ? (
                // Before/After: two columns, change-annotated.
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
                // Single report when rules are off.
                <BlackboxReportView
                  report={beforeReport}
                  label="Blackbox Report"
                  onCreateRule={createRuleFromItem}
                />
              )}

              {/* Rules triggered (real evaluation) + manually captured rules. */}
              {(matchedDetails.length > 0 || capturedRules.length > 0) && (
                <div>
                  <div className="mb-3 text-[11px] font-semibold uppercase tracking-[1px] text-zinc-500">
                    Rules triggered &amp; captured
                  </div>
                  <div className="space-y-2">
                    {matchedDetails.map((md, idx) => (
                      <div key={md.rule.id + idx} className="rounded-lg border border-[#222] border-l-2 border-l-emerald-500/50 bg-[#111] p-4 text-sm">
                        <div className="font-medium text-zinc-100">{md.rule.title}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                          {md.rule.leakType} · {md.rule.severity} · {md.signalStrength} signal
                        </div>
                        <div className="mt-1 text-xs text-emerald-400">Why it matched: {md.reason}</div>
                      </div>
                    ))}
                    {capturedRules.map((rule, idx) => (
                      <div key={rule.id + idx} className="rounded-lg border border-[#222] border-l-2 border-l-amber-500/50 bg-[#111] p-4 text-sm">
                        <div className="font-medium text-zinc-100">
                          {rule.title} <span className="text-[11px] text-amber-400">(captured)</span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                          {rule.leakType} · {rule.severity}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* ============== 3. OPTIONAL: PERSIST TO DATABASE ============== */}
        <section className="mt-10 border-t border-[#222] pt-8">
          <div className="text-xs uppercase tracking-[1px] text-zinc-500 mb-3">
            3. Save to database (optional)
          </div>
          <p className="text-xs text-zinc-500 mb-4 max-w-prose">
            Persist the loaded trace via{" "}
            <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">POST /api/traces/upload</code>.
            Requires a <span className="text-zinc-300">userId</span> and{" "}
            <span className="text-zinc-300">projectId</span> that already exist in Supabase
            (they are foreign keys). Report generation above does not need this.
          </p>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">User ID</span>
              <input
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder="uuid of the owning user"
                className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-zinc-600"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">Project ID</span>
              <input
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                placeholder="uuid of the project"
                className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-zinc-600"
              />
            </label>
          </div>

          <div className="mt-4 flex items-center gap-3">
            <button
              onClick={() => void handleSubmit()}
              disabled={isSubmitting || !rawJson.trim()}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? "Uploading…" : "Upload trace to database"}
            </button>
          </div>

          {error && (
            <div className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
              {error}
            </div>
          )}

          {result && (
            <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-4">
              <p className="text-sm font-medium text-emerald-300">Trace saved</p>
              <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
                <Detail label="Trace ID" value={result.id} mono />
                <Detail label="Session ID" value={result.sessionId ?? "—"} mono />
                <Detail label="Task" value={result.taskSummary ?? "—"} />
                <Detail label="Steps" value={String(result.stepCount)} />
                <Detail label="Token usage present" value={result.hasTokenUsage ? "yes" : "no"} />
                <Detail label="Size" value={`${result.byteSize} bytes`} />
              </dl>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

/**
 * Honest token & cost panel.
 *
 * Reports only what the trace actually contains. When usage/cost metadata is
 * absent, it says so plainly (and points at the fix) rather than showing 0 or
 * an "unknown" that looks like a bug.
 */
function UsagePanel({ usage }: { usage: TraceMetrics }) {
  const retryPct = Math.round(usage.retryRate * 100);
  return (
    <div className="rounded-xl border border-[#222] bg-[#111] p-4">
      <div className="mb-3 text-[11px] font-semibold uppercase tracking-[1px] text-zinc-500">
        Token &amp; cost
      </div>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-[#222] bg-[#222] sm:grid-cols-4">
        <UsageStat label="Total tokens" value={usage.hasTokenUsage ? formatTokens(usage.totalTokens) : "—"} />
        <UsageStat label="Recorded cost" value={usage.hasCostData ? formatUsd(usage.costUsd) : "—"} />
        <UsageStat label="Failed steps" value={`${usage.failedSteps}/${usage.stepCount}`} />
        <UsageStat label="Retry rate" value={`${retryPct}%`} />
      </div>

      {usage.usageCompleteness === "partial" && (
        <p className="mt-3 text-xs leading-relaxed text-amber-300/80">
          Token metadata is partial: {Math.round(usage.tokenCoverage * 100)}% of steps include usage
          and {Math.round(usage.costCoverage * 100)}% include cost. Totals shown are recorded totals,
          but per-step attribution and waste calculations may be incomplete.
        </p>
      )}

      {/* Be explicit about why cost/token numbers may be missing. */}
      {(!usage.hasTokenUsage || !usage.hasCostData) && (
        <p className="mt-3 text-xs leading-relaxed text-amber-300/80">
          {!usage.hasTokenUsage && !usage.hasCostData
            ? "No token or cost metadata in this trace — cost waste can't be measured. "
            : !usage.hasTokenUsage
              ? "No token usage recorded — token totals can't be measured. "
              : "No cost field recorded — cost can't be measured. "}
          <span className="text-zinc-500">
            Add{" "}
            <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-300">token_usage</code> /{" "}
            <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-300">estimated_cost_usd</code>{" "}
            to your steps to unlock this. We never estimate numbers the trace doesn&apos;t contain.
          </span>
        </p>
      )}
    </div>
  );
}

function UsageStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-[#0d0d0d] px-3 py-2.5">
      <div className="text-lg font-semibold tabular-nums text-zinc-100">{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</div>
    </div>
  );
}

/** Small labeled value used in the success panel. */
function Detail({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs uppercase tracking-wide text-zinc-500">{label}</dt>
      <dd className={`truncate text-zinc-200 ${mono ? "font-mono text-xs" : ""}`}>{value}</dd>
    </div>
  );
}

/**
 * Live, inline validation feedback for the trace editor.
 * - idle: nothing (don't nag an empty field)
 * - invalid: amber inline message explaining exactly what's wrong
 * - valid/warning: a calm green/amber summary with a quick at-a-glance preview
 */
function TraceStatus({ inspection }: { inspection: TraceInspection }) {
  if (inspection.state === "idle") return null;

  if (inspection.state === "invalid") {
    return (
      <div className="mt-2 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" aria-hidden />
        {inspection.message}
      </div>
    );
  }

  const ok = inspection.state === "valid";
  const tone = ok
    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
    : "border-amber-500/30 bg-amber-500/10 text-amber-300";
  const dot = ok ? "bg-emerald-400" : "bg-amber-400";

  return (
    <div className={`mt-2 rounded-lg border px-3 py-2 ${tone}`}>
      <div className="flex items-center gap-2 text-xs font-medium">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} aria-hidden />
        {inspection.message}
      </div>
      {/* Quick preview so the user trusts what was parsed. */}
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 pl-3.5 text-[11px] text-zinc-400">
        <span>{inspection.stepCount} step{inspection.stepCount === 1 ? "" : "s"}</span>
        <span>session: {inspection.sessionId ?? "—"}</span>
        <span>token usage: {inspection.hasTokenUsage ? "present" : "none"}</span>
        <span>{(inspection.sizeBytes / 1024).toFixed(1)} KB</span>
      </div>
    </div>
  );
}
