import { readFileSync, existsSync } from "fs";
import type { AgentTrace, TraceStep, PromptBlock } from "../types.js";
import { createRunleakTrace } from "./runleakTrace.js";

interface OtelSpanEvent {
  name?: string;
  attributes?: Record<string, string>;
}

interface OtelSpan {
  span_id: string;
  parent_span_id?: string;
  name?: string;
  attributes?: Record<string, string | number | boolean>;
  events?: OtelSpanEvent[];
}

interface OtelScopeSpan {
  scope?: { name?: string };
  spans: OtelSpan[];
}

interface OtelResourceSpan {
  resource?: { attributes?: Record<string, string> };
  scope_spans?: OtelScopeSpan[];
}

interface OtelGenAITrace {
  trace_id?: string;
  resource_spans: OtelResourceSpan[];
}

function getAttr(
  attrs: Record<string, string | number | boolean> | undefined,
  key: string
): string | undefined {
  if (!attrs) return undefined;
  const val = attrs[key];
  return val !== undefined ? String(val) : undefined;
}

function isModelCallSpan(span: OtelSpan): boolean {
  const attrs = span.attributes;
  if (!attrs) return false;
  const system = getAttr(attrs, "gen_ai.system");
  const model = getAttr(attrs, "gen_ai.request.model");
  return !!(system || model);
}

function isToolSpan(span: OtelSpan): boolean {
  const name = (span.name || "").toLowerCase();
  return name.includes("tool") || name.includes("retriev");
}

function extractPromptFromEvents(events: OtelSpanEvent[] | undefined): string | undefined {
  if (!events) return undefined;
  for (const e of events) {
    if (e.name === "gen_ai.prompt" && e.attributes) {
      return Object.values(e.attributes).join("\n");
    }
  }
  return undefined;
}

function extractPromptFromAttributes(
  attrs: Record<string, string | number | boolean> | undefined
): string | undefined {
  if (!attrs) return undefined;
  for (const key of ["gen_ai.prompt", "llm.prompt", "prompt"]) {
    const val = attrs[key];
    if (typeof val === "string" && val.length > 0) return val;
  }
  return undefined;
}

function hashText(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(16).slice(0, 8);
}

function spanToStep(span: OtelSpan, stepIndex: number): TraceStep {
  const attrs = span.attributes || {};
  const inputTokensStr = getAttr(attrs, "gen_ai.usage.input_tokens") || "0";
  const outputTokensStr = getAttr(attrs, "gen_ai.usage.output_tokens") || "0";
  const inputTokens = parseInt(inputTokensStr, 10) || 500;
  const outputTokens = parseInt(outputTokensStr, 10) || 200;

  const model = getAttr(attrs, "gen_ai.request.model") || "unknown";

  const costPerMillionInput = 2.5;
  const costPerMillionOutput = 10;
  const estimatedCost = (inputTokens / 1_000_000) * costPerMillionInput
    + (outputTokens / 1_000_000) * costPerMillionOutput;

  const promptText = extractPromptFromEvents(span.events) || extractPromptFromAttributes(attrs) || undefined;
  const blocks: PromptBlock[] = [];

  if (promptText && promptText.length > 0) {
    blocks.push({
      block_id: `otel_prompt_${hashText(promptText.slice(0, 200))}`,
      label: `OTel prompt: ${model}`,
      estimated_tokens: Math.max(Math.ceil(promptText.length / 4), inputTokens - outputTokens),
      text: promptText,
    });
  }

  const base: TraceStep = {
    id: span.span_id || `step-${stepIndex + 1}`,
    type: "model_call",
    model,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    estimated_cost_usd: Math.round(estimatedCost * 1000) / 1000,
    latency_ms: 0,
  };

  if (isModelCallSpan(span)) {
    base.type = "model_call";
    if (blocks.length > 0) base.prompt_blocks = blocks;
  } else if (isToolSpan(span)) {
    base.type = "tool_call";
    base.tool_name = span.name || "unknown_tool";
  } else {
    base.type = "router";
  }

  return base;
}

function flattenSpans(spans: OtelSpan[]): OtelSpan[] {
  const byParent = new Map<string, OtelSpan[]>();
  const roots: OtelSpan[] = [];

  for (const s of spans) {
    if (!s.parent_span_id || !spans.find(p => p.span_id === s.parent_span_id)) {
      roots.push(s);
    } else {
      const siblings = byParent.get(s.parent_span_id) || [];
      siblings.push(s);
      byParent.set(s.parent_span_id, siblings);
    }
  }

  const result: OtelSpan[] = [];
  function walk(list: OtelSpan[]) {
    for (const s of list) {
      result.push(s);
      const children = byParent.get(s.span_id);
      if (children) walk(children);
    }
  }
  walk(roots);
  return result;
}

export function importOtelGenAI(filePath: string): AgentTrace {
  if (!existsSync(filePath)) throw new Error(`File not found: ${filePath}`);

  const raw = readFileSync(filePath, "utf-8");
  const parsed: OtelGenAITrace = JSON.parse(raw);

  if (!parsed.resource_spans || !Array.isArray(parsed.resource_spans)) {
    throw new Error("Invalid OTel GenAI trace: missing resource_spans");
  }

  const allSpans: OtelSpan[] = [];
  for (const rs of parsed.resource_spans) {
    if (rs.scope_spans) {
      for (const ss of rs.scope_spans) {
        allSpans.push(...ss.spans);
      }
    }
  }

  const ordered = flattenSpans(allSpans);
  const steps: TraceStep[] = ordered.map(spanToStep);

  return createRunleakTrace({
    case_id: parsed.trace_id || "imported-otel",
    label: "Imported OTel GenAI-like trace",
    task: "imported from OTel GenAI spans",
    run_type: "bad",
    steps,
    imported_from: "otel-genai-like",
  });
}
