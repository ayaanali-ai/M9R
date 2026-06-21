# RunLeak Real Provider Trace Privacy

> Status: policy + examples only. All secrets shown below are **fake**.

## What is safe to record

- Model name / provider.
- Explicit usage metadata returned by the provider (`input_tokens`, `output_tokens`,
  `total_tokens`).
- Explicit caller-supplied `costUsd`.
- Timestamps and latency.
- Short **summaries** of the prompt and output (`promptSummary` / `outputSummary`).
- Files changed, commands run, build/lint results, known errors (summarized).
- Success/failure and a one-line `errorSummary`.

## What is unsafe to record

- API keys, access tokens, bearer/auth headers, cookies, session tokens.
- Private keys or other secrets.
- Raw prompt or raw response bodies by default.
- Customer PII, PHI, payment data, or other regulated/sensitive data.
- Full stack traces that may embed secrets.

## Default summary-only policy

`promptSummary` / `outputSummary` are **summaries**, not raw bodies. Raw prompt/response
capture is **opt-in only** and must still be redacted before writing or sharing.

## Redaction examples (fake secrets only)

Before:

```
Calling model with key sk-ant-FAKE0000000000000000000000000000 and
Authorization: Bearer FAKEtoken_aaaaaaaaaaaaaaaaaaaa for user jane@example.com
```

After redaction:

```
Calling model with key [REDACTED_API_KEY] and
Authorization: Bearer [REDACTED] for user [REDACTED_EMAIL]
```

Before:

```
OPENAI_API_KEY=sk-FAKE1111111111111111111111111111
```

After:

```
OPENAI_API_KEY=[REDACTED_API_KEY]
```

These map to the conservative patterns in `src/lib/provider-integration-safety.ts`
(`redactProviderSecrets`). The helper targets obvious key shapes
(`sk-...`, `sk-ant-...`), `Authorization: Bearer ...`, and email addresses. It is a
best-effort guard, not a guarantee — review traces before sharing.

## Sharing guidance

- Run redaction before saving or sharing any trace derived from a real run.
- Re-read the trace and confirm no secrets, tokens, or PII remain.
- Prefer summaries; only opt into raw capture when necessary and still redact.
- Keep real-run traces local unless they have been reviewed and redacted.
