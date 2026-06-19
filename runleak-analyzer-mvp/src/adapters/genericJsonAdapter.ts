import { readFileSync, existsSync } from "fs";
import type { AgentTrace, TraceStep } from "../types.js";
import { createRunleakTrace } from "./runleakTrace.js";

const TYPE_MAP: Record<string, "model_call" | "tool_call" | "retrieval" | "retry" | "cache" | "router"> = {
  llm: "model_call",
  model_call: "model_call",
  model: "model_call",
  tool: "tool_call",
  tool_call: "tool_call",
  retrieval: "retrieval",
  retriever: "retrieval",
  retry: "retry",
  cache: "cache",
  router: "router",
};

function mapType(raw: string | undefined): "model_call" | "tool_call" | "retrieval" | "retry" | "cache" | "router" {
  if (!raw) return "router";
  return TYPE_MAP[raw.toLowerCase()] || "router";
}

interface GenericStep {
  type?: string;
  model?: string;
  input_tokens?: number;
  output_tokens?: number;
  estimated_cost_usd?: number;
  latency_ms?: number;
  id?: string;
  prompt_summary?: string;
  output_summary?: string;
  tool_name?: string;
  notes?: string;
  prompt_blocks?: Array<{
    block_id?: string;
    label?: string;
    estimated_tokens?: number;
    text?: string;
  }>;
}

interface GenericTrace {
  case_id?: string;
  label?: string;
  task?: string;
  run_type?: string;
  steps?: GenericStep[];
}

export function importGenericJson(filePath: string): AgentTrace {
  if (!existsSync(filePath)) throw new Error(`File not found: ${filePath}`);

  const raw = readFileSync(filePath, "utf-8");
  const parsed: GenericTrace = JSON.parse(raw);

  if (!parsed.steps || !Array.isArray(parsed.steps)) {
    throw new Error("Invalid generic JSON trace: missing steps array");
  }

  const steps: TraceStep[] = parsed.steps.map((s, i) => ({
    id: s.id || `step-${i + 1}`,
    type: mapType(s.type),
    model: s.model || "unknown",
    input_tokens: s.input_tokens || 0,
    output_tokens: s.output_tokens || 0,
    estimated_cost_usd: s.estimated_cost_usd || 0,
    latency_ms: s.latency_ms || 0,
    prompt_summary: s.prompt_summary,
    output_summary: s.output_summary,
    tool_name: s.tool_name,
    notes: s.notes,
    prompt_blocks: s.prompt_blocks?.map(b => ({
      block_id: b.block_id || `generic_block_${i}`,
      label: b.label || "Imported block",
      estimated_tokens: b.estimated_tokens || Math.ceil((b.text || "").length / 4),
      text: b.text || "",
    })),
  }));

  const runType = parsed.run_type === "fixed" ? "fixed" : "bad";

  return createRunleakTrace({
    case_id: parsed.case_id || "imported-generic",
    label: parsed.label || "Imported generic JSON trace",
    task: parsed.task || "imported task",
    run_type: runType,
    steps,
    imported_from: "generic-json",
  });
}
