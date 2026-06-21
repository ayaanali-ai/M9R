# RunLeak Test Case 026B: Commit Hygiene + Intake Link Check

## Purpose

Verify that Test 026 (`9f09016`) did not accidentally include unrelated arena/prototype files,
keep the public RunLeak nav focused on trace accountability, and confirm `/trace-audit` is
reachable — without adding scope. Cleanup/verification only.

## Incidental arena files — found?

**Yes.** Commit `9f09016` ("test-026-public-trace-audit-intake") bundled a self-contained,
in-progress **Arena** feature (~1600 lines: `src/app/arena/*`, `src/lib/arena/*`, plus a Nav
`/arena` link) that is **unrelated** to the Test 026 trace-audit work. The arena files were
pre-existing untracked working-tree files swept in by `git add -A`. See `commit-audit-summary.txt`.

## Reverted or justified?

**Source files kept; public nav link removed.**

- Arena source files are real in-progress work, so they are **left untouched** (deleting ~1600
  lines of building code would be destructive).
- Arena is **not** part of the current RunLeak public proof path (live Gemini trace report, trace
  audit intake, proof packages, advisory policy, CI dry-run), so the **`/arena` link was removed
  from `src/components/Nav.tsx`**. The route still exists and builds (static), but is hidden from
  public navigation until its product relevance is clear.
- No git history rewrite: `9f09016` is already pushed; un-mixing it would be more destructive than
  the mixed commit. Future commits should stage specific paths instead of `git add -A`.

## Trace-audit route reachability

`/trace-audit` is reachable from:

- **Global Nav** — "Trace audit" link (added in 026B).
- `/report/live-gemini` — "Want your agent run audited? Submit a redacted trace." link.
- `/bench` — roadmap "Public trace audit intake" in Current.

## Arena nav visibility status

**Hidden** from public nav (link removed). Route + source retained.

## CTA email status

`security@runleak.dev` — **intentional**, not a placeholder. It is the established app contact,
reused across the footer and the privacy / security / terms / acceptable-use / data-processing
pages. The trace-audit page exposes it via a single `AUDIT_EMAIL` constant in
`src/app/trace-audit/page.tsx`, which can be swapped for a dedicated inbox (e.g. `audits@runleak.dev`)
later without other changes. No backend form, no upload.

## Claims-safety status

`/trace-audit` copy verified: "accepts redacted logs/traces from" Claude Code, Codex, OpenCode,
Gemini CLI, Cursor-style agents, and custom agent runs — **no** "native integration" wording, **no**
savings guarantee, **no** production validation claim. It explicitly tells users **not** to send
secrets.

## Privacy/redaction status

Page includes a "what not to send" list and a redaction checklist; mailto body carries the
template + a redaction reminder and never requests secrets. No backend, no database, no upload, no
provider calls. New/changed files verified secret-free.

## Build / lint

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`); both `/trace-audit` and `/arena` prerender static.

## Next recommended build

A documented, opt-in **CI gate GitHub Action spec** (default non-blocking) and/or **real-session
recording recipe refinement**. Decide arena's product relevance separately before re-surfacing it
in nav. No hosted upload, no database; energy stays a configurable estimate.
