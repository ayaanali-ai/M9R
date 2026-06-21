# RunLeak Test Case 017: Wrapper Comparison Example

## Purpose

Prove that the Anthropic-style and OpenAI-style wrapper outputs **both feed the same RunLeak
normalized-trace and comparison pipeline**. Two comparable synthetic recorded sessions are
generated via the two wrapper prototypes, normalized through the same adapter, and compared
with the existing comparison engine.

Mocked only: no SDK imports, no external API calls, no API keys, no DB, no SignalLeak/
MissionLeak, no inferred tokens (beyond total = explicit input + explicit output), no
cost-from-tokens, no energy/heat, no page redesigns.

- Example: `examples/provider-wrapper-comparison-example.ts` (`npm run example:wrapper-comparison`)
- Recorded: `…anthropic.recorded.example.json`, `…openai.recorded.example.json`
- Normalized: `…anthropic.normalized.example.json`, `…openai.normalized.example.json`
- Report: `examples/provider-wrapper-comparison.report.json`

## Why the comparison proof comes before real SDK integration

It demonstrates the end goal — provider-agnostic measured comparison — using only mocked
callbacks. Once a real SDK integration supplies real usage, nothing downstream changes: the
same normalize → detect → compare path already accepts both provider shapes.

## Anthropic-style path

`recordAnthropicStyleCall` (Test 015). Session: 2 successful calls with explicit input/output
tokens, 1 missing-usage call, 1 failed call; build/lint pass.

Normalized result: `exact_model_calls 4`, `exact_token_count 10400`
(4,300 + 6,100; totals derived from input+output), `exact_cost_usd 0.15` (0.06 + 0.09),
`exact_energy_wh null`.

## OpenAI-style path

`recordOpenAIStyleCall` (Test 016). Session: 2 successful calls with explicit usage (one with
explicit `total_tokens`), 1 missing-usage call, 1 failed call; build/lint pass.

Normalized result: `exact_model_calls 4`, `exact_token_count 9700`
(3,900 explicit total + 5,800 derived), `exact_cost_usd 0.13` (0.05 + 0.08),
`exact_energy_wh null`.

## Normalized output behavior

Both recorded sessions pass through `recordedSessionToNormalizedTrace` (the same adapter the
CLI uses) and produce standard `NormalizedManualTrace` objects — identical schema regardless
of provider. The CLI import (`npm run import:recorded -- <recorded.json>`) reproduces the same
normalized output for each side (see `anthropic-import-output.txt` / `openai-import-output.txt`).

## Comparison behavior

`compareNormalizedRuns({ baseline: anthropic, controlled: openai })` →
`examples/provider-wrapper-comparison.report.json`:

- `build_result`: pass → pass (**unchanged**)
- `lint_result`: pass → pass (**unchanged**)
- `exact_model_calls`: 4 → 4 (**unchanged**)
- `exact_token_count`: 10400 → 9700 (**improved** — measured on both sides)
- `exact_cost_usd`: 0.15 → 0.13 (**improved** — measured on both sides)
- `exact_energy_wh`: null → null (**unknown**)
- `qualityPreserved: true`, `findingsReduced: null` (no detector findings either side)

This confirms provider differences map into one comparison pipeline, with measured rows where
explicit metadata exists and `unknown` where it does not.

## Exact fields supported

`exact_model_calls`, `exact_token_count`, `exact_cost_usd`, `build_result`, `lint_result` —
populated only from explicit metadata supplied to the wrappers.

## Fields still unknown

- `exact_energy_wh`: always null — never recorder-measured (`unknown` in the comparison).
- Missing usage stays null and is never estimated; cost never inferred from tokens.
- Latency captured per call but has no field in the normalized schema.

## Failure-call behavior

Each session includes one failed call recorded with `success: false` + an `errorSummary`, with
usage left null and the original error rethrown (caught in the example). Failed calls count
toward `exact_model_calls` (a real attempt occurred) but contribute no tokens or cost.

## Limitations

- Mocked callbacks only; no real provider request, no SDK import.
- Synthetic demo data only.
- The two sides are illustrative provider runs, not a measured benchmark of either provider.

## Next recommended build

The first **real provider SDK integration**: swap one mocked callback for a real client call
(user's own key/client), passing the real `response.usage` through the existing wrapper. The
comparison pipeline shown here already consumes the result unchanged. Energy stays a
configurable estimate until hardware telemetry, gated per `docs/SIGNAL_NATIVE_AI.md`.

## Claims discipline

Mocked callbacks only. No SDK imports. No external API calls. No inferred usage except total =
explicit input + explicit output. No cost estimation from tokens. No energy/heat. No production
validation. No customer savings.
