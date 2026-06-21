# RunLeak Test Case 026: Public Trace Audit Intake

## Purpose

Create a public, claim-safe trace audit intake page so early users can submit **redacted**
AI-agent / coding-agent traces for RunLeak analysis — turning public visibility into real user
evidence. This is **not** hosted tracing, file upload, a database, a SaaS dashboard, or an
automated ingestion pipeline. It is a controlled intake page + redaction guide + copy-ready
submission format.

## Page route

- `/trace-audit` — `src/app/trace-audit/page.tsx`, title **Free RunLeak Trace Audit**.
- Prerendered as static (○) — no backend, no provider calls.

## Intake method

`mailto:` only (no backend form). The "Send redacted trace" button opens the user's mail client
with subject **"RunLeak Trace Audit"** and a body pre-filled with the submission template plus a
redaction reminder. The body never includes or requests secrets.

Contact address: `security@runleak.dev` (reused from the existing footer/security pages). To route
audits to a dedicated inbox later, change the single `AUDIT_EMAIL` constant in the page
(e.g. `audits@runleak.dev`).

## Accepted inputs

RunLeak **accepts redacted logs/traces from** (wording: not "integrates with"): Claude Code
summaries, Codex logs, OpenCode logs, Gemini CLI logs, Cursor-style agent logs, terminal output,
structured `runleak.recorded.v0`, and screenshots only if text logs are unavailable.

## Redaction requirements

Checklist on the page: remove API keys, tokens/secrets, customer names/emails, private URLs,
internal credentials; replace sensitive file names if needed; keep command names, error types,
and token/cost usage if safe. Explicit "what not to send" list: API keys, `.env` files, PII,
private keys, auth tokens, cookies, full proprietary source, unredacted production logs.

## Privacy limitations

- No backend, no database, no file upload, no automated ingestion — email only.
- RunLeak cannot un-send transmitted content; redaction is the submitter's responsibility.
- Audits are manual, limited, best-effort.
- Public quoting requires explicit permission (captured by the template's yes/no line).

## Claims allowed

- "Accepts redacted logs/traces from common agent tools."
- "Returns a local proof package: normalized ledger, findings (if evidence), prevention rules,
  advisory policy, CI dry-run."
- "Free audits are manual and limited."
- "Unknown values stay unknown."

## Claims forbidden

- production validation
- customer savings / guaranteed savings
- energy measurement
- works across all providers
- automated SaaS intake (none exists yet)

## Files created / changed

- `src/app/trace-audit/page.tsx` (new page)
- `docs/TRACE_AUDIT_INTAKE.md` (new doc)
- `examples/trace-audit-request.example.md` (new synthetic example request)
- `src/app/report/live-gemini/page.tsx` (added "Submit a redacted trace" link)
- `src/app/bench/page.tsx` (roadmap: intake → Current; GHA spec / recipe refinement → Next;
  hosted upload pipeline → Future)
- `docs/proof/test-026-public-trace-audit-intake/` (this README + lint/build outputs)

## Example request

`examples/trace-audit-request.example.md` — a clearly-labeled **synthetic** request: fake agent
run, fake logs, no secrets, with approximate token metadata and explicitly unknown cost/energy,
plus the expected RunLeak output (findings: redundant_file_read + build_fix_loop; cost honesty
warn; CI gate non-blocking).

## Build / lint

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`); `/trace-audit` prerendered static.

## Next recommended build

A **CI gate GitHub Action spec** (documented, opt-in, default non-blocking) and/or
**real-session recording recipe refinement** — keeping a hosted upload pipeline as an explicit
*future* item, not the immediate next step. No hosted tracing; energy stays a configurable
estimate.
