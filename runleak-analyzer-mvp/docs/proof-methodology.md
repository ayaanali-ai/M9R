# Proof Methodology

**Last updated**: 2026-06-19

## What This MVP Proves

This analyzer proves that repeated context waste can be **deterministically detected**
from standard agent trace metadata without requiring access to raw prompt text.

## Detection Methods

The analyzer uses two detection modes:

### 1. Block ID Matching

Blocks with the same `block_id` across model call steps are grouped together.
The detector also verifies text similarity within the group — if the same
`block_id` appears with substantially different text, it is not flagged.

### 2. Normalized Text Similarity Matching

When `block_id` is missing, empty, or unreliable, the analyzer compares blocks
using normalized cosine similarity. Any two blocks with similarity ≥ 0.85 (default
threshold) and ≥ 3,000 tokens are grouped. Groups with 3+ members are evaluated
for waste.

## Why Block ID Alone Is Insufficient

Relying only on `block_id` creates a staged-proof risk: a synthetic trace can be
labeled to pass the detector. An engineer could construct traces where every
repeated block has the same `block_id` and every non-repeated block has a
different `block_id`, making the detector trivial to game.

By also supporting text similarity matching, the analyzer proves it can detect
repeated context even when:

- Traces omit `block_id` entirely
- Traces use random or unique `block_id` values per step
- Traces reuse `block_id` with different text content
- The trace format changes between versions

## Text Similarity Algorithm

1. **Normalize**: Lowercase, strip non-alphanumeric, collapse whitespace
2. **Tokenize**: Split into words
3. **Vectorize**: Build word-frequency vectors
4. **Score**: Cosine similarity between vectors (0–1)

Two blocks are considered "similar" when their score ≥ 0.85. Pairs below the
threshold are not grouped, which prevents false-positive matches between
different content that happens to share some boilerplate.

## Detection Pipeline

1. **Filter required blocks**: Blocks marked `required: true` (safety instructions)
   are excluded from waste analysis.
2. **Group by block_id**: Blocks with matching `block_id` are grouped, then
   text similarity is verified within the group.
3. **Group remaining by text similarity**: Unassigned blocks are compared
   pairwise. Similar blocks (≥ 0.85) form new groups.
4. **Frequency check**: Groups with < 3 members are discarded.
5. **Token threshold**: Groups with blocks < 3,000 tokens are discarded.
6. **Cost calculation**: Waste = (block tokens × (occurrences - 1)) × model
   input price per token. First occurrence is not counted as waste.
7. **Minimum waste filter**: Findings below $0.05 are discarded.
8. **Detection method recorded**: Each finding reports whether it came from
   `block_id`, `text_similarity`, or `block_id_and_similarity`.

## Why This Is Conservative

- The 3-occurrence minimum means a single duplicate (e.g. one retry) isn't flagged.
- The 3,000-token minimum avoids flagging repeated system prompts and boilerplate.
- First occurrence is always excluded from waste calculation.
- Cost uses published pricing, which may be higher than actual negotiated rates.
- Text similarity threshold (0.85) is high enough to avoid matching different
  customer records that share common system boilerplate.
- Blocks marked `required: true` are excluded entirely.

## What the Synthetic Data Demonstrates

### Case 001: Block ID Match

A realistic document Q&A agent performing 4 retrievals from a 50-page product spec,
answering 4 questions, with one retry after a tool timeout.

| Metric | Bad Run | Fixed Run |
|--------|---------|-----------|
| Model calls | 17 | 11 |
| Tool calls | 6 | 4 |
| Input tokens | 92,300 | 41,800 |
| Est. cost | $1.42 | $0.74 |

The fixed run uses a cached summary (320 tokens) instead of re-passing the full
18,420-token document on every question. Same task, same quality — ~48% cost reduction.

### Case 002: No Block ID

Same document Q&A scenario, but `prompt_blocks` have empty `block_id` values.
The analyzer detects the repeated 18,520-token handbook content via text
similarity alone.

| Metric | Bad Run | Fixed Run |
|--------|---------|-----------|
| Model calls | 10 | 6 |
| Input tokens | 58,200 | 23,100 |
| Est. cost | $0.85 | $0.32 |

### Case 003: False-Positive Boilerplate

Customer support agent handling 3 different customers. Each customer has a unique
account context block (~2,000–2,400 tokens) with same system preamble (~200 tokens).
The analyzer correctly returns zero findings because:

- Customer context blocks have different content (different names, plans, issues)
- System preamble is below the 3,000-token threshold

## Cost Attribution

The repeated-context detector finds specific, measured waste — but that waste
does not equal the total cost difference between two runs. For example, in Case 001:

| Component | Amount |
|-----------|--------|
| Bad run cost | $1.42 |
| Fixed run cost | $0.74 |
| Total cost delta | $0.68 |
| Detected repeated-context waste | $0.18 |
| Unattributed delta | $0.50 |

The $0.50 unattributed delta comes from broader changes: fewer model calls (17→11),
fewer tool calls (6→4), no retries, and lower total input tokens. These are not
attributed to the repeated-context detector.

Every cost comparison must include this attribution to prevent implying the
detected finding alone caused the full reduction.

## Limitations

1. **Synthetic data**: All traces are hand-crafted to demonstrate the detection
   pattern, not collected from real production systems.
2. **Token estimation**: Block token counts are estimates, not actual tokenizer
   output. Real token counts may vary by 5–15%.
3. **Cost estimation**: Uses published API pricing. Actual costs depend on provider,
   negotiated discounts, and caching infrastructure.
4. **Single pattern**: This MVP detects only repeated context. Other leak types
   (model overkill, retry loops, tool output bloat, cache misses) are not yet
   implemented.
5. **Text similarity accuracy**: Cosine similarity on normalized text is a basic
   heuristic. It may miss semantically identical content phrased differently,
   or flag coincidentally similar unrelated content.
6. **Partial attribution**: Detected waste is not total savings. The difference
   between a bad and fixed run includes many changes; the detector accounts for
   only one pattern.
