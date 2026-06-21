# RunLeak Test Case 019D: Gemini Live Smoke Execution Proof + Recorded-Trace Caveat Fix

## Purpose

Finalize the proof that the **real** Gemini live smoke test (Test Case 019C) ran successfully
behind the opt-in gate, and fix misleading normalized-output caveats that wrongly described a
strict `runleak.recorded.v0` import as "pasted evidence". This is one local smoke test, not a
full SDK, not production tracing, not hosted telemetry.

## Proof that the live test ran

A single `generateContent` call to `gemini-2.5-flash-lite` succeeded with a user-owned key
(all three opt-in env vars set locally). See `live-smoke-output.txt` and `import-output.txt`.

```
live: true
provider: google
model: gemini-2.5-flash-lite
success: true
input_tokens: 13
output_tokens: 9
total_tokens: 22
costUsd: null
note: summaries only; raw prompt/response not stored; energy null
```

Recorded → imported → normalized via the existing pipeline:

- `examples/gemini-live-smoke.recorded.example.json` (recorded session)
- `examples/gemini-live-smoke.normalized.example.json` (normalized import, corrected caveats)

## Exact fields populated (live)

| Field | Value | Source |
|---|---|---|
| `exact_model_calls` | 1 | recorded `modelCalls` count |
| `exact_token_count` | 22 | explicit `totalTokenCount` (= 13 + 9) |
| `inputTokens` | 13 | Gemini `promptTokenCount` |
| `outputTokens` | 9 | Gemini `candidatesTokenCount` |
| `success` | true | recorder |
| `latencyMs` | 681 | measured wall-clock (per call; not in normalized schema) |

## Fields still unknown

- `exact_cost_usd`: **null** — no price-from-tokens; cost only if explicitly supplied.
- `exact_energy_wh`: **null** — never measured; energy/heat remain configurable estimates.
- Per-call latency is captured but has no field in the normalized schema.

## Privacy / redaction verification

- Summaries only: `promptSummary: "Tiny synthetic Gemini live smoke test prompt"`,
  `outputSummary: "Redacted Gemini live smoke test response summary"`.
- The callback returned only `model`, `responseId`, and explicit `usageMetadata` — no
  candidates / raw response body. The raw prompt was never stored.
- `redactProviderSecrets(...)` applied to all printed/saved text.

## API-key safety verification

- The `@google/genai` SDK is instantiated only inside the live-enabled path.
- `assertNoApiKeyInTraceText(json)` ran before writing the trace (throws on key-shaped text).
- No API key appears in stdout, examples, recorded/normalized JSON, or any proof doc.
- The recorded JSON contains only summaries + token counts — verified key-free.

## What was recorded

- `provider: "google"`, model id, `success: true`.
- Explicit usage: `promptTokenCount→inputTokens`, `candidatesTokenCount→outputTokens`,
  `totalTokenCount→totalTokens` (explicit total preserved).
- Timestamps and measured latency; safe summaries only.

## What was NOT recorded

- Raw prompt text.
- Raw response body / candidates.
- API keys, tokens, headers, or any secret.

## Caveat fix summary

`src/lib/recorded-session-adapter.ts` previously appended the manual-trace normalizer's
generic caveats to recorded-session imports, which was misleading for a strict recorded import:

- ~~"Structured from pasted evidence; not a measured trace."~~
- ~~"Risk/waste labels are qualitative heuristics over the pasted text, not detector findings."~~
- ~~"Token, cost, latency, energy, and heat are null unless supplied in the source."~~

These three are now dropped for recorded-session imports (per-note `Note:` entries are still
carried through), and replaced with accurate recorded-session limitations:

- "Imported from recorded session (schema runleak.recorded.v0)."
- "Exact model calls are counted from recorded modelCalls."
- "Exact token count is summed only from explicit per-call token fields."
- "Exact cost is summed only from explicit per-call costUsd fields."
- "Missing usage remains null/unknown."
- "Recorded latency is captured per call but not yet represented in the normalized schema."
- "exact_energy_wh stays null; energy/heat remain configurable estimates, not recorder-measured."
- "Waste labels remain detector/heuristic findings, not provider measurements."

Caveats were corrected, **not removed**. No overclaiming; energy is still never described as
measured.

## Allowed claims

- "One local Gemini live smoke test recorded explicit provider usage into RunLeak's
  recorded-session schema and normalized to exact model calls/tokens."
- "records explicit provider usage when returned"
- "unknown stays unknown"
- "local live test with user-owned key"

## Forbidden claims

- production validated
- customer validated
- cost savings proven
- energy measured
- works across all providers
- captures all waste

## Build / lint / import

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`)
- `npm run import:recorded -- examples/gemini-live-smoke.recorded.example.json` — normalized
  with corrected caveats (`import-output.txt`)

## Next recommended build

A small xAI / Grok live smoke behind the same opt-in gate (the `xai` provider already exists in
the schema enum), then a documented, opt-in local "record a real session" recipe. No hosted
tracing, no daemon; energy stays a configurable estimate, never recorder-measured.
