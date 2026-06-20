# Anonymized Case Study

## Background

*Describe the agent task and context. What was the agent supposed to do?
What framework was used? How many steps were involved?*

## Trace Source

| Field | Value |
|-------|-------|
| Trace ID | *(anonymized)* |
| Source format | *(RunLeak native / LangSmith-like / OTel GenAI-like / raw logs)* |
| Framework | *(LangChain / AutoGen / CrewAI / custom)* |
| Model(s) used | *(e.g., gpt-4o, claude-3.5-sonnet)* |
| Redacted before submission | *(yes / no)* |

## Permission Status

- [ ] Explicit consent received for anonymized publication
- [ ] All identifying information removed or replaced
- [ ] Trace author reviewed and approved the case study

## Redactions Performed

| Redaction type | Count |
|----------------|-------|
| API keys | *N* |
| Tokens | *N* |
| Emails | *N* |
| Other | *N* |

## Detected Leak

| Finding | Value |
|---------|-------|
| Leak type | repeated_context |
| Detection method | *(block_id / text_similarity / block_id_and_similarity)* |
| Confidence | *(high / medium / low)* |
| Block label | *"..."* |
| Block size | *N* tokens |
| Occurrences | *N* |
| Wasted occurrences | *N* |

## Evidence

*Include a truncated excerpt showing the repeated block across steps.
Describe what the block contained (e.g., "Full customer knowledge base",
"Complete log of previous turns").*

## Cost Assumptions

| Parameter | Value |
|-----------|-------|
| Model | gpt-4o |
| Input price | $2.50 / million tokens |
| Block token count | *N* |
| Repetitions after first | *N* |
| Waste tokens | *N* |
| Estimated waste cost | $*X.XX* |
| Total trace cost | $*X.XX* |
| Waste as % of total | *X%* |

*Note: Cost estimates use listed model pricing. Actual costs may differ based
on contract terms, caching, batching, and other factors.*

## Recommended Fix

*Describe the fix: cache the content after first use, pass a summary or
reference ID instead of the full block, restructure the agent pipeline to
share context across steps.*

## What Changed After Fix

*If a fixed trace was also provided, describe the results:*

| Metric | Before | After | Change |
|--------|--------|-------|--------|
| Model calls | *N* | *N* | *-N* |
| Input tokens | *N* | *N* | *-N* |
| Estimated cost | $*X.XX* | $*X.XX* | *-$X.XX* |
| Detected waste | $*X.XX* | $*X.XX* | *-$X.XX* |

## What Was Not Proven

- This finding does not represent total potential savings from all possible
  optimizations.
- Cost estimates assume list pricing and do not account for custom contracts,
  caching, or batching.
- Results may not generalize to other agent tasks, models, or frameworks.
- Other leak types (model overkill, retry loops, tool output bloat) were not
  evaluated.

## Approval Statement

*Include the trace author's consent statement:*

> *"I have reviewed this case study and approve its publication. All identifying
> information has been accurately redacted."* — *[Name / Organization]*
