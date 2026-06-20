# RunLeak Test Case 012: Provider Usage Mappers + Cost Precision Guard

## Purpose

Add provider-specific usage mapping helpers that convert explicit OpenAI / Anthropic /
Google / xAI / local usage metadata into RunLeak `RecordedModelCall` objects, and fix
floating-point cost precision so recorded-session normalized outputs no longer show values
like `0.12000000000000001`.

This prepares RunLeak for a future live recorder **without building one**. No SignalLeak, no
MissionLeak, no live capture, no SDK, no external API calls, no DB, no inferred tokens, no
cost estimation from tokens, no energy/heat, and no page redesigns.

- Mappers: `src/lib/provider-usage-mappers.ts`
- Adapter cost-precision fix: `src/lib/recorded-session-adapter.ts` (one line)
- Example: `examples/provider-usage-mappers.example.ts` (`npm run example:provider-mappers`)
- Generated: `examples/provider-usage-mappers.recorded.example.json`
- Normalized: `examples/provider-usage-mappers.normalized.example.json`

## Supported mapper shapes

- `mapOpenAIUsageToModelCall` — `usage.{ input_tokens, output_tokens, total_tokens }`,
  provider forced to `"openai"`. Explicit `total_tokens` preserved.
- `mapAnthropicUsageToModelCall` — `usage.{ input_tokens, output_tokens }` (no total),
  provider forced to `"anthropic"`. Total derived only when both are explicit.
- `mapGenericUsageToModelCall` — flat `inputTokens/outputTokens/totalTokens`, provider =
  provided value or `"unknown"`.

`ProviderUsageKind` is exported for callers:
`"openai_responses" | "anthropic_messages" | "google_gemini" | "xai_grok" | "local_runtime"`.

## Exact fields supported

From the example (`npm run example:provider-mappers` → import):

- `exact_model_calls`: **3**
- `exact_token_count`: **11500** — OpenAI 3,900 (explicit total) + Anthropic 5,000 (derived
  4,100+900) + local 2,600 (derived 2,200+400).
- `exact_cost_usd`: **0.12** — OpenAI 0.04 + Anthropic 0.08; the local call supplied **no**
  cost, so it is excluded (not estimated).
- `exact_energy_wh`: **null**.

Per-call verification: explicit totals preserved (OpenAI 3900), totals derived where both
input+output explicit (Anthropic 5000, local 2600), provider set correctly, omitted cost
stays `null`.

## Validation rules

- `inputTokens` / `outputTokens` / `totalTokens` must be non-negative integers when present.
- `costUsd` must be non-negative when present.
- `latencyMs` must be non-negative when present.
- model-call `id` is required.
- Violations throw with a clear message (malformed sessions are rejected, not coerced).

## Cost precision rule

`normalizeUsd(value)` removes float artifacts by keeping up to **8 decimal places**
(`Number(value.toFixed(8))`) — it does **not** round to cents. Example:
`0.12000000000000001 → 0.12`. Applied in the provider mappers (per-call cost) and in the
recorded-session adapter's summed `exact_cost_usd`. No other adapter behavior changed.

## Fields still unknown

- `exact_energy_wh`: always `null` — never recorder-measured.
- Any usage a call omits stays `null`. Cost is never inferred from tokens; total tokens are
  derived only from two explicit values.
- Latency is carried per call but has no field in the normalized schema (noted in
  `limitations`).

## Why provider mappers come before a live recorder

A live recorder must turn each provider's usage object into RunLeak's `RecordedModelCall`.
Defining and testing those mappings now — against explicit, hand-supplied metadata — fixes
the shape and the honesty rules before any interception exists. The recorder then only has to
call these mappers with real usage objects.

## Path to a future SDK

1. Provider usage mappers (done) — explicit usage object → `RecordedModelCall`.
2. Recorder Lite (done) — assemble calls into a `RecordedCodingSession`.
3. Live recorder / SDK (next) — wrap real coding-agent calls, pass their reported usage
   through these mappers, emit `runleak.recorded.v0` automatically.
4. The existing import → normalize → detect → compare → bench pipeline consumes it unchanged;
   energy stays a configurable estimate until hardware telemetry exists.

## Claims discipline

Mapping explicit usage metadata only. No inferred usage. No cost estimation from tokens. No
energy/heat. No production validation. No customer savings.
