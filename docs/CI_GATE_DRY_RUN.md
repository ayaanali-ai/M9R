# RunLeak — CI Gate Dry-Run (v0)

A local CI-style gate that consumes a `runleak.policy.v0` advisory report and produces a
deterministic `runleak.ci-gate.v0` result. **The default is dry-run and non-blocking.**

This is the first *safe* version of an enforcement surface: it can show what *would* block, but
it only actually blocks (exit 1) when you explicitly ask it to. It is **not** a GitHub Action,
**not** hosted tracing, **not** a daemon, and **not** production enforcement.

## Purpose

Turn RunLeak's advisory policy reports into a gate result a developer (or, later, a CI job) can
consume — without forcing failures by default. You opt into blocking explicitly.

## Dry-run vs enforce mode

| Mode | Blocks? | exitCode | `wouldBlock` |
|---|---|---|---|
| `dry-run` (default) | never | always `0` | `true` if the threshold *would* have blocked |
| `enforce` | only at/above threshold | `1` if threshold met, else `0` | `true` if threshold met |

`wouldBlock` is informational in dry-run: it tells you what an `enforce` run *would* do, so you
can preview impact before opting in.

## Threshold behavior

| Threshold | Blocks on |
|---|---|
| `fail` (default) | only `fail` checks |
| `warn` | `warn` **or** `fail` checks |

## Exit-code behavior

- Dry-run: **always exit 0** (non-blocking), regardless of `wouldBlock`.
- Enforce + threshold met: **exit 1**.
- Enforce + threshold not met: **exit 0**.
- Bad arguments / unreadable / non-`runleak.policy.v0` input: **exit 2** (usage error).

## Why the default is non-blocking

RunLeak's discipline is advisory-first: detection and reporting should never silently break
someone's build. Blocking is a deliberate, opt-in choice (`--mode enforce`), so adopting RunLeak
in a pipeline can never accidentally fail CI.

## Examples

```bash
# Default: dry-run, fail threshold, exit 0
npm run ci:gate -- examples/gemini-live-smoke.policy-report.example.json

# Preview blocking on warnings (still dry-run, exit 0, wouldBlock may be true)
npm run ci:gate -- examples/prevention-rules.policy-report.example.json --threshold warn

# Explicit enforcement (exit 1 only if the threshold is met)
npm run ci:gate -- examples/gemini-live-smoke.policy-report.example.json --mode enforce --threshold fail
npm run ci:gate -- examples/prevention-rules.policy-report.example.json --mode enforce --threshold warn
```

Generated example results:
- `examples/gemini-live-smoke.ci-gate.example.json` (dry-run, fail) — `wouldBlock: false`,
  `exitCode: 0`.
- `examples/prevention-rules.ci-gate.example.json` (dry-run, warn) — `wouldBlock: true`,
  `exitCode: 0` (dry-run does not block).

## Limitations

- Consumes a `runleak.policy.v0` report **only** — invents no checks, recomputes no
  tokens/cost/energy, measures nothing.
- Output is deterministic except `createdAt`.
- Not a GitHub Action and not hosted CI; that integration is a future step.

## What not to claim

Do not claim: production validated, customer savings proven, energy measured, guaranteed cost
reduction, or "works across all providers". The gate reports advisory blocking decisions over an
advisory report — it does not validate production or prove savings.
