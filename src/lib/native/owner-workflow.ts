import type { Task } from "./inbox-core";

export interface OwnerWorkflow {
  id: string;
  requestId: string;
  /** Stable retry fingerprint retained when old settled workflow bodies are compacted. */
  requestFingerprint?: string;
  archived?: boolean;
  scope: string;
  goal: string;
  lead: string;
  execution?: "parallel" | "ordered";
  branches: { taskId: string; agent: string }[];
  /** Durable work graph. `branches` remains the legacy/root assignment view. */
  steps?: OwnerWorkflowStep[];
  state: "collecting" | "synthesizing" | "complete" | "incomplete" | "canceled";
  createdAt: string;
  synthesisClaim?: string;
  answer?: string;
  finishedAt?: string;
  offered: Record<string, string[]>;
  reviewed: Record<string, "complete" | "gap">;
  acknowledged?: Record<string, string[]>;
}

export interface OwnerWorkflowStep {
  /** Stable assignment identity; currently the durable task ID. */
  stepId: string;
  taskId: string;
  agent: string;
  /** A step is ready only after each dependency has a completed evidence receipt. */
  dependsOn: string[];
  /** Filled from exact broker resource claims as work touches shared surfaces. */
  resourceKeys: string[];
  kind: "owner-assignment" | "peer-handoff";
}

/** branches is only a derived view of the one authoritative step graph (steps); never write it independently. */
export function syncOwnerWorkflowBranches(workflow: OwnerWorkflow): void {
  workflow.steps ??= ownerWorkflowSteps(workflow);
  workflow.branches = workflow.steps.map(({ taskId, agent }) => ({ taskId, agent }));
}

/** Only a deliberate assignment (m9r_send, delegate, surface-handoff) may become/replace a workflow step; replies and status notes never do. */
export function isExplicitWorkflowHandoff(task: Pick<Task, "origin" | "a2a" | "replyToTaskId">): boolean {
  if (task.origin !== "agent_initiated" || task.replyToTaskId) return false;
  return !task.a2a || task.a2a.kind === "delegate" || task.a2a.kind === "surface-handoff";
}

export function ownerWorkflowSteps(workflow: OwnerWorkflow): OwnerWorkflowStep[] {
  if (workflow.steps?.length) return workflow.steps;
  let previous: string | undefined;
  return workflow.branches.map((branch) => {
    const step: OwnerWorkflowStep = {
      stepId: branch.taskId,
      taskId: branch.taskId,
      agent: branch.agent,
      dependsOn: workflow.execution === "ordered" && previous ? [previous] : [],
      resourceKeys: [],
      kind: "owner-assignment",
    };
    previous = branch.taskId;
    return step;
  });
}

/** Blank out leading "@a @b," addressing so it neither counts as a mention order nor as text between agents. */
function withoutLeadingMentions(text: string): string {
  return text.replace(/^\s*(?:@[\w.-]+[\s,;:]*)+/, (lead) => " ".repeat(lead.length));
}

function agentPositions(clauses: string, agents: readonly string[]): { agent: string; index: number }[] {
  return agents.map((agent) => {
    const normalized = agent.replace(/^@/, "").trim().toLowerCase();
    const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = escaped ? new RegExp(`(?:^|[^\\w])@?${escaped}(?=$|[^\\w])`).exec(clauses) : null;
    const tokenOffset = match?.[0].toLowerCase().lastIndexOf(normalized) ?? -1;
    return match && tokenOffset >= 0 ? { agent: normalized, index: match.index + tokenOffset } : undefined;
  }).filter((entry): entry is { agent: string; index: number } => Boolean(entry)).sort((a, b) => a.index - b.index);
}

/**
 * Run order for an ordered workflow. First mention wins by default, but explicit cues override it:
 * "OpenCode should go after Codex", "after Codex finishes, OpenCode ...", "Codex goes before OpenCode".
 * Leading "@a @b," addressing never decides the order.
 */
