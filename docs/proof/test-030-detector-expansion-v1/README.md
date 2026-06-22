# RunLeak Test Case 030: Detector Expansion v1

## Purpose

Strengthen the deterministic "waste findings" layer so the sample trace library and trace-audit
intake produce richer findings. Product flow unchanged:
trace/log → normalized ledger → **waste findings** → prevention rules → advisory policy → CI dry-run.
No provider calls, no LLM analysis, no hosted tracing — deterministic detector expansion only.

## Detector types added

Added to `src/lib/coding-agent-detectors.ts` (existing types unchanged):

- `bloated_tool_output` — full logs / repeated stack traces / dumped output carried into the run
  ("full output", "entire log", "truncated", "thousands of lines", …).
- `model_overkill` — strong/expensive model used for a simple mechanical step (only when text
  explicitly implies the mismatch).
- `missing_usage_metadata` — `exact_model_calls`/`exact_token_count`/`exact_cost_usd` all null, or
  text like "usage unknown" / "no token metadata" / "cost unknown".
- `retry_spiral` — repeated attempts without diagnosis ("try again", "same error", "another
  attempt"); distinct from `build_fix_loop` (not build/lint-specific).
- `repeated_tool_call` — identical command repeated in `commands_run`, or text like "re-ran the
  same grep/search".

Existing detectors preserved: redundant_file_read, build_fix_loop, ambiguous_edit_retry,
scope_creep, claims_drift, duplicate_copy.

## Prevention rules added/updated

`src/lib/prevention-rules.ts`: registry already had `bloated_tool_output`, `model_overkill`,
`missing_usage_metadata`. **Added** `retry_spiral` and `repeated_tool_call` rules (each with
cause, fixNow, promptFix, policyRule, evidenceNeeded, limitations). **Added aliases**:
`retry_spiral → retry_spiral`, `repeated_tool_call → repeated_tool_call`,
`duplicate_tool_call → repeated_tool_call`. Mapping stays deterministic; no duplication.

## Sample artifacts touched

- `examples/sample-traces/opencode-terminal-log.example.md` — added bloated-output, retry-spiral,
  and repeated-tool-call evidence.
- `examples/sample-traces/claude-code-summary.example.md` — added model-overkill evidence.
- New: `examples/detector-expansion-v1.example.json` — synthetic input summary + the detector
  output it produces (`bloated_tool_output`, `model_overkill`, `missing_usage_metadata`,
  `retry_spiral`, `repeated_tool_call`, plus build_fix_loop) and mapped prevention-rule ids.
  Generated from real detector output, clearly labeled synthetic.

## Exact / unknown field discipline

- Detectors read structured manual evidence only; they invent no numbers.
- `missing_usage_metadata` fires when exact fields are null and keeps them null — unknown stays
  unknown.
- New rules explicitly state token/cost impact is unknown without measured usage; energy/heat are
  never measured; no cost is derived from tokens.

## UI / page updates

- `/normalize`, `/compare`, `/report/sample`: new detector types flow through the existing
  `CodingAgentFindings` + `PreventionRulesPanel` automatically (no breaking changes).
- `/sample-traces`: note that samples cover the v1 detectors.
- `/evidence`: added a "Detector coverage v1" section.
- `/bench`: "Detector Expansion v1" → Current; GitHub Action spec stays Next, hosted upload stays
  Future.

## Claims allowed

- "Deterministic detectors over structured evidence."
- "Findings map deterministically to prevention rules."
- "Unknown stays unknown; cost/energy never estimated."

## Claims forbidden

- production validation
- customer savings / guaranteed cost reduction
- energy/heat measurement
- LLM-generated recommendations
- native integrations with agent tools

## Build / lint

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`). No test script exists in the repo; none added.

## Next recommended build

A documented, opt-in **CI gate GitHub Action spec** (default non-blocking). Hosted upload pipeline
stays an explicit future item. No hosted tracing; energy stays a configurable estimate.
