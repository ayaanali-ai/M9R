/**
 * N2 I/O around the pure rules in codex-delivery-core: run `codex queue` for one task, and collect answers from the
 * rollout files of the sessions that were queued. Every dependency is injectable so the whole flow is tested without
 * a real Codex; `realDeps` is what the hook runner uses.
 */
import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { buildQueueMessage, canQueue, findQueuedResult, interpretQueueExit, isThreadId, isWindowsSystemCwd, M9R_PUSHED_RESULT_PREFIX, pickSession, nodeForCodex, normCwd, queueArgs, queueMarker, resolveCodexCommand, resultSummary, type CodexCommand } from "./codex-delivery-core";
import { windowsFileHolderObservations, type FileHolderObservation, type Liveness } from "./codex-liveness";
import type { LocalStore } from "./local-store";
import { defaultStoreRoot } from "./local-store";
import { createWebBrokerClient } from "./web-broker-client";
import { brokerKeyPath, ownerPipePath } from "./web-broker-paths";
import { prepareTaskStageNotice } from "./task-stage-notice";
import { sessionHasUnfinishedDelivery } from "./task-delivery-pump";
import { shouldReusePausedTask, isLogicalContinuation, logicalTaskHandoff, COMPLETION_DISCIPLINE } from "./logical-task-context";
import { M9R_WORKSPACE_ENVELOPE_MARKER } from "./m9r-prompt-markers";
import { captureSnapshotForTask, createRollbackLedger } from "./rollback";
import type { Task } from "./inbox-core";

class DeferredDelivery extends Error {
  readonly sessionId: string;
  constructor(sessionId: string) {
    super("Waiting for the preceding task in the selected session to finish.");
    this.sessionId = sessionId;
  }
}

export interface DeliveryDeps {
  prepareTaskStage?(token: string, taskId: string): Promise<string>;
  resolveCodex(): CodexCommand | null;
  runCodex(command: CodexCommand, args: string[]): Promise<{ code: number | null; stderr: string; spawnError?: string }>;
  /** Last bytes of the rollout file for a thread, or null when it cannot be found. */
  readRolloutTail(threadId: string): string | null;
  /** Which of these threads are open right now. Optional: without it (or with `unknown`) recency decides. */
  sessionLiveness?(threadIds: string[]): Promise<Record<string, Liveness>>;
  /** Exact process holding each live rollout file; absent when ownership is ambiguous or unavailable. */
  sessionOwnerProcessIds?(threadIds: string[]): Promise<Record<string, number | undefined>>;
  /** Production hook delivery must target a session with a live M9R identity. Unit callers may opt into legacy fixtures. */
  requireTargetIdentity?: boolean;
}

export type DeliveryOutcome =
  | { state: "queued"; threadId: string }
  | { state: "failed"; reason: string }
  | { state: "deferred"; reason: string }
  | { state: "skipped"; reason: string };

/** The most recent paused owner task Codex itself left behind in this folder, if any -- the
 * same lookup managed-provider-owner.ts's pausedOwnerTask() does for its own provider turns.
 * Codex was never given this: buildQueueMessage() only ever sends the raw goal text, so a
 * paused task's remainingWork/priorOutcome was computed and stored but never actually reached
 * Codex, and the next message started it completely cold -- relaunching from scratch instead of
 * continuing, which is why a multi-step task looked like it "gave up" after step one. */
function pausedCodexTask(store: LocalStore, taskId: string, taskCwd: string | undefined): Task | undefined {
  return store.tasksFor("codex")
    .filter((candidate) => candidate.origin === "human_typed" && candidate.id !== taskId && !candidate.retiredAt
      && candidate.receipt?.state === "paused" && !candidate.logicalContext?.supersededByTaskId
      && (!candidate.cwd || normCwd(candidate.cwd) === normCwd(taskCwd ?? "")))
    .sort((a, b) => b.seq - a.seq)[0];
}

