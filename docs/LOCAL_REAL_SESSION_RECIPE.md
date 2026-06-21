# RunLeak — Local Real-Session Recording Recipe (v0)

A repeatable **local** workflow for turning a real AI-agent / coding-agent session into a
RunLeak proof package:

```
recorded trace → normalized trace → findings → prevention rules → proof package
```

This is **not** hosted tracing, **not** a daemon, **not** a provider expansion, **not**
production validation, and **not** a savings claim. It is a local recipe over artifacts you
produce on your own machine. RunLeak makes no provider calls in this workflow.

> **Golden rule:** unknown stays unknown. Exact tokens/calls/cost appear only when explicitly
> present in your source. Energy/heat are never measured. No cost is estimated from tokens.

---

## Choose a mode

| Mode | Use when you have… | Exact usage | Best for |
|---|---|---|---|
| 1. Manual log import | Claude Code / Codex / OpenCode / terminal summaries | Unknown unless supplied | Qualitative waste findings |
| 2. Strict recorded-session JSON | structured `runleak.recorded.v0` | Populated from explicit metadata only | Exact model calls / tokens / (explicit) cost |
| 3. Recorder / provider wrapper | local code you can wrap | From explicit provider usage only | Capturing a real run yourself |

---

## Mode 1 — Manual log import

Use the in-browser normalizer or paste your messy log, then read detector findings.

- Page: `/normalize` (paste summary → normalized trace → coding-agent findings →
  prevention rules).
- **Exact usage stays unknown** unless your source contains explicit numbers. Token, cost,
  model-call, energy fields stay `null`.
- Useful for **qualitative** waste findings (build-fix loops, scope creep, claims drift, etc.).

What you can trust: the structure, the qualitative findings, and the prevention rules tied to
them. What stays unknown: exact tokens, cost, energy, latency.

---

## Mode 2 — Strict recorded-session JSON

If you already have a `runleak.recorded.v0` file (e.g. produced by Recorder Lite or a wrapper):

```bash
# normalize a recorded session (exact fields from explicit metadata only)
npm run import:recorded -- <your-recorded-session.json> --out <your-normalized.json>
```

- Exact `model calls`, `tokens`, and `cost` are populated **only** from explicit per-call
  metadata in the file.
- **Energy remains unknown / null.** Cost is null unless explicit `costUsd` is present — it is
  never derived from tokens.
- Example input: `examples/gemini-live-smoke.recorded.example.json`
  → output: `examples/gemini-live-smoke.normalized.example.json`.

---

## Mode 3 — Recorder wrapper / provider wrapper path

Wrap your own callbacks locally with the recorder so a real run is captured as you run it. See
`examples/recorder-wrapper-example.ts`, `examples/openai-wrapper-example.ts`,
`examples/anthropic-wrapper-example.ts`, and the opt-in live example
`examples/gemini-live-smoke.example.ts` (gated behind `RUNLEAK_PROVIDER_TEST_ENABLED`).

Privacy rules for this path:

- **Provider calls remain user-owned** — RunLeak does not call any provider for you.
- **Raw prompts/responses are NOT stored by default** — record summaries only.
- **API keys are never stored** and never written to artifacts; redaction guards run before any
  trace is written.

---

## Generate a proof package

Bundle a normalized trace (+ optional findings / prevention rules) into a single
`runleak.proof.v0` artifact:

```bash
# real, imported trace
npm run proof:package -- examples/gemini-live-smoke.normalized.example.json \
  --recorded examples/gemini-live-smoke.recorded.example.json \
  --out examples/gemini-live-smoke.proof-package.example.json

# synthetic example with prevention rules (clearly labeled synthetic)
npm run proof:package -- <synthetic-normalized.json> \
  --prevention examples/prevention-rules.example.json --synthetic \
  --out examples/prevention-rules.proof-package.example.json
```

Options: `--out`, `--recorded`, `--findings`, `--prevention`, `--synthetic`.

### Expected artifacts

- A `runleak.proof.v0` JSON with `source`, `summary` (exact fields copied verbatim), `findings`,
  `preventionRules`, `limitations`, `allowedClaims`, `forbiddenClaims`.
- `source.synthetic` distinguishes a **real** proof from a **synthetic** example.

---

## How prevention rules are generated

Prevention rules are **deterministic** and **finding-based** (`src/lib/prevention-rules.ts`):
each detector finding type maps to a fixed rule (Leak → Cause → Fix → Prompt fix → Policy rule).
No LLM is involved and no rule is fabricated without a matching finding. A trace with no waste
findings (e.g. the Gemini live smoke) produces an **empty** rule set — that is correct, not a
gap.

---

## What values you can trust vs. what stays unknown

**Can trust (when present):** model-call count from recorded `modelCalls`; token count summed
from explicit per-call fields; explicit per-call `costUsd`; build/lint results; qualitative
findings and their prevention rules.

**Stays unknown:** cost (null unless explicit), energy (Wh), heat, latency in the normalized
schema, and any value not present in the source. None of these are estimated.

---

## What not to claim

Do **not** claim: production validated, customer savings proven, energy measured, guaranteed
cost reduction, or "works across all providers". A proof package proves what it contains —
usually **usage capture and structure**, not savings or production readiness. The Gemini live
proof package, specifically, **proves usage capture**, **not** waste detection and **not** cost
savings.
