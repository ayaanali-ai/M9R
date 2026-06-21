# RunLeak Test Case 022: Local Real-Session Recording Recipe + Proof Package v0

## Purpose

Turn RunLeak's scattered pages/examples into one repeatable **local** developer workflow:

```
recorded trace → normalized trace → findings → prevention rules → proof package
```

This is not hosted tracing, not a daemon, not a provider expansion, not production validation,
and not a savings claim. No provider is called by this workflow.

## Local workflow modes (see `docs/LOCAL_REAL_SESSION_RECIPE.md`)

1. **Manual log import** — paste Claude Code / Codex / OpenCode / terminal summaries at
   `/normalize`. Exact usage stays unknown unless supplied; useful for qualitative findings.
2. **Strict recorded-session JSON** — `npm run import:recorded -- <file>`; exact model
   calls/tokens/cost from explicit metadata only; energy stays null.
3. **Recorder / provider wrapper** — wrap your own callbacks locally; provider calls stay
   user-owned; raw prompts/responses not stored by default; API keys never stored.

## Proof package schema (`runleak.proof.v0`)

`src/lib/proof-package.ts` exports `RunLeakProofPackage` and `createProofPackage(...)`:

- `packageVersion`, `createdAt` (only non-deterministic field)
- `source`: `{ recordedTracePath?, normalizedTracePath?, synthetic? }`
- `summary`: `{ runName, exactModelCalls, exactTokenCount, exactCostUsd, exactEnergyWh,
  buildResult, lintResult }` — copied verbatim from the normalized trace
- `findings[]`, `preventionRules[]`
- `limitations[]` (trace limitations + package honesty notes)
- `allowedClaims[]`, `forbiddenClaims[]`

CLI: `scripts/create-proof-package.ts`, script `npm run proof:package`. Reads a normalized trace
(+ optional `--findings` / `--prevention`), writes to `--out` or stdout. No external calls.

## Example artifacts generated

- `examples/gemini-live-smoke.proof-package.example.json` — **real** (`source.synthetic: false`)
  from the Test 019D Gemini normalized trace. `exactModelCalls: 1`, `exactTokenCount: 22`,
  `exactCostUsd: null`, `exactEnergyWh: null`, empty `findings` and `preventionRules`.
- `examples/prevention-rules.proof-package.example.json` — **synthetic**
  (`source.synthetic: true`) built from a synthetic normalized trace + the synthetic
  prevention-rules example (4 rules). All exact fields null.

The package always distinguishes **real live proof** from **synthetic prevention examples** via
`source.synthetic` and explicit limitation lines.

## Exact fields preserved

`exactModelCalls`, `exactTokenCount`, `exactCostUsd`, `exactEnergyWh`, `buildResult`,
`lintResult` — all copied verbatim from the normalized trace. Nothing is invented or estimated.

## Fields still unknown

- `exactCostUsd`: null unless explicit per-call cost is supplied (never token-derived).
- `exactEnergyWh`: null — never measured; energy/heat remain configurable estimates.
- Latency: captured per call but not represented in the normalized schema.

## Prevention-rule behavior

Deterministic, finding-based mapping (`getPreventionRulesForFindings`). No matching finding ⇒ no
rule. The Gemini live trace has no waste findings, so its package's `preventionRules` is empty —
proving usage capture, **not** waste detection.

## Privacy / secret rules

- No provider calls; only already-produced local JSON is read.
- No API keys in any file/stdout/example/proof doc (verified key-free).
- No raw prompt/response body storage; summaries only.

## Allowed claims

- "Imported a structured trace into RunLeak's normalized schema."
- "Exact usage is shown only when explicitly present."
- "Unknown remains unknown."
- "Prevention rules are deterministic and finding-based."

## Forbidden claims

- production validated
- customer savings proven
- energy measured
- guaranteed cost reduction
- works across all providers

## Build / lint / package

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`)
- `npm run proof:package -- …` — wrote both example packages (`proof-package-output.txt`)

## Next recommended build

An **advisory policy check** that evaluates prevention-rule `policyRule` lines against a
recorded/normalized trace and reports (non-blocking) violations — still local, deterministic, no
CI gating, no hosted tracing; energy stays a configurable estimate.
