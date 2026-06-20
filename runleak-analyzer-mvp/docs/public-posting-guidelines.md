# Public Posting Guidelines

## Allowed Statements

When posting about RunLeak publicly, these claims are accurate:

- "RunLeak currently detects repeated-context waste in synthetic agentic software traces."
- "The CLI produces evidence-backed reports with cost assumptions labeled as estimates."
- "Synthetic proof first — real traces are needed for production validation."
- "The compare report includes a Cost Attribution table that prevents implying
  detected waste equals total savings."
- "Import adapters for LangSmith-like and OTel GenAI-like fixture shapes are available
  as experimental previews."
- "Redaction scans string fields for secrets and replaces them with placeholders."
- "All data stays local — no hosted services, no telemetry, no phone-home."
- "Open source under MIT."

## Banned Statements

These claims must NOT be made:

- "RunLeak saves teams money." — We do not have customer data to support this.
- "RunLeak cuts AI costs by X%." — No customer benchmarks exist.
- "RunLeak works with LangSmith." — Import adapters handle "LangSmith-like" fixture shapes,
  not official LangSmith exports. Claiming compatibility is misleading.
- "RunLeak works with Langfuse." — Same reason: not tested against real exports.
- "RunLeak is enterprise-ready." — No SOC 2, no encryption audit, no RBAC.
- "RunLeak detects all agentic software cost leaks." — Only repeated context is implemented.
- "RunLeak detected $X in waste for customer Y." — No real customer traces.
- "Try it on your production traces and see how much you save." — Implies guaranteed
  savings without evidence.

## When in Doubt

Ask: *"Does this statement imply something we haven't proven?"* If yes, do not
post it. Add a qualifier: "Synthetic benchmark. Not customer data."
