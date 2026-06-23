"use client";

import { useState } from "react";
import {
  importAgentLog,
  ADAPTER_LABELS,
  type ImportAdapterKind,
} from "@/lib/import-adapters";
import type { NormalizedManualTrace } from "@/lib/manual-trace-normalizer";
import { detectCodingAgentWaste } from "@/lib/coding-agent-detectors";
import CodingAgentFindings from "@/components/CodingAgentFindings";
import { importRecordedSessionJson } from "@/lib/cli/recorded-session-import";
import { SAMPLE_RECORDED_SESSION } from "@/lib/sample-recorded-session";

const KINDS: ImportAdapterKind[] = [
  "claude_code_summary",
  "codex_summary",
  "opencode_summary",
  "generic_terminal_log",
];

type Mode = "log" | "strict";

export default function ImportAdapterPanel() {
  const [mode, setMode] = useState<Mode>("log");

  // Log/Summary import state
  const [kind, setKind] = useState<ImportAdapterKind>("claude_code_summary");
  const [runName, setRunName] = useState("");
  const [objective, setObjective] = useState("");
  const [rawText, setRawText] = useState("");

  // Strict recorded-session JSON state
  const [recordedText, setRecordedText] = useState("");
  const [strictError, setStrictError] = useState<string | null>(null);

  // Shared output
  const [result, setResult] = useState<NormalizedManualTrace | null>(null);
  const [copied, setCopied] = useState(false);

  const json = result ? JSON.stringify(result, null, 2) : "";
  const findings = result ? detectCodingAgentWaste(result) : [];

  const handleLogImport = () => {
    setStrictError(null);
    setResult(importAgentLog({ kind, rawText, runName, objective }));
    setCopied(false);
  };

  const handleStrictImport = () => {
    setStrictError(null);
    const res = importRecordedSessionJson(recordedText);
    if (!res.ok) {
      setStrictError(res.error);
      setResult(null);
      return;
    }
    setResult(res.trace);
    setCopied(false);
  };

  const loadRecordedExample = () => {
    setRecordedText(JSON.stringify(SAMPLE_RECORDED_SESSION, null, 2));
    setStrictError(null);
    setResult(null);
  };

  const handleCopy = async () => {
    if (!json) return;
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable; ignore */
    }
  };

  const switchMode = (m: Mode) => {
    setMode(m);
    setResult(null);
    setStrictError(null);
  };

  return (
    <div className="space-y-6">
      {/* Mode switch */}
      <div className="inline-flex rounded-lg border border-[#2a2a2a] p-0.5 text-sm">
        <button
          type="button"
          onClick={() => switchMode("log")}
          className={`px-4 py-1.5 rounded-md transition-colors ${
            mode === "log" ? "bg-lime text-white font-semibold" : "text-muted hover:text-white"
          }`}
        >
          Log / Summary import
        </button>
        <button
          type="button"
          onClick={() => switchMode("strict")}
          className={`px-4 py-1.5 rounded-md transition-colors ${
            mode === "strict" ? "bg-lime text-white font-semibold" : "text-muted hover:text-white"
          }`}
        >
          Strict recorded session JSON
        </button>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Input */}
        <section className="space-y-4">
          <h2 className="text-sm font-semibold">Input</h2>

          {mode === "log" ? (
            <>
              <Label text="Adapter kind">
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as ImportAdapterKind)}
                  className="w-full bg-[#0d0d0d] border border-[#2a2a2a] rounded-lg px-3 py-2 text-sm outline-none focus:border-lime"
                >
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {ADAPTER_LABELS[k]}
                    </option>
                  ))}
                </select>
              </Label>
              <Label text="Run name">
                <input
                  value={runName}
                  onChange={(e) => setRunName(e.target.value)}
                  placeholder="e.g. Auth refactor (Claude Code)"
                  className="w-full bg-[#0d0d0d] border border-[#2a2a2a] rounded-lg px-3 py-2 text-sm outline-none focus:border-lime"
                />
              </Label>
              <Label text="Objective">
                <input
                  value={objective}
                  onChange={(e) => setObjective(e.target.value)}
                  placeholder="What the run was trying to do"
                  className="w-full bg-[#0d0d0d] border border-[#2a2a2a] rounded-lg px-3 py-2 text-sm outline-none focus:border-lime"
                />
              </Label>
              <Label text="Raw log / summary">
                <textarea
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  rows={12}
                  placeholder="Paste the agent session log or summary here…"
                  className="w-full bg-[#0d0d0d] border border-[#2a2a2a] rounded-lg p-3 text-[11px] font-mono outline-none focus:border-lime scrollbar-thin"
                />
              </Label>
              <button
                type="button"
                onClick={handleLogImport}
                className="bg-lime text-white px-5 py-2.5 rounded-md font-bold text-sm hover:bg-[#64131f] transition-colors"
              >
                Import log
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono text-muted uppercase tracking-wider">
                  runleak.recorded.v0 JSON
                </span>
                <button
                  type="button"
                  onClick={loadRecordedExample}
                  className="text-xs border border-[#2a2a2a] rounded px-3 py-1.5 text-muted hover:text-white hover:border-[#444] transition-colors"
                >
                  Load recorded-session example
                </button>
              </div>
              <textarea
                value={recordedText}
                onChange={(e) => setRecordedText(e.target.value)}
                rows={16}
                placeholder='Paste a runleak.recorded.v0 session object…'
                className="w-full bg-[#0d0d0d] border border-[#2a2a2a] rounded-lg p-3 text-[11px] font-mono outline-none focus:border-lime scrollbar-thin"
              />
              <button
                type="button"
                onClick={handleStrictImport}
                className="bg-lime text-white px-5 py-2.5 rounded-md font-bold text-sm hover:bg-[#64131f] transition-colors"
              >
                Import recorded session
              </button>
              {strictError && <p className="text-xs text-red">{strictError}</p>}
              <p className="text-[11px] text-muted">
                The example button loads synthetic demo data, not customer data.
              </p>
            </>
          )}
        </section>

        {/* Output */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">
              Normalized trace{" "}
              <span className="text-muted font-normal">
                {mode === "strict" ? "(recorded → normalized)" : "(structured, not measured)"}
              </span>
            </h2>
            {result && (
              <button
                type="button"
                onClick={handleCopy}
                className="text-xs border border-[#2a2a2a] rounded px-3 py-1.5 text-muted hover:text-white hover:border-[#444] transition-colors"
              >
                {copied ? "Copied" : "Copy JSON"}
              </button>
            )}
          </div>

          {result ? (
            <>
              <ExactUsagePanel trace={result} />
              <pre className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-4 text-[11px] font-mono leading-relaxed overflow-auto max-h-[24rem] scrollbar-thin">
                {json}
              </pre>
            </>
          ) : (
            <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6 text-sm text-muted">
              The normalized JSON preview will appear here after import.
            </div>
          )}

          <div className="bg-[#111] border border-[#222] rounded-xl p-4">
            <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
              Caveat
            </div>
            <p className="text-xs text-muted leading-relaxed">
              Import adapters structure existing logs into OathLock traces. They do not create
              measured token, model-call, cost, latency, energy, or heat data unless those
              values are present in the source log. Strict recorded-session imports populate
              exact model-call, token, and cost fields only from explicit metadata.
            </p>
          </div>
        </section>
      </div>

      {result && <CodingAgentFindings findings={findings} />}
    </div>
  );
}

