export interface PromptBlock {
  block_id: string;
  label: string;
  estimated_tokens: number;
  text: string;
  required?: boolean;
  source?: string;
}

export interface TraceStep {
  id: string;
  type: "model_call" | "tool_call" | "retrieval" | "retry" | "cache" | "router";
  model?: string;
  input_tokens: number;
  output_tokens: number;
  estimated_cost_usd: number;
  latency_ms: number;
  prompt_summary?: string;
  prompt_blocks?: PromptBlock[];
  output_summary?: string;
  tool_name?: string;
  notes?: string;
}

export type DataClassification =
  | "synthetic_benchmark"
  | "imported_synthetic_fixture"
  | "redacted_trace"
  | "redacted_user_trace";

export interface AgentTrace {
  case_id: string;
  label: string;
  task: string;
  run_type: "bad" | "fixed";
  data_classification?: DataClassification;
  estimated_total_cost_usd: number;
  total_input_tokens: number;
  total_output_tokens: number;
  model_calls: number;
  tool_calls: number;
  retries: number;
  steps: TraceStep[];
}

export interface CostAssumptions {
  model: string;
  input_price_per_million: number;
  output_price_per_million: number;
  block_token_count: number;
  repetitions_after_first: number;
  waste_tokens: number;
  estimated_waste_usd: number;
  note: string;
}

export interface RepeatedContextFinding {
  leak_type: "repeated_context";
  severity: "critical" | "high" | "medium" | "low";
  detection_method: "block_id" | "text_similarity" | "block_id_and_similarity";
  affected_steps: string[];
  wasted_occurrence_steps: string[];
  evidence: string;
  similarity: number;
  block_id: string;
  block_estimated_tokens: number;
  occurrences: number;
  repeated_block_estimated_tokens: number;
  repeated_occurrences: number;
  first_occurrence_step: string;
  estimated_waste_usd: number;
  cost_assumptions: CostAssumptions;
  confidence: "high" | "medium" | "low";
  explanation: string;
  recommended_fix: string;
}

export interface CostAttribution {
  bad_run_cost_usd: number;
  fixed_run_cost_usd: number;
  total_cost_delta_usd: number;
  detected_waste_usd: number;
  unattributed_delta_usd: number;
  attribution_note: string;
}

export interface AnalysisResult {
  trace_path: string;
  trace: AgentTrace;
  findings: RepeatedContextFinding[];
  detected_model_calls: number;
  detected_tool_calls: number;
  detected_retries: number;
  total_input_tokens: number;
  total_output_tokens: number;
  estimated_total_cost: number;
  generated_at: string;
}

export interface CompareResult {
  bad_trace_path: string;
  fixed_trace_path: string;
  bad_trace: AgentTrace;
  fixed_trace: AgentTrace;
  cost_difference_usd: number;
  input_token_reduction: number;
  output_token_reduction: number;
  model_call_reduction: number;
  tool_call_reduction: number;
  retry_reduction: number;
  waste_percent: number;
  findings: RepeatedContextFinding[];
  attribution: CostAttribution;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  trace_path: string;
}