export function orderOwnerWorkflowAgents(text: string, agents: readonly string[]): string[] {
  const clauses = withoutLeadingMentions(text.replace(/[’]/g, "'").toLowerCase());
  const unique = [...new Set(agents)];
  const names = unique.map((agent) => agent.replace(/^@/, "").toLowerCase());
  const positions = new Map(agentPositions(clauses, unique).map((entry) => [entry.agent, entry.index]));
  let order = [...names].sort((a, b) => (positions.get(a) ?? Infinity) - (positions.get(b) ?? Infinity));
  const constraints: Array<[before: string, after: string]> = [];
  const token = "@?([\\w.-]+)";
  for (const m of clauses.matchAll(new RegExp(`${token}\\s+(?:should\\s+|will\\s+|must\\s+)?(?:go|goes|run|runs|start|starts|work|works|act|acts|do|does)?\\s*(?:only\\s+)?after\\s+@?([\\w.-]+)`, "g"))) constraints.push([m[2]!, m[1]!]);
  for (const m of clauses.matchAll(new RegExp(`${token}\\s+(?:should\\s+)?(?:go|goes|run|runs|start|starts|work|works)?\\s*before\\s+@?([\\w.-]+)`, "g"))) constraints.push([m[1]!, m[2]!]);
  for (const m of clauses.matchAll(new RegExp(`\\bafter\\s+@?([\\w.-]+)(?:\\s+(?:finishes|is done|completes|has finished))?\\s*[,;:]\\s*@?([\\w.-]+)`, "g"))) constraints.push([m[1]!, m[2]!]);
  for (let pass = 0; pass < names.length * names.length; pass++) {
    let moved = false;
    for (const [before, after] of constraints) {
      const b = order.indexOf(before), a = order.indexOf(after);
      if (b === -1 || a === -1 || b === a || b < a) continue;
      order = order.filter((name) => name !== after);
      order.splice(order.indexOf(before) + 1, 0, after);
      moved = true;
    }
    if (!moved) break;
  }
  return order.map((name) => unique.find((agent) => agent.replace(/^@/, "").toLowerCase() === name)!);
}

/**
 * An explicit turn sequence that names an agent again ("Codex ... Then Claude ... Then Codex ..."): the agent names in order of
 * appearance, consecutive repeats collapsed. Returns undefined unless the sequence repeats an agent AND is joined by ordering words,
 * so ordinary prose that merely mentions a teammate twice keeps the one-step-per-agent behavior.
 */
export function sequenceOwnerWorkflowAgents(text: string, agents: readonly string[]): string[] | undefined {
  const clauses = withoutLeadingMentions(text.replace(/[’]/g, "'").toLowerCase());
  const unique = [...new Set(agents.map((agent) => agent.replace(/^@/, "").toLowerCase()))];
  if (unique.length < 2 || !/\b(?:then|next|finally|afterwards|after that)\b/.test(clauses)) return undefined;
  const hits: Array<{ agent: string; index: number }> = [];
  for (const agent of unique) {
    const pattern = new RegExp(`(?:^|[^\\w])@?${agent.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\w])`, "g");
    for (const match of clauses.matchAll(pattern)) hits.push({ agent, index: match.index + match[0].toLowerCase().lastIndexOf(agent) });
  }
  hits.sort((a, b) => a.index - b.index);
  const sequence: string[] = [];
  for (const hit of hits) if (sequence.at(-1) !== hit.agent) sequence.push(hit.agent);
  return sequence.length > unique.length && unique.every((agent) => sequence.includes(agent)) ? sequence : undefined;
}

