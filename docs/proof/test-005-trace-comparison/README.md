# RunLeak Test Case 005: Baseline vs Controlled Comparison

## Purpose

Add a comparison layer that evaluates whether an AI-assisted coding workflow improved by
comparing two normalized manual traces — a **baseline run** and a **controlled run** —
without inventing token, cost, or energy data. This proves RunLeak can judge improvement
on structured manual evidence, ahead of any automated trace capture.

This is a **manual normalized comparison**, not a measured benchmark.

- Utility: `src/lib/trace-comparison.ts` → `compareNormalizedRuns({ baseline, controlled })`
- Component: `src/components/TraceComparisonReport.tsx`
- Page: `/compare` (linked from `/bench` and the footer)
- Reuses: `NormalizedManualTrace` (Test Case 003) and the coding-agent detectors
  (Test Case 004), unchanged.

## Input schema

Two `NormalizedManualTrace` objects (from `src/lib/manual-trace-normalizer.ts`), pasted as
JSON. The `/compare` page can load the Test Case 002 baseline/controlled runs as a sample.

## Output schema

```ts
type ComparisonDirection = "improved" | "regressed" | "unchanged" | "unknown";

type ComparisonMetric = {
  id: string;
  label: string;
  baselineValue: string | number | null;
  controlledValue: string | number | null;
  direction: ComparisonDirection;
  summary: string;
};

type TraceComparison = {
  baselineRunName: string;
  controlledRunName: string;
  qualityPreserved: boolean | null;
  findingsReduced: boolean | null;
  metrics: ComparisonMetric[];
  baselineFindings: CodingAgentFinding[];
  controlledFindings: CodingAgentFinding[];
  summary: string;
  limitations: string[];
};
```

### Metrics compared

build result · lint result · correction loops · known errors · and per-detector counts:
redundant file read · build-fix loop · ambiguous edit retry · scope creep · claims drift ·
duplicate copy · plus exact token count · exact model calls · exact cost · exact energy.

## Comparison rules

- **exact_token_count / model_calls / cost / energy:** direction is `"unknown"` whenever
  either side is `null`. Numbers are never invented.
- **Detector counts/severity** come only from actual detector output
  (`detectCodingAgentWaste`), run on each trace.
- **findingsReduced:** `true` if the controlled run has fewer total findings, `false` if
  more, `null` if equal.
- **qualityPreserved:** `false` if the controlled run has new high-severity finding types
  or a failing build/lint; `true` if build/lint evidence holds and no new high-severity
  findings; `null` if there is no build/lint evidence either way.
- Pass/fail and qualitative labels (none<low<moderate<high) are ranked lower-is-better, so
  `"improved"` means moving toward the better end.

## Limitations

- Manual normalized comparison, not a measured benchmark.
- Token, cost, latency, model-call, energy, and heat stay unknown unless present in both
  source traces.
- Detector counts/severity are qualitative; thresholds are directional signals.
- Quality-preserved reflects build/lint evidence and new high-severity findings only — it
  is not a full quality audit.

## Example (Test Case 002 sample)

Loading the 002 baseline vs controlled runs:

- Baseline fires more findings (redundant file read, build-fix loop, ambiguous edit retry,
  scope creep at 11 files, claims drift); the controlled run fires fewer (no build-fix loop,
  no scope creep at 6 files).
- `findingsReduced = true`; build/lint stay `pass`; no new high-severity types →
  `qualityPreserved = true`.
- All four `exact_*` metrics show `unknown` (null on both sides) — exactly the honest
  result, since neither run captured real usage.

## Why this comes before automation

Per the staged process, the comparison logic must work on real (hand-structured) evidence
before trace capture is automated. Validating direction/quality rules against RunLeak's own
Test Case 002 runs keeps the logic cheap to verify, so that when a recorder later supplies
real tokens/calls the same metric rows flip from `unknown` to measured without redesign.

## How this supports future Benchmark Mode

`/bench` describes baseline-vs-controlled benchmarking but shows no numbers. This comparison
layer is the engine behind that page: the same `ComparisonMetric` rows become Benchmark
Mode's table once real traces exist, with `exact_*` rows graduating from `unknown` to
measured values under configurable assumptions.

## Claims discipline

No measured tokens, cost, or energy. No benchmark results asserted. No production
validation. Output is labeled a manual normalized comparison throughout.
