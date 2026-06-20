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
    "Export the run as JSON from the LangSmith dashboard. RunLeak ships a LangSmith-like import fixture and a CLI adapter for that fixture shape. Official LangSmith integration is not built yet — for a real run, send the redacted JSON via the Trace Clinic.",
  langfuse:
    "Export the trace as JSON from Langfuse. RunLeak does not have an official Langfuse adapter today — the LangSmith-like fixture shape is the closest contract. For a real run, send the redacted JSON via the Trace Clinic.",
  "openai-agents":
    "Capture the OpenAI Agents SDK trace JSON. There is no official OpenAI Agents adapter yet. Redact and send the trace via the Trace Clinic.",
  otel:
    "Export OpenTelemetry GenAI spans as JSON. RunLeak ships an OTel GenAI-like import fixture and a CLI adapter for that fixture shape. Custom OTel collectors may need a small format tweak.",
  "vercel-ai":
    "Enable experimental_telemetry on the Vercel AI SDK. The SDK emits OTel-compatible spans. Export from your collector and use the OTel GenAI-like fixture as the contract.",
  custom:
    "Any JSON log with per-step model calls (model, input_tokens, output_tokens, prompts, tool calls) can be adapted. Easiest path: massage it into the LangSmith-like or OTel GenAI-like fixture shape.",
  "not-sure":
    "Send whatever you have — redacted — via the Trace Clinic. If there are model calls with token counts, RunLeak can usually adapt it.",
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
            How did you build your agent?
          </h1>
          <p className="text-sm text-muted leading-relaxed">
            Pick your stack. RunLeak today has working import adapters for two fixture shapes — a
            LangSmith-like JSON shape and an OpenTelemetry GenAI-like JSON shape. Hosted official
            integrations are not built yet.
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
              How to send it
            </div>
            <p className="text-sm text-muted leading-relaxed mb-6">
              {instructions[selected]}
            </p>
            <Link
              href="/clinic"
              className="inline-flex items-center gap-2 bg-lime text-black px-5 py-2.5 rounded-md font-bold text-sm hover:bg-[#b8e030] transition-colors"
            >
              Send to Trace Clinic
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
            A trace is the step-by-step receipt for one agent run: prompts, model calls, tool
            calls, retries, retrieved context, token usage, latency, errors, and final output.
            RunLeak&apos;s import adapters read JSON in a LangSmith-like or OTel GenAI-like shape.
            Other formats can usually be coerced into either shape.
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
