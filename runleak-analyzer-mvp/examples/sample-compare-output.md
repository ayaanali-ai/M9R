# Sample Compare Output

## Bad vs Fixed Trace Comparison

### Command

```
npm run compare -- cases/001-repeated-context/bad_trace.json cases/001-repeated-context/fixed_trace.json
```

### Full Output

```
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

### What the Compare Report Shows

| Section | Purpose |
|---------|---------|
| Summary table | Side-by-side comparison of cost, tokens, calls |
| Leak findings | What the detector found in the bad trace |
| Cost Attribution | **Total delta ≠ detected waste** — the key caveat |

### Why Cost Attribution Matters

The most important part of this report is the Cost Attribution table:

```
Total cost delta:       $0.68
Detected waste:         $0.18
Unattributed delta:     $0.50
```

Without this breakdown, someone could claim "RunLeak found $0.68 in savings"
when the detector only found $0.18. The remaining $0.50 comes from broader
optimizations in the fixed run — nothing to do with repeated context.

**The attribution note makes this explicit:**

> *"This report does not claim the repeated-context finding alone caused the
> full $0.68 reduction."*

### How Waste % Is Calculated

Waste % = (detected waste / total cost delta) × 100 = (0.18 / 0.68) × 100 = 26%

This means 26% of the cost difference is explained by repeated-context waste.
The report does **not** claim this is typical or that fixing repeated context
always reduces costs by ~26%.