/** A task launched by M9R itself can inherit ~/.m9r/bin as process.cwd(); that is install state, never a project. */
function projectCwdForTask(store: LocalStore, cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  const root = normCwd(store.root);
  const candidate = normCwd(cwd);
  return isWindowsSystemCwd(cwd) || (root && (candidate === root || candidate.startsWith(`${root}/`))) ? undefined : cwd;
}

/** Pushes one task into the target Codex session. Only tasks a human typed or approved are ever pushed. */
export async function deliverToCodex(store: LocalStore, taskId: string, deps: DeliveryDeps): Promise<DeliveryOutcome> {
  const candidate = store.getTask(taskId);
  if (!candidate || candidate.to !== "codex" || candidate.resultSummary) return { state: "skipped", reason: "not a pending Codex task" };
  if (!canQueue(candidate)) return { state: "skipped", reason: "waiting for approval" };
  const claimed = await store.claimCodexDelivery(taskId);
  if (!claimed) return { state: "skipped", reason: "not eligible or already claimed for delivery" };
  let dispatched = false;
  const guardedDeps: DeliveryDeps = { ...deps, runCodex: async (command, args) => {
    dispatched = true;
    return deps.runCodex(command, args);
  } };
  try {
    return await deliverClaimedToCodex(store, taskId, guardedDeps, () => dispatched);
  } catch (error) {
    if (!dispatched && error instanceof DeferredDelivery) {
      await store.setDelivery(taskId, { state: "deferred", threadId: error.sessionId, error: undefined });
      return { state: "deferred", reason: error.message };
    }
    const reason = error instanceof Error ? error.message : String(error);
    await store.setDelivery(taskId, { state: dispatched ? "uncertain" : "failed", error: reason });
    return { state: "failed", reason };
  }
}

