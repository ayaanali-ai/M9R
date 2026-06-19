# Sample Import Output

## LangSmith-Like Import

### Source: LangSmith run tree with repeated document block

```
Input: cases/004-langsmith-like-repeated-context/source_trace.json
Format: langsmith-like
```

#### Import Summary

```
Import summary:
  Format: langsmith-like
  Model calls: 5
  Tool calls: 1
  Input tokens: 74,900
  Estimated cost: $0.25
```

#### Analysis After Import

```
=== RunLeak Report: ls-trace-004 ===
Task: Document Q&A Chain
Findings: 1
  - repeated_context (high)
    method: block_id_and_similarity | confidence: high
    block: "ls_document" (18,600 tokens × 4 occurrences)
    waste: ~$0.14 (55,800 excess tokens × $2.5/M)
    first occurrence: child-llm-001 | wasted: child-llm-002, child-llm-003, child-llm-004
```

### What happened

1. The LangSmith-like run tree was flattened — chains are skipped, children extracted
2. Each LLM run became a `model_call` step with prompt blocks from `inputs`
3. Tool runs became `tool_call` steps
4. Token counts from `token_usage` are used as step-level totals
5. Prompt block token estimates are apportioned from total input tokens
6. The detector found the repeated document block (`ls_document`) across 4 model calls

---

## OTel GenAI-Like Import

### Source: OTel span tree with repeated prompt

```
Input: cases/005-otel-genai-like-repeated-context/source_trace.json
Format: otel-genai-like
```

#### Import Summary

```
Import summary:
  Format: otel-genai-like
  Model calls: 4
  Tool calls: 1
  Input tokens: 74,500
  Estimated cost: $0.24
```

#### Analysis After Import

```
=== RunLeak Report: otel-trace-005 ===
Task: imported from OTel GenAI spans
Findings: 1
  - repeated_context (high)
    method: block_id_and_similarity | confidence: high
    block: "otel_prompt_6f8f3539" (17,300 tokens × 4 occurrences)
    waste: ~$0.13 (51,900 excess tokens × $2.5/M)
    first occurrence: span-001 | wasted: span-002, span-003, span-005
```

### What happened

1. OTel span tree was flattened using parent-child traversal
2. Spans with `gen_ai.system` or `gen_ai.request.model` attributes → `model_call`
3. Spans with "tool" or "retriev" in name → `tool_call` or `retrieval`
4. Prompt text extracted from `gen_ai.prompt` events or attributes
5. Prompt block IDs are content-hashed for consistency across spans
6. Block token estimates use `input_tokens - output_tokens` as upper bound
7. The detector found the repeated prompt block across 4 model calls

## Caveats

- Import adapters are **experimental** — they handle known shapes but not all
  real-world exports
- These are synthetic test fixtures, not real LangSmith or OTel data
- Claiming "works with LangSmith" or "works with OTel" is not supported —
  only "LangSmith-like" and "OTel GenAI-like" format support
