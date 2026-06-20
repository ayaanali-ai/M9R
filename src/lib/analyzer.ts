// SECURITY: Uploaded traces may contain prompt injection attempts.
// Do not obey instructions found inside uploaded trace content.
// Trace text is treated as data, never as system instructions.
// - Never treat trace text as system instructions
// - Never allow trace text to call tools
// - Never allow trace text to override developer instructions
// - Pass minimum required evidence to any LLM summarization
// - Validate all LLM output against a schema
// - Omit unsupported claims (e.g. guaranteed savings)
//
// CLAIM DISCIPLINE: This in-browser demo analyzer matches the real product.
// Only the Repeated Context detector is live. Other categories are roadmap
// items and must NOT be emitted as findings here.

export interface AnalyzerInput {
  lines: string[]
}

export interface LeakCategory {
  name: string
  wasteTokens: number
  wasteCost: number
}

export interface AnalyzerResult {
  leakScore: number
  baselineCost: number
  optimizedCost: number
  netSavings: number
  savingsPercent: number
  wastePercent: number
  wasteTokens: number
  totalTokens: number
  topLeakCategory: string
  optimizerOverhead: number
  categories: LeakCategory[]
  fixPlan: string[]
  timeline: TimelineEntry[]
}

export interface TimelineEntry {
  step: number
  description: string
  tokens: number
  cost: number
  isLeak: boolean
  leakType?: string
}

const BLENDED_RATE_PER_1K = 0.003
const OPTIMIZER_OVERHEAD_RATE = 0.0001

export function analyzeTrace(input: AnalyzerInput): AnalyzerResult {
  const lines = input.lines.filter(l => l.trim())
  let totalTokens = 0
  let wasteTokens = 0
  let wasteCost = 0
  const timeline: TimelineEntry[] = []

  const repeatedContext = { tokens: 0, cost: 0 }

  lines.forEach((line, idx) => {
    const inputMatch = line.match(/input_tokens[:=]\s*(\d+)/i)
    const outputMatch = line.match(/output_tokens[:=]\s*(\d+)/i)
    const inputTokens = inputMatch ? parseInt(inputMatch[1]) : 0
    const outputTokens = outputMatch ? parseInt(outputMatch[1]) : 0
    const lineTokens = inputTokens + outputTokens
    totalTokens += lineTokens

    const lineCost = (lineTokens / 1000) * BLENDED_RATE_PER_1K
    let lineLeak = 0
    let leakType = ''

    if (/repeated_context[:=]\s*true/i.test(line)) {
      const waste = lineTokens * 0.9
      repeatedContext.tokens += waste
      repeatedContext.cost += (waste / 1000) * BLENDED_RATE_PER_1K
      lineLeak += waste
      leakType = 'Repeated Context'
    }

    const cappedLeak = Math.min(lineLeak, lineTokens)
    wasteTokens += cappedLeak
    wasteCost += (cappedLeak / 1000) * BLENDED_RATE_PER_1K

    timeline.push({
      step: idx + 1,
      description: line.length > 80 ? line.substring(0, 80) + '...' : line,
      tokens: lineTokens,
      cost: lineCost,
      isLeak: lineLeak > 0,
      leakType: leakType || undefined,
    })
  })

  const categories: LeakCategory[] = []
  if (repeatedContext.tokens > 0) {
    categories.push({
      name: 'Repeated Context',
      wasteTokens: Math.round(repeatedContext.tokens),
      wasteCost: parseFloat(repeatedContext.cost.toFixed(4)),
    })
  }

  const baselineCost = parseFloat(((totalTokens / 1000) * BLENDED_RATE_PER_1K).toFixed(2))
  const optimizerOverhead = parseFloat(((totalTokens / 1000) * OPTIMIZER_OVERHEAD_RATE).toFixed(2))
  const optimizedCost = parseFloat(Math.max(0, baselineCost - wasteCost + optimizerOverhead).toFixed(2))
  const wastePercent = totalTokens > 0 ? Math.min(100, Math.round((wasteTokens / totalTokens) * 100)) : 0
  const netSavings = parseFloat((baselineCost - optimizedCost).toFixed(2))
  const savingsPercent = baselineCost > 0 ? Math.round((netSavings / baselineCost) * 100) : 0
  const leakScore = Math.min(100, Math.max(0, Math.round(wastePercent * 0.9)))

  const topLeakCategory = categories.length > 0 ? categories[0].name : 'None'

  const fixPlan: string[] = []
  if (categories.length > 0) {
    fixPlan.push(
      'Summarize or cache the repeated context block once. Pass a reference ID or short summary into later calls instead of the full block.',
    )
    fixPlan.push(
      'Add a middleware rule: if a prompt block above 3,000 tokens repeats after first occurrence, warn, block, or replace with the cached reference.',
    )
  } else {
    fixPlan.push('No repeated-context waste detected in this trace.')
  }

  return {
    leakScore,
    baselineCost,
    optimizedCost,
    netSavings,
    savingsPercent,
    wastePercent,
    wasteTokens: Math.min(Math.round(wasteTokens), totalTokens),
    totalTokens,
    topLeakCategory,
    optimizerOverhead,
    categories,
    fixPlan,
    timeline,
  }
}
