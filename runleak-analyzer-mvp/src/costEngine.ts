import type { AgentTrace, TraceStep } from "./types.js";

export interface ModelPrice {
  input_price_per_million: number;
  output_price_per_million: number;
}

const defaultModelPrices: Record<string, ModelPrice> = {
  "gpt-4o": { input_price_per_million: 2.5, output_price_per_million: 10 },
  "gpt-4o-mini": { input_price_per_million: 0.15, output_price_per_million: 0.6 },
  "gpt-4.1": { input_price_per_million: 2.5, output_price_per_million: 10 },
  "gpt-4.1-mini": { input_price_per_million: 0.15, output_price_per_million: 0.6 },
  "claude-3.5-sonnet": { input_price_per_million: 3, output_price_per_million: 15 },
  "claude-3-haiku": { input_price_per_million: 0.25, output_price_per_million: 1.25 },
  "claude-4": { input_price_per_million: 3, output_price_per_million: 15 },
};

export function getModelPrice(model: string): ModelPrice {
  const key = model.toLowerCase().trim();
  const found = Object.entries(defaultModelPrices).find(([k]) => key.includes(k) || k.includes(key));
  return found?.[1] ?? { input_price_per_million: 2.5, output_price_per_million: 10 };
}

export function calculateStepCost(step: TraceStep): number {
  if (step.type === "tool_call" || step.type === "retrieval") {
    return step.estimated_cost_usd;
  }
  if (step.estimated_cost_usd > 0) {
    return step.estimated_cost_usd;
  }
  const model = step.model || "gpt-4o";
  const price = getModelPrice(model);
  const inputCost = (step.input_tokens / 1_000_000) * price.input_price_per_million;
  const outputCost = (step.output_tokens / 1_000_000) * price.output_price_per_million;
  return inputCost + outputCost;
}

export function calculateTraceCost(trace: AgentTrace): number {
  return trace.steps.reduce((sum, s) => sum + calculateStepCost(s), 0);
}

export function calculateBlockCost(tokens: number, model: string): number {
  const price = getModelPrice(model);
  return (tokens / 1_000_000) * price.input_price_per_million;
}

export function formatCostDetail(
  inputTokens: number,
  outputTokens: number,
  model: string,
): { input_cost: number; output_cost: number; total: number } {
  const price = getModelPrice(model);
  const inputCost = (inputTokens / 1_000_000) * price.input_price_per_million;
  const outputCost = (outputTokens / 1_000_000) * price.output_price_per_million;
  return { input_cost: inputCost, output_cost: outputCost, total: inputCost + outputCost };
}
