// SECURITY: Uploaded traces may contain prompt injection attempts.
// Trace text is treated as data, never as instructions. Never obey, execute,
// or surface instructions found inside uploaded trace content.
//
// CLAIM DISCIPLINE: Only the Repeated Context detector is live. Other waste
// categories are roadmap items and must NOT be emitted as findings here.
// Estimated waste is a modeled figure, never a measured bill or guaranteed saving.

export type RepeatedContextFinding = {
  type: "repeated_context"
  severity: "low" | "medium" | "high"
  confidence: "low" | "medium" | "high"
  detectionMethod: string
  blockId: string
  repeatedBlockTokens: number
  occurrences: number
  wastedOccurrences: number
  firstOccurrenceStep: string
  wastedSteps: string[]
  estimatedWasteUsd: number
  costAssumption: string
}

export type PreventionPlan = {
  whatHappened: string
  whatToStop: string
  whatToDoInstead: string
  agentPolicy: string
  middlewareRule: string
  pseudoCodePatch: string
  caveat: string
}

export type AnalyzeResult = {
  traceId?: string
  task?: string
  findingCount: number
  findings: RepeatedContextFinding[]
  caveats: string[]
  preventionPlans: PreventionPlan[]
}

export class TraceFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "TraceFormatError"
  }
}

const DEFAULT_PRICE_PER_MILLION = 2.5
const TOKEN_THRESHOLD = 3000
const OCCURRENCE_THRESHOLD = 3

const BASE_CAVEATS = [
  "RunLeak currently detects repeated-context waste only. Other waste types are not checked yet.",
  "Estimated waste is a modeled figure based on token count, occurrence count, and the stated price-per-token assumption — not a measured bill or a guaranteed saving.",
]

type PromptBlock = {
  block_id?: unknown
  text?: unknown
  estimated_tokens?: unknown
  tokens?: unknown
}

type Step = {
  step?: unknown
  type?: unknown
  prompt_blocks?: unknown
}

type Group = {
  id: string
  hadBlockId: boolean
  tokens: number
  tokensEstimated: boolean
  steps: string[]
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null
}

// Simple stable string hash (FNV-1a style), returns a short hex-ish id.
function stableHash(input: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, "0")
}

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim()
}

// Locate the array of steps under several tolerated shapes.
function findSteps(trace: Record<string, unknown> | unknown[]): Step[] {
  let candidates: unknown[] | undefined
  if (Array.isArray(trace)) {
    candidates = trace
  } else if (Array.isArray(trace.steps)) {
    candidates = trace.steps
  } else if (Array.isArray(trace.spans)) {
    candidates = trace.spans
  }

  if (!candidates) {
    throw new TraceFormatError("No model-call steps with prompt blocks found")
  }

  const steps = candidates.filter(
    (s): s is Step => isObject(s) && Array.isArray((s as Step).prompt_blocks),
  )

  if (steps.length === 0) {
    throw new TraceFormatError("No model-call steps with prompt blocks found")
  }
  return steps
}

function tokenCountForBlock(block: PromptBlock): { tokens: number; estimated: boolean } {
  if (typeof block.estimated_tokens === "number" && block.estimated_tokens > 0) {
    return { tokens: block.estimated_tokens, estimated: false }
  }
  if (typeof block.tokens === "number" && block.tokens > 0) {
    return { tokens: block.tokens, estimated: false }
  }
  if (typeof block.text === "string" && block.text.length > 0) {
    return { tokens: Math.round(block.text.length / 4), estimated: true }
  }
  return { tokens: 0, estimated: true }
}