async function deliverClaimedToCodex(store: LocalStore, taskId: string, deps: DeliveryDeps, wasDispatched: () => boolean): Promise<DeliveryOutcome> {
  let task = store.getTask(taskId);
  if (!task) return { state: "skipped", reason: "no such task" };
  if (task.to !== "codex") return { state: "skipped", reason: "not addressed to codex" };
  if (!canQueue(task)) return { state: "skipped", reason: "waiting for approval" };
  if (task.delivery?.state === "queued" || task.delivery?.state === "done") return { state: "skipped", reason: "already pushed" };
  // Old task records may already have captured the engine install directory. Treat that path as
  // an unknown sender folder too, so those tasks can use the current live Codex identity.
  const taskCwd = projectCwdForTask(store, task.cwd);

  // Gate 3: a rollback baseline, taken once per task (not per retry -- a retry should still
  // undo back to before the task ever started, not before this particular attempt). Best
  // effort and non-blocking: a non-git cwd or any git failure here must never stop real
  // delivery, since undo is a safety net for file edits, not a precondition for them.
  if (taskCwd && createRollbackLedger(store.root).forTask(taskId).length === 0) {
    await captureSnapshotForTask(createRollbackLedger(store.root), taskId, taskCwd).catch(() => null);
  }

  // prepareLogicalTaskContext() is idempotent (a task that already has a logicalContext is
  // returned unchanged), so this is safe to call on every delivery attempt, including retries.
  if (task.origin === "human_typed" && !task.logicalContext) {
    const previous = shouldReusePausedTask(task.goal) ? pausedCodexTask(store, taskId, taskCwd) : undefined;
    const withContext = await store.prepareLogicalTaskContext(taskId, previous?.id, isLogicalContinuation(task.goal));
    if (withContext) task = withContext;
  }
  // Give Codex what managed-provider-owner.ts already gives every other provider: the prior
  // paused turn's remaining work and outcome, plus explicit instruction that ending the turn is
  // not completion. Without this, buildQueueMessage()'s raw goal text alone left Codex with no
  // signal that a pause here is recoverable, so it never continued -- and the next task started
  // from zero, re-launching whatever it had already opened instead of picking up from there.
  //
  // The preamble carries M9R_WORKSPACE_ENVELOPE_MARKER (same provider-neutral marker
  // pushAnswerToCodex's M9R_PUSHED_RESULT_PREFIX and the broker envelope use) so codex-watch-core's
  // isM9rPushedPrompt recognizes this whole queued turn as M9R-generated, not something the owner
  // just typed live into the session. `codex queue` has no system/out-of-band channel (confirmed
  // against codex-cli 0.153.4's ThreadQueueAddParams -- it only carries `input`/`threadId`, with no
  // additionalContext slot; that side-channel exists only on TurnStartParams, which starts a fresh
  // turn rather than queuing into one already running), so this text has no choice but to land as a
  // literal user turn in the real transcript. Without the marker, every queued continuation looked
  // to the watcher like a brand-new human-typed prompt and triggered its own "new session" reaction
  // -- the session-injection contamination reported live 2026-11-23.
  // `codex queue` has no out-of-band correlation channel (see the long comment above): the
  // marker must be the literal first text of the real user turn, or findQueuedResult() can
  // never find this task's answer in the rollout. buildQueueMessage()/visibleTaskText() now
  // deliberately omit it (other providers correlate through their own context channel), so
  // Codex's queued message has to prepend it itself.
  const queueMessage = (t: Task) => queueMarker(t.id) + "\n" + (t.logicalContext
    ? `${M9R_WORKSPACE_ENVELOPE_MARKER}\n${logicalTaskHandoff(t)}\n\n${COMPLETION_DISCIPLINE}\n\n`
    : "") + buildQueueMessage(t);

  const attempts = task.delivery?.attempts ?? 1;
  const fail = async (reason: string): Promise<DeliveryOutcome> => {
    await store.setDelivery(taskId, { state: wasDispatched() ? "uncertain" : "failed", attempts, error: reason });
    return { state: "failed", reason };
  };
  const queueMessageFor = async (sessionId: string): Promise<string | null> => {
    if (!deps.requireTargetIdentity) return queueMessage(task);
    const token = store.identityTokenFor("codex", sessionId);
    if (!token) return null;
    if (!await store.bindTaskToSession(taskId, token)) {
      const owner = task.targetSession ?? task.deliveredSession ?? task.delivery?.threadId;
      if ((!owner || owner === sessionId) && sessionHasUnfinishedDelivery(store, "codex", sessionId, taskId)) throw new DeferredDelivery(sessionId);
      throw new Error("This task's session ownership is ambiguous; no additional prompt was pushed.");
    }
    // Authentication and task binding are supplied through the trusted hook
    // context; the real user turn contains only the owner's task (plus, same as
    // the unauthenticated branch above, the owner's own prior-turn continuation
    // data -- never chat transcript or routing explanation).
    await store.setDelivery(taskId, { state: "sending", threadId: sessionId, correlation: "internal-context" });
    return queueMessage(task);
  };
  const everySession = deps.requireTargetIdentity ? store.sessionsWithIdentity("codex") : store.sessionsFor("codex");

  // Rule 1: an explicit link the person made (or M9R made from one clear match) always wins, even over folder or recency.
  const linked = task.fromSession && !task.targetSession ? store.linkedSession(task.from, task.fromSession, "codex", taskCwd) : undefined;
  const linkedTargets = linked ? everySession.filter((session) => session.sessionId === linked.sessionId && (!linked.cwd || normCwd(session.cwd) === normCwd(linked.cwd))) : [];
  if (linked && linkedTargets.length === 1 && isThreadId(linked.sessionId)) {
    const message = await queueMessageFor(linked.sessionId);
    if (!message) return fail("The target Codex session has no active M9R token; reconnect it before delivery.");
    const command = deps.resolveCodex();
    if (!command) return fail("The codex command was not found on this machine.");
    await store.setDelivery(taskId, { state: "sending", threadId: linked.sessionId });
    const outcome = interpretQueueExit(await deps.runCodex(command, queueArgs(linked.sessionId, message)));
    if (!outcome.ok) return fail(outcome.error ?? "codex queue failed");
    await store.setDelivery(taskId, { state: "queued", attempts, threadId: linked.sessionId, queuedAt: new Date().toISOString(), error: undefined });
    return { state: "queued", threadId: linked.sessionId };
  }

  // A task is aimed by folder: only sessions in the sender's own folder. A session anywhere else (even a parent folder) is never picked for
  // the sender: it could be another project, or an old thread, and a clean new session must never lose its task to one. Only an explicit
  // `--session`, or a sender with no known folder, may reach any session.
  let known = everySession;
  if (taskCwd && !task.targetSession) {
    const exact = everySession.filter((s) => normCwd(s.cwd) === normCwd(taskCwd));
    known = exact;
    if (known.length === 0 && everySession.length > 0) return fail(deps.requireTargetIdentity
      ? `No Codex session with an active M9R identity is open in ${taskCwd}. Start or reconnect Codex so its M9R SessionStart card is present, then retry.`
      : `No Codex session is open in ${taskCwd}; it will show at the next prompt in whichever session you use. Send one message explicitly to aim it: m9r-cli sessions, then m9r-cli send @codex --session <id> "..."`);
  }
  // Asking the machine costs about a second, so only when there is a choice to make and nobody pinned one.
  const liveness = !task.targetSession && known.length > 1 && deps.sessionLiveness ? await deps.sessionLiveness(known.map((s) => s.sessionId)).catch(() => undefined) : undefined;
  const choice = pickSession(known, { pinned: task.targetSession ?? task.delivery?.threadId, senderCwd: taskCwd, now: new Date(), liveness });
  if (choice.kind === "none") return fail(task.targetSession
    ? (deps.requireTargetIdentity ? `No Codex session with an active M9R identity matches "${task.targetSession}". Start or reconnect that session, then retry.` : `No Codex session matches "${task.targetSession}"; start that session, then retry.`)
    : (deps.requireTargetIdentity ? "No Codex session with an active M9R identity is known. Start Codex with M9R enabled so it receives a SessionStart card, then retry." : "No Codex session is known. Start Codex, then retry."));
  if (choice.kind === "ambiguous") return fail(`${choice.sessions.length} Codex sessions are open here and M9R cannot tell which you mean, so it will show at the next prompt in whichever you use. To aim it: m9r-cli sessions, then m9r-cli send @codex --session <id> "..."`);
  // Rule 2: exactly one candidate was just resolved for a sender with a known session: remember it as an auto-link for next time.
  if (task.fromSession) await store.setLink(
    { handle: task.from, sessionId: task.fromSession, cwd: taskCwd },
    { handle: "codex", sessionId: choice.session.sessionId, cwd: choice.session.cwd },
    "auto",
  );
  const endpoint = choice.session;
  if (!isThreadId(endpoint.sessionId)) return fail("The Codex session id looks wrong; open Codex again and retry.");
  const message = await queueMessageFor(endpoint.sessionId);
  if (!message) return fail("The target Codex session has no active M9R token; reconnect it before delivery.");
  const command = deps.resolveCodex();
  if (!command) return fail("The codex command was not found on this machine.");

  await store.setDelivery(taskId, { state: "sending", threadId: endpoint.sessionId });
  const outcome = interpretQueueExit(await deps.runCodex(command, queueArgs(endpoint.sessionId, message)));
  if (!outcome.ok) return fail(outcome.error ?? "codex queue failed");
  await store.setDelivery(taskId, { state: "queued", attempts, threadId: endpoint.sessionId, queuedAt: new Date().toISOString(), error: undefined });
  return { state: "queued", threadId: endpoint.sessionId };
}

