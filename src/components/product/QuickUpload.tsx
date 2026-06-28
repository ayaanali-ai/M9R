"use client";

/**
 * QuickUpload — an interactive, embedded upload surface for the Dashboard.
 * ----------------------------------------------------------------------------
 * Upload is a first-class action, not a separate page you get bounced to. This
 * compact card lives right on the dashboard (Cursor/Linear "quick action"
 * style): drop a file or paste JSON, see it validate instantly, and hand off to
 * the report — all without leaving the hub.
 *
 * It reuses the exact same validation as the full /traces/upload page (via
 * lib/trace-inspection) and the same sessionStorage hand-off (lib/trace-handoff),
 * so the experience is consistent and the report arrives pre-loaded.
 */

import React, { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { stagePendingTrace } from "@/lib/trace-handoff";
import { formatTokens, formatUsd } from "@/lib/trace-metrics";
import {
  inspectTraceInput,
  canGenerate as inspectionCanGenerate,
  formatBytes,
  isAcceptedSessionFile,
  ACCEPT_ATTR,
  MAX_MB,
  MAX_TRACE_BYTES,
  type Inspection,
} from "@/lib/trace-inspection";

// A runnable sample so a first-time, empty dashboard still has something to try.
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

type Mode = "file" | "paste";

export default function QuickUpload() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("file");
  const [fileName, setFileName] = useState<string | null>(null);
  const [rawJson, setRawJson] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const inspection = useMemo(() => inspectTraceInput(rawJson, fileName), [rawJson, fileName]);
  const ready = inspectionCanGenerate(inspection);

  async function loadFile(file: File) {
    setFileError(null);
    if (!isAcceptedSessionFile(file.name, file.type)) {
      setFileError("Unsupported file. Drop a .json, .jsonl, .md, .txt, or .log session, or paste a transcript.");
      return;
    }
    if (file.size > MAX_TRACE_BYTES) {
      setFileError(`That file is ${formatBytes(file.size)} — over the ${MAX_MB} MB limit.`);
      return;
    }
    setFileName(file.name);
    setRawJson(await file.text());
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void loadFile(file);
  }

  function clearAll() {
    setFileName(null);
    setRawJson("");
    setFileError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function generate() {
    if (!ready) return;
    setIsGenerating(true);
    // Hand off the resolved trace JSON: the original for structured input, or
    // the *parsed* trace when the user pasted raw output.
    const json =
      inspection.state === "valid" || inspection.state === "warning" ? inspection.handoffJson : rawJson;
    stagePendingTrace(json, fileName);
    router.push("/report/uploaded");
  }

  return (
    <article className="quick-upload">
      <div className="workspace-panel-header">
        <div>
          <h2>Analyze a trace</h2>
          <p>Drop a session file or paste a transcript. Blackbox Report in seconds.</p>
        </div>
        <div className="inline-flex rounded-lg bg-white/[0.04] p-0.5 text-[11px] font-medium">
          {(["file", "paste"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`rounded-md px-2.5 py-1 transition-colors ${
                mode === m ? "bg-white/[0.08] text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {m === "file" ? "File" : "Paste"}
            </button>
          ))}
        </div>
      </div>

      {/* --- Drop zone / textarea ------------------------------------------ */}
      {mode === "file" ? (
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
          className={`quick-upload-drop ${isDragging ? "quick-upload-drop-active" : ""}`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPT_ATTR}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void loadFile(f);
            }}
          />
          <span className="quick-upload-glyph" aria-hidden>
            <svg viewBox="0 0 20 20" fill="none">
              <path d="M10 13V4m0 0L6.5 7.5M10 4l3.5 3.5M4 14v2.5h12V14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <p className="mt-2.5 text-sm text-zinc-300">
            {isDragging ? (
              <span className="font-medium text-zinc-100">Drop to load it</span>
            ) : fileName ? (
              <>
                Loaded <span className="font-medium text-zinc-100">{fileName}</span>
              </>
            ) : (
              <>
                <span className="font-medium text-zinc-100">Drop a session file or paste a transcript</span>
                <span className="text-zinc-500">, or click to browse</span>
              </>
            )}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-600">.json · .jsonl · .md · .txt · .log · up to {MAX_MB} MB</p>
        </div>
      ) : (
        <textarea
          value={rawJson}
          onChange={(e) => {
            setRawJson(e.target.value);
            setFileName(null);
            setFileError(null);
          }}
          spellCheck={false}
          rows={6}
          placeholder={'Paste structured JSON  { "steps": [ … ] }\n— or just paste raw agent / terminal output:\n\n$ npm run build\nError: build failed\nReading src/config.ts'}
          className="mt-3 w-full rounded-xl border border-zinc-800 bg-black/30 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-zinc-200 outline-none transition-colors placeholder:text-zinc-700 focus:border-zinc-600"
        />
      )}

      {/* --- Validation + metadata preview --------------------------------- */}
      {fileError && (
        <div className="product-error mt-3" role="alert">
          <span className="product-error-mark" aria-hidden />
          <div className="text-xs text-red-200/90">{fileError}</div>
        </div>
      )}
      <QuickStatus inspection={inspection} />

      {/* --- Actions ------------------------------------------------------- */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
        <button
          onClick={generate}
          disabled={!ready || isGenerating}
          className="quick-upload-cta"
        >
          {isGenerating ? (
            <>
              <span className="quick-spinner" aria-hidden />
              Opening report…
            </>
          ) : (
            <>
              Generate report
              <svg className="h-3.5 w-3.5" viewBox="0 0 14 14" fill="none" aria-hidden>
                <path d="M3 7h8m0 0L7.5 3.5M11 7l-3.5 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </>
          )}
        </button>
        {rawJson ? (
          <button onClick={clearAll} className="text-xs text-zinc-500 transition-colors hover:text-zinc-300">
            Clear
          </button>
        ) : (
          <button
            onClick={() => {
              setMode("paste");
              setFileName("sample-trace.json");
              setRawJson(SAMPLE_TRACE);
            }}
            className="text-xs text-zinc-500 underline-offset-2 transition-colors hover:text-zinc-300 hover:underline"
          >
            Try a sample
          </button>
        )}
        <span className="ml-auto text-[11px] text-zinc-700">JSON or raw output · validated locally</span>
      </div>
    </article>
  );
}

/** Compact inline validation + metadata preview for the quick-upload card. */
function QuickStatus({ inspection }: { inspection: Inspection }) {
  if (inspection.state === "idle") return null;

  if (inspection.state === "invalid") {
    return (
      <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2 text-[11px] text-amber-200/90">
        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" aria-hidden />
        {inspection.message}
      </div>
    );
  }

  const ok = inspection.state === "valid";
  return (
    <div
      className={`mt-3 rounded-lg border px-3 py-2 ${
        ok ? "border-emerald-500/25 bg-emerald-500/[0.06]" : "border-amber-500/25 bg-amber-500/[0.06]"
      }`}
    >
      <div className={`flex items-center gap-2 text-[11px] font-medium ${ok ? "text-emerald-300" : "text-amber-200"}`}>
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ok ? "bg-emerald-400" : "bg-amber-400"}`} aria-hidden />
        <span className="min-w-0 flex-1">{inspection.message}</span>
        {inspection.source === "raw" && (
          <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-zinc-400">
            parsed
          </span>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 pl-3.5 text-[10px] text-zinc-500">
        <span>{inspection.stepCount} steps</span>
        <span>{inspection.hasTokenUsage ? formatTokens(inspection.totalTokens) : "no"} tokens</span>
        <span>
          {inspection.costIsEstimated ? "~" : ""}
          {inspection.costUsd != null ? formatUsd(inspection.costUsd) : "—"} cost
        </span>
        <span>{formatBytes(inspection.sizeBytes)}</span>
      </div>
    </div>
  );
}
