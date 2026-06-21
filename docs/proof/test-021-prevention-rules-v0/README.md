# RunLeak Test Case 021: Prevention Rules v0

## Purpose

Add a deterministic prevention-rule layer so RunLeak does not only *detect* waste, but outputs
**Leak → Cause → Fix → Prevention Rule** for each detected finding type. This is not an
AI-generated recommendation system, not a policy engine, not CI gating, not hosted tracing — it
is a small deterministic rule registry keyed to existing detector findings.

## Rule mapping approach

- `src/lib/prevention-rules.ts` exports a fixed registry `PREVENTION_RULES` (one
  `PreventionRule` per canonical leak type) and `getPreventionRulesForFindings({ findings })`.
- Each input finding's `type` (or `detector`) is normalized and resolved through a conservative
  alias table to a canonical rule id, then looked up in the registry.
- Output is de-duplicated by rule id and returned in registry order for stable rendering.
- **Deterministic only**: no LLM, no provider calls, no invented evidence. If no finding maps to
  a rule, the function returns an empty list (no rules are fabricated).

Alias examples (detector type → canonical rule): `tool_output_bloat → bloated_tool_output`,
`retry_loop → build_fix_loop`. Only confident, non-inventive mappings are included.

## Supported leak types

1. `repeated_context`
2. `redundant_file_read`
3. `build_fix_loop`
4. `ambiguous_edit_retry`
5. `scope_creep`
6. `claims_drift`
7. `duplicate_copy`
8. `bloated_tool_output`
9. `model_overkill`
10. `missing_usage_metadata`

Types not yet emitted by current detectors remain **available in the registry but only returned
when a matching finding exists** (no finding ⇒ no rule).

## What the prevention layer does

- Maps detector findings to concrete, reusable rules with: Leak, Likely cause, Fix now, Prompt
  fix, Policy rule, Evidence needed, Limitations.
- Renders via `src/components/PreventionRulesPanel.tsx` as compact cards.
- Surfaces on `/normalize` (after findings), `/bench` (sample baseline findings), `/compare`
  (baseline findings), and `/report/sample` (sample findings).

## What it does not do

- No LLM-generated advice. No provider calls. No DB storage. No CI gating/enforcement.
- No measured cost, no cost-from-tokens, no energy/heat measurement.
- Does not add rules to `/report/live-gemini` — that trace only proves usage capture and has no
  waste findings, so no rules are invented there.

## Evidence discipline

- Rules are returned only for finding types actually present in the input.
- Each rule lists the `evidenceNeeded` it depends on; the layer never invents evidence or
  numbers.
- `missing_usage_metadata` enforces honesty about unknowns — it explicitly never estimates the
  missing tokens/cost.

## Fields still unknown

- Cost (USD): null unless explicit per-call `costUsd` is supplied.
- Energy (Wh) / heat: never measured; remain configurable estimates.
- Token/latency impact of a given leak: qualitative unless explicit fields exist.

## Claims allowed

- "Deterministic prevention rules mapped from detected findings."
- "Leak → Cause → Fix → Prevention Rule."
- "Unknown stays unknown; rules never imply measured cost or energy."

## Claims forbidden

- production validated / production ready
- customer savings proven / guaranteed savings
- energy measured
- works across every provider
- captures all waste

## Example artifact

`examples/prevention-rules.example.json` — clearly labeled **synthetic**. Built deterministically
from the registry over a small synthetic finding set; includes one each of `build_fix_loop`,
`redundant_file_read`, `claims_drift`, and `missing_usage_metadata`.

## Build / lint

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`)

## Next recommended build

A documented opt-in local "record a real session" recipe, then wiring prevention rules to real
recorded traces (and eventually an advisory policy check) — still no hosted tracing, no daemon;
energy stays a configurable estimate.
