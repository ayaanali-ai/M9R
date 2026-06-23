# RunLeak Test Case 031: Sample Trace Audit Report v0

## Purpose

One public, claim-safe sample audit report showing the full RunLeak output on a synthetic redacted
agent trace, so users can preview what a trace-audit submission returns. Static + synthetic: no
hosted upload, no database, no provider integration, no real customer data, no production
validation.

End-to-end: sample trace → normalized ledger → waste findings → prevention rules → advisory policy
→ CI dry-run.

## Route created

- `/report/sample-trace` — `src/app/report/sample-trace/page.tsx`, title **Sample Trace Audit
  Report**, headline "What a RunLeak trace audit returns". Prerendered static. Reads the generated
  artifacts at build time. Sections: report status header, normalized ledger, waste findings,
  prevention rules, advisory policy, CI dry-run, proves/does-not-prove, CTAs.

## Artifacts generated

Produced by `scripts/create-sample-audit-report.ts` (`npm run example:sample-audit`):

- `examples/sample-traces/opencode-audit.normalized.example.json`
- `examples/sample-traces/opencode-audit.findings.example.json`
- `examples/sample-traces/opencode-audit.prevention-rules.example.json`
- `examples/sample-traces/opencode-audit.policy-report.example.json`
- `examples/sample-traces/opencode-audit.ci-gate.example.json`
- `examples/sample-traces/opencode-audit.proof-package.example.json`

## Script status

Added `scripts/create-sample-audit-report.ts` + `npm run example:sample-audit`. It builds a
synthetic normalized fixture (mirroring the OpenCode sample) and runs the real pipeline
(`detectCodingAgentWaste` → `getPreventionRulesForFindings` → `createAdvisoryPolicyReport` →
`evaluateCIGate` → `createProofPackage`). Reproducible; no markdown parser was built (avoided
overbuilding).

## Detector findings shown

Real detector output (not handwritten): `build_fix_loop`, `bloated_tool_output`,
`missing_usage_metadata`, `retry_spiral`, `repeated_tool_call`.

## Prevention rules shown

Mapped deterministically from those findings via `getPreventionRulesForFindings` — leak, cause,
fix now, prompt fix, policy rule, limitation.

## Advisory policy behavior

Overall **fail** (build_result is `fail` → build/lint-quality check fails; missing-usage warns;
cost/energy honesty pass on null-with-caveats). Deterministic.

## CI dry-run behavior

Dry-run + fail threshold: `wouldBlock: true` (a fail check exists) but `exitCode: 0` — dry-run
never blocks.

## Exact / unknown field behavior

`exact_model_calls`, `exact_token_count`, `exact_cost_usd`, `exact_energy_wh` are all null. No
measured token/cost/energy values invented; missing usage stays unknown.

## Real vs synthetic labeling

Every artifact carries a SYNTHETIC/REDACTED note; proof package sets `source.synthetic: true`; the
page shows a "Synthetic" badge and a status header (customer data: no, production validation: no,
exact tokens/cost/energy: unknown).

## Privacy safeguards

No provider calls, no secrets, no real customer data. Page reads committed synthetic artifacts at
build time. New files verified secret-free.

## Page updates

- `/sample-traces`: "View a sample audit report" link.
- `/trace-audit`: "see a sample audit report" link to preview output.
- `/evidence`: "Sample audit report" overview card.
- `/bench`: "Sample Trace Audit Report v0" → Current.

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

## Build / lint

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`); `/report/sample-trace` prerendered static.
- `npm run example:sample-audit` — regenerates all six artifacts
  (`artifact-generation-output.txt`).

## Next recommended build

A documented, opt-in **CI gate GitHub Action spec** (default non-blocking). Hosted upload pipeline
stays an explicit future item. No hosted tracing; energy stays a configurable estimate.
