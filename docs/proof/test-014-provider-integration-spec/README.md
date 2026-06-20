# RunLeak Test Case 014: Provider Integration Spec

## Purpose

Define a precise provider-integration contract — and add the model-call failure type boundary
it depends on — **before** implementing any real provider SDK wrapper. This is a
spec/documentation + type-boundary task only.

No live provider integration, no external API calls, no API keys, no DB, no inferred tokens,
no cost-from-tokens, no energy/heat, no SignalLeak/MissionLeak, no homepage change, no page
redesigns.

## Why the spec comes before a provider SDK

A real integration is a thin adapter: call a provider, read its explicit usage, map it, record
success/failure, rethrow errors. Fixing that contract and its honesty rules in writing — plus
the `success`/`errorSummary` type boundary — means the first real integration is small and
cannot quietly start estimating. The reference control flow already exists in
`src/lib/recorder-wrapper.ts`.

## Schema changes made

`RecordedModelCall` (in `src/lib/trace-recorder-schema.ts`) gained two optional fields:

```ts
success?: boolean | null;
errorSummary?: string;
```

Both optional, so all existing examples and recorded JSON remain valid. Missing `success`
means unknown/null. Usage is never inferred for failed calls.

## Failure semantics (implemented in the wrapper)

`recorder-wrapper.ts` `recordModelCall`:

- success path records `success: true`;
- throw path records `success: false` with a one-line `errorSummary`, then **rethrows** the
  original error;
- usage/cost on a failed call are only whatever the caller supplied — never invented.

Tool-call behavior was unchanged (it already recorded `success`/`errorSummary`).

Verified: the example's model calls now serialize `success: true`; a thrown callback would
serialize `success: false` + `errorSummary`. Exact fields are unchanged (2 calls, 8,900
tokens, $0.13, energy null).

## Provider wrapper contract (summary)

A provider wrapper MUST: accept a user-supplied client/callback; call the provider; capture
start/end + latency; capture explicit usage only; map via the provider usage mappers; record
success/failure; rethrow errors; never invent usage; never estimate cost; preserve the result
shape. Full text: `docs/PROVIDER_INTEGRATION_SPEC.md`. Gate: `docs/PROVIDER_INTEGRATION_CHECKLIST.md`.

## Failure handling rules

- Failed calls still produce a recorded model-call event when possible.
- Usage stays `null`/omitted when unavailable.
- Errors are summarized (`errorSummary`), not dumped with secrets/stack traces.
- Original errors are rethrown unchanged.

## Fields still unknown

- `exact_energy_wh`: always null — never recorder-measured.
- Any usage a provider does not return stays null. Cost never inferred from tokens.
- Latency captured per call but has no field in the normalized schema (noted in
  `limitations`).

## Next recommended implementation

Implement **one** provider first (not in this test): the OpenAI-style usage path (mapper
already supports explicit `total_tokens`) or the Anthropic-style path (simple input/output).
It is a thin adapter producing `usage`/`costUsd` from a real provider response and handing
them to `recordModelCall` — satisfying every box in
`docs/PROVIDER_INTEGRATION_CHECKLIST.md`.

## Claims discipline

Spec only. No provider integration, no live recorder, no SDK release. No external API calls.
No invented numbers. No production validation. No customer savings.
