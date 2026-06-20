# RunLeak Provider Integration Spec

> Status: **spec only.** This document defines the contract for future provider
> integrations. No live integration, SDK release, API key handling, or external API call
> exists or is authorized by this document. See `docs/SIGNAL_NATIVE_AI.md` for staging.

## Purpose

RunLeak provider integrations wrap real model calls and record **only explicit usage
metadata returned by the provider**. They convert that usage into a `RecordedModelCall` via
the existing provider usage mappers and assemble a `RecordedCodingSession` via the recorder
wrapper / Recorder Lite. They never estimate, never call anything RunLeak isn't given, and
never store secrets.

## Non-goals

- No cost estimation from tokens.
- No energy estimation (`exact_energy_wh` stays null; energy/heat remain configurable
  estimates, never recorder-measured).
- No hidden prompt capture by default.
- No storing secrets / API keys.
- No database requirement.
- No customer claims.
- No production validation claims.
- No safety-critical claims.

## Provider integration contract

A provider wrapper MUST:

- accept a user-supplied client/callback (it does not own credentials);
- call the provider via that callback;
- capture start/end timestamps;
- capture latency (wall-clock) when the provider does not report it;
- capture **explicit** provider usage metadata only;
- map usage through the provider usage mappers
  (`mapOpenAIUsageToModelCall` / `mapAnthropicUsageToModelCall` / `mapGenericUsageToModelCall`);
- record success/failure (`RecordedModelCall.success`, `errorSummary`);
- rethrow provider errors unchanged;
- never invent missing usage;
- never estimate missing cost (from tokens or otherwise);
- preserve the original result shape where possible (return the callback's result).

The reference control flow already exists in `src/lib/recorder-wrapper.ts`
(`createRunLeakRecorder(...).recordModelCall(...)`). A provider integration is a thin
adapter that produces the `usage` / `costUsd` arguments from a real provider response and
hands them to that wrapper.

## Data privacy rules

- `promptSummary` / `outputSummary` MUST be summaries, not full prompts, unless the user
  explicitly opts in.
- No API keys in traces.
- No raw secrets in traces.
- No full customer data by default.
- Allow redaction of summaries/errors before writing JSON.

## Failure handling

- Failed calls SHOULD still produce a recorded model-call event when possible.
- Usage fields remain `null`/omitted when unavailable — never inferred for failed calls.
- Errors are **summarized** (`errorSummary`), not dumped with secrets/stack traces.
- Original errors are **rethrown** unchanged.

The recorder wrapper implements this today: on a thrown callback it records the model call
with `success: false` and a one-line `errorSummary`, then rethrows. Successful calls record
`success: true`. Missing `success` means unknown/null.

## First provider recommendation

After this spec, implement **one** provider first — do not implement it in this test:

- **OpenAI-style usage path** — the mapper already supports explicit `total_tokens`, so the
  adapter is minimal; or
- **Anthropic-style usage path** — input/output token usage is simple and total is derived
  only when both are explicit.

Either is acceptable as the first integration; pick based on which provider response shape is
easiest to read explicit usage from.

## What stays unknown

`exact_energy_wh` is always null. Any usage a provider does not return stays null. Cost is
never inferred from tokens. Latency is captured per call but has no field in the normalized
trace schema (surfaced as a note).