/** Sends the answer to a task back into the Codex session that asked (queued like any pushed message). */
export async function pushAnswerToCodex(store: LocalStore, taskId: string, deps: Pick<DeliveryDeps, "resolveCodex" | "runCodex" | "requireTargetIdentity">): Promise<DeliveryOutcome> {
  const task = store.getTask(taskId);
  if (!task || !task.resultSummary) return { state: "skipped", reason: "no answer yet" };
  if (task.from !== "codex" || !isThreadId(task.fromSession)) return { state: "skipped", reason: "the asker is not a Codex session we can push into" };
  if (task.answerPushedAt) return { state: "skipped", reason: "already sent back" };
  const taskCwd = projectCwdForTask(store, task.cwd);
  const sessions = deps.requireTargetIdentity ? store.sessionsWithIdentity("codex") : store.sessionsFor("codex");
  const askerSessions = sessions.filter((session) => session.sessionId === task.fromSession && (!taskCwd || normCwd(session.cwd) === normCwd(taskCwd)));
  if (askerSessions.length !== 1) return { state: "failed", reason: askerSessions.length === 0 ? "the originating Codex session is no longer registered in its folder" : "the originating Codex session is ambiguous; no answer was pushed" };
  const command = deps.resolveCodex();
  if (!command) return { state: "failed", reason: "The codex command was not found on this machine." };
  // The task/session/sender identity remains in the local ledger and answerPushedAt
  // receipt. Codex sees only a natural result envelope; the stable prefix lets the
  // hook suppress mention routing without exposing backend correlation metadata.
  const message = `${M9R_PUSHED_RESULT_PREFIX}\n\n${task.resultSummary}`;
  const outcome = interpretQueueExit(await deps.runCodex(command, queueArgs(task.fromSession, message)));
  if (!outcome.ok) return { state: "failed", reason: outcome.error ?? "codex queue failed" };
  await store.setAnswerPushed(task.id);
  return { state: "queued", threadId: task.fromSession };
}

