# RunLeak Analyzer (MVP)

A local CLI tool that detects costly repeated context patterns in agentic software traces.

**This is a synthetic benchmark tool. Not customer data. Not a hosted product.**
**No external LLM APIs. No database. No auth. No telemetry.**

## Current Status

**Proof level**: Synthetic benchmark. The detector works on hand-crafted traces
with known patterns. Import adapters handle LangSmith-like and OTel GenAI-like
shapes. Redaction scans for secrets. 37 tests passing.

## What This Proves

- Repeated-context detection works in a controlled environment
- Block ID matching and text similarity matching both detect the pattern
- Cost attribution clarifies that detected waste ≠ total savings
- Import adapters can convert LangSmith-like and OTel-like fixture shapes
- Redaction can find and replace 11+ secret types

## What This Does NOT Prove

- These results generalize to real production traces
- The detector finds all repeated-context patterns in noisy data
- Import adapters handle all real-world LangSmith or OTel exports
- The MVP detects all types of agent cost leaks
- RunLeak saves teams money (no customer data exists yet)

## Quick Start

```bash
npm install
npm run analyze -- cases/001-repeated-context/bad_trace.json
```

Reports are written to `reports/` as Markdown and JSON.

## Commands

| Command | Description |
|---------|-------------|
| `npm run analyze <trace.json>` | Analyze a trace for cost leaks |
| `npm run compare <bad.json> <fixed.json>` | Compare bad vs fixed trace |
| `npm run validate <trace.json>` | Validate trace file format |
| `npm run import -- --format <f> --input <file>` | Import external trace format |
| `npm run redact -- --input <file> --output <file>` | Redact secrets from trace |
| `npm run test` | Run test suite |

### Import Formats

- `langsmith-like` — LangSmith run tree-shaped JSON (experimental)
- `otel-genai-like` — OTel GenAI span tree-shaped JSON (experimental)
- `generic-json` — Loose JSON with a steps array

See `docs/import-formats.md` for details.

---

## How to Run the Demo

```bash
# Step 1: Run tests
npm run test

# Step 2: Validate a trace
npm run validate -- cases/001-repeated-context/bad_trace.json

# Step 3: Analyze for repeated context
npm run analyze -- cases/001-repeated-context/bad_trace.json

# Step 4: Compare bad vs fixed
npm run compare -- cases/001-repeated-context/bad_trace.json cases/001-repeated-context/fixed_trace.json

# Step 5: Redact secrets
npm run redact -- --input cases/006-redaction/dirty_trace.json --output redacted.json

# Step 6: Import and analyze external format
npm run import -- --format langsmith-like --input cases/004-langsmith-like-repeated-context/source_trace.json
npm run analyze -- cases/004-langsmith-like-repeated-context/imported_output.json
```

See `docs/demo-script.md` for a full walkthrough.
See `examples/terminal-demo-output.md` for exact expected output.

---

## How to Redact a Trace Before Sharing

```bash
npm run redact -- --input your_trace.json --output clean_trace.json
```

What gets redacted:
- OpenAI/Anthropic/Stripe/AWS/Supabase keys
- GitHub tokens, bearer tokens, JWTs
- Private keys
- Emails, phone numbers
- Fields named password, api_key, secret, token, authorization

See `docs/redaction.md` for full details.
See `examples/sample-redaction-before-after.md` for a visual example.

---

## How to Submit a Trace for Private Analysis

1. **Redact** your trace: `npm run redact -- --input trace.json --output clean.json`
2. **Review** the output to confirm no sensitive data remains
3. **Submit** via GitHub issue or email

Accepted formats:
- Redacted RunLeak native trace
- LangSmith-like export
- Langfuse-like export (if available)
- OpenTelemetry-style spans
- Raw model/tool call logs

See `docs/real-trace-request.md` for full submission guidelines.

---

## Claims We Do NOT Make

- "RunLeak saves teams money" — no customer data exists to support this
- "RunLeak cuts AI costs by X%" — no customer benchmarks
- "RunLeak works with LangSmith/Langfuse/OpenTelemetry" — adapters handle "like" fixture shapes only
- "RunLeak is enterprise-ready" — no SOC 2, encryption audit, or RBAC
- "RunLeak detects all agentic software cost leaks" — only repeated context is implemented

See `docs/claims-policy.md` for the full policy.
See `docs/public-posting-guidelines.md` for what can be posted publicly.

---

## What It Detects

The MVP detects **repeated context**: the same large context block (≥3,000 tokens)
fed to the model in 3+ consecutive calls. First occurrence is not counted as waste.

Detection modes:
- **block_id**: Matches prompt blocks by their `block_id` field
- **text_similarity**: Matches by normalized cosine similarity (threshold 0.85)
- **block_id_and_similarity**: Both match — highest confidence

**Cost attribution**: Detected repeated-context waste does **not** equal total
potential savings. When comparing bad and fixed traces, the report shows the
total cost delta, detected waste, and unattributed delta with an explicit note.

---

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
  adapters/
    runleakTrace.ts               — Native trace factory
    langsmithLikeAdapter.ts       — LangSmith-like import (experimental)
    otelGenAIAdapter.ts           — OTel GenAI-like import (experimental)
    genericJsonAdapter.ts         — Generic JSON import (experimental)
    adapterRegistry.ts            — Adapter dispatch
  redaction/
    secretPatterns.ts             — Regex patterns for secrets
    redactTrace.ts                — Recursive string redaction
  index.ts                        — CLI entry point
cases/
  001-repeated-context/           — Basic repeated context (block_id)
  002-repeated-context-no-block-id/ — Repeated context (text similarity only)
  003-false-positive-boilerplate/ — False positive avoidance test
  004-langsmith-like-repeated-context/ — LangSmith import + detection
  005-otel-genai-like-repeated-context/ — OTel GenAI import + detection
  006-redaction/                  — Secret redaction test
docs/
  claims-policy.md                — What RunLeak can and can't claim
  trace-format.md                 — Trace JSON format specification
  proof-methodology.md            — How detection works, limitations
  import-formats.md               — External format import documentation
  redaction.md                    — Secret redaction documentation
  proof-package.md                — Proof package overview and commands
  real-trace-request.md           — How to submit traces for analysis
  demo-script.md                  — Script for recording proof video
  public-posting-guidelines.md    — What can be posted publicly
  anonymized-case-study-template.md — Template for case studies
examples/
  terminal-demo-output.md         — Exact command outputs
  sample-redaction-before-after.md — Redaction visual example
  sample-import-output.md         — Import pipeline example
  sample-compare-output.md        — Compare report explanation
```

## License

MIT
