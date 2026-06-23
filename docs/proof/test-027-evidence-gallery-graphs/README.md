# RunLeak Test Case 027: Evidence Gallery + Graphs v0

## Purpose

A public, static evidence gallery that turns RunLeak's existing proof artifacts into simple,
claim-safe visuals so a visitor understands RunLeak in under 20 seconds. No hosted tracing, no
backend, no upload, no database, no provider calls — it reads only committed example artifacts.

## Route created

- `/evidence` — `src/app/evidence/page.tsx`, title **RunLeak Evidence Gallery**.
- Headline: "Proof artifacts for AI agent accountability".
- Prerendered as static (○).

## Visuals / sections added

1. Evidence overview cards (Live Gemini trace, Proof package, Advisory policy, CI dry-run) linking
   to `/report/live-gemini`.
2. Measured-vs-unknown ledger (measured / unknown / privacy columns) with an
   "Unknown stays unknown" badge.
3. Trace-to-policy flow (Provider response → Recorded session → Normalized ledger → Proof package
   → Advisory policy → CI dry-run), via `src/components/EvidenceFlow.tsx`.
4. Synthetic prevention example (clearly labeled), rendered Leak → Fix now → Policy rule from the
   committed example.
5. CI dry-run visual (dry-run non-blocking; enforce explicit; deterministic warn/fail thresholds).
6. Proves / does-not-prove split.
7. CTAs: "Submit a redacted trace" → `/trace-audit`, "View live Gemini proof" → `/report/live-gemini`.

## Source artifacts used

- `examples/gemini-live-smoke.normalized.example.json` (measured fields, read at build time)
- `examples/prevention-rules.example.json` (synthetic prevention rules, read at build time)
- Referenced for context: `examples/gemini-live-smoke.proof-package.example.json`,
  `examples/gemini-live-smoke.policy-report.example.json`,
  `examples/gemini-live-smoke.ci-gate.example.json`,
  `examples/prevention-rules.ci-gate.example.json`.
- New: `examples/share-assets/evidence-gallery-summary.json` (share source data).

## Real vs synthetic labeling

- The Gemini ledger and trace-to-policy flow are **real** (one live provider response).
- The prevention example is explicitly marked **Synthetic** (badge + "not customer data, not
  production validation") to avoid implying a real waste case.

## Exact fields shown

- Model calls: 1
- Tokens: 22
- Provider / model: Google Gemini / gemini-2.5-flash-lite

(Read from the normalized example — not recomputed or estimated.)

## Unknown fields shown

- Cost: unknown
- Energy: unknown
- Heat: unknown
- Production savings: unknown
- Privacy: raw prompt stored = no, API key stored = no

## Claims allowed

- "Real provider usage can become a RunLeak trace."
- "Exact model calls/tokens are preserved when explicit."
- "Unknown cost/energy stay unknown."
- "Traces can feed proof packages, advisory policy, and dry-run gates."
- "Prevention rules can be deterministically mapped from findings."

## Claims forbidden

- customer savings
- production validation
- energy measurement
- complete provider coverage
- complete waste detection on every agent run

## Nav / bench updates

- Global Nav: added "Evidence" (kept "Trace audit"; `/arena` stays hidden).
- `/bench`: "Evidence Gallery + Graphs v0" → Current; "CI gate GitHub Action spec" and
  "Hosted upload pipeline (future)" remain Next/Future. No hosted telemetry implied.

## Build / lint

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`); `/evidence` prerendered static.

## Next recommended build

A documented, opt-in **CI gate GitHub Action spec** (default non-blocking), then real-session
recording recipe refinement. Hosted upload pipeline stays an explicit future item. No hosted
tracing; energy stays a configurable estimate.
