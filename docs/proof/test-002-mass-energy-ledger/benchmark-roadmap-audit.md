# benchmark-roadmap-audit (emulated subagent)

Role: create a credible `/bench` page and the Test Case 002 proof structure without
fabricating results.

## Files created

- `src/app/bench/page.tsx` — "Benchmark Mode" page.
- `docs/proof/test-002-mass-energy-ledger/` — proof folder (README + audits + build/lint
  outputs).

## /bench content

- Headline "Benchmark Mode"; subhead explaining baseline agent vs RunLeak-controlled
  agent on the same task set.
- Baseline Agent vs RunLeak-Controlled Agent cards.
- Tracked metrics list: task success rate, input tokens, output tokens, model calls,
  tool calls, repeated context, retry loops, latency, estimated cost, estimated energy,
  estimated heat, infrastructure burden index. Each shows a neutral "pending" tag — no
  numeric values.
- "Coming soon: reproducible agent waste benchmarks." block stating explicitly that no
  numbers are shown because real benchmark logic/trace data do not exist yet.
- Internal proof: Test Case 002 callout, framed as internal proof, not production
  savings, linking to the sample report.

## Benchmark claims checked

- No benchmark numbers are rendered anywhere.
- Energy/heat/burden are described as estimates with configurable assumptions.
- "Coming soon" is used for the reproducible-benchmark capability, consistent with the
  roadmap framing on the homepage.

## Future benchmark implementation notes

- A real harness needs: a fixed task set, a baseline runner (no controls), a controlled
  runner (caching/compression/retry gates/model routing), trace capture in RunLeak JSON,
  and a comparison report generator.
- Until traces exist, the page must keep all metric cells non-numeric.

Status: PASS (no fabricated results).
