import type { AgentTrace, PromptBlock, RepeatedContextFinding, TraceStep, CostAssumptions } from "../types.js";
import { cosineSimilarity } from "../utils/similarity.js";
import { normalizeText } from "../utils/normalizeText.js";
import { getModelPrice } from "../costEngine.js";

export interface RepeatedContextConfig {
  minOccurrences: number;
  minBlockTokens: number;
  minWasteCost: number;
  similarityThreshold: number;
}

const DEFAULT_CONFIG: RepeatedContextConfig = {
  minOccurrences: 3,
  minBlockTokens: 3000,
  minWasteCost: 0.05,
  similarityThreshold: 0.85,
};

export function detectRepeatedContext(
  trace: AgentTrace,
  config: RepeatedContextConfig = DEFAULT_CONFIG,
): RepeatedContextFinding[] {
  const findings: RepeatedContextFinding[] = [];

  const modelCallSteps = trace.steps.filter((s) => s.type === "model_call");

  const allBlocks: BlockOccurrence[] = modelCallSteps
    .filter((s) => s.prompt_blocks)
    .flatMap((s) => s.prompt_blocks!.map((b) => ({ block: b, step: s })));

  const skippedRequired = allBlocks.filter(
    (o) => o.block.required === true,
  );

  const candidateBlocks = allBlocks.filter(
    (o) => o.block.required !== true,
  );

  const textGroups = groupByTextSimilarity(candidateBlocks, config.similarityThreshold);

  for (const group of textGroups) {
    if (group.length < config.minOccurrences) continue;

    const blockTokens = group[0].block.estimated_tokens;
    if (blockTokens < config.minBlockTokens) continue;

    const firstOccurrence = group[0];
    const laterOccurrences = group.slice(1);

    const wasteTokens = blockTokens * laterOccurrences.length;
    const wasteModel = firstOccurrence.step.model || "gpt-4o";
    const wasteCost = (wasteTokens / 1_000_000) * getModelPrice(wasteModel).input_price_per_million;

    if (wasteCost < config.minWasteCost) continue;

    const blockIds = [...new Set(group.map((o) => o.block.block_id))];
    const hasBlockId = blockIds.some((id) => id && id.length > 0);
    const allSameBlockId = hasBlockId && blockIds.length === 1;
    const blockIdFirst = group[0].block.block_id && group[0].block.block_id.length > 0 ? group[0].block.block_id : "text_match_group";

    const simScore = computeGroupSimilarity(group);

    let detectionMethod: "block_id" | "text_similarity" | "block_id_and_similarity";
    if (allSameBlockId && blockIds[0] !== "text_match_group") {
      if (simScore >= config.similarityThreshold) {
        detectionMethod = "block_id_and_similarity";
      } else {
        detectionMethod = "block_id";
      }
    } else {
      detectionMethod = "text_similarity";
    }

    if (detectionMethod === "block_id" && simScore < config.similarityThreshold) {
      continue;
    }

    const price = getModelPrice(wasteModel);
    const costAssumptions: CostAssumptions = {
      model: wasteModel,
      input_price_per_million: price.input_price_per_million,
      output_price_per_million: price.output_price_per_million,
      block_token_count: blockTokens,
      repetitions_after_first: laterOccurrences.length,
      waste_tokens: wasteTokens,
      estimated_waste_usd: wasteCost,
      note: `Waste calculated as ${blockTokens} tokens × ${laterOccurrences.length} repetitions after first occurrence at ${price.input_price_per_million}/M input tokens. First occurrence (${firstOccurrence.step.id}) excluded. Output tokens not counted because waste is on the input side.`,
    };

    const affectedStepIds = group.map((o) => o.step.id);
    const wastedStepIds = laterOccurrences.map((o) => o.step.id);
    const blockLabel = group[0].block.label;

    const evidenceLines: string[] = [];
    evidenceLines.push(
      `Detection method: ${detectionMethod}. ` +
      `The "${blockLabel}" block (${blockTokens.toLocaleString()} tokens) appears across ${group.length} model calls.`,
    );

    if (detectionMethod === "text_similarity") {
      evidenceLines.push(
        `Block ID was not available or unreliable. Detection relied on normalized text similarity (score: ${(simScore * 100).toFixed(0)}%).`,
      );
    } else if (detectionMethod === "block_id_and_similarity") {
      evidenceLines.push(
        `Block ID matched (${blockIds[0]}) and text similarity confirmed (${(simScore * 100).toFixed(0)}%).`,
      );
    } else {
      evidenceLines.push(
        `Block ID matched (${blockIds[0]}) but text similarity was below threshold (${(simScore * 100).toFixed(0)}%).`,
      );
    }

    evidenceLines.push(
      `Block was reused ${laterOccurrences.length} time${laterOccurrences.length > 1 ? "s" : ""} after first occurrence (${firstOccurrence.step.id}).`,
    );

    const severity: "critical" | "high" | "medium" | "low" =
      wasteCost > 0.3 ? "critical" : wasteCost > 0.1 ? "high" : "medium";

    const confidence: "high" | "medium" | "low" =
      detectionMethod === "block_id_and_similarity"
        ? "high"
        : detectionMethod === "block_id"
          ? "medium"
          : simScore >= 0.95
            ? "high"
            : "medium";

    const finding: RepeatedContextFinding = {
      leak_type: "repeated_context",
      severity,
      detection_method: detectionMethod,
      affected_steps: affectedStepIds,
      wasted_occurrence_steps: wastedStepIds,
      evidence: evidenceLines.join(" "),
      similarity: Math.round(simScore * 100),
      block_id: blockIdFirst,
      block_estimated_tokens: blockTokens,
      occurrences: group.length,
      repeated_block_estimated_tokens: blockTokens,
      repeated_occurrences: laterOccurrences.length,
      first_occurrence_step: firstOccurrence.step.id,
      estimated_waste_usd: wasteCost,
      cost_assumptions: costAssumptions,
      confidence,
      explanation:
        `The "${blockLabel}" block ` +
        `(${blockTokens.toLocaleString()} tokens) was included in the model context ` +
        `${group.length} times but only needed once. After the first use in ` +
        `${firstOccurrence.step.id}, the remaining ${laterOccurrences.length} ` +
        `occurrence${laterOccurrences.length > 1 ? "s" : ""} ` +
        `(${wastedStepIds.join(", ")}) passed the same content again, ` +
        `generating an estimated ${formatCost(wasteCost)} in waste. ` +
        `This represents approximately ` +
        `${trace.estimated_total_cost_usd > 0 ? Math.round((wasteCost / trace.estimated_total_cost_usd) * 100) : 0}% ` +
        `of the total run cost.`,
      recommended_fix:
        `Cache the content of "${blockLabel}" after ${firstOccurrence.step.id}. ` +
        `Pass a reference ID or cached summary into later steps ` +
        `(${wastedStepIds.join(", ")}) instead of the full block.`,
    };

    findings.push(finding);
  }

  return findings;
}

