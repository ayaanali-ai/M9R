# resource-ledger test plan

No test runner is installed in this repo (no vitest/jest, no `test` script). Per the
controlled-run instruction, this is a documented test plan rather than a new framework.
Each case lists exact inputs and expected outputs for `calculateResourceLedger` in
`src/lib/resource-ledger.ts`. When a runner is added later, these map 1:1 to assertions.

Shared assumption for energy cases: `joulesPer1kTokens = 250`.
Formula: `Wh = (tokens / 1000) * joulesPer1kTokens / 3600`.

## 1. Sample proof case (earth_datacenter)

Input: `totalTokens 92000`, `wastedTokens 73680`, `joulesPer1kTokens 250`,
`deploymentMode "earth_datacenter"`.

Expected (approx, tolerance ±0.01):
- `wasteFraction` ≈ 0.8009
- `totalEnergyWh` ≈ 6.39
- `avoidableEnergyWh` ≈ 5.12
- `usefulEnergyWh` ≈ 1.27
- `heatGeneratedWh` === `totalEnergyWh`; `avoidableHeatWh` === `avoidableEnergyWh`
- `infrastructureBurdenIndex` ≈ 80.09
- `caveat` === `REQUIRED_LEDGER_CAVEAT`

## 2. Deployment multiplier + index cap

Same tokens as case 1 (wasteFraction ≈ 0.8009 → base score ≈ 80.09):
- `edge_robotics` (×1.2): ≈ 96.10
- `orbital_compute` (×1.8): 80.09 × 1.8 = 144.16 → **capped to 100**
- `mars_habitat` (×1.5): 80.09 × 1.5 = 120.13 → **capped to 100**

## 3. Zero total tokens (divide-by-zero guard)

Input: `totalTokens 0`, `wastedTokens 0`, any mode.
Expected: `wasteFraction === 0`, all energy/heat `=== 0`,
`infrastructureBurdenIndex === 0`. No `NaN`/`Infinity`.

## 4. Wasted clamped to total

Input: `totalTokens 1000`, `wastedTokens 5000` (over-reported).
Expected: `wastedTokens === 1000`, `wasteFraction === 1`,
`avoidableEnergyWh === totalEnergyWh`, `usefulEnergyWh === 0`,
`infrastructureBurdenIndex === 100` (earth: 100 × 1.0).

## 5. Negative joules clamped

Input: `joulesPer1kTokens -50`.
Expected: clamped to 0 → all energy/heat `=== 0`. Burden index unaffected by joules.

## 6. No-waste run

Input: `totalTokens 50000`, `wastedTokens 0`.
Expected: `wasteFraction === 0`, `avoidableEnergyWh === 0`,
`usefulEnergyWh === totalEnergyWh`, `infrastructureBurdenIndex === 0`.

## 7. Optional pass-through fields

Input includes `totalCostUsd`, `wastedCostUsd`, `totalLatencyMs`, `wastedLatencyMs`.
Expected: returned unchanged on the ledger object (no recomputation).

## How to run later (when a runner is added)

Add `vitest` as a devDependency and a `test` script, then translate each case above into
`expect(...).toBeCloseTo(...)` / `toBe(...)`. No production code change is required —
`calculateResourceLedger` is already a pure function.
