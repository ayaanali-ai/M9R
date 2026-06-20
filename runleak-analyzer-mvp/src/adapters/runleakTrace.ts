import type { AgentTrace, TraceStep, DataClassification } from "../types.js";

export function createRunleakTrace(params: {
  case_id: string;
  label: string;
  task: string;
  run_type: "bad" | "fixed";
  steps: TraceStep[];
  imported_from?: string;
}): AgentTrace {
  const steps = params.steps;
  const totalInput = steps.reduce((s, st) => s + st.input_tokens, 0);
  const totalOutput = steps.reduce((s, st) => s + st.output_tokens, 0);
  const totalCost = steps.reduce((s, st) => s + st.estimated_cost_usd, 0);
  const modelCalls = steps.filter((s) => s.type === "model_call").length;
  const toolCalls = steps.filter((s) => s.type === "tool_call" || s.type === "retrieval").length;
  const retries = steps.filter((s) => s.type === "retry").length;

  const isImported = !!params.imported_from;

  return {
    case_id: params.case_id,
    label: isImported ? "Imported synthetic fixture. Not customer data." : params.label,
    data_classification: (isImported ? "imported_synthetic_fixture" : undefined) as DataClassification | undefined,
    task: isImported ? `${params.task} (imported via ${params.imported_from})` : params.task,
    run_type: params.run_type,
    estimated_total_cost_usd: Math.round(totalCost * 100) / 100,
    total_input_tokens: totalInput,
    total_output_tokens: totalOutput,
    model_calls: modelCalls,
    tool_calls: toolCalls,
    retries: retries,
    steps,
  };
}
