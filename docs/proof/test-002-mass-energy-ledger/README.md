# RunLeak Test Case 002: Mass & Energy Ledger Implementation

This folder is the proof record for implementing the RunLeak Mass & Energy Ledger
PRD as a *measured* AI-assisted development workflow. The implementation itself is
treated as a RunLeak test: an AI agent run whose waste patterns can be analyzed and,
in a controlled follow-up run, reduced — while preserving implementation quality.

## Purpose

Test the hypothesis: a controlled Claude/subagent coding workflow can reduce repeated
context, redundant planning, tool-output bloat, and build-fix loops while preserving
final implementation quality.

This is an **internal proof case only**. It does **not** prove production savings, and
it makes **no** customer-savings or exact-energy/heat/mass claims.

## Environment note (important)

The PRD specified five Claude Code subagents:

- `claims-physics-auditor`
- `analyzer-data-model-auditor`
- `frontend-ux-implementer`
- `benchmark-roadmap-agent`
- `typescript-build-qa`

Those named custom subagents are **not available as real agent types in this
environment**. Per the instruction to "emulate the subagent workflow inline and save
each audit as a separate proof artifact," the lead agent performed each subagent's role
inline and recorded the findings as separate audit files (below). This avoids the waste
of spawning cold subagents that would re-derive context the lead already had — itself a
RunLeak-relevant decision.

## Audit artifacts (emulated subagents)

- [`claims-physics-audit.md`](./claims-physics-audit.md)
- [`analyzer-data-model-audit.md`](./analyzer-data-model-audit.md)
- [`frontend-ux-audit.md`](./frontend-ux-audit.md)
- [`benchmark-roadmap-audit.md`](./benchmark-roadmap-audit.md)
- [`typescript-build-qa.md`](./typescript-build-qa.md)

## Build / lint outputs

- [`baseline-build-output.txt`](./baseline-build-output.txt)
- [`baseline-lint-output.txt`](./baseline-lint-output.txt)

## Baseline workflow (this run)

1. Inspect project structure; identify framework, routing, styling, analyzer files,
   report page, logo assets, claims doc, and build commands.
2. Return an implementation plan; get approval.
3. Reconcile `docs/claims.md` to allow estimate-only, caveated ledger language.
4. Repoint the brand accent to the approved `[ RL ]` logo blue; wire the logo into
   nav/footer.
5. Add `src/lib/resource-ledger.ts` (`calculateResourceLedger`, `ResourceLedger`,
   `WasteFinding`, deployment modes, burden index, caveat).
6. Build components: `MassEnergyLedger`, `RootCauseDiagnosis`, `PreventionPlan`.
7. Integrate into `/report/sample`; rewrite homepage positioning; add `/bench`.
8. Record emulated subagent audits.
9. Run `npm run lint` and `npm run build`; fix errors; save outputs here.

## Controlled workflow (planned next run)

The controlled prompt should:

- Use smaller scope chunks and clear module boundaries.
- Avoid repeating the full PRD into each step.
- Name exact allowed files/modules per step.
- Build after each major section (not just at the end).
- Run the claims auditor before final copy.
- Stop on uncertainty instead of rewriting unrelated files.
- Preserve existing analyzer behavior and sample numbers.

## Metrics to compare (baseline vs controlled)

1. **Implementation quality** — build passes, lint passes, required pages exist,
   analyzer still works, no forbidden claims.
2. **Agent waste** — repeated instruction/context blocks, redundant planning,
   redundant file reads, redundant edits, retry loops, build-fix loops, repeated
   caveat regeneration, unnecessary broad rewrites.
3. **Resource** — estimated input/output tokens, estimated cost, wall-clock time,
   model/tool call counts, estimated energy/heat (assumption-based).
4. **Quality preservation** — no regression in completeness, claims discipline, UI
   coherence, routing, or TypeScript correctness.

## Success criteria for the controlled run

- Final quality equal or better; build and lint pass.
- No forbidden claims remain; analyzer behavior intact.
- Repeated-context waste, redundant planning, and correction loops all decrease.
- Any cost/token/energy improvement is clearly labeled estimated unless measured.

## Required caveat

> Energy, heat, and infrastructure-burden values are estimates based on configurable
> assumptions. RunLeak currently measures trace-derived waste such as repeated context,
> token duplication, and execution patterns. Hardware-level validation requires direct
> telemetry.
