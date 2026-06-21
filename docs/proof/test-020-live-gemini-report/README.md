# RunLeak Test Case 020: Live Gemini Trace Report Page

## Purpose

Create a clean static report page that displays the sanitized Gemini live smoke trace as RunLeak
proof — making the live proof understandable to a developer, investor, or early user without
exposing secrets or overclaiming. This is not hosted telemetry, not a live dashboard, not a
provider SDK. No provider is called by this page.

- Route: `/report/live-gemini` — `src/app/report/live-gemini/page.tsx`
- Title: **Live Gemini Trace Report**

## Source artifacts used

The page reads the real, sanitized artifacts at build time (server component, `fs` read — no
live call):

- `examples/gemini-live-smoke.recorded.example.json` (Test 019C/019D recorded session)
- `examples/gemini-live-smoke.normalized.example.json` (Test 019D normalized import)
- Proof context: `docs/proof/test-019d-gemini-live-run/*`

Both files contain summaries + explicit usage only — no API keys, no raw prompt, no raw
response body.

## Exact fields displayed

- Proof header: provider (Google Gemini), model (gemini-2.5-flash-lite), source (local opt-in
  live smoke test), status (success), raw prompt/response stored (no), API key stored (no),
  production validation (no).
- Exact usage ledger:
  - `exact_model_calls`: 1
  - `exact_token_count`: 22
  - `inputTokens`: 13
  - `outputTokens`: 9
  - `exact_cost_usd`: unknown / null
  - `exact_energy_wh`: unknown / null
  - `latencyMs`: 681 (with caveat: captured per call, not yet in the normalized schema)
- Normalized trace preview: `run_name`, `objective`, `exact_model_calls`, `exact_token_count`,
  `exact_cost_usd`, `exact_energy_wh`, `limitations`.
- Recorded-session preview (safe fields only): schema version, source, provider, model, success,
  usage fields, prompt/output summaries, notes.

## Fields still unknown

- `exact_cost_usd`: null — no price-from-tokens; cost only if explicitly supplied per call.
- `exact_energy_wh`: null — never measured; energy/heat remain configurable estimates.
- Latency has no field in the normalized schema (shown for transparency only).

## Privacy safeguards

- No provider call from this page; values come from committed, sanitized artifacts.
- Only safe fields are rendered: no API key, no raw prompt, no raw response body / candidates.
- The recorded-session preview is an explicit safe subset, not the full file dump.
- Source artifacts were already verified key-free in Test 019C/019D.

## Claims allowed

- "One local Gemini live smoke test recorded explicit provider usage into RunLeak's
  recorded-session schema and normalized it into exact model calls and token count."
- "Cost and energy remain unknown because they were not measured or explicitly supplied."

## Claims forbidden

- "save money guaranteed" / cost savings proven
- "production ready" / production validated
- "energy measured"
- "works across every provider"
- customer validated / captures all waste

## Navigation / roadmap changes

- Added a **Live Gemini trace report** link in the `/bench` CTA row.
- `/bench` roadmap: moved "Live Gemini trace report" (and the Gemini live smoke) to **Current**;
  added "Local real-session recording recipe" as the **Next** item. xAI/Grok was **not** added
  as Next.

## Build / lint

- `npm run lint` — green (`lint-output.txt`)
- `npm run build` — green (`build-output.txt`); `/report/live-gemini` prerendered as static (○).

## Next recommended build

A documented, opt-in local "record a real session" recipe (wiring the recorder around an actual
local agent run), then connecting recorded traces to prevention rules. No hosted tracing, no
daemon; energy stays a configurable estimate, never recorder-measured.