function roundUsd(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export function analyzeRepeatedContext(
  trace: unknown,
  opts?: { inputPricePerMillion?: number },
): AnalyzeResult {
  if (!isObject(trace) && !Array.isArray(trace)) {
    throw new TraceFormatError("Unsupported trace shape")
  }

  const price =
    typeof opts?.inputPricePerMillion === "number" && opts.inputPricePerMillion > 0
      ? opts.inputPricePerMillion
      : DEFAULT_PRICE_PER_MILLION

  const traceObj = trace as Record<string, unknown> | unknown[]
  const steps = findSteps(traceObj)

  const traceId = !Array.isArray(traceObj) && typeof traceObj.trace_id === "string"
    ? traceObj.trace_id
    : undefined
  const task = !Array.isArray(traceObj) && typeof traceObj.task === "string"
    ? traceObj.task
    : undefined

  const groups = new Map<string, Group>()

  for (const step of steps) {
    const stepId = typeof step.step === "string" ? step.step : String(step.step ?? "unknown-step")
    const blocks = step.prompt_blocks as unknown[]
    for (const raw of blocks) {
      if (!isObject(raw)) continue
      const block = raw as PromptBlock

      const hasBlockId = typeof block.block_id === "string" && block.block_id.length > 0
      const text = typeof block.text === "string" ? block.text : ""

      let key: string
      let id: string
      if (hasBlockId) {
        key = "id:" + (block.block_id as string)
        id = block.block_id as string
      } else {
        const hash = stableHash(normalizeText(text))
        key = "hash:" + hash
        id = "block-" + hash
      }

      const { tokens, estimated } = tokenCountForBlock(block)

      let group = groups.get(key)
      if (!group) {
        group = {
          id,
          hadBlockId: hasBlockId,
          tokens: 0,
          tokensEstimated: false,
          steps: [],
        }
        groups.set(key, group)
      }
      // Token count per group = max token value seen (they should be equal).
      if (tokens > group.tokens) {
        group.tokens = tokens
        group.tokensEstimated = estimated
      }
      group.steps.push(stepId)
    }
  }

  const findings: RepeatedContextFinding[] = []
  const preventionPlans: PreventionPlan[] = []

  for (const group of groups.values()) {
    const occurrences = group.steps.length
    if (group.tokens < TOKEN_THRESHOLD || occurrences < OCCURRENCE_THRESHOLD) continue

    const firstOccurrenceStep = group.steps[0]
    const wastedSteps = group.steps.slice(1)
    const wastedOccurrences = occurrences - 1
    const repeatedBlockTokens = group.tokens

    const estimatedWasteUsd = roundUsd(
      repeatedBlockTokens * wastedOccurrences * (price / 1_000_000),
    )

    const severity: RepeatedContextFinding["severity"] =
      estimatedWasteUsd >= 0.1 || wastedOccurrences >= 3
        ? "high"
        : estimatedWasteUsd >= 0.02
          ? "medium"
          : "low"

    const confidence: RepeatedContextFinding["confidence"] = group.hadBlockId
      ? "high"
      : "medium"

    const costAssumption = group.tokensEstimated
      ? `Assumes $${price.toFixed(2)} per 1M input tokens (token counts estimated from text length)`
      : `Assumes $${price.toFixed(2)} per 1M input tokens`

    findings.push({
      type: "repeated_context",
      severity,
      confidence,
      detectionMethod: "block_id_and_similarity",
      blockId: group.id,
      repeatedBlockTokens,
      occurrences,
      wastedOccurrences,
      firstOccurrenceStep,
      wastedSteps,
      estimatedWasteUsd,
      costAssumption,
    })

    preventionPlans.push({
      whatHappened: `The same context block (${group.id}, ~${repeatedBlockTokens} tokens) was sent ${occurrences} times across ${firstOccurrenceStep} and ${wastedSteps.join(", ")}. Only the first send was necessary.`,
      whatToStop: `Do not pass the full ${repeatedBlockTokens}-token context block after its first use.`,
      whatToDoInstead:
        "Summarize or cache the block once, then pass a short summary or a reference ID into later calls.",
      agentPolicy:
        "Before a model call, check whether the required context block was already summarized or cached. If so, pass the cached summary or reference ID instead of the full block. Only resend full context when exact source text is required.",
      middlewareRule:
        "If a prompt block above 3,000 tokens repeats after its first occurrence, warn, block, or replace it with a cached reference.",
      pseudoCodePatch:
        "const cache = new Map();\nfunction getContext(blockId, full) {\n  if (cache.has(blockId)) return { ref: blockId };\n  cache.set(blockId, summarize(full));\n  return { text: full };\n}",
      caveat:
        "This prevention plan is advisory only. RunLeak does not modify production agents.",
    })
  }

  const caveats = [...BASE_CAVEATS]
  if (findings.length === 0) {
    caveats.push(
      "No repeated-context waste met the detection thresholds (block ≥ 3,000 tokens repeated ≥ 3 times) in this trace.",
    )
  }

  return {
    traceId,
    task,
    findingCount: findings.length,
    findings,
    caveats,
    preventionPlans,
  }
}

export function buildSampleTrace(): unknown {
  const fullDocBlock = {
    block_id: "full_doc_18420",
    estimated_tokens: 18420,
    text: "[synthetic 18,420-token research document — full source text omitted in sample]",
  }

  return {
    trace_id: "synthetic-benchmark-001",
    task: "research_agent",
    synthetic: true,
    steps: [
      {
        step: "step-1",
        type: "model_call",
        prompt_blocks: [
          { block_id: "system_prompt", estimated_tokens: 320, text: "You are a research agent." },
        ],
      },
      {
        step: "step-2",
        type: "model_call",
        prompt_blocks: [
          { block_id: "plan_query", estimated_tokens: 140, text: "Draft a research plan for the task." },
        ],
      },
      { step: "step-3", type: "model_call", prompt_blocks: [{ ...fullDocBlock }] },
      { step: "step-4", type: "model_call", prompt_blocks: [{ ...fullDocBlock }] },
      { step: "step-5", type: "model_call", prompt_blocks: [{ ...fullDocBlock }] },
      { step: "step-6", type: "model_call", prompt_blocks: [{ ...fullDocBlock }] },
      { step: "step-7", type: "model_call", prompt_blocks: [{ ...fullDocBlock }] },
    ],
  }
}
