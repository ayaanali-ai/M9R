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

import React, { useRef, useState } from "react";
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

  const fileInputRef = useRef<HTMLInputElement>(null);

  // --- Helpers -------------------------------------------------------------

  // Clears any generated report (e.g. when the trace input changes).
  function resetReport() {
    setBeforeReport(null);
    setAfterReport(null);
    setMatchedDetails([]);
    setCapturedRules([]);
    setReportError(null);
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

      if (applyRules) {
        // Pass the report so rule matching is consistent with what it surfaced.
        const evald = evaluateRulesForTraceSync(trace, demoRules, before);
        setMatchedDetails(evald.matchedRules);
        setAfterReport(deriveAfterReport(before, evald.matchedRules));
      } else {
        setMatchedDetails([]);
        setAfterReport(null);
      }

      setTimeout(() => {
        document.getElementById("report-section")?.scrollIntoView({ behavior: "smooth" });
      }, 50);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : "Failed to generate report.");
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

  // --- UI ------------------------------------------------------------------
  return (
    <main className="min-h-screen bg-[#0a0a0a] text-[#ededed]">
      <div className="mx-auto max-w-5xl px-6 py-12">
        <h1 className="text-2xl font-semibold tracking-tight">Upload a trace</h1>
        <p className="mt-2 text-sm text-zinc-400">
          Send a raw agent trace to{" "}
          <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">POST /api/traces/upload</code>
          , then generate a Blackbox Report with a Before/After comparison.
        </p>

        {/* ===================== 1. LOAD A TRACE ======================== */}
        <section className="mt-8">
          <div className="text-xs uppercase tracking-[1px] text-zinc-500 mb-3">1. Load a trace</div>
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
                <>Drag a .json trace here, or click to choose a file</>
              )}
            </p>
            <p className="mt-1 text-xs text-zinc-500">Max {MAX_TRACE_BYTES / 1_000_000} MB</p>
          </div>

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
              disabled={isGenerating || !rawJson.trim()}
              className="px-6 py-2.5 rounded-lg bg-[#8f1d2c] hover:bg-[#a52a3a] disabled:opacity-50 text-white text-sm font-medium transition-colors"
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

/** Small labeled value used in the success panel. */
function Detail({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs uppercase tracking-wide text-zinc-500">{label}</dt>
      <dd className={`truncate text-zinc-200 ${mono ? "font-mono text-xs" : ""}`}>{value}</dd>
    </div>
  );
}
