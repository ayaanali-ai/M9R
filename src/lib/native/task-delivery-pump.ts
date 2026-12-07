import type { LocalStore } from "./local-store";
import { canQueue } from "./codex-delivery-core";
import { inboxMaxAgeMs, isFreshInboxTask, redactSecrets } from "./inbox-core";

export interface DeliveryPumpIssue {
  taskId: string;
  provider: string;
  reason: string;
}

type DeliveryPumpIssueHandler = (issue: DeliveryPumpIssue) => void;

function issueFromOutcome(taskId: string, provider: string, outcome: unknown): DeliveryPumpIssue | undefined {
  if (!outcome || typeof outcome !== "object") return undefined;
  const record = outcome as { state?: unknown; reason?: unknown; error?: unknown };
  if (record.state !== "unavailable" && record.state !== "failed" && record.state !== "uncertain") return undefined;
  const detail = typeof record.reason === "string" ? record.reason
    : typeof record.error === "string" ? record.error
    : `adapter returned ${record.state}`;
  const reason = redactSecrets(detail).replace(/\s+/g, " ").trim().slice(0, 240);
  return { taskId, provider, reason: reason || `adapter returned ${record.state}` };
}

function errorIssue(taskId: string, provider: string, error: unknown): DeliveryPumpIssue {
  const detail = error instanceof Error ? error.message : String(error);
  const reason = redactSecrets(detail).replace(/\s+/g, " ").trim().slice(0, 240);
  return { taskId, provider, reason: reason || "adapter threw an unknown error" };
}

/**
 * A verbatim retry of a failed/abandoned task (the single most common retry pattern -- resend the
 * exact same wording) used to be deferred indefinitely behind the original attempt: this had no
 * staleness bound at all, so if the original attempt's delivery record was never finalized (it
 * failed over to a different tool, the owner redirected it, the process died mid-turn -- anything
 * that doesn't end in a clean resultSummary), the identical-text retry silently never got
 * delivered, with nothing telling the owner or the agent why. Confirmed live: T248 ("open file
 * explorer and type hello in the search bar") never finalized; the identical-text retry T249
 * sat deferred for ~49s until an unrelated instruction happened to trigger a re-check. Bounding
 * this the same way `injectTasks` already bounds inbox staleness means a stuck original attempt
 * can delay a retry by at most this window, never indefinitely.
 *
 * A receipt that failed without ever recording a `resultSummary` (the adapter crashed, the
 * process died, the transport dropped mid-send) must not keep blocking retries forever just
 * because `!task.resultSummary` alone would otherwise read as "still in flight" -- a terminal
 * receipt state means the earlier attempt is genuinely over, regardless of whether it left a
 * summary behind.
 */
export function sessionHasUnfinishedDelivery(store: LocalStore, handle: string, sessionId: string, exceptTaskId: string): boolean {
  const goal = store.getTask(exceptTaskId)?.goal;
  const maxAge = inboxMaxAgeMs();
  const now = Date.now();
  return store.tasksFor(handle).some(task => task.id !== exceptTaskId && !task.resultSummary
    && task.receipt?.state !== "canceled" && task.receipt?.state !== "paused" && task.receipt?.state !== "failed"
    && task.goal === goal
    && (task.targetSession ?? task.deliveredSession ?? task.delivery?.threadId) === sessionId
    && ["sending", "queued", "uncertain"].includes(task.delivery?.state ?? "")
    && isFreshInboxTask(task.createdAt, now, maxAge));
}

/**
 * Adapters own transport; the pump owns bounded, fair scheduling, never computer-use behavior.
 *
 * `resolveTargetSession`, when given, returns the session a provider's next delivery will
 * actually land in -- independent of `task.delivery?.threadId`, which is often still unset for a
 * task that has never been delivered before (a fresh task with no pinned session yet). Without
 * this, `sessionHasUnfinishedDelivery` was only ever consulted for tasks that already had a
 * threadId, silently skipping the double-delivery check for every first-time delivery to a
 * resident provider that already has a live session.
 */
