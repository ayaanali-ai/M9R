# RunLeak Test Case 019C: Gemini Live Smoke Test Behind Opt-In Gate

## Purpose

Prove that a **real** Gemini response can be recorded into `runleak.recorded.v0` using the
existing RunLeak pipeline — but only behind an explicit local opt-in gate. This is one local
smoke test, not a full SDK, not production tracing, not hosted telemetry, not multi-provider
support.

- Example: `examples/gemini-live-smoke.example.ts` (`npm run example:gemini-live-smoke`)
- Wrapper: `src/lib/provider-wrappers/gemini-wrapper.ts` (`recordGeminiStyleCall`)
- Dependency added: `@google/genai` (normal dependency; imported only inside the live path)

## Why this is a smoke test, not production validation

It makes at most **one tiny** `generateContent` call with a synthetic prompt to confirm the
record→normalize path works on a real response. It measures nothing about performance, cost
efficiency, or savings, and makes no production or customer claims.

## Exact env vars required (all three, or it skips)

- `RUNLEAK_PROVIDER_TEST_ENABLED=true`
- `GEMINI_API_KEY=<user-owned key, supplied locally>`
- `GEMINI_LIVE_TEST_MODEL=<a small Gemini model id, e.g. gemini-2.5-flash-lite>`

## Skipped-by-default behavior

With none of the opt-in vars set, the example **skips and exits 0** with a clear message and
writes `live-skipped-output.txt`. It does **not** create fake live artifacts. It also skips
when `CI=true` unless the enable flag is explicitly set. Default proof for this run:

```
Gemini live smoke test SKIPPED: RUNLEAK_PROVIDER_TEST_ENABLED is not 'true'. No live call was made; no live artifacts written.
```

(See `live-skipped-output.txt` / `live-smoke-output.txt`.)

## API-key safety behavior

- The SDK is instantiated only inside the live-enabled path.
- No API key is printed to stdout or written to any JSON artifact.
- `assertNoApiKeyInTraceText(json)` runs before the trace is written — it throws if any
  key-shaped string is present (includes the `AIza…` Google key shape).
- `redactProviderSecrets(...)` is applied to anything printed or saved (including error text).

## Privacy / redaction behavior

- Summaries only: `promptSummary: "Tiny synthetic Gemini live smoke test prompt"`,
  `outputSummary: "Redacted Gemini live smoke test response summary"`.
- The callback returns only `model`, `responseId`, and explicit `usageMetadata` — **no
  candidates / raw response body**, and the raw prompt is never stored.

## What gets recorded (when live)

- `provider: "google"`, model id, `success`.
- Explicit Gemini usage mapped to RunLeak fields:
  - `promptTokenCount` → `inputTokens`
  - `candidatesTokenCount` → `outputTokens`
  - `totalTokenCount` → `totalTokens` (explicit total preserved as-is)
- Timestamps and measured latency.
- Safe summaries only.

The wrapper converts Gemini's `usageMetadata` to flat explicit usage and records via
`recorder.recordModelCall` (`provider: "google"`), which routes through
`mapGenericUsageToModelCall`. The generic mapper preserves the explicit total and never infers
missing values, so no Gemini-specific mapper was required.

## What does NOT get recorded

- Raw prompt text.
- Raw response body / candidates.
- API keys, tokens, headers, or any secret.

## Exact fields supported (when live)

`exact_model_calls`, `exact_token_count` (from explicit prompt/candidates/total),
`build_result` / `lint_result` (set "unknown" here — this run is not a build). `exact_cost_usd`
stays **null** (no price-from-tokens; cost only if explicitly supplied).

## Fields still unknown

- `exact_energy_wh`: always null — never measured.
- `exact_cost_usd`: null unless the caller explicitly supplies a cost.
- Latency captured per call but has no field in the normalized schema.

## Import step (only if a live trace exists)

When live runs, it writes `examples/gemini-live-smoke.recorded.example.json`. Import with:

```
npm run import:recorded -- examples/gemini-live-smoke.recorded.example.json
```

Then save the normalized output to `examples/gemini-live-smoke.normalized.example.json`.
This run **skipped**, so no recorded/normalized live artifacts were created and no import ran.

## Allowed claims

- "records explicit provider usage when returned"
- "unknown stays unknown"
- "synthetic proof"
- "local live test with user-owned key" — only after actually tested

## Forbidden claims

- "saves X%", "measures energy", "production validated", "works across all providers",
  "captures all agent waste", "guaranteed cost reduction".

## This run

Live test **RAN** locally with a user-owned key (all three opt-in env vars set). One tiny
`generateContent` call to `gemini-2.5-flash-lite` succeeded and recorded explicit usage:

- `inputTokens: 13`, `outputTokens: 9`, `totalTokens: 22` (explicit Gemini `totalTokenCount`)
- `success: true`, `latencyMs: 681`, `costUsd: null`, energy null
- summaries only — no raw prompt/response stored; no API key in any artifact

Artifacts written:
- `examples/gemini-live-smoke.recorded.example.json` (recorded session)
- `examples/gemini-live-smoke.normalized.example.json` (after `npm run import:recorded`)
- proof: `live-smoke-output.txt`, `import-output.txt`

The import normalized the trace to `exact_token_count: 22`, `exact_model_calls: 1`,
`exact_cost_usd: null`, `exact_energy_wh: null`, `trace_kind: "normalized_manual"`.

(The earlier `live-skipped-output.txt` records the default skipped-by-default behavior when the
opt-in vars are absent.)

## Next recommended build

After a successful local Gemini live smoke, a small **xAI / Grok live smoke** behind the same
gate (it already exists in the provider enum as `xai`), then a documented, opt-in local
"record a real session" recipe. No hosted tracing, no daemon, energy still a configurable
estimate, gated per `docs/SIGNAL_NATIVE_AI.md`.

## Claims discipline

No live call unless explicitly enabled. No checked-in keys. No raw secret output. No raw
prompt/response storage by default. No token inference. No cost estimation. No energy/heat
measurement. No customer savings. No production validation.
