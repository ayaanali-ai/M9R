import type { AgentTrace, ValidationResult } from "./types.js";

const requiredFields: (keyof AgentTrace)[] = [
  "case_id",
  "label",
  "task",
  "run_type",
  "estimated_total_cost_usd",
  "total_input_tokens",
  "total_output_tokens",
  "model_calls",
  "tool_calls",
  "retries",
  "steps",
];

export function validateTrace(trace: AgentTrace, tracePath: string): ValidationResult {
  const errors: string[] = [];

  for (const field of requiredFields) {
    if (trace[field] === undefined || trace[field] === null) {
      errors.push(`Missing required field: ${field}`);
    }
  }

  if (trace.label !== "Synthetic benchmark trace. Not customer data.") {
    errors.push(`label must be "Synthetic benchmark trace. Not customer data."`);
  }

  if (trace.run_type !== "bad" && trace.run_type !== "fixed") {
    errors.push(`run_type must be "bad" or "fixed", got "${trace.run_type}"`);
  }

  if (typeof trace.estimated_total_cost_usd !== "number" || trace.estimated_total_cost_usd < 0) {
    errors.push("estimated_total_cost_usd must be a non-negative number");
  }

  if (!Array.isArray(trace.steps)) {
    errors.push("steps must be an array");
    return { valid: errors.length === 0, errors, trace_path: tracePath };
  }

  const validStepTypes = ["model_call", "tool_call", "retrieval", "retry", "cache", "router"];

  for (let i = 0; i < trace.steps.length; i++) {
    const step = trace.steps[i];
    if (!step.id) errors.push(`steps[${i}]: missing id`);
    if (!step.type) errors.push(`steps[${i}]: missing type`);
    if (step.type && !validStepTypes.includes(step.type)) {
      errors.push(`steps[${i}].type: "${step.type}" is not valid`);
    }
    if (typeof step.input_tokens !== "number" || step.input_tokens < 0) {
      errors.push(`steps[${i}].input_tokens: must be a non-negative number`);
    }
    if (typeof step.output_tokens !== "number" || step.output_tokens < 0) {
      errors.push(`steps[${i}].output_tokens: must be a non-negative number`);
    }
    if (typeof step.estimated_cost_usd !== "number" || step.estimated_cost_usd < 0) {
      errors.push(`steps[${i}].estimated_cost_usd: must be a non-negative number`);
    }
  }

  return { valid: errors.length === 0, errors, trace_path: tracePath };
}
