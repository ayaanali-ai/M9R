# Evidence Reliability Matrix

This is the truth table for what OathLock can and cannot safely claim for each
kind of session it ingests. It is the contract behind the
[`evidence-reliability`](../../src/lib/evidence-reliability.ts) model and the
[corpus tests](../../scripts/evidence-reliability.test.ts).

## Core principle

**Behavioral findings are the product. Cost/token analysis is optional and
confidence-scored.** A report is never blocked because usage metadata is missing.

- `evidenceSupport`: `observed` · `metadata_backed` · `estimated` · `unavailable`
- `metricReliability`: `high` · `medium` · `low` · `none`
- `parserConfidence`: `high` · `medium` · `low` · `none`

## What is behavioral vs usage

| Behavioral (works with NO metadata) | Usage (needs metadata) |
| --- | --- |
| retry spirals | exact token usage |
| repeated commands | exact cost (USD) |
| repeated file edits / edit-thrash | cache usage |
| missing verification | model-level cost breakdown |
| scope creep proxy | |
| repeated user correction | |
| model/tool handoff (if visible) | |
| final claim without evidence | |

## Input → claim matrix

| Input type | Can safely detect | Cannot safely claim | Parser confidence | Usage support |
| --- | --- | --- | --- | --- |
| Structured trace **with** usage | full behavior + exact tokens/cost | — | high | `metadata_backed` |
| Structured trace **without** usage | full behavior (retry, thrash, etc.) | exact tokens/cost, "$ saved" | high | `unavailable` |
| Clean markdown export | tool/command/file sequence | repeat-pattern rules (none to find) | medium | `unavailable` |
| Messy pasted transcript | retries, repeated edits, failures | exact tokens/cost | medium | `unavailable` |
| Codex/agent JSONL history | command + error sequence | exact tokens/cost (unless present) | medium–high | depends |
| Partial / NL-only paste | nothing structural | any finding or metric | none / low | `unavailable` |

## Evidence-level examples

| Finding | Condition | evidenceSupport | metricReliability |
| --- | --- | --- | --- |
| Retry spiral | repeated failed commands visible | `observed` | high |
| Repeated file edits | same edit path appears 3+ times | `observed` | high |
| Token waste | token fields present | `metadata_backed` | high |
| Token waste | repeated visible blocks, no token fields | `estimated` | medium |
| Cost | no token/cost metadata | `unavailable` | none |

## Example report language

**Usage unavailable (honest, not a dead end):**

> Exact token/cost analysis is unavailable because this session does not include
> usage metadata. OathLock can still analyze visible behavior such as repeated
> commands, repeated edits, missing verification, and repeated context blocks.

**No new rule (trust over noise):**

> No high-confidence repeat patterns found. No new workspace rule recommended
> from this session.

## Hard guards (enforced by tests)

- Exact dollar cost is shown **only** when cost metadata exists (`canShowExactCost`).
- Exact token usage is shown **only** when token fields exist (`canShowExactTokens`).
- Estimated token/context bloat is always labeled `estimated`.
- Reports never say "saved $X" without before/after recorded cost (`canClaimSavings`).
- Missing metadata never suppresses behavioral findings.
- Active workspace rules are generated only from `observed` / `metadata_backed`
  findings; `estimated` → `needs_review`; `unavailable` → no rule.

## Input format & source quality

Behavioral evidence reliability is independent of the input *format*: a Claude
Code CLI markdown export, a raw `.txt` log, a JSONL transcript, and a structured
JSON trace all flow through the same evidence-reliability model. What differs is
**source quality**, an honest ceiling on rule generation — `insufficient` inputs
generate no rules, `limited` inputs never generate active rules. See
[session-source-quality](./session-source-quality.md) and
[markdown-raw-ingestion](./markdown-raw-ingestion.md).

## Markdown exports are behavioral evidence, not billing records

For markdown/raw exports, model identifiers and usage are *text-derived*, so:

- model handoffs and high-volume model-call findings are **not** detected
  (they require structured per-call metadata),
- missing token/cost metadata is a **limitation** in the source profile — not a
  finding, not a security signal, not a `Require usage metadata` rule,
- verification summarized in a recap suppresses the synthesized "Verify before
  final response" rule (we never claim verification was missing when it wasn't).

Behavioral findings (repeated edits, retry loops, missing verification when
truly absent) are unaffected and work with zero metadata.
