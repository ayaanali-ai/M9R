# RunLeak Analyzer (MVP)

A local CLI tool that detects costly repeated context patterns in AI-agent traces.

**This is a synthetic benchmark tool. Not customer data. Not a hosted product.**

## Quick Start

```bash
npm install
npm run analyze cases/001-repeated-context/bad_trace.json
```

## Commands

| Command | Description |
|---------|-------------|
| `npm run analyze <trace.json>` | Analyze a trace for cost leaks |
| `npm run compare <bad.json> <fixed.json>` | Compare bad vs fixed trace |
| `npm run validate <trace.json>` | Validate trace file format |
| `npm test` | Run test suite |

## What It Detects

The MVP detects **repeated context**: the same large context block (≥3,000 tokens)
fed to the model in 3+ consecutive calls. First occurrence is not counted as waste.

The first version detected repeated context by `block_id` only. The current version
also supports **normalized text similarity matching** so benchmark traces are not
just labeled for the detector. When `block_id` is missing or unreliable, the
analyzer falls back to pairwise cosine similarity on normalized text (default
threshold 0.85). Both signals can be combined for higher confidence.

**Cost attribution**: Detected repeated-context waste does **not** equal total
potential savings. When comparing a bad and fixed trace, the report shows the
total cost delta, the detected waste, and the unattributed delta. The detected
waste explains only a portion of the cost difference.

## Example Output

```
=== RunLeak Report: 001-repeated-context ===
Findings: 1
  - repeated_context (high): ~$0.18 waste — full_doc_18420
```

Reports are written to `reports/` as Markdown and JSON.

## Project Structure

```
src/
  types.ts                        — TypeScript type definitions
  costEngine.ts                   — Cost calculation from token counts
  loadTrace.ts                    — Load trace JSON from disk
  validateTrace.ts                — Validate trace structure
  detectors/
    repeatedContextDetector.ts    — Repeated context detection logic
  report/
    generateMarkdownReport.ts     — Human-readable report output
    generateJsonReport.ts         — Machine-readable report output
  compare/
    compareRuns.ts               — Bad vs fixed trace comparator
  index.ts                        — CLI entry point
cases/
  001-repeated-context/
    bad_trace.json                — Trace with repeated context leak
    fixed_trace.json              — Same task with context caching fix
    expected_finding.json         — Expected detection results
docs/
  claims-policy.md                — What RunLeak can and can't claim
  trace-format.md                 — Trace JSON format specification
  proof-methodology.md            — How detection works, limitations
```

## License

MIT
