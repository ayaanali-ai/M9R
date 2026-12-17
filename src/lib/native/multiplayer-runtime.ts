import { createHash } from "node:crypto";
import {
  createMultiplayerA2ARouter,
  type A2AMessageReference,
  type MultiplayerA2ARouter,
} from "./multiplayer-a2a";
import {
  createMultiplayerRunCoordinator,
  type RunCoordinator,
} from "./multiplayer-run-coordinator";
import {
  createTaskContext,
  type TaskContext,
  type TaskContextStore,
  type TaskControl,
  type TaskAssignment,
  type TaskParticipant,
  type TaskProgressWitness,
  type WindowWriterRequest,
} from "./multiplayer-task-context";
import type { TaskLifecycleBus } from "./task-lifecycle-events";
import {
  parseA2AMessage,
  type A2AMessage,
  type A2AMessageKind,
  type A2AProgressKind,
  type MultiplayerAgent,
  type MultiplayerRoster,
} from "./multiplayer-contract";
import type { VerifiedIdentity } from "./identity-core";
import { redactSecrets, type Task } from "./inbox-core";

/**
 * The owner-broker coordination boundary.  The contracts in the multiplayer
 * modules are deliberately pure; this adapter is the missing live seam that
 * binds them to authenticated provider identities and the durable task path.
 * It never owns provider credentials or desktop input.
 */
export interface MultiplayerDelivery {
  (message: A2AMessage, context?: TaskContext): Promise<{ ok: boolean; taskId?: string; created?: boolean; state?: "queued" | "already-present" | "pending" | "uncertain" | "completed"; error?: string }> | { ok: boolean; taskId?: string; created?: boolean; state?: "queued" | "already-present" | "pending" | "uncertain" | "completed"; error?: string };
}

type MultiplayerDeliveryOutcome = { ok: boolean; taskId?: string; created?: boolean; state?: "queued" | "already-present" | "pending" | "uncertain" | "completed"; error?: string };

export type MultiplayerDeliveryReceipt = {
  readonly state: "queued" | "already-present" | "pending" | "uncertain" | "completed" | "held-no-progress" | "not-configured" | "failed";
  /** The actual durable recipient inbox task, when one was created. */
  readonly taskId?: string;
  /** False when an idempotent retry resolved to the existing durable task. */
  readonly created?: boolean;
  readonly error?: string;
};

export interface MultiplayerA2ASendInput {
  readonly to: string;
  readonly summary: string;
  readonly kind?: A2AMessageKind;
  readonly priority?: "low" | "normal" | "high" | "urgent";
  readonly taskId?: string;
  readonly conversationId?: string;
  readonly details?: Record<string, string | number | boolean | null>;
  readonly idempotencyKey?: string;
  readonly replyToMessageId?: string;
  readonly supersedesMessageId?: string;
  readonly progressFingerprint?: string;
  readonly progressKind?: A2AProgressKind;
}

export interface MultiplayerA2APriorMessage {
  readonly messageId: string;
  readonly agentId?: string;
  readonly taskId?: string;
  readonly conversationId?: string;
  readonly progressFingerprint?: string;
  readonly progressKind?: A2AProgressKind;
  readonly summary: string;
  readonly createdAt: number;
}

export interface MultiplayerRuntimeSnapshot {
  readonly roster: MultiplayerRoster;
  readonly a2a: readonly A2AMessage[];
  readonly tasks: readonly TaskContext[];
  readonly run: ReturnType<RunCoordinator["snapshot"]>;
}

export type MultiplayerSendResult =
  | { readonly ok: true; readonly duplicate: boolean; readonly message: A2AMessage; readonly recipientAgentIds: readonly string[]; readonly delivery: MultiplayerDeliveryReceipt }
  | { readonly ok: false; readonly error: string };

export interface MultiplayerRuntime {
  readonly runId: string;
  readonly roster: MultiplayerRoster;
  send(identity: VerifiedIdentity, input: MultiplayerA2ASendInput): MultiplayerSendResult;
  sendFromHandle(senderHandle: string, senderProvider: string, input: MultiplayerA2ASendInput): MultiplayerSendResult;
  applyControl(control: TaskControl): { ok: boolean; error?: string; context?: TaskContext };
  recordProgress(taskId: string, witness: TaskProgressWitness): { ok: boolean; error?: string; context?: TaskContext };
  readTaskContext(identity: VerifiedIdentity, taskId: string): { ok: boolean; error?: string; context?: TaskContext };
  updateTaskBoard(identity: VerifiedIdentity, input: { taskId: string; intent?: string; goal?: string; lease?: { operation: "claim" | "release"; surfaceId: string; label?: string; ttlMs?: number }; result?: { resultId: string; summary: string } }): { ok: boolean; error?: string; context?: TaskContext };
  updateWindowWriter(identity: VerifiedIdentity, taskId: string, request: WindowWriterRequest): { ok: boolean; error?: string; context?: TaskContext };
  beginWindowWrite(identity: VerifiedIdentity, taskId: string, surfaceId: string): { ok: true; finish?: () => void } | { ok: false; error: string };
  flushTaskContext(taskId: string): Promise<{ ok: boolean; error?: string }>;
  claimWork(identity: VerifiedIdentity, input: { taskId: string; assignmentId: string; workKey: string; summary: string }): { ok: boolean; error?: string; duplicate?: boolean; context?: TaskContext };
  completeWork(identity: VerifiedIdentity, taskId: string, assignmentId: string): { ok: boolean; error?: string; duplicate?: boolean; context?: TaskContext };
  releaseWork(identity: VerifiedIdentity, taskId: string, assignmentId: string): { ok: boolean; error?: string; duplicate?: boolean; context?: TaskContext };
  snapshot(): MultiplayerRuntimeSnapshot;
  subscribe(listener: (message: A2AMessage) => void): () => void;
  setDelivery(delivery: MultiplayerDelivery | undefined): void;
  /** The delivery receipt for one message, including once an async delivery settles past the initial "pending" snapshot returned by send/sendFromHandle. */
  deliveryFor(messageId: string): MultiplayerDeliveryReceipt | undefined;
}

