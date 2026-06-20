# RunLeak Test Case 003: Manual Trace Normalizer

## Purpose

Most AI-agent users do not have clean, structured traces. They have Claude Code
summaries, Codex logs, terminal output, PR descriptions, build/lint output, and rough
notes. The Manual Trace Normalizer lets them paste that messy evidence and convert it
into a **normalized RunLeak trace artifact** — a consistent, structured record — without
inventing token, cost, latency, energy, or heat data.

This is the next product step after Test Case 002 (Mass & Energy Ledger). It lowers the
adoption barrier: a user can produce a RunLeak-shaped artifact from what they already
have, before any SDK instrumentation exists.

- Page: `/normalize`
- Utility: `src/lib/manual-trace-normalizer.ts`
- Schema type: `NormalizedManualTrace`

## Input format

Free-text fields collected from the user:

| Field | Required | Used for |
| --- | --- | --- |
| run name | yes | `run_name` |
| objective | yes | `objective` |
| raw agent summary | yes | path/route/command/keyword scanning |
| commands run | optional | `commands_run` |
| files changed | optional | `files_changed` (merged with scanned paths) |
| build output | optional | `build_result`, `known_errors`, `quality_checks` |
| lint output | optional | `lint_result`, `known_errors`, `quality_checks` |
| known errors | optional | `known_errors` |
| notes | optional | `limitations` |

Parsing is deterministic (regex + keyword heuristics). **No external model is called.**

## Output schema (`NormalizedManualTrace`)

```
run_name: string
objective: string
files_changed: string[]
components_created: string[]
pages_updated: string[]
commands_run: string[]
lint_result: "pass" | "fail" | null
build_result: "pass" | "fail" | null
known_errors: string[]
correction_loops: "none" | "low" | "moderate" | "high" | "unknown"
suspected_waste_patterns: string[]
repeated_context_risks: "none" | "low" | "moderate" | "high" | "unknown"
redundant_edit_risks: "none" | "low" | "moderate" | "high" | "unknown"
claims_risks: "none" | "low" | "moderate" | "high" | "unknown"
quality_checks: { build_passes: boolean | null, lint_passes: boolean | null }
limitations: string[]
exact_token_count: number | null
exact_model_calls: number | null
exact_cost_usd: number | null
exact_energy_wh: number | null
trace_kind: "normalized_manual"
```

The shape mirrors `test-002-normalized-trace.json` so manual and proof artifacts are
interchangeable downstream.

## What is measured vs inferred vs unknown

- **Measured:** nothing numeric. Only literal structure the user supplied (file lists,
  commands, pass/fail derived from pasted build/lint output).
- **Inferred (qualitative only):** risk and waste labels (`none`…`high`) from keyword
  frequency over the pasted text. These are heuristics, not detector findings.
- **Unknown:** `exact_token_count`, `exact_model_calls`, `exact_cost_usd`,
  `exact_energy_wh` are always `null` unless a real measured value is present in the
  source. They are never invented.

## Limitations

- This is structuring, not measurement. The output is explicitly labeled a normalized
  trace, not a measured trace (`trace_kind: "normalized_manual"`).
- Heuristic extraction can miss or over-match files/routes in unusual formats.
- Qualitative labels reflect wording in the paste, not actual execution.
- No energy/heat/cost is produced; the Mass & Energy Ledger still requires real token
  inputs to estimate anything, under configurable assumptions.

## Why this matters for RunLeak adoption

It meets users where they are. A team can paste a Claude Code summary today and walk away
with a consistent artifact they can store, diff across runs, and later enrich with real
metrics — without waiting for SDK integration or changing their workflow.

## Future path toward real SDK-based tracing

1. **Manual normalizer (this).** Structure pasted evidence; numeric fields null.
2. **Import adapters.** Parse known formats (Claude Code, Codex/OTel) into the same schema
   with whatever real usage they already contain.
3. **SDK trace recorder.** A lightweight recorder emits RunLeak JSON during a run with
   real tokens, model calls, and latency.
4. **Ledger enrichment.** Feed real usage into the cost model and Mass & Energy Ledger to
   produce estimated energy/heat under configurable assumptions — labeled as estimates
   until hardware telemetry exists.

## Claims discipline

This feature does not measure real tokens, cost, or energy; does not produce benchmark
results; and is not production-validated. It only structures user-supplied evidence.
