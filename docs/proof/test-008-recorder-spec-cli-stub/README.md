# RunLeak Test Case 008: Recorder Spec + CLI Stub

## Purpose

Create the first path toward **measured** traces without building a live recorder. This is a
schema + CLI-compatible stub only: it defines how RunLeak will eventually capture exact
token counts, model calls, cost, latency, and tool calls from AI coding sessions, and it can
convert explicitly provided usage metadata into a normalized RunLeak trace today.

No SignalLeak, no MissionLeak, no robotics/space/signal routes, no full SDK recorder, no
database, no external API calls, no invented numbers. The normalizer, detectors, comparison,
and benchmark pages are unchanged.

- Schema: `src/lib/trace-recorder-schema.ts` (`runleak.recorded.v0`)
- Adapter: `src/lib/recorded-session-adapter.ts` → `recordedSessionToNormalizedTrace(session)`
- CLI stub (pure functions): `src/lib/cli/recorded-session-import.ts`
- Example: `examples/recorded-session.example.json` (synthetic demo data)

## Why schema before automation

Defining the recorded shape first lets the whole downstream pipeline (normalize → detect →
compare → benchmark) consume measured data the moment it exists, without redesign. It also
forces the honesty rule into the type system: exact fields are populated only from explicit
metadata, so a future recorder cannot quietly start estimating.

## Recorded session schema (v0)

`RecordedCodingSession` holds `runName`, `objective`, `source`, optional timestamps,
`filesChanged`, `commandsRun`, `modelCalls[]`, `toolCalls[]`, `buildResult`, `lintResult`,
`knownErrors`, `notes`.

- `RecordedModelCall`: id, provider?, model?, timestamps?, `inputTokens?`, `outputTokens?`,
  `totalTokens?`, `costUsd?`, `latencyMs?`, prompt/output summaries. All usage fields are
  `number | null` and optional.
- `RecordedToolCall`: id, toolName, timestamps?, `latencyMs?`, `success?`, input/output/error
  summaries.

## What exact metrics can be populated

Via `recordedSessionToNormalizedTrace`:

- **exact_model_calls** — `modelCalls.length` (a real, listed count).
- **exact_token_count** — summed from explicit per-call `totalTokens`, or
  `inputTokens + outputTokens` where given. `null` if no call provides tokens (never a
  fabricated 0).
- **exact_cost_usd** — summed from explicit per-call `costUsd`. `null` if none provided.
- **build_result / lint_result** — taken directly from the session (`"unknown"` → `null`).
- **files_changed / commands_run / known_errors** — passed through.
- Model-call **latency** total is surfaced in `limitations` (the normalized schema has no
  latency field; nothing is invented).

## What remains unknown

- **exact_energy_wh** — always `null`. Energy/heat are never recorder-measured; they stay
  configurable estimates elsewhere.
- Any usage field a session omits stays `null` — no estimation, no back-fill.
- Qualitative fields (risks, suspected waste patterns, correction loops) remain heuristic
  labels from the session's narrative, not measurements.

## Limitations

- Spec + stub only: there is no live recorder, no SDK, no storage, no executable CLI wired
  (the repo has no CLI runner; the stub is a pure-function module a future CLI/API would
  call).
- The example JSON is synthetic demo data, explicitly not real customer usage.
- Provenance (source + schema version) is recorded in `limitations`.

## Path to a future live recorder

1. This schema + adapter (done) — explicit metadata in, normalized trace out.
2. A lightweight recorder that emits `runleak.recorded.v0` JSON during a real run.
3. A wired CLI/API entry point calling `importRecordedSessionJson` from the stub.
4. Real per-call tokens/cost/latency populate `exact_*`; energy stays a configurable
   estimate until hardware telemetry exists.

## How this supports Benchmark Mode

Recorded sessions normalize to the exact same `NormalizedManualTrace` used by `/compare` and
`/bench`. Once a recorder supplies real usage, the `exact_*` rows that currently render
`unknown` in the benchmark comparison flip to measured values — with no change to the
comparison engine or the pages.

## Claims discipline

No measured energy/heat. No invented tokens/cost. No production validation. Exact fields are
populated only from explicitly provided metadata; everything else stays `null`.
