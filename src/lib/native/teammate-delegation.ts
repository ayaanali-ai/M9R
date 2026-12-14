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
