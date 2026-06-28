"use client";

/**
 * GuidedAnalyze — OathLock Guided Analyze Flow v0
 * ----------------------------------------------------------------------------
 * The first-time front door. A first-time user should understand what to do in
 * under 30 seconds, with no setup required for first value.
 *
 * The loop: choose input → identify agent → redaction preview (consent) →
 * analyze. It routes into the EXISTING parser/report/rules pipeline via the
 * sessionStorage hand-off (we do not fork analysis logic), so the evidence
 * reliability behavior is preserved end to end.
 *
 * Redaction is preview-first and submit-only-after-approval: the user reviews
 * the redacted session and ticks two consent boxes before analysis can run.
 */

import React, { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { stagePendingTrace } from "@/lib/trace-handoff";
import { inspectTraceInput, canGenerate, isAcceptedSessionFile, ACCEPT_ATTR, MAX_MB, MAX_TRACE_BYTES, formatBytes } from "@/lib/trace-inspection";
import { redactSession, REDACTION_DISCLAIMER } from "@/lib/session-redaction";
import { canRunAnalysis } from "@/lib/analyze-flow";
import { AGENTS, SESSION_SAFETY_NOTE, detectAgentFromText, type AgentKind } from "@/lib/agent-targets";
import { SAMPLE_SESSION_TRANSCRIPT } from "@/lib/sample-session";

type Step = 1 | 2 | 3;
type InputMode = "paste" | "file" | "sample";

const STEP_LABELS: Record<Step, string> = {
  1: "Choose input",
  2: "Identify agent",
  3: "Review & analyze",
};

export default function GuidedAnalyze() {
  const router = useRouter();
  const [step, setStep] = useState<Step>(1);
  const [mode, setMode] = useState<InputMode>("paste");
  const [rawText, setRawText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [agent, setAgent] = useState<AgentKind | null>(null);
  const [agentOverridden, setAgentOverridden] = useState(false);
  const [consentReviewed, setConsentReviewed] = useState(false);
  const [consentImperfect, setConsentImperfect] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Redaction runs BEFORE analysis — recomputed as the input changes.
  const redaction = useMemo(() => redactSession(rawText), [rawText]);
  // Inspection of the REDACTED text — the report only ever sees redacted input.
  const inspection = useMemo(
    () => inspectTraceInput(redaction.redactedText, fileName),
    [redaction.redactedText, fileName],
  );
  const detected = useMemo(() => detectAgentFromText(rawText), [rawText]);

  const hasInput = rawText.trim().length > 0;
  const ready = canGenerate(inspection);
  const canAnalyze = canRunAnalysis({ ready, consentReviewed, consentImperfect, analyzing });

  function loadText(text: string, name: string | null, nextMode: InputMode) {
    setRawText(text);
    setFileName(name);
    setMode(nextMode);
    setFileError(null);
    // Auto-detect the agent unless the user already overrode it.
    if (!agentOverridden) setAgent(detectAgentFromText(text));
  }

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
    loadText(await file.text(), file.name, "file");
  }

  function chooseAgent(kind: AgentKind) {
    setAgent(kind);
    setAgentOverridden(true);
  }

  function analyze() {
    if (!canAnalyze) return;
    if (inspection.state !== "valid" && inspection.state !== "warning") return;
    setAnalyzing(true);
    // Stage the REDACTED, normalized hand-off JSON — never the raw secrets.
    stagePendingTrace(inspection.handoffJson, fileName, agent);
    router.push("/report/uploaded");
  }

  return (
    <div className="mx-auto max-w-3xl">
      <StepIndicator step={step} />

      {step === 1 && (
        <section className="guided-card">
          <h2 className="guided-h2">Drop a session file or paste a transcript</h2>
          <p className="guided-sub">
            Upload a Claude Code export, Codex transcript, Cursor session text, JSON trace, or raw
            coding-agent transcript. No setup, no install — OathLock parses what it can and labels
            evidence confidence honestly.
          </p>
          <ul className="mt-3 space-y-1 text-[11px] text-zinc-500">
            <li>• Claude Code CLI: <code className="text-zinc-400">/export oathlock-session.md</code></li>
            <li>• Codex CLI: transcript / session output</li>
            <li>• Cursor: Agent / Composer session text</li>
            <li>• Structured trace: JSON / JSONL</li>
          </ul>

          <div className="mt-4 inline-flex rounded-lg bg-white/[0.04] p-0.5 text-xs font-medium">
            {(["paste", "file", "sample"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded-md px-3 py-1.5 transition-colors ${
                  mode === m ? "bg-white/[0.08] text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {m === "paste" ? "Paste session" : m === "file" ? "Upload session file" : "Try sample session"}
              </button>
            ))}
          </div>

          {mode === "paste" && (
            <textarea
              value={rawText}
              onChange={(e) => loadText(e.target.value, null, "paste")}
              spellCheck={false}
              rows={9}
              placeholder={"Paste your coding-agent session here — user request, tool calls, terminal output, errors, file edits, final answer."}
              className="mt-3 w-full rounded-xl border border-zinc-800 bg-black/30 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-zinc-200 outline-none transition-colors placeholder:text-zinc-700 focus:border-zinc-600"
            />
          )}

          {mode === "file" && (
            <div
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className="guided-drop mt-3"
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
              <p className="text-sm text-zinc-300">
                {fileName ? (
                  <>Loaded <span className="font-medium text-zinc-100">{fileName}</span></>
                ) : (
                  <><span className="font-medium text-zinc-100">Click to choose a session file</span>
                  <span className="text-zinc-500"> (.txt, .md, .json, .jsonl, .log)</span></>
                )}
              </p>
              <p className="mt-1 text-[11px] text-zinc-600">Up to {MAX_MB} MB · stays in your browser until you approve analysis</p>
            </div>
          )}

          {mode === "sample" && (
            <div className="mt-3 rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
              <p className="text-sm text-zinc-300">
                Load a representative messy Claude/Cursor/Codex session so you can see the whole flow
                without sharing your own.
              </p>
              <button
                type="button"
                onClick={() => loadText(SAMPLE_SESSION_TRANSCRIPT, "sample-session.md", "sample")}
                className="guided-secondary mt-3"
              >
                Load sample session
              </button>
            </div>
          )}

          {fileError && (
            <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2 text-[11px] text-amber-200/90">
              {fileError}
            </div>
          )}

          <HowToGetSession />

          <div className="mt-5 flex items-center gap-3">
            <button type="button" onClick={() => setStep(2)} disabled={!hasInput} className="guided-primary">
              Next: identify agent
            </button>
            {!hasInput && <span className="text-[11px] text-zinc-600">Add a session to continue</span>}
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="guided-card">
          <h2 className="guided-h2">Which agent produced this session?</h2>
          <p className="guided-sub">
            We auto-detect when we can — override if it&apos;s wrong. This tailors the rule-install
            guidance after your report.
          </p>

          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {AGENTS.map((a) => {
              const active = (agent ?? detected) === a.kind;
              const isDetected = detected === a.kind && !agentOverridden;
              return (
                <button
                  key={a.kind}
                  type="button"
                  onClick={() => chooseAgent(a.kind)}
                  className={`flex flex-col items-start rounded-lg border px-3.5 py-3 text-left transition-colors ${
                    active
                      ? "border-[#8f1d2c]/50 bg-[#8f1d2c]/[0.08]"
                      : "border-white/[0.08] bg-white/[0.02] hover:border-white/20"
                  }`}
                >
                  <span className="flex items-center gap-2 text-sm font-medium text-zinc-100">
                    {a.label}
                    {isDetected && (
                      <span className="rounded bg-emerald-400/[0.12] px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-emerald-300">
                        auto-detected
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-5 flex items-center gap-3">
            <button type="button" onClick={() => setStep(1)} className="guided-secondary">Back</button>
            <button
              type="button"
              onClick={() => setStep(3)}
              disabled={!(agent ?? detected)}
              className="guided-primary"
            >
              Next: review &amp; redact
            </button>
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="guided-card">
          <h2 className="guided-h2">Redaction preview</h2>
          <p className="guided-sub">
            OathLock redacted likely secrets before analysis. Review the redacted session below — this
            is exactly what will be analyzed.
          </p>

          {(inspection.state === "valid" || inspection.state === "warning") && (
            <div className="mt-3 rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="text-zinc-400">
                  Detected format:{" "}
                  <span className="font-medium text-zinc-200">{inspection.detection.formatLabel}</span>
                </span>
                <span className="text-zinc-400">
                  Source:{" "}
                  <span className="font-medium text-zinc-200">{inspection.detection.sourceLabel}</span>
                </span>
                <span className="text-zinc-400">
                  Expected quality:{" "}
                  <span className="font-medium text-zinc-200">
                    {inspection.detection.sourceQualityLabel}
                  </span>
                </span>
              </div>
            </div>
          )}

          <RedactionPanel redaction={redaction} />

          {!ready && (
            <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2 text-[11px] text-amber-200/90">
              {inspection.state === "invalid" ? inspection.message : "This session needs more structure to analyze."}
            </div>
          )}

          {/* Consent — analysis cannot run until both are checked. */}
          <div className="mt-4 space-y-2.5">
            <Consent checked={consentReviewed} onChange={setConsentReviewed}>
              I reviewed the redacted session and have permission to analyze it.
            </Consent>
            <Consent checked={consentImperfect} onChange={setConsentImperfect}>
              I understand automatic redaction may not catch everything.
            </Consent>
          </div>

          <div className="mt-5 flex items-center gap-3">
            <button type="button" onClick={() => setStep(2)} className="guided-secondary">Back</button>
            <button type="button" onClick={analyze} disabled={!canAnalyze} className="guided-primary">
              {analyzing ? "Opening report…" : "Analyze redacted session"}
            </button>
            {!consentReviewed || !consentImperfect ? (
              <span className="text-[11px] text-zinc-600">Confirm both boxes to analyze</span>
            ) : null}
          </div>
        </section>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function StepIndicator({ step }: { step: Step }) {
  return (
    <ol className="mb-5 flex items-center gap-2 text-[11px] font-medium">
      {([1, 2, 3] as Step[]).map((s) => (
        <li key={s} className="flex items-center gap-2">
          <span
            className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${
              s === step ? "bg-[#8f1d2c] text-white" : s < step ? "bg-emerald-500/20 text-emerald-300" : "bg-white/[0.06] text-zinc-500"
            }`}
          >
            {s}
          </span>
          <span className={s === step ? "text-zinc-200" : "text-zinc-600"}>{STEP_LABELS[s]}</span>
          {s < 3 && <span className="text-zinc-700">→</span>}
        </li>
      ))}
    </ol>
  );
}

function RedactionPanel({ redaction }: { redaction: ReturnType<typeof redactSession> }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(redaction.redactedText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked — the textarea is selectable as a fallback */
    }
  }

  function download() {
    const blob = new Blob([redaction.redactedText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "redacted-session.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  const confTone =
    redaction.confidence === "high"
      ? "text-emerald-300"
      : redaction.confidence === "medium"
        ? "text-amber-300"
        : "text-orange-300";

  return (
    <div className="mt-3 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="font-medium text-zinc-200">{redaction.redactionSummary}</span>
        <span className={`font-mono uppercase tracking-wide ${confTone}`}>
          redaction confidence: {redaction.confidence}
        </span>
      </div>

      {redaction.warnings.length > 0 && (
        <ul className="mt-2 space-y-1 text-[11px] text-amber-200/80">
          {redaction.warnings.map((w, i) => (
            <li key={i}>• {w}</li>
          ))}
        </ul>
      )}

      <textarea
        readOnly
        value={redaction.redactedText}
        rows={8}
        className="mt-3 w-full rounded-lg border border-zinc-800 bg-black/40 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-zinc-300 outline-none"
      />

      <div className="mt-2.5 flex items-center gap-2">
        <button type="button" onClick={copy} className="guided-chip">
          {copied ? "Copied" : "Copy redacted text"}
        </button>
        <button type="button" onClick={download} className="guided-chip">Download redacted text</button>
        <span className="ml-auto text-[10px] text-zinc-600">{REDACTION_DISCLAIMER}</span>
      </div>
    </div>
  );
}

function Consent({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-[12px] leading-relaxed text-zinc-300">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-[#8f1d2c]"
      />
      <span>{children}</span>
    </label>
  );
}

/* -------------------------------------------------------------------------- */
/* "How do I get a session?" drawer                                            */
/* -------------------------------------------------------------------------- */

function HowToGetSession() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<AgentKind>("claude-code");
  const info = AGENTS.find((a) => a.kind === tab) ?? AGENTS[0];

  return (
    <div className="mt-4 rounded-xl border border-white/[0.07] bg-white/[0.015]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-zinc-200"
      >
        How do I get a session?
        <span className="text-zinc-500">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="border-t border-white/[0.06] px-4 py-3">
          <div className="flex flex-wrap gap-1.5">
            {AGENTS.map((a) => (
              <button
                key={a.kind}
                type="button"
                onClick={() => setTab(a.kind)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  tab === a.kind ? "bg-white/[0.09] text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {a.label}
              </button>
            ))}
          </div>
          <p className="mt-3 text-[12px] leading-relaxed text-zinc-400">{info.getSessionCopy}</p>
          <p className="mt-2 text-[11px] font-medium text-amber-200/80">{SESSION_SAFETY_NOTE}</p>
        </div>
      )}
    </div>
  );
}
