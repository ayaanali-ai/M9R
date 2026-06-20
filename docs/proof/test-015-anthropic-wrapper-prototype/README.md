# RunLeak Test Case 015: Anthropic-Style Provider Wrapper Prototype

## Purpose

First provider-specific wrapper prototype using an Anthropic Messages-style response shape. It
proves the provider-integration contract **without** calling Anthropic or any external API —
the callback is mocked and no SDK is imported.

No Anthropic/Claude/OpenAI/Google/xAI/Codex/OpenCode calls, no SDK dependency, no API keys, no
DB, no SignalLeak/MissionLeak, no inferred tokens, no cost-from-tokens, no energy/heat, no page
redesigns.

- Wrapper: `src/lib/provider-wrappers/anthropic-wrapper.ts`
- Example: `examples/anthropic-wrapper-example.ts` (`npm run example:anthropic-wrapper`)
- Generated: `examples/anthropic-wrapper.recorded.example.json`
- Normalized: `examples/anthropic-wrapper.normalized.example.json`

## Why a mocked wrapper comes before real SDK integration

The wrapper contract (read explicit usage → map → record success/failure → rethrow) can be
fully proven against a mocked response shape. Locking the response-reading and honesty rules
now means the real SDK integration is a drop-in: swap the mocked callback for a real client
call. No estimation paths can sneak in later.

## Response shape supported

Minimal local types (no SDK import):

```ts
type AnthropicStyleUsage = { input_tokens?: number; output_tokens?: number };
type AnthropicStyleResponse = {
  id?: string; model?: string; usage?: AnthropicStyleUsage;
  content?: unknown; stop_reason?: string | null;
};
```

`recordAnthropicStyleCall({ recorder, id, model?, promptSummary?, outputSummary?, costUsd?, call })`
runs `call()`, returns the original response unchanged, reads only
`response.usage.input_tokens` / `output_tokens`, and maps them via
`mapAnthropicUsageToModelCall`. Latency/success/failure are owned by the existing recorder
wrapper.

## Exact fields supported

From the example (`npm run example:anthropic-wrapper` → import):

- `exact_model_calls`: **3** (all calls listed, including the failed one).
- `exact_token_count`: **5000** — only call-1's explicit usage (4,100 + 900, total derived).
- `exact_cost_usd`: **0.07** — only call-1's explicit cost.
- `exact_energy_wh`: **null**.

Per-call: call-1 `success: true`, total derived 5000, cost 0.07; provider `anthropic`.

## Missing-usage behavior

Call-2 returns a response with **no** `usage`. Result: `inputTokens` / `outputTokens` /
`totalTokens` all `null`, cost `null`, `success: true`. Nothing is estimated.

## Failed-call behavior

Call-3's mocked callback throws. Result: the call is recorded with `success: false` and
`errorSummary: "mocked provider error: rate limit"`, all usage `null`, and the **original
error is rethrown** (caught in the example). No usage is invented for the failed call.

## Fields still unknown

- `exact_energy_wh`: always null — never recorder-measured.
- Any usage a response omits stays null. Cost is never inferred from tokens; total is derived
  only from two explicit values.
- Latency captured per call but has no field in the normalized schema (noted in
  `limitations`).

## Limitations

- Mocked callback only; no real Anthropic request is made and no SDK is imported.
- Synthetic demo data only.
- The wrapper reads usage from the resolved response; if a real client shapes usage
  differently, the real integration maps it before calling the wrapper.

## How this satisfies PROVIDER_INTEGRATION_CHECKLIST.md

- Usage fields explicit ✓ · No inferred tokens ✓ · No inferred cost ✓ · No energy/heat ✓
- Errors rethrown ✓ · Failed call recorded ✓ · No secrets in trace (summaries only) ✓
- Examples synthetic ✓ · Lint/build pass ✓ · Import path works ✓ · Benchmark rows still
  honest (tokens/cost only where explicit, energy null) ✓

## Next steps toward real SDK integration

Replace the mocked callback with a real Anthropic client call (owned by the user), passing the
real `response.usage` through this same wrapper. No RunLeak logic changes — only the callback's
body. Energy stays a configurable estimate until hardware telemetry, gated per
`docs/SIGNAL_NATIVE_AI.md`.

## Claims discipline

Mocked callback only. No SDK import. No external API call. No inferred usage. No cost estimation
from tokens. No energy/heat. No production validation. No customer savings.