/** Reads back answers for every pushed task that has none yet. Cheap when nothing is waiting (no file is opened). */
export async function collectCodexResults(store: LocalStore, deps: Pick<DeliveryDeps, "readRolloutTail">): Promise<number> {
  let collected = 0;
  for (const task of store.awaitingResults("codex")) {
    if (task.delivery?.correlation === "internal-context") continue;
    const threadId = task.delivery?.threadId;
    if (!threadId) continue;
    const tail = deps.readRolloutTail(threadId);
    if (!tail) continue;
    const result = findQueuedResult(tail, task.id);
    if (result.seen && task.delivery?.state !== "queued") await store.setDelivery(task.id, {
      state: "queued", threadId, queuedAt: new Date().toISOString(), error: undefined,
    });
    if (result.done) {
      // Codex's own explicit "done" marker in the rollout is itself the
      // confirmation that would otherwise come from a structured m9r_result
      // call. Without passing it through here, setResult's no-report default
      // (added 2026-11-01, task-completion-contract.ts) treated every one of
      // these as an unconfirmed outcome -- a Codex answer could never reach
      // "completed", only ever "uncertain", regardless of what it actually said.
      await store.setResult(task.id, resultSummary(task.id, result.message), { status: "completed", remainingWork: [] });
      collected += 1;
    }
  }
  return collected;
}

// ---------------------------------------------------------------------------------------------------------------
// Real implementations

const TAIL_BYTES = 512 * 1024;
const LIVENESS_FRESH_MS = 20_000;
/** Who holds which session file open, remembered briefly within this process (the resident engine). */
const livenessMemo = new Map<string, { v: Liveness; processId?: number; at: number }>();

export function codexHome(env: Record<string, string | undefined>): string {
  return env.CODEX_HOME?.trim() || join(homedir(), ".codex");
}

/**
 * Codex rotates a thread onto a new rollout file as it grows (compaction/resume), keeping the same thread id but
 * appending a second, fresh id to the filename: `rollout-<ts>-<threadId>.jsonl` becomes
 * `rollout-<ts>-<threadId>_<newId>.jsonl`, then rotates again onto yet another `_<newId>.jsonl` from there. An exact
 * `-${threadId}.jsonl` suffix match only ever finds the very first file, which Codex closed at the first rotation --
 * live/free checks against it are checking a file nobody has held open in days. Match the optional `_<uuid>` tail too.
 */
