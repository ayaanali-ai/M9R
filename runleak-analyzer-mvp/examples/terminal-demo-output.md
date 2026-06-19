# Terminal Demo Output

## npm run test

```
> runleak-analyzer-mvp@0.1.0 test
> vitest run

 RUN  v2.1.9 C:/RunLeak/runleak/runleak-analyzer-mvp

 ✓ src/__tests__/loadTrace.test.ts (5 tests) 14ms
 ✓ src/__tests__/utils.test.ts (9 tests) 11ms
 ✓ src/__tests__/detector.test.ts (14 tests) 64ms
 ✓ src/__tests__/compare.test.ts (9 tests) 59ms

 Test Files  4 passed (4)
      Tests  37 passed (37)
   Start at  01:47:26
   Duration  1.13s
```

## npm run validate

```
> npm run validate -- cases/001-repeated-context/bad_trace.json

✓ cases/001-repeated-context/bad_trace.json — valid
```

## npm run analyze (bad trace)

```
> npm run analyze -- cases/001-repeated-context/bad_trace.json

=== RunLeak Report: 001-repeated-context ===
Task: Document Q&A agent — answer 4 questions from a 50-page product spec document
Findings: 1
  - repeated_context (high)
    method: block_id_and_similarity | confidence: high
    block: "full_doc_18420" (18,420 tokens × 5 occurrences)
    waste: ~$0.18 (73,680 excess tokens × $2.5/M)
    first occurrence: step-3 | wasted: step-4, step-5, step-6, step-7
```

## npm run compare

```
> npm run compare -- cases/001-repeated-context/bad_trace.json cases/001-repeated-context/fixed_trace.json

RunLeak Cost Comparison

| Metric | Bad Run | Fixed Run | Change |
|---|---|---|---|
| Estimated cost | $1.42 | $0.74 | -$0.68 |
| Input tokens | 92,300 | 41,800 | -50,500 |
| Output tokens | 8,100 | 6,900 | -1,200 |
| Model calls | 17 | 11 | -6 |
| Tool calls | 6 | 4 | -2 |
| Retries | 1 | 0 | -1 |
| Waste % | — | — | 48% |

### Leak Findings in Bad Trace
- repeated_context (high): $0.18 waste
  - Detection: block_id_and_similarity | 18,420 tokens × 5 occurrences | 4 wasted

### Cost Attribution

| Component | Amount |
|---|---|
| Bad run cost | $1.42 |
| Fixed run cost | $0.74 |
| Total cost delta | $0.68 |
| Detected repeated-context waste | $0.18 |
| Unattributed delta | $0.50 |

RunLeak's repeated-context detector explains $0.18 of the cost difference in this synthetic trace. The remaining $0.50 comes from broader changes in the fixed run, including fewer model calls, fewer tool calls, and lower total input tokens. This report does not claim the repeated-context finding alone caused the full $0.68 reduction.

---
*Synthetic benchmark trace. Not customer data.*
```

## npm run redact

```
> npm run redact -- --input cases/006-redaction/dirty_trace.json --output cases/006-redaction/redacted_output.json

Redacted trace written to cases/006-redaction/redacted_output.json

Redaction summary:
  Total redactions: 11
    openai_key: 1
    anthropic_key: 1
    aws_key: 1
    github_token: 2
    email: 1
    phone: 1
    field_secret: 3
    bearer_token: 1
```

## npm run import (LangSmith-like)

```
> npm run import -- --format langsmith-like --input cases/004-langsmith-like-repeated-context/source_trace.json

Imported langsmith-like trace written to cases/004-langsmith-like-repeated-context/imported_output.json

Import summary:
  Format: langsmith-like
  Model calls: 5
  Tool calls: 1
  Input tokens: 74,900
  Estimated cost: $0.25
```

## npm run analyze (LangSmith import)

```
> npm run analyze -- cases/004-langsmith-like-repeated-context/imported_output.json

=== RunLeak Report: ls-trace-004 ===
Task: Document Q&A Chain
Findings: 1
  - repeated_context (high)
    method: block_id_and_similarity | confidence: high
    block: "ls_document" (18,600 tokens × 4 occurrences)
    waste: ~$0.14 (55,800 excess tokens × $2.5/M)
    first occurrence: child-llm-001 | wasted: child-llm-002, child-llm-003, child-llm-004
```

## npm run import (OTel GenAI-like)

```
> npm run import -- --format otel-genai-like --input cases/005-otel-genai-like-repeated-context/source_trace.json

Imported otel-genai-like trace written to cases/005-otel-genai-like-repeated-context/imported_output.json

Import summary:
  Format: otel-genai-like
  Model calls: 4
  Tool calls: 1
  Input tokens: 74,500
  Estimated cost: $0.24
```

## npm run analyze (OTel GenAI import)

```
> npm run analyze -- cases/005-otel-genai-like-repeated-context/imported_output.json

=== RunLeak Report: otel-trace-005 ===
Task: imported from OTel GenAI spans
Findings: 1
  - repeated_context (high)
    method: block_id_and_similarity | confidence: high
    block: "otel_prompt_6f8f3539" (17,300 tokens × 4 occurrences)
    waste: ~$0.13 (51,900 excess tokens × $2.5/M)
    first occurrence: span-001 | wasted: span-002, span-003, span-005
```
