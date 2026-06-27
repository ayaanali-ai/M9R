# OathLock — Internal Positioning

> Internal only. The public homepage positioning stays:
> **"Make your AI coding agent learn from every run."**

This document records what OathLock actually is underneath that line, so we do
not accidentally rebuild the product around the wrong wedge.

## What OathLock is

- A **behavioral evidence engine** for AI coding-agent sessions. It reads messy
  pasted sessions, markdown exports, structured traces, clean sessions, and
  partial sessions, and produces honest, evidence-backed reports.
- The value chain is: **behavioral evidence → rules → (later) rule health.**
  Behavioral findings (retry spirals, repeated edits, missing verification,
  repeated corrections) are the core product.

## What OathLock is NOT

- **Not primarily a cost analyzer.** Cost/token analysis is an optional,
  confidence-scored add-on. It is `metadata_backed` only when usage fields
  exist, `estimated` only when visible text supports it, and `unavailable`
  otherwise.
- **Not blocked by missing cost metadata.** A session with zero token/cost data
  still produces a full behavioral report and can still generate rules. Missing
  metadata changes what we *measure*, never whether we *analyze*.

## Why this matters

The wedge depends on processing real, messy sessions usefully. If we let the
product hinge on exact token/cost metadata being present, most real pasted
sessions would dead-end on "missing metadata" — which is exactly the failure we
removed. See [`docs/proof/evidence-reliability-matrix.md`](proof/evidence-reliability-matrix.md)
for the per-input truth table and [`src/lib/evidence-reliability.ts`](../src/lib/evidence-reliability.ts)
for the model.

## Guardrails we keep

- Exact cost/tokens only with metadata; estimates always labeled.
- No "saved $X" without before/after recorded cost.
- No fake rules: clean or weak sessions say "No new rule recommended."
- Active rules only from supported (observed / metadata-backed) findings.
