import { describe, it, expect } from "vitest";
import { loadTrace } from "../loadTrace.js";
import { validateTrace } from "../validateTrace.js";
import { redactTrace } from "../redaction/redactTrace.js";
import { join } from "path";
import { readFileSync } from "fs";

function tracePath(name: string): string {
  return join(__dirname, "..", "..", "cases", name);
}

describe("loadTrace", () => {
  const badTracePath = join(__dirname, "..", "..", "cases", "001-repeated-context", "bad_trace.json");

  it("loads a valid trace file", () => {
    const trace = loadTrace(badTracePath);
    expect(trace.case_id).toBe("001-repeated-context");
    expect(Array.isArray(trace.steps)).toBe(true);
    expect(trace.steps.length).toBeGreaterThan(0);
  });

  it("throws on missing file", () => {
    expect(() => loadTrace("nonexistent.json")).toThrow("Trace file not found");
  });

  it("throws on trace missing required fields", () => {
    expect(() => loadTrace(join(__dirname, "..", "..", "package.json"))).toThrow("Trace file missing required fields");
  });
});

describe("validateTrace", () => {
  it("validates a synthetic benchmark trace", () => {
    const trace = loadTrace(tracePath("001-repeated-context/bad_trace.json"));
    const result = validateTrace(trace, "bad_trace.json");
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("validates an imported synthetic fixture trace", () => {
    const path = tracePath("004-langsmith-like-repeated-context/imported_output.json");
    const trace = loadTrace(path);
    const result = validateTrace(trace, "imported_output.json");
    expect(result.valid).toBe(true);
  });

  it("validates a redacted trace with preservation", () => {
    const trace: Record<string, unknown> = {
      case_id: "test-redact",
      label: "Redacted trace. Review before sharing.",
      data_classification: "redacted_trace",
      task: "Test redacted trace validation",
      run_type: "bad",
      estimated_total_cost_usd: 0.01,
      total_input_tokens: 100,
      total_output_tokens: 50,
      model_calls: 1,
      tool_calls: 0,
      retries: 0,
      steps: [{ id: "s1", type: "model_call", model: "gpt-4o", input_tokens: 100, output_tokens: 50, estimated_cost_usd: 0.01, latency_ms: 100 }],
    };
    const result = validateTrace(trace as any, "redacted.json");
    expect(result.valid).toBe(true);
  });

  it("rejects a trace with invalid run_type", () => {
    const trace = loadTrace(tracePath("001-repeated-context/bad_trace.json"));
    (trace as any).run_type = "invalid";
    const result = validateTrace(trace, "test.json");
    expect(result.valid).toBe(false);
    expect(result.errors.some((e: string) => e.includes("run_type"))).toBe(true);
  });

  it("rejects a trace with invalid label", () => {
    const trace = loadTrace(tracePath("001-repeated-context/bad_trace.json"));
    (trace as any).label = "Totally made up label";
    const result = validateTrace(trace, "test.json");
    expect(result.valid).toBe(false);
    expect(result.errors.some((e: string) => e.includes("label must be one of"))).toBe(true);
  });
});

describe("redactTrace preservation", () => {
  it("preserves label after redaction", () => {
    const raw = readFileSync(tracePath("006-redaction/dirty_trace.json"), "utf-8");
    const data = JSON.parse(raw);
    const { redacted } = redactTrace(data);
    const r = redacted as Record<string, unknown>;
    expect(r.label).toBe("Synthetic benchmark trace. Not customer data.");
  });

  it("preserves data_classification after redaction", () => {
    const raw = readFileSync(tracePath("006-redaction/dirty_trace.json"), "utf-8");
    const data = JSON.parse(raw);
    const { redacted } = redactTrace(data);
    const r = redacted as Record<string, unknown>;
    expect(r.data_classification).toBe("synthetic_benchmark");
  });

  it("preserves case_id after redaction", () => {
    const raw = readFileSync(tracePath("006-redaction/dirty_trace.json"), "utf-8");
    const data = JSON.parse(raw);
    const { redacted } = redactTrace(data);
    const r = redacted as Record<string, unknown>;
    expect(r.case_id).toBe("006-redaction");
  });

  it("preserves run_type after redaction", () => {
    const raw = readFileSync(tracePath("006-redaction/dirty_trace.json"), "utf-8");
    const data = JSON.parse(raw);
    const { redacted } = redactTrace(data);
    const r = redacted as Record<string, unknown>;
    expect(r.run_type).toBe("bad");
  });

  it("does not alter step IDs after redaction", () => {
    const raw = readFileSync(tracePath("006-redaction/dirty_trace.json"), "utf-8");
    const data = JSON.parse(raw);
    const { redacted } = redactTrace(data);
    const r = redacted as any;
    expect(r.steps[0].id).toBe("step-1");
  });

  it("does not alter token counts after redaction", () => {
    const raw = readFileSync(tracePath("006-redaction/dirty_trace.json"), "utf-8");
    const data = JSON.parse(raw);
    const { redacted } = redactTrace(data);
    const r = redacted as any;
    expect(r.steps[0].input_tokens).toBe(1000);
    expect(r.steps[0].output_tokens).toBe(500);
    expect(r.total_input_tokens).toBe(1000);
    expect(r.total_output_tokens).toBe(500);
  });

  it("does not alter model metadata after redaction", () => {
    const raw = readFileSync(tracePath("006-redaction/dirty_trace.json"), "utf-8");
    const data = JSON.parse(raw);
    const { redacted } = redactTrace(data);
    const r = redacted as any;
    expect(r.steps[0].model).toBe("gpt-4o");
    expect(r.steps[0].type).toBe("model_call");
    expect(r.steps[0].estimated_cost_usd).toBe(0.05);
  });

  it("produces a valid trace that passes validation", () => {
    const raw = readFileSync(tracePath("006-redaction/dirty_trace.json"), "utf-8");
    const data = JSON.parse(raw);
    const { redacted } = redactTrace(data);
    const result = validateTrace(redacted as any, "redacted.json");
    expect(result.valid).toBe(true);
  });
});
