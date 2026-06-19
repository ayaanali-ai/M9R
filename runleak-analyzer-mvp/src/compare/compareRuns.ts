import type { AgentTrace, CompareResult, CostAttribution } from "../types.js";
import { detectRepeatedContext } from "../detectors/repeatedContextDetector.js";

export function compareRuns(
  badTrace: AgentTrace,
  fixedTrace: AgentTrace,
  badPath: string,
  fixedPath: string,
): CompareResult {
  const badCost = badTrace.estimated_total_cost_usd;
  const fixedCost = fixedTrace.estimated_total_cost_usd;
  const totalDelta = badCost - fixedCost;

  const findings = detectRepeatedContext(badTrace);

  const detectedWaste = findings.reduce((sum, f) => sum + f.estimated_waste_usd, 0);
  const unattributedDelta = totalDelta - detectedWaste;

  const attribution: CostAttribution = {
    bad_run_cost_usd: badCost,
    fixed_run_cost_usd: fixedCost,
    total_cost_delta_usd: totalDelta,
    detected_waste_usd: detectedWaste,
    unattributed_delta_usd: unattributedDelta,
    attribution_note:
      "RunLeak's repeated-context detector explains $" +
      detectedWaste.toFixed(2) +
      " of the cost difference in this synthetic trace. The remaining $" +
      unattributedDelta.toFixed(2) +
      " comes from broader changes in the fixed run, including fewer model calls, fewer tool calls, and lower total input tokens. This report does not claim the repeated-context finding alone caused the full $" +
      totalDelta.toFixed(2) +
      " reduction.",
  };

  return {
    bad_trace_path: badPath,
    fixed_trace_path: fixedPath,
    bad_trace: badTrace,
    fixed_trace: fixedTrace,
    cost_difference_usd: totalDelta,
    input_token_reduction: badTrace.total_input_tokens - fixedTrace.total_input_tokens,
    output_token_reduction: badTrace.total_output_tokens - fixedTrace.total_output_tokens,
    model_call_reduction: badTrace.model_calls - fixedTrace.model_calls,
    tool_call_reduction: badTrace.tool_calls - fixedTrace.tool_calls,
    retry_reduction: badTrace.retries - fixedTrace.retries,
    waste_percent:
      badCost > 0
        ? Math.round(((badCost - fixedCost) / badCost) * 100)
        : 0,
    findings,
    attribution,
  };
}

export function formatCompareTable(result: CompareResult): string {
  const lines: string[] = [];
  lines.push("RunLeak Cost Comparison");
  lines.push("");

  const wasteStr = `$${(result.bad_trace.estimated_total_cost_usd - result.fixed_trace.estimated_total_cost_usd).toFixed(2)}`;

  lines.push(`| Metric | Bad Run | Fixed Run | Change |`);
  lines.push(`|---|---|---|---|`);
  lines.push(
    `| Estimated cost | $${result.bad_trace.estimated_total_cost_usd.toFixed(2)} | $${result.fixed_trace.estimated_total_cost_usd.toFixed(2)} | -${wasteStr} |`,
  );
  lines.push(
    `| Input tokens | ${result.bad_trace.total_input_tokens.toLocaleString()} | ${result.fixed_trace.total_input_tokens.toLocaleString()} | -${result.input_token_reduction.toLocaleString()} |`,
  );
  lines.push(
    `| Output tokens | ${result.bad_trace.total_output_tokens.toLocaleString()} | ${result.fixed_trace.total_output_tokens.toLocaleString()} | -${result.output_token_reduction.toLocaleString()} |`,
  );
  lines.push(
    `| Model calls | ${result.bad_trace.model_calls} | ${result.fixed_trace.model_calls} | -${result.model_call_reduction} |`,
  );
  lines.push(
    `| Tool calls | ${result.bad_trace.tool_calls} | ${result.fixed_trace.tool_calls} | -${result.tool_call_reduction} |`,
  );
  lines.push(
    `| Retries | ${result.bad_trace.retries} | ${result.fixed_trace.retries} | -${result.retry_reduction} |`,
  );
  lines.push(
    `| Waste % | — | — | ${result.waste_percent}% |`,
  );

  if (result.findings.length > 0) {
    lines.push("");
    lines.push("### Leak Findings in Bad Trace");
    for (const f of result.findings) {
      lines.push(`- ${f.leak_type} (${f.severity}): ${formatUsd(f.estimated_waste_usd)} waste`);
      lines.push(`  - Detection: ${f.detection_method} | ${f.block_estimated_tokens.toLocaleString()} tokens × ${f.occurrences} occurrences | ${f.cost_assumptions.repetitions_after_first} wasted`);
    }
  }

  lines.push("");
  lines.push("### Cost Attribution");
  lines.push("");
  lines.push(`| Component | Amount |`);
  lines.push(`|---|---|`);
  lines.push(`| Bad run cost | ${formatUsd(result.attribution.bad_run_cost_usd)} |`);
  lines.push(`| Fixed run cost | ${formatUsd(result.attribution.fixed_run_cost_usd)} |`);
  lines.push(`| Total cost delta | ${formatUsd(result.attribution.total_cost_delta_usd)} |`);
  lines.push(`| Detected repeated-context waste | ${formatUsd(result.attribution.detected_waste_usd)} |`);
  lines.push(`| Unattributed delta | ${formatUsd(result.attribution.unattributed_delta_usd)} |`);
  lines.push("");
  lines.push(result.attribution.attribution_note);

  lines.push("");
  lines.push("---");
  lines.push("*Synthetic benchmark trace. Not customer data.*");

  return lines.join("\n");
}

function formatUsd(v: number): string {
  return `$${v.toFixed(2)}`;
}
