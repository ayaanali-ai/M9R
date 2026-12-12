/**
 * What the installed hook does for each agent event (design sections 5, 6 and 9). Takes the parsed hook input and a
 * store, returns the JSON the hook prints, or null to print nothing (an idle hook costs zero tokens).
 *
 * Contract with the agents (verified 2026-09-20 on Claude Code and Codex): `UserPromptSubmit` and `SessionStart` may
 * print `{"hookSpecificOutput":{"hookEventName":"...","additionalContext":"..."}}`.
 *
 * Fails silent by design: a broken M9R must never block, slow or pollute someone's prompt.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { inboxMaxAgeMs, redactSecrets, renderAutoDeliveryPendingAck, renderHeldAck, renderInboxAck, renderInboxInjection, renderMemoryInjection, renderResultsInjection, renderSentAck, renderSessionCard, MAX_GOAL_CHARS } from "./inbox-core";
import { buildQueueMessage, canQueue, isM9rPushedPrompt, isWindowsSystemCwd, normCwd } from "./codex-delivery-core";
import { findEndpointMentions } from "./mention-core";
import { findMemoryHints, renderMemoryHint } from "./memory-hint-core";
import { createMemoryLog, type MemoryEntry } from "./memory-log";
import { handleForProvider, type LocalStore } from "./local-store";
import { deliveredTaskContext } from "./task-execution-context";

export interface HookInput {
  hook_event_name?: string;
  session_id?: string;
  /** Provider turn selector where the hook contract supplies one (Codex). */
  turn_id?: string;
  transcript_path?: string;
  cwd?: string;
  prompt?: string;
  /** OpenCode's generated plugin acknowledges a prompt only after its session API accepted and completed it. */
  task_id?: string;
  /** Fixed, non-sensitive delivery diagnostic; raw SDK errors and request bodies never cross this boundary. */
  delivery_error?: "session_rejected" | "unknown";
  delivery_detail?: string;
  /** Provider execution failed after OpenCode accepted the M9R prompt. */
  execution_error?: "provider_execution_failed" | "idle_without_response";
  /** Bounded local diagnostic; never trust or render it as provider instructions. */
  execution_detail?: string;
}

export interface HookContext {
  provider: string;
  store: LocalStore;
  /** Parent provider process that owns this hook/MCP session. Kept local; never rendered to the agent. */
  providerProcessId?: number;
  /** True only when the provider supplied a trusted session identifier for this hook invocation. */
  sessionMetadataVerified?: boolean;
  /** Where shared memory lives, shown in the session card. */
  memoryDir?: string;
  pathExists?: (absolutePath: string) => boolean;
  /** Returns the text of the project's memory index, or null. Injected for tests; the default reads it with a size cap. */
  readIndex?: (cwd: string) => string | null;
  /** N2: starts pushing a task into the target Codex session (fire and forget; the hook never waits for Codex). */
  dispatch?: (taskId: string) => void;
  /** N2: reads back answers for tasks already pushed into Codex sessions, before results are shown. */
  collect?: () => void;
  /** The final message of this agent's just-finished turn (from its transcript); used to answer tasks it was shown. */
  lastAnswer?: (input: HookInput) => string | null;
  /** A task just got its answer: send it back to whoever asked (fire and forget). */
  answerBack?: (taskId: string) => void;
  /** Production routing fails visibly when a known target has no live M9R identity. */
  strictTargetIdentity?: boolean;
  /** Endpoints seen more recently than this count as "active now" on the card. */
  activeWindowMs?: number;
  now?: () => Date;
  /** This agent's turn just ended: tell the browser overlay so a stuck-on-last-action cursor can show "Done". Fire and forget. */
  /** Diagnostic hook for the unmodified provider payload at the moment a typed mention is routed. */
  captureMentionInput?: (input: HookInput, targets: readonly string[], rawPayload?: string) => void;
  /** A durable task was created; visual cursor priming is fire-and-forget and must never block delivery. */
  onTaskCreated?: (taskId: string, to: string) => void;
  /** Exact stdin bytes decoded as UTF-8 by m9r-hook, only forwarded to an explicit diagnostic capture. */
  rawPayload?: string;
  /** The bounded global+persona memory slice for this agent, injected at SessionStart. Injected for tests; defaults to a real read from the store root. */
  memorySlice?: (self: string) => readonly MemoryEntry[];
}

