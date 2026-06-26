"use client";

/**
 * Trace Upload — OathLock
 * ----------------------------------------------------------------------------
 * The front door of the product: drop in a single agent run and get a Blackbox
 * Report. The whole experience is designed to feel fast and trustworthy —
 * everything is validated in the browser before anything is sent anywhere.
 *
 * Flow:
 *   1. Load a trace — drag-and-drop a .json file, or paste raw JSON.
 *   2. Instant client-side validation (JSON, size limit, structure) with a
 *      live metadata preview so the user trusts what was parsed.
 *   3. Generate Blackbox Report — hands the trace to /report/uploaded
 *      (pre-loaded via sessionStorage) where the real report renders.
 *
 * Persisting to the database (Supabase) is a developer/API concern that needs
 * real user/project UUIDs, so it lives in a collapsed "Developer" disclosure at
 * the bottom — out of the main product path, but still available.
 */

import React, { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { stagePendingTrace } from "@/lib/trace-handoff";
import { normalizeToTrace } from "@/lib/normalize-trace";
import { computeTraceMetrics, formatTokens, formatUsd } from "@/lib/trace-metrics";
import BackLink from "@/components/product/BackLink";

// Keep in sync with MAX_TRACE_BYTES on the server (2 MB).
const MAX_TRACE_BYTES = 2_000_000;
const MAX_MB = MAX_TRACE_BYTES / 1_000_000;

// A small, runnable sample so first-time users can try the flow in one click.
// Exercises several detectors: repeated reads, a retry spiral, missing usage.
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
// Mirrors (loosely) the server's validation so the user gets immediate
// feedback as they paste/drop — before any network call. The server stays the
// source of truth; this is purely for fast, trustworthy UX.
// ---------------------------------------------------------------------------
type Inspection =
  | { state: "idle" }
  | { state: "invalid"; message: string }
  | {
      state: "valid" | "warning";
      message: string;
      stepCount: number;
      sessionId: string | null;
      taskSummary: string | null;
      hasTokenUsage: boolean;
      sizeBytes: number;
      // Real metrics from the same pipeline the report uses, so the preview's
      // numbers exactly match what the user will see next.
      totalTokens: number | null;
      /** Best-available cost (recorded or model-estimated), null when neither. */
      costUsd: number | null;
      /** True when costUsd is a model-pricing estimate, not a recorded value. */
      costIsEstimated: boolean;
    };

function inspectTraceInput(raw: string): Inspection {
  if (!raw.trim()) return { state: "idle" };

  // Size is measured the same way the server does (UTF-8 byte length).
  const sizeBytes = new TextEncoder().encode(raw).length;
  if (sizeBytes > MAX_TRACE_BYTES) {
    return {
      state: "invalid",
      message: `Too large (${(sizeBytes / 1_000_000).toFixed(2)} MB). The limit is ${MAX_MB} MB.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { state: "invalid", message: "This isn't valid JSON yet — check for a stray comma or quote." };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { state: "invalid", message: "The top level must be a JSON object, not an array or value." };
  }

  const obj = parsed as Record<string, unknown>;
  const steps = obj.steps;
  if (!Array.isArray(steps)) {
    return { state: "invalid", message: "Couldn't find a steps[] array — that's the one field we need." };
  }
  if (steps.length === 0) {
    return { state: "invalid", message: "steps[] is empty — a trace needs at least one step." };
  }

  const sessionId =
    typeof obj.session_id === "string"
      ? obj.session_id
      : typeof obj.sessionId === "string"
        ? obj.sessionId
        : null;
  const taskSummary =
    typeof obj.task_summary === "string"
      ? obj.task_summary
      : typeof obj.taskSummary === "string"
        ? obj.taskSummary
        : null;

  // Run the real metrics pipeline so the preview shows the same token totals
  // and (recorded or estimated) cost the report will. Defensive try/catch:
  // validation must never crash on an odd-but-parseable shape.
  let totalTokens: number | null = null;
  let costUsd: number | null = null;
  let costIsEstimated = false;
  let hasTokenUsage = false;
  try {
    const metrics = computeTraceMetrics(normalizeToTrace(parsed));
    hasTokenUsage = metrics.hasTokenUsage;
    totalTokens = metrics.totalTokens;
    costUsd = metrics.effectiveCostUsd;
    costIsEstimated = metrics.costIsEstimated;
  } catch {
    // Fall back to a cheap structural check for token presence.
    hasTokenUsage = steps.some((s) => {
      if (typeof s !== "object" || s === null) return false;
      const step = s as Record<string, unknown>;
      return step.token_usage != null || step.tokenUsage != null;
    });
  }

  // A missing session id is a soft warning: report generation still works
  // (a placeholder id is used), but it's worth flagging.
  const base = {
    stepCount: steps.length,
    sessionId,
    taskSummary,
    hasTokenUsage,
    sizeBytes,
    totalTokens,
    costUsd,
    costIsEstimated,
  };
  if (!sessionId) {
    return { state: "warning", message: "Valid — but no session_id, so a placeholder will be used.", ...base };
  }
  return { state: "valid", message: "Looks like a valid trace.", ...base };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(2)} MB`;
}

type InputMode = "file" | "paste";

export default function TraceUploadPage() {
  const router = useRouter();

  const [mode, setMode] = useState<InputMode>("file");
  const [fileName, setFileName] = useState<string | null>(null);
  const [rawJson, setRawJson] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Live structural validation of whatever is currently loaded.
  const inspection = useMemo(() => inspectTraceInput(rawJson), [rawJson]);
  const canGenerate = inspection.state === "valid" || inspection.state === "warning";

  // --- Loading a trace -----------------------------------------------------

  async function loadFile(file: File) {
    setFileError(null);
    if (!file.name.endsWith(".json") && file.type !== "application/json") {
      setFileError("That's not a .json file. Export your trace as JSON and try again.");
      return;
    }
    if (file.size > MAX_TRACE_BYTES) {
      setFileError(`That file is ${formatBytes(file.size)} — over the ${MAX_MB} MB limit.`);
      return;
    }
    const text = await file.text();
    setFileName(file.name);
    setRawJson(text);
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void loadFile(file);
  }

  function loadSample() {
    setFileError(null);
    setMode("paste");
    setFileName("sample-trace.json");
    setRawJson(SAMPLE_TRACE);
  }

  function clearAll() {
    setFileName(null);
    setRawJson("");
    setFileError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  // --- Next step: hand the trace to the report page ------------------------

  function generateReport() {
    if (!canGenerate) return;
    setIsGenerating(true);
    // Stage the trace and navigate. The report page picks it up "pre-loaded".
    stagePendingTrace(rawJson, fileName);
    router.push("/report/uploaded");
  }

  // --- UI ------------------------------------------------------------------

  return (
    <main className="min-h-screen bg-[#0a0a0a] text-[#ededed]">
      <div className="mx-auto max-w-3xl px-6 py-14">
        {/* ---- Back navigation — keeps the focused upload screen connected
            to the rest of the workspace. ---------------------------------- */}
        <BackLink href="/dashboard" label="Back to dashboard" className="mb-7" />

        {/* ---- Header ---------------------------------------------------- */}
        <div className="text-[11px] font-medium uppercase tracking-[1.5px] text-zinc-600">
          OathLock
        </div>
        <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-tight">
          Upload a trace
        </h1>
        <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-zinc-400">
          Drop in a single agent run and OathLock turns it into a Blackbox Report — findings,
          evidence levels, model handoffs, and recommendations. It&apos;s validated right here in
          your browser; nothing is sent until you generate the report.
        </p>

        {/* ---- Upload card ----------------------------------------------- */}
        <section className="mt-8 rounded-2xl border border-white/[0.07] bg-[#0f0f10] p-5 shadow-[0_1px_0_0_rgba(255,255,255,0.02)_inset]">
          {/* Mode toggle: file vs. paste — both are first-class. */}
          <div className="flex items-center justify-between gap-3">
            <div className="inline-flex rounded-lg bg-white/[0.04] p-0.5 text-xs font-medium">
              {(["file", "paste"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  className={`rounded-md px-3 py-1.5 transition-colors ${
                    mode === m ? "bg-white/[0.08] text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
                  }`}
                >
                  {m === "file" ? "Upload file" : "Paste JSON"}
                </button>
              ))}
            </div>
            <button
              onClick={loadSample}
              className="text-xs text-zinc-500 underline-offset-2 transition-colors hover:text-zinc-300 hover:underline"
            >
              Try a sample
            </button>
          </div>

          {/* File mode: drag-and-drop area. */}
          {mode === "file" && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={onDrop}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-6 py-12 text-center outline-none transition-colors ${
                isDragging
                  ? "border-[#b34a58] bg-[#8f1d2c]/[0.08]"
                  : "border-zinc-700/80 bg-black/20 hover:border-zinc-600 focus-visible:border-zinc-500"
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
              <div
                className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
                  isDragging ? "bg-[#8f1d2c]/20 text-[#e98c97]" : "bg-white/[0.04] text-zinc-500"
                }`}
              >
                <svg className="h-5 w-5" viewBox="0 0 20 20" fill="none" aria-hidden>
                  <path d="M10 13V4m0 0L6.5 7.5M10 4l3.5 3.5M4 14v2.5h12V14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              <p className="mt-3 text-sm text-zinc-300">
                {isDragging ? (
                  <span className="font-medium text-zinc-100">Drop to load your trace</span>
                ) : (
                  <>
                    <span className="font-medium text-zinc-100">Drag a .json trace here</span>
                    <span className="text-zinc-500">, or click to browse</span>
                  </>
                )}
              </p>
              <p className="mt-1 text-xs text-zinc-600">JSON only · up to {MAX_MB} MB</p>
            </div>
          )}

          {/* Paste mode: raw JSON textarea. */}
          {mode === "paste" && (
            <textarea
              value={rawJson}
              onChange={(e) => {
                setRawJson(e.target.value);
                setFileName(null);
                setFileError(null);
              }}
              spellCheck={false}
              rows={12}
              placeholder={'{\n  "session_id": "ol_sess_1",\n  "task_summary": "…",\n  "steps": [ … ]\n}'}
              className="mt-4 w-full rounded-xl border border-zinc-800 bg-black/30 px-3.5 py-3 font-mono text-xs leading-relaxed text-zinc-200 outline-none transition-colors placeholder:text-zinc-700 focus:border-zinc-600"
            />
          )}

          {/* Selected-file chip: name + size + a way to clear it. */}
          {fileName && inspection.state !== "idle" && (
            <div className="mt-3 flex items-center gap-2.5 rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2">
              <svg className="h-3.5 w-3.5 shrink-0 text-zinc-500" viewBox="0 0 14 14" fill="none" aria-hidden>
                <path d="M3 1.5h5L11 4.5v8h-8z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
                <path d="M8 1.5v3h3" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
              </svg>
              <span className="min-w-0 flex-1 truncate text-xs text-zinc-300">{fileName}</span>
              {inspection.state !== "invalid" && (
                <span className="shrink-0 font-mono text-[11px] text-zinc-600">
                  {formatBytes(inspection.sizeBytes)}
                </span>
              )}
              <button
                onClick={clearAll}
                className="shrink-0 text-zinc-600 transition-colors hover:text-zinc-300"
                aria-label="Remove file"
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 14 14" fill="none" aria-hidden>
                  <path d="m4 4 6 6M10 4l-6 6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                </svg>
              </button>
            </div>
          )}

          {/* File-load errors (wrong type / too big) — specific and actionable. */}
          {fileError && (
            <div className="product-error mt-3" role="alert">
              <span className="product-error-mark" aria-hidden />
              <div className="text-xs text-red-200/90">{fileError}</div>
            </div>
          )}

          {/* Live structural validation + metadata preview. */}
          <ValidationStatus inspection={inspection} />

          {/* What we accept — sets expectations without cluttering. */}
          <p className="mt-3 text-xs leading-relaxed text-zinc-600">
            Works with any JSON run that has a{" "}
            <code className="rounded bg-white/[0.05] px-1 py-0.5 text-zinc-400">steps[]</code> array —
            OathLock traces or exports from LangSmith, Langfuse, or OpenTelemetry. snake_case and
            camelCase both work.
          </p>
        </section>

        {/* ---- Primary action: the one clear next step ------------------- */}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            onClick={generateReport}
            disabled={!canGenerate || isGenerating}
            title={!canGenerate ? "Load a valid trace first" : undefined}
            className="inline-flex items-center gap-2 rounded-lg bg-[#8f1d2c] px-5 py-2.5 text-sm font-semibold text-white transition-all hover:bg-[#a62b3b] disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.98]"
          >
            {isGenerating ? (
              <>
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                Opening report…
              </>
            ) : (
              <>
                Generate Blackbox Report
                <svg className="h-3.5 w-3.5" viewBox="0 0 14 14" fill="none" aria-hidden>
                  <path d="M3 7h8m0 0L7.5 3.5M11 7l-3.5 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </>
            )}
          </button>
          {rawJson && (
            <button
              onClick={clearAll}
              className="text-xs text-zinc-500 transition-colors hover:text-zinc-300"
            >
              Clear
            </button>
          )}
        </div>
        <p className="mt-2.5 text-xs text-zinc-600">
          {canGenerate
            ? "Runs in your browser — no account or upload required."
            : "Load a valid trace above to continue."}
        </p>

        {/* ---- Developer / API persistence (collapsed, out of the way) --- */}
        <DeveloperPanel rawJson={rawJson} canUse={canGenerate} />
      </div>
    </main>
  );
}

/**
 * Live, inline validation feedback for the loaded trace.
 * - idle: nothing (don't nag an empty field)
 * - invalid: a calm amber message explaining exactly what's wrong
 * - valid/warning: a green/amber summary with an at-a-glance metadata preview
 */
function ValidationStatus({ inspection }: { inspection: Inspection }) {
  if (inspection.state === "idle") return null;

  if (inspection.state === "invalid") {
    return (
      <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2.5 text-xs text-amber-200/90">
        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" aria-hidden />
        {inspection.message}
      </div>
    );
  }

  const ok = inspection.state === "valid";
  const tone = ok
    ? "border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-300"
    : "border-amber-500/25 bg-amber-500/[0.06] text-amber-200";
  const dot = ok ? "bg-emerald-400" : "bg-amber-400";

  return (
    <div className={`mt-3 rounded-lg border px-3 py-2.5 ${tone}`}>
      <div className="flex items-center gap-2 text-xs font-medium">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} aria-hidden />
        {inspection.message}
      </div>
      {/* Metadata preview so the user trusts exactly what was parsed. These
          numbers come from the same pipeline the report uses. */}
      <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 pl-3.5 sm:grid-cols-4">
        <PreviewStat label="Steps" value={String(inspection.stepCount)} />
        <PreviewStat label="Session" value={inspection.sessionId ?? "—"} mono />
        <PreviewStat
          label="Tokens"
          value={inspection.hasTokenUsage ? formatTokens(inspection.totalTokens) : "not recorded"}
        />
        <PreviewStat
          // Honest about provenance: estimated cost is labelled as such.
          label={inspection.costIsEstimated ? "Est. cost" : "Cost"}
          value={inspection.costUsd != null ? formatUsd(inspection.costUsd) : "—"}
        />
      </dl>
    </div>
  );
}

function PreviewStat({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] uppercase tracking-wide text-zinc-500/80">{label}</dt>
      <dd className={`truncate text-zinc-300 ${mono ? "font-mono text-[11px]" : "text-xs"}`}>{value}</dd>
    </div>
  );
}

/**
 * Developer panel — persist the trace to Supabase via POST /api/traces/upload.
 *
 * This is an API/integration concern (it needs real user + project UUIDs that
 * are foreign keys), so it's tucked into a collapsed disclosure to keep it out
 * of the core product flow while remaining available for those who need it.
 */
function DeveloperPanel({ rawJson, canUse }: { rawJson: string; canUse: boolean }) {
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    id: string;
    sessionId: string | null;
    taskSummary: string | null;
    stepCount: number;
    hasTokenUsage: boolean;
    byteSize: number;
  } | null>(null);

  async function handleSubmit() {
    setError(null);
    setResult(null);
    if (!userId.trim()) return setError("userId is required.");
    if (!projectId.trim()) return setError("projectId is required (traces.project_id is NOT NULL).");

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
        | { ok: true; trace: typeof result }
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

  return (
    <section className="mt-12 border-t border-white/[0.06] pt-6">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 text-left"
        aria-expanded={open}
      >
        <div>
          <div className="text-xs font-medium text-zinc-400">Developer · save to database</div>
          <div className="mt-0.5 text-[11px] text-zinc-600">
            Persist this trace via the API. Needs existing Supabase user &amp; project IDs.
          </div>
        </div>
        <svg
          className={`h-4 w-4 shrink-0 text-zinc-600 transition-transform ${open ? "rotate-180" : ""}`}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden
        >
          <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <div className="mt-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="text-[10px] font-medium uppercase tracking-wide text-zinc-500">User ID</span>
              <input
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder="uuid of the owning user"
                className="mt-1 w-full rounded-lg border border-zinc-800 bg-black/30 px-3 py-2 text-sm outline-none transition-colors focus:border-zinc-600"
              />
            </label>
            <label className="block">
              <span className="text-[10px] font-medium uppercase tracking-wide text-zinc-500">Project ID</span>
              <input
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                placeholder="uuid of the project"
                className="mt-1 w-full rounded-lg border border-zinc-800 bg-black/30 px-3 py-2 text-sm outline-none transition-colors focus:border-zinc-600"
              />
            </label>
          </div>

          <button
            onClick={() => void handleSubmit()}
            disabled={isSubmitting || !rawJson.trim() || !canUse}
            className="mt-3 rounded-lg bg-white/[0.06] px-4 py-2 text-xs font-semibold text-zinc-200 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)] transition-colors hover:bg-white/[0.1] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isSubmitting ? "Uploading…" : "Upload trace to database"}
          </button>

          {error && (
            <div className="product-error mt-3" role="alert">
              <span className="product-error-mark" aria-hidden />
              <div className="text-xs text-red-200/90">{error}</div>
            </div>
          )}

          {result && (
            <div className="mt-3 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] px-4 py-3">
              <p className="text-xs font-medium text-emerald-300">Trace saved</p>
              <dl className="mt-2.5 grid grid-cols-2 gap-x-5 gap-y-2 text-xs sm:grid-cols-3">
                <Detail label="Trace ID" value={result.id} mono />
                <Detail label="Session ID" value={result.sessionId ?? "—"} mono />
                <Detail label="Steps" value={String(result.stepCount)} />
                <Detail label="Token usage" value={result.hasTokenUsage ? "yes" : "no"} />
                <Detail label="Size" value={`${result.byteSize} bytes`} />
              </dl>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Detail({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</dt>
      <dd className={`truncate text-zinc-300 ${mono ? "font-mono text-[11px]" : ""}`}>{value}</dd>
    </div>
  );
}
