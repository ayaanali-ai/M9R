import { createHash } from "node:crypto";
import { DesktopInputNotDispatchedError } from "./desktop-input-errors";

/** Clicks a peer may interleave with. None of them type, scroll, drag, move the window or take the keyboard. */
const POINTER_KINDS: ReadonlySet<string> = new Set(["click", "double_click", "right_click", "middle_click", "click_element", "click_points"]);
const OBSERVE_KINDS: ReadonlySet<string> = new Set(["capture", "read_structure", "inspect_subtree", "read_value", "window_status"]);

/** How an app-window action may share its window. A click that asks for the foreground is as exclusive as typing. */
export function sharedWindowUse(action: { kind: string; confirmFocusForeground?: boolean }): "pointer" | "observe" | "exclusive" {
  if (OBSERVE_KINDS.has(action.kind)) return "observe";
  return POINTER_KINDS.has(action.kind) && action.confirmFocusForeground !== true ? "pointer" : "exclusive";
}

/** One agent's own pointer region: its clicks stay ordered with each other, never with a peer's. */
export function pointerRegionId(identity: { handle: string; sessionId: string }): string {
  return `pointer-${createHash("sha256").update(`${identity.handle.replace(/^@+/, "").toLowerCase()}\0${identity.sessionId}`).digest("hex").slice(0, 24)}`;
}

/**
 * One first-come queue per stage or window. Work that names a lane runs beside other lanes and in order within its
 * own. Work without a lane runs alone: it waits for everything queued before it, and everything after waits for it.
 */
export function createStageQueue() {
  const queues = new Map<string, { exclusive: Promise<unknown>; lanes: Map<string, Promise<unknown>>; pending: number }>();
  function enqueue<T>(name: string, run: () => Promise<T>, lane?: string): Promise<T> {
    const queue = queues.get(name) ?? { exclusive: Promise.resolve(), lanes: new Map<string, Promise<unknown>>(), pending: 0 };
    queues.set(name, queue);
    queue.pending += 1;
    const before = lane === undefined ? Promise.all([queue.exclusive, ...queue.lanes.values()]) : queue.lanes.get(lane) ?? queue.exclusive;
    const result = before.then(run);
    const tail = result.then(() => undefined, () => undefined);
    if (lane === undefined) { queue.exclusive = tail; queue.lanes.clear(); } else queue.lanes.set(lane, tail);
    void tail.then(() => {
      queue.pending -= 1;
      if (queue.pending === 0) queues.delete(name);
    });
    return result;
  }
  return { enqueue, settled: () => Promise.all([...queues.values()].flatMap((queue) => [queue.exclusive, ...queue.lanes.values()])) };
}

export const CLICK_POINTS_LIMITS = { maxPoints: 64, defaultIntervalMs: 120, minIntervalMs: 50, maxIntervalMs: 1_000, maxTotalMs: 20_000 } as const;

export function validClickPoints(points: unknown, intervalMs: unknown): boolean {
  const limits = CLICK_POINTS_LIMITS;
  const interval = intervalMs === undefined ? limits.defaultIntervalMs : intervalMs as number;
  return Array.isArray(points) && points.length >= 1 && points.length <= limits.maxPoints
    && points.every((point) => point !== null && typeof point === "object" && Object.keys(point).sort().join() === "x,y"
      && [point.x, point.y].every((value) => Number.isSafeInteger(value) && value >= 0 && value <= 16_383))
    && Number.isSafeInteger(interval) && interval >= limits.minIntervalMs && interval <= limits.maxIntervalMs
    && points.length * interval <= limits.maxTotalMs;
}

/**
 * Click each point in order, `intervalMs` from one click to the next. A refusal before the first click is the whole
 * action's refusal; a later one stops the batch and reports how many landed. Nothing is ever sent twice.
 */
export async function runClickPoints<P>(points: readonly P[], intervalMs: number, signal: AbortSignal | undefined,
  click: (point: P, index: number) => Promise<void>): Promise<{ completed: number; stopped?: string }> {
  let completed = 0;
  for (const point of points) {
    const startedAt = performance.now();
    try {
      if (signal?.aborted) throw new DesktopInputNotDispatchedError("The action was cancelled; the remaining points were not clicked.");
      await click(point, completed);
    } catch (error) {
      if (completed === 0 || !(error instanceof DesktopInputNotDispatchedError)) throw error;
      return { completed, stopped: error.message };
    }
    completed += 1;
    if (completed < points.length) await new Promise((resolve) => setTimeout(resolve, Math.max(0, intervalMs - (performance.now() - startedAt))));
  }
  return { completed };
}
