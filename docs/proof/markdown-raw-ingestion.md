# Markdown & Raw Session Ingestion

Why OathLock accepts `.md`, `.txt`, `.log`, JSON/JSONL, and pasted raw text as
first-class inputs — not just structured JSON traces — and what it can and
cannot honestly claim from each.

## Why this matters

Real Claude Code CLI users run `/export oathlock-session.md` and get a readable
markdown/plain-text transcript, not a structured JSON trace. If OathLock only
accepted JSON, the most common real-world artifact would be unusable. The wedge
requirement is simple: **a user should be able to `/export` a session, upload the
file, and get a useful report.**

The same applies to Codex transcripts, Cursor Agent/Composer session text, and
any pasted coding-agent transcript.

## The pipeline (one front door, no fork)

Ingestion normalizes every supported format into the **existing** trace →
report → rules pipeline. We do not fork the Blackbox Report logic.

```
raw input
  → detectSessionInput()      (src/lib/session-input-detection.ts)
  → normalizeRawSession()     (src/lib/raw-session-normalizer.ts)
  → normalizeToTrace()        (existing)
  → generateBlackboxReport()  (existing)
  → generateRulesFromReport() (existing, now source-quality gated)
```

### Detected input formats

| Format            | Detection                                             |
| ----------------- | ----------------------------------------------------- |
| `structured_json` | a single JSON document with a `steps`/`events` array  |
| `jsonl`           | 2+ lines, each a valid JSON object                    |
| `markdown_export` | Claude Code banner + tool summaries / prompts / model |
| `raw_text`        | commands / errors / file edits in free text           |
| `unknown`         | no extractable structure (prose summary)              |

### Detected sources

`claude_code_cli`, `codex_cli`, `cursor`, `claude_desktop_web`,
`generic_agent`, `unknown`.

## Terminal coding agents vs desktop/web chat agents

This distinction drives both source detection and expected quality:

- **Terminal coding agents** (Claude Code CLI, Codex, Cursor) emit verifiable
  behavioral evidence — shell commands, file reads/edits, tool-activity
  summaries, commit hashes, verification runs. These produce **medium/strong**
  source quality.
- **Desktop / web chat agents** (Claude Desktop, Claude web) produce prose
  conversation without terminal evidence. Pasted summaries are honestly scored
  **limited/insufficient** — OathLock will not pretend a chat summary is a trace.

## What OathLock extracts from a Claude Code CLI export

From the `/export` markdown shape it reads what is **visible**:

- model line (e.g. `Sonnet 4.6 · Claude Pro`) and Claude Code version
- working directory path
- user prompt blocks (`❯ …`)
- tool-activity summaries: `Read N files`, `Updated file …`,
  `Ran N shell command(s)`, `Committed <hash>`
- verification summary (`npm test`, `npm run build`, `tsc`, “all N pass”)

## What OathLock cannot safely claim without structured metadata

- **Exact token usage** — not present in markdown exports.
- **Exact cost** — cannot be derived without token receipts.
- **Full terminal command output** — often collapsed behind tool summaries.

When command detail is collapsed, the report says terminal-command detail is
**unavailable** rather than inventing it. Usage findings are always optional;
behavioral findings (retry spirals, repeated edits, missing verification) work
with zero metadata. See [evidence-reliability-matrix](./evidence-reliability-matrix.md).

## Strong vs limited raw sessions

| Session                                                | Quality      | Rules                       |
| ------------------------------------------------------ | ------------ | --------------------------- |
| Structured JSON/JSONL with tool spans                  | strong       | active allowed              |
| Claude Code export with commands + errors/verification | strong       | active allowed              |
| Claude Code export with tool summaries only            | medium       | active allowed              |
| Raw text with commands + errors/edits                  | medium       | active allowed              |
| Raw text with some execution evidence                  | limited      | `needs_review` only         |
| Prose summary, no execution evidence                   | insufficient | no rules generated          |

Source quality is the ceiling; the per-finding evidence gate still applies on
top of it (see [`generated-rules.ts`](../../src/lib/generated-rules.ts)).

## Fallback behavior

If input looks like JSON but fails to parse, OathLock does **not** crash — it
analyzes it as raw session text and tells the user:

> “This did not parse as structured JSON, so OathLock analyzed it as raw session text.”

## Tests

