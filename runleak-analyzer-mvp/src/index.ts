import { argv, exit } from "process";
import { readFileSync, existsSync, mkdirSync, writeFileSync, readdirSync, statSync } from "fs";
import { join, dirname } from "path";
import type { AgentTrace } from "./types.js";
import { loadTrace } from "./loadTrace.js";
import { validateTrace } from "./validateTrace.js";
import { detectRepeatedContext } from "./detectors/repeatedContextDetector.js";
import { generateMarkdownReport } from "./report/generateMarkdownReport.js";
import { generateJsonReport } from "./report/generateJsonReport.js";
import { compareRuns, formatCompareTable } from "./compare/compareRuns.js";
import { calculateTraceCost } from "./costEngine.js";

function main() {
  const args = argv.slice(2);
  const command = args[0];

  if (!command) {
    console.error("Usage: runleak <analyze|compare|validate> [args...]");
    console.error("  analyze <trace.json>    — analyze a trace for leaks");
    console.error("  compare <bad> <fixed>   — compare a bad vs fixed trace");
    console.error("  validate <trace.json>   — validate a trace file format");
    exit(1);
  }

  switch (command) {
    case "analyze":
      return handleAnalyze(args.slice(1));
    case "compare":
      return handleCompare(args.slice(1));
    case "validate":
      return handleValidate(args.slice(1));
    default:
      console.error(`Unknown command: ${command}`);
      exit(1);
  }
}

function handleAnalyze(pathArgs: string[]) {
  if (pathArgs.length < 1) {
    console.error("Usage: runleak analyze <trace.json>");
    exit(1);
  }

  for (const tracePath of pathArgs) {
    try {
      const trace = loadTrace(tracePath);
      const cost = calculateTraceCost(trace);
      const findings = detectRepeatedContext(trace);

      const result = {
        trace_path: tracePath,
        trace,
        findings,
        detected_model_calls: trace.steps.filter((s) => s.type === "model_call").length,
        detected_tool_calls: trace.steps.filter((s) => s.type === "tool_call").length,
        detected_retries: trace.steps.filter((s) => s.type === "retry").length,
        total_input_tokens: trace.total_input_tokens,
        total_output_tokens: trace.total_output_tokens,
        estimated_total_cost: cost,
        generated_at: new Date().toISOString(),
      };

      const markdown = generateMarkdownReport(result);
      const json = generateJsonReport(result);

      const outName = trace.case_id || "unknown";
      const reportsDir = join(process.cwd(), "reports");
      if (!existsSync(reportsDir)) {
        mkdirSync(reportsDir, { recursive: true });
      }

      const mdPath = join(reportsDir, `${outName}-report.md`);
      const jsonPath = join(reportsDir, `${outName}-report.json`);
      writeFileSync(mdPath, markdown, "utf-8");
      writeFileSync(jsonPath, json, "utf-8");

      console.log(`\n=== RunLeak Report: ${outName} ===`);
      console.log(`Task: ${trace.task}`);
      console.log(`Findings: ${findings.length}`);
      for (const f of findings) {
        console.log(`  - ${f.leak_type} (${f.severity})`);
        console.log(`    method: ${f.detection_method} | confidence: ${f.confidence}`);
        console.log(`    block: "${f.block_id}" (${f.block_estimated_tokens.toLocaleString()} tokens × ${f.occurrences} occurrences)`);
        console.log(`    waste: ~$${f.estimated_waste_usd.toFixed(2)} (${f.cost_assumptions.waste_tokens.toLocaleString()} excess tokens × $${f.cost_assumptions.input_price_per_million}/M)`);
        console.log(`    first occurrence: ${f.first_occurrence_step} | wasted: ${f.wasted_occurrence_steps.join(", ")}`);
      }
      console.log(`\nReports written:`);
      console.log(`  ${mdPath}`);
      console.log(`  ${jsonPath}`);
    } catch (err) {
      console.error(`Error analyzing ${tracePath}:`, (err as Error).message);
    }
  }
}

function handleCompare(pathArgs: string[]) {
  if (pathArgs.length < 2) {
    console.error("Usage: runleak compare <bad_trace.json> <fixed_trace.json>");
    exit(1);
  }

  try {
    const badTrace = loadTrace(pathArgs[0]);
    const fixedTrace = loadTrace(pathArgs[1]);
    const result = compareRuns(badTrace, fixedTrace, pathArgs[0], pathArgs[1]);
    const table = formatCompareTable(result);
    console.log(table);

    const reportsDir = join(process.cwd(), "reports");
    if (!existsSync(reportsDir)) {
      mkdirSync(reportsDir, { recursive: true });
    }
    const comparePath = join(reportsDir, "compare-report.md");
    writeFileSync(comparePath, table, "utf-8");
    console.log(`\nComparison report written: ${comparePath}`);
  } catch (err) {
    console.error("Compare error:", (err as Error).message);
    exit(1);
  }
}

function handleValidate(pathArgs: string[]) {
  if (pathArgs.length < 1) {
    console.error("Usage: runleak validate <trace.json>");
    exit(1);
  }

  for (const tracePath of pathArgs) {
    try {
      const trace = loadTrace(tracePath);
      const v = validateTrace(trace, tracePath);
      if (v.valid) {
        console.log(`✓ ${tracePath} — valid`);
      } else {
        console.error(`✗ ${tracePath} — ${v.errors.length} error(s):`);
        for (const e of v.errors) {
          console.error(`    • ${e}`);
        }
      }
    } catch (err) {
      console.error(`✗ ${tracePath} — ${(err as Error).message}`);
    }
  }
}

main();
