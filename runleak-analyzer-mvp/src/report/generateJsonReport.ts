import type { AnalysisResult } from "../types.js";

export function generateJsonReport(result: AnalysisResult): string {
  return JSON.stringify(
    {
      report_type: "RunLeak Analysis Report",
      generated_at: result.generated_at,
      label: "Synthetic benchmark trace. Not customer data.",
      trace: {
        case_id: result.trace.case_id,
        task: result.trace.task,
        run_type: result.trace.run_type,
      },
      detected: {
        model_calls: result.detected_model_calls,
        tool_calls: result.detected_tool_calls,
        retries: result.detected_retries,
        total_input_tokens: result.total_input_tokens,
        total_output_tokens: result.total_output_tokens,
        estimated_total_cost_usd: result.estimated_total_cost,
      },
      findings: result.findings.map((f) => ({
        leak_type: f.leak_type,
        severity: f.severity,
        detection_method: f.detection_method,
        confidence: f.confidence,
        affected_steps: f.affected_steps,
        wasted_occurrence_steps: f.wasted_occurrence_steps,
        block_id: f.block_id,
        block_estimated_tokens: f.block_estimated_tokens,
        occurrences: f.occurrences,
        repeated_occurrences: f.repeated_occurrences,
        similarity_percent: f.similarity,
        estimated_waste_usd: f.estimated_waste_usd,
        cost_assumptions: f.cost_assumptions,
        evidence: f.evidence,
        explanation: f.explanation,
        recommended_fix: f.recommended_fix,
      })),
      cost_caveat:
        "The detected repeated-context waste represents a specific measured " +
        "inefficiency. It does not represent total potential savings. A full " +
        "cost comparison requires a before-and-after trace pair.",
      limitations: [
        "Synthetic benchmark trace, not customer data.",
        "Cost estimates use published pricing; actual costs may differ.",
        "RunLeak does not guarantee specific savings.",
      ],
      version: "0.1.0",
    },
    null,
    2,
  );
}
