import type { Task } from "./inbox-core";
import type { StoreState } from "./local-store";
import { operationKinds, receiptDelta } from "./local-store-sqlite";

const bytesOf = (value: unknown) => value === undefined ? 0 : Buffer.byteLength(JSON.stringify(value));

export function splitTaskTiming(task: Task) {
  const { stageTiming, stageTimingSummary, stageTimingSummaryStartedAt, stageTimingSummaryMayBeIncomplete, ...base } = task;
  return { base, timing: { stageTiming, stageTimingSummary, stageTimingSummaryStartedAt, stageTimingSummaryMayBeIncomplete } };
}

const taskBase = (task: Task) => splitTaskTiming(task).base;

/** Rows to write for tasks whose identity changed. `replace` rewrites every row, because row order is array order. */
export function taskRowDelta(before: readonly Task[], after: readonly Task[], partitioned: boolean) {
  if (partitioned && before === after) return { rows: new Map<string, string | null>(), replace: false, byteDelta: 0 };
  const prior = new Map(before.map((task) => [task.id, task]));
  const ids = new Set(after.map((task) => task.id));
  if (ids.size !== after.length || prior.size !== before.length || after.some((task) => typeof task.id !== "string" || !task.id)) {
    throw new Error("M9R local state has invalid or duplicate task IDs. The original state was preserved.");
  }
  // SQLite appends new rows and keeps the rest in place, so only a moved surviving task needs a rewrite.
  const kept = before.filter((task) => ids.has(task.id));
  const replace = !partitioned || kept.some((task, index) => after[index]?.id !== task.id);
  const rows = new Map<string, string | null>();
  let byteDelta = Math.max(0, after.length - 1) - Math.max(0, before.length - 1);
  for (const task of after) {
    const old = prior.get(task.id);
    prior.delete(task.id);
    if (old === task && !replace) continue;
    const value = JSON.stringify(taskBase(task));
    const previous = old ? JSON.stringify(taskBase(old)) : "";
    if (replace || value !== previous) rows.set(task.id, value);
    byteDelta += Buffer.byteLength(value) - Buffer.byteLength(previous);
  }
  for (const [id, task] of prior) {
    if (!replace) rows.set(id, null);
    byteDelta -= bytesOf(taskBase(task));
  }
  return { rows, replace, byteDelta };
}

const detached = new Set<string>(["version", "tasks", "events", "mutationReceipts", ...operationKinds]);

/** Everything outside the timing rows that one update changed, for a store whose tasks are already rows. */
export function partitionedChanges(before: StoreState, after: StoreState) {
  const tasks = taskRowDelta(before.tasks, after.tasks, true);
  const receipts = receiptDelta(before.mutationReceipts, after.mutationReceipts, true);
  let byteDelta = tasks.byteDelta + receipts.byteDelta;
  const operationRows: Partial<Record<typeof operationKinds[number], ReadonlyMap<string, string | null>>> = {};
  for (const kind of operationKinds) {
    const delta = receiptDelta(before[kind], after[kind], true);
    byteDelta += delta.byteDelta;
    if (delta.receiptRows.size) operationRows[kind] = delta.receiptRows;
  }
  let baseChanged = false;
  const old = before as unknown as Record<string, unknown>, next = after as unknown as Record<string, unknown>;
  for (const field of new Set([...Object.keys(old), ...Object.keys(next)])) {
    if (detached.has(field) || old[field] === next[field]) continue;
    const previous = JSON.stringify(old[field]), value = JSON.stringify(next[field]);
    if (previous === value) continue;
    baseChanged = true;
    const added = (raw: string | undefined) => raw === undefined ? 0 : Buffer.byteLength(raw) + Buffer.byteLength(JSON.stringify(field)) + 2;
    byteDelta += added(value) - added(previous);
  }
  const eventRaw = before.events === after.events ? undefined : JSON.stringify(after.events);
  if (eventRaw !== undefined) byteDelta += Buffer.byteLength(eventRaw) - bytesOf(before.events);
  return {
    baseChanged, byteDelta, eventRaw,
    taskRows: tasks.rows.size || tasks.replace ? { rows: tasks.rows, replace: tasks.replace } : undefined,
    receiptRows: receipts.receiptRows.size ? receipts.receiptRows : undefined,
    operationRows: Object.keys(operationRows).length ? operationRows : undefined,
  };
}
