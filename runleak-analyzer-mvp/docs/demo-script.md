# Demo Script

Use this script to record a proof video (~5 minutes).

## Setup

```bash
cd runleak-analyzer-mvp
npm install
```

## Step 1: Show the Repository

```
tree -L 2
```

Highlight:
- `src/` — detection engine, CLI, adapters, redaction
- `cases/` — test fixtures (bad traces, fixed traces, import sources)
- `docs/` — claims policy, methodology, trace format

## Step 2: Run Tests

```bash
npm run test
```

Show: all 37 tests pass. 4 test files: loadTrace, utils, detector, compare.

**Narrator**: "37 tests passing. Tests cover trace loading, text normalization,
cosine similarity, token estimation, repeated-context detection across block_id
and text similarity modes, cost calculation, false-positive avoidance, and
bad-vs-fixed comparison."

## Step 3: Validate a Trace

```bash
npm run validate -- cases/001-repeated-context/bad_trace.json
```

Show: ✓ valid.

**Narrator**: "The trace format is validated before analysis."

## Step 4: Analyze a Bad Trace

```bash
npm run analyze -- cases/001-repeated-context/bad_trace.json
```

Show: Detects 1 repeated-context finding. Block "full_doc_18420" — 18,420 tokens,
5 occurrences, ~$0.18 waste.

**Narrator**: "The analyzer found a repeated-context leak. A 50-page document
(18,420 tokens) was sent to the model 5 times. Only the first call needed it.
The remaining 4 passes generated ~$0.18 in waste."

## Step 5: Show the Detection Method

Point to output: `detection_method: block_id_and_similarity | confidence: high`

**Narrator**: "Detection uses block_id and text similarity together. When both
agree, confidence is high. The detector also supports text-similarity-only mode
when block_id is missing."

## Step 6: Compare Bad vs Fixed Trace

```bash
npm run compare -- cases/001-repeated-context/bad_trace.json cases/001-repeated-context/fixed_trace.json
```

Show the Cost Attribution table:

| Component | Amount |
|---|---|
| Bad run cost | $1.42 |
| Fixed run cost | $0.74 |
| Total cost delta | $0.68 |
| Detected waste | $0.18 |
| Unattributed delta | $0.50 |

**Narrator**: "The compare report shows cost attribution. Total cost delta is
$0.68, detected waste is $0.18, and unattributed delta is $0.50. The note
makes clear: the detected finding explains only part of the cost difference."

## Step 7: Run Redaction

```bash
npm run redact -- --input cases/006-redaction/dirty_trace.json --output redacted.json
```

Show: Redacted 11 secrets — OpenAI key, Anthropic key, AWS key, GitHub tokens,
email, phone, and field-name-based redactions.

**Narrator**: "The redaction CLI scans all string fields for known secret
patterns and replaces them with placeholders. 11 secrets found and replaced."

## Step 8: Import a LangSmith-Like Trace

```bash
npm run import -- --format langsmith-like --input cases/004-langsmith-like-repeated-context/source_trace.json
```

Show: Imported 5 model calls, 1 tool call, 74,900 input tokens, $0.25 estimated cost.

**Narrator**: "The import adapter converts a LangSmith-like trace into the
RunLeak native format. Prompt blocks are extracted from inputs, and step types
are mapped."

## Step 9: Analyze the Imported Trace

```bash
npm run analyze -- cases/004-langsmith-like-repeated-context/imported_output.json
```

Show: Finds repeated context — `ls_document` block, 18,600 tokens, 4 occurrences, ~$0.14 waste.

**Narrator**: "After import, the same detector finds the repeated context pattern
in the converted trace. This proves adapter + detector pipeline works end-to-end."

## Step 10: Repeat Caveat

**Narrator**: "Everything you saw is synthetic benchmark data. Not customer traces.
Not production. The detector finds repeated context in controlled traces. Real
traces will have noise, partial data, and unexpected shapes.

RunLeak does not claim:
- These savings generalize to real workloads
- All repeated context is detectable
- Import adapters handle all real-world formats
- The MVP detects all cost leaks

We need real traces to validate against production conditions."

## Closing

Show:
- `docs/claims-policy.md` — what we can and can't claim
- `docs/real-trace-request.md` — how to submit a trace
- `README.md` — quick start

**Narrator**: "RunLeak is open source under MIT. Contributions, bug reports, and
trace submissions welcome."
