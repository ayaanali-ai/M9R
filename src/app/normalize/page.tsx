"use client";

import { useState } from "react";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import {
  normalizeManualTrace,
  NORMALIZER_CAVEAT,
  type ManualTraceInput,
  type NormalizedManualTrace,
} from "@/lib/manual-trace-normalizer";
import { detectCodingAgentWaste } from "@/lib/coding-agent-detectors";
import CodingAgentFindings from "@/components/CodingAgentFindings";
import PreventionRulesPanel from "@/components/PreventionRulesPanel";
import { getPreventionRulesForFindings } from "@/lib/prevention-rules";

const EMPTY: ManualTraceInput = {
  runName: "",
  objective: "",
  rawSummary: "",
  commandsRun: "",
  filesChanged: "",
  buildOutput: "",
  lintOutput: "",
  knownErrors: "",
  notes: "",
};

// Example input drawn from the Test Case 002C controlled run summary.
const SAMPLE: ManualTraceInput = {
  runName: "Controlled cleanup — Test Case 002B",
  objective:
    "Improve implementation quality while reducing redundant edits, repeated context, and correction loops, without expanding scope.",
  rawSummary:
    "Replaced the 437 KB PNG logo usage with an inline SVG component. Centralized the required caveat into one exported constant and imported it in src/app/report/sample/page.tsx and src/app/bench/page.tsx. Created src/lib/sample-report.ts as a single sample fixture. Added --accent naming in src/app/globals.css with back-compat lime aliases. No 'modified since read' re-reads this run; built once at the end. Initial SVG used blue letters; canonical should be white (corrected later).",
  commandsRun: "npm run lint\nnpm run build",
  filesChanged:
    "public/runleak-logo.svg\nsrc/components/Logo.tsx\nsrc/lib/sample-report.ts\nsrc/app/report/sample/page.tsx\nsrc/app/bench/page.tsx\nsrc/app/globals.css",
  buildOutput: "✓ Compiled successfully\nGenerating static pages (19/19)\nexit 0",
  lintOutput: "eslint\nexit 0",
  knownErrors: "",
  notes: "No automated tests executed (no runner installed); documented test plan only.",
};

export default function NormalizePage() {
  const [form, setForm] = useState<ManualTraceInput>(EMPTY);
  const [result, setResult] = useState<NormalizedManualTrace | null>(null);
  const [copied, setCopied] = useState(false);

  const set = (k: keyof ManualTraceInput) => (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const json = result ? JSON.stringify(result, null, 2) : "";
  const findings = result ? detectCodingAgentWaste(result) : [];
  const preventionRules = getPreventionRulesForFindings({ findings });

  const handleNormalize = () => {
    setResult(normalizeManualTrace(form));
    setCopied(false);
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

  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-5xl px-6 pt-24 pb-16">
        <div className="mb-8">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Manual Trace Normalizer
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">Normalize a messy agent run</h1>
          <p className="text-muted text-sm leading-relaxed max-w-2xl">
            Paste a Claude Code summary, Codex log, terminal output, PR summary, or rough
            notes. OathLock structures it into a normalized trace artifact — without inventing
            token, cost, or energy numbers.
          </p>
        </div>

        <div className="grid lg:grid-cols-2 gap-6">
          {/* Inputs */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Input</h2>
              <button
                type="button"
                onClick={() => {
                  setForm(SAMPLE);
                  setResult(null);
                }}
                className="text-xs border border-[#2a2a2a] rounded px-3 py-1.5 text-muted hover:text-white hover:border-[#444] transition-colors"
              >
                Load Test Case 002C example
              </button>
            </div>

            <Field label="Run name">
              <input
                value={form.runName}
                onChange={set("runName")}
                placeholder="e.g. Auth refactor run"
                className="input"
              />
            </Field>
            <Field label="Objective">
              <input
                value={form.objective}
                onChange={set("objective")}
                placeholder="What the run was trying to do"
                className="input"
              />
            </Field>
            <Field label="Raw agent summary">
              <textarea
                value={form.rawSummary}
                onChange={set("rawSummary")}
                rows={8}
                placeholder="Paste the messy summary / log / notes here…"
                className="input font-mono text-xs"
              />
            </Field>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Commands run (optional)">
                <textarea value={form.commandsRun} onChange={set("commandsRun")} rows={3} className="input font-mono text-xs" />
              </Field>
              <Field label="Files changed (optional)">
                <textarea value={form.filesChanged} onChange={set("filesChanged")} rows={3} className="input font-mono text-xs" />
              </Field>
              <Field label="Build output (optional)">
                <textarea value={form.buildOutput} onChange={set("buildOutput")} rows={3} className="input font-mono text-xs" />
              </Field>
              <Field label="Lint output (optional)">
                <textarea value={form.lintOutput} onChange={set("lintOutput")} rows={3} className="input font-mono text-xs" />
              </Field>
              <Field label="Known errors (optional)">
                <textarea value={form.knownErrors} onChange={set("knownErrors")} rows={3} className="input font-mono text-xs" />
              </Field>
              <Field label="Notes (optional)">
                <textarea value={form.notes} onChange={set("notes")} rows={3} className="input font-mono text-xs" />
              </Field>
            </div>

            <button
              type="button"
              onClick={handleNormalize}
              className="bg-lime text-white px-5 py-2.5 rounded-md font-bold text-sm hover:bg-[#64131f] transition-colors"
            >
              Normalize trace
            </button>
          </section>

          {/* Output */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">
                Normalized trace{" "}
                <span className="text-muted font-normal">(structured, not measured)</span>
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
              <pre className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-4 text-[11px] font-mono leading-relaxed overflow-auto max-h-[28rem] scrollbar-thin">
                {json}
              </pre>
            ) : (
              <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6 text-sm text-muted">
                The normalized JSON preview will appear here after you click{" "}
                <span className="text-white">Normalize trace</span>.
              </div>
            )}

            <div className="bg-[#111] border border-[#222] rounded-xl p-4">
              <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
                Caveat
              </div>
              <p className="text-xs text-muted leading-relaxed">{NORMALIZER_CAVEAT}</p>
              <p className="text-xs text-muted leading-relaxed mt-2">
                Exact token, model-call, cost, and energy fields are{" "}
                <span className="font-mono">null</span> unless real measured values are present
                in the source. Risk and waste labels are qualitative heuristics, not detector
                findings.
              </p>
            </div>

            <p className="text-xs text-muted">
              Want detector-level analysis of a clean trace?{" "}
              <Link href="/clinic" className="text-lime hover:underline">
                Open the custody clinic
              </Link>
              .
            </p>
          </section>
        </div>

        {result && (
          <div className="mt-8">
            <CodingAgentFindings findings={findings} />
          </div>
        )}

        {result && findings.length > 0 && (
          <div className="mt-6">
            <PreventionRulesPanel rules={preventionRules} />
          </div>
        )}
      </main>
      <Footer />

      <style>{`
        .input {
          width: 100%;
          background: #0d0d0d;
          border: 1px solid #2a2a2a;
          border-radius: 8px;
          padding: 0.5rem 0.75rem;
          font-size: 0.875rem;
          color: #ededed;
          outline: none;
        }
        .input:focus { border-color: #8f1d2c; }
        .input::placeholder { color: #666; }
      `}</style>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] font-mono text-muted uppercase tracking-wider block mb-1">
        {label}
      </span>
      {children}
    </label>
  );
}
