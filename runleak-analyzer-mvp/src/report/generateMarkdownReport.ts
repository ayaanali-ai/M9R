import type { AnalysisResult } from "../types.js";
import { formatUsd } from "../utils/currency.js";

export function generateMarkdownReport(result: AnalysisResult): string {
  const lines: string[] = [];

  lines.push("# RunLeak Report — Repeated Context Leak");
  lines.push("");
  lines.push("**Synthetic benchmark trace. Not customer data.**");
  lines.push("");
  lines.push("---");
  lines.push("");
  lines.push("## Run Summary");
  lines.push("");
  lines.push(`| Metric | Value |`);
  lines.push(`|---|---|`);
  lines.push(`| Case | ${result.trace.case_id} |`);
  lines.push(`| Task | ${result.trace.task} |`);
  lines.push(`| Model calls | ${result.detected_model_calls} |`);
  lines.push(`| Tool calls | ${result.detected_tool_calls} |`);
  lines.push(`| Retries | ${result.detected_retries} |`);
  lines.push(`| Input tokens | ${result.total_input_tokens.toLocaleString()} |`);
  lines.push(`| Output tokens | ${result.total_output_tokens.toLocaleString()} |`);
  lines.push(`| Estimated total cost | ${formatUsd(result.estimated_total_cost)} |`);

  lines.push("");
  lines.push("---");
  lines.push("");

  if (result.findings.length === 0) {
    lines.push("## Findings");
    lines.push("");
    lines.push("No repeated context leak detected.");
    lines.push("");
    lines.push("### Cost Caveat");
    lines.push("");
    lines.push(
      "This trace was analyzed in isolation without a fixed-run comparison. " +
      "Detected repeated-context waste does not represent total potential savings. " +
      "A full before-and-after comparison requires pairing this trace with a " +
      "fixed version of the same task.",
    );
    return lines.join("\n");
  }

  for (const finding of result.findings) {
    lines.push("## Finding");
    lines.push("");
    lines.push(`### ${finding.leak_type.replace(/_/g, " ")} (${finding.severity})`);
    lines.push("");
    lines.push(`**Detection method:** \`${finding.detection_method}\``);
    lines.push("");
    lines.push(`**Confidence:** ${finding.confidence}`);
    lines.push("");
    lines.push("### Evidence");
    lines.push("");
    lines.push(finding.evidence);
    lines.push("");
    lines.push("### Evidence Table");
    lines.push("");
    lines.push("| Property | Value |");
    lines.push("|---|---|");
    lines.push(`| Block ID | \`${finding.block_id}\` |`);
    lines.push(`| Block estimated tokens | ${finding.block_estimated_tokens.toLocaleString()} |`);
    lines.push(`| Total occurrences | ${finding.occurrences} |`);
    lines.push(`| Repeated occurrences (waste) | ${finding.repeated_occurrences} |`);
    lines.push(`| First occurrence (excluded) | ${finding.first_occurrence_step} |`);
    lines.push(`| Wasted occurrence steps | ${finding.wasted_occurrence_steps.join(", ")} |`);
    lines.push(`| Similarity | ${finding.similarity}% |`);
    lines.push(`| Estimated waste | ${formatUsd(finding.estimated_waste_usd)} |`);

    lines.push("");
    lines.push("### Cost Math");
    lines.push("");
    lines.push(`**Pricing:** ${finding.cost_assumptions.model} at ` +
      `$${finding.cost_assumptions.input_price_per_million}/M input tokens, ` +
      `$${finding.cost_assumptions.output_price_per_million}/M output tokens`);
    lines.push("");
    lines.push(`- Block size: ${finding.cost_assumptions.block_token_count.toLocaleString()} tokens`);
    lines.push(`- Repeated after first occurrence: ${finding.cost_assumptions.repetitions_after_first} time${finding.cost_assumptions.repetitions_after_first > 1 ? "s" : ""}`);
    lines.push(`- Waste tokens: ${finding.cost_assumptions.waste_tokens.toLocaleString()} (${finding.cost_assumptions.block_token_count.toLocaleString()} × ${finding.cost_assumptions.repetitions_after_first})`);
    lines.push(`- Math: (${finding.cost_assumptions.waste_tokens.toLocaleString()} / 1,000,000) × $${finding.cost_assumptions.input_price_per_million} = ${formatUsd(finding.estimated_waste_usd)}`);
    lines.push(`- First occurrence (${finding.first_occurrence_step}) excluded: waste counts only ${finding.cost_assumptions.repetitions_after_first} repetition${finding.cost_assumptions.repetitions_after_first > 1 ? "s" : ""} after first`);
    lines.push(`- Output tokens not counted: waste is on excess input tokens`);
    lines.push("");
    lines.push("*Cost calculations use published model pricing. Estimates depend on available trace metadata.*");
    lines.push("");

    lines.push("### Explanation");
    lines.push("");
    lines.push(finding.explanation);
    lines.push("");

    lines.push("### Recommended Fix");
    lines.push("");
    lines.push(finding.recommended_fix);
  }

  lines.push("");
  lines.push("---");
  lines.push("");
  lines.push("## Cost Caveat");
  lines.push("");
  lines.push(
    "The detected repeated-context waste shown above represents a specific, " +
    "measured inefficiency in this trace. It does not represent total potential " +
    "savings. A full cost comparison requires running a fixed version of the " +
    "same task and comparing total costs. The repeated-context detector explains " +
    "only the waste from re-passing the same large context block — not the " +
    "full cost difference between two runs.",
  );
  lines.push("");
  lines.push("## Limitations");
  lines.push("");
  lines.push("- This is a synthetic benchmark trace, not real customer data.");
  lines.push("- Cost estimates depend on available token metadata and published model pricing.");
  lines.push("- Actual provider pricing, discounts, and caching behavior may differ.");
  lines.push("- RunLeak does not guarantee specific savings.");
  lines.push("");
  lines.push(`*Report generated at ${result.generated_at}*`);
  lines.push("*RunLeak Analyzer MVP v0.1.0*");

  return lines.join("\n");
}
