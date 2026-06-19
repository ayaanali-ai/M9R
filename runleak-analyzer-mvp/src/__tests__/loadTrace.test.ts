import { describe, it, expect } from "vitest";
import { loadTrace } from "../loadTrace.js";
import { validateTrace } from "../validateTrace.js";
import { join } from "path";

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
  it("validates a correct trace", () => {
    const trace = loadTrace(join(__dirname, "..", "..", "cases", "001-repeated-context", "bad_trace.json"));
    const result = validateTrace(trace, "bad_trace.json");
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("rejects a trace with invalid run_type", () => {
    const trace = loadTrace(join(__dirname, "..", "..", "cases", "001-repeated-context", "bad_trace.json"));
    (trace as any).run_type = "invalid";
    const result = validateTrace(trace, "test.json");
    expect(result.valid).toBe(false);
    expect(result.errors.some((e: string) => e.includes("run_type"))).toBe(true);
  });
});
