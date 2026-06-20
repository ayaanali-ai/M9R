# RunLeak Test Case 011: Recorder Lite

## Purpose

A minimal local recorder helper that emits `runleak.recorded.v0` JSON from explicitly
provided coding-session metadata. First step toward live recording — **not** a full SDK,
provider integration, or live capture.

No SignalLeak, no MissionLeak, no robotics/space/signal routes, no provider integrations, no
external API calls, no model interception, no invented numbers, no estimated/missing usage,
no DB. The normalize/detect/compare/bench/import pages are unchanged.

- Builder: `src/lib/recorder-lite.ts` (`createRecordedSession` → `RecordedSessionBuilder`)
- Example: `examples/recorder-lite-example.ts` (script: `npm run example:recorder-lite`)
- Generated session: `examples/recorded-session.from-recorder.example.json`
- Normalized output: `examples/recorded-session.from-recorder.normalized.example.json`

## Why Recorder Lite comes before a live SDK

It proves the *producer* side of the measured path using only explicit metadata: a developer
can construct a valid recorded session in code today, then feed it through the existing
import → normalize → detect → compare → bench pipeline. A future live SDK only has to emit
the same `runleak.recorded.v0` shape — the builder fixes that shape and its honesty rules
first.

## Builder API

```ts
const builder = createRecordedSession({ runName, objective, source?, startedAt? });
builder.addModelCall({ id, provider, model, startedAt, endedAt,
  inputTokens, outputTokens, totalTokens, costUsd, latencyMs,
  promptSummary, outputSummary });
builder.addToolCall({ id, toolName, startedAt, endedAt, latencyMs,
  success, inputSummary, outputSummary, errorSummary });
builder.addFileChanged(path);
builder.addCommandRun(command);
builder.addKnownError(error);
builder.addNote(note);
builder.setBuildResult("pass" | "fail" | "unknown");
builder.setLintResult("pass" | "fail" | "unknown");
const session = builder.finish({ endedAt? }); // → RecordedCodingSession
```

Validation: `runName` required; `objective` must be a string; model/tool calls require an
`id` (tool calls also require `toolName`). `finish()` returns a defensive copy. Methods chain.

## Honesty rules enforced

- Tokens are not calculated unless explicit token fields are provided.
- `totalTokens` is derived **only** when both `inputTokens` and `outputTokens` are explicit
  numbers (both are real, supplied values).
- Cost left absent if not provided — never estimated from tokens.
- Energy/heat never produced.

## Exact fields supported

Running the example (`npm run example:recorder-lite`) then importing it
(`npm run import:recorded -- examples/recorded-session.from-recorder.example.json`) yields:

- `exact_model_calls`: **3** (`modelCalls.length`)
- `exact_token_count`: **13100** — call-1 4,400 + call-2 5,600 + call-3 3,100, where call-3's
  total was derived from explicit input(2,600)+output(500).
- `exact_cost_usd`: **0.12** — call-1 0.05 + call-2 0.07; call-3 supplied **no** cost, so it
  is excluded, not estimated.
- `build_result` / `lint_result`: **pass** (preserved).

## Fields still unknown

- `exact_energy_wh`: **null** — never recorder-measured.
- Latency: captured per call but has no field in the normalized schema (noted in
  `limitations`).
- Any usage a call omits stays absent/null. Cost is never inferred from tokens.

## Example usage

```bash
npm run example:recorder-lite
# → writes examples/recorded-session.from-recorder.example.json (synthetic demo data)

npm run import:recorded -- examples/recorded-session.from-recorder.example.json
# → NormalizedManualTrace with exact_model_calls / exact_token_count / exact_cost_usd populated
```

## How this feeds the existing pipeline

`createRecordedSession(...).finish()` produces a `RecordedCodingSession` →
`importRecordedSessionJson` / `recordedSessionToNormalizedTrace` →
`NormalizedManualTrace`. From there the existing coding-agent detectors, `/compare`, and
`/bench` consume it unchanged, with the `exact_*` fields populated where real metadata
exists. No page or engine was redesigned.

## Limitations

- Records only explicitly provided metadata; builds nothing from real model calls.
- Synthetic demo data only in the example; not customer data.
- Float summation can show full precision in the JSON (e.g. cost `0.12000000000000001`); the
  UI formats to cents. The stored value is the exact sum of provided costs — nothing
  invented.

## Claims discipline

Records only explicit metadata. Calls no models. Infers no missing usage. Does not estimate
cost from tokens. Does not estimate energy/heat. No production validation. No customer
savings.
