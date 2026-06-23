# RunLeak — Sample Trace Library

## Purpose

A small, static library of clearly-labeled **synthetic / redacted** agent run examples. It shows
users exactly what kinds of logs RunLeak accepts and what output to expect, so they can submit
better traces via `/trace-audit`. No hosted upload, no database, no provider integration, no
production validation, no customer data.

- Page: `/sample-traces` (`src/app/sample-traces/page.tsx`)

## Accepted trace types

- Claude Code-style summaries
- Codex-style run logs
- OpenCode-style terminal logs
- Gemini CLI-style runs
- Custom agent `runleak.recorded.v0` JSON

Wording note: RunLeak **accepts redacted logs** from these tools — it does **not** have native
integrations with them.

## Artifact list

- `examples/sample-traces/claude-code-summary.example.md`
- `examples/sample-traces/codex-run-log.example.md`
- `examples/sample-traces/opencode-terminal-log.example.md`
- `examples/sample-traces/gemini-cli-run.example.md`
- `examples/sample-traces/custom-recorded-session.example.json`
- `examples/sample-traces/custom-recorded-session.normalized.example.json` (generated via
  `npm run import:recorded`)

## Redaction rules

All artifacts are synthetic and redacted: no API keys, no `.env`, no real customer data, no real
private source code. Before submitting your own, remove keys/tokens/secrets/PII/private URLs; keep
command names, error types, and token/cost usage if safe.

## What each example demonstrates

| Example | Evidence | RunLeak behavior |
|---|---|---|
| Claude Code summary | redundant re-read, two failed builds | redundant_file_read + build_fix_loop; **usage missing → tokens/cost null** |
| Codex run log | explicit token metadata; tests/build/lint pass | exact tokens preserved; cost stays null (never token-derived) |
| OpenCode terminal log | three failed builds, unrelated edits | build_fix_loop + scope_creep; usage missing → unknown |
| Gemini CLI run | draft copy claims "guaranteed 40% savings" | claims_drift; explicit tokens, cost/energy unknown |
| Custom recorded session | 2 model calls w/ explicit tokens; one failed then passing build | exact calls/tokens (2 / 8,850); cost null, energy null |

Coverage: one example with **missing** usage metadata (unknown stays unknown), one with
**explicit token** metadata, one with **build/lint loop** evidence, and one with **claims drift**.

## What not to claim

- No production validation.
- No customer savings / guaranteed cost reduction.
- No energy measurement.
- No native integrations with Claude Code / Cursor / Codex / OpenCode.
- No "works across all providers".

## How samples support audit intake

The library is linked from `/trace-audit` ("Not sure what to send? View sample redacted traces.")
and `/evidence`. Users can mirror an example's shape, redact their own run, and submit it for a
manual audit that returns a normalized ledger, findings (if evidence), prevention rules, advisory
policy, and a CI dry-run — with unknown values left unknown.
