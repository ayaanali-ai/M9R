# Test Case 002 — Baseline vs Controlled Comparison Report

Compares the baseline Mass & Energy Ledger implementation run against the controlled
cleanup run (002B), using the normalized record in `test-002-normalized-trace.json`.
All numeric execution metrics are `null` by design: this environment does not expose a
trace of its own AI execution, so improvements are reported as structural counts and
qualitative labels, never invented numbers.

## What improved from baseline to controlled

| Dimension | Baseline | Controlled |
| --- | --- | --- |
| Correction loops | moderate | none |
| Redundant-edit risk | moderate | low |
| Repeated-context risk | moderate | low |
| Duplicated caveat copies | 3 | 1 constant + 2 imports |
| Sample-number sources | inline in page | 1 fixture module (delta derived) |
| Logo on render path | 437 KB PNG + next/image | inline ~0.5 KB SVG |
| Accent naming | "lime" tokens meaning blue | explicit `--accent` + aliases |

Concrete reductions:

- **Repeated context / copy:** the required ledger caveat is now a single exported
  constant (`REQUIRED_LEDGER_CAVEAT`) imported by the sample report and `/bench`.
- **Redundant edits:** the controlled run read only the relevant files, planned first,
  and edited each once — no "modified since read" re-reads, no ambiguous-match retries,
  and a single build at the end instead of build-fix loops.
- **Asset weight:** the heavy PNG was removed from the served path in favor of an inline
  vector mark.

## What stayed the same

- All sample-report numbers are byte-for-byte unchanged (17/11 calls, 92,000/41,800
  tokens, $1.42/$0.74, 73,680 wasted, $0.18 detected, $0.50 unattributed, $0.68 delta).
- Live analyzer behavior (`analyzer.ts`, `clinicAnalyzer.ts`) — untouched.
- Claims discipline — no forbidden claims in either run; energy/heat/burden remain
  configurable estimates with the required caveat.
- Lint and build — green in both runs.
- Product scope — unchanged; no new features added in cleanup.

## What could not be measured

- Exact input/output tokens, model/tool calls, cost, wall-clock, and energy/heat for
  either run. The agent has no access to its own execution trace here, so the central
  RunLeak metrics it is built to report cannot be computed about its own work.
- Whether the inline SVG is pixel-identical to the source PNG — it is a faithful
  reconstruction of the same `[ RL ]` concept, not an extraction.
- Automated correctness of `calculateResourceLedger` — covered by a documented test plan,
  not an executed test suite (no runner installed).

## Instrumentation needed next

1. **Self-trace capture:** emit a RunLeak-JSON trace of the implementation session
   (prompts, tool calls, tokens, latency) so baseline-vs-controlled can be compared on
   real numbers, not labels.
2. **Edit/loop counters:** machine-readable counts of re-reads, ambiguous-match retries,
   and build-fix cycles per run.
3. **Token/cost adapter:** map captured usage into the existing cost model and the
   Mass & Energy Ledger (configurable joules assumption) to produce estimated energy.
4. **Test runner:** add a lightweight runner (e.g. vitest) to execute the documented
   `resource-ledger` test plan in CI.

## How RunLeak should improve to capture this automatically

- Ship a **trace recorder** for AI-assisted coding sessions that writes RunLeak JSON,
  so a development run becomes a first-class analyzable trace (the Test Case 002
  hypothesis, made measurable).
- Extend the analyzer with **redundant-edit** and **build-fix-loop** detectors (currently
  roadmap items) so the qualitative labels in the normalized trace become detected
  findings with evidence.
- Feed captured usage into the **Mass & Energy Ledger** so each run yields estimated
  energy/heat/burden under configurable assumptions — clearly labeled as estimates until
  hardware telemetry exists.

This remains an internal proof case. It does not claim production savings, customer
results, or exact energy/heat/mass/cooling/orbital/hardware performance.