/** Top MEMORY_SLICE_ITEMS of global ∪ persona:<self>, merged newest-first -- the free, no-search-needed default path. */
const MEMORY_SLICE_ITEMS = 12;
function defaultMemorySlice(root: string, self: string): readonly MemoryEntry[] {
  const log = createMemoryLog(root);
  const merged = [...log.list("global"), ...log.list(`persona:${self}`)];
  merged.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return merged.slice(0, MEMORY_SLICE_ITEMS);
}

type AdditionalContext = { hookSpecificOutput: { hookEventName: string; additionalContext: string } };

const out = (event: string, text: string): AdditionalContext | null =>
  text ? { hookSpecificOutput: { hookEventName: event, additionalContext: text } } : null;

const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 24);

/**
 * The installed broker and hook entrypoints live under the per-user M9R home
 * (normally ~/.m9r).  A provider can inherit that folder as process.cwd()
 * when M9R launches it, but that is install state, never the user's project.
 * Keep that path out of task/session routing; a real project cwd remains
 * folder-scoped exactly as before.
 */
function projectCwdForStore(store: Pick<LocalStore, "root">, cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  // A provider launched by a shortcut or a shell with no project can inherit
  // Windows' system directory. It is OS state, never an M9R project, and must
  // not pin an identity or an @mention to C:\\Windows\\System32.
  if (isWindowsSystemCwd(cwd)) return undefined;
  const root = normCwd(store.root);
  const candidate = normCwd(cwd);
  return root && (candidate === root || candidate.startsWith(`${root}/`)) ? undefined : cwd;
}

/**
 * Reconnect a provider-owned session that is still known locally but did not
 * republish its M9R identity after an update or process replacement. The
 * session id is supplied by the provider hook, so this never guesses between
 * multiple sessions. Ambiguous, revoked, or otherwise unrecoverable state
 * remains fail-closed.
 */
async function identityForProviderSession(
  ctx: Pick<HookContext, "provider" | "providerProcessId" | "store">,
  handle: string,
  sessionId: string,
  cwd: string | undefined,
): Promise<string | null> {
  const current = ctx.store.identityTokenFor(handle, sessionId);
  // A live provider hook is also the reconnect signal. Refresh the exact
  // session's process claim even when its durable identity already exists;
  // otherwise an updated/restarted provider keeps a stale owner PID forever.
  // Without a verified provider PID, do not overwrite a good claim with an
  // ownerless one merely because an older adapter invoked this helper.
  if (current && ctx.providerProcessId === undefined) return current;
  try {
    await ctx.store.reconcileLiveProviderConnection({
      provider: ctx.provider,
      sessionId,
      ...(cwd ? { cwd } : {}),
      ...(ctx.providerProcessId !== undefined ? { processId: ctx.providerProcessId } : {}),
    });
  } catch {
    return current;
  }
  return ctx.store.identityTokenFor(handle, sessionId) ?? current;
}

/** The task's goal is what the human wrote, minus the routing token, so the target reads a clean request. */
function goalFor(prompt: string, handle: string): string {
  // Claude Code wraps pasted text in <pasted_content ...> tags; they are not part of what the person asked.
  return prompt.replace(/<\/?pasted_content[^>]*>/gi, " ").replace(new RegExp(`@${handle}\\b`, "gi"), "").replace(/[ \t]{2,}/g, " ").trim();
}

function readMemoryIndex(cwd: string): string | null {
  try {
    const path = join(cwd, ".m9r", "memory", "index.md");
    return statSync(path).size <= 96_000 ? readFileSync(path, "utf8") : null;
  } catch {
    return null;
  }
}

/**
 * Human-typed mentions become tasks. Never our own handle; never an existing file or folder. Shared by the hook and the
 * hook-free Codex watcher, and does nothing else (no inbox, no results), so the watcher can call it without side effects on Codex.
 * Returns the "sent" acknowledgements the hook shows to the agent.
 */
