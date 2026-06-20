# Real Trace Request

We need real agentic software traces to validate RunLeak against production conditions.
If you build AI agents or tool-using workflows and can share a redacted trace, we would appreciate your help.

## What We Need

A JSON file containing step-level telemetry from an agentic workflow run. The more detail,
the better.

### Accepted Input Formats

Any of the following, in order of preference:

1. **Redacted RunLeak native trace** — redact first with `npm run redact`
2. **LangSmith-like export** — run tree with `run_type`, `child_runs`, `serialized`,
   `token_usage`, `inputs`
3. **Langfuse-like export** — observation or generation objects with model, tokens,
   timestamps (if available)
4. **OpenTelemetry GenAI spans** — span tree with `gen_ai.*` attributes, events
5. **Raw model/tool call logs** — structured or semi-structured log of the workflow's
   steps

### Minimum Useful Fields

Not all fields are required, but more is better:

- Model calls (with model name, input tokens, output tokens)
- Tool calls (with tool name)
- Step IDs or timestamps for ordering
- Token usage (input and output) if available
- Model names if available
- Prompt/context blocks if available (text or references)
- Cost metadata if available (estimated cost per step)
- Framework metadata (LangChain, AutoGen, CrewAI, custom)

### What NOT to Send

Before sharing, ensure your trace does NOT contain:

- API keys or tokens
- Passwords or login credentials
- Private keys or certificates
- Customer personally identifiable information (PII)
- Protected health information (PHI)
- Payment card data or bank details
- Any regulated or sensitive data

When in doubt, leave it out.

## Redaction Steps

If you have a trace that may contain secrets:

1. Run the redaction CLI:
   ```bash
   npm run redact -- --input your_trace.json --output clean_trace.json
   ```
2. Review the output to verify secrets were replaced
3. Check the redaction summary printed to stdout
4. If any sensitive data remains, remove it manually

Redaction is a best-effort safeguard, not a guarantee. You remain responsible
for reviewing the output.

## Submitting a Trace

Submit traces by:

- Opening a GitHub issue with the redacted trace attached
- Emailing the trace to [contact email] with permission statement

## Permission for Anonymized Case Studies

If you consent to having your trace used in an anonymized case study, include
this statement with your submission:

> *"I consent to RunLeak using this redacted trace in anonymized form for
> product development, analysis, and public case studies. I understand that
> all identifying information will be removed or replaced before publication."*

If you do not consent, your trace will still be used for internal product
development but will not appear in any public materials.
