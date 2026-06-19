import { describe, it, expect } from "vitest";
import { loadTrace } from "../loadTrace.js";
import { compareRuns, formatCompareTable } from "../compare/compareRuns.js";
import { join } from "path";
import { generateMarkdownReport } from "../report/generateMarkdownReport.js";
import { generateJsonReport } from "../report/generateJsonReport.js";
import { calculateTraceCost } from "../costEngine.js";
import { detectRepeatedContext } from "../detectors/repeatedContextDetector.js";

const casesDir = join(__dirname, "..", "..", "cases");

describe("compareRuns", () => {
  const badTrace = loadTrace(join(casesDir, "001-repeated-context", "bad_trace.json"));
  const fixedTrace = loadTrace(join(casesDir, "001-repeated-context", "fixed_trace.json"));

  it("returns a compare result with differences", () => {
    const result = compareRuns(badTrace, fixedTrace, "bad.json", "fixed.json");
    expect(result.cost_difference_usd).toBeGreaterThan(0);
    expect(result.input_token_reduction).toBeGreaterThan(0);
    expect(result.model_call_reduction).toBeGreaterThan(0);
    expect(result.waste_percent).toBeGreaterThan(0);
  });

  it("detects leaks in the bad trace", () => {
    const result = compareRuns(badTrace, fixedTrace, "bad.json", "fixed.json");
    expect(result.findings.length).toBeGreaterThan(0);
  });

  it("1. calculates total cost delta correctly", () => {
    const result = compareRuns(badTrace, fixedTrace, "bad.json", "fixed.json");
    const expected = badTrace.estimated_total_cost_usd - fixedTrace.estimated_total_cost_usd;
    expect(result.attribution.total_cost_delta_usd).toBeCloseTo(expected, 4);
    expect(result.attribution.total_cost_delta_usd).toBeCloseTo(0.68, 2);
  });

  it("2. calculates detected waste correctly", () => {
    const result = compareRuns(badTrace, fixedTrace, "bad.json", "fixed.json");
    const findings = detectRepeatedContext(badTrace);
    const expected = findings.reduce((sum, f) => sum + f.estimated_waste_usd, 0);
    expect(result.attribution.detected_waste_usd).toBeCloseTo(expected, 4);
    expect(result.attribution.detected_waste_usd).toBeGreaterThan(0);
  });

  it("3. calculates unattributed delta correctly", () => {
    const result = compareRuns(badTrace, fixedTrace, "bad.json", "fixed.json");
    const expected = result.attribution.total_cost_delta_usd - result.attribution.detected_waste_usd;
    expect(result.attribution.unattributed_delta_usd).toBeCloseTo(expected, 4);
    expect(result.attribution.unattributed_delta_usd).toBeGreaterThan(result.attribution.detected_waste_usd);
  });

  it("attribution note mentions all three values", () => {
    const result = compareRuns(badTrace, fixedTrace, "bad.json", "fixed.json");
    const note = result.attribution.attribution_note;
    expect(note).toContain(result.attribution.detected_waste_usd.toFixed(2));
    expect(note).toContain(result.attribution.unattributed_delta_usd.toFixed(2));
    expect(note).toContain(result.attribution.total_cost_delta_usd.toFixed(2));
    expect(note).toContain("does not claim");
  });
});

describe("formatCompareTable", () => {
  it("4. includes the attribution warning in compare report", () => {
    const badTrace = loadTrace(join(casesDir, "001-repeated-context", "bad_trace.json"));
    const fixedTrace = loadTrace(join(casesDir, "001-repeated-context", "fixed_trace.json"));
    const result = compareRuns(badTrace, fixedTrace, "bad.json", "fixed.json");
    const table = formatCompareTable(result);
    expect(table).toContain("Cost Attribution");
    expect(table).toContain("Total cost delta");
    expect(table).toContain("Detected repeated-context waste");
    expect(table).toContain("Unattributed delta");
    expect(table).toContain("does not claim");
  });
});

describe("generateMarkdownReport", () => {
  it("includes cost caveat in single-trace report", () => {
    const trace = loadTrace(join(casesDir, "001-repeated-context", "bad_trace.json"));
    const cost = calculateTraceCost(trace);
    const findings = detectRepeatedContext(trace);
    const result = {
      trace_path: "test.json",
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
    const report = generateMarkdownReport(result);
    expect(report).toContain("Cost Caveat");
    expect(report).toContain("not represent total potential savings");
  });
});

describe("generateJsonReport", () => {
  it("5. includes cost_caveat field", () => {
    const trace = loadTrace(join(casesDir, "001-repeated-context", "bad_trace.json"));
    const findings = detectRepeatedContext(trace);
    const result = {
      trace_path: "test.json",
      trace,
      findings,
      detected_model_calls: trace.steps.filter((s) => s.type === "model_call").length,
      detected_tool_calls: trace.steps.filter((s) => s.type === "tool_call").length,
      detected_retries: trace.steps.filter((s) => s.type === "retry").length,
      total_input_tokens: trace.total_input_tokens,
      total_output_tokens: trace.total_output_tokens,
      estimated_total_cost: 0,
      generated_at: new Date().toISOString(),
    };
    const json = JSON.parse(generateJsonReport(result));
    expect(json.cost_caveat).toBeDefined();
    expect(json.cost_caveat).toContain("does not represent total potential savings");
  });
});