- `scripts/markdown-raw-ingestion.test.ts` — format/source/quality detection,
  Claude Code export extraction, JSON/JSONL/`.md`/`.txt`/`.log` acceptance,
  invalid-JSON fallback, and source-quality rule gating.
- Fixtures in `test-fixtures/sessions/`: `claude-code-export-md.md`,
  `raw-coding-session.txt`, `jsonl-session.jsonl`, `invalid-json-fallback.txt`.

## Markdown exports are behavioral evidence, not billing records

A Claude Code CLI `/export` is a behavioral transcript, not a usage ledger.
OathLock treats it accordingly:

- **OathLock can** analyze visible behavior from markdown exports — files read/
  edited, repeated edits, retry loops, verification summaries, commit hashes,
  model/working-directory context.
- **OathLock cannot** claim exact cost or token counts without usage metadata.
  Missing receipts are reported as a *limitation* in the source profile, never as
  a finding, security signal, or workspace rule.
- **Collapsed tool summaries** (e.g. “Ran 1 shell command”) limit command-level
  claims. When command output is collapsed, the report says
  “Verification summary present; full command output unavailable” rather than
  inventing detail or claiming verification was missing.
- **Missing metadata is a limitation, not a failure of the user.** The export
  format simply does not carry receipts — that is expected, and OathLock says so
  plainly.

### What is suppressed for markdown/raw input

| Over-reach                                   | Correct behavior                          |
| -------------------------------------------- | ----------------------------------------- |
| `claude-code → claude-app` "model handoff"   | no handoff — text mentions aren't runtime |
| "High-volume queries to a single model"      | not shown without real call metadata      |
| "Missing execution metadata" security signal | a profile limitation only                 |
| "Require usage metadata" recommendation/rule | not generated                             |
| "Verify before final response" rule          | suppressed when verification is summarized |

Model handoffs and high-volume model-call findings require **structured** model
metadata (`structured_json` / `jsonl`), where model identifiers come from real
per-call records rather than free text.

## Markdown report presentation contract

The report must read as **one product** — a rule workflow first, with forensic
detail in a secondary place — not two reports competing on the same page.
Enforced by `scripts/markdown-report-presentation.test.ts` and the
`oathlock-session.md` smoke fixture.

1. **One primary report.** The page header carries the session title and a single
   source line (`Claude Code CLI export · strong source quality · medium parser
   confidence`). There is no second "Blackbox Report" eyebrow. The old
   Evidence / Routing / Security / Actions view is demoted into a collapsible
   **Evidence details** section (`BlackboxReportView … secondary`).
2. **Measurability, not "Token & cost".** Behavioral exports lead with a
   **Measurability** panel: *"Token/cost unavailable. Behavioral evidence
   available."* with Available / Unavailable lists from the source profile. No
   token/cost cards and no "Estimated waste" when cost can't be measured.
3. **No contradictory failure metrics.** The behavioral panel does not show a
   "1/38 failed steps" ratio next to "0 failed cmds". Command failures that
   cannot be confirmed from collapsed output are stated as *not confirmed*.
4. **Edit-thrash is a workflow risk (medium), never high severity.** High
   severity is reserved for stronger evidence (repeated destructive commands,
   skipped verification after code changes, exposed secrets, runaway metered
   tool/model calls, repeated failed commands with visible evidence).
5. **No fake precision in expected impact.** Edit-thrash impact reads *"May
   reduce edit churn by forcing a root-cause pass…"* — never "Would have
   collapsed N edits". We do not claim a counterfactual the trace can't prove.
6. **No generic recommendations.** The "Address highest-severity waste patterns
   first" recommendation is removed entirely; recommendations are specific and
   tied to evidence.
7. **Rule counts are never conflated.** The workspace banner separates *rules
   generated from this session*, *active workspace rules*, and *workspace rules
   matching this session*.
8. **Limitations never become findings.** Missing receipts live only in the
   source profile.
9. **Generated rules are visible-behavior-only**, and the secondary evidence
   section supports — never competes with — the primary rule workflow.

For the `oathlock-session.md` fixture this yields: Claude Code CLI export,
strong source quality, medium parser confidence, verification present, no model
handoffs, no security signals, no missing-metadata recommendation, no
verification rule, and exactly **one generated rule (edit-thrash prevention)**.
