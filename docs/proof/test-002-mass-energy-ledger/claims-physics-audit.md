# claims-physics-audit (emulated subagent)

Role: prevent overclaims around energy, heat, cooling, mass, orbital compute, Mars,
and infrastructure burden.

## Scope reviewed

- `docs/claims.md`
- `src/app/page.tsx` (homepage copy)
- `src/app/report/sample/page.tsx`
- `src/app/bench/page.tsx`
- `src/components/MassEnergyLedger.tsx`
- `src/components/RootCauseDiagnosis.tsx`
- `src/components/PreventionPlan.tsx`
- `src/lib/resource-ledger.ts`

## Changes made

1. **`docs/claims.md` reconciled before any UI copy was written.** Added a
   "Mass & Energy Ledger claims (estimate-only, always caveated)" section that permits
   energy/heat/burden language *only* as modeled, configurable estimates carrying the
   required caveat. Extended the banned list to explicitly forbid: exact
   energy/heat/cooling/mass/radiator/launch-mass figures, "converts heat into energy,"
   and guaranteed/production-proven savings. The orbital-compute deployment *mode* is
   allowed only as a caveated burden estimate, never as a solved solution.

2. **Required caveat** is rendered verbatim in three places: the `MassEnergyLedger`
   component (`REQUIRED_LEDGER_CAVEAT`), the sample report Caveats section, and the
   `/bench` "Coming soon" block.

3. **Burden index** is always labeled "Modeled Infrastructure Burden Index" and the
   metric card subtext reads "relative score 0–100, not physical mass."

4. **Deployment interpretation copy** for orbital/Mars explicitly says it is not an
   exact radiator design and does not model a real Mars thermal loop.

## Forbidden-claim scan result

No instances found of: guaranteed savings, production-proven, exact energy/heat/cooling
reduction, "solves orbital cooling," "converts heat into energy," radiator/launch/mass
savings, or customer savings. The word "savings" appears only in advisory/estimate
contexts with caveats.

## Remaining risks

- The brand line "Tomorrow it costs mass and energy" is aspirational framing. It is
  acceptable because surrounding copy frames energy/heat as estimates, but it should be
  monitored if reused out of context.
- `joulesPer1kTokens` default (250) is an arbitrary modeling assumption. It is clearly
  labeled "(assumption)" and is user-editable, which is the correct mitigation.

Status: PASS (estimate discipline maintained).
