# RunLeak Test Case 009: Strict Usage Import

## Purpose

Let `/import` accept strict `runleak.recorded.v0` JSON and convert it into a
`NormalizedManualTrace` with exact model-call, token, and cost fields populated from explicit
metadata. This is the first path to **measured** usage in the product — still not a live
recorder (the user supplies the recorded JSON).

No SignalLeak, no MissionLeak, no live SDK, no DB, no external APIs, no invented numbers, no
free-text usage parsing, and no redesign of normalize/detect/compare/bench.

## Why strict JSON before a live recorder

The recorder schema (Test Case 008) and its adapter already exist. Wiring strict JSON import
into the UI proves the measured path end-to-end — exact fields flowing into the same
normalize → detect → compare → benchmark pipeline — before any runtime capture is built. It
also keeps the honesty rule enforced by types: exact fields come only from explicit metadata.

## Import UI (two modes)

`/import` now offers a mode switch:

1. **Log / Summary import** — the existing adapter flow (Claude Code / Codex / OpenCode /
   generic terminal). Exact token/cost/model-call fields stay `null`.
2. **Strict recorded session JSON** — paste a `runleak.recorded.v0` object, parsed by
   `importRecordedSessionJson` and converted via `recordedSessionToNormalizedTrace`. Shows the
   normalized JSON, the exact-usage panel, and coding-agent findings. A "Load recorded-session
   example" button loads synthetic demo data (`src/lib/sample-recorded-session.ts`, mirroring
   `examples/recorded-session.example.json`).

## Accepted schema

`runleak.recorded.v0` (`RecordedCodingSession` from `src/lib/trace-recorder-schema.ts`).
Structural validation (`parseRecordedSession`) checks the schema version, required arrays,
and string fields, failing loudly with a readable message otherwise.

## Exact fields supported (explicit metadata only)

- **exact_model_calls** — `modelCalls.length`.
- **exact_token_count** — summed from explicit per-call `totalTokens` (or
  `inputTokens + outputTokens`); `null` if no call provides tokens.
- **exact_cost_usd** — summed from explicit per-call `costUsd`; `null` if none.
- **build_result / lint_result** — taken from the session.

For the bundled example: **3 model calls, 16,100 tokens, $0.19** — all from explicit values.

The exact-usage panel shows Model calls / Tokens / Cost / Energy, rendering "unknown" for any
`null` value and never estimating a missing one.

## Fields still unknown

- **exact_energy_wh** — always `null`; energy/heat are never recorder-measured and remain
  configurable estimates elsewhere.
- Latency — captured per call in the recorder schema but has no field in the normalized
  schema; surfaced only as a note.
- Any usage a session omits stays `null`. Tokens are never inferred from text.

## Limitations

- Not a live recorder: the user supplies the recorded JSON.
- Only strict `runleak.recorded.v0` is accepted in the strict path; malformed input is
  rejected with an error, not coerced.
- Qualitative fields (risks, waste patterns) remain heuristic labels from the session
  narrative.

## How this improves Benchmark Mode

When a recorded session is compared on `/compare`, its populated `exact_*` fields now display
as measured values with a real direction (improved/regressed/unchanged) instead of
`unknown` — no change to the comparison rules was required. `/bench` notes that strict
recorded-session imports are the first path to measured model calls, tokens, and cost, with a
live recorder / SDK still listed as next.

## Claims discipline

No measured energy/heat. No invented tokens/cost. No production validation. Exact fields are
populated only from explicit metadata; everything else stays `null`.
