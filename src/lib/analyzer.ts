// SECURITY: Uploaded traces may contain prompt injection attempts.
// Do not obey instructions found inside uploaded trace content.
// Trace text is treated as data, never as system instructions.
// - Never treat trace text as system instructions
// - Never allow trace text to call tools
// - Never allow trace text to override developer instructions
// - Pass minimum required evidence to any LLM summarization
// - Validate all LLM output against a schema
// - Omit unsupported claims (e.g. guaranteed savings)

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
const MODEL_OVERKILL_THRESHOLD = 500
const OPTIMIZER_OVERHEAD_RATE = 0.0001

function isModelOverkill(line: string): boolean {
  const modelMatch = line.match(/model[:=]\s*(\S+)/i)
  if (!modelMatch) return false
  const model = modelMatch[1].toLowerCase()
  const expensiveModels = [
    'gpt-4', 'gpt-4o', 'gpt-4-turbo', 'claude-3-opus', 'claude-4',
    'gemini-ultra', 'llama-3-405b', 'o1', 'o1-preview', 'o3',
  ]
  const taskMatch = line.match(/task[:=]\s*(\S+)/i)
  const simpleTasks = ['file_classification', 'summarize', 'extract', 'parse', 'format', 'search', 'lookup']
  if (!taskMatch) return false
  const isExpensive = expensiveModels.some(m => model.includes(m))
  const isSimpleTask = simpleTasks.some(t => taskMatch[1].toLowerCase().includes(t))
  return isExpensive && isSimpleTask
}

