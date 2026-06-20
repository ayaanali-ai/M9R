# RunLeak Test Case 006: Benchmark Mode Wiring

## Purpose

Turn `/bench` from a placeholder into the front door for the baseline-vs-controlled
workflow. It now explains the end-to-end flow, runs a live sample comparison from the
Test Case 002 normalized runs, and clearly separates what RunLeak can compare today from
what stays unknown without telemetry — without inventing benchmark numbers or claiming
measured token/cost/energy improvements.

No new engine was built. `/bench` composes existing pieces:

- Manual Trace Normalizer (`/normalize`, Test Case 003)
- Coding-Agent Waste Detectors (`src/lib/coding-agent-detectors.ts`, Test Case 004)
- Trace Comparison engine (`src/lib/trace-comparison.ts`, Test Case 005)
- Sample normalized runs (`src/lib/sample-normalized-runs.ts`, from Test Case 002)

## Current benchmark workflow (shown on /bench)

1. Normalize a baseline agent run.
2. Normalize a controlled agent run.
3. Detect coding-agent waste in both.
4. Compare quality preservation and waste reduction.
5. Keep exact token/cost/energy/model-call fields unknown unless measured data exists.

CTAs: "Normalize a trace" → `/normalize`, "Compare two runs" → `/compare`, and an inline
"Try Test Case 002 sample comparison" preview computed with `compareNormalizedRuns`.

## What is measured vs inferred vs unknown

- **Measured:** nothing numeric — only literal structure carried from the traces (build/
  lint pass/fail, known-error counts).
- **Inferred (qualitative):** detector finding counts per type, metric directions,
  `qualityPreserved`, `findingsReduced`, correction-loops label. All derived from detector
  output and label ranking; never numbers.
- **Unknown:** exact tokens, model calls, cost, energy, heat, latency. In the sample
  preview the `exact_*` rows render direction `unknown` (null on both sides).

The page states this explicitly via the "Can compare now" vs "Unknown without telemetry"
columns and a limitations panel.

## Sample comparison preview

The preview is generated at render time from the embedded Test Case 002 baseline/controlled
runs. It shows run names, finding counts, quality-preserved + findings-reduced guardrails,
a compact metric table (build/lint/correction loops/known errors + two `exact_*` rows to
demonstrate `unknown`), and the comparison summary. It is labeled "Manual normalized
comparison, not a measured benchmark." No numbers are invented; the same engine powers
`/compare`.

## Why this comes before automation

Wiring the front door to real, working pieces (normalizer + detectors + comparison) proves
the full path end-to-end on hand-structured evidence before any trace recorder exists. The
metric rows shown here are exactly the rows that will flip from `unknown` to measured once
telemetry lands — so the UI and engine do not need redesign when capture is added.

## Limitations

- Benchmark Mode currently compares normalized manual evidence only.
- It does not measure token, cost, latency, model-call, energy, or heat unless those values
  are present in the source traces.
- Detector counts/severity are qualitative; quality-preserved is a guardrail signal based on
  build/lint evidence and new high-severity findings, not a full audit.

## Next steps toward real telemetry

1. **Import adapters** — parse Claude / Codex / OpenCode logs into `NormalizedManualTrace`,
   carrying through whatever real usage they already contain.
2. **Trace recorder** — a lightweight recorder emits RunLeak JSON during a run.
3. **Real token / call / cost capture** — populate the `exact_*` fields from the recorder.
4. **Measured benchmark reports** — the same `ComparisonMetric` rows graduate from
   `unknown` to measured values, with energy/heat as configurable estimates until hardware
   telemetry exists.

## Claims discipline

No measured tokens, cost, or energy. No fabricated benchmark numbers. No production
validation. Everything on `/bench` is labeled as manual normalized comparison or roadmap.
