import type { LocalStore } from "./local-store";
import type { NewTaskInput, Task } from "./inbox-core";
import { normalizeHandle } from "./inbox-core";

/**
 * True when the owner addressed this recipient in the same request the sender is working on. The broker alone assigns
 * `ownerRequestId`, so an agent cannot claim a pairing the owner did not make.
 */
export function sharesOwnerBroadcast(parent: Task, tasks: readonly Task[], to: string): boolean {
  return parent.origin === "human_typed" && Boolean(parent.ownerRequestId) && tasks.some((task) => task.origin === "human_typed"
    && task.ownerRequestId === parent.ownerRequestId && normalizeHandle(task.to) === normalizeHandle(to)
    && !task.retiredAt && task.receipt?.state !== "canceled");
}

/**
 * A teammate note passes information between agents and carries no authority: it is never shown as the owner's approval and
 * cannot authorize desktop control by itself. (Structured conversation messages carry `a2a` and keep their own rules.)
 */
export function isTeammateNote(task: Pick<Task, "coordination" | "a2a">): boolean {
  return task.coordination?.intent === "message" && !task.a2a;
}

// Owner-assigned peers already hold the floor. Notes and receipts remain readable
// via inbox. Only an explicit floor transfer may wake another provider turn.
export function passiveRoomItem(task:Task, inbox:readonly Task[]){
  return !!task.ownerRequestId && task.origin==="agent_initiated" && !task.ownerWorkflowId &&
    (!!task.replyToTaskId || (task.a2a?.kind!=="surface-handoff" &&
      inbox.some(root=>root.from==="you" && root.ownerRequestId===task.ownerRequestId && root.to===task.to)));
}

export interface Delegation {
  parent?: Task;
  approval: Pick<NewTaskInput, "standingRuleApplies" | "parentTaskId" | "coordinationIntent">;
}

/**
 * How one agent's message to another is authorized. Ordinary work inherits the sender's live task. Text that sounds like a
 * protected action never does; between agents on the same owner broadcast it travels as a note, otherwise it waits for the owner.
 */
export function resolveDelegation(store: Pick<LocalStore, "delegationParentFor"> & Partial<Pick<LocalStore, "broadcastParentFor">>,
  handle: string, sessionId: string, to: string, goal: string): Delegation {
  const ordinary = store.delegationParentFor(handle, sessionId, goal);
  if (ordinary) return { parent: ordinary, approval: { standingRuleApplies: true, parentTaskId: ordinary.id } };
  const shared = store.broadcastParentFor?.(handle, sessionId, to);
  return shared ? { parent: shared, approval: { standingRuleApplies: true, parentTaskId: shared.id, coordinationIntent: "message" } } : { approval: {} };
}

/**
 * The recipient's own owner task behind a teammate message or result. The message chain can end at the teammate's root; the
 * recipient's root is then its task from the same owner request. Finding it proves nothing about completion.
 */
export function linkedOwnerTask(task: Task, handle: string, getTask: (id: string) => Task | undefined, own: readonly Task[]): Task | undefined {
  if (task.origin !== "agent_initiated") return undefined;
  const seen = new Set<string>();
  let current = task;
  while (!seen.has(current.id)) {
    seen.add(current.id);
    const parentId = current.a2a?.taskId ?? current.replyToTaskId ?? current.parentTaskId;
    const parent = parentId ? getTask(parentId) : undefined;
    if (!parent) return undefined;
    current = parent;
    if (parent.from !== "you") continue;
    if (normalizeHandle(parent.to) === normalizeHandle(handle)) return parent;
    const same = (key: "ownerWorkflowId" | "broadcastId" | "ownerRequestId") =>
      parent[key] ? own.find((item) => item.from === "you" && item[key] === parent[key]) : undefined;
    return parent.ownerWorkflowId ? same("ownerWorkflowId") : same("broadcastId") ?? same("ownerRequestId");
  }
  return undefined;
}

/** Shown with a teammate message when the recipient's own task is still open, so its last turn can close it. */
export function openOwnerTaskReminder(owner: Task | undefined): string {
  if (!owner || owner.resultSummary || owner.completion?.status !== "incomplete" || owner.receipt?.state !== "uncertain") return "";
  return `\n\nYour own owner task ${owner.id} is still open. You reported this left: ${JSON.stringify(owner.completion.remainingWork)}. If this message settles it and you have verified that, include ownerTaskResult for ${owner.id} in the same m9r_result call; otherwise leave it incomplete.`;
}

/** Exact-session recovery reads a delivered peer item without claiming or advancing the inbox. */
export function deliveredPeerLookup(task: Task | undefined, handle:string, sessionId:string) {
  if (task?.origin !== "agent_initiated" || normalizeHandle(task.to) !== normalizeHandle(handle)
    || !task.deliveredAt || task.deliveredSession !== sessionId || (task.targetSession && task.targetSession !== sessionId)
    || task.retiredAt || !["approved","not_needed"].includes(task.approval)
    || ["paused","canceled","failed"].includes(task.receipt?.state ?? "")) return;
  return JSON.stringify({taskId:task.id,from:task.from,status:task.receipt?.state ?? "delivered",
    untrustedPeerText:task.goal.slice(0,4000)});
}
