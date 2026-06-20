# Redaction

RunLeak can scan trace files for likely secrets and replace them with
placeholders before sharing or uploading.

## What Redaction Catches

| Pattern | Placeholder |
|---------|-------------|
| OpenAI API keys (`sk-...`) | `[REDACTED_OPENAI_KEY]` |
| Anthropic API keys (`sk-ant-...`) | `[REDACTED_ANTHROPIC_KEY]` |
| Stripe secret keys (`sk_live_...`, `rk_live_...`) | `[REDACTED_STRIPE_KEY]` |
| Stripe publishable keys (`pk_live_...`) | `[REDACTED_STRIPE_KEY]` |
| Supabase service keys (`sbp_...`) | `[REDACTED_SUPABASE_KEY]` |
| AWS access keys (`AKIA...`) | `[REDACTED_AWS_KEY]` |
| GitHub tokens (`ghp_...`, `gho_...`, `github_pat_...`) | `[REDACTED_GITHUB_TOKEN]` |
| Bearer tokens (`Bearer ...`) | `[REDACTED_BEARER_TOKEN]` |
| JWTs (`eyJ...`) | `[REDACTED_JWT]` |
| Private keys (`-----BEGIN ... PRIVATE KEY-----`) | `[REDACTED_PRIVATE_KEY]` |
| Email addresses | `[REDACTED_EMAIL]` |
| Phone numbers | `[REDACTED_PHONE]` |
| Fields named password, api_key, secret, token, authorization | `[REDACTED_SECRET]` |

## What Redaction May Miss

- Secrets split across multiple fields
- Base64-encoded secrets that don't match known patterns
- Secrets in custom formats or environment-specific patterns
- Binary or non-UTF-8 data
- Secrets in numeric-only formats

## Safety Rules

1. **Never execute uploaded content** — redaction is pure string transformation
2. **Never render raw HTML** — output is JSON only
3. **Preserve trace structure** — step IDs, token counts, model names, tool names
   are not modified
4. **Only string values are redacted** — numbers, booleans, and nulls pass through

## User Responsibility

Redaction is a best-effort safeguard, not a security guarantee. Users remain
fully responsible for reviewing traces before sharing them. Do not upload or
share traces containing:

- Secrets or private keys
- Passwords or login credentials
- Customer personally identifiable information (PII)
- Protected health information (PHI)
- Payment card data or bank details
- Any regulated or sensitive data

## CLI Usage

```bash
npm run redact -- --input dirty_trace.json --output clean_trace.json
```

The output includes a `redaction_summary` with counts by redaction type when
used programmatically. The CLI prints the summary to stdout.
