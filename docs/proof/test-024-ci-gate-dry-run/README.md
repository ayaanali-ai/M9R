# RunLeak Test Case 024: CI Gate Dry-Run v0

## Purpose

Create a local CI-style gate that consumes a `runleak.policy.v0` advisory report and produces a
deterministic `runleak.ci-gate.v0` pass/warn/fail gate result. **The default is dry-run and
non-blocking** — the first *safe* version of an enforcement surface, without forcing CI failures
unless explicitly requested.

This is not hosted tracing, not a GitHub Action yet, not a daemon, not production validation, not
provider expansion. No provider is called.

## Mode behavior

| Mode | Blocks? | exitCode |
|---|---|---|
| `dry-run` (default) | never | always `0` |
| `enforce` | only when threshold is met | `1` if met, else `0` |

In dry-run, `wouldBlock` still reports whether an enforce run *would* have blocked, so impact can
be previewed before opting in. The reason string always states that dry-run does not block.

## Threshold behavior

| Threshold | Blocks on |
|---|---|
| `fail` (default) | only `fail` checks |
| `warn` | `warn` or `fail` checks |

## Exit-code behavior

- Dry-run: always `0`.
- Enforce + threshold met: `1`.
- Enforce + threshold not met: `0`.
- Usage / parse / wrong-schema error: `2`.

## Generated examples

- `examples/gemini-live-smoke.ci-gate.example.json` — from the real Gemini policy report,
  dry-run + fail threshold. `inputPolicyStatus: warn`, `wouldBlock: false` (no fail checks),
  `exitCode: 0`. Warn status stays advisory.
- `examples/prevention-rules.ci-gate.example.json` — from the synthetic policy report, dry-run +
  warn threshold. `wouldBlock: true` (warnings exist) but `exitCode: 0` because dry-run does not
  block. Reason clearly states dry-run is non-blocking.

Enforce-mode is demonstrated in `ci-gate-output.txt` (enforce + warn ⇒ `exitCode: 1`) but is not
saved as a default example artifact.

## CI gate library

`src/lib/ci-gate.ts` exports `CIGateMode`, `CIGateThreshold`, `CIGateResult`, and
`evaluateCIGate({ policyReport, mode?, threshold? })`. Defaults: `mode: "dry-run"`,
`threshold: "fail"`. Deterministic except `createdAt`. Consumes the policy report only — invents
no checks and recomputes no tokens/cost/energy.

## CLI / script

`scripts/run-ci-gate.ts`, script `npm run ci:gate`. Reads a `runleak.policy.v0` report, evaluates
the gate, prints JSON to stdout (or `--out`), and exits with the computed exitCode. No external
calls.

## Limitations

- Default is dry-run and non-blocking; enforce must be requested explicitly.
- Consumes a `runleak.policy.v0` report only; nothing is measured or recomputed.
- Not a GitHub Action, not hosted CI, not a daemon, not production enforcement.

## Claims allowed

- "Deterministic gate result over an advisory policy report."
- "Default dry-run is non-blocking (exit 0)."
- "Blocking is explicit, opt-in enforce mode only."

## Claims forbidden

- production validated
- customer savings proven
- energy measured
- guaranteed cost reduction
- works across all providers

## Build / lint / ci-gate

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`)
- `npm run ci:gate -- …` — both examples generated; enforce demo shown (`ci-gate-output.txt`)

## Next recommended build

An **opt-in GitHub Action / hosted CI integration** that runs `policy:check` + `ci:gate` on a
recorded/normalized trace and surfaces the gate result as a PR check — still opt-in, still
deterministic, defaulting to non-blocking; no hosted tracing, energy stays a configurable
estimate.