export function findRolloutFile(home: string, threadId: string): string | null {
  return scanCodexRolloutFiles(home, [threadId]).paths.get(threadId) ?? null;
}

export interface CodexRolloutFileScan {
  /** The newest matching local rollout file for each requested Codex thread. */
  paths: ReadonlyMap<string, string>;
  /** False means some part of the session tree could not be inspected; absence is then not proof of closure. */
  complete: boolean;
}

/**
 * Index the Codex session tree once for a batch of session IDs. A complete scan
 * that finds no rollout is positive evidence that a retained M9R session record
 * is stale; a missing or unreadable directory remains unknown and fail-closed.
 * Directory entries are traversed in the same reverse-lexical order as the
 * previous lookup so a resumed thread still resolves to its newest rotation.
 */
export function scanCodexRolloutFiles(home: string, threadIds: readonly string[]): CodexRolloutFileScan {
  const paths = new Map<string, string>();
  const patterns = new Map(threadIds.map((threadId) => [
    threadId,
    new RegExp(`-${threadId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:_[0-9a-f-]+)?\\.jsonl$`, "i"),
  ]));
  let complete = true;
  const entries = (directory: string) => {
    try {
      return readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
        a.name < b.name ? 1 : a.name > b.name ? -1 : 0);
    } catch {
      complete = false;
      return [];
    }
  };

  const root = join(home, "sessions");
  for (const year of entries(root)) {
    if (!year.isDirectory()) continue;
    const yearPath = join(root, year.name);
    for (const month of entries(yearPath)) {
      if (!month.isDirectory()) continue;
      const monthPath = join(yearPath, month.name);
      for (const day of entries(monthPath)) {
        if (!day.isDirectory()) continue;
        const dayPath = join(monthPath, day.name);
        for (const file of entries(dayPath)) {
          if (!file.isFile()) continue;
          for (const [threadId, pattern] of patterns) {
            if (!paths.has(threadId) && pattern.test(file.name)) {
              paths.set(threadId, join(dayPath, file.name));
            }
          }
        }
      }
    }
  }
  return { paths, complete };
}

export function readTail(path: string, bytes: number): string | null {
  try {
    const size = statSync(path).size;
    const fd = openSync(path, "r");
    try {
      const start = Math.max(0, size - bytes);
      const buf = Buffer.alloc(size - start);
      readSync(fd, buf, 0, buf.length, start);
      return buf.toString("utf8");
    } finally { closeSync(fd); }
  } catch { return null; }
}

/**
 * The tail of a session's rollout file, for callers outside the delivery flow (the overlay feed's working/idle probe).
 * Default window matches TAIL_BYTES below, not a smaller one: confirmed live on 2026-09-22 that a real, busy rollout
 * file can carry 300-400KB+ of `token_count`/`item_completed` noise between one `task_started` and the next marker,
 * so a 64KB tail (the old default) reliably missed both markers and the pill always fell back to reporting idle --
 * never once seeing a turn as "working" no matter how long Codex was actually mid-turn.
 */
export function readRolloutTailFor(threadId: string, env: Record<string, string | undefined> = process.env, bytes = TAIL_BYTES): string | null {
  const file = findRolloutFile(codexHome(env), threadId);
  return file ? readTail(file, bytes) : null;
}

