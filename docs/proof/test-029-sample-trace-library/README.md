# RunLeak Test Case 029: Sample Trace Library v0

## Purpose

A small, static public library of clearly-labeled synthetic/redacted agent logs showing exactly
what RunLeak accepts and what output to expect — supporting the `/trace-audit` intake and helping
users submit better traces. Not hosted upload, not a database, not provider integration, not
production validation, not customer data.

## Route created

- `/sample-traces` — `src/app/sample-traces/page.tsx`, title **Sample Agent Traces**.
- Prerendered as static (○). Sections: what this library is, 5 sample trace cards, what makes a
  good trace, what RunLeak can return, CTAs.

## Sample artifacts created

- `examples/sample-traces/claude-code-summary.example.md`
- `examples/sample-traces/codex-run-log.example.md`
- `examples/sample-traces/opencode-terminal-log.example.md`
- `examples/sample-traces/gemini-cli-run.example.md`
- `examples/sample-traces/custom-recorded-session.example.json`

## Normalized outputs created

- `examples/sample-traces/custom-recorded-session.normalized.example.json` — generated via
  `npm run import:recorded`. Result: `exact_model_calls: 2`, `exact_token_count: 8850`,
  `exact_cost_usd: null`, `exact_energy_wh: null`, build/lint pass.

(The Claude Code-style markdown was intentionally **not** normalized: there is no manual-markdown
normalizer CLI — that path is the in-browser `/normalize` — so generating it would be awkward, per
the task's "do not overbuild" guidance.)

## Real vs synthetic labeling

Every artifact is explicitly marked **SYNTHETIC / REDACTED** (header comment) and the page carries
a "Synthetic" badge plus a "what this library is" disclaimer (no secrets, no customer data, not
production validation).

## Redaction / privacy safeguards

- No API keys, no `.env`, no real customer data, no real private source in any artifact.
- The page restates redaction expectations and links to `/trace-audit` (email-only intake; no
  upload/backend).
- All new files verified secret-free.

## Exact / unknown field behavior

- **Explicit usage** examples (Codex, Gemini CLI, custom recorded) preserve exact tokens; cost
  stays `null` (never derived from tokens); energy stays `null` (never measured).
- **Missing usage** examples (Claude Code, OpenCode) keep tokens/cost null — unknown stays
  unknown.
- Coverage spans: missing usage, explicit tokens, build/lint loop, and claims drift.

## Claims allowed

- "Accepts redacted logs/traces from common agent tools."
- "Shows the accepted input shapes and expected output."
- "Exact usage shown only when explicit; unknown stays unknown."

## Claims forbidden

- production validation
- customer savings / guaranteed cost reduction
- energy measurement
- native integrations with Claude Code / Cursor / Codex / OpenCode
- works across all providers

## Page / nav updates

- `/trace-audit`: "Not sure what to send? View sample redacted traces." line + a "Sample traces"
  proof link.
- `/evidence`: "Sample traces" link in the "Use this proof" section.
- Global Nav: added "Sample traces" (kept "Trace audit"; `/arena` stays hidden).
- `/bench`: "Sample Trace Library v0" → Current; GitHub Action spec stays Next, hosted upload
  pipeline stays Future.
- Docs: `docs/SAMPLE_TRACE_LIBRARY.md`.

## Build / lint

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`); `/sample-traces` prerendered static.

## Next recommended build

A documented, opt-in **CI gate GitHub Action spec** (default non-blocking). Hosted upload pipeline
stays an explicit future item. No hosted tracing; energy stays a configurable estimate.
