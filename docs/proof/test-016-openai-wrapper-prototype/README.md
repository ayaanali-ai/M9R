# RunLeak Test Case 016: OpenAI-Style Provider Wrapper Prototype

## Purpose

Second provider-specific wrapper prototype, using an OpenAI-style response shape. It proves
the OpenAI usage path (which carries an explicit `total_tokens`) **without** calling OpenAI or
any external API — the callback is mocked and no SDK is imported.

No OpenAI/Anthropic/Google/xAI/Claude/Codex/OpenCode calls, no SDK dependency, no API keys, no
DB, no SignalLeak/MissionLeak, no inferred tokens (beyond deriving total from explicit
input+output), no cost-from-tokens, no energy/heat, no page redesigns.

- Wrapper: `src/lib/provider-wrappers/openai-wrapper.ts`
- Example: `examples/openai-wrapper-example.ts` (`npm run example:openai-wrapper`)
- Generated: `examples/openai-wrapper.recorded.example.json`
- Normalized: `examples/openai-wrapper.normalized.example.json`

## Why a mocked wrapper comes before real SDK integration

The usage-reading and honesty rules can be fully proven against a mocked response shape.
Fixing them now means the real OpenAI integration is a drop-in: swap the mocked callback for a
real client call; the mapping, total-tokens handling, and failure semantics do not change.

## Response shape supported

Minimal local types (no SDK import):

```ts
type OpenAIStyleUsage = { input_tokens?: number; output_tokens?: number; total_tokens?: number };
type OpenAIStyleResponse = { id?: string; model?: string; usage?: OpenAIStyleUsage; output?: unknown; choices?: unknown };
```

`recordOpenAIStyleCall({ recorder, id, model?, promptSummary?, outputSummary?, costUsd?, call })`
uses a clear two-step pattern: run `call()`, read explicit `response.usage`, record via
`mapOpenAIUsageToModelCall`, and return the unchanged response. Latency is measured explicitly
around the callback and passed to the recorder.

## Exact fields supported

From the example (`npm run example:openai-wrapper` → import):

- `exact_model_calls`: **4** (all calls listed, including the failed one).
- `exact_token_count`: **9000** — call-1 3,700 (explicit total) + call-2 5,300 (derived
  4,200+1,100). call-3/call-4 contribute nothing (no usage).
- `exact_cost_usd`: **0.11** — call-1 0.05 + call-2 0.06.
- `exact_energy_wh`: **null**.

## total_tokens behavior

- **Explicit present (call-1):** preserved exactly (3,700).
- **Missing but input+output explicit (call-2):** derived as input+output (5,300) by the
  mapper — the only allowed derivation.
- **Usage missing (call-3):** `totalTokens` stays `null` — never reconstructed.

## Missing-usage behavior

Call-3 returns a response with no `usage`. Result: `inputTokens` / `outputTokens` /
`totalTokens` / `cost` all `null`, `success: true`. Nothing estimated.

## Failed-call behavior

Call-4's mocked callback throws. Result: recorded with `success: false` and
`errorSummary: "mocked provider error: timeout"`, all usage `null`, and the **original error is
rethrown** (caught in the example). No usage invented.

## Fields still unknown

- `exact_energy_wh`: always null — never recorder-measured.
- Any usage a response omits stays null. Cost never inferred from tokens; total derived only
  from two explicit values.
- Latency captured per call but has no field in the normalized schema (noted in
  `limitations`).

## Limitations

- Mocked callback only; no real OpenAI request, no SDK import.
- Synthetic demo data only.

## How this satisfies PROVIDER_INTEGRATION_CHECKLIST.md

- Usage fields explicit ✓ · No inferred tokens (beyond explicit input+output → total) ✓ ·
  No inferred cost ✓ · No energy/heat ✓
- Errors rethrown ✓ · Failed call recorded ✓ · No secrets in trace (summaries only) ✓
- Examples synthetic ✓ · Lint/build pass ✓ · Import path works ✓ · Benchmark rows still
  honest (tokens/cost only where explicit, energy null) ✓

## Next steps toward real SDK integration

Replace the mocked callback with a real OpenAI client call (owned by the user), passing the
real `response.usage` through this same wrapper. No RunLeak logic changes — only the callback
body. Energy stays a configurable estimate until hardware telemetry, gated per
`docs/SIGNAL_NATIVE_AI.md`.

## Claims discipline

Mocked callback only. No SDK import. No external API call. No inferred usage beyond explicit
input+output → total. No cost estimation from tokens. No energy/heat. No production validation.
No customer savings.
