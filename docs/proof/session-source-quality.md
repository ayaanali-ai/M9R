# Session Source Quality

How OathLock scores the *trustworthiness of the input itself* — separate from
per-finding evidence reliability — and how that score gates workspace-rule
generation.

## Why a separate score

Evidence reliability answers "how well is this metric/finding supported?".
Source quality answers a question one level up: **how much should we trust the
session we were given at all?** A pasted chat summary and a structured trace with
tool spans can both yield a "finding", but only one is worth minting an active
rule from.

Source quality is computed by
[`detectSessionInput`](../../src/lib/session-input-detection.ts) and carried on
the trace as `inputProfile.sourceQuality`.

## Levels

| Quality        | Typical input                                              | Rule generation             |
| -------------- | --------------------------------------------------------- | --------------------------- |
| `strong`       | structured JSON/JSONL with tool spans; CLI export with commands + verification | active rules allowed |
| `medium`       | Claude Code export with tool summaries; raw text with commands + errors/edits  | active rules allowed |
| `limited`      | raw text with only partial execution evidence             | `needs_review` at most      |
| `insufficient` | prose summary with no commands/errors/edits               | no rules generated          |

## Gating (single source of truth)

[`generateRulesFromReport`](../../src/lib/generated-rules.ts) applies source
quality as a **ceiling** on top of the existing per-finding evidence gate:

- `insufficient` → returns no rules at all.
- `limited` → any rule that would have been `active` is capped to `needs_review`.
- `medium` / `strong` → no extra cap; the per-finding evidence gate decides
  (`observed`/`metadata_backed` may be active, `estimated` → `needs_review`,
  `unavailable` → no rule).

Helpers `sourceQualityAllowsActiveRules` and `sourceQualityAllowsAnyRules`
expose this for callers and the UI.

## Report surface

The Blackbox Report header shows input format, detected source, and source
quality, plus what was extracted and what is unavailable (the
`InputProfileStrip` in
[`BlackboxReportView`](../../src/components/BlackboxReportView.tsx)). The guided
analyze flow shows the same triple before analysis runs.

## Tests

`scripts/markdown-raw-ingestion.test.ts` asserts the level for each fixture and
proves `insufficient` produces no active rules while `limited` never produces
active rules.
