# RunLeak Real Provider Integration Plan

> Status: **planning / safety-gate only.** No real provider integration exists. This document
> gates the first one. No external API calls, no SDK dependencies, no real keys are introduced
> by this document. See `docs/SIGNAL_NATIVE_AI.md` for overall staging.

## Purpose

RunLeak's first real provider integration must prove that a real provider response can be
recorded into `runleak.recorded.v0` **without changing RunLeak's measurement rules**. Exact
fields still come only from explicit usage the provider returns; energy/heat stay null; nothing
is estimated.

## First provider selection

**Recommendation: Anthropic first.**

Justification:

- Current development is Claude-heavy, so a local live test with a user-owned key is the
  easiest to actually run and verify.
- The Anthropic Messages `usage` object exposes `input_tokens` and `output_tokens` directly,
  which map cleanly through `mapAnthropicUsageToModelCall` (total derived only when both are
  explicit) — already proven against mocks in Test 015.
- The wrapper control flow (`recordAnthropicStyleCall`) already exists; the real integration is
  only a thin callback body swap.

OpenAI remains a strong fast-follow (explicit `total_tokens` is already supported via
`mapOpenAIUsageToModelCall`, proven in Test 016). Pick **one** first; do not implement it in
this test.

## Integration boundary

The real integration MUST:

- accept a **user-owned** provider client;
- accept a **user-owned** callback;
- call the provider **only inside the user callback** (RunLeak never holds credentials);
- record returned usage metadata **only**;
- preserve the original response shape (return it unchanged);
- rethrow provider errors;
- write `runleak.recorded.v0`;
- feed the existing CLI / import / comparison path unchanged.

The reference flow is `src/lib/recorder-wrapper.ts` +
`src/lib/provider-wrappers/anthropic-wrapper.ts`. A real integration supplies real
`response.usage`; no RunLeak logic changes.

## Non-goals

- No provider abstraction framework.
- No multi-provider SDK.
- No streaming support yet.
- No DB.
- No hosted tracing.
- No background daemon.
- No prompt storage by default.
- No cost estimation.
- No energy/heat measurement.

## API-key safety

- Never store API keys in recorded sessions.
- Never print API keys in examples.
- Never commit `.env.local`.
- Examples must use placeholder env names only (see `.env.example`).
- Docs must show safe env handling.
- Traces must be safe to share after redaction.

## Data privacy

- `promptSummary` / `outputSummary` default to **summaries**, not raw prompt/response bodies.
- Raw prompt capture is **opt-in only**.
- Traces must not include secrets, access tokens, private keys, cookies, auth headers, or
  customer PII by default.
- Redaction must run before saving or sharing traces.

See `docs/REAL_PROVIDER_TRACE_PRIVACY.md`.

## Live-test policy

Before any real provider wrapper is merged:

- live test must be **optional**;
- live test must be **skipped unless an env var is present**
  (`RUNLEAK_PROVIDER_TEST_ENABLED=true`);
- live test must **not run in CI** by default;
- live test must use a **tiny prompt**;
- output must be **redacted**;
- proof docs must clearly label **real vs synthetic** runs.

See `docs/REAL_PROVIDER_LIVE_TEST_POLICY.md`.

## Claims policy

Allowed:

- "records explicit provider usage when returned"
- "unknown stays unknown"
- "synthetic proof"
- "local live test with user-owned key" — only **after** actually tested

Not allowed:

- "saves X%"
- "measures energy"
- "production validated"
- "works across all providers"
- "captures all agent waste"
- "guaranteed cost reduction"

## Fields still unknown

`exact_energy_wh` stays null. Any usage a provider does not return stays null. Cost is never
inferred from tokens. Latency is captured per call but has no field in the normalized schema.
