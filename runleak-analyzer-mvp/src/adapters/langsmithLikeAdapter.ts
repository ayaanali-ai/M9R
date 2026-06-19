import { readFileSync, existsSync } from "fs";
import type { AgentTrace, TraceStep, PromptBlock } from "../types.js";
import { createRunleakTrace } from "./runleakTrace.js";

interface LangSmithRun {
  id: string;
  name?: string;
  run_type: "llm" | "tool" | "chain" | "retriever" | string;
  child_runs?: LangSmithRun[];
  serialized?: { model?: string };
  token_usage?: { input_tokens?: number; output_tokens?: number };
  inputs?: Record<string, unknown>;
  outputs?: Record<string, unknown>;
  start_time?: string;
  end_time?: string;
}

interface LangSmithLikeTrace {
  trace_id?: string;
  session_name?: string;
  run: LangSmithRun;
}

function flattenRuns(run: LangSmithRun): LangSmithRun[] {
  const result: LangSmithRun[] = [];
  if (run.run_type === "chain") {
    if (run.child_runs) {
      for (const child of run.child_runs) {
        result.push(...flattenRuns(child));
      }
    }
    return result;
  }
  result.push(run);
  if (run.child_runs) {
    for (const child of run.child_runs) {
      result.push(...flattenRuns(child));
    }
  }
  return result;
}

function blockIdFromName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "unknown";
}

function extractPromptBlocks(
  inputs: Record<string, unknown>,
  totalInputTokens: number,
): PromptBlock[] {
  const blocks: PromptBlock[] = [];
  const candidates: Array<{ key: string; value: string; length: number }> = [];
  for (const [key, value] of Object.entries(inputs)) {
    if (typeof value === "string" && value.length > 50) {
      candidates.push({ key, value, length: value.length });
    }
  }
  const totalLength = candidates.reduce((s, c) => s + c.length, 0);
  for (const c of candidates) {
    const share = totalLength > 0 ? c.length / totalLength : 0;
    blocks.push({
      block_id: `ls_${blockIdFromName(c.key)}`,
      label: `LangSmith input: ${c.key}`,
      estimated_tokens: Math.max(Math.ceil(c.value.length / 4), Math.round(totalInputTokens * share)),
      text: c.value,
    });
  }
  return blocks;
}

function runToStep(run: LangSmithRun, stepIndex: number): TraceStep {
  const inputTokens = run.token_usage?.input_tokens ?? 0;
  const outputTokens = run.token_usage?.output_tokens ?? 0;
  const costPerMillionInput = 2.5;
  const costPerMillionOutput = 10;
  const estimatedCost = (inputTokens / 1_000_000) * costPerMillionInput
    + (outputTokens / 1_000_000) * costPerMillionOutput;

  const blocks: PromptBlock[] = run.inputs ? extractPromptBlocks(run.inputs, inputTokens) : [];

  const base: TraceStep = {
    id: run.id || `step-${stepIndex + 1}`,
    type: "model_call",
    model: run.serialized?.model || "unknown",
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    estimated_cost_usd: Math.round(estimatedCost * 1000) / 1000,
    latency_ms: 0,
  };

  if (run.run_type === "llm") {
    base.type = "model_call";
    if (blocks.length > 0) {
      base.prompt_blocks = blocks;
    }
  } else if (run.run_type === "tool" || run.run_type === "retriever") {
    base.type = run.run_type === "retriever" ? "retrieval" : "tool_call";
    base.tool_name = run.name || "unknown_tool";
  }

  return base;
}

export function importLangSmithLike(filePath: string): AgentTrace {
  if (!existsSync(filePath)) throw new Error(`File not found: ${filePath}`);

  const raw = readFileSync(filePath, "utf-8");
  const parsed: LangSmithLikeTrace = JSON.parse(raw);

  if (!parsed.run) throw new Error("Invalid LangSmith-like trace: missing top-level 'run'");

  const flatRuns = flattenRuns(parsed.run);
  const steps: TraceStep[] = flatRuns.map(runToStep);

  return createRunleakTrace({
    case_id: parsed.trace_id || "imported-langsmith",
    label: parsed.session_name || "Imported LangSmith-like trace",
    task: parsed.run.name || "imported task",
    run_type: "bad",
    steps,
    imported_from: "langsmith-like",
  });
}
