# RunLeak Test Case 019: Anthropic Live Smoke Test Behind Opt-In Gate

## Purpose

Prove that a **real** Anthropic response can be recorded into `runleak.recorded.v0` using the
existing RunLeak pipeline — but only behind an explicit local opt-in gate. This is one local
smoke test, not a full SDK, not production tracing, not hosted telemetry, not multi-provider
support.

- Example: `examples/anthropic-live-smoke.example.ts` (`npm run example:anthropic-live-smoke`)
- Dependency added: `@anthropic-ai/sdk` (normal dependency; imported only inside the live path)

## Why this is a smoke test, not production validation

It makes at most **one tiny** Messages call with a synthetic prompt to confirm the
record→normalize path works on a real response. It measures nothing about performance, cost
efficiency, or savings, and makes no production or customer claims.

## Exact env vars required (all three, or it skips)

- `RUNLEAK_PROVIDER_TEST_ENABLED=true`
- `ANTHROPIC_API_KEY=<user-owned key, supplied locally>`
- `ANTHROPIC_LIVE_TEST_MODEL=<a small Claude model id>`

## Skipped-by-default behavior

With none of the opt-in vars set, the example **skips and exits 0** with a clear message and
writes `live-skipped-output.txt`. It does **not** create fake live artifacts. It also skips
when `CI=true` unless the enable flag is explicitly set. Default proof for this run:

```
Anthropic live smoke test SKIPPED: RUNLEAK_PROVIDER_TEST_ENABLED is not 'true'. No live call was made; no live artifacts written.
```

(See `live-skipped-output.txt` / `live-smoke-output.txt`.)

## API-key safety behavior

- The SDK is instantiated only inside the live-enabled path.
- No API key is printed to stdout or written to any JSON artifact.
- `assertNoApiKeyInTraceText(json)` runs before the trace is written — it throws if any
  key-shaped string is present.
- `redactProviderSecrets(...)` is applied to anything printed or saved (including error text).

## Privacy / redaction behavior

- Summaries only: `promptSummary: "Tiny synthetic live smoke test prompt"`,
  `outputSummary: "Redacted live smoke test response summary"`.
- The callback returns only `id`, `model`, explicit `usage`, and `stop_reason` — **no content
  blocks / raw response body**, and the raw prompt is never stored.

## What gets recorded (when live)

- `provider: "anthropic"`, model id, `success`.
- Explicit `usage.input_tokens` / `output_tokens` (total derived from both, per the mapper).
- Timestamps and measured latency.
- Safe summaries only.

## What does NOT get recorded

- Raw prompt text.
- Raw response body / content blocks.
- API keys, tokens, headers, or any secret.

## Exact fields supported (when live)

`exact_model_calls`, `exact_token_count` (from explicit input/output), `build_result` /
`lint_result` (set "unknown" here — this run is not a build). `exact_cost_usd` stays **null**
(no price-from-tokens; cost only if explicitly supplied).

## Fields still unknown

- `exact_energy_wh`: always null — never measured.
- `exact_cost_usd`: null unless the caller explicitly supplies a cost.
- Latency captured per call but has no field in the normalized schema.

## Allowed claims

- "records explicit provider usage when returned"
- "unknown stays unknown"
- "synthetic proof"
- "local live test with user-owned key" — only after actually tested

## Forbidden claims

- "saves X%", "measures energy", "production validated", "works across all providers",
  "captures all agent waste", "guaranteed cost reduction".

## This run

Live test **SKIPPED** (no opt-in env vars present). No live call was made, no recorded/
normalized live artifacts were created. Lint and build are green. To run live locally, set the
three env vars above (in a local `.env.local`, never committed) and run
`npm run example:anthropic-live-smoke`, then
`npm run import:recorded -- examples/anthropic-live-smoke.recorded.example.json`.

## Next recommended build

After a successful local live smoke, a small **OpenAI live smoke** behind the same gate, then
a documented, opt-in local "record a real session" recipe. No hosted tracing, no daemon,
energy still a configurable estimate, gated per `docs/SIGNAL_NATIVE_AI.md`.

## Claims discipline

No live call unless explicitly enabled. No checked-in keys. No raw secret output. No raw
prompt/response storage by default. No token inference. No cost estimation. No energy/heat
measurement. No customer savings. No production validation.
