import { argv, exit } from "process";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import type { AgentTrace } from "./types.js";
import { loadTrace } from "./loadTrace.js";
import { validateTrace } from "./validateTrace.js";
import { detectRepeatedContext } from "./detectors/repeatedContextDetector.js";
import { generateMarkdownReport } from "./report/generateMarkdownReport.js";
import { generateJsonReport } from "./report/generateJsonReport.js";
import { compareRuns, formatCompareTable } from "./compare/compareRuns.js";
import { calculateTraceCost } from "./costEngine.js";
import { importTrace, listAdapters } from "./adapters/adapterRegistry.js";
import { redactTrace } from "./redaction/redactTrace.js";

function main() {
  const args = argv.slice(2);
  const command = args[0];

  if (!command) {
    console.error("Usage: runleak <analyze|compare|validate|import|redact> [args...]");
    console.error("  analyze <trace.json>    — analyze a trace for leaks");
    console.error("  compare <bad> <fixed>   — compare a bad vs fixed trace");
    console.error("  validate <trace.json>   — validate a trace file format");
    console.error("  import --format <f> --input <file> --output <file>   — import external trace");
    console.error("  redact --input <file> --output <file>   — redact secrets from a trace");
    exit(1);
  }

  switch (command) {
    case "analyze":
      return handleAnalyze(args.slice(1));
    case "compare":
      return handleCompare(args.slice(1));
    case "validate":
      return handleValidate(args.slice(1));
    case "import":
      return handleImport(args.slice(1));
    case "redact":
      return handleRedact(args.slice(1));
    default:
      console.error(`Unknown command: ${command}`);
      exit(1);
  }
}

function parseFlagArgs(args: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("--")) {
      const key = args[i].slice(2);
      const val = args[i + 1];
      if (val && !val.startsWith("--")) {
        flags[key] = val;
        i++;
      } else {
        flags[key] = "true";
      }
    }
  }
  return flags;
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

function handleImport(args: string[]) {
  const flags = parseFlagArgs(args);
  const format = flags["format"];
  const input = flags["input"];
  const output = flags["output"];

  if (!format || !input) {
    console.error("Usage: runleak import --format <adapter> --input <file> [--output <file>]");
    console.error(`Available adapters: ${listAdapters().join(", ")}`);
    exit(1);
  }

  if (!(listAdapters() as string[]).includes(format)) {
    console.error(`Unknown format: ${format}. Available: ${listAdapters().join(", ")}`);
    exit(1);
  }

  try {
    const adapterName = format as "langsmith-like" | "otel-genai-like" | "generic-json";
    const result = importTrace(adapterName, input);

    const outputStr = JSON.stringify(result.trace, null, 2);

    if (output) {
      writeFileSync(output, outputStr, "utf-8");
      console.log(`Imported ${format} trace written to ${output}`);
    } else {
      console.log(outputStr);
    }

    console.log(`\nImport summary:`);
    console.log(`  Format: ${format}`);
    console.log(`  Model calls: ${result.trace.model_calls}`);
    console.log(`  Tool calls: ${result.trace.tool_calls}`);
    console.log(`  Input tokens: ${result.trace.total_input_tokens.toLocaleString()}`);
    console.log(`  Estimated cost: $${result.trace.estimated_total_cost_usd.toFixed(2)}`);
  } catch (err) {
    console.error("Import error:", (err as Error).message);
    exit(1);
  }
}

function handleRedact(args: string[]) {
  const flags = parseFlagArgs(args);
  const input = flags["input"];
  const output = flags["output"];

  if (!input) {
    console.error("Usage: runleak redact --input <file> [--output <file>]");
    exit(1);
  }

  try {
    const raw = readFileSync(input, "utf-8");
    const data = JSON.parse(raw);
    const { redacted, summary } = redactTrace(data);

    if (output) {
      writeFileSync(output, JSON.stringify(redacted, null, 2), "utf-8");
      console.log(`Redacted trace written to ${output}`);
    } else {
      console.log(JSON.stringify(redacted, null, 2));
    }

    console.log(`\nRedaction summary:`);
    console.log(`  Total redactions: ${summary.total_redactions}`);
    for (const [type, count] of Object.entries(summary.by_type)) {
      console.log(`    ${type}: ${count}`);
    }
  } catch (err) {
    console.error("Redaction error:", (err as Error).message);
    exit(1);
  }
}

main();
