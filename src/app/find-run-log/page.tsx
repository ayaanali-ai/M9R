"use client";

import { useState } from "react";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

const stacks = [
  { id: "langsmith", label: "LangSmith / LangChain" },
  { id: "langfuse", label: "Langfuse" },
  { id: "openai-agents", label: "OpenAI Agents SDK" },
  { id: "otel", label: "OpenTelemetry GenAI" },
  { id: "vercel-ai", label: "Vercel AI SDK" },
  { id: "custom", label: "Custom JSON" },
  { id: "not-sure", label: "Not sure" },
];

const instructions: Record<string, string> = {
  langsmith:
    "Legacy engine JSON works today. LangSmith/LangChain-style traces are trace-shape targets being tested next, not official integrations.",
  langfuse:
    "Legacy engine JSON works today. Langfuse-style traces are trace-shape targets being tested next, not official integrations.",
  "openai-agents":
    "Legacy engine JSON works today. OpenAI Agents SDK-style traces are trace-shape targets being tested next, not official integrations.",
  otel:
    "Legacy engine JSON works today. OpenTelemetry-style traces are trace-shape targets being tested next, not official support.",
  "vercel-ai":
    "Legacy engine JSON works today. Vercel AI SDK telemetry-style traces are trace-shape targets being tested next, not official support.",
  custom:
    "Legacy engine JSON works today. Custom tool-using workflow logs are trace-shape targets being tested next.",
  "not-sure":
    "Start with the custody clinic sample. Legacy engine JSON works today; other trace shapes are being tested next.",
};

export default function FindRunLogPage() {
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-3xl px-6 pt-28 pb-20">
        <div className="mb-10">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Find your trace
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">
            What shape is your trace?
          </h1>
          <p className="text-sm text-muted leading-relaxed">
            Legacy engine JSON works today. Claude Code-style, Codex-style, OTel-style,
            LangGraph/LangChain-style, and custom workflow traces are trace-shape targets being
            tested next, not official integrations.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 gap-2 mb-8">
          {stacks.map((stack) => (
            <button
              key={stack.id}
              onClick={() => setSelected(stack.id)}
              className={`text-left px-4 py-3 rounded-lg border text-sm font-mono transition-colors ${
                selected === stack.id
                  ? "border-lime/60 bg-lime/5 text-lime"
                  : "border-[#222] bg-[#0d0d0d] text-muted hover:border-[#444] hover:text-white"
              }`}
            >
              {stack.label}
            </button>
          ))}
        </div>

        {selected && (
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
            <div className="flex items-center gap-2 text-sm font-semibold mb-3">
              <span className="w-2 h-2 rounded-full bg-lime" />
              Current status
            </div>
            <p className="text-sm text-muted leading-relaxed mb-6">
              {instructions[selected]}
            </p>
            <Link
              href="/clinic"
              className="inline-flex items-center gap-2 bg-lime text-white px-5 py-2.5 rounded-md font-bold text-sm hover:bg-[#64131f] transition-colors"
            >
              Open custody clinic
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                <path d="M6 3L11 8L6 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </Link>
          </div>
        )}

        <div className="mt-12 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            What counts as a trace?
          </div>
          <p className="text-sm text-muted leading-relaxed">
            A trace is the step-by-step record of one agentic workflow run: prompts or messages,
            model calls, tool calls, token usage, retries, latency, and outputs. The live browser
            analyzer expects legacy engine JSON. Other formats are trace-shape targets being tested next.
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
