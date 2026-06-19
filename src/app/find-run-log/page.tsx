"use client";

import { useState } from "react";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

const stacks = [
  { id: "langchain", label: "LangChain / LangGraph" },
  { id: "langsmith", label: "LangSmith" },
  { id: "langfuse", label: "Langfuse" },
  { id: "openai-agents", label: "OpenAI Agents SDK" },
  { id: "vercel-ai", label: "Vercel AI SDK" },
  { id: "crewai", label: "CrewAI" },
  { id: "autogen", label: "AutoGen" },
  { id: "custom-py", label: "Custom Python" },
  { id: "custom-ts", label: "Custom TypeScript" },
  { id: "not-sure", label: "Not sure" },
];

const instructions: Record<string, string> = {
  langchain:
    "If you use LangSmith for tracing, export your run as JSON from the LangSmith dashboard (Runs → Export). If you log traces manually via LangChain callbacks, capture the serialized Run objects. LangChain traces contain model_name, input_tokens, output_tokens, prompts, tool calls, retries, and latency.",
  langsmith:
    "Go to the LangSmith dashboard, open your project, select a run, and click Export → JSON. The export includes model calls, token usage, prompts, outputs, latency, and error data. RunLeak parses the LangSmith export format directly.",
  langfuse:
    "In the Langfuse dashboard, navigate to Traces, select a trace, and use the export button (JSON format). Langfuse exports include model calls, token usage, prompts, tool calls, costs, and metadata. RunLeak parses the Langfuse export format.",
  "openai-agents":
    "If you use the OpenAI Agents SDK with tracing enabled, export the trace JSON from the dashboard or capture it via the SDK's trace logging. Traces include model calls, function/tool calls, token usage, retries, handoffs, and guardrail results.",
  "vercel-ai":
    "Enable telemetry in your Vercel AI SDK setup (experimental_telemetry). The SDK emits OpenTelemetry-compatible spans. Export as JSON from your telemetry collector or use the Vercel dashboard. Traces include model invocations, tool calls, token counts, and latency.",
  crewai:
    "CrewAI logs execution details to the console by default. Capture the console output or enable structured logging. CrewAI traces show task assignments, tool usage, model calls, and output. RunLeak can parse structured CrewAI logs.",
  autogen:
    "AutoGen agents can output structured logs via the built-in logging configuration. Enable JSON logging in your AutoGen setup. Traces include agent messages, model calls, tool execution, token usage, and conversation history.",
  "custom-py":
    "Add structured logging to your Python agent: log model_name, input_tokens, output_tokens, tool calls, retries, latency, and prompt text for each step. Export as JSON or newline-delimited JSON. RunLeak parses common custom formats.",
  "custom-ts":
    "Add structured logging to your TypeScript agent: log model, input_tokens, output_tokens, tool calls, retries, latency, and prompt text per step. Export as JSON. RunLeak parses common custom formats.",
  "not-sure":
    "Upload anything you have: JSON logs, console output, request logs, OpenAI usage logs, or a redacted run export. RunLeak will check whether it contains model calls, tool calls, token usage, retries, and outputs before analysis.",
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
            Find your run log
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">
            How did you build your agent?
          </h1>
          <p className="text-sm text-muted">
            Select your stack and we&apos;ll show you exactly how to export a trace for analysis.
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
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6 animate-fade-in">
            <div className="flex items-center gap-2 text-sm font-semibold mb-3">
              <span className="w-2 h-2 rounded-full bg-lime" />
              Export instructions
            </div>
            <p className="text-sm text-muted leading-relaxed mb-6">
              {instructions[selected]}
            </p>
            <Link
              href="/demo"
              className="inline-flex items-center gap-2 bg-lime text-black px-5 py-2.5 rounded-md font-bold text-sm hover:bg-[#b8e030] transition-colors"
            >
              Go to analyzer
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                <path d="M6 3L11 8L6 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </Link>
          </div>
        )}

        <div className="mt-12 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Don&apos;t know what a trace is?
          </div>
          <p className="text-sm text-muted leading-relaxed">
            A trace is the receipt for one AI-agent run. It shows the step-by-step execution:
            prompts, model calls, tool calls, retries, retrieved context, token usage, latency,
            errors, and final output. RunLeak accepts traces, run logs, JSON logs, or exports
            from tools like LangSmith, Langfuse, OpenAI Agents SDK, Vercel AI SDK telemetry,
            or custom agent logs.
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
