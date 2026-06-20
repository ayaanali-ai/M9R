# RunLeak Test Case 007: Import Adapters for AI Coding Logs

## Purpose

Convert existing AI coding-session logs/summaries into a `NormalizedManualTrace` without
live recording, without calling any external model, and without inventing metrics. This is
the step after Benchmark Mode Wiring and before any trace recorder: it lets users bring
logs they already have into the same normalize → detect → compare pipeline.

- Adapter utility: `src/lib/import-adapters.ts` → `importAgentLog({ kind, rawText, runName?, objective? })`
- Component: `src/components/ImportAdapterPanel.tsx`
- Page: `/import` (linked from `/bench` CTAs/roadmap and the footer)
- Reuses (unchanged): the manual normalizer, coding-agent detectors, comparison engine.

## Supported adapter kinds

```ts
type ImportAdapterKind =
  | "claude_code_summary"
  | "codex_summary"
  | "opencode_summary"
  | "generic_terminal_log";
```

- **claude_code_summary** — Files changed / Components created / Pages updated, build/lint
  result, "what could not be measured," remaining technical debt, quality preserved, and
  process-waste phrases (modified since read, ambiguous match, edit retry, build-fix loop).
- **codex_summary** — changed files, tests run, commands executed, errors fixed, PR summary,
  validation, known issues.
- **opencode_summary** — tasks completed, files edited, terminal output, lint/build output,
  TODOs, failed commands.
- **generic_terminal_log** — npm run lint/build, exit codes, TypeScript errors, stack traces,
  failed/repeated commands.

## Input / output schema

- **Input:** `{ kind, rawText, runName?, objective? }`.
- **Output:** `NormalizedManualTrace` (from `src/lib/manual-trace-normalizer.ts`) — the exact
  same schema produced by `/normalize`, so adapter output is interchangeable in `/compare`,
  `/bench`, and the detectors.

Each adapter extracts format-specific sections into the normalizer's optional fields
(filesChanged, commandsRun, buildOutput, lintOutput, knownErrors, notes), keeps the full
raw text as the summary so the normalizer's generic keyword heuristics still fire, then
calls `normalizeManualTrace`. Provenance ("Imported via … adapter") is prepended to
`limitations` without touching any numeric field.

## What is extracted vs inferred vs unknown

- **Extracted (from the log text):** files changed, commands run, build result, lint result,
  known errors — wherever the source labels or output make them recoverable.
- **Inferred (qualitative):** correction loops, suspected waste patterns, repeated-context /
  redundant-edit / claims risks — via the normalizer's keyword heuristics. Labels, not
  numbers.
- **Unknown / never produced:** `exact_token_count`, `exact_model_calls`, `exact_cost_usd`,
  `exact_energy_wh` — always `null`. These adapters do not parse measured usage and invent
  nothing.

## Limitations

- Adapters structure existing logs; they do not record live or measure anything.
- Extraction quality depends on how the source log is labeled/formatted; unusual layouts may
  miss or over-match sections.
- No external AI is called; parsing is regex/heuristic only.
- Qualitative labels reflect wording in the log, not actual execution.

## Why import adapters come before a live recorder

Most users already have logs (Claude Code summaries, Codex outputs, terminal scrollback).
Meeting them there proves the pipeline on real-world inputs cheaply and immediately, with no
new runtime, SDK, or capture surface. It also de-risks the recorder: the schema, detectors,
and comparison are already exercised on varied real logs, so the recorder only has to fill
the `exact_*` fields later — no redesign.

## Next step toward measured telemetry

A lightweight **trace recorder** that emits RunLeak JSON during a run, populating the
`exact_*` fields with real tokens/model-calls/cost. Those values then flow through the same
normalize → detect → compare → benchmark path, flipping the currently-`unknown` metric rows
to measured (with energy/heat remaining configurable estimates until hardware telemetry
exists).

## Claims discipline

No measured tokens, cost, or energy. No benchmark results asserted. No production
validation. No live recording. Output is labeled a normalized (structured) trace throughout.
