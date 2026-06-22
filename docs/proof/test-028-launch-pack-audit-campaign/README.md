# RunLeak Test Case 028: Launch Pack + Audit Campaign Assets

## Purpose

Turn RunLeak's proof pages into a coherent, claim-safe public campaign — making it easy to post
on X, DM builders, and invite trace audits without overclaiming. Static visibility package only:
no backend, no hosted tracing, no GitHub Action, no provider expansion, no database, no upload.

## Launch assets created

- `docs/LAUNCH_PACK.md` — one-line positioning, product description, claim-safe proof statement,
  "what to avoid saying", main launch post, free-audit post, 8 reply templates, DM template,
  pinned post, and landing-page CTA copy.
- `examples/share-assets/launch-posts.json` — structured copy: `mainProofPost`, `freeAuditPost`,
  `pinnedPost`, `replyTemplates[]` (8), `dmTemplate`, `safeClaims[]`, `forbiddenClaims[]`, plus
  positioning and landing CTA.

## Pages updated

- `/trace-audit`: added a "Why now?" section; added an Evidence-gallery link alongside the
  existing live-Gemini / sample / bench proof links.
- `/evidence`: added a "Use this proof" section (View proof → `/report/live-gemini`, Submit a
  trace → `/trace-audit`, and a copy-ready launch caption as a selectable text block — no JS,
  no social buttons).
- `/bench`: "Launch Pack + Audit Campaign Assets" → Current; "CI gate GitHub Action spec" stays
  Next, "Hosted upload pipeline (future)" stays Future.

## Key launch posts included

- **Main proof post** — first real provider response: 1 measured model call, 22 measured tokens,
  cost/energy unknown.
- **Free audit post** — opening 5 free redacted-trace audits; manual + limited; no secrets.
- **Pinned post** — positioning + what you get + proof/audit links.

## Claims allowed

- "Local-first accountability layer for AI agent runs."
- "Recorded one real Gemini response: 1 measured model call, 22 measured tokens."
- "Cost and energy stayed unknown — unknown stays unknown."
- "Accepts redacted logs/traces from common agent tools."
- "CI dry-run is non-blocking by default."

## Claims forbidden

- production validated
- customer savings proven
- energy measured
- native integrations with Claude Code / Cursor / Codex / OpenCode (RunLeak only accepts redacted
  logs)
- works across all providers
- guaranteed cost reduction

## Privacy safeguards

- No provider calls; copy is built from committed artifacts only.
- All posts/templates instruct "redacted" logs and "no secrets"; the audit flow remains
  email-only (no upload/backend).
- New/changed files verified secret-free.

## Build / lint

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`); `/evidence` and `/trace-audit` prerender static.

## Next recommended build

A documented, opt-in **CI gate GitHub Action spec** (default non-blocking). Hosted upload pipeline
stays an explicit future item. No hosted tracing; energy stays a configurable estimate.