/** Infer collaboration from shared resources, dependencies, and agent assignments, not recipient count. */
export function ownerWorkflowExecution(text: string, agents: readonly string[] = []): OwnerWorkflow["execution"] {
  const clauses = withoutLeadingMentions(text.replace(/[’]/g, "'").toLowerCase());
  if (/\b(?:answer|reply|report|work) separately\b|\b(?:do not|don't|without) (?:collaborate|coordinate|consult|contact|share with)\b/.test(clauses)) return undefined;
  // A later rendezvous within simultaneous work isn't a dependency on a finished turn.
  if (clauses.includes("work at the same time") && !clauses.includes("not work at the same time")) return "parallel";
  const mentions = agentPositions(clauses, agents);
  const betweenAgents = mentions.length > 1 ? clauses.slice(mentions[0]!.index, mentions[1]!.index) : "";
  const hasAction = /\b(?:calculate|compute|open|launch|read|write|edit|append|type|update|add|change|fill|review|solve|research|investigate|verify|check|create|prepare|save|send|hand off|pass|share)\b/.test(clauses);
  const dependency = /\b(?:after|once|when|before|until|then|next|following|wait for|take turns|one at a time|in turn|hand off|hand over|pass (?:it|that|the result) to|tell)\b/;
  if (/\b(?:take turns|one at a time|in turn|wait (?:for|until)|after [^.!?;]{1,120}\b(?:finishes|completes|tells you|is done)|once [^.!?;]{1,120}\b(?:finishes|completes|is done))\b/.test(clauses)
    || (mentions.length > 1 && hasAction && dependency.test(betweenAgents))
    // Plain ordering cues need no action verb: "OpenCode should go after Codex", "Codex first, then OpenCode".
    || (mentions.length > 1 && /\b(?:go|goes|run|runs|start|starts|work|works|act|acts)\s+(?:only\s+)?(?:after|before)\b|\bafter\s+@?[\w.-]+\s*(?:finishes|is done|completes)?\s*[,;:]/.test(clauses))
    // "Codex do X and OpenCode do Y with the result": the second agent consumes the first's output.
    || (mentions.length > 1 && /\bwith\s+(?:the|its|their|that|this)\s+(?:result|output|findings|answer|number|value)s?\b/.test(clauses))
    || /\b(?:the same|a shared|the shared)\s+(?:open\s+)?(?:note|document|file|sheet|window|tab|canvas|editor|presentation|spreadsheet|workspace|report|plan|diagram|deck)\b/.test(clauses)
      && /\b(?:write|edit|append|type|update|add|change|fill|review|save|present)\b/.test(clauses)) return "ordered";
  if (/\b(?:work|research|investigate|build|write|prepare|review|solve) together\b|\b(?:collaborate|coordinate) (?:with|on|to)\b|\b(?:combine|reconcile|merge) (?:your|the|both) (?:findings|results|reports|answers|work)\b|\bshared (?:task|demo|deliverable|result)\b/.test(clauses)) return "parallel";
  return undefined;
}

export interface OwnerWorkflowEvidence {
  taskId: string;
  agent: string;
  state: "complete" | "reported" | "gap";
  text: string;
}

export function isOwnerWorkflowBranch(task: Pick<Task, "idempotencyKey" | "ownerWorkflowId" | "origin"> | undefined): boolean {
  return Boolean(task && (task.ownerWorkflowId && task.origin === "human_typed"
    || task.idempotencyKey?.startsWith("owner-workflow:")));
}

export function isOwnerWorkflowTask(task: Pick<Task, "ownerWorkflowId"> | undefined): boolean {
  return Boolean(task?.ownerWorkflowId);
}

export function workflowEvidence(workflow: OwnerWorkflow, tasks: readonly Task[]): OwnerWorkflowEvidence[] {
  return ownerWorkflowSteps(workflow).flatMap<OwnerWorkflowEvidence>(({ taskId, agent }) => {
    const task = tasks.find((item) => item.id === taskId);
    if (task?.receipt?.state === "completed") {
      if (task.completion?.status === "completed" && task.resultSummary) {
        if (workflow.reviewed[taskId] === "complete") {
          return [{ taskId, agent, state: "complete", text: task.resultSummary.slice(0, 4_000) }];
        }
        return workflow.reviewed[taskId] === "gap"
          ? [{ taskId, agent, state: "gap", text: "The branch report could not be verified." }]
          : [{ taskId, agent, state: "reported", text: task.resultSummary.slice(0, 4_000) }];
      }
      return [{ taskId, agent, state: "gap", text: (task.completion?.summary || task.resultSummary || "The completed task has no verified completion report.").slice(0, 1_000) }];
    }
    const stopped = !task || task.retiredAt || task.completion?.status === "incomplete"
      || ["paused", "canceled", "failed", "uncertain"].includes(task.receipt?.state ?? "")
      || ["failed", "uncertain"].includes(task.delivery?.state ?? "");
    return stopped ? [{ taskId, agent, state: "gap" as const,
      text: (task?.completion?.summary ?? "This branch did not provide a completed report.").slice(0, 1_000) }] : [];
  });
}

export function ownerWorkflowVisibleText(text: string): string {
  return text.replace(/\b(?:mcp__)?m9r(?:__|_)[a-z][a-z0-9_]*\b/gi, "an internal action");
}

/** Isolated inference receives plain evidence and has no tool router or agent session. */
export type OwnerWorkflowSynthesis = (
  input: { goal: string; lead: string; evidence: readonly OwnerWorkflowEvidence[] },
  signal: AbortSignal,
) => Promise<string>;
