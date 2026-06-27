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
