# RunLeak Provider Integration Checklist

Every provider integration (when one is eventually built) must satisfy all of the following
before it ships. This checklist is the gate; `docs/PROVIDER_INTEGRATION_SPEC.md` is the
contract.

- [ ] **Usage fields explicit** — token/cost fields come only from the provider's returned
      usage metadata.
- [ ] **No inferred tokens** — missing token counts stay `null`; never reconstructed.
- [ ] **No inferred cost** — cost is never computed from tokens or pricing tables.
- [ ] **No energy/heat claim** — `exact_energy_wh` stays null; no energy/heat is produced.
- [ ] **Errors rethrown** — the original provider error is rethrown unchanged.
- [ ] **Failed call recorded** — a failed call still produces a `RecordedModelCall` with
      `success: false` and a summarized `errorSummary` when possible.
- [ ] **No secrets in trace** — no API keys, raw secrets, or full prompts/outputs by
      default; summaries only, redaction allowed.
- [ ] **Examples synthetic** — all bundled examples use synthetic demo data, never real
      customer data.
- [ ] **Lint/build pass** — `npm run lint` and `npm run build` are green.
- [ ] **Import path works** — output flows through
      `npm run import:recorded -- <recorded.json>` to a `NormalizedManualTrace`.
- [ ] **Benchmark rows still honest** — `/compare` and `/bench` show measured values only
      where explicit usage exists; everything else remains `unknown`.

## Before real SDK integration

Gate for the FIRST real provider integration (see
`docs/REAL_PROVIDER_INTEGRATION_PLAN.md`, `docs/REAL_PROVIDER_LIVE_TEST_POLICY.md`,
`docs/REAL_PROVIDER_TRACE_PRIVACY.md`):

- [ ] **Provider chosen** — one provider only (recommended: **Anthropic first**), justified.
- [ ] **Env handling documented** — keys from the provider's own env var, user-supplied at
      runtime; never hard-coded.
- [ ] **Live test opt-in only** — runs solely when `RUNLEAK_PROVIDER_TEST_ENABLED=true`.
- [ ] **CI skip rule documented** — live tests never run in CI; CI holds no keys.
- [ ] **Redaction path documented** — trace text passes redaction before save/share.
- [ ] **Prompt capture defaults to summary-only** — raw capture is opt-in and still redacted.
- [ ] **No raw API keys in traces** — verified by a safety check.
- [ ] **No real keys in examples** — placeholders only (`.env.example`).
- [ ] **No production claims.**
- [ ] **No customer savings claims.**
- [ ] **No energy/heat measurement claims** — `exact_energy_wh` stays null.
