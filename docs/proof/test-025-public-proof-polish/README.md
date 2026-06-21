# RunLeak Test Case 025: Public Proof Page Polish + Share Assets

## Purpose

Turn RunLeak's existing proof into something publicly shareable on X, LinkedIn, and landing
pages — understandable in under 10 seconds. This polishes the proof surface only; it adds **no**
backend scope, no provider calls, no GitHub Action, no hosted tracing.

## Public proof message

> **First real provider response into RunLeak**
> 1 Gemini call → recorded trace → normalized ledger → advisory policy check.

The page now leads with a screenshot-friendly proof card, a left-to-right proof flow, a
proves/does-not-prove split, and copy-ready share text. A visible **"Unknown stays unknown"**
badge anchors the claim discipline.

## Exact fields shown

- Provider: Google Gemini
- Model: gemini-2.5-flash-lite
- Model calls: **1 measured** (from `exact_model_calls`)
- Tokens: **22 measured** (from `exact_token_count`)

All exact values are read from `examples/gemini-live-smoke.normalized.example.json` — nothing is
re-computed or estimated.

## Unknown fields shown

- Cost: **unknown** (no price-from-tokens; `exact_cost_usd` is null)
- Energy: **unknown** (`exact_energy_wh` is null; never measured)
- Raw prompt/response stored: **no**
- API key stored: **no**
- Production validation: **no**

## Claims allowed

- "First real provider response into RunLeak."
- "1 Gemini call, 22 measured tokens."
- "Unknown stays unknown."
- "Records what was measured and keeps the rest unknown."

## Claims forbidden

- production validation
- customer savings
- energy measurement
- cross-provider completeness
- full agent waste detection on the Gemini smoke test

## Share assets created

- `examples/share-assets/live-gemini-proof-card.json` — structured source data (title, subtitle,
  provider, model, exact fields, stored flags, recommended caption) for future visual generation.
  No image is generated; cost/energy are `null`.
- `src/components/LiveGeminiProofCard.tsx` — compact, screenshot-friendly card (title, 8 proof
  stats, "Unknown stays unknown" badge, RunLeak mark), used at the top of `/report/live-gemini`.
- On-page copy-ready share text (3 posts), no social buttons.

## Page / roadmap updates

- `/report/live-gemini` polished: proof card, proof flow, proves/does-not-prove, share text.
- `/bench`: "Public proof page polish" → Current; Next = "Public trace audit intake",
  "CI gate GitHub Action spec", "Real-session recording recipe refinement". GitHub Action is
  **not** the immediate next step.

## Build / lint

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`); `/report/live-gemini` prerendered static.

## Next recommended build

**Public trace audit intake** — a documented, opt-in way for others to submit a redacted trace
and receive the same normalized ledger → findings → prevention rules → advisory policy → dry-run
gate package. Still local-first, deterministic, no hosted tracing; energy stays a configurable
estimate.
