# RunLeak Test Case 018: Real Provider Integration Plan + Safety Gate

## Purpose

Create the safety, privacy, and integration plan required **before** any real provider SDK
call is added. Planning / spec / test-gate only — no real integration, no external API calls,
no SDK dependencies, no real keys, no DB, no estimation, no page redesigns.

## Why the safety gate comes before real SDK integration

A real provider call introduces the first risks RunLeak has not faced: API keys, raw
prompt/response bodies, CI secret exposure, and accidental "measured" overclaims. Fixing the
env handling, privacy defaults, live-test policy, and claims boundaries in writing — plus a
small dependency-free safety helper — means the first real integration is a thin, well-bounded
callback swap that cannot leak secrets or invent metrics.

## Selected first provider

**Anthropic first.** Current development is Claude-heavy (easiest to live-test with a
user-owned key), the Messages `usage` object maps cleanly via `mapAnthropicUsageToModelCall`
(proven in Test 015), and the wrapper control flow already exists. OpenAI is the fast-follow
(explicit `total_tokens` already supported, proven in Test 016). One provider first; not
implemented in this test.

## Docs created

- `docs/REAL_PROVIDER_INTEGRATION_PLAN.md` — purpose, provider selection + justification,
  integration boundary, non-goals, API-key safety, data privacy, live-test policy, claims
  policy, fields still unknown.
- `docs/REAL_PROVIDER_LIVE_TEST_POLICY.md` — env var requirements, CI skip rule, no
  checked-in keys, no raw prompt storage, redaction requirement, max prompt size, max spend
  expectation, proof labeling.
- `docs/REAL_PROVIDER_TRACE_PRIVACY.md` — safe vs unsafe to record, summary-only default,
  redaction examples (fake secrets only), sharing guidance.

## Checklist additions

`docs/PROVIDER_INTEGRATION_CHECKLIST.md` gained a **"Before real SDK integration"** section:
provider chosen, env handling documented, live test opt-in only, CI skip rule, redaction path,
summary-only prompt default, no raw keys in traces, no real keys in examples, no production
claims, no customer savings claims, no energy/heat measurement claims.

## Env policy

- `.env.example` added with **placeholders only**: `RUNLEAK_PROVIDER_TEST_ENABLED=false`,
  `ANTHROPIC_API_KEY=`, `OPENAI_API_KEY=`. `.gitignore` updated with `!.env.example` so the
  template is tracked while all other `.env*` (incl. `.env.local`) stay ignored.
- No `.env.local` created. No real keys anywhere.

## Privacy policy

Summary-only by default (`promptSummary` / `outputSummary`), raw capture opt-in and still
redacted, no secrets/tokens/PII in traces, redaction before save/share.

## Optional safety helper

`src/lib/provider-integration-safety.ts` (dependency-free, typechecked by build):

- `isLiveProviderTestEnabled(env?)` — true only when `RUNLEAK_PROVIDER_TEST_ENABLED === "true"`.
- `assertNoApiKeyInTraceText(text)` — throws if text matches obvious key shapes.
- `redactProviderSecrets(text)` — best-effort redaction of key shapes, bearer tokens, emails.

Best-effort guards, not a guarantee; review traces before sharing.

## Fields still unknown

`exact_energy_wh` stays null (never measured). Any usage a provider does not return stays null.
Cost never inferred from tokens. Latency captured per call but has no normalized-schema field.

## Next recommended build

The first **real Anthropic integration**, behind this gate: a thin wrapper that takes the
user's own Anthropic client, calls it inside the user callback, passes the real
`response.usage` through `mapAnthropicUsageToModelCall` / `recordAnthropicStyleCall`, redacts
summaries, and only runs live when `RUNLEAK_PROVIDER_TEST_ENABLED=true`. Every box in the
checklist's "Before real SDK integration" section must be satisfied; energy stays a
configurable estimate, gated per `docs/SIGNAL_NATIVE_AI.md`.

## Claims discipline

No real provider call. No SDK dependency. No real secrets. No production claims. No customer
savings. Energy/heat remain unknown or configurable estimate only.