export async function routeTypedMentions(input: HookInput, ctx: Pick<HookContext, "provider" | "store" | "pathExists" | "dispatch" | "strictTargetIdentity" | "captureMentionInput" | "rawPayload" | "onTaskCreated">): Promise<{ acks: string[]; tasks: Array<{ id: string; to: string }> }> {
  const self = handleForProvider(ctx.provider);
  const prompt = input.prompt ?? "";
  // Keep this helper safe when an adapter calls it directly (the hook path
  // also checks this before invoking it). A delivered task's body may contain
  // ordinary @mentions and must not become a second outbound task.
  if (deliveredTaskContext(ctx.store, {
    handle: self,
    provider: ctx.provider,
    sessionId: input.session_id,
    taskId: input.task_id,
    prompt,
  })) return { acks: [], tasks: [] };
  const cwd = input.cwd ?? process.cwd();
  const exists = ctx.pathExists ?? existsSync;
  const acks: string[] = [];
  const tasks: Array<{ id: string; to: string }> = [];
  const projectCwd = projectCwdForStore(ctx.store, input.cwd);
  await ctx.store.registerEndpoint({ provider: ctx.provider, sessionId: input.session_id, cwd: projectCwd });
  // Handles inside pasted text (old test chatter, logs) were never addressed to anyone, so only what the person typed routes.
  // Text another agent sent into this session (a subagent report, a notification) is not the person typing, so it never routes.
  // A prompt M9R pushed in ("[M9R T3] Task from @claude ...") names its sender; routing that would bounce it back.
  const providerGeneratedPrompt = isM9rPushedPrompt(prompt);
  const targets = providerGeneratedPrompt || /<(?:agent-message|task-notification|cross-session-message)/.test(prompt) ? [] : findEndpointMentions(prompt.replace(/<pasted_content[^>]*>[\s\S]*?<\/pasted_content[^>]*>/gi, " "), {
    aliases: ctx.store.knownAliases().filter((a) => a !== self),
    pathExists: (token) => exists(resolve(join(cwd, token))),
  });
  if (targets.length) {
    try { ctx.captureMentionInput?.({ ...input, cwd: projectCwd }, targets, ctx.rawPayload); }
    catch { /* diagnostics cannot block delivery */ }
  }
  for (const to of targets) {
    const goal = goalFor(prompt, to);
    if (!goal) continue;
    const enforceIdentity = ctx.strictTargetIdentity === true;
    const knownTargetSessions = enforceIdentity ? ctx.store.sessionsFor(to, projectCwd) : [];
    const identityTargetSessions = enforceIdentity ? ctx.store.sessionsWithIdentity(to, projectCwd) : [];
    const targetSession = enforceIdentity && knownTargetSessions.length > 0 && identityTargetSessions.length === 1 ? identityTargetSessions[0].sessionId : undefined;
    const { task, created } = await ctx.store.addTask({ from: self, to, goal: goal.slice(0, MAX_GOAL_CHARS * 2), origin: "human_typed", ...(projectCwd ? { cwd: projectCwd } : {}), fromSession: input.session_id, ...(targetSession ? { targetSession } : {}), idempotencyKey: sha(`${input.session_id ?? ""}|${to}|${prompt}`) });
    if (enforceIdentity && created && identityTargetSessions.length === 0) {
      const reason = `@${to} has no session with an active M9R identity right now; M9R will deliver this owner task automatically when the target session reconnects.`;
      // An owner-typed task is already authorized. A missing provider
      // identity is a transient lifecycle state, not a delivery failure, so
      // retain the task as pollable instead of forcing a resend or fresh task.
      await ctx.store.setDelivery(task.id, { state: "deferred", error: reason });
      acks.push(renderHeldAck(task.id, to, false));
      tasks.push({ id: task.id, to });
      // Cursor presentation is independent of transport readiness. The
      // callback may show the target immediately when a known session is
      // available, or no-op until SessionStart can resolve the reconnecting
      // session; either way it must not be gated behind successful delivery.
      try { ctx.onTaskCreated?.(task.id, to); } catch { /* visual presentation never blocks durable routing */ }
      continue;
    }
    if (enforceIdentity && created && identityTargetSessions.length > 1 && !targetSession) {
      const reason = `@${to} has multiple authenticated sessions in this folder; M9R will not guess. Aim the task at one session and retry.`;
      await ctx.store.setDelivery(task.id, { state: "failed", error: reason });
      acks.push(`M9R could not deliver your message to @${to}: ${reason}`);
      tasks.push({ id: task.id, to });
      continue;
    }
    // Codex is pushed by its queue adapter. OpenCode's installed plugin and
    // Claude's resident resume adapter both own a provider-native transport;
    // mark their work deferred so the resident feed pump can claim it exactly
    // once. The normal hook/inbox path remains the safe fallback if an adapter
    // is unavailable. A target without an identity waits until it connects.
    const residentAdapter = to === "claude" || to === "opencode";
    if (residentAdapter && created && canQueue(task)) {
      await ctx.store.setDelivery(task.id, {
        state: "deferred",
        ...(targetSession ? { threadId: targetSession } : {}),
      });
    }
    const pushed = created && to === "codex" && canQueue(task) && ctx.dispatch !== undefined;
    if (!pushed && created) {
      const live = ctx.store.sessionsWithIdentity(to, projectCwd);
      acks.push(live.length > 0
        ? residentAdapter ? renderAutoDeliveryPendingAck(task.id, to, false) : renderInboxAck(task.id, to, false)
        : renderHeldAck(task.id, to, false));
    } else {
      acks.push(renderSentAck(task.id, to, false));
    }
    tasks.push({ id: task.id, to });
    if (created) {
      try { ctx.onTaskCreated?.(task.id, to); } catch { /* cursor presentation is visual-only and never blocks routing */ }
    }
    if (pushed) ctx.dispatch?.(task.id);
  }
  return { acks, tasks };
}