export function createTaskDeliveryPump(
  store: LocalStore,
  adapters: ReadonlyMap<string, (taskId: string) => Promise<unknown>>,
  onIssue?: DeliveryPumpIssueHandler,
  resolveTargetSession?: (provider: string) => string | undefined,
) {
  // One offer in flight per provider at a time (an adapter's own atomic claim still guards
  // against cross-process duplicates; this just avoids offering the same provider twice from two
  // overlapping tick() calls). Keyed separately from any single tick() call so a hung adapter
  // only ever blocks further offers to *that* provider, never to any other agent, and never the
  // pump's own idle/drain bookkeeping.
  const inFlight = new Map<string, Promise<void>>();
  // Persists across calls so a fixed set of early providers in the task list can never
  // permanently starve a provider that always sorts later (e.g. agent #5+).
  let rotation = 0;
  const lastIssueByTask = new Map<string, string>();
  const reportIssue = (issue: DeliveryPumpIssue): void => {
    const fingerprint = `${issue.provider}\0${issue.reason}`;
    if (lastIssueByTask.get(issue.taskId) === fingerprint) return;
    lastIssueByTask.set(issue.taskId, fingerprint);
    try { onIssue?.(issue); } catch { /* Diagnostics must not stop provider delivery. */ }
  };

  function offer(provider: string, taskId: string, adapter: (taskId: string) => Promise<unknown>): Promise<void> {
    const promise = (async () => {
      try {
        const outcome = await adapter(taskId);
        const issue = issueFromOutcome(taskId, provider, outcome);
        if (issue) reportIssue(issue);
        else lastIssueByTask.delete(taskId);
      } catch (error) {
        // The adapter owns durable delivery state, but the pump must not erase the only useful
        // explanation for an unavailable transport.
        reportIssue(errorIssue(taskId, provider, error));
      }
    })().finally(() => {
      if (inFlight.get(provider) === promise) inFlight.delete(provider);
    });
    inFlight.set(provider, promise);
    return promise;
  }

  return {
    drain: () => Promise.all(inFlight.values()).then(() => undefined),
    async tick(): Promise<void> {
      const now = Date.now();
      const maxAge = inboxMaxAgeMs();
      const tasks = store.snapshot().tasks.filter(task => task.delivery?.state === "deferred"
        && task.receipt?.state !== "canceled" && task.receipt?.state !== "paused"
        && !task.resultSummary && !task.deliveredAt && canQueue(task)
        && isFreshInboxTask(task.createdAt, now, maxAge));
      if (tasks.length === 0) return;

      // One eligible task per provider per pass, oldest first within that provider.
      const byProvider = new Map<string, typeof tasks[number]>();
      for (const task of tasks) if (!byProvider.has(task.to)) byProvider.set(task.to, task);
      const providers = [...byProvider.keys()];

      // Round robin the offering order across ticks: a fixed head-of-line set of providers (the
      // earliest four by task order, say) must not be the only ones ever offered when more than
      // the per-tick budget have eligible work.
      const MAX_OFFERS_PER_TICK = 4;
      rotation %= Math.max(providers.length, 1);
      const started: Promise<void>[] = [];
      for (let i = 0; i < providers.length && started.length < MAX_OFFERS_PER_TICK; i += 1) {
        const provider = providers[(rotation + i) % providers.length];
        const adapter = adapters.get(provider);
        if (!adapter || inFlight.has(provider)) continue;
        const task = byProvider.get(provider)!;
        const session = resolveTargetSession?.(provider) ?? task.delivery?.threadId;
        if (session !== undefined && sessionHasUnfinishedDelivery(store, task.to, session, task.id)) continue;
        started.push(offer(provider, task.id, adapter));
      }
      rotation = providers.length > 0 ? (rotation + 1) % providers.length : 0;

      // Fire every offer from this pass concurrently: a hung adapter must never delay the offers
      // made to the other providers in the same pass (the old code awaited them one at a time).
      await Promise.all(started);
    },
  };
}