function safeHandle(value: string): string {
  return value.replace(/^@+/, "").trim().toLowerCase();
}

function safeId(prefix: string, value: string): string {
  return `${prefix}-${createHash("sha256").update(value).digest("hex").slice(0, 24)}`;
}

function ownerRoots(tasks: readonly Task[], key: string) {
  const root = tasks.find(t => t.id === key);
  if (!root?.ownerRequestId || root.from !== "you") return [];
  return tasks.filter(t => t.from === "you" && t.origin === "human_typed" && t.ownerRequestId === root.ownerRequestId
    && !t.retiredAt && (t.approval === "approved" || t.approval === "not_needed"));
}

function hasLiveTask(tasks: readonly Task[], key: string, ended: string, roots: readonly Task[]) {
  return tasks.some(task => task.id !== ended && (task.id === key || task.a2a?.taskId === key || roots.includes(task))
    && !task.retiredAt && !task.resultSummary && !["completed","canceled","failed","paused"].includes(task.receipt?.state ?? "")
    && !["done","failed"].includes(task.delivery?.state ?? ""));
}

/** Resolve only an owner broadcast assigned to this exact provider session.
 * Older broadcasts with conversations rooted on multiple tasks remain intact. */
export function sharedBroadcastRoot(tasks: readonly Task[], taskId: string, identity: VerifiedIdentity, recipient: string): string | undefined {
  const own = tasks.find(task => task.id === taskId && task.from === "you" && task.origin === "human_typed"
    && safeHandle(task.to) === safeHandle(identity.handle) && (task.broadcastId || task.ownerRequestId)
    && (task.approval === "approved" || task.approval === "not_needed") && !task.retiredAt
    // A managed provider can call MCP after it starts consuming the prompt but
    // before its queued acknowledgement is committed. The durable claim pins
    // both identities to the same session before that prompt can be sent.
    && (task.deliveredAt || (task.delivery?.state === "sending" && task.delivery.correlation === "internal-context"
      && task.delivery.claimedAt && task.delivery.threadId === identity.sessionId))
    && task.deliveredSession === identity.sessionId && (task.targetSession ?? identity.sessionId) === identity.sessionId);
  // An authenticated peer-handoff step that carries the workflow id (folded into the owner's step graph) resolves to the
  // same canonical root, so plain handoffs and structured m9r_team_message share one context (Section 4-3, audit #10).
  const peerStep = own ? undefined : tasks.find(task => task.id === taskId && task.origin === "agent_initiated" && (task.ownerWorkflowId || task.ownerRequestId)
    && safeHandle(task.to) === safeHandle(identity.handle) && (task.approval === "approved" || task.approval === "not_needed") && !task.retiredAt
    && task.deliveredSession === identity.sessionId && (task.targetSession ?? identity.sessionId) === identity.sessionId);
  const groupId = own?.broadcastId ?? peerStep?.ownerWorkflowId;
  const request=(own??peerStep)?.ownerRequestId;
  if (!groupId && !request) return undefined;
  // Keep the original canonical ID stable even if another recipient's older
  // task is later retired; a retired recipient cannot start new sharing.
  const roots = tasks.filter(task => task.from === "you" && task.origin === "human_typed"
    && (request ? task.ownerRequestId===request : task.broadcastId === groupId || task.ownerWorkflowId === groupId));
  if (!roots.some(task => safeHandle(task.to) === safeHandle(recipient)
    && (task.approval === "approved" || task.approval === "not_needed") && !task.retiredAt)) return undefined;
  const canonical = [...roots].sort((a, b) => a.seq - b.seq || Number(a.id.slice(1)) - Number(b.id.slice(1)))[0];
  if (!canonical) return undefined;
  const rootIds = new Set(roots.map(task => task.id));
  if (tasks.some(task => task.a2a?.taskId && rootIds.has(task.a2a.taskId) && task.a2a.taskId !== canonical.id)) return undefined;
  return canonical.id;
}

function storedProgressFingerprint(value: string): string {
  // Pre-hashing builds stored caller-supplied fingerprints directly. Preserve
  // already-hashed values while migrating those older values on read.
  return /^progress-[0-9a-f]{24}$/i.test(value) ? value : safeId("progress", value);
}

function participants(roster: MultiplayerRoster): TaskParticipant[] {
  return roster.agents.map((agent) => ({ agentId: agent.agentId, branchId: agent.branchId, provider: agent.provider }));
}

function normalizeDetails(details: MultiplayerA2ASendInput["details"]): MultiplayerA2ASendInput["details"] | undefined {
  if (!details) return undefined;
  const entries = Object.entries(details).slice(0, 32).map(([key, value]) => [
    key.slice(0, 128),
    typeof value === "string" ? redactSecrets(value).slice(0, 2_000) : value,
  ] as const);
  const normalized = Object.fromEntries(entries);
  if (JSON.stringify(normalized).length > 4_000) throw new Error("Structured teammate details exceed the 4000-character durable-message limit.");
  return normalized;
}

