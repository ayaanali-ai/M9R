import type { Task } from "./inbox-core";

const IN_FLIGHT_RECEIPTS = new Set(["accepted", "dispatched", "provider_received", "started"]);

export interface StalledProgressTask {
  taskId: string;
  receiptState: string;
  receiptUpdatedAt: string;
  staleMs: number;
}

/** Returns only genuinely in-flight receipts; uncertain/retryable receipts need
 * reconciliation and must not be reported forever as execution that is stalled. */
export function findStalledProgressTasks(
  tasks: readonly Task[],
  nowMs: number,
  stallMs: number,
): StalledProgressTask[] {
  const stalled: StalledProgressTask[] = [];
  for (const task of tasks) {
    const receipt = task.receipt;
    if (task.resultSummary || !receipt || !IN_FLIGHT_RECEIPTS.has(receipt.state)) continue;
    if (task.lifecycle?.state === "completed" || task.lifecycle?.state === "failed") continue;
    const staleMs = nowMs - Date.parse(receipt.updatedAt);
    if (Number.isFinite(staleMs) && staleMs >= stallMs) {
      stalled.push({ taskId: task.id, receiptState: receipt.state, receiptUpdatedAt: receipt.updatedAt, staleMs });
    }
  }
  return stalled;
}