interface BlockOccurrence {
  block: PromptBlock;
  step: TraceStep;
}

function groupByTextSimilarity(
  blocks: BlockOccurrence[],
  threshold: number,
): BlockOccurrence[][] {
  const groups: BlockOccurrence[][] = [];
  const assigned = new Set<number>();

  const blockIdGroups = new Map<string, number[]>();
  for (let i = 0; i < blocks.length; i++) {
    const bid = blocks[i].block.block_id;
    if (bid && bid.length > 0) {
      if (!blockIdGroups.has(bid)) blockIdGroups.set(bid, []);
      blockIdGroups.get(bid)!.push(i);
    }
  }

  for (const [, indices] of blockIdGroups.entries()) {
    if (indices.length < 2) continue;
    const memberBlocks = indices.map((i) => blocks[i]);
    const sim = computeGroupSimilarityRaw(memberBlocks);
    if (sim >= threshold) {
      groups.push(memberBlocks);
      for (const idx of indices) assigned.add(idx);
    }
  }

  const unassigned = blocks
    .map((b, i) => ({ block: b, index: i }))
    .filter((item) => !assigned.has(item.index));

  for (let i = 0; i < unassigned.length; i++) {
    if (assigned.has(unassigned[i].index)) continue;
    const group: BlockOccurrence[] = [unassigned[i].block];
    assigned.add(unassigned[i].index);

    for (let j = i + 1; j < unassigned.length; j++) {
      if (assigned.has(unassigned[j].index)) continue;
      const firstText = unassigned[i].block.block.text;
      const secondText = unassigned[j].block.block.text;
      const sim = cosineSimilarity(firstText, secondText);
      if (sim >= threshold) {
        group.push(unassigned[j].block);
        assigned.add(unassigned[j].index);
      }
    }

    if (group.length >= 2) {
      groups.push(group);
    } else {
      assigned.delete(unassigned[i].index);
    }
  }

  return groups;
}

function computeGroupSimilarity(group: BlockOccurrence[]): number {
  return computeGroupSimilarityRaw(group);
}

function computeGroupSimilarityRaw(group: BlockOccurrence[]): number {
  if (group.length < 2) return 1;
  let totalSim = 0;
  let pairs = 0;
  for (let i = 0; i < group.length; i++) {
    for (let j = i + 1; j < group.length; j++) {
      totalSim += cosineSimilarity(group[i].block.text, group[j].block.text);
      pairs++;
    }
  }
  return pairs > 0 ? totalSim / pairs : 1;
}

function formatCost(v: number): string {
  return `$${v.toFixed(2)}`;
}