export function createMultiplayerRuntime(input: {
  roster: MultiplayerRoster;
  now?: () => number;
  delivery?: MultiplayerDelivery;
  recipientActive?: (agentId: string) => boolean;
  knownMessageIds?: readonly string[];
  knownMessages?: readonly A2AMessage[];
  knownMessageReferences?: readonly A2AMessageReference[];
  priorMessages?: readonly MultiplayerA2APriorMessage[];
  initialTaskContexts?: readonly TaskContext[];
  persistTaskContext?: (context: TaskContext) => void | Promise<unknown>;
  resolveSharedBroadcastRoot?: (taskId: string, identity: VerifiedIdentity, recipient: string) => string | undefined;
  /** Batch 5 of the 2026-12-08 stale-state audit: forces a shared task context (and the window-writer
   * leases it gates, see liveWriter() below) terminal the instant the real task ends, even when no
   * agent ever sends an explicit multiplayer completion control for it. Optional because the runtime
   * also runs in tests/contexts with no backing LocalStore. */
  lifecycleEvents?: TaskLifecycleBus;
  /** Resolves a committed lifecycle event's real LocalStore task id back to this runtime's own
   * context key. A context is keyed by the a2a correlation taskId callers pass in (contextFor() is
   * always called with message.taskId, never the real store task id) -- for an a2a-delivered task
   * those two ids are different, so the lifecycle subscription above cannot assume they match. */
  getTask?: (taskId: string) => { a2a?: { taskId?: string }; to?: string; deliveredSession?: string; retiredAt?: string; ownerWorkflowId?: string; ownerRequestId?: string } | undefined;
  /** True once the owner workflow is settled/canceled or every one of its steps has ended. While false, one
   * step or peer message ending must NOT terminate the workflow's shared task context (audit #10). */
  workflowFinished?: (workflowId: string) => boolean;
  /** Live (not yet ended) store tasks correlated to one shared context. Without a workflow the context ends
   * only when the LAST of them ends, not when the first peer message does (audit #10). */
  contextTasks?: () => readonly Task[];
}): MultiplayerRuntime {
  const now = input.now ?? Date.now;
  const roster = input.roster;
  const byHandle = new Map(roster.agents.map((agent) => [safeHandle(agent.handle ?? agent.agentId), agent]));
  const router: MultiplayerA2ARouter = createMultiplayerA2ARouter(roster, {
    now,
    knownMessageIds: input.knownMessageIds,
    knownMessages: input.knownMessages,
    knownMessageReferences: input.knownMessageReferences,
  });
  const coordinator = createMultiplayerRunCoordinator(roster, { now });
  const contexts = new Map<string, TaskContextStore>();
  const contextAliases = new Map<string, string>();
  const subscribers = new Set<(message: A2AMessage) => void>();
  const deliveries = new Map<string, MultiplayerDeliveryReceipt>();
  const initialContexts = new Map((input.initialTaskContexts ?? []).map((context) => [context.taskId, context]));
  const priorAgentByMessageId = new Map((input.knownMessageReferences ?? []).map((reference) => [reference.messageId, reference.agentId]));
  const contextPersistenceErrors = new Map<string, string>();
  const pendingContextWrites = new Map<string, Promise<void>>();
  let delivery = input.delivery;

  const contextFor = (taskId: string, conversationId: string): TaskContextStore => {
    const existing = contexts.get(taskId);
    if (existing) {
      if (existing.snapshot().conversationId !== conversationId) throw new Error("The shared task is already bound to a different conversation.");
      return existing;
    }
    const initial = initialContexts.get(taskId);
    const initialProgress = initial?.progress.lastWitness;
    const normalizedInitial = initial
      ? {
          ...initial,
          // Before sender-scoped witnesses existed, any participant's repeated
          // message could leave this shared task state latched at waiting-agent.
          // That legacy latch had no owner and could block every other agent.
          ...(initial.state === "waiting-agent" ? { state: "active" as const } : {}),
          progress: {
            ...initial.progress,
            ...(initial.state === "waiting-agent" ? { noProgressStreak: 0 } : {}),
            ...(initialProgress ? {
              lastWitness: {
                ...initialProgress,
                stateFingerprint: storedProgressFingerprint(initialProgress.stateFingerprint),
              },
            } : {}),
          },
        }
      : initial;
    const created = createTaskContext({
      taskId,
      conversationId,
      runId: roster.runId,
      participants: participants(roster),
      ...(normalizedInitial ? { initial: normalizedInitial } : {}),
      now: now(),
    });
    contexts.set(taskId, created);
    return created;
  };

  // Returns false when the PREVIOUS durable write for this context failed, so callers surface the real store error at the
  // next operation instead of a hardcoded true feeding dead error branches (audit #18). The new write is always queued,
  // so a recovered store clears the error on its own.
  const persistContext = (taskId: string, context: TaskContextStore): boolean => {
    if (!input.persistTaskContext) return true;
    const previousFailure = contextPersistenceErrors.has(taskId);
    const prior = pendingContextWrites.get(taskId) ?? Promise.resolve();
    const snapshot = context.snapshot();
    const write = prior.catch(() => undefined).then(() => input.persistTaskContext!(snapshot)).then(() => {
      contextPersistenceErrors.delete(taskId);
    }).catch((error: unknown) => {
      contextPersistenceErrors.set(taskId, error instanceof Error ? error.message : String(error));
    });
    pendingContextWrites.set(taskId, write);
    return !previousFailure;
  };

  const contextPersistenceError = (taskId: string): string =>
    `M9R could not durably save shared task state for ${taskId}; no new provider turn was queued. ${contextPersistenceErrors.get(taskId) ?? "Retry the same operation after resolving the local store error."}`;

  input.lifecycleEvents?.subscribe({
    committed(batch) {
      for (const event of batch.events) {
        if (event.kind !== "task-ended") continue;
        const ended = input.getTask?.(event.taskId);
        const key = ended?.a2a?.taskId ?? event.taskId;
        if (!contexts.has(key) && !ended?.ownerRequestId) continue;
        const tasks = ended?.ownerWorkflowId ? [] : input.contextTasks?.() ?? [];
        const roots = ownerRoots(tasks,key);
        for (const contextKey of new Set([key,...roots.map(t=>t.id)])) {
          const context = contexts.get(contextKey);
          if (!context || ["completed","canceled"].includes(context.snapshot().state)) continue;
          // Release only the ended task's own agent's writer claims.
          const endedAgent = ended?.to ? byHandle.get(safeHandle(ended.to)) : undefined;
          if (contextKey === key && endedAgent) for (const [key, writer] of writers) {
            if (writer.taskId === contextKey && writer.holder.agentId === endedAgent.agentId && writer.inFlightStarts.length === 0) writers.delete(key);
          }
          // The shared context ends with its workflow, or with its canonical root task when there is no workflow; one
          // step or a peer message ending (or pausing) never kills the context the other steps still depend on.
          if (ended?.ownerWorkflowId) {
            if (!input.workflowFinished?.(ended.ownerWorkflowId)) continue;
          } else if (hasLiveTask(tasks,contextKey,event.taskId,roots)) continue;
          context.complete(now());
          persistContext(contextKey, context);
        }
      }
    },
  });

  for (const initial of initialContexts.values()) contextFor(initial.taskId, initial.conversationId);
  for (const reference of input.knownMessageReferences ?? []) {
    if (!reference.taskId) continue;
    const context = contextFor(reference.taskId, reference.conversationId ?? safeId("conversation", reference.taskId));
    context.addMembers([reference.agentId, ...reference.recipientAgentIds], now());
  }

  // Rebuild only the compact progress witnesses needed for loop convergence.
  // Full prose remains in the durable inbox task, while references survive a
  // broker restart so a provider can reply in the same conversation.
  const priorById = new Map((input.priorMessages ?? []).map((prior) => [prior.messageId, prior]));
  const orderedPriorMessages = [...priorById.values()].sort((left, right) => left.createdAt - right.createdAt);
  const replayedAgentWitnesses = new Set<string>();
  for (const prior of orderedPriorMessages) {
    if (!prior.taskId || !prior.progressFingerprint || !prior.progressKind || !Number.isFinite(prior.createdAt)) continue;
    const agentId = prior.agentId ?? priorAgentByMessageId.get(prior.messageId);
    if (!agentId) continue;
    const conversationId = prior.conversationId ?? safeId("conversation", prior.taskId);
    const task = contextFor(prior.taskId, conversationId);
    task.addMembers([agentId], prior.createdAt);
    const replayKey = `${prior.taskId}\0${agentId}`;
    if (!replayedAgentWitnesses.has(replayKey)) {
      const existing = task.snapshot().progress.byAgent.find((progress) => progress.agentId === agentId);
      if (existing) {
        if (existing.lastWitness?.witnessId === prior.messageId) {
          replayedAgentWitnesses.add(replayKey);
          continue;
        }
        // If a persisted witness has fallen out of the bounded message history,
        // timestamps still let newer durable events advance its projection.
        if (!existing.lastWitness || prior.createdAt <= existing.lastWitness.at) continue;
      }
      replayedAgentWitnesses.add(replayKey);
    }
    task.recordAgentProgress(agentId, {
      witnessId: prior.messageId,
      kind: prior.progressKind,
      stateFingerprint: storedProgressFingerprint(prior.progressFingerprint),
      summary: prior.summary.slice(0, 280) || "Prior team progress witness.",
      at: prior.createdAt,
    });
  }
  router.subscribe((event) => {
    if (event.kind !== "message-accepted") return;
    const message = event.message;
    if (message.taskId) {
      const task = contextFor(message.taskId, message.conversationId ?? safeId("conversation", message.taskId));
      task.addMembers([message.agentId, ...(message.recipient.kind === "agent" ? [message.recipient.agentId] : message.recipient.agentIds)], message.createdAt);
      if (message.progressFingerprint && message.progressKind) {
        const result = task.recordAgentProgress(message.agentId, {
          witnessId: message.messageId,
          kind: message.progressKind,
          stateFingerprint: message.progressFingerprint,
          summary: message.summary,
          at: message.createdAt,
        });
        if (!result.ok) {
          contextPersistenceErrors.set(message.taskId, result.error);
          return;
        }
      }
      if (!persistContext(message.taskId, task)) return;
    }
    for (const listener of subscribers) {
      try { listener(message); } catch { /* observers never own delivery */ }
    }
  });

  const enqueueForRecipient = (message: A2AMessage, liveRoom = false): MultiplayerDeliveryReceipt => {
    const existing = deliveries.get(message.messageId);
    if (existing && existing.state !== "failed") return existing;
    if (!liveRoom && message.kind === "update" && message.progressKind === "observation"
      && !(message.recipient.kind === "agent" && input.recipientActive?.(message.recipient.agentId))) {
      const receipt = { state: "held-no-progress" as const,
        error: "Informational update recorded in the conversation. No teammate turn was started." };
      deliveries.set(message.messageId, receipt);
      return receipt;
    }
    if (!delivery) return { state: "not-configured" };

    const context = message.taskId ? contexts.get(message.taskId)?.snapshot() : undefined;
    const senderProgress = context?.progress.byAgent.find((progress) => progress.agentId === message.agentId);
    if ((senderProgress?.noProgressStreak ?? 0) >= 2
      && message.kind !== "blocker" && message.kind !== "stop" && message.kind !== "supersede") {
      const held = {
        state: "held-no-progress" as const,
        error: "No new task progress was recorded. The message remains in the conversation, but M9R did not wake another provider turn. Send a new progress witness or request clarification to continue.",
      };
      deliveries.set(message.messageId, held);
      return held;
    }

    try {
      const result = delivery(message, context);
      if (result && typeof result === "object" && "then" in result && typeof (result as { then?: unknown }).then === "function") {
        const pending = { state: "pending" as const };
        deliveries.set(message.messageId, pending);
        void Promise.resolve(result as PromiseLike<MultiplayerDeliveryOutcome>).then((resolved) => {
          deliveries.set(message.messageId, resolved.ok
            ? { state: resolved.state ?? "queued", ...(resolved.taskId ? { taskId: resolved.taskId } : {}), ...(resolved.created === undefined ? {} : { created: resolved.created }) }
            : { state: "failed", ...(resolved.error ? { error: resolved.error } : { error: "The recipient inbox did not accept the message." }) });
        }).catch((error: unknown) => {
          deliveries.set(message.messageId, { state: "failed", error: error instanceof Error ? error.message : String(error) });
          process.stderr.write(`[multiplayer-runtime] delivery of message ${message.messageId} failed: ${error instanceof Error ? error.message : String(error)}\n`);
        });
        return pending;
      }
      const resolved = result as MultiplayerDeliveryOutcome;
      const receipt: MultiplayerDeliveryReceipt = resolved.ok
        ? { state: resolved.state ?? "queued", ...(resolved.taskId ? { taskId: resolved.taskId } : {}), ...(resolved.created === undefined ? {} : { created: resolved.created }) }
        : { state: resolved.state === "uncertain" ? "uncertain" : "failed", ...(resolved.error ? { error: resolved.error } : { error: "The recipient inbox did not accept the message." }) };
      deliveries.set(message.messageId, receipt);
      return receipt;
    } catch (error) {
      const receipt = { state: "failed" as const, error: error instanceof Error ? error.message : String(error) };
      deliveries.set(message.messageId, receipt);
      process.stderr.write(`[multiplayer-runtime] delivery of message ${message.messageId} failed: ${receipt.error}\n`);
      return receipt;
    }
  };

  const resolveSender = (handle: string, provider: string): MultiplayerAgent | undefined => {
    const normalized = safeHandle(handle);
    const configured = byHandle.get(normalized);
    if (configured) return configured;
    const agentId = safeId("agent", normalized);
    const branchId = safeId("branch", normalized);
    return { agentId, branchId, provider: provider.trim().slice(0, 160) || "unknown", handle: normalized };
  };

  const sendFromHandle = (senderHandle: string, senderProvider: string, inputValue: MultiplayerA2ASendInput, identity?: VerifiedIdentity): MultiplayerSendResult => {
    const sender = resolveSender(senderHandle, senderProvider);
    if (!sender) return { ok: false, error: "The sender is not part of the M9R multiplayer roster." };
    const recipient = byHandle.get(safeHandle(inputValue.to))
      ?? roster.agents.find((agent) => agent.agentId === inputValue.to);
    if (!recipient) return { ok: false, error: `@${safeHandle(inputValue.to)} is not part of the active M9R roster.` };
    if (recipient.agentId === sender.agentId) return { ok: false, error: "An agent cannot send a teammate message to itself." };
    const parentReference = inputValue.replyToMessageId ? router.referenceFor(inputValue.replyToMessageId) : undefined;
    // Each agent only knows its own private per-recipient task id (M9R creates
    // one inbox task per recipient from a single owner broadcast; there is no
    // shared "room id" exposed to the model). A reply must stay bound to the
    // task/conversation the thread was actually opened under -- the parent
    // message's values -- never the replier's own, structurally different,
    // task id, even if the caller happens to pass one. Only a thread's first
    // message (no parent) gets to establish that shared value.
    const sharedRoot = !inputValue.replyToMessageId && identity && inputValue.taskId
      ? input.resolveSharedBroadcastRoot?.(inputValue.taskId.trim(), identity, recipient.handle ?? recipient.agentId) : undefined;
    const taskId = parentReference?.taskId ?? sharedRoot ?? inputValue.taskId?.trim();
    // New conversations must be task-scoped. Continue a previously durable
    // taskless thread only when the caller names its exact stored parent; the
    // existing depth and message bounds still apply to those legacy replies.
    if (!taskId && !parentReference) return { ok: false, error: "A structured teammate conversation must belong to a shared task. Use m9r_send for a separate delegated task." };
    const kind = inputValue.kind ?? "delegate";
    const actionableKinds = new Set<A2AMessageKind>(["update", "help-request", "help-result", "delegate", "blocker", "surface-handoff", "edit-confirmation", "verification-request"]);
    if (taskId && actionableKinds.has(kind) && (!inputValue.progressFingerprint || !inputValue.progressKind)) {
      return { ok: false, error: "A task-bound teammate message needs a progressFingerprint and progressKind so repeated no-progress turns can be held safely." };
    }
    const summary = redactSecrets(inputValue.summary.trim()).slice(0, 280);
    if (!summary) return { ok: false, error: "A structured teammate message needs non-empty text after secret redaction." };
    let details: MultiplayerA2ASendInput["details"];
    try { details = normalizeDetails(inputValue.details); }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : "Structured teammate details are invalid." }; }
    const conversationId = parentReference?.conversationId
      ?? (sharedRoot && input.getTask?.(sharedRoot)?.ownerRequestId ? safeId("conversation",sharedRoot) : undefined)
      ?? (inputValue.conversationId?.trim() || (taskId ? safeId("conversation", taskId) : undefined));
    const progressFingerprint = inputValue.progressFingerprint ? storedProgressFingerprint(inputValue.progressFingerprint) : undefined;
    const canonicalDetails = details
      ? Object.fromEntries(Object.keys(details).sort().map((key) => [key, details![key]]))
      : undefined;
    const retryIdentity = inputValue.idempotencyKey?.trim() || JSON.stringify({
      senderAgentId: sender.agentId,
      recipientAgentId: recipient.agentId,
      taskId,
      conversationId,
      kind,
      priority: inputValue.priority ?? "normal",
      summary,
      details: canonicalDetails,
      replyToMessageId: inputValue.replyToMessageId,
      supersedesMessageId: inputValue.supersedesMessageId,
      progressFingerprint,
      progressKind: inputValue.progressKind,
    });
    const idempotencyKey = safeId("a2a", `${sender.agentId}:${retryIdentity}`);
    // Preserve the original parent on retries. Only chain direct messages from this sender to this peer.
    const own = identity && inputValue.taskId ? input.getTask?.(inputValue.taskId) : undefined;
    const sibling = identity && taskId && own?.deliveredSession !== identity.sessionId && input.contextTasks
      && ownerRoots(input.contextTasks(),taskId).some(t => safeHandle(t.to) === safeHandle(identity.handle)
        && t.deliveredSession === identity.sessionId && (!t.targetSession || t.targetSession === identity.sessionId));
    const liveRoom = Boolean(sibling || sharedRoot || (identity && own?.to && !own.retiredAt
      && own.deliveredSession === identity.sessionId && safeHandle(own.to) === safeHandle(identity.handle)));
    const updates = (liveRoom || kind === "update") && !inputValue.replyToMessageId && taskId
      ? router.historyFor(recipient.agentId).filter(m => m.taskId === taskId && m.conversationId === conversationId
        && m.agentId === sender.agentId && (liveRoom || m.kind === "update") && m.recipient.kind === "agent") : [];
    const retry = updates.find(m => m.idempotencyKey === idempotencyKey);
    const parent = retry ? retry.replyToMessageId : inputValue.replyToMessageId ?? updates.at(-1)?.messageId;
    const raw = {
      schemaVersion: 1 as const,
      runId: roster.runId,
      branchId: sender.branchId,
      agentId: sender.agentId,
      ...(taskId ? { taskId } : {}),
      ...(conversationId ? { conversationId } : {}),
      // Every send has a stable message ID, including sends whose tool call
      // omitted an explicit idempotency key. That lets a retry after a lost
      // broker response resolve to the original durable peer-inbox task.
      messageId: safeId("message", `${sender.agentId}:${idempotencyKey}`),
      recipient: { kind: "agent" as const, agentId: recipient.agentId },
      kind,
      priority: inputValue.priority ?? "normal" as const,
      idempotencyKey,
      createdAt: now(),
      summary,
      ...(details ? { details } : {}),
      ...(parent ? { replyToMessageId: parent } : {}),
      ...(inputValue.supersedesMessageId ? { supersedesMessageId: inputValue.supersedesMessageId } : {}),
      ...(progressFingerprint && inputValue.progressKind ? { progressFingerprint, progressKind: inputValue.progressKind } : {}),
      replyDepth: parent ? (router.referenceFor(parent)?.replyDepth ?? 0) + 1 : 0,
    };
    let contextStore: TaskContextStore | undefined;
    if (taskId) {
      try {
        contextStore = contextFor(taskId, conversationId ?? safeId("conversation", taskId));
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "M9R could not restore the shared task state." };
      }
    }
    const replayOnly = !!contextStore && ["completed", "canceled"].includes(contextStore.snapshot().state)
      && kind !== "stop" && kind !== "supersede";
    const result = router.send(parseA2AMessage(raw), { allowSharedRoot: liveRoom, replayOnly });
    if (!result.ok) return result;
    if (replayOnly) return {...result, delivery: deliveries.get(result.message.messageId) ?? {state:"already-present",created:false}};
    if (taskId && contextStore && !persistContext(taskId, contextStore)) return { ok: false, error: contextPersistenceError(taskId) };
    const receipt = enqueueForRecipient(result.message, liveRoom);
    return { ...result, delivery: receipt };
  };

  const contextIdFor = (identity: VerifiedIdentity, taskId: string): string => {
    if (contexts.has(taskId) || !input.resolveSharedBroadcastRoot) return taskId;
    for (const agent of roster.agents) {
      if (safeHandle(agent.handle ?? agent.agentId) === safeHandle(identity.handle)) continue;
      const root = input.resolveSharedBroadcastRoot(taskId, identity, agent.handle ?? agent.agentId);
      if (root && contexts.has(root)) {
        contextAliases.set(taskId, root);
        return root;
      }
    }
    return taskId;
  };

  const writerTtl = 30_000;
  type WriterIdentity = { agentId: string; sessionId: string; expiresAt: number };
  const writers = new Map<string, { taskId: string; planRevision: number; holder: WriterIdentity; pending: Map<string, WriterIdentity>; inFlightStarts: number[] }>();
  /** A write whose caller never invoked finish() must not pin the writer forever (audit #18). */
  const inFlightTtl = 120_000;
  const writerKey = (taskId: string, surfaceId: string) => `${taskId}\0${surfaceId}`;
  const interestedAgents = (context: TaskContext, surfaceId: string) => new Set(context.windowLeases
    .filter((lease) => lease.surfaceId === surfaceId && lease.expiresAt > now())
    .map((lease) => lease.agentId));
  function liveWriter(taskId: string, surfaceId: string) {
    const key = writerKey(taskId, surfaceId);
    const writer = writers.get(key);
    if (!writer) return undefined;
    writer.inFlightStarts = writer.inFlightStarts.filter((startedAt) => now() - startedAt < inFlightTtl);
    const context = contexts.get(writer.taskId)?.snapshot();
    if (writer.inFlightStarts.length === 0 && (writer.holder.expiresAt <= now() || !context || context.state !== "active"
      || context.planRevision !== writer.planRevision || !interestedAgents(context, surfaceId).has(writer.holder.agentId))) {
      writers.delete(key);
      return undefined;
    }
    for (const [agentId, pending] of writer.pending) if (pending.expiresAt <= now()) writer.pending.delete(agentId);
    return writer;
  }
  function writerSnapshot(context: TaskContext): TaskContext {
    const windowWriters: NonNullable<TaskContext["windowWriters"]> = [];
    for (const [key, candidate] of writers) {
      if (candidate.taskId !== context.taskId) continue;
      const writer = liveWriter(candidate.taskId, key.slice(candidate.taskId.length + 1));
      if (!writer) continue;
      windowWriters.push({ surfaceId: key.slice(candidate.taskId.length + 1), agentId: writer.holder.agentId,
        expiresAt: writer.holder.expiresAt, pendingAgentIds: [...writer.pending.keys()] });
    }
    return { ...context, windowWriters: windowWriters.slice(-32) };
  }

  return {
    runId: roster.runId,
    roster,
    send(identity, inputValue) {
      return sendFromHandle(identity.handle, identity.provider, inputValue, identity);
    },
    sendFromHandle,
    deliveryFor(messageId) {
      return deliveries.get(messageId);
    },
    applyControl(control) {
      const context = contexts.get(control.taskId);
      if (!context) return { ok: false, error: `No active multiplayer task context exists for ${control.taskId}.` };
      const result = context.applyControl(control);
      if (!result.ok) return { ok: false, error: result.error, context: result.context };
      if (!persistContext(control.taskId, context)) return { ok: false, error: contextPersistenceError(control.taskId), context: result.context };
      return { ok: true, context: result.context };
    },
    recordProgress(taskId, witness) {
      const context = contexts.get(taskId);
      if (!context) return { ok: false, error: "No active multiplayer task context matches this progress witness." };
      const result = context.recordProgress(witness);
      if (!result.ok) return { ok: false, error: result.error, context: result.context };
      if (!persistContext(taskId, context)) return { ok: false, error: contextPersistenceError(taskId), context: result.context };
      return { ok: true, context: result.context };
    },
    readTaskContext(identity, taskId) {
      const sender = resolveSender(identity.handle, identity.provider);
      let context = contexts.get(contextIdFor(identity, taskId));
      if (sender && (!context || !context.snapshot().members.includes(sender.agentId)) && input.resolveSharedBroadcastRoot) {
        const peers = roster.agents.flatMap((agent) => {
          if (agent.agentId === sender.agentId) return [];
          const root = input.resolveSharedBroadcastRoot!(taskId, identity, agent.handle ?? agent.agentId);
          return root ? [{ agentId: agent.agentId, root }] : [];
        });
        const root = peers[0]?.root;
        if (root) {
          context = contextFor(root, safeId("conversation", root));
          context.addMembers([sender.agentId, ...peers.filter((peer) => peer.root === root).map((peer) => peer.agentId)], now());
          contextAliases.set(taskId, root);
          persistContext(root, context);
        }
      }
      if (!sender || !context || !context.snapshot().members.includes(sender.agentId)) {
        return { ok: false, error: `No shared task state is available to this agent for ${taskId}.` };
      }
      const contextId = context.snapshot().taskId;
      if (contextPersistenceErrors.has(contextId)) persistContext(contextId, context);
      return { ok: true, context: writerSnapshot(context.snapshot()) };
    },
    updateWindowWriter(identity, taskId, request) {
      const sender = resolveSender(identity.handle, identity.provider);
      const context = contexts.get(contextIdFor(identity, taskId))?.snapshot();
      if (!sender || !context || context.state !== "active" || !context.members.includes(sender.agentId)) {
        return { ok: false, error: "An active shared task membership is required to request or transfer the writer." };
      }
      const { surfaceId } = request;
      const key = writerKey(context.taskId, surfaceId);
      const interested = interestedAgents(context, surfaceId);
      const writer = liveWriter(context.taskId, surfaceId);
      const caller = { agentId: sender.agentId, sessionId: identity.sessionId, expiresAt: now() + writerTtl };
      const ownsWriter = writer?.holder.agentId === caller.agentId && writer.holder.sessionId === caller.sessionId;
      if (request.operation === "release") {
        if (!writer || !ownsWriter) return { ok: false, error: "Only the current writer session can release the writer." };
        if (writer.inFlightStarts.length) return { ok: false, error: "Wait for the current write to finish before releasing the writer." };
        if (writer.pending.size) return { ok: false, error: "A teammate has requested the writer. Grant their request to hand it off." };
        writers.delete(key);
      } else {
        if (interested.size < 2 || !interested.has(sender.agentId)) {
          return { ok: false, error: "At least two joined agents must claim interest in this same observed window before using writer handoff." };
        }
        if (request.operation === "request") {
          if (!writer) writers.set(key, { taskId: context.taskId, planRevision: context.planRevision, holder: caller, pending: new Map(), inFlightStarts: [] });
          else if (ownsWriter) writer.holder.expiresAt = caller.expiresAt;
          else if (writer.holder.agentId === caller.agentId) return { ok: false, error: "Another session of this agent holds the writer." };
          else writer.pending.set(caller.agentId, caller);
        } else {
          if (!writer || !ownsWriter) return { ok: false, error: "Only the current writer session can grant a handoff." };
          if (writer.inFlightStarts.length) return { ok: false, error: "Wait for the current write to finish before granting the handoff." };
          const recipient = writer.pending.get(request.agentId);
          if (!recipient || !interested.has(recipient.agentId)) return { ok: false, error: "The recipient needs a live request and interest in this window." };
          writer.holder = { ...recipient, expiresAt: now() + writerTtl };
          writer.pending.delete(recipient.agentId);
        }
      }
      return { ok: true, context: writerSnapshot(context) };
    },
    beginWindowWrite(identity, taskId, surfaceId) {
      const sender = resolveSender(identity.handle, identity.provider);
      const context = contexts.get(contextIdFor(identity, taskId))?.snapshot();
      // A writer marker only gates participants that have both joined this task and
      // explicitly expressed live interest in the same window. Other task/window use
      // does not inherit this task's handoff state.
      if (!sender || !context || context.state !== "active" || !context.members.includes(sender.agentId)
        || interestedAgents(context, surfaceId).size < 2) return { ok: true };
      const writer = liveWriter(context.taskId, surfaceId);
      if (!writer || writer.planRevision !== context.planRevision
        || writer.holder.expiresAt <= now() || writer.holder.agentId !== sender?.agentId || writer.holder.sessionId !== identity.sessionId) {
        const holder = writer?.holder.agentId;
        return { ok: false, error: `Shared window ${surfaceId} ${holder ? `has active writer ${holder}` : "requires an active writer"}. Use m9r_task_update writer.request and wait for the handoff before writing.` };
      }
      const startedAt = now();
      writer.inFlightStarts.push(startedAt);
      let finished = false;
      return { ok: true, finish: () => {
        if (finished) return;
        finished = true;
        const index = writer.inFlightStarts.indexOf(startedAt);
        if (index !== -1) writer.inFlightStarts.splice(index, 1);
      } };
    },
    updateTaskBoard(identity, request) {
      const sender = resolveSender(identity.handle, identity.provider);
      const contextId = contextIdFor(identity, request.taskId);
      const context = contexts.get(contextId);
      if (!sender || !context || !context.snapshot().members.includes(sender.agentId)) {
        return { ok: false, error: `No shared task state is available to this agent for ${request.taskId}.` };
      }
      const result = context.updateAgentBoard(sender.agentId, {
        ...(request.intent === undefined ? {} : { intent: redactSecrets(request.intent.trim()).slice(0, 280) }),
        ...(request.goal === undefined ? {} : { goal: redactSecrets(request.goal.trim()).slice(0, 280) }),
        ...(request.lease ? { lease: { ...request.lease, ...(request.lease.label ? { label: redactSecrets(request.lease.label).slice(0, 280) } : {}) } } : {}),
        ...(request.result ? { result: { resultId: request.result.resultId, summary: redactSecrets(request.result.summary.trim()).slice(0, 280) } } : {}),
      }, now());
      if (!result.ok) return { ok: false, error: result.error, context: result.context };
      if (!persistContext(contextId, context)) return { ok: false, error: contextPersistenceError(contextId), context: result.context };
      return { ok: true, context: result.context };
    },
    async flushTaskContext(taskId) {
      const contextId = contexts.has(taskId) ? taskId : contextAliases.get(taskId) ?? taskId;
      await pendingContextWrites.get(contextId);
      const error = contextPersistenceErrors.get(contextId);
      return error ? { ok: false, error: contextPersistenceError(contextId) } : { ok: true };
    },
    claimWork(identity, request) {
      const sender = resolveSender(identity.handle, identity.provider);
      const contextId = contextIdFor(identity, request.taskId);
      const context = contexts.get(contextId);
      if (!sender || !context || !context.snapshot().members.includes(sender.agentId)) {
        return { ok: false, error: `No shared task state is available to this agent for ${request.taskId}.` };
      }
      const snapshot = context.snapshot();
      if (snapshot.state !== "active") return { ok: false, error: `Shared task ${request.taskId} is ${snapshot.state}; no new work can be claimed until it becomes active.` };
      const assignment: TaskAssignment = {
        assignmentId: request.assignmentId,
        workKey: request.workKey,
        agentId: sender.agentId,
        planRevision: snapshot.planRevision,
        status: "claimed",
        summary: redactSecrets(request.summary.trim()).slice(0, 280),
        updatedAt: Math.max(snapshot.updatedAt, now()),
      };
      const result = context.claimAssignment(assignment);
      if (!result.ok) return { ok: false, error: result.error, context: result.context };
      if (!persistContext(contextId, context)) return { ok: false, error: contextPersistenceError(contextId), context: result.context };
      return { ok: true, duplicate: result.duplicate, context: result.context };
    },
    completeWork(identity, taskId, assignmentId) {
      const sender = resolveSender(identity.handle, identity.provider);
      const contextId = contextIdFor(identity, taskId);
      const context = contexts.get(contextId);
      const assignment = context?.snapshot().assignments.find((item) => item.assignmentId === assignmentId);
      if (!sender || !context || !assignment || assignment.agentId !== sender.agentId) {
        return { ok: false, error: "This shared-work assignment is not owned by this agent." };
      }
      if (["completed", "canceled"].includes(context.snapshot().state) && assignment.status !== "completed") {
        return { ok: false, error: "A terminal shared task cannot complete an unfinished assignment." };
      }
      const result = context.completeAssignment(assignmentId, now());
      if (!result.ok) return { ok: false, error: result.error, context: result.context };
      if (!persistContext(contextId, context)) return { ok: false, error: contextPersistenceError(contextId), context: result.context };
      return { ok: true, duplicate: result.duplicate, context: result.context };
    },
    releaseWork(identity, taskId, assignmentId) {
      const sender = resolveSender(identity.handle, identity.provider);
      const contextId = contextIdFor(identity, taskId);
      const context = contexts.get(contextId);
      const assignment = context?.snapshot().assignments.find((item) => item.assignmentId === assignmentId);
      if (!sender || !context || !assignment || assignment.agentId !== sender.agentId) {
        return { ok: false, error: "This shared-work assignment is not owned by this agent." };
      }
      if (assignment.status === "completed") return { ok: false, error: "Completed shared work cannot be released." };
      if (["completed", "canceled"].includes(context.snapshot().state) && assignment.status !== "released") {
        return { ok: false, error: "A terminal shared task cannot release an active assignment." };
      }
      const prior = assignment.status;
      const snapshot = context.releaseAssignment(assignmentId, now());
      if (!persistContext(contextId, context)) return { ok: false, error: contextPersistenceError(contextId), context: snapshot };
      return { ok: true, duplicate: prior === "released", context: snapshot };
    },
    snapshot() {
      return { roster, a2a: router.history(), tasks: [...contexts.values()].map((context) => context.snapshot()), run: coordinator.snapshot() };
    },
    subscribe(listener) { subscribers.add(listener); return () => { subscribers.delete(listener); }; },
    setDelivery(next) { delivery = next; },
  };
}

