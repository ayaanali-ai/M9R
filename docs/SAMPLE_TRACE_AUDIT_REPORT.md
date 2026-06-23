# RunLeak — Sample Trace Audit Report

## Purpose

One public, claim-safe sample audit report showing the full RunLeak output on a synthetic redacted
agent trace — so users can preview exactly what a trace-audit submission returns. Static and
synthetic: no hosted upload, no database, no provider integration, no real customer data, no
production validation.

End-to-end: sample trace → normalized ledger → waste findings → prevention rules → advisory policy
→ CI dry-run.

- Page: `/report/sample-trace` (`src/app/report/sample-trace/page.tsx`)

## Source sample

Mirrors `examples/sample-traces/opencode-terminal-log.example.md` — a synthetic OpenCode-style run
that fixes a failing build and tidies the homepage, with bloated-output, retry, repeated-command,
and missing-usage evidence.

## Artifacts generated

Produced deterministically by `scripts/create-sample-audit-report.ts`
(`npm run example:sample-audit`):

- `examples/sample-traces/opencode-audit.normalized.example.json` (synthetic fixture; exact fields
  null)
- `examples/sample-traces/opencode-audit.findings.example.json` (real detector output)
- `examples/sample-traces/opencode-audit.prevention-rules.example.json`
  (`getPreventionRulesForFindings`)
- `examples/sample-traces/opencode-audit.policy-report.example.json` (`createAdvisoryPolicyReport`)
- `examples/sample-traces/opencode-audit.ci-gate.example.json` (`evaluateCIGate`, dry-run + fail)
- `examples/sample-traces/opencode-audit.proof-package.example.json` (`createProofPackage`,
  `synthetic: true`)

## Detector findings included

From real detector output (not handwritten): `build_fix_loop`, `bloated_tool_output`,
`missing_usage_metadata`, `retry_spiral`, `repeated_tool_call`.

## Prevention rules included

Mapped deterministically from those findings (e.g. build_fix_loop, bloated_tool_output,
missing_usage_metadata, retry_spiral, repeated_tool_call) — each with cause, fixNow, promptFix,
policyRule, and limitations.

## Advisory policy behavior

`createAdvisoryPolicyReport` over the fixture: overall **fail** (build_result is `fail` →
build/lint-quality check fails; cost/energy honesty pass on null-with-caveats; missing-usage
warns). Deterministic; nothing estimated.

## CI dry-run behavior

`evaluateCIGate` in **dry-run** + **fail** threshold: `wouldBlock: true` (a fail check exists) but
`exitCode: 0` — dry-run never blocks. Enforce mode would be an explicit opt-in.

## Synthetic labeling

Every artifact carries a SYNTHETIC/REDACTED note; the proof package sets `source.synthetic: true`;
the page shows a "Synthetic" badge and a status header (customer data: no, production validation:
no, exact tokens/cost/energy: unknown).

## Exact / unknown field discipline

`exact_model_calls`, `exact_token_count`, `exact_cost_usd`, `exact_energy_wh` are all null — no
measured token/cost/energy values invented. Missing usage stays unknown.

## Claims allowed

- "Shows the shape of a RunLeak trace audit on synthetic data."
- "Findings and prevention rules are deterministic."
- "Unknown stays unknown."

## Claims forbidden

- customer savings
- production validation
- energy measurement
- real OpenCode (or any) native integration
- complete waste detection
