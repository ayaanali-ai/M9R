"use client";

/**
 * Trace Upload UI — OathLock Phase 1
 *
 * A small, focused page to exercise POST /api/traces/upload. It lets you:
 *   - pick (or drag in) a .json trace file, or paste raw JSON
 *   - supply the owning userId and projectId (no auth wired yet)
 *   - submit and see the created trace id + derived metadata, or a clear error
 *
 * Deliberately minimal: the real validation, size limits, and persistence all
 * live server-side in the upload service. This page just collects input and
 * renders the response.
 */

import React, { useRef, useState } from "react";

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

export default function TraceUploadPage() {
  const [userId, setUserId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [rawJson, setRawJson] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState<UploadedTrace | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Load a chosen/dropped file's text into the editor (and remember its name).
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
    setResult(null);
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleSubmit() {
    setError(null);
    setResult(null);

    // --- Client-side guards (the server re-validates everything) -----------
    if (!userId.trim()) {
      setError("userId is required.");
      return;
    }
    if (!projectId.trim()) {
      setError("projectId is required (Phase 1: traces.project_id is NOT NULL).");
      return;
    }
    if (!rawJson.trim()) {
      setError("Provide a trace — choose a file or paste JSON.");
      return;
    }

    // Validate JSON locally for instant feedback before hitting the API.
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      setError("The trace is not valid JSON.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/traces/upload", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": userId.trim(),
        },
        // Wrapper form: { trace, projectId }. userId travels in the header.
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

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-2xl px-6 py-12">
        <h1 className="text-2xl font-semibold tracking-tight">Upload a trace</h1>
        <p className="mt-2 text-sm text-zinc-400">
          Send a raw agent trace to{" "}
          <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">
            POST /api/traces/upload
          </code>
          . It is validated, stored as JSONB, and recorded in the{" "}
          <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">traces</code> table.
        </p>

        {/* --- Identity fields ------------------------------------------- */}
        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">
              User ID
            </span>
            <input
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              placeholder="uuid of the owning user"
              className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-zinc-600"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">
              Project ID
            </span>
            <input
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              placeholder="uuid of the project"
              className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-zinc-600"
            />
          </label>
        </div>

        {/* --- File drop zone -------------------------------------------- */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={onDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`mt-6 cursor-pointer rounded-xl border border-dashed px-6 py-8 text-center transition-colors ${
            isDragging
              ? "border-blue-500 bg-blue-500/5"
              : "border-zinc-700 bg-zinc-900/40 hover:border-zinc-600"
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

        {/* --- Raw JSON editor ------------------------------------------- */}
        <label className="mt-6 block">
          <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">
            Trace JSON {fileName ? "(from file — editable)" : "(or paste here)"}
          </span>
          <textarea
            value={rawJson}
            onChange={(e) => {
              setRawJson(e.target.value);
              if (fileName) setFileName(null); // edited away from the file
            }}
            spellCheck={false}
            rows={12}
            placeholder='{ "session_id": "ol_sess_1", "task_summary": "…", "steps": [ … ] }'
            className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs leading-relaxed outline-none focus:border-zinc-600"
          />
        </label>

        {/* --- Actions --------------------------------------------------- */}
        <div className="mt-4 flex items-center gap-3">
          <button
            onClick={() => void handleSubmit()}
            disabled={isSubmitting}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSubmitting ? "Uploading…" : "Upload trace"}
          </button>
          <button
            onClick={clearAll}
            disabled={isSubmitting}
            className="rounded-lg border border-zinc-800 px-4 py-2 text-sm text-zinc-300 transition-colors hover:border-zinc-600 disabled:opacity-50"
          >
            Clear
          </button>
        </div>

        {/* --- Error ----------------------------------------------------- */}
        {error && (
          <div className="mt-6 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {error}
          </div>
        )}

        {/* --- Success --------------------------------------------------- */}
        {result && (
          <div className="mt-6 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-4">
            <p className="text-sm font-medium text-emerald-300">Trace uploaded</p>
            <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <Detail label="Trace ID" value={result.id} mono />
              <Detail label="Session ID" value={result.sessionId ?? "—"} mono />
              <Detail label="Task" value={result.taskSummary ?? "—"} />
              <Detail label="Steps" value={String(result.stepCount)} />
              <Detail label="Token usage present" value={result.hasTokenUsage ? "yes" : "no"} />
              <Detail label="Size" value={`${result.byteSize} bytes`} />
            </dl>
          </div>
        )}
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
