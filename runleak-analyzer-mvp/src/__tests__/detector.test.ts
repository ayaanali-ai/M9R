import { describe, it, expect } from "vitest";
import { detectRepeatedContext, type RepeatedContextConfig } from "../detectors/repeatedContextDetector.js";
import { loadTrace } from "../loadTrace.js";
import { join } from "path";

const casesDir = join(__dirname, "..", "..", "cases");

function load(caseId: string, file: string) {
  return loadTrace(join(casesDir, caseId, file));
}

describe("detectRepeatedContext — case 001 (block_id match)", () => {
  it("1. detects repeated context with same block_id in bad trace", () => {
    const trace = load("001-repeated-context", "bad_trace.json");
    const findings = detectRepeatedContext(trace);
    expect(findings.length).toBeGreaterThan(0);

    const f = findings[0];
    expect(f.leak_type).toBe("repeated_context");
    expect(f.occurrences).toBeGreaterThanOrEqual(3);
    expect(f.estimated_waste_usd).toBeGreaterThan(0);
    expect(f.block_id).toBe("full_doc_18420");
    expect(f.affected_steps).toContain("step-3");
    expect(f.affected_steps).toContain("step-4");
    expect(f.detection_method).toBe("block_id_and_similarity");
    expect(f.repeated_occurrences).toBe(f.occurrences - 1);
    expect(f.wasted_occurrence_steps.length).toBe(f.repeated_occurrences);
    expect(f.cost_assumptions.model).toBe("gpt-4o");
    expect(f.cost_assumptions.input_price_per_million).toBe(2.5);
    expect(f.cost_assumptions.repetitions_after_first).toBe(f.occurrences - 1);
  });

  it("does not find large repeated context in fixed trace", () => {
    const trace = load("001-repeated-context", "fixed_trace.json");
    const findings = detectRepeatedContext(trace);
    const big = findings.filter((f) => f.block_estimated_tokens >= 3000);
    expect(big.length).toBe(0);
  });

  it("respects config thresholds", () => {
    const trace = load("001-repeated-context", "bad_trace.json");
    const findings = detectRepeatedContext(trace, {
      minOccurrences: 999,
      minBlockTokens: 999999,
      minWasteCost: 999,
      similarityThreshold: 0.99,
    });
    expect(findings.length).toBe(0);
  });

  it("finding includes cost_assumptions with full breakdown", () => {
    const trace = load("001-repeated-context", "bad_trace.json");
    const findings = detectRepeatedContext(trace);
    expect(findings.length).toBeGreaterThan(0);
    const f = findings[0];

    expect(f.cost_assumptions).toBeDefined();
    expect(f.cost_assumptions.model).toBe("gpt-4o");
    expect(f.cost_assumptions.input_price_per_million).toBe(2.5);
    expect(f.cost_assumptions.waste_tokens).toBeGreaterThan(0);
    expect(f.cost_assumptions.block_token_count).toBeGreaterThan(0);
    expect(f.cost_assumptions.repetitions_after_first).toBeGreaterThan(0);
    expect(f.cost_assumptions.estimated_waste_usd).toBeCloseTo(f.estimated_waste_usd, 4);
  });
});

describe("detectRepeatedContext — case 002 (no block_id)", () => {
  it("2. detects repeated context with no block_id but identical text", () => {
    const trace = load("002-repeated-context-no-block-id", "bad_trace.json");
    const findings = detectRepeatedContext(trace);
    expect(findings.length).toBeGreaterThan(0);

    const f = findings[0];
    expect(f.detection_method).toBe("text_similarity");
    expect(f.block_estimated_tokens).toBeGreaterThanOrEqual(18000);
    expect(f.occurrences).toBeGreaterThanOrEqual(3);
    expect(f.affected_steps).toContain("step-1");
    expect(f.affected_steps).toContain("step-2");
    expect(f.affected_steps).toContain("step-3");
    expect(f.estimated_waste_usd).toBeGreaterThan(0.04);
  });

  it("7. does not detect in fixed trace with cached references (no block_id)", () => {
    const trace = load("002-repeated-context-no-block-id", "fixed_trace.json");
    const findings = detectRepeatedContext(trace);
    const big = findings.filter((f) => f.block_estimated_tokens >= 3000);
    expect(big.length).toBe(0);
  });
});

describe("detectRepeatedContext — case 003 (false-positive boilerplate)", () => {
  it("9. does not detect different customer records with similar boilerplate", () => {
    const trace = load("003-false-positive-boilerplate", "trace.json");
    const findings = detectRepeatedContext(trace);
    expect(findings.length).toBe(0);
  });
});

