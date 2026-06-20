# RunLeak Proof Package

**Status**: Synthetic benchmark proof. Not customer data.

## Current Proof Level

RunLeak currently demonstrates detection capabilities using:

- **Synthetic traces** — hand-crafted agentic software traces with known repeated-context patterns
- **Adapter-like test fixtures** — LangSmith-shaped and OTel GenAI-shaped traces that simulate real-world import flows

All traces are labeled: *"Synthetic benchmark trace. Not customer data."*

## Commands to Reproduce the Demo

```bash
# 1. Run the test suite
npm run test

# 2. Validate a trace file format
npm run validate -- cases/001-repeated-context/bad_trace.json

# 3. Analyze a bad trace for repeated context
npm run analyze -- cases/001-repeated-context/bad_trace.json

# 4. Compare a bad vs fixed trace
npm run compare -- cases/001-repeated-context/bad_trace.json cases/001-repeated-context/fixed_trace.json

# 5. Redact secrets from a trace
npm run redact -- --input cases/006-redaction/dirty_trace.json --output redacted.json

# 6. Import a LangSmith-like trace
npm run import -- --format langsmith-like --input cases/004-langsmith-like-repeated-context/source_trace.json

# 7. Analyze the imported trace
npm run analyze -- cases/004-langsmith-like-repeated-context/imported_output.json

# 8. Import an OTel GenAI-like trace
npm run import -- --format otel-genai-like --input cases/005-otel-genai-like-repeated-context/source_trace.json

# 9. Analyze the imported OTel trace
npm run analyze -- cases/005-otel-genai-like-repeated-context/imported_output.json
```

## Expected Outputs

See `examples/terminal-demo-output.md` for exact command outputs.

Key expectations:
- `npm run test` — 37 tests passed, 0 failed
- `analyze` on a bad trace — finds 1 repeated-context finding with block ID, token count, occurrences, and estimated waste
- `compare` — shows cost attribution table with total delta, detected waste, and unattributed delta
- `redact` — replaces secrets with placeholders, reports count by type
- `import` + `analyze` on imported traces — adapter converts and detector finds pattern

## Caveats

1. **Synthetic data only.** All traces are generated. Real agentic software traces may differ in structure, scale, and noise level.
2. **Single detector.** The MVP only detects repeated context. Other leak types are not yet implemented.
3. **Default thresholds.** Detection uses `minOccurrences=3`, `minBlockTokens=3000`, `minWasteCost=$0.05`, `similarityThreshold=0.85`. Real workloads may need tuning.
4. **Cost assumptions.** Waste estimates use listed model pricing (gpt-4o: $2.50/M input tokens). Actual costs depend on your contract, caching, and batching.
5. **Adapter limitations.** Import adapters are experimental. They handle known shapes but not all real-world LangSmith or OTel GenAI exports.

## Why Cost Attribution Matters

The compare report shows three numbers:

```
Total cost delta:       $0.68
Detected waste:         $0.18
Unattributed delta:     $0.50
```

The detected waste ($0.18) is the cost of sending the same 18,420-token block 4 extra times. The unattributed delta ($0.50) comes from other improvements in the fixed run (fewer model calls, fewer tool calls, lower total tokens). **Presenting only the detected waste as "savings" would be misleading.**

## Why Synthetic Proof Is Not Customer Proof

- Synthetic traces have known patterns placed deliberately
- Real traces have noise, partial data, missing fields, and unexpected shapes
- Real pricing varies (reserved capacity, custom contracts, caching)
- Real-world adoption requires integration with actual agent frameworks

This package proves the detection approach works in a controlled environment. Real traces are needed to validate against production conditions.
