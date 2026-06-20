# RunLeak claim guardrails

The site, the README, social posts, and any sales material must respect these claim
boundaries. When in doubt, downgrade the claim.

## Safe claims

- agentic software traces
- coding-agent trace shapes next
- RunLeak JSON works today
- repeated-context detector only
- client-side analysis
- advisory prevention plan
- trace-level cost debugging
- repeated-context detection
- synthetic proof
- evidence-backed finding
- cost assumptions included
- real redacted traces next
- local CLI analyzer

## Risky claims (use only with caveats)

- cost repair layer
- agent cost-control layer
- prevention layer
- Claude Code support
- Codex support
- OpenTelemetry support
- works with LangSmith / Langfuse / OpenTelemetry

Claude Code, Codex, and OpenTelemetry may only be described as "style" or "shape"
being tested, not official support. Broader compatibility claims are acceptable only
when paired with a caveat such as "via fixture import", "trace-shape target", or
"local CLI today, hosted intake hardening" — never as a bare claim.

## Banned claims for now

- customer savings
- production-proven
- detects every leak
- official Claude Code integration
- official Codex integration
- automatic production fixes
- full leak detector suite
- guaranteed savings
- "Datadog for AI agents"
- "Terafab control layer"
- "orbital compute solution"
- any implied affiliation with Elon Musk, Tesla, SpaceX, xAI, or Terafab

## Detector status

Live detector:

- Repeated Context

Live trace shape:

- RunLeak JSON

Testing next trace shapes (do not market as live or official integrations):

- Claude Code-style
- Codex/OpenTelemetry-style
- LangGraph/LangChain-style
- generic coding-agent logs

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
