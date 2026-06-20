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
