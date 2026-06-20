# Agentic Software Trace Format

This document describes the JSON format used by RunLeak analyzer for agentic software traces.

## Overview

Trace files are JSON with the following top-level schema:

```jsonc
{
  "case_id": "unique-case-identifier",
  "label": "Synthetic benchmark trace. Not customer data.",
  "task": "Description of the workflow task",
  "run_type": "bad" | "fixed",
  "estimated_total_cost_usd": 0.00,
  "total_input_tokens": 0,
  "total_output_tokens": 0,
  "model_calls": 0,
  "tool_calls": 0,
  "retries": 0,
  "steps": []
}
```

## Steps

Each step in the `steps` array represents one action in the workflow.

### Common Fields

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| id | string | yes | Unique step identifier (e.g. "step-1") |
| type | string | yes | One of: model_call, tool_call, retrieval, retry, cache, router |
| input_tokens | number | yes | Input token count for this step |
| output_tokens | number | yes | Output token count for this step |
| estimated_cost_usd | number | yes | Estimated cost of this step |
| latency_ms | number | yes | Duration in milliseconds |
| prompt_summary | string | no | Short description of the prompt sent |
| output_summary | string | no | Short description of the output received |
| model | string | no | Model identifier (required for model_call type) |
| tool_name | string | no | Tool identifier (required for tool_call type) |

### Prompt Blocks

Model call steps can include a `prompt_blocks` array for fine-grained context analysis:

```json
{
  "id": "step-3",
  "type": "model_call",
  "prompt_blocks": [
    {
      "block_id": "unique_block_id",
      "label": "Human-readable label",
      "estimated_tokens": 18420,
      "text": "Actual text content of the block..."
    }
  ]
}
```

| Field | Type | Description |
|-------|------|-------------|
| block_id | string | Unique identifier for this content block |
| label | string | Human-readable description |
| estimated_tokens | number | Estimated token count for this block |
| text | string | The actual text content |

## Detecting Repeated Context

The analyzer uses `block_id` to group identical blocks across steps. When the same block appears in 3+ model calls with ≥3000 tokens and ≥$0.05 estimated waste, it's flagged as repeated context.

## Example File Structure

```
cases/
  001-repeated-context/
    bad_trace.json      # Trace with repeated context leak
    fixed_trace.json    # Same task with context caching fix
    expected_finding.json  # Expected detection results
```
