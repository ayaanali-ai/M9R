# Controlled Cleanup Run — Test Case 002B notes

Follow-up to the baseline Mass & Energy Ledger implementation. Goal: improve quality
while reducing redundant edits, repeated context, and correction loops, without
expanding scope.

## Method differences vs baseline

- Read **only** the eight cleanup-relevant paths up front; did not re-scan the repo.
- Wrote a concise plan and got the duplication facts (grep) before any edit.
- Edited each file once where possible; no "modified since read" re-reads occurred.
- Built once at the end (the change set was small and internally consistent).

## Changes made

1. **Logo → lightweight SVG.** Created `public/runleak-logo.svg` (≈0.5 KB, approved
   `[ RL ]` bracket mark, vector strokes — no font dependency). Rewrote
   `src/components/Logo.tsx` to render the mark inline as SVG, dropping `next/image`
   and the 437 KB `public/logo.png` from the served path. Same visual identity; no new
   identity introduced; no running-man mark.

2. **Centralized caveat.** `REQUIRED_LEDGER_CAVEAT` in `src/lib/resource-ledger.ts`
   remains the single source. The two inlined copies (sample report Caveats list, `/bench`
   "coming soon" block) now import and render the constant.

3. **Centralized sample data.** New `src/lib/sample-report.ts` holds one `SAMPLE_REPORT`
   fixture (17/11 calls, 92,000/41,800 tokens, $1.42/$0.74, 73,680 wasted, $0.18 detected,
   $0.50 unattributed) plus `SAMPLE_FINDINGS` and a derived `SAMPLE_TOTAL_DELTA_USD`
   ($0.68, computed from the two costs so it can't drift). `report/sample/page.tsx`
   imports these; all displayed numbers are unchanged.

4. **Accent naming.** Added `--accent` / `--accent-dim` in `globals.css`; `--lime` /
   `--lime-dim` are now back-compat aliases of `--accent`, and the `.text/bg/border-lime`
   utilities reference `var(--accent)`. No non-CSS files touched for this.

5. **Tests.** No runner exists, so added `resource-ledger-test-plan.md` with concrete
   inputs/expected values (sample case, multiplier cap, zero-tokens, clamping, negative
   joules, no-waste, pass-through). No dependencies added.

## Waste patterns from baseline that were reduced

- **Repeated caveat copy:** 3 copies → 1 constant + 2 imports.
- **Duplicated sample numbers:** inline-in-page → 1 fixture module; delta now derived.
- **Heavy asset on render path:** 437 KB PNG + `next/image` → inline ~0.5 KB SVG.
- **Ambiguous accent naming:** "lime" tokens that secretly meant blue → explicit
  `--accent` with documented aliases.
- **Process waste:** no re-reads from linter/sed races (baseline had two), no
  ambiguous-match Edit retries, single build at the end instead of repeated build-fix.

## What could not be measured

- Actual token/cost/energy/wall-clock for either the baseline or this controlled run —
  this environment exposes no trace of its own execution, so RunLeak cannot self-analyze
  with real numbers. The reductions above are structural (counts of duplicated literals,
  asset bytes, edit/retry counts), not measured inference savings.
- Whether the SVG mark is pixel-identical to the source PNG — it is a faithful
  reconstruction of the same `[ RL ]` concept, not an extraction of the PNG.

## Build / lint result

- `npm run lint` → exit 0 (see `controlled-lint-output.txt`).
- `npm run build` → exit 0, 19/19 static pages, `/bench` and `/report/sample` present
  (see `controlled-build-output.txt`).

## Remaining technical debt

- `public/logo.png` is now unreferenced by code. Kept as the user's source asset; it is
  not bundled/served unless requested, so it carries no runtime cost. Safe to delete if
  the SVG is accepted as canonical.
- The wordmark "RunLeak" is still plain text beside the SVG mark (not part of the SVG).
  Fine for now; only matters if a single-file lockup is needed.
- No automated tests run yet — test plan is documentation until a runner is added.

## Quality preserved?

Yes. Build and lint are green, all sample-report numbers are byte-for-byte unchanged,
analyzer files were not touched, energy/heat/burden remain configurable estimates with
the required caveat, and no new or forbidden claims were introduced. Scope was not
expanded.
