# Import Formats

RunLeak can import traces from external formats using experimental adapters.
These are **not** official integrations. They are best-effort converters that map
external trace shapes into the internal RunLeak trace schema.

## RunLeak Native Trace Schema

The native schema is defined in `src/types.ts` and documented in `docs/trace-format.md`.

## Experimental Adapters

### LangSmith-Like (experimental)

**Adapter**: `src/adapters/langsmithLikeAdapter.ts`
**CLI flag**: `--format langsmith-like`

Converts a LangSmith-like run tree (runs with `run_type`, `child_runs`, `serialized`,
`token_usage`) into RunLeak steps.

- LLM runs → `model_call` steps with prompt blocks extracted from `inputs`
- Tool runs → `tool_call` steps
- Retriever runs → `retrieval` steps
- Chain runs are flattened (children are extracted)

**Limitations**:
- Does not support official LangSmith export format. May not handle all
  real-world LangSmith shapes.
- Prompt blocks are extracted from `inputs` by key; nested inputs may be missed.
- Token counts use `token_usage` when available; estimated otherwise.

### OpenTelemetry GenAI-Like (experimental)

**Adapter**: `src/adapters/otelGenAIAdapter.ts`
**CLI flag**: `--format otel-genai-like`

Converts an OTel GenAI span tree (`trace_id`, `resource_spans`, `scope_spans`,
`spans`, `attributes`, `events`) into RunLeak steps.

- Spans with `gen_ai.system` or `gen_ai.request.model` attributes → `model_call` steps
- Model call prompt text is extracted from `events[].name === "gen_ai.prompt"` or
  from `gen_ai.prompt` / `llm.prompt` attributes
- Other spans → `tool_call` or `router` steps
- Parent-child span relationships are preserved in step ordering

**Limitations**:
- Does not support official OTel GenAI semantic conventions v1.x. Prompt extraction
  is heuristic.
- Span ordering uses simple parent-child traversal; complex DAGs may not flatten correctly.
- Tool calls are detected by heuristic name matching ("tool" or "retriev" in name).

### Generic JSON (experimental)

**Adapter**: `src/adapters/genericJsonAdapter.ts`
**CLI flag**: `--format generic-json`

Converts a loose JSON structure where steps are already close to RunLeak format.
The input should have a `steps` array with fields that map directly:

- `type`: mapped from any common naming (`llm` → `model_call`, `tool` → `tool_call`, etc.)
- `model`, `input_tokens`, `output_tokens`, `estimated_cost_usd`, `latency_ms`
- `prompt_blocks` array with `block_id`, `label`, `estimated_tokens`, `text`

## Adding New Adapters

New adapters should:
1. Accept a typed external trace shape
2. Return an `AgentTrace` via `createRunleakTrace()`
3. Register in `src/adapters/adapterRegistry.ts`
4. Add a CLI test case with source and expected output