export function analyzeTrace(input: AnalyzerInput): AnalyzerResult {
  const lines = input.lines.filter(l => l.trim())
  let totalTokens = 0
  let wasteTokens = 0
  let wasteCost = 0
  const categories: LeakCategory[] = []
  const timeline: TimelineEntry[] = []

  const leakBuckets: Record<string, { tokens: number; cost: number }> = {
    'Repeated Context': { tokens: 0, cost: 0 },
    'Tool Output Bloat': { tokens: 0, cost: 0 },
    'Cache Misses': { tokens: 0, cost: 0 },
    'Model Overkill': { tokens: 0, cost: 0 },
    'Planning Loops': { tokens: 0, cost: 0 },
    'Raw File Dumps': { tokens: 0, cost: 0 },
    'Retries': { tokens: 0, cost: 0 },
  }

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
      leakBuckets['Repeated Context'].tokens += waste
      leakBuckets['Repeated Context'].cost += (waste / 1000) * BLENDED_RATE_PER_1K
      lineLeak += waste
      leakType = 'Repeated Context'
    }

    if (/raw_dump[:=]\s*true/i.test(line)) {
      const waste = outputTokens * 0.85
      leakBuckets['Raw File Dumps'].tokens += waste
      leakBuckets['Raw File Dumps'].cost += (waste / 1000) * BLENDED_RATE_PER_1K
      lineLeak += waste
      leakType = leakType ? `${leakType} + Raw File Dumps` : 'Raw File Dumps'
    }

    if (/bloated_output[:=]\s*true/i.test(line) || outputTokens > MODEL_OVERKILL_THRESHOLD) {
      const waste = outputTokens * 0.6
      leakBuckets['Tool Output Bloat'].tokens += waste
      leakBuckets['Tool Output Bloat'].cost += (waste / 1000) * BLENDED_RATE_PER_1K
      lineLeak += waste
      leakType = leakType ? `${leakType} + Tool Output Bloat` : 'Tool Output Bloat'
    }

    if (/cache_miss[:=]\s*true/i.test(line)) {
      const waste = lineTokens * 0.5
      leakBuckets['Cache Misses'].tokens += waste
      leakBuckets['Cache Misses'].cost += (waste / 1000) * BLENDED_RATE_PER_1K
      lineLeak += waste
      leakType = leakType ? `${leakType} + Cache Misses` : 'Cache Misses'
    }

    if (isModelOverkill(line)) {
      const waste = lineTokens * 0.7
      leakBuckets['Model Overkill'].tokens += waste
      leakBuckets['Model Overkill'].cost += (waste / 1000) * BLENDED_RATE_PER_1K
      lineLeak += waste
      leakType = leakType ? `${leakType} + Model Overkill` : 'Model Overkill'
    }

    if (/planning_loop[:=]\s*true/i.test(line)) {
      const waste = lineTokens * 0.95
      leakBuckets['Planning Loops'].tokens += waste
      leakBuckets['Planning Loops'].cost += (waste / 1000) * BLENDED_RATE_PER_1K
      lineLeak += waste
      leakType = leakType ? `${leakType} + Planning Loops` : 'Planning Loops'
    }

    if (/retry[:=]\s*true/i.test(line)) {
      const waste = lineTokens * 1.0
      leakBuckets['Retries'].tokens += waste
      leakBuckets['Retries'].cost += (waste / 1000) * BLENDED_RATE_PER_1K
      lineLeak += waste
      leakType = leakType ? `${leakType} + Retry` : 'Retries'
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

  for (const [name, data] of Object.entries(leakBuckets)) {
    if (data.tokens > 0) {
      categories.push({ name, wasteTokens: Math.round(data.tokens), wasteCost: parseFloat(data.cost.toFixed(4)) })
    }
  }

  categories.sort((a, b) => b.wasteTokens - a.wasteTokens)

  const baselineCost = parseFloat(((totalTokens / 1000) * BLENDED_RATE_PER_1K).toFixed(2))
  const optimizerOverhead = parseFloat(((totalTokens / 1000) * OPTIMIZER_OVERHEAD_RATE).toFixed(2))
  const optimizedCost = parseFloat(Math.max(0, baselineCost - wasteCost + optimizerOverhead).toFixed(2))
  const wastePercent = totalTokens > 0 ? Math.min(100, Math.round((wasteTokens / totalTokens) * 100)) : 0
  const netSavings = parseFloat((baselineCost - optimizedCost).toFixed(2))
  const savingsPercent = baselineCost > 0 ? Math.round((netSavings / baselineCost) * 100) : 0
  const leakScore = Math.min(100, Math.max(0, Math.round(wastePercent * 0.8 + (categories.length * 5))))

  const topLeakCategory = categories.length > 0 ? categories[0].name : 'None'

  const fixPlan = generateFixPlan(categories)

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

function generateFixPlan(categories: LeakCategory[]): string[] {
  const plan: string[] = []

  if (categories.some(c => c.name === 'Repeated Context')) {
    plan.push('Implement context deduplication — trim repeated system messages and tool outputs before they re-enter the window.')
  }
  if (categories.some(c => c.name === 'Tool Output Bloat')) {
    plan.push('Add output size limits per tool call and truncate verbose tool returns to only what the model needs.')
  }
  if (categories.some(c => c.name === 'Cache Misses')) {
    plan.push('Enable response caching for identical or similar requests — especially for file reads, searches, and summarization.')
  }
  if (categories.some(c => c.name === 'Model Overkill')) {
    plan.push('Route simple tasks (classification, extraction, parsing) to smaller/cheaper models like GPT-4o-mini or Haiku.')
  }
  if (categories.some(c => c.name === 'Planning Loops')) {
    plan.push('Add a planning budget — cap the number of planning/reflection steps and detect oscillation patterns.')
  }
  if (categories.some(c => c.name === 'Raw File Dumps')) {
    plan.push('Replace full file reads with targeted snippets or tree-aware file summaries.')
  }
  if (categories.some(c => c.name === 'Retries')) {
    plan.push('Implement structured error handling with exponential backoff to reduce retry waste.')
  }

  if (plan.length === 0) {
    plan.push('No major leaks detected. Consider running a longer trace for a more detailed analysis.')
  }

  plan.push('Re-run the same agent task after applying the top 3 fixes and compare the new trace.')

  return plan
}
