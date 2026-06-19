import { describe, it, expect } from "vitest";
import { normalizeText } from "../utils/normalizeText.js";
import { cosineSimilarity } from "../utils/similarity.js";
import { estimateTokensFromText } from "../utils/tokenizeEstimate.js";
import { formatUsd, formatUsdRange } from "../utils/currency.js";

describe("normalizeText", () => {
  it("lowercases text", () => {
    expect(normalizeText("Hello World")).toBe("hello world");
  });

  it("removes non-alphanumeric chars", () => {
    expect(normalizeText("Hello, World!")).toBe("hello world");
  });

  it("collapses whitespace", () => {
    expect(normalizeText("hello   world")).toBe("hello world");
  });
});

describe("cosineSimilarity", () => {
  it("returns 1 for identical strings", () => {
    const sim = cosineSimilarity("hello world", "hello world");
    expect(sim).toBeCloseTo(1, 3);
  });

  it("returns 0 for completely different strings", () => {
    const sim = cosineSimilarity("abc def", "ghi jkl");
    expect(sim).toBe(0);
  });

  it("returns a value between 0 and 1", () => {
    const sim = cosineSimilarity(
      "the quick brown fox jumps over the lazy dog",
      "the quick brown fox leaps over the sleepy hound",
    );
    expect(sim).toBeGreaterThan(0);
    expect(sim).toBeLessThan(1);
  });
});

describe("estimateTokensFromText", () => {
  it("estimates tokens based on word count * 1.3", () => {
    const tokens = estimateTokensFromText("one two three four five");
    expect(tokens).toBe(7);
  });
});

describe("currency helpers", () => {
  it("formatUsd formats correctly", () => {
    expect(formatUsd(1.5)).toBe("$1.50");
    expect(formatUsd(0.05)).toBe("$0.05");
  });

  it("formatUsdRange formats range", () => {
    expect(formatUsdRange(0.45, 0.68)).toBe("$0.45–$0.68");
  });
});