describe("detectRepeatedContext — synthetic edge cases", () => {
  function makeSteps(blockOverrides: Array<{
    id: string;
    blockId?: string;
    text: string;
    tokens: number;
    required?: boolean;
    source?: string;
  }>) {
    return {
      case_id: "test-edge",
      label: "Synthetic benchmark trace. Not customer data.",
      task: "Edge case test",
      run_type: "bad" as const,
      estimated_total_cost_usd: 1.0,
      total_input_tokens: 50000,
      total_output_tokens: 5000,
      model_calls: blockOverrides.length,
      tool_calls: 0,
      retries: 0,
      steps: blockOverrides.map((o) => ({
        id: o.id,
        type: "model_call" as const,
        model: "gpt-4o",
        input_tokens: o.tokens + 100,
        output_tokens: 200,
        estimated_cost_usd: 0.01,
        latency_ms: 1000,
        prompt_blocks: [
          {
            block_id: o.blockId || "",
            label: o.blockId || "unnamed",
            estimated_tokens: o.tokens,
            text: o.text,
            required: o.required,
            source: o.source,
          },
        ],
      })),
    };
  }

  const bigText = "X".repeat(5000);
  const lowMinWaste: RepeatedContextConfig = { minOccurrences: 3, minBlockTokens: 3000, minWasteCost: 0.01, similarityThreshold: 0.85 };

  it("3. detects repeated context with no block_id but 85%+ similar normalized text", () => {
    const textA = "The quick brown fox jumps over the lazy dog near the river bank. ".repeat(80);
    const textB = "The quick brown fox jumps over the sleepy dog near the river bank. ".repeat(80);
    expect(textA.length).toBeGreaterThan(100);
    const trace = makeSteps([
      { id: "s1", text: textA, tokens: 5000 },
      { id: "s2", text: textA, tokens: 5000 },
      { id: "s3", text: textB, tokens: 5000 },
    ]);
    const findings = detectRepeatedContext(trace, lowMinWaste);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].detection_method).toBe("text_similarity");
  });

  it("4. same block_id but different text does not detect unless text is similar", () => {
    const trace = makeSteps([
      { id: "s1", blockId: "my_block", text: bigText + " version A unique content", tokens: 5000 },
      { id: "s2", blockId: "my_block", text: bigText + " version B different content", tokens: 5000 },
      { id: "s3", blockId: "my_block", text: bigText + " version C different content", tokens: 5000 },
    ]);
    const findings = detectRepeatedContext(trace, { ...lowMinWaste, similarityThreshold: 0.99 });
    expect(findings.length).toBe(0);
  });

  it("5. small repeated system instruction under 3000 tokens does not detect", () => {
    const trace = makeSteps([
      { id: "s1", text: "Be helpful assistant.", tokens: 500 },
      { id: "s2", text: "Be helpful assistant.", tokens: 500 },
      { id: "s3", text: "Be helpful assistant.", tokens: 500 },
    ]);
    const findings = detectRepeatedContext(trace, lowMinWaste);
    const small = findings.filter((f) => f.block_estimated_tokens < 3000);
    expect(small.length).toBe(0);
  });

  it("6. required safety instruction (required: true) does not detect", () => {
    const trace = makeSteps([
      { id: "s1", text: bigText, tokens: 5000, required: true },
      { id: "s2", text: bigText, tokens: 5000, required: true },
      { id: "s3", text: bigText, tokens: 5000, required: true },
    ]);
    const findings = detectRepeatedContext(trace, lowMinWaste);
    expect(findings.length).toBe(0);
  });

  it("8. partial repetition below minOccurrences does not detect", () => {
    const trace = makeSteps([
      { id: "s1", text: bigText, tokens: 5000 },
      { id: "s2", text: bigText, tokens: 5000 },
    ]);
    const findings = detectRepeatedContext(trace, lowMinWaste);
    expect(findings.length).toBe(0);
  });

  it("10. tool output dumped into prompts with source=tool_output detects if large and repeated", () => {
    const trace = makeSteps([
      { id: "s1", text: bigText, tokens: 5000, source: "tool_output" },
      { id: "s2", text: bigText, tokens: 5000, source: "tool_output" },
      { id: "s3", text: bigText, tokens: 5000, source: "tool_output" },
    ]);
    const findings = detectRepeatedContext(trace, lowMinWaste);
    expect(findings.length).toBeGreaterThan(0);
  });

  it("finding includes detection_method and wasted_occurrence_steps", () => {
    const trace = makeSteps([
      { id: "s1", text: bigText, tokens: 5000 },
      { id: "s2", text: bigText, tokens: 5000 },
      { id: "s3", text: bigText, tokens: 5000 },
    ]);
    const findings = detectRepeatedContext(trace, lowMinWaste);
    expect(findings.length).toBeGreaterThan(0);
    const f = findings[0];
    expect(f.detection_method).toBeTruthy();
    expect(f.wasted_occurrence_steps).toEqual(["s2", "s3"]);
    expect(f.first_occurrence_step).toBe("s1");
    expect(f.repeated_occurrences).toBe(2);
  });
});