function ExactUsagePanel({ trace }: { trace: NormalizedManualTrace }) {
  const fmt = (v: number | null) => (v === null ? "unknown" : v.toLocaleString());
  const cells: { label: string; value: string; known: boolean }[] = [
    { label: "Model calls", value: fmt(trace.exact_model_calls), known: trace.exact_model_calls !== null },
    { label: "Tokens", value: fmt(trace.exact_token_count), known: trace.exact_token_count !== null },
    {
      label: "Cost",
      value: trace.exact_cost_usd === null ? "unknown" : `$${trace.exact_cost_usd.toFixed(2)}`,
      known: trace.exact_cost_usd !== null,
    },
    { label: "Energy", value: trace.exact_energy_wh === null ? "unknown" : `${trace.exact_energy_wh} Wh`, known: trace.exact_energy_wh !== null },
  ];
  return (
    <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-4">
      <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-3">
        Exact usage (explicit metadata only)
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {cells.map((c) => (
          <div key={c.label} className="bg-[#111] border border-[#222] rounded-lg p-3">
            <div className="text-[11px] text-muted font-mono">{c.label}</div>
            <div className={`text-base font-bold ${c.known ? "text-white" : "text-muted"}`}>
              {c.value}
            </div>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-muted mt-2">
        Energy stays unknown — never recorder-measured. Missing usage is not estimated.
      </p>
    </div>
  );
}

function Label({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] font-mono text-muted uppercase tracking-wider block mb-1">
        {text}
      </span>
      {children}
    </label>
  );
}
