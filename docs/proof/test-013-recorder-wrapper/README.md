# RunLeak Test Case 013: Provider-Agnostic Recorder Wrapper

## Purpose

A minimal provider-agnostic recorder wrapper that records explicitly supplied model-call and
tool-call metadata **around** user-provided callback functions. This is the first
"live-ish" recorder step — it runs your callbacks and times them — but it does **not**
integrate with any provider SDK.

No SignalLeak, no MissionLeak, no provider SDK integrations, no external API calls, no DB, no
inferred tokens, no cost-from-tokens, no energy/heat, no page redesigns, no npm publish.

- Wrapper: `src/lib/recorder-wrapper.ts` (`createRunLeakRecorder` → `RunLeakRecorder`)
- Example: `examples/recorder-wrapper-example.ts` (`npm run example:recorder-wrapper`)
- Generated: `examples/recorder-wrapper.recorded.example.json`
- Normalized: `examples/recorder-wrapper.normalized.example.json`

## Why the wrapper comes before provider SDK integrations

A real integration must wrap provider calls, time them, and record explicit usage. The
wrapper fixes that control flow and its honesty rules first — using local callbacks instead
of provider calls — so SDK integrations later only have to supply real usage objects. It
calls no providers itself.

## API shape

```ts
const recorder = createRunLeakRecorder({ runName, objective, source?, startedAt? });

await recorder.recordModelCall({
  id, provider, model, promptSummary, outputSummary,
  usage, costUsd, latencyMs, startedAt, endedAt,
  call: () => Promise<T>,
});

await recorder.recordToolCall({
  id, toolName, inputSummary, outputSummary, errorSummary, success,
  call: () => Promise<T>,
});

recorder.addFileChanged(path);
recorder.addCommandRun(command);
recorder.addKnownError(error);
recorder.addNote(note);
recorder.setBuildResult("pass" | "fail" | "unknown");
recorder.setLintResult("pass" | "fail" | "unknown");
const session = recorder.finish({ endedAt? }); // → RecordedCodingSession
```

Types exported: `RunLeakRecorder`, `RecordModelCallInput<T>`, `RecordToolCallInput<T>`.

### Behavior

- `recordModelCall` runs the callback, measures `startedAt`/`endedAt`/`latencyMs` when not
  explicitly provided, records the call from explicit metadata only, returns the result. On
  throw it still records the call (capturing an error summary) and **rethrows** the original
  error.
- `recordToolCall` runs the callback, records `success: true`, returns the result. On throw
  it records `success: false` with an error summary and rethrows.
- Usage mapping: provider-native usage objects route through
  `mapOpenAIUsageToModelCall` (OpenAI-style / has `total_tokens`) or
  `mapAnthropicUsageToModelCall` (provider `"anthropic"`); flat explicit usage uses
  `mapGenericUsageToModelCall` (default). Gemini/Grok use the generic path.

## Exact fields supported

From the example (`npm run example:recorder-wrapper` → import):

- `exact_model_calls`: **2**
- `exact_token_count`: **8900** — OpenAI 3,600 (explicit total) + Anthropic 5,300 (derived
  4,200+1,100).
- `exact_cost_usd`: **0.13** — 0.04 + 0.09 (normalized, no float artifact).
- `build_result` / `lint_result`: **pass**.

Recorded per call: provider set correctly, explicit total preserved (OpenAI 3600), total
derived where both explicit (Anthropic 5300), measured `latencyMs` captured, tool calls
recorded with `success`.

## Fields still unknown

- `exact_energy_wh`: **null** — never recorder-measured.
- Any usage a call omits stays `null`. Cost is never inferred from tokens; totals derived
  only from two explicit values.
- Model-call latency is captured but has no field in the normalized schema (noted in
  `limitations`).

## Limitations

- Records only explicit metadata from user-provided callbacks; it does not read real provider
  responses or token usage automatically.
- Callbacks in the example are local stubs; no provider is contacted.
- Synthetic demo data only.

## Example workflow

```bash
npm run example:recorder-wrapper
# → examples/recorder-wrapper.recorded.example.json (synthetic demo data)

npm run import:recorded -- examples/recorder-wrapper.recorded.example.json
# → NormalizedManualTrace with exact_model_calls / exact_token_count / exact_cost_usd populated
```

## How this feeds the pipeline

`createRunLeakRecorder(...)` → wrapped callbacks → `finish()` → `RecordedCodingSession` →
`importRecordedSessionJson` / `recordedSessionToNormalizedTrace` → `NormalizedManualTrace`.
From there the existing coding-agent detectors, `/compare`, and `/bench` consume it unchanged,
with `exact_*` populated where real metadata exists. No page or engine was redesigned.

## Claims discipline

Records only explicit metadata from user callbacks. Calls no providers. Infers no missing
tokens. Does not estimate cost from tokens. Does not estimate energy/heat. No production
validation. No customer savings.
