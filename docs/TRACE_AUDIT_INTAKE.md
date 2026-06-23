# RunLeak — Public Trace Audit Intake

## Purpose

A controlled, claim-safe way for early users to submit **redacted** AI-agent / coding-agent run
logs and receive a local RunLeak proof package. This converts public interest into real user
evidence — **without** a backend, database, file upload, or hosted ingestion. It is an intake
page + redaction guide + copy-ready submission format only.

- Page: `/trace-audit` (`src/app/trace-audit/page.tsx`)
- Intake method: `mailto:` (no backend form). Subject: `RunLeak Trace Audit`.

## Accepted inputs

RunLeak **accepts redacted logs/traces from** (not "integrates with"):

- Claude Code summaries
- Codex logs
- OpenCode logs
- Gemini CLI logs
- Cursor-style agent logs
- Terminal output
- Structured `runleak.recorded.v0`
- Screenshots only if text logs are unavailable

## Redaction rules

Before sending, remove: API keys, tokens/secrets, customer names/emails, private URLs, internal
credentials. Replace sensitive file names if needed. Keep command names, error types, and
token/cost usage **if safe**.

**Never send:** API keys, `.env` files, customer PII, private keys, auth tokens, cookies, full
proprietary source files (unless intentionally shared), or unredacted production logs.

## Submission template

```md
Project/tool:
Agent used:
Goal of the run:
Was it successful:
Log/trace:
Known token/cost metadata:
What felt wasteful:
Can RunLeak quote this publicly? yes/no:
```

The "Send redacted trace" button pre-fills an email with this template plus a redaction reminder.
The mailto body never requests secrets.

## Analysis output

A submitted redacted trace can be turned into a proof package locally by the maintainer:

1. Normalize: `npm run import:recorded -- <recorded.json> --out <normalized.json>` (or paste into
   `/normalize` for manual logs).
2. Findings + prevention rules: via the coding-agent detectors and deterministic prevention rules.
3. Advisory policy: `npm run policy:check -- <normalized.json> --out <policy.json>`.
4. CI gate dry-run: `npm run ci:gate -- <policy.json> --out <ci-gate.json>` (non-blocking).
5. Proof package: `npm run proof:package -- <normalized.json> --out <proof.json>`.

See `docs/LOCAL_REAL_SESSION_RECIPE.md`, `docs/CI_GATE_DRY_RUN.md`.

## Privacy limitations

- No backend, no database, no file upload, no automated ingestion — email only.
- RunLeak cannot un-send anything you transmit; redact before sending.
- Audits are manual and limited; turnaround is best-effort.
- Contact address: `security@runleak.dev` (reused established contact). To route audits to a
  dedicated inbox later, change the single `AUDIT_EMAIL` constant in
  `src/app/trace-audit/page.tsx` (e.g. `audits@runleak.dev`).

## What RunLeak can claim

- "Accepts redacted logs/traces from common agent tools."
- "Returns a local proof package: normalized ledger, findings (if evidence), prevention rules,
  advisory policy, CI dry-run."
- "Unknown values stay unknown."

## What RunLeak cannot claim

- production validation
- customer savings
- energy measurement
- guaranteed cost reduction
- works across all providers

## How to turn an accepted trace into a proof package

Use the five steps under **Analysis output**. Public examples (quoting a submitted trace) require
the submitter's explicit permission — captured by the template's
"Can RunLeak quote this publicly? yes/no" line.
