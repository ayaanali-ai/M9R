# RunLeak Test Case 023: Advisory Policy Check v0

## Purpose

Turn RunLeak's prevention rules into a first **control layer**: a deterministic, **non-blocking**
checker that evaluates a normalized trace (+ optional prevention rules / findings / proof
package) and returns pass / warn / fail advisories.

```
trace → findings → prevention rules → advisory policy check
```

This is **not** CI gating, **not** enforcement, **not** hosted tracing, **not** a daemon, and
**not** provider expansion. It is a local, deterministic advisory check. No provider is called.

## Advisory vs enforcement

Advisory only — every check and the overall report are **non-blocking**. The checker never blocks
a build, never gates CI, and never enforces anything. It reports status so a developer can decide.
A future opt-in CI gate is the *Next* item, not part of this test.

## Policy report schema (`runleak.policy.v0`)

`src/lib/advisory-policy-check.ts` exports `AdvisoryPolicyStatus`, `AdvisoryPolicyCheck`,
`AdvisoryPolicyReport`, and `createAdvisoryPolicyReport(...)`.

- Report: `reportVersion`, `createdAt` (only non-deterministic field), `runName`,
  `overallStatus`, `checks[]`, `summary { pass, warn, fail }`, `limitations[]`.
- Each check: `id`, `title`, `status`, `severity`, `reason`, `evidence[]`, `recommendedAction`,
  `relatedPreventionRuleIds[]`, `limitations[]`.
- Overall: `fail` if any check fails; else `warn` if any warns; else `pass`.

CLI: `scripts/create-policy-report.ts`, script `npm run policy:check`. Accepts a normalized trace
**or** a `runleak.proof.v0` package as the main input; optional `--prevention`, `--findings`,
`--proof`, `--out`. No external calls.

## Checks implemented

1. **Missing usage metadata** — warn if `exact_model_calls` and `exact_token_count` are both null.
2. **Energy/heat honesty** — pass if `exact_energy_wh` is null with an energy caveat; warn if null
   without a caveat; fails only on a positive "energy measured" claim (absent ⇒ never invented).
3. **Build/lint quality** — fail if either is `fail`; warn if both null; else pass.
4. **Prevention rule presence** — warn if high-severity findings exist but no rules supplied; else
   pass.
5. **Claims drift** — warn if a `claims_drift` prevention rule is present.
6. **Real vs synthetic proof** — warn if `source.synthetic` is true (labeled, **not** invalid);
   else pass.
7. **Cost honesty** — warn if token count exists but `exact_cost_usd` is null; pass if cost null
   with a cost caveat; fails only on a positive "cost savings proven" claim (absent ⇒ never
   invented).

## Exact fields preserved

`exact_model_calls`, `exact_token_count`, `exact_cost_usd`, `exact_energy_wh`, `build_result`,
`lint_result` are read verbatim from the normalized trace / proof summary. Nothing is invented or
estimated.

## Unknown-field behavior

Null/unknown values produce **honesty advisories** (warn/pass), never fabricated numbers. Cost is
never derived from tokens; energy/heat are never measured.

## Synthetic proof behavior

A proof package with `source.synthetic: true` produces a **warn** on the real-vs-synthetic check
and is clearly labeled — but is treated as a valid example, not invalid.

## Example artifacts generated

- `examples/gemini-live-smoke.policy-report.example.json` — real Gemini trace + proof.
  Overall **warn**: usage pass, energy pass, build/lint warn (both null), prevention pass,
  real-vs-synthetic pass, cost **warn** (tokens present, cost null). No waste findings invented.
- `examples/prevention-rules.policy-report.example.json` — synthetic proof package. Overall
  **warn**: missing-usage warn, prevention pass (rules present), claims-drift warn, real-vs-
  synthetic warn (labeled synthetic), cost pass. Clearly synthetic.

## Component / page updates

- `src/components/AdvisoryPolicyPanel.tsx` — overall status, pass/warn/fail counts, per-check
  cards.
- `/report/live-gemini` — advisory panel computed from the real Gemini normalized trace (no
  invented waste; cost unknown / energy honesty shown).
- `/report/sample` — advisory panel over the synthetic sample findings (labeled synthetic).
- `/bench` — "Advisory policy check v0" added to **Current**; "CI gate (opt-in)" is **Next**.

## Claims discipline

- Allowed: deterministic advisory status; unknown stays unknown; synthetic is labeled.
- Forbidden: production validated, customer savings proven, energy measured, guaranteed cost
  reduction, works across all providers.
- Fail-on-claim checks fire only when a positive claim is actually present.

## Build / lint / policy

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`)
- `npm run policy:check -- …` — both reports generated (`policy-output.txt`)

## Next recommended build

An **opt-in CI gate** that consumes a `runleak.policy.v0` report and can fail a local/CI run only
when explicitly configured (e.g. `--fail-on warn|fail`) — still local-first, deterministic, no
hosted tracing; energy stays a configurable estimate.
