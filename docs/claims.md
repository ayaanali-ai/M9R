# RunLeak claim guardrails

The site, the README, social posts, and any sales material must respect these claim
boundaries. When in doubt, downgrade the claim.

## Safe claims

- trace-level cost debugging
- repeated-context detection
- synthetic proof
- private trace audit
- evidence-backed finding
- cost assumptions included
- real redacted traces next
- local CLI analyzer

## Risky claims (use only with caveats)

- cost repair layer
- agent cost-control layer
- prevention layer
- works with LangSmith / Langfuse / OpenTelemetry

These are acceptable only when paired with a caveat such as "via fixture import" or
"local CLI today, hosted intake hardening" — never as a bare claim.

## Banned claims for now

- customer savings
- production-proven
- detects every leak
- full leak detector suite
- guaranteed savings
- "Datadog for AI agents"
- "Terafab control layer"
- "orbital compute solution"
- any implied affiliation with Elon Musk, Tesla, SpaceX, xAI, or Terafab

## Detector status

Live detector:

- Repeated Context

Roadmap detectors (do not market as live):

- Tool-output bloat
- Retry loops
- Cache misses
- Duplicate tool calls
- Model overkill
- Planning loops
- Raw file dumps
- Unused retrieval

## Cost-attribution rule

When showing comparison numbers between a bad run and a fixed run, the site must
attribute only the portion of the delta that the detector actually explains. The
remainder must be labeled "unattributed delta" with a one-line caveat.
