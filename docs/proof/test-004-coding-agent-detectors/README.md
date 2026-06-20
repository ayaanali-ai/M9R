# RunLeak Test Case 004: Coding-Agent Waste Detectors

## Purpose

Turn the Manual Trace Normalizer output into **evidence-backed, qualitative coding-agent
waste findings**. Test Case 003 structured messy agent-run evidence into a
`NormalizedManualTrace`. This step reads that structured evidence and flags common
AI coding-agent waste patterns — without inventing tokens, cost, or energy.

These are detector findings from manual normalized evidence, not measured-trace results.

- Detector library: `src/lib/coding-agent-detectors.ts`
- UI component: `src/components/CodingAgentFindings.tsx`
- Surfaced on: `/normalize` (below the normalized JSON preview)

## Detector list

1. **Redundant File Read** — re-reading / re-inspecting files, "modified since read"
   churn, unnecessary broad reads.
2. **Build-Fix Loop** — repeated lint/build failures, correction loops, errors caused by
   prior edits.
3. **Ambiguous Edit Retry** — failed/retried edits from non-unique anchors or ambiguous
   matches requiring re-anchoring.
4. **Broad Rewrite / Scope Creep** — touching many unrelated files, broad sweeps (e.g.
   `sed`), changes beyond requested scope.
5. **Claims Drift** — wording risking overclaims: guaranteed savings; exact
   energy/heat/mass; customer savings; orbital/space or production validation.
6. **Duplicate Copy / Repeated Caveat** — repeated inline copies of caveats, claims text,
   sample numbers, or fixtures that should be centralized.

## Input schema

`NormalizedManualTrace` from `src/lib/manual-trace-normalizer.ts` (unchanged). Detectors
read its structured fields only — `suspected_waste_patterns`, the qualitative risk labels
(`repeated_context_risks`, `redundant_edit_risks`, `claims_risks`, `correction_loops`),
`build_result`, `lint_result`, `known_errors`, `files_changed`, `commands_run`, and
`limitations`.

## Output schema

```ts
type CodingAgentFinding = {
  id: string
  type:
    | "redundant_file_read"
    | "build_fix_loop"
    | "ambiguous_edit_retry"
    | "scope_creep"
    | "claims_drift"
    | "duplicate_copy"
  title: string
  severity: "low" | "medium" | "high"
  summary: string
  evidence: string[]
  affectedFields: string[]
  preventionPlan: string[]
  confidence: "low" | "medium" | "high"
}
```

`detectCodingAgentWaste(trace)` returns `CodingAgentFinding[]` (only detectors that fire).

## Detected vs inferred vs unknown

- **Detected (from structured evidence):** which waste *types* are present, the fields
  that triggered them, and concrete evidence strings (e.g. `build_result = fail`,
  `files_changed count = 11`, matched "modified since read" lines).
- **Inferred (qualitative):** severity and confidence, derived from the normalizer's
  qualitative labels and signal counts — never numeric.
- **Unknown / never produced:** token counts, model calls, cost, energy, heat. Detectors
  add no numeric measurement and carry forward the normalizer's `null` exact fields.

## Limitations

- Findings are only as good as the pasted evidence; the normalizer discards raw text, so
  detectors work over its structured fields.
- Severity/confidence are heuristics, not statistical measures.
- Thresholds (e.g. files-changed counts for scope creep) are directional signals, not
  proof of waste.
- No detector asserts cost or savings of any kind.

## Examples from Test Case 002

Using the Test Case 002C controlled-run summary (the `/normalize` sample button):

- **Redundant File Read / Ambiguous Edit Retry** — the summary mentions "modified since
  read" and "redundant edits," so these fire at low/medium severity with that evidence,
  while noting the run claims it avoided re-reads (low confidence).
- **Duplicate Copy** — the centralization narrative ("centralized the required caveat,"
  "single sample fixture") surfaces the duplicate-copy pattern that 002B fixed.
- **Claims Drift** — none expected; the 002C copy keeps estimate discipline, so
  `claims_risks` stays low/none and no high-severity drift fires.

The baseline (002) summary, by contrast, describes more correction loops and a broad
accent sweep across ~9 files, which pushes Build-Fix Loop and Scope Creep higher — exactly
the patterns the controlled run reduced.

## Why this matters before automation

Per the staged process, detectors must *work on real evidence* before trace capture is
automated. Proving the patterns and prevention plans against hand-structured traces
(including RunLeak's own Test Case 002 runs) validates the detection logic cheaply, so
that when an SDK recorder later supplies real tokens/calls, the same finding types can be
promoted from qualitative to measured without redesign.

## Claims discipline

No measured tokens, cost, or energy. No benchmark results. No production validation. All
findings are qualitative, evidence-backed, and labeled as derived from manual normalized
evidence.
