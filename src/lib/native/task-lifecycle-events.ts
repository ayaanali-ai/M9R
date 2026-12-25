import type { Approval, Task } from "./inbox-core";
import { isTaskLifecycleActive } from "./inbox-core";

/**
 * Committed task-lifecycle event source (Batch 1 of the 2026-12-08 systemic stale-state audit,
 * docs/STALE_STATE_SYSTEMIC_AUDIT_2026-12-08.md §6/§9). Replaces ad hoc polling of taskActive()-shaped
 * state with a typed event published synchronously once a mutation is durably committed -- never before.
 *
 * task-created/task-started/task-ended/authorization-revoked are emitted here. observation-superseded
 * and resource-expired are owned by their own producers (computer-use-mcp.ts's target revisions, the
 * cursor reaper's own TTL) per §6's "five genuinely different transitions" note -- this bus does not
 * collapse them in.
 *
 * task-created vs. task-started: task-created fires exactly once, the instant a task id first exists
 * in the store, regardless of whether it is immediately active (a "pending" task still exists).
 * task-started fires only when the task becomes active -- the two can land in the same batch for a
 * fresh, already-approved task, or task-created can land alone for a task still awaiting approval.
 * A later approval/delivery change that flips an already-created task active still emits its own
 * task-started on that later commit; nothing here claims task-created is the only moment a consumer
 * needs to react to.
 */
export type CommittedLifecycleEvent =
  | { kind: "task-created"; taskId: string }
  | { kind: "peer-deferred"; taskId: string }
  | { kind: "task-started"; taskId: string; attempt: number }
  | { kind: "task-ended"; taskId: string; attempt: number; reason: "completed" | "failed" | "canceled" | "paused" | "delivered" | "retired" }
  | { kind: "authorization-revoked"; taskId: string; reason: Approval };

export interface LifecycleBaseline {
  /** Every task this process currently considers active, keyed by task id. */
  readonly activeTaskIds: ReadonlySet<string>;
}

export interface CommittedLifecycleBatch {
  readonly revision: number;
  readonly events: readonly CommittedLifecycleEvent[];
}

export interface TaskLifecycleListener {
  /** Called once, synchronously, the first time this listener subscribes. */
  initialize?(baseline: LifecycleBaseline): void;
  /** Called synchronously for every committed batch, in commit order, after the write that produced it. */
  committed(batch: CommittedLifecycleBatch): void;
}

export interface TaskLifecycleBus {
  subscribe(listener: TaskLifecycleListener): () => void;
  /** Internal: called by local-store.ts after a write is durably committed. Never call from outside local-store.ts. */
  publishCommitted(before: readonly Task[], after: readonly Task[]): void;
  /** Internal: lets local-store.ts answer a late subscriber's initialize() without re-deriving the predicate itself. */
  snapshotBaseline(tasks: readonly Task[]): LifecycleBaseline;
}

function attemptOf(task: Task): number {
  return task.delivery?.attempts ?? 0;
}

function endReasonFor(task: Task): "completed" | "failed" | "canceled" | "paused" | "delivered" | "retired" {
  if (task.retiredAt) return "retired";
  if (task.delivery?.state === "done") return "delivered";
  if (task.receipt?.state === "canceled") return "canceled";
  if (task.receipt?.state === "paused") return "paused";
  if (task.lifecycle?.state === "failed" || task.receipt?.state === "failed") return "failed";
  return "completed";
}

/**
 * Derives the committed transitions between two task snapshots of the same store. Diffs on identity
 * (task id), so a task present in `after` but missing from `before` is treated as freshly created, not
 * as an implicit end-then-start.
 */
export function diffCommittedLifecycleEvents(before: readonly Task[], after: readonly Task[]): CommittedLifecycleEvent[] {
  const beforeById = new Map(before.map((task) => [task.id, task]));
  const events: CommittedLifecycleEvent[] = [];
  for (const task of after) {
    const prior = beforeById.get(task.id);
    if (!prior) events.push({ kind: "task-created", taskId: task.id });
    // Creation can precede the separate durable handoff to provider delivery.
    if (prior && task.origin === "agent_initiated" && prior.delivery?.state !== "deferred" && task.delivery?.state === "deferred")
      events.push({kind:"peer-deferred",taskId:task.id});
    const wasActive = prior ? isTaskLifecycleActive(prior) : false;
    const isActive = isTaskLifecycleActive(task);
    const attempt = attemptOf(task);
    if (isActive && (!wasActive || (prior && attemptOf(prior) < attempt))) {
      // Either a fresh start, or an explicit retry inside the same task id -- a retry gets its own
      // task-started with the new attempt number so a handle issued before the failure (keyed on the
      // old attempt) cannot be mistaken for valid against the new one.
      events.push({ kind: "task-started", taskId: task.id, attempt });
    }
    if (wasActive && !isActive) {
      events.push({ kind: "task-ended", taskId: task.id, attempt: prior ? attemptOf(prior) : attempt, reason: endReasonFor(task) });
    }
    if (prior && prior.approval !== task.approval && (task.approval === "denied" || task.approval === "expired")
      && prior.approval !== "denied" && prior.approval !== "expired") {
      events.push({ kind: "authorization-revoked", taskId: task.id, reason: task.approval });
    }
  }
  return events;
}

export function createTaskLifecycleBus(getTasks: () => readonly Task[] = () => []): TaskLifecycleBus {
  const listeners = new Set<TaskLifecycleListener>();
  let revision = 0;
  const snapshotBaseline = (tasks: readonly Task[]): LifecycleBaseline => {
    const activeTaskIds = new Set<string>();
    for (const task of tasks) if (isTaskLifecycleActive(task)) activeTaskIds.add(task.id);
    return { activeTaskIds };
  };

  return {
    subscribe(listener) {
      const baseline = snapshotBaseline(getTasks());
      listeners.add(listener);
      try { listener.initialize?.(baseline); }
      catch { listeners.delete(listener); throw new Error("Task lifecycle listener failed to initialize."); }
      return () => { listeners.delete(listener); };
    },
    snapshotBaseline,
    publishCommitted(before, after) {
      if (before === after) return;
      const events = diffCommittedLifecycleEvents(before, after);
      if (events.length === 0) return;
      revision += 1;
      const batch: CommittedLifecycleBatch = { revision, events };
      // Synchronous, in commit order. A listener that throws must not stop the remaining listeners
      // (one broken subscriber must never be able to make a durable commit look like it never happened)
      // or corrupt the revision counter for the next commit.
      for (const listener of listeners) {
        try { listener.committed(batch); }
        catch { /* a subscriber's own failure is its problem, never the commit's */ }
      }
    },
  };
}
