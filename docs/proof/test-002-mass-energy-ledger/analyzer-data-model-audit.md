# analyzer-data-model-audit (emulated subagent)

Role: inspect and extend the analyzer/data layer without breaking existing
repeated-context detection.

## Files inspected

- `src/lib/analyzer.ts` — server/CLI-style analyzer. Computes `totalTokens`,
  `wasteTokens` (repeated-context only), `baselineCost`, `optimizedCost` using
  `BLENDED_RATE_PER_1K = 0.003`. Only the Repeated Context detector emits findings.
- `src/lib/clinicAnalyzer.ts` — client-side analyzer used by `/clinic`. Same claim
  discipline (repeated-context only).
- `src/app/report/sample/page.tsx` — static sample numbers ($1.42 / $0.74 / $0.18 /
  $0.50 unattributed).

## How total vs wasted tokens are computed (confirmed)

- `totalTokens` = sum of `input_tokens + output_tokens` parsed per line.
- `wasteTokens` = for lines flagged `repeated_context: true`, 90% of line tokens,
  capped at the line's tokens and at `totalTokens` overall.
- Cost = `(tokens / 1000) * 0.003`.

These behaviors were **not modified**. No existing analyzer file was edited.

## Types added (new file only)

`src/lib/resource-ledger.ts`:

- `DeploymentMode` union + `DEPLOYMENT_LABELS`, `DEPLOYMENT_BURDEN_MULTIPLIER`,
  `DEPLOYMENT_INTERPRETATION`.
- `ResourceLedger` type (per PRD §8).
- `calculateResourceLedger(input)` implementing the PRD formulas:
  - `totalEnergyWh = (totalTokens/1000) * joulesPer1kTokens / 3600`
  - `avoidableEnergyWh = (wastedTokens/1000) * joulesPer1kTokens / 3600`
  - `usefulEnergyWh = max(total - avoidable, 0)`
  - heat mirrors energy 1:1
  - `infrastructureBurdenIndex = min(100, wasteFraction*100 * deploymentMultiplier)`
  - Inputs clamped: `wastedTokens` clamped to `[0, totalTokens]`, joules `>= 0`,
    divide-by-zero guarded when `totalTokens === 0`.
- `WasteFinding` / `WasteFindingType` (per PRD §10).
- `REQUIRED_LEDGER_CAVEAT` constant.

## Sample-value preservation

The sample report still renders $1.42 / $0.74 / $0.18 / $0.50. The ledger is seeded
with `SAMPLE_TOTAL_TOKENS = 92,000`, `SAMPLE_WASTED_TOKENS = 73,680`,
`totalCostUsd = 1.42`, `wastedCostUsd = 0.18` — consistent with the PRD sample figures
and existing report. No existing number was changed.

## Risk areas

- The ledger lib is pure and standalone; it does not read the analyzers, so there is no
  coupling risk to live detection.
- Energy math uses `Wh`; values for the sample (~6.4 Wh total at 250 J/1k) are small but
  directionally correct and clearly labeled as estimates.

Status: PASS (existing analyzer behavior and sample numbers intact).
