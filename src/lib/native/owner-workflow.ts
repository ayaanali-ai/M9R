import type { Task } from "./inbox-core";

export interface OwnerWorkflow {
  id: string;
  requestId: string;
  scope: string;
  goal: string;
  lead: string;
  branches: { taskId: string; agent: string }[];
  state: "collecting" | "synthesizing" | "complete" | "incomplete" | "canceled";
  createdAt: string;
  synthesisClaim?: string;
  answer?: string;
  finishedAt?: string;
  offered: Record<string, string[]>;
  reviewed: Record<string, "complete" | "gap">;
}

export interface OwnerWorkflowEvidence {
  taskId: string;
  agent: string;
  state: "complete" | "gap";
  text: string;
}

export function isOwnerWorkflowBranch(task: Pick<Task, "idempotencyKey"> | undefined): boolean {
  return task?.idempotencyKey?.startsWith("owner-workflow:") === true;
}

export function workflowEvidence(workflow: OwnerWorkflow, tasks: readonly Task[]): OwnerWorkflowEvidence[] {
  return workflow.branches.flatMap<OwnerWorkflowEvidence>(({ taskId, agent }) => {
    const task = tasks.find((item) => item.id === taskId);
    if (task?.receipt?.state === "completed" && task.completion?.status === "completed" && task.resultSummary) {
      if (workflow.reviewed[taskId] === "complete") {
        return [{ taskId, agent, state: "complete", text: task.resultSummary.slice(0, 4_000) }];
      }
      return workflow.reviewed[taskId] === "gap"
        ? [{ taskId, agent, state: "gap", text: "The branch report could not be verified." }] : [];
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