export function realDeps(env: Record<string, string | undefined> = process.env): DeliveryDeps {
  const root = defaultStoreRoot(homedir(), env);
  const web = createWebBrokerClient({ keyPath: brokerKeyPath(root), ownerPipePath: ownerPipePath(root), port: Number(env.M9R_WEB_BROKER_PORT) || undefined });
  const observeCodexSessions = async (threadIds: string[]): Promise<Record<string, FileHolderObservation>> => {
    const now = Date.now();
    const out: Record<string, FileHolderObservation> = {};
    const missing: string[] = [];
    for (const id of threadIds) {
      const hit = livenessMemo.get(id);
      if (hit && now - hit.at < LIVENESS_FRESH_MS) {
        out[id] = { state: hit.v, ...(hit.processId !== undefined ? { processId: hit.processId } : {}) };
      } else missing.push(id);
    }
    if (missing.length > 0) {
      const byFile = new Map<string, string>();
      const scan = scanCodexRolloutFiles(codexHome(env), missing);
      for (const id of missing) {
        const file = scan.paths.get(id);
        if (file) byFile.set(file, id);
        else out[id] = { state: scan.complete ? "free" : "unknown" };
      }
      const observations = await windowsFileHolderObservations([...byFile.keys()]);
      for (const [file, id] of byFile) out[id] = observations[file] ?? { state: "unknown" };
      for (const id of missing) {
        const observation = out[id] ?? { state: "unknown" as Liveness };
        if (observation.state !== "unknown") {
          livenessMemo.set(id, {
            v: observation.state,
            ...(observation.processId !== undefined ? { processId: observation.processId } : {}),
            at: Date.now(),
          });
        }
      }
    }
    return out;
  };
  return {
    prepareTaskStage: (token, taskId) => prepareTaskStageNotice(root, web, token, "codex", taskId),
    requireTargetIdentity: true,
    resolveCodex: () => resolveCodexCommand({
      platform: process.platform,
      pathDirs: (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean),
      nodePath: nodeForCodex(process.execPath, (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean), existsSync),
      exists: existsSync,
    }),
    runCodex: (command, args) => new Promise((resolve) => {
      let stderr = "";
      let settled = false;
      const done = (r: { code: number | null; stderr: string; spawnError?: string }) => { if (!settled) { settled = true; resolve(r); } };
      try {
        const child = spawn(command.command, [...command.args, ...args], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
        const timer = setTimeout(() => { child.kill(); done({ code: null, stderr, spawnError: "codex queue timed out after 20s" }); }, 20_000);
        child.stderr?.on("data", (c) => { stderr += String(c).slice(0, 2000); });
        child.on("error", (e) => { clearTimeout(timer); done({ code: null, stderr, spawnError: e.message }); });
        child.on("close", (code) => { clearTimeout(timer); done({ code, stderr }); });
      } catch (e) {
        done({ code: null, stderr, spawnError: e instanceof Error ? e.message : String(e) });
      }
    }),
    readRolloutTail: (threadId) => {
      const file = findRolloutFile(codexHome(env), threadId);
      return file ? readTail(file, TAIL_BYTES) : null;
    },
    sessionLiveness: async (threadIds) => Object.fromEntries(Object.entries(await observeCodexSessions(threadIds)).map(([id, observation]) => [id, observation.state])),
    sessionOwnerProcessIds: async (threadIds) => Object.fromEntries(Object.entries(await observeCodexSessions(threadIds)).map(([id, observation]) => [id, observation.processId])),
  };
}

/** Starts the delivery in a separate process so a hook never waits for Codex. Fire and forget. */
export function spawnDeliveryRunner(hookEntry: string, taskId: string, env: Record<string, string | undefined> = process.env, mode: "queue" | "answer" = "queue"): void {
  try {
    // The engine is its own program: it takes the hook as a subcommand. Otherwise the hook entry is a script for node.
    const engine = /m9r-engine(\.exe)?$/i.test(hookEntry);
    const child = engine
      ? spawn(hookEntry, ["m9r-hook", mode, "codex", taskId], { detached: true, stdio: "ignore", windowsHide: true, env: { ...process.env, ...env } })
      : spawn(process.execPath, [hookEntry, mode, "codex", taskId], { detached: true, stdio: "ignore", windowsHide: true, env: { ...process.env, ...env } });
    child.unref();
  } catch { /* the task stays in the inbox and shows at Codex's next prompt */ }
}