export async function handleHookEvent(input: HookInput, ctx: HookContext): Promise<AdditionalContext | null> {
  try {
    const event = input.hook_event_name ?? "";
    const self = handleForProvider(ctx.provider);
    const now = (ctx.now ?? (() => new Date()))();
    const activeWindow = ctx.activeWindowMs ?? 10 * 60_000;
    const projectCwd = projectCwdForStore(ctx.store, input.cwd);

    if (event === "SessionStart") {
      await ctx.store.registerEndpoint({ provider: ctx.provider, sessionId: input.session_id, cwd: projectCwd });
      const others = ctx.store.listEndpoints().filter((e) => e.handle !== self && now.getTime() - Date.parse(e.lastSeenAt) < activeWindow).map((e) => ({ handle: e.handle }));
      const pending = input.session_id
        ? renderInboxInjection(ctx.store.tasksForSession(self, input.session_id), ctx.store.cursorFor(self, input.session_id, projectCwd), { now: now.getTime() }).includedIds.length
        : renderInboxInjection(ctx.store.tasksFor(self), ctx.store.cursorFor(self, input.session_id, projectCwd), { now: now.getTime() }).includedIds.length;
      // Only mention memory if the index file really exists here (the earlier card pointed at a file that did not).
      const memoryDir = ctx.memoryDir ?? (projectCwd && (ctx.pathExists ?? existsSync)(join(projectCwd, ".m9r", "memory", "index.md")) ? ".m9r/memory" : undefined);
      await ctx.store.sweepExpired();
      const awaitingApproval = ctx.store.pendingApprovals().length;
      // Some providers repeat SessionStart when they resume or restore an existing conversation. Keep the token
      // stable for that same session so an earlier SessionStart card still authenticates; only mint a new token
      // when this session has no active identity (for example, after an explicit revoke).
      const identityToken = input.session_id
        ? ctx.store.identityTokenFor(self, input.session_id) ?? (await ctx.store.issueIdentity(self, ctx.provider, input.session_id)).token
        : undefined;
      if (input.session_id && ctx.providerProcessId !== undefined) {
        await ctx.store.issueConnectionClaim({
          handle: self,
          provider: ctx.provider,
          sessionId: input.session_id,
          cwd: projectCwd,
          ownerProcessId: ctx.providerProcessId,
        });
      }
      // A reconnecting provider must not need a manual `m9r_inbox` call just
      // to receive work that was already typed or approved by the owner. The
      // session-start hook is a trusted provider boundary, so claim at most
      // the first eligible item for this exact session and inject one bounded
      // task record. The short durable task id is required so the provider can
      // report its result to the exact work item; it is not a provider session
      // id and carries no resume authority. OpenCode has a stronger resident poller that
      // inserts a real prompt into its live session; leaving it on that path
      // avoids racing two delivery mechanisms.
      let sessionStartWork = "";
      if (input.session_id && self !== "opencode") {
        const cursor = ctx.store.cursorFor(self, input.session_id, projectCwd);
        const preview = renderInboxInjection(ctx.store.tasksForSession(self, input.session_id), cursor, {
          includePending: false,
          includeTaskIds: true,
          items: 1,
          now: now.getTime(),
        });
        if (preview.includedIds.length > 0) {
          const claimed = await ctx.store.claimInboxTasks(self, input.session_id, preview.includedIds, projectCwd);
          sessionStartWork = renderInboxInjection(claimed, -1, {
            includePending: false,
            includeTaskIds: true,
            items: 1,
            now: now.getTime(),
          }).text;
        }
      }
      // Managed MCP connections bind privately through the provider parent PID. The old
      // token card remains only for legacy/unmanaged adapters during migration.
      const card = renderSessionCard({ handle: self, others, pendingCount: pending, awaitingApproval, memoryDir, identityToken: ctx.providerProcessId === undefined ? identityToken : undefined });
      const recoveryTasks = input.session_id ? ctx.store.tasksForSession(self, input.session_id).filter(task =>
        (task.targetSession ?? task.deliveredSession) === input.session_id && task.deliveredAt && !task.retiredAt
        && !task.resultSummary && task.receipt?.state !== "canceled" && task.receipt?.state !== "paused"
        && (task.approval === "approved" || task.approval === "not_needed")) : [];
      // A compaction/resume hook restores existing state without redelivering work.
      const recovery = recoveryTasks.length === 1 ? ctx.store.renderWorkingContextForTask(recoveryTasks[0].id)
        : recoveryTasks.length > 1 ? "M9R has several open tasks. Recover m9r_working_context for the exact current task; do not replay all open work." : "";
      const memory = renderMemoryInjection((ctx.memorySlice ?? ((s) => defaultMemorySlice(ctx.store.root, s)))(self));
      return out(event, [card, sessionStartWork, recovery, memory].filter(Boolean).join("\n\n"));
    }

    // The OpenCode plugin polls independently of user prompts, then inserts an approved task as a real prompt into
    // this exact live session. Never choose an arbitrary session when the task wasn't explicitly pinned.
    if (event === "OpenCodePoll") {
      if (self !== "opencode" || !input.session_id) return null;
      const sessionId = input.session_id;
      // Identity tokens outlive terminal sessions. Only recent sessions may compete
      // for an unpinned task; otherwise a closed terminal blocks delivery forever.
      await ctx.store.registerEndpoint({ provider: ctx.provider, sessionId, cwd: projectCwd });
      const identityToken = await identityForProviderSession(ctx, self, sessionId, projectCwd);
      if (!identityToken) return null;
      const sessions = ctx.store.sessionsWithIdentity(self, projectCwd)
        .filter((session) => now.getTime() - Date.parse(session.lastSeenAt) < activeWindow);
      if (!sessions.some((session) => session.sessionId === sessionId)) return null;
      const cursor = ctx.store.cursorFor(self, sessionId, projectCwd);
      const maxAge = inboxMaxAgeMs();
      const task = ctx.store.tasksForSession(self, sessionId)
        .filter((candidate) => candidate.seq > cursor
          && canQueue(candidate)
          && !candidate.resultSummary
          && (!candidate.delivery || candidate.delivery.state === "deferred")
          && (candidate.targetSession === sessionId || (!candidate.targetSession && sessions.length === 1))
          && (!candidate.cwd || (projectCwd && normCwd(candidate.cwd) === normCwd(projectCwd)))
          && Number.isFinite(Date.parse(candidate.createdAt))
          && now.getTime() - Date.parse(candidate.createdAt) >= 0
          && now.getTime() - Date.parse(candidate.createdAt) <= maxAge)
        .sort((left, right) => left.seq - right.seq)[0];
      if (!task) return null;
      const claimed = await ctx.store.claimOpenCodeTask(task.id, {
        sessionId,
        identityToken,
        cwd: projectCwd,
        activeWindowMs: activeWindow,
        maxAgeMs: maxAge,
      });
      if (!claimed) return null;
      return out(event, JSON.stringify({ task_id: claimed.id, prompt: buildQueueMessage(claimed, identityToken) }));
    }

    // An OpenCode prompt is recorded as accepted only after the asynchronous provider API accepts it.
    // Acceptance does not claim that the agent has begun or completed the task.
    if (event === "OpenCodeDelivered") {
      if (self !== "opencode" || !input.session_id || !/^T\d{1,12}$/.test(input.task_id ?? "")) return null;
      const sessionId = input.session_id;
      await ctx.store.registerEndpoint({ provider: ctx.provider, sessionId, cwd: projectCwd });
      const identityToken = await identityForProviderSession(ctx, self, sessionId, projectCwd);
      if (!identityToken) return null;
      const sessions = ctx.store.sessionsWithIdentity(self, projectCwd)
        .filter((session) => now.getTime() - Date.parse(session.lastSeenAt) < activeWindow);
      if (!sessions.some((session) => session.sessionId === sessionId)) return null;
      const task = ctx.store.getTask(input.task_id!);
      // An acknowledgement is still part of the initial delivery window. An
      // old task may remain in state for history, but a delayed/legacy plugin
      // must never turn that historical row into new queued work.
      const createdAt = task ? Date.parse(task.createdAt) : Number.NaN;
      const ageMs = now.getTime() - createdAt;
      if (!task || task.to !== self || !Number.isFinite(createdAt) || ageMs < 0 || ageMs > inboxMaxAgeMs()) return null;
      if (task.delivery?.threadId !== sessionId
        || !(task.targetSession === sessionId || (!task.targetSession && sessions.length === 1))
        || (task.cwd && (!projectCwd || normCwd(task.cwd) !== normCwd(projectCwd)))) return null;
      const settled = await ctx.store.settleOpenCodeTask(task.id, sessionId, identityToken, { state: "queued" });
      return settled ? out(event, JSON.stringify({ accepted: true, task_id: task.id })) : null;
    }

    // A prompt rejection is terminal; transport ambiguity is recorded separately. Neither state is replayed.
    if (event === "OpenCodeDeliveryFailed") {
      if (self !== "opencode" || !input.session_id || !/^T\d{1,12}$/.test(input.task_id ?? "")) return null;
      const sessionId = input.session_id;
      await ctx.store.registerEndpoint({ provider: ctx.provider, sessionId, cwd: projectCwd });
      const identityToken = await identityForProviderSession(ctx, self, sessionId, projectCwd);
      if (!identityToken) return null;
      const sessions = ctx.store.sessionsWithIdentity(self, projectCwd)
        .filter((session) => now.getTime() - Date.parse(session.lastSeenAt) < activeWindow);
      if (!sessions.some((session) => session.sessionId === sessionId)) return null;
      const task = ctx.store.getTask(input.task_id!);
      if (!task || task.to !== self || task.delivery?.threadId !== sessionId) return null;
      const rejected = input.delivery_error === "session_rejected";
      const diagnostic = (rejected ? "OpenCode rejected the task prompt." : "OpenCode could not confirm task delivery.")
        + (typeof input.delivery_detail === "string" ? ` ${redactSecrets(input.delivery_detail).slice(0, 240)}` : "");
      const settled = await ctx.store.settleOpenCodeTask(task.id, sessionId, identityToken, {
        state: rejected ? "failed" : "uncertain",
        error: diagnostic,
      });
      return settled ? out(event, JSON.stringify({ accepted: true, task_id: task.id })) : null;
    }

    // OpenCode accepts promptAsync before its provider/model loop resolves. A
    // later provider failure is terminal for the claimed task, but it is not a
    // transport uncertainty and must never be replayed.
    if (event === "OpenCodeExecutionFailed") {
      if (self !== "opencode" || !input.session_id || !/^T\d{1,12}$/.test(input.task_id ?? "")) return null;
      const sessionId = input.session_id;
      await ctx.store.registerEndpoint({ provider: ctx.provider, sessionId, cwd: projectCwd });
      const identityToken = await identityForProviderSession(ctx, self, sessionId, projectCwd);
      if (!identityToken) return null;
      const sessions = ctx.store.sessionsWithIdentity(self, projectCwd)
        .filter((session) => now.getTime() - Date.parse(session.lastSeenAt) < activeWindow);
      if (!sessions.some((session) => session.sessionId === sessionId)) return null;
      const task = ctx.store.getTask(input.task_id!);
      if (!task || task.to !== self || task.delivery?.threadId !== sessionId) return null;
      const detail = typeof input.execution_detail === "string" && input.execution_detail.trim().length > 0
        ? input.execution_detail.trim().slice(0, 200)
        : "OpenCode reported a provider execution failure.";
      const settled = await ctx.store.settleOpenCodeTask(task.id, sessionId, identityToken, {
        state: "failed",
        error: `OpenCode provider execution failed: ${detail}`,
      });
      return settled ? out(event, JSON.stringify({ accepted: true, task_id: task.id })) : null;
    }

    // OpenCode's session.idle event uses this narrow event to close only the
    // exact provider turn. It must not run Stop's result/answer bookkeeping.
    if (event === "ProviderTurnEnd") {
      if (input.session_id && ctx.providerProcessId !== undefined) {
        await ctx.store.endProviderTurn({
          provider: ctx.provider,
          sessionId: input.session_id,
          processId: ctx.providerProcessId,
          ...(input.turn_id ? { turnId: input.turn_id } : {}),
        });
      }
      return null;
    }

    // Codex fires Interrupt for a canceled active turn; Stop is not guaranteed
    // on abort/error. Use its exact turn id so a delayed old hook cannot close
    // a newer turn in the same session.
    if (event === "Interrupt") {
      if (input.session_id && ctx.providerProcessId !== undefined) {
        await ctx.store.endProviderTurn({
          provider: ctx.provider,
          sessionId: input.session_id,
          processId: ctx.providerProcessId,
          ...(input.turn_id ? { turnId: input.turn_id } : {}),
        });
      }
      return null;
    }

    if (event === "SessionEnd") {
      // SessionEnd has no turn id. Closing only this provider session and its
      // verified host process is safe even if sibling sessions share the PID.
      if (input.session_id && ctx.providerProcessId !== undefined) {
        await ctx.store.endProviderTurn({ provider: ctx.provider, sessionId: input.session_id, processId: ctx.providerProcessId });
      }
      return null;
    }

    // A turn finished. If this session was shown tasks other agents sent, its final message is the answer: record it and send it back.
    if (event === "Stop") {
      if (input.session_id && ctx.providerProcessId !== undefined) {
        await ctx.store.endProviderTurn({
          provider: ctx.provider,
          sessionId: input.session_id,
          processId: ctx.providerProcessId,
          ...(input.turn_id ? { turnId: input.turn_id } : {}),
        });
      }
      // A Stop hook is a provider-turn boundary, not task evidence. Older code
      // attached the same final answer to every recently delivered task when
      // the adapter omitted a task reference. That polluted the ledger and
      // made an unrelated user turn look like successful work. Close without a
      // visible task id only when this session has exactly one waiting task;
      // multiple waiting tasks remain open rather than being guessed.
      const waiting = ctx.store.awaitingAnswerFrom(self, input.session_id);
      const task = input.task_id
        ? waiting.find((candidate) => candidate.id === input.task_id)
        : waiting.length === 1 ? waiting[0] : undefined;
      if (!task || !ctx.lastAnswer) return null;
      const text = ctx.lastAnswer(input);
      if (!text) return null;
      // This is a direct A2A question-and-answer, not a multi-step work item
      // with a notion of partial completion -- the finished turn's prose IS
      // the whole answer. Pass the explicit "completed" report so setResult's
      // no-report default (task-completion-contract.ts, 2026-11-01) does not
      // classify a plain-text answer as unconfirmed/incomplete; without this,
      // no Stop-hook answer could ever reach resultSummary, only "uncertain".
      await ctx.store.setResult(task.id, text, { status: "completed", remainingWork: [] });
      ctx.answerBack?.(task.id);
      return null;
    }

    // A tool result is not a task-delivery channel: Claude receives that output as tool data,
    // not as a new user turn, and may not act on it. In particular it must never claim an
    // inbox task or advance a cursor here. Real inbox delivery happens at UserPromptSubmit.
    if (event === "PostToolUse") {
      return null;
    }

    if (event === "UserPromptSubmit") {
      const prompt = input.prompt ?? "";
      const cwd = projectCwd ?? input.cwd ?? process.cwd();
      const parts: string[] = [];

      // SessionStart is a one-time provider event, but the local state can be
      // recovered or reinstalled while a provider session remains open. Heal
      // that split-brain state on the next trusted provider prompt so an
      // already-open Codex session does not stay permanently unable to receive
      // governed work. OpenCode has its own persistent SessionStart poller.
      const knownSession = input.session_id
        ? ctx.store.sessionsFor(self, projectCwd).some((session) => session.sessionId === input.session_id)
        : false;
      const trustedSessionMetadata = ctx.sessionMetadataVerified === true || ctx.providerProcessId !== undefined;
      const sessionWasRevoked = input.session_id ? ctx.store.identityWasRevoked(self, input.session_id) : false;
      const hasPendingWorkForSession = input.session_id
        ? ctx.store.pendingWorkFor(self, input.session_id).length > 0
        : false;
      // Codex's prompt hook can expose an incidental app/process id before its
      // SessionStart record exists. A real provider PID is an equally strong
      // proof for recovery; otherwise require the known Codex session boundary.
      // If there is no delegated work waiting, a verified prompt may establish
      // the identity; when work is waiting, require the known session boundary
      // so an incidental app id cannot claim someone else's inbox.
      const canHealIdentity = trustedSessionMetadata
        && (self !== "codex" || knownSession || ctx.providerProcessId !== undefined || !hasPendingWorkForSession);
      if (input.session_id && canHealIdentity && !sessionWasRevoked) {
        // A verified adapter session is enough to restore its durable identity
        // after a runtime/state split. A provider PID is additionally required
        // before creating the private connection claim, because an unowned
        // claim would make provider-only binding ambiguous. Normal installed
        // shims supply the PID; this branch keeps the identity repair
        // provider-neutral for adapters that can prove a canonical session but
        // do not expose a process identity.
        const identity = ctx.store.identityTokenFor(self, input.session_id)
          ? undefined
          : await ctx.store.issueIdentity(self, ctx.provider, input.session_id);
        if (ctx.providerProcessId !== undefined) {
          await ctx.store.issueConnectionClaim({
            handle: self,
            provider: ctx.provider,
            sessionId: input.session_id,
            cwd: projectCwd,
            ownerProcessId: ctx.providerProcessId,
          });
          await ctx.store.beginProviderTurn({
            provider: ctx.provider,
            sessionId: input.session_id,
            cwd: projectCwd,
            processId: ctx.providerProcessId,
            ...(input.turn_id ? { turnId: input.turn_id } : {}),
          });
        }
        if (identity && self === "codex" && knownSession) {
          parts.push(renderSessionCard({
            handle: self,
            others: [],
            pendingCount: 0,
            awaitingApproval: 0,
            identityToken: ctx.providerProcessId === undefined ? identity.token : undefined,
          }));
        }
      }

      // Reattach only the matching internal task context to a trusted
      // provider prompt. The queued task body itself remains plain user text.
      const deliveredContext = deliveredTaskContext(ctx.store, {
        handle: self,
        provider: ctx.provider,
        sessionId: input.session_id,
        taskId: input.task_id,
        prompt,
        now: now.getTime(),
      });
      if (deliveredContext) {
        parts.push(deliveredContext);
        // A provider-pushed task is its own turn. Do not mix older inbox work,
        // result summaries, or a second task into the same execution context.
        return out(event, parts.join("\n"));
      }

      // Only an ordinary provider/user prompt can create new @mention tasks.
      // A delivered task is checked above so an @mention inside its goal is
      // never reinterpreted as a second outbound instruction.
      parts.push(...(await routeTypedMentions(input, ctx)).acks);

      // A prompt M9R pushed in is a task by itself: nothing else (older inbox items, results) is mixed into it, or the agent
      // may answer the wrong one. Those items wait for the user's next real prompt.
      if (isM9rPushedPrompt(prompt)) return out(event, parts.join("\n"));

      // 2a. Answers to tasks we sent, once.
      try { ctx.collect?.(); } catch { /* a collect failure must never touch the prompt */ }
      const results = renderResultsInjection(ctx.store.tasksFrom(self), self, { includeTaskIds: false });
      if (results.text) { parts.push(results.text); await ctx.store.markResultShown(results.ids); }

      // 2b. Anything new in our own inbox, delta-only.
      const cursor = ctx.store.cursorFor(self, input.session_id, cwd);
      const candidates = self === "opencode"
        ? { text: "", includedIds: [] as string[], newCursor: cursor, omitted: 0 }
        : renderInboxInjection(input.session_id ? ctx.store.tasksForSession(self, input.session_id) : ctx.store.tasksFor(self), cursor, { includePending: false, includeTaskIds: true, items: 1, now: now.getTime() });
      if (candidates.text) {
        const sessionHasIdentity = Boolean(input.session_id && ctx.store.identityTokenFor(self, input.session_id));
        if (!sessionHasIdentity) {
          parts.push("M9R is holding incoming work until this provider session reconnects and receives an active M9R identity. No task details were included.");
        } else {
          if (input.session_id) {
            const claimed = await ctx.store.claimInboxTasks(self, input.session_id, candidates.includedIds, cwd);
            const injection = renderInboxInjection(claimed, -1, { includePending: false, includeTaskIds: true, items: 1, now: now.getTime() });
            if (injection.text) parts.push(injection.text);
          } else {
            parts.push("M9R is holding incoming work because this provider did not include a session id. Reconnect the agent so M9R can deliver the task to the session that will report its result.");
          }
        }
      }

      // 3. A pointer to earlier sessions, only when this prompt matches the local memory index.
      const hint = renderMemoryHint(findMemoryHints(prompt, (ctx.readIndex ?? readMemoryIndex)(cwd) ?? ""));
      if (hint) parts.push(hint);
      return out(event, parts.join("\n"));
    }

    return null;
  } catch {
    return null;
  }
}
