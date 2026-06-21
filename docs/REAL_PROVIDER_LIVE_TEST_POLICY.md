# RunLeak Real Provider Live-Test Policy

> Status: policy only. No live provider test exists yet. This defines the rules a future live
> test MUST follow before it can be merged.

## Env var requirements

- A live provider test runs **only** when `RUNLEAK_PROVIDER_TEST_ENABLED=true` is set.
- The provider key is read from the provider's own env var (e.g. `ANTHROPIC_API_KEY` or
  `OPENAI_API_KEY`), supplied by the user at runtime — never hard-coded, never defaulted.
- If the enable flag is absent or false, the live test is **skipped** (not failed).

## CI skip rule

- Live tests do **not** run in CI by default. CI never sets `RUNLEAK_PROVIDER_TEST_ENABLED`
  and never holds provider keys.
- Only synthetic/mocked examples and lint/build run in CI.

## No checked-in keys

- No real API keys in the repo, examples, fixtures, proof docs, or commit history.
- `.env.local` is never committed (gitignored). Only `.env.example` with placeholder names is
  tracked.

## No raw prompt storage

- Live tests record `promptSummary` / `outputSummary` only — never raw prompt/response bodies
  unless the user explicitly opts in.
- No secrets, tokens, headers, or PII in the recorded trace.

## Redaction requirement

- Any text written to a trace from a live run MUST pass through redaction first
  (see `docs/REAL_PROVIDER_TRACE_PRIVACY.md` and `src/lib/provider-integration-safety.ts`).

## Max prompt size

- Live tests use a **tiny** prompt (a single short sentence). No large documents, no real
  customer content.

## Max spend expectation

- A live test is expected to cost a negligible amount (well under US$0.01 per run) given the
  tiny prompt. It is a smoke test of the recording path, not a benchmark.

## Proof labeling requirements

- Proof artifacts must clearly label whether a run is **synthetic** (mocked) or a **real local
  live test with a user-owned key**.
- Real-run proof must state the provider, that the key was user-owned and local, that output
  was redacted, and that no energy/heat was measured.
- No production-validation or savings claims may be attached to a live test.
