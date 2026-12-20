import { annotationSchema, type Annotation } from "./workspace-annotations";
import type { CursorEmergence } from "./cursor-notch-spawn";
import { createHash, randomUUID } from "node:crypto";
import { isTeammateNote } from "./teammate-delegation";
import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";
import { isWindowHandleGone, StageCaptureRefreshError, StageInputNotDispatchedError, StageAuthorizationError, StageValidationError } from "./stage-errors";
import { DesktopInputNotDispatchedError, DesktopInputOutcomeUnknownError } from "./desktop-input-errors";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { renameStateFile } from "./atomic-file";
import { isAgentContext } from "./approval-core";
import { isTaskLifecycleActive, normalizeHandle, type StageTimingPhase } from "./inbox-core";
import type { LocalStore } from "./local-store";
import { createStageQueue, pointerRegionId, sharedWindowUse } from "./shared-window-input";
import { persistFinalReceipt } from "./receipt-persistence";
import { stageRecoveryBudget } from "./computer-use-recovery";
import { createWindowsDesktopStageManager, type WindowsStageDependencies } from "./windows-desktop-stage";
import { createCuaStageDriver, type CuaAgentCursorIdentity } from "./cua-stage-driver";
import { eyesDispatch } from "./eyes-dispatch";
import type { EyesHost } from "./eyes-host";
import { chromePlan } from "./chrome-plan";
import { parseTaskStageAction, runTaskStageAction, stageClickNeedsApproval, uncertainDragReceipt } from "./task-stage-actions";
import type { StageApprovalRequest } from "./web-broker-core";
import {
  desktopMutationTarget,
  desktopWindowMutationTarget,
  type MutationFenceTransaction,
  type MultiplayerDispatchFence,
} from "./multiplayer-dispatch-fence";
import {
  launchStageApp,
  ownedBrowserLaunch,
  resolveUnlistedStageApp,
  resolveStageLaunchApp,
  selectTargetAppWindow,
  stageAppLaunchCwd,
  stageBrowserKind,
  stageWindowMatchesApp,
  type StageAppWindowCandidate,
  type StageAppLaunchSpec,
} from "./task-stage-apps";
import type { ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { createWindowsInstalledAppInventory, type ResolvedWindowIdentity } from "./windows-installed-apps";
import { createBrowserSpaceLedger, type BrowserSpaceLedger } from "./browser-space-ledger";
import { agentInputStreamId, createAgentInputStreams, type InputStreamContext, type InputStreamIdentity } from "./agent-input-stream";
import { createOwnerWorkPolicy } from "./owner-work-mode";
import { correlateStageTiming, currentStageCallId, observeBrokerOperationStore } from "./computer-use-latency";
import type { MultiplayerRuntime } from "./multiplayer-runtime";
import type { VerifiedIdentity } from "./identity-core";

/** Return only matching HWND identities that were absent before launch.
 * HWND values are recycled, so their owning process is part of this key. */
export function newStageIdentityWindows(before: readonly StageAppWindowCandidate[],
  after: readonly StageAppWindowCandidate[]): StageAppWindowCandidate[] {
  const key = (window: Pick<StageAppWindowCandidate, "pid" | "windowId">) => {
    let windowId: string;
    try { windowId = BigInt(window.windowId).toString(10); } catch { windowId = window.windowId.toLowerCase(); }
    return `${window.pid}:${windowId}`;
  };
  const prior = new Set(before.map(key));
  return after.filter((window) => !prior.has(key(window)));
}

export const TASK_STAGE_POLICY_FILE = "task-stage-policy.json";
export type TaskStageMode = "background" | "owner-preview";

/**
 * Result of the delivery-time visual cursor prime.  This is deliberately a
 * small, non-sensitive result: provider sessions must never receive session
 * ids, Cua session names, or broker credentials just because a cursor was
 * requested.
 */
export interface AgentCursorPrimeResult {
  shown: boolean;
  agent?: string;
  reason?: string;
}

/** Legacy policy values are parsed for migration but ignored for enabled agents. */
export type TaskStageAccessMode = "full" | "scoped" | "request";
const ACCESS_MODES: readonly TaskStageAccessMode[] = ["full", "scoped", "request"];

function stageMode(value: unknown): TaskStageMode {
  if (value === undefined || value === "owner-preview") return "owner-preview";
  if (value === "background") return "background";
  throw new Error("Invalid task stage mode.");
}

interface CoordinationTask {
  id: string;
  ownerWorkflowId?: string;
  broadcastId?: string;
  a2a?: { conversationId?: string; taskId?: string };
  replyToTaskId?: string;
  parentTaskId?: string;
  ownerRequestId?: string;
  logicalContext?: { workId: string };
}

/** Resolve durable lineage, including plain result replies, before choosing a
 * window group. A conversation id is only a legacy fallback: it must not split
 * messages from the owner broadcast that started that conversation. */
export function coordinationRootKey(task: CoordinationTask, getTask?: (id: string) => CoordinationTask | undefined): string {
  // Follow every trusted lineage edge. Choosing the first nonempty field made a
  // stale/self A2A task id hide a valid reply/parent/work link, splitting agents
  // that were replying within one shared task into separate launch queues.
  const pending: CoordinationTask[] = [task];
  const seen = new Set<string>();
  let cyclicLineage = false;
  const broadcasts: string[] = [];
  const conversations: string[] = [];
  const logicalRoots: string[] = [];
  const lineageRoots: string[] = [];
  let followedTaskLink = false;
  while (pending.length) {
    const current = pending.shift()!;
    if (seen.has(current.id)) continue;
    seen.add(current.id);
    if (current.ownerWorkflowId ?? current.broadcastId) broadcasts.push((current.ownerWorkflowId ?? current.broadcastId)!);
    if (current.a2a?.conversationId) conversations.push(current.a2a.conversationId);
    if (current.logicalContext?.workId) logicalRoots.push(current.logicalContext.workId);
    const parentIds = [current.a2a?.taskId, current.replyToTaskId, current.parentTaskId, current.logicalContext?.workId]
      .filter((id): id is string => Boolean(id && id !== current.id)).sort();
    let resolvedParents = 0;
    for (const parentId of parentIds) {
      const parent = getTask?.(parentId);
      if (parent && seen.has(parent.id)) cyclicLineage = true;
      else if (parent) { pending.push(parent); resolvedParents++; followedTaskLink = true; }
    }
    if (resolvedParents === 0) lineageRoots.push(current.id);
  }
  if (broadcasts.length) return broadcasts.sort()[0]!;
  const root = logicalRoots.sort()[0] ?? (cyclicLineage ? task.id : undefined)
    ?? (followedTaskLink ? lineageRoots.sort()[0] : undefined) ?? conversations.sort()[0] ?? [...seen].sort()[0] ?? task.id;
  // One owner message to several agents becomes one root task each (live T882/T883). Only its request ID joins them.
  return (root === task.id ? task : getTask?.(root))?.ownerRequestId ?? root;
}

/**
 * Work in one resolved task lineage belongs to one logical window group even
 * when different provider sessions receive the request. Keep raw identities
 * out of the registry and derive stable local keys for coordination and launch
 * serialization.
 */
function stageCoordinationKey(rootKey: string): string {
  return createHash("sha256").update(`owner-preview\0${rootKey}`).digest("hex");
}

/**
 * Coalesce duplicate launches only when agents share both the same task intent
 * and the same app. The intent key alone is not an execution lock: agents may
 * launch independent apps for one multiplayer task at the same time.
 */
export function ownerPreviewLaunchQueueKey(rootKey: string, appId: string): string {
  const coordinationKey = stageCoordinationKey(rootKey);
  const appKey = createHash("sha256").update(appId.trim().toLowerCase()).digest("hex");
  return `owner-preview-launch:${coordinationKey}:${appKey}`;
}

/**
 * `inspectStage`'s "anchor is unavailable" message is the one case where the native
 * helper actually could not find the window at all -- genuinely closed or crashed.
 * Every other inspectStage failure (a helper timeout or malformed response) means
 * the window may well still be alive; treating those as "gone" and relaunching a
 * replacement left a needless second instance running alongside a perfectly live one.
 */
function isStageWindowGoneError(error: unknown): boolean {
  return error instanceof Error && /anchor is unavailable/i.test(error.message);
}

export function setTaskStagePermission(root: string, handle: string, enabled: boolean, context: { terminal: boolean; env: Record<string, string | undefined> }, control = false, mode?: TaskStageAccessMode) {
  if (!context.terminal || isAgentContext(context.env)) throw new Error("Only the owner can change agent stage permissions.");
  handle = normalizeHandle(handle);
  if (!/^[a-z0-9_-]{1,40}$/.test(handle)) throw new Error("Invalid agent handle.");
  if (mode !== undefined && !ACCESS_MODES.includes(mode)) throw new Error("Invalid stage access mode.");
  mkdirSync(root, { recursive: true });
  const file = join(root, TASK_STAGE_POLICY_FILE);
  const lock = `${file}.lock`;
  // Same bug, same fix as the Windows stage registry lock: no PID, no age limit,
  // no staleness check meant a process killed while holding this lock (a forced
  // restart, in particular) broke every future permission change until someone
  // deleted the lock directory by hand, with only a raw EEXIST error to show for
  // it. Self-heal a lock old enough to be certain nothing legitimate still holds it.
  try {
    mkdirSync(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    let ageMs: number;
    try { ageMs = Date.now() - statSync(lock).mtimeMs; } catch { ageMs = Infinity; }
    if (ageMs < 30_000) throw new Error("Another stage permission change is already running; retry after it finishes.");
    try { rmSync(lock, { recursive: true, force: true }); } catch { /* another process may have just cleared it too; proceed to retry regardless */ }
    try {
      mkdirSync(lock);
    } catch (retryError) {
      if ((retryError as NodeJS.ErrnoException).code === "EEXIST") throw new Error("Another stage permission change is already running; retry after it finishes.");
      throw retryError;
    }
  }
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    const policy = readTaskStagePolicy(root);
    const handles = policy.handles.filter((value) => value !== handle);
    const controlHandles = (policy.controlHandles ?? []).filter((value) => value !== handle);
    const modes = { ...(policy.modes ?? {}) } as Record<string, TaskStageAccessMode>;
    delete modes[handle];
    // App catalog/request modes are legacy. Keep reading them so existing policy
    // files migrate safely, but new grants only store agent access and control.
    if (enabled) {
      handles.push(handle);
      if (control || policy.controlHandles?.includes(handle)) controlHandles.push(handle);
      if (mode === "full" && !controlHandles.includes(handle)) controlHandles.push(handle);
    }
    if (handles.length > 16) throw new Error("At most 16 agents may use task stages.");
    const sortedModes: Record<string, TaskStageAccessMode> = {};
    for (const key of Object.keys(modes).sort()) sortedModes[key] = modes[key]!;
    const serializedPolicy = JSON.stringify({ version: 1, handles: handles.sort(), controlHandles: controlHandles.sort(), ...(Object.keys(sortedModes).length ? { modes: sortedModes } : {}) }) + "\n";
    // Repeated grants are common during task setup. Avoid replacing an identical
    // policy file: on Windows, a needless rename can collide with a short-lived
    // reader and fail with EPERM.
    if (existsSync(file) && readFileSync(file, "utf8") === serializedPolicy) return { handles };
    writeFileSync(temporary, serializedPolicy, { mode: 0o600, flag: "wx" });
    renameStateFile(temporary, file);
    return { handles };
  } finally {
    rmSync(temporary, { force: true });
    rmSync(lock, { recursive: true, force: true });
  }
}

type TaskStagePolicy = { handles: string[]; controlHandles?: string[]; modes?: Record<string, TaskStageAccessMode> };
// This is read synchronously on every single stage input action (click, type,
// drag, scroll, ...), not just occasionally -- an uncached readFileSync +
// JSON.parse on every action is the same class of bug as local-store.ts's
// readState() before its mtime+size cache fix earlier this session. The
// policy is owner-written and changes rarely, so cache it keyed by an
// mtime+size fingerprint and only re-read/re-parse when the file actually
// changed. The returned object is read-only everywhere it is used (property
// reads and .includes() checks, never mutated), so it is safe to hand back
// the same cached object on a hit.
let cachedTaskStagePolicyRoot: string | undefined;
let cachedTaskStagePolicyFingerprint: string | undefined;
let cachedTaskStagePolicy: TaskStagePolicy | undefined;

/** Owner-written policy. A task approval alone never grants computer access. */
export function readTaskStagePolicy(root: string): TaskStagePolicy {
  const file = join(root, TASK_STAGE_POLICY_FILE);
  let stat: ReturnType<typeof statSync>;
  try { stat = statSync(file); }
  catch {
    cachedTaskStagePolicyRoot = undefined;
    cachedTaskStagePolicyFingerprint = undefined;
    cachedTaskStagePolicy = undefined;
    return { handles: [] };
  }
  const fingerprint = `${stat.mtimeMs}:${stat.size}`;
  if (cachedTaskStagePolicyRoot === root && cachedTaskStagePolicyFingerprint === fingerprint && cachedTaskStagePolicy) {
    return cachedTaskStagePolicy;
  }
  const raw = readFileSync(file, "utf8");
  if (Buffer.byteLength(raw) > 4096) throw new Error("Stage permission settings exceed their size limit.");
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid stage permission settings.");
  const policy = value as { version?: unknown; handles?: unknown; controlHandles?: unknown; modes?: unknown };
  if (policy.version !== 1 || !Array.isArray(policy.handles) || policy.handles.length > 16
    || policy.handles.some((handle) => typeof handle !== "string" || !/^[a-z0-9_-]{1,40}$/.test(handle))) {
    throw new Error("Invalid stage permission settings.");
  }
  const handles = [...new Set(policy.handles as string[])];
  if (policy.controlHandles !== undefined && (!Array.isArray(policy.controlHandles) || policy.controlHandles.length > 16
    || policy.controlHandles.some((handle) => typeof handle !== "string" || !handles.includes(handle)))) throw new Error("Invalid stage control permissions.");
  let modes: Record<string, TaskStageAccessMode> | undefined;
  if (policy.modes !== undefined) {
    if (!policy.modes || typeof policy.modes !== "object" || Array.isArray(policy.modes)
      || Object.keys(policy.modes).length > 16
      || Object.entries(policy.modes).some(([handle, mode]) => !handles.includes(handle) || !ACCESS_MODES.includes(mode as TaskStageAccessMode))) {
      throw new Error("Invalid stage access modes.");
    }
    modes = { ...(policy.modes as Record<string, TaskStageAccessMode>) };
  }
  return { handles, ...(Array.isArray(policy.controlHandles) && policy.controlHandles.length ? { controlHandles: [...new Set(policy.controlHandles as string[])] } : {}), ...(modes && Object.keys(modes).length ? { modes } : {}) };
}

/** Enabled agents can resolve any installed app; the owner grant is per agent, never per app. */
export function stageAccessMode(policy: { handles: string[]; modes?: Record<string, TaskStageAccessMode> }, handle: string): TaskStageAccessMode {
  const normalized = normalizeHandle(handle);
  if (!policy.handles.includes(normalized)) return "scoped";
  return "full";
}

export interface StageLaunchTarget { app: StageAppLaunchSpec }

interface StageLaunchResult {
  name?: string;
  taskId?: string;
  appId?: string;
  running?: boolean;
  reused?: boolean;
  foregroundConfirmed?: boolean;
  view?: "app";
  appWindowHandle?: string;
  mode?: TaskStageMode;
  capture?: unknown;
  operationReceipt?: { operationId?: string; status: "already_applied" | "in_progress" | "applied" | "uncertain"; updatedAt?: string; driverReturned?: boolean };
  actionExecuted?: boolean;
  nextStep?: string;
}

/** Resolve an installed executable after the one-time agent computer-control grant. */
export function resolveLaunchTarget(policy: { handles: string[]; modes?: Record<string, TaskStageAccessMode> }, handle: string, appId: string, opts: { env?: Record<string, string | undefined>; exists?: (path: string) => boolean } = {}): StageLaunchTarget {
  if (stageAccessMode(policy, handle) !== "full") throw new Error("This agent has not been granted task-stage access.");
  return { app: resolveUnlistedStageApp(appId, { allowAbsolutePath: true, ...(opts.env ? { env: opts.env } : {}), ...(opts.exists ? { exists: opts.exists } : {}) }) };
}

/** This service belongs to the owner-launched broker, never an agent's MCP child process. */
export function createTaskDesktopStageService(input: {
  store: LocalStore;
  stage?: WindowsStageDependencies;
  /**
   * Reuse an already-created broker stage manager when a caller owns one
   * (for example the owner-proof harness). Production creates the manager
   * here and therefore owns its native helper lifecycle.
   */
  manager?: ReturnType<typeof createWindowsDesktopStageManager>;
  readPolicy?: () => { handles: string[]; controlHandles?: string[]; modes?: Record<string, TaskStageAccessMode> };
  /** Presentation only: an agent's marker just left the notch. */
  onAnnotation?: (agent: string, annotation: Annotation, color?:readonly [number,number,number]) => void;
  eyes?: EyesHost;
  onStageProgress?: (taskId:string,running:boolean)=>void;
  onCursorEmerged?: (event: CursorEmergence) => void;
  /** Test seam: replaces the Cua driver (production always constructs the real one). */
  driver?: ReturnType<typeof createCuaStageDriver>;
  /** Test seam for harmless local fixtures with fixed launch arguments. */
  resolveStageAppForTest?: (appId: string) => StageAppLaunchSpec;
  /** Test seam for verifying launch attribution without starting a real app. */
  launchStageAppForTest?: (app: StageAppLaunchSpec, options?: { windowsHide?: boolean; cwd?: string }) => ChildProcess;
  /** Read-only OS identity evidence resolved before any window matching. */
  resolveWindowIdentity?: (executable: string, appUserModelId?: string) => Promise<ResolvedWindowIdentity | undefined>;
  /** Test seam for shell activations that Windows accepts without returning a PID. */
  activateInstalledAppForTest?: (app: StageAppLaunchSpec) => Promise<number | undefined>;
  /** Test seam to keep bounded launch-discovery failures deterministic. */
  launchDiscoveryBudgetMsForTest?: number;
  /**
   * Owner-approval route for the money carve-out, resolved lazily because the broker that owns the
   * approval list is constructed after this service. Absent in tests and in brokers without one.
   */
  approvals?: () => { requestApproval(request: StageApprovalRequest): Promise<boolean> } | undefined;
  /**
   * The same owner-broker fence the browser route uses. It closes the gap the
   * per-operation stage receipt cannot: two different operations aimed at one
   * verified HWND must contend on one lease. Absent keeps the current behavior.
   */
  mutationFence?: MultiplayerDispatchFence;
  beginWindowWrite?: MultiplayerRuntime["beginWindowWrite"];
  /** Test seam: overrides the stuck-task cursor safety net's bound (production default is 30 minutes). */
  cursorMaxLifetimeMsForTest?: number;
}) {
  const root = input.store.root;
  const ownerMonitorStreams = new Map<string, string>();
  const ownerWorkPolicy = createOwnerWorkPolicy(root, () => input.approvals?.(), { isTaskActive: (taskId) => {
    const task = input.store.getTask(taskId);
    return Boolean(task) && task!.resultSummary === undefined && task!.receipt?.state !== "canceled"
      && task!.receipt?.state !== "paused" && task!.delivery?.state !== "done"
      && task!.lifecycle?.state !== "completed" && task!.lifecycle?.state !== "failed";
  }, onTaskRevoked: (owner, leaseKey) => {
    const streamId = ownerMonitorStreams.get(leaseKey) ?? agentInputStreamId({ handle: owner.agent, sessionId: owner.sessionId });
    ownerMonitorStreams.delete(leaseKey);
    void manager.releaseOwnerInputMonitor(leaseKey, streamId).catch(() => {
      // Revocation remains effective in policy even if the OS monitor needs the
      // helper to exit; closing the stream/task tears down its hook as fallback.
    });
  }, onAuthorizationDecision: (event) => {
    // This receipt closes the evidence gap between a foreground request and a
    // subsequent action: it records whether approval was new, reused, refused,
    // or invalidated. It contains only bounded operation labels and policy
    // reasons; never a window handle, title, input text, or provider payload.
    const endedMs = Date.now();
    recordStageTiming(event.taskId, {
      phase: "foreground-lease",
      startedAt: new Date(endedMs - event.durationMs).toISOString(),
      endedAt: new Date(endedMs).toISOString(),
      durationMs: event.durationMs,
      status: event.status,
      ...(event.operationId ? { operationId: event.operationId } : {}),
      ...(event.stageName ? { stageName: event.stageName } : {}),
      detail: `authorization=${event.decision};operation=${event.operation};reason=${event.reason}`,
    });
  } });
  const browserSpaces: BrowserSpaceLedger = createBrowserSpaceLedger(root, () => new Set(manager.list().map(stage => stage.name)));
  function bindBrowserSpace(stageName: string, executable: string, pid: number, windowId: string): void {
    const browser = stageBrowserKind(executable);
    if (!browser) return;
    // A space is a durable logical label for one exact owner-profile HWND;
    // it never selects a different window on recovery.
    browserSpaces.bind({ spaceId: `space-${stageName}`, stageName, browser, pid, windowId });
  }
  const bundledHost = join(dirname(process.execPath), "m9r-native-input-host.exe");
  // A window host like explorer.exe or chrome.exe outlives any one task, so a dead-process
  // check alone never frees a finished task's claim on it (see assertWindowUnclaimed()).
  // This mirrors the exact same "is this task still unfinished" check resolveCursorTarget()
  // already uses to decide whether a task may still receive a delivered agent cursor.
  const taskActive = (taskId: string): boolean => {
    const task = input.store.getTask(taskId);
    // "failed"/"uncertain"/"paused" are receipt outcomes the system itself has already decided
    // are done -- RECEIPT_TRANSITIONS (inbox-core.ts) only ever lets "uncertain" and "paused" move
    // on to "completed"/"canceled", never back to active work, and retireStaleTasks closes an
    // unresolved receipt out as "uncertain" for exactly this reason ("it can no longer ever be
    // resolved"). Confirmed live on 2026-11-13 (task T296): none of those three stopped this check
    // from returning true, so a task left in one of them kept its cursor/window claim until the
    // unrelated 30-minute CURSOR_MAX_LIFETIME_MS backstop, not when the task actually stopped
    // progressing. "retryable" is deliberately left out -- it can still be re-dispatched.
    return Boolean(task) && task!.resultSummary === undefined
      && task!.lifecycle?.state !== "completed" && task!.lifecycle?.state !== "failed"
      && !["canceled", "failed", "uncertain", "paused"].includes(task!.receipt?.state ?? "")
      // Authorization can be revoked or expire after a marker is already visible.
      // Keep cleanup eligibility aligned with authorize() and resolveCursorTarget().
      && !["pending", "denied", "expired"].includes(task!.approval)
      && task!.delivery?.state !== "done";
  };
  const stageDeps = { nativeHostPath: existsSync(bundledHost) ? bundledHost : undefined, taskActive, ...input.stage, root, terminal: true };
  const installedApps = createWindowsInstalledAppInventory({
    root, nativeHostPath: stageDeps.nativeHostPath ?? join(root, "bin", "m9r-native-input-host.exe"),
    env: stageDeps.env ?? process.env,
  });
  const ownsManager = !input.manager;
  const manager = input.manager ?? createWindowsDesktopStageManager({ ...stageDeps, stageProcessOwner: "broker", sharedWindowFence: input.mutationFence });
  let nativeStageWarmPromise: Promise<void> | undefined;
  const warmNativeStageHost = (): Promise<void> => {
    if (isAgentContext(stageDeps.env ?? process.env)) return Promise.resolve();
    // An injected native transport is already owned by its caller (and is
    // commonly a deterministic test seam). Only warm the manager's bundled
    // persistent helper; sending an unsolicited ping through an injected
    // transport can itself be an observable desktop operation.
    if (stageDeps.invokeNative) return Promise.resolve();
    if (typeof manager.warm !== "function") return Promise.resolve();
    if (!nativeStageWarmPromise) {
      nativeStageWarmPromise = manager.warm().catch((error) => {
        nativeStageWarmPromise = undefined;
        throw error;
      });
    }
    return nativeStageWarmPromise;
  };
  if (ownsManager && stageDeps.nativeHostPath && !isAgentContext(stageDeps.env ?? process.env)) {
    installedApps.warm();
    // Start the persistent helper during broker initialization so the first
    // owner task does not pay process startup and UIA DLL load latency.
    void warmNativeStageHost().catch((error) => {
      process.stderr.write(`[native-stage-host-warm] ${error instanceof Error ? error.message : String(error)}\n`);
    });
  }
  const stageTiming = new AsyncLocalStorage<{
    taskId: string;
    operationId?: string;
    observationDetail?: string;
    callId?: string;
    target?: string;
    routes: Map<string, string>;
  }>();
  const driver = input.driver ?? createCuaStageDriver({
    stage: stageDeps,
    onCursorEmerged: input.onCursorEmerged,
    onCursorPoint: input.eyes?.cursor,
    manager,
    isBrowserWindow: (stage, pid, windowId) => {
      const binding = browserSpaces.get(`space-${stage}`);
      return binding?.pid === pid && BigInt(binding.windowId) === BigInt(windowId);
    },
    // Keep the next live latency trace phase-correlated without logging
    // provider tokens, task text, or session identifiers. This is diagnostic
    // only; it must never affect stage control or recovery.
    onTiming: (event) => {
      const activeTimingTask = stageTiming.getStore();
      const dispatch = event.phase === "input-dispatch" && /^route=([^;]+);dispatch=([^;]+)$/.exec(event.detail ?? "");
      if (dispatch && activeTimingTask) activeTimingTask.routes.set(dispatch[1]!, dispatch[2]!);
      const observation = ["window-capture", "post-action-observation", "accessibility-read"].includes(event.phase);
      const detail = [event.detail, activeTimingTask?.target, observation ? activeTimingTask?.observationDetail : undefined].filter(Boolean).join(";");
      process.stderr.write(`[stage-timing] ${JSON.stringify({ ...event, ...(detail ? { detail } : {}),
        ...(activeTimingTask ? { taskId: activeTimingTask.taskId } : {}),
        ...(activeTimingTask?.callId ? { callId: activeTimingTask.callId } : {}),
        ...(activeTimingTask?.operationId ? { operationId: activeTimingTask.operationId } : {}) })}\n`);
      if (!activeTimingTask) return;
      recordStageTiming(activeTimingTask.taskId, {
        phase: event.phase,
        startedAt: event.startedAt,
        endedAt: event.endedAt,
        durationMs: event.durationMs,
        status: event.status,
        ...(activeTimingTask.operationId ? { operationId: activeTimingTask.operationId } : {}),
        ...(event.stageName ? { stageName: event.stageName } : {}),
        ...(event.cached === undefined ? {} : { cached: event.cached }),
        ...(detail ? { detail } : {}),
        ...(event.images ? { images: event.images } : {}),
      }, activeTimingTask.callId);
    },
  });
  const activeInputs = new Map<string, { controller: AbortController; taskId: string; ownerKey: string }>();
  const inputStreams = createAgentInputStreams();
  const stoppedTaskInputs = new Set<string>();
  const recovery = stageRecoveryBudget();
  const listVisibleWindows = async (options: { includeMinimized?: boolean } = {}) => {
    try {
      const native = await manager.listVisibleWindows(options);
      return native.map((window) => ({
        pid: window.pid,
        windowId: window.windowId,
        // Match the owning process image, not only the Win32 class. UWP
        // views are commonly hosted by ApplicationFrameHost.exe while their
        // top-level class is only ApplicationFrameWindow.
        appName: window.processName ?? window.className ?? "",
        processName: window.processName,
        className: window.className,
        processPath: window.processPath ?? undefined,
        appUserModelId: window.appUserModelId ?? undefined,
        zOrder: window.zOrder,
        title: window.title,
        width: window.width,
        height: window.height,
        isOnScreen: window.minimized !== true,
        minimized: window.minimized === true,
      }));
    } catch (error) {
      // App launch matching must use one authoritative identity source. The
      // retired Cua inventory does not expose the packaged app identity and
      // can turn generic ApplicationFrameHost HWNDs into false candidates.
      // Surface native inventory failure instead of silently mixing engines.
      throw new Error(`Native Windows window inventory failed; no app window was selected from a fallback inventory. ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  };
  const readPolicy = input.readPolicy ?? (() => readTaskStagePolicy(root));
  // Serialize preparations so duplicate deliveries cannot create duplicate desktops --
  // but ONE queue per stage name, not one for the whole broker. A single shared queue
  // meant any agent's up-to-55s money-gate owner-approval wait, or any agent's up-to-60-
  // attempt launch poll, stalled every OTHER agent's and session's queued action behind
  // it, often past the 70s client timeout. `name` already partitions identity/session
  // (see authorize()), so queuing per name keeps the original duplicate-desktop
  // protection for one stage while letting unrelated stages run fully concurrently.
  const { enqueue: enqueueStage, settled: stageQueuesSettled } = createStageQueue();

  /**
   * Durable timing is intentionally orthogonal to the driver timing logger. The latter is useful
   * for a live diagnostic, while these events let a later result reconcile queue and execution
   * phases from the task record after the broker has gone away. A timing write is never allowed to
   * change the action's outcome.
   */
  function recordStageTiming(taskId: string, event: {
    phase: StageTimingPhase;
    startedAt: string;
    endedAt: string;
    durationMs: number;
    status: "ok" | "error";
    operationId?: string;
    stageName?: string;
    detail?: string;
  }, callId?: string): void {
    try { input.store.recordStageTiming(taskId, correlateStageTiming(event, callId)); } catch { /* telemetry must not alter control flow */ }
  }

  async function timedStagePhase<T>(taskId: string, phase: Exclude<StageTimingPhase, "queue_wait">,
    operationId: string | undefined, run: () => Promise<T>, detail?: string): Promise<T> {
    const startedMs = Date.now();
    const startedTick = performance.now();
    const startedAt = new Date(startedMs).toISOString();
    input.onStageProgress?.(taskId,true);
    try {
      const result = await run();
      const endedMs = Date.now();
      recordStageTiming(taskId, { phase, operationId, startedAt, endedAt: new Date(endedMs).toISOString(),
        durationMs: performance.now() - startedTick, status: "ok", ...(detail ? { detail } : {}) });
      return result;
    } catch (error) {
      const endedMs = Date.now();
      recordStageTiming(taskId, { phase, operationId, startedAt, endedAt: new Date(endedMs).toISOString(), durationMs: performance.now() - startedTick,
        status: "error", detail: detail ?? (error instanceof Error ? error.message : String(error)) });
      throw error;
    } finally { input.onStageProgress?.(taskId,false); }
  }

  async function timedOperationStore<T>(taskId: string, operationId: string | undefined, purpose: "claim" | "settle", run: () => Promise<T>): Promise<T> {
    const startedAt = new Date().toISOString();
    const tick = performance.now();
    let status: "ok" | "error" = "error";
    try {
      const result = await run();
      status = "ok";
      return result;
    } finally {
      const durationMs = performance.now() - tick;
      observeBrokerOperationStore(durationMs);
      recordStageTiming(taskId, { phase: "operation-store", operationId, startedAt, endedAt: new Date().toISOString(),
        durationMs, status, detail: `purpose=${purpose}` });
    }
  }

  function enqueueTimedStage<T>(name: string, taskId: string, phase: Exclude<StageTimingPhase, "queue_wait" | "stop">,
    operationId: string | undefined, run: () => Promise<T>, timingStageName = name, observationDetail?: string, lane?: string): Promise<T> {
    const requestedMs = Date.now();
    const requestedTick = performance.now();
    return enqueueStage(name, async () => {
      const dequeuedMs = Date.now();
      recordStageTiming(taskId, { phase: "queue_wait", startedAt: new Date(requestedMs).toISOString(), endedAt: new Date(dequeuedMs).toISOString(),
        durationMs: performance.now() - requestedTick, status: "ok", operationId });
      return stageTiming.run({ taskId, operationId, observationDetail, callId: currentStageCallId(), routes: new Map() },
        () => timedStagePhase(taskId, phase, operationId, run, `stage=${timingStageName}`));
    }, lane);
  }

  function inInputStream<T>(identity: InputStreamIdentity & { provider?: string }, taskId: string, kind: string,
    run: (context: InputStreamContext) => Promise<T>, correlation?: { stageName?: string; operationId?: string; windowKey?: string }): Promise<T> {
    return inputStreams.run(identity, { taskId, kind, windowKey: correlation?.windowKey }, async (context) => {
      recordStageTiming(taskId, { phase: "queue_wait", startedAt: new Date(context.queuedAt).toISOString(),
        endedAt: new Date(context.startedAt).toISOString(), durationMs: context.startedAt - context.queuedAt,
        status: "ok", detail: `input-stream=${context.streamId};sequence=${context.sequence};kind=${kind}` });
      context.signal.throwIfAborted();
      // The native protocol remains sequential within a process. A stream gets
      // its own persistent helper, so a blocked UIA call cannot queue other agents
      // behind that helper's one active request.
      const operation = () => ownerWorkPolicy.run({ agent: identity.handle, provider: identity.provider ?? identity.handle,
        sessionId: identity.sessionId, taskId, signal: context.signal,
        ...(correlation?.stageName ? { stageName: correlation.stageName } : {}),
        ...(correlation?.operationId ? { operationId: correlation.operationId } : {}),
        readOwnerInputEpoch: () => manager.physicalInputEpoch(),
        captureOwnerInputEpoch: async (leaseKey) => {
          const epoch = await manager.captureOwnerInputEpoch(leaseKey);
          ownerMonitorStreams.set(leaseKey, context.streamId);
          return epoch;
        },
        releaseOwnerInputMonitor: (leaseKey) => {
          const streamId = ownerMonitorStreams.get(leaseKey);
          ownerMonitorStreams.delete(leaseKey);
          return manager.releaseOwnerInputMonitor(leaseKey, streamId);
        },
        assertActive: () => {
          const credential = input.store.identityCredentialForSession(identity.provider ?? identity.handle, identity.sessionId);
          if (!credential || normalizeHandle(credential.identity.handle) !== normalizeHandle(identity.handle)) throw new DesktopInputNotDispatchedError("This agent turn is no longer active; no foreground input was sent.", "foreground-approval");
          authorize(credential.token, taskId, "owner-preview");
          if (!readPolicy().controlHandles?.includes(normalizeHandle(identity.handle))) throw new DesktopInputNotDispatchedError("Computer control was revoked; no foreground input was sent.", "foreground-approval");
        } }, () =>
        manager.withForegroundAuthorization(ownerWorkPolicy.authorize, () => run(context)));
      const result = typeof manager.withInputStream === "function"
        ? await manager.withInputStream(context.streamId, operation)
        : await operation();
      return result && typeof result === "object"
        ? { ...result, inputStream: { id: context.streamId } } as T
        : result;
    });
  }
  // The cursor reaper is broker-wide housekeeping unrelated to any one stage's actions;
  // it must never queue behind (or make another agent's action queue behind) a stage
  // it has nothing to do with.
  let reaperPending: Promise<unknown> = Promise.resolve();
  type OwnedStageApp = {
    taskId: string;
    appId: string;
    pid: number;
    process?: ChildProcess;
    ownsProcess: boolean;
    windowId: string;
  };
  const ownedApps = new Map<string, OwnedStageApp>();
  type AppAttachment = {
    handle: string;
    scope: string;
    stageName: string;
    mode: TaskStageMode;
    provider: string | undefined;
    pid: number;
    windowId: string;
    processGeneration: string;
    launchReceipt?: { taskId: string; operationId: string };
  };
  const appAttachments = new Map<string, AppAttachment>();
  const appAttachmentByStage = new Map<string, string>();
  function retireAttachment(name: string) {
    const oldHandle = appAttachmentByStage.get(name);
    if (oldHandle) appAttachments.delete(oldHandle);
    appAttachmentByStage.delete(name);
  }
  function issueAppWindowHandle(name: string, identity: InputStreamIdentity & { provider?: string }, mode: TaskStageMode,
    launchReceipt?: { taskId: string; operationId: string }): string | undefined {
    // The UUID is the attachment revision. Each successful selection invalidates
    // the previous revision even when it resolves to the same Windows window.
    retireAttachment(name);
    const anchor = manager.list().find((item) => item.name === name)?.anchor;
    if (!anchor?.processGeneration) return undefined;
    const handle = randomUUID();
    appAttachments.set(handle, { handle, scope: cursorStageName(identity, mode), stageName: name, mode, provider: identity.provider,
      pid: anchor.pid, windowId: anchor.windowId,
      processGeneration: anchor.processGeneration, ...(launchReceipt ? { launchReceipt } : {}) });
    appAttachmentByStage.set(name, handle);
    return handle;
  }
  const observedRegionRevisions = new Map<string, { surfaceId: string; surfaceRevision: number; regions: Map<string, number> }>();
  const observedSurfaceRevisions = new Map<string, Map<string, number>>();
  // P1-02: the fence now requires the caller's own last-observed whole-surface mutation epoch for
  // a surface-wide mutation (it no longer echoes its own live value back to itself). Track it the
  // same way observedSurfaceRevisions tracks the surface epoch.
  const observedSurfaceMutationRevisions = new Map<string, Map<string, number>>();
  // P1-02: tracks which agent/session last mutated each (stage, surface) pair, so ownership can be
  // handed to a genuinely different agent/session taking over the same stage name (e.g. a second
  // task binding the same shared foreground window) without waiting on an explicit window-close
  // signal -- while still *not* forgetting ownership on every call from the same agent.
  const lastTargetOwnerKey = new Map<string, string>();
  function rememberSurfaceMutationRevision(name: string, surfaceId: string, value: number): void {
    let revisions = observedSurfaceMutationRevisions.get(name);
    if (!revisions) { revisions = new Map(); observedSurfaceMutationRevisions.set(name, revisions); }
    revisions.delete(surfaceId);
    revisions.set(surfaceId, value);
    while (revisions.size > 64) revisions.delete(revisions.keys().next().value!);
  }
  const observedDesktopEpoch = new Map<string, number>();
  const physicalSurfaceId = desktopMutationTarget().surfaceId;
  const activeAgentCursors = new Map<string, { identity: CuaAgentCursorIdentity; taskId: string; primedAt: number }>();
  const cursorPresentationPending = new Set<string>();
  const cursorPresentationTask = new Map<string, string>();
  // The overlay renderer process can die (crash, or killed by the orphan
  // sweep) and restart with a blank slate -- nothing it renders survives that.
  // cursorPresentationTask previously had no way to learn this, so once a
  // marker was recorded as "already shown for this task" it stayed believed
  // shown for the rest of that task even after the real renderer behind it
  // was gone, and nothing ever re-primed it. Compare the host's generation
  // counter on every presentation check; a bump means every previously
  // "shown" marker is actually gone and must be re-primed.
  let lastCursorHostGeneration = -1;
  function syncCursorHostGeneration(): void {
    const driverWithGeneration = driver as ReturnType<typeof createCuaStageDriver> & {
      cursorHostGeneration?: () => number;
    };
    if (typeof driverWithGeneration.cursorHostGeneration !== "function") return;
    const current = driverWithGeneration.cursorHostGeneration();
    if (lastCursorHostGeneration === -1) { lastCursorHostGeneration = current; return; }
    if (current !== lastCursorHostGeneration) {
      lastCursorHostGeneration = current;
      cursorPresentationTask.clear();
    }
  }
  // A single failed identity/policy lookup is far more likely to be a transient
  // token-refresh or policy-reload race than a genuinely revoked session. Only
  // tear the cursor down after several consecutive failed ticks.
  const cursorAuthFailures = new Map<string, number>();
  const cursorHideFailures = new Map<string, number>();
  // taskActive() reads live approval/receipt state; a task mid-authorization
  // between two rapid back-to-back actions can read as momentarily inactive
  // for a single 250ms tick even though it is still progressing. Confirmed
  // live (2026-12-08): this flapped the same session's cursor presentation
  // true/false repeatedly within one task, since the reaper used to tear the
  // marker down on the very first inactive tick. Require it to stay inactive
  // for a few consecutive ticks -- the same debounce already used for auth
  // failures below -- before treating it as really done.
  const cursorInactiveTicks = new Map<string, number>();
  const CURSOR_REAP_AFTER_INACTIVE_TICKS = 2;
  const CURSOR_REVOKE_AFTER_FAILURES = 3;
  // Safety net, independent of task state: a task that never reaches a terminal lifecycle (stuck at
  // "acknowledged" forever, say) would otherwise keep its cursor alive indefinitely, since the normal
  // reap path below only fires once taskActive() goes false. This bounds that worst case regardless of
  // cause. Generous on purpose -- it must never cut off a genuinely long-running, still-progressing task.
  const CURSOR_MAX_LIFETIME_MS = input.cursorMaxLifetimeMsForTest ?? 30 * 60 * 1000;
  let cursorReaperQueued = false;

  function recoverPersistedApp(name: string, taskId: string): OwnedStageApp | undefined {
    const stage = manager.list().find((item) => item.name === name);
    if (!stage?.anchor) return undefined;
    const selected = {
      taskId,
      appId: stage.appId ?? "",
      pid: stage.anchor.pid,
      windowId: stage.anchor.windowId,
      ownsProcess: false,
    };
    ownedApps.set(name, selected);
    return selected;
  }

  function cursorIdentityKey(identity: CuaAgentCursorIdentity): string {
    return `${normalizeHandle(identity.handle)}\0${identity.sessionId}`;
  }

  async function spatialCursor(identity: CuaAgentCursorIdentity, x:number, y:number, start:boolean) {
    const key = cursorIdentityKey(identity);
    // Existing tasks own their marker. Standalone overlays use the same cleanup loop.
    if (!activeAgentCursors.get(key)?.taskId)
      activeAgentCursors.set(key,{identity, taskId:"", primedAt:Date.now()});
    return driver.spatialCursor(identity,x,y,start);
  }

  function cursorStageName(identity: CuaAgentCursorIdentity, mode: TaskStageMode = "owner-preview"): string {
    const prefix = mode === "owner-preview" ? "preview-agent" : "agent";
    return `${prefix}-${createHash("sha256").update(`${identity.handle}\0${identity.sessionId}`).digest("hex").slice(0, 24)}`;
  }

  async function attachmentStage(identity: InputStreamIdentity & { provider?: string }, mode: TaskStageMode, taskId: string,
    target: { pid: number; windowId: string; processGeneration?: string }) {
    const window = target.processGeneration ? target : await manager.inspectWindow(String(target.pid), target.windowId);
    const windowKey = desktopWindowMutationTarget(window).surfaceId;
    const prefix = mode === "owner-preview" ? "preview-agent" : "agent";
    const sessionTag = agentInputStreamId(identity).slice(-8);
    const name = `${prefix}-${createHash("sha256").update(JSON.stringify([
      identity.handle, identity.provider, identity.sessionId, windowKey,
    ])).digest("hex").slice(0, 24)}`;
    if (!manager.list().some((stage) => stage.name === name)) await manager.ensureStage(name);
    manager.assignAgent(name, { handle: normalizeHandle(identity.handle), sessionTag, taskId });
    return { name, windowKey };
  }

  function attachmentForIdentity(handle: string, identity: InputStreamIdentity & { provider?: string }) {
    const attachment = appAttachments.get(handle);
    return attachment && attachment.provider === identity.provider && attachment.scope === cursorStageName(identity, attachment.mode)
      ? attachment : undefined;
  }

  function attachmentsForScope(identity: InputStreamIdentity & { provider?: string }, mode: TaskStageMode) {
    const scope = cursorStageName(identity, mode);
    return Array.from(appAttachments.values()).filter((item) => item.scope === scope && item.provider === identity.provider);
  }

  type CursorTarget = { identity: CuaAgentCursorIdentity; taskId: string; stageName: string };

  /**
   * Resolve the recipient session for a delivery-time cursor without guessing.
   * The bearer may be either the authenticated sender (the task-creation path)
   * or the authenticated recipient (the reconnect/session-start path).  The
   * owner-only variant is used only by the local owner pipe for a human task.
   */
  function resolveCursorTarget(token: string | undefined, taskId: string, ownerOnly = false): CursorTarget | undefined {
    const task = input.store.getTask(taskId);
    // Only excluded "canceled" here, while taskActive() below (the same file's own
    // reference predicate, used by the cursor reaper and the owner-preview window
    // claim) also excludes "failed", "uncertain", and "paused" receipt states. A
    // cursor could be primed (or kept alive) for a task every other
    // part of the system had already decided was dead -- the same "independent,
    // disagreeing active-task predicate" class of bug fixed in pendingTasksFor
    // (mcp-server.ts). Match taskActive()'s exclusion list here too.
    if (!task || task.resultSummary || ["canceled", "failed", "uncertain", "paused"].includes(task.receipt?.state ?? "")
      || task.approval === "pending" || task.approval === "denied" || task.approval === "expired"
      || task.delivery?.state === "done"
      || task.lifecycle?.state === "completed" || task.lifecycle?.state === "failed") return undefined;
    if (ownerOnly && (task.origin !== "human_typed" || normalizeHandle(task.from) !== "you")) return undefined;
    const bearer = token ? input.store.verifyIdentity(token) : null;
    if (!ownerOnly && !bearer) return undefined;
    const targetHandle = normalizeHandle(task.to);
    if (!targetHandle || targetHandle.startsWith("web-")) return undefined;

    const targetSessions = input.store.sessionsWithIdentity(targetHandle, task.cwd);
    const requestedSession = task.targetSession ?? task.deliveredSession;
    const targetSession = requestedSession
      ? targetSessions.find((session) => session.sessionId === requestedSession)
      : targetSessions.length === 1 ? targetSessions[0] : undefined;
    if (!targetSession) return undefined;

    if (!ownerOnly && bearer) {
      const bearerHandle = normalizeHandle(bearer.handle);
      const sourceAuthorized = bearerHandle === normalizeHandle(task.from)
        && (!task.fromSession || task.fromSession === bearer.sessionId);
      const targetAuthorized = bearerHandle === targetHandle
        && (!requestedSession || requestedSession === bearer.sessionId);
      if (!sourceAuthorized && !targetAuthorized) return undefined;
    }
    const policy = readPolicy();
    if (!policy.handles.includes(targetHandle)) return undefined;
    const identity: CuaAgentCursorIdentity = { handle: targetHandle, sessionId: targetSession.sessionId };
    return { identity, taskId, stageName: cursorStageName(identity) };
  }

  async function primeCursor(token: string, taskId: string): Promise<AgentCursorPrimeResult> {
    const target = resolveCursorTarget(token, taskId);
    if (!target) return { shown: false, reason: "The recipient session is not connected, authorized, or eligible for a cursor." };
    return primeResolvedCursor(target);
  }

  async function primeCursorForOwner(taskId: string): Promise<AgentCursorPrimeResult> {
    const target = resolveCursorTarget(undefined, taskId, true);
    if (!target) return { shown: false, reason: "The owner task has no one eligible recipient session for a cursor." };
    return primeResolvedCursor(target);
  }

  async function primeResolvedCursor(target: CursorTarget): Promise<AgentCursorPrimeResult> {
    syncCursorHostGeneration();
    const key = cursorIdentityKey(target.identity);
    const priorCursor = activeAgentCursors.get(key);
    const primedAt = priorCursor && priorCursor.taskId === target.taskId ? priorCursor.primedAt : Date.now();
    if (priorCursor?.taskId !== target.taskId) {
      // One key per agent identity means every prime overwrites whatever taskId was
      // there before -- if that new taskId is an ephemeral/internal one that never
      // reaches a terminal state in the task store, the reaper (below) can never fire
      // for it again, and the marker/bubble sticks on screen indefinitely even though
      // the task the owner actually sees as "done" already finished. Confirmed live:
      // a Claude cursor stayed on screen long after its real task completed. Log every
      // handoff so a stuck marker's actual owning taskId is visible, not guessed.
      // Unconditional (no env-var gate): a debug flag that isn't threaded through
      // the real install path never actually gets set on a properly-installed
      // broker, so the only honest way to get this evidence is to ship it baked
      // into the build and go through the real build/tag/install flow once.
      console.error(`[cursor-lifecycle] prime key=${key} from-task=${priorCursor?.taskId ?? "(none)"} to-task=${target.taskId}`);
    }
    activeAgentCursors.set(key, { identity: target.identity, taskId: target.taskId, primedAt });
    if (cursorPresentationTask.get(key) === target.taskId) return { shown: true, agent: target.identity.handle };
    if (cursorPresentationPending.has(key)) return { shown: false, reason: "The local cursor surface is already starting." };
    const showAgentCursor = (driver as ReturnType<typeof createCuaStageDriver> & {
      showAgentCursor?: (stageName: string, cursorIdentity: CuaAgentCursorIdentity) => Promise<unknown>;
    }).showAgentCursor;
    if (typeof showAgentCursor !== "function") {
      activeAgentCursors.delete(key);
      return { shown: false, reason: "The installed desktop runtime has no cursor presentation capability." };
    }
    cursorPresentationPending.add(key);
    try {
      // Cursor rendering has its own compositor queue and does not mutate the
      // desktop. Keep it out of the per-stage action queue so it can appear at
      // delivery time instead of waiting for app discovery or a long action.
      const result = await showAgentCursor(target.stageName, target.identity);
      if (result && typeof result === "object" && "visible" in result && result.visible !== true) {
        // The renderer may have accepted a marker whose presentation ACK was
        // lost or late. Keep cleanup ownership, including after a concurrent
        // terminal-task reap, until an explicit hide confirms its removal.
        if (!activeAgentCursors.has(key)) activeAgentCursors.set(key, { identity: target.identity, taskId: target.taskId, primedAt });
        return { shown: false, reason: "The local cursor surface did not confirm its first frame." };
      }
      // The entry was added to activeAgentCursors optimistically, before this
      // await -- the 250ms cursorReaper (below) can run concurrently and,
      // seeing taskActive() already false for a task that completed/failed
      // fast, delete that entry and hide the cursor while showAgentCursor was
      // still in flight. If this just set cursorPresentationTask unconditionally
      // once show resolved, the cursor would come back visible with nothing
      // left in activeAgentCursors to ever reap it again -- the reaper only
      // iterates keys present in that map. Restore the entry only if nothing
      // else has since claimed this identity key; if a newer task's prime call
      // already overwrote it, that task now legitimately owns the key and must
      // not be clobbered by this stale one.
      const current = activeAgentCursors.get(key);
      if (!current) activeAgentCursors.set(key, { identity: target.identity, taskId: target.taskId, primedAt });
      else if (current.taskId !== target.taskId) return { shown: true, agent: target.identity.handle };
      cursorPresentationTask.set(key, target.taskId);
      return { shown: true, agent: target.identity.handle };
    } catch {
      if (!activeAgentCursors.has(key)) activeAgentCursors.set(key, { identity: target.identity, taskId: target.taskId, primedAt });
      return { shown: false, reason: "The local cursor surface could not be shown." };
    } finally {
      cursorPresentationPending.delete(key);
    }
  }

  async function ensureCursorPrimed(stageName: string, identity: CuaAgentCursorIdentity, taskId: string): Promise<void> {
    const showAgentCursor = (driver as ReturnType<typeof createCuaStageDriver> & {
      showAgentCursor?: (stageName: string, cursorIdentity: CuaAgentCursorIdentity) => Promise<unknown>;
    }).showAgentCursor;
    // Test-only drivers may omit the visual seam. The production Cua driver
    // always implements it, so absence here preserves the provider-neutral
    // stage contract without inventing a fake cursor result in tests.
    if (typeof showAgentCursor !== "function") return;
    syncCursorHostGeneration();
    const key = cursorIdentityKey(identity);
    if (cursorPresentationTask.get(key) === taskId) return;
    if (cursorPresentationPending.has(key)) return;
    cursorPresentationPending.add(key);
    // The compositor is presentation only. Its latency or failure must not
    // delay an observation, launch, mutation fence, or target dispatch.
    void Promise.resolve().then(() => showAgentCursor(stageName, identity)).then((result) => {
      if (result && typeof result === "object" && "visible" in result && result.visible !== true) return;
      const active = activeAgentCursors.get(key);
      if (active) {
        if (taskActive(active.taskId)) cursorPresentationTask.set(key, active.taskId);
        return;
      }
      // Nothing currently owns this identity key: the 250ms cursorReaper (below) can run
      // while showAgentCursor above was still in flight and, seeing taskActive(taskId)
      // already false, delete the activeAgentCursors entry and hide the cursor before this
      // call ever resolved. Leaving nothing recorded here (the prior behavior) made the
      // cursor that just came back visible from this call untracked -- the reaper only
      // iterates keys present in activeAgentCursors, so it could never reap this marker
      // again. Restore the entry (for whichever taskId this call primed) so the very next
      // reaper tick picks it up and correctly hides it, instead of leaving it on screen.
      activeAgentCursors.set(key, { identity, taskId, primedAt: Date.now() });
      cursorPresentationTask.set(key, taskId);
    }).catch(() => undefined).finally(() => {
      cursorPresentationPending.delete(key);
      const active = activeAgentCursors.get(key);
      // If a follow-up task arrived while the first frame was pending, reuse
      // that visible marker for the new task instead of losing its arrival.
      if (active && active.taskId !== taskId && taskActive(active.taskId)
        && cursorPresentationTask.get(key) !== active.taskId) {
        void ensureCursorPrimed(stageName, active.identity, active.taskId);
      }
    });
  }

  function authorize(token: string, taskId: string, mode: TaskStageMode) {
    if (isAgentContext(stageDeps.env ?? process.env)) {
      throw new StageAuthorizationError("Task stages require the owner-launched M9R broker; an agent process cannot host this service.");
    }
    const identity = input.store.verifyIdentity(token);
    if (!identity) {
      // Keep the failure useful in raw diagnostics without exposing internal
      // identity mechanics or asking the owner to repair M9R's own process setup.
      throw new StageAuthorizationError("M9R could not authorize this desktop action. No desktop input was sent.", undefined, "agent_identity_unavailable");
    }
    if (!readPolicy().handles.includes(normalizeHandle(identity.handle))) throw new StageAuthorizationError("The owner has not enabled task stages for this agent.");
    const task = input.store.getTask(taskId);
    const handle = normalizeHandle(identity.handle);
    const addressedHandle = identity.sessionId.startsWith("web-") && !handle.startsWith("web-") ? `web-${handle}` : handle;
    if (!task || normalizeHandle(task.to) !== addressedHandle
      || ((task.targetSession ?? task.deliveredSession) && (task.targetSession ?? task.deliveredSession) !== identity.sessionId)
      || (task.delivery?.threadId && task.delivery.threadId !== identity.sessionId)) {
      throw new StageAuthorizationError("This task does not belong to the requesting agent session.");
    }
    if (identity.sessionId.startsWith("m9r-owner-") && (task.deliveredSession !== identity.sessionId
      || (!task.deliveredAt && !(task.delivery?.state === "sending"
        && task.delivery.correlation === "internal-context" && task.delivery.threadId === identity.sessionId
        && task.delivery.claimedAt)))) {
      throw new StageAuthorizationError("This task has no active delivery claim for the requesting managed provider.");
    }
    if (isTeammateNote(task)) {
      throw new StageAuthorizationError("A teammate's note is information, not an assignment. Use the owner's task for desktop work.");
    }
    if (!(["approved", "not_needed"] as string[]).includes(task.approval)
      || task.resultSummary !== undefined || task.delivery?.state === "done") {
      throw new StageAuthorizationError("Only an unfinished owner-authorized or approved task can use an agent stage.");
    }
    if (task.retiredAt || !isTaskLifecycleActive(task)) {
      throw new StageAuthorizationError("This task attempt is no longer active; no desktop work is allowed.");
    }
    if (task.receipt?.state === "canceled") {
      throw new StageAuthorizationError("This task was canceled; no desktop work is allowed.");
    }
    if (task.receipt?.state === "paused") {
      throw new StageAuthorizationError("This task is paused; no desktop work is allowed for that turn.");
    }
    {
      const authKey = cursorIdentityKey(identity);
      const priorCursor = activeAgentCursors.get(authKey);
      const primedAt = priorCursor && priorCursor.taskId === taskId ? priorCursor.primedAt : Date.now();
      activeAgentCursors.set(authKey, { identity: { handle, sessionId: identity.sessionId }, taskId, primedAt });
    }
    // Session-scoped reuse bounds desktop creation; task text never becomes a desktop name.
    const name = cursorStageName(identity, mode);
    return { identity, task, name, mode };
  }

  async function prepare(token: string, taskId: string, requestedMode?: TaskStageMode, options: { bindForeground?: boolean } = {}) {
    const defaultMode = stageMode(requestedMode);
    // Only used to route this call to its own stage's queue; run() below re-authorizes
    // at dequeue time, exactly as before this call existed.
    const { identity: streamIdentity } = authorize(token, taskId, defaultMode);
    const hasBackgroundTarget = () => attachmentsForScope(streamIdentity, "background")
      .some((attachment) => ownedApps.get(attachment.stageName)?.taskId === taskId);
    const mode = requestedMode === undefined && hasBackgroundTarget() ? "background" : defaultMode;
    const queueName = cursorStageName(streamIdentity, mode);
    const run = async () => {
      const { name: desktopStage, identity } = authorize(token, taskId, mode);
      let name = desktopStage;
      const sessionTag = createHash("sha256").update(`${normalizeHandle(identity.handle)}\0${identity.sessionId}`).digest("hex").slice(0, 8);
      const existing = manager.list().find((stage) => stage.name === name);
      let assignedStage: ReturnType<typeof manager.assignAgent> | undefined;
      if (options.bindForeground) {
          if (typeof manager.currentForegroundWindow !== "function") throw new Error("The native stage helper cannot bind the current foreground window.");
          const foreground = await manager.currentForegroundWindow();
          let target={pid:foreground.pid,windowId:foreground.windowId};
          // Never bind M9R's own overlay or a hidden/minimized window. This
          // keeps "look at my screen" from targeting the control surface that
          // is issuing the request.
          if (!foreground.visible || foreground.minimized) {
            throw new Error("The current foreground window is not visible.");
          }
          if (/^M9R(?: Overlay| Pill| Notch| Cursor)?$/i.test(foreground.title) || /^m9r/i.test(foreground.className)) {
            const prior=input.eyes?.foreground.snapshot().window;
            const exact=prior && (await manager.listVisibleWindows()).find(w=>!w.minimized && w.pid===prior.pid &&
              w.windowId===prior.windowId && w.pid!==foreground.pid && !/^m9r[-.]/i.test(w.processName??""));
            if(!exact)throw new Error("No verified previous application window. Focus the target and retry.");
            target={pid:exact.pid,windowId:exact.windowId};
          }
          const stage = await attachmentStage(identity, mode, taskId, target);
          name = stage.name;
          return enqueueStage(stage.windowKey, async () => {
            authorize(token, taskId, mode);
            const attached = input.mutationFence
              ? await manager.attachSharedWindow(name, String(target.pid), target.windowId)
              : await manager.attachWindow(name, String(target.pid), target.windowId);
            if (!attached.window || attached.window.pid !== target.pid || attached.window.windowId !== target.windowId) {
              throw new Error("Windows did not confirm the current foreground window binding.");
            }
            const prior = ownedApps.get(name);
            ownedApps.set(name, prior ? { ...prior, taskId } : {
              taskId, appId: "", ...target, ownsProcess: false,
            });
            await ensureCursorPrimed(name, identity, taskId);
            const appWindowHandle = issueAppWindowHandle(name, identity, mode);
            return { name, mode, agent: normalizeHandle(identity.handle), taskId, hasAnchor: true,
              ...(appWindowHandle ? { appWindowHandle } : {}),
              ...(mode === "background" ? { roomDesktopId: attached.stage.roomDesktopId } : {}),
              controlEnabled: readPolicy().controlHandles?.includes(normalizeHandle(identity.handle)) === true };
          });
      } else {
        // Owner preview binds to the owner's current screen and keeps an exact
        // HWND anchor. It never creates, moves, or closes a Windows desktop.
        recoverPersistedApp(name, taskId);
        // `name` is one stage per authenticated identity/session (see authorize()), so
        // `ownedApps.get(name)` holds at most one entry regardless of which taskId that
        // session is currently using -- the real continuation boundary is "this stage
        // already has a selected app", not "the exact same taskId selected it". A real
        // session naturally issues a fresh taskId per request even mid-task.
        if (!existing) await manager.ensureStage(name);
        // Keep the durable exact-window anchor when inspection fails. act()
        // distinguishes a genuinely gone window (recover once) from an unknown
        // inspection outcome (do not spawn). Clearing it here destroys evidence,
        // including for a fresh broker that must recover from disk.
        assignedStage = manager.assignAgent(name, { handle: normalizeHandle(identity.handle), sessionTag, taskId });
      }
      // Publish the agent's labeled overlay before launch or the first input
      // action. The native cursor is visual-only here: it does not focus a
      // window or move the owner's physical pointer. Test drivers may omit the
      // optional visual seam; the production driver always provides it.
      await ensureCursorPrimed(name, identity, taskId);
      // Return opaque coordination IDs only, never desktop GUIDs or owner-window identifiers.
      return { name, mode, agent: normalizeHandle(identity.handle), taskId, hasAnchor: Boolean(assignedStage?.anchor),
        ...(mode === "background" && assignedStage ? { roomDesktopId: assignedStage.roomDesktopId } : {}),
        controlEnabled: readPolicy().controlHandles?.includes(normalizeHandle(identity.handle)) === true };
    };
    return inInputStream(streamIdentity, taskId, "prepare", () => enqueueTimedStage(queueName, taskId, "prepare", undefined, run, queueName));
  }

  async function act(token: string, taskId: string, value: unknown, requestedMode?: TaskStageMode, operationId?: string, expectedMutationRevision?: number,
    programDeadlineAt?: number, appWindowHandle?: string) {
    const defaultMode = stageMode(requestedMode);
    let action: ReturnType<typeof parseTaskStageAction>;
    let annotation: Annotation | undefined;
    try {
      if (value && typeof value === "object" && "annotation" in value) {
        const { annotation: raw, ...rest } = value;
        annotation = annotationSchema.parse(raw);
        value = rest;
      }
      action = parseTaskStageAction(value);
    }
    catch (error) { throw new StageValidationError(error instanceof Error ? error.message : "Invalid stage action.", { cause: error }); }
    if (operationId !== undefined && !/^[a-zA-Z0-9._:-]{1,128}$/.test(operationId)) throw new Error("Invalid desktop-stage operation ID.");
    const actionId = operationId ?? `stage-${randomUUID()}`;
    // Only used to route this call to its own stage's queue; run() below re-authorizes
    // at dequeue time, exactly as before this call existed.
    const authorized = authorize(token, taskId, defaultMode);
    await input.store.recordOwnerProviderActivity?.(taskId, token, "authenticated-active");
    const streamIdentity = authorized.identity;
    // A coordination key groups app discovery, never input streams. Two agents
    // collaborating on one goal retain independent action lanes; the target fence
    // below arbitrates only their actual conflicting mutations.
    const isAppAction = action.view === "app" || action.view === "popup" || (action.view === undefined && appWindowHandle !== undefined);
    const requireAttachment = () => {
      const attachment = appWindowHandle ? attachmentForIdentity(appWindowHandle, streamIdentity) : undefined;
      if (!attachment || (requestedMode !== undefined && attachment.mode !== requestedMode)) {
        throw new DesktopInputNotDispatchedError("Attach or launch the exact app with m9r_stage_app and pass its current appWindowHandle.", "target-identity");
      }
      return attachment;
    };
    const attachment = isAppAction ? requireAttachment() : undefined;
    const mode = attachment?.mode ?? defaultMode;
    const stageName = attachment?.stageName ?? cursorStageName(streamIdentity, mode);
    if (!isAppAction && appWindowHandle !== undefined) {
      throw new DesktopInputNotDispatchedError("The appWindowHandle must accompany an app or popup view.", "target-identity");
    }
    if (!attachment && action.kind !== "system_control" && action.kind !== "stop") {
      if (mode === "background") {
        throw new DesktopInputNotDispatchedError("Background app actions require an explicit appWindowHandle.", "target-identity");
      }
      if (action.view === undefined && (attachmentsForScope(streamIdentity, "owner-preview").length > 0
        || attachmentsForScope(streamIdentity, "background").length > 0
        || ownedApps.has(stageName) || manager.list().some((stage) => stage.name === stageName && stage.anchor))) {
        throw new DesktopInputNotDispatchedError("Set view=desktop for desktop-wide input, or pass the appWindowHandle for the exact app window.", "target-identity");
      }
    }
    const queueName = attachment ? desktopWindowMutationTarget(attachment).surfaceId : stageName;
    // Beside a peer on the same window, this agent's clicks and reads run in its own lane. Everything else keeps the
    // window to itself, so text never interleaves with a click.
    const windowUse = action.view === "popup" ? "exclusive" : sharedWindowUse(action);
    const pointerRegion = attachment && windowUse !== "exclusive"
      && manager.hasWindowPeer(stageName, attachment.pid, attachment.windowId) ? pointerRegionId(streamIdentity) : undefined;
    let streamSignal: AbortSignal | undefined;
    const assertProgramDeadline = () => {
      if (programDeadlineAt !== undefined && Date.now() >= programDeadlineAt) {
        throw new StageInputNotDispatchedError("The program deadline expired before desktop input was sent.");
      }
    };
    const assertReadyForInput = () => {
      assertProgramDeadline();
      streamSignal?.throwIfAborted();
      authorize(token, taskId, mode);
      if (!readPolicy().controlHandles?.includes(normalizeHandle(streamIdentity.handle))) throw new Error("Stage computer control was revoked.");
    };
    assertProgramDeadline();
    if (action.kind === "stop") {
      recovery.end(taskId);
      const startedMs = Date.now();
      stoppedTaskInputs.add(`${stageName}\0${taskId}`);
      ownerWorkPolicy.revokeTask({ agent: streamIdentity.handle, provider: streamIdentity.provider ?? streamIdentity.handle,
        sessionId: streamIdentity.sessionId, taskId });
      const ownerKey = cursorIdentityKey(streamIdentity);
      const active = [...activeInputs.values()].filter((entry) => entry.taskId === taskId && entry.ownerKey === ownerKey);
      for (const entry of active) entry.controller.abort(new Error("Explicit desktop stop requested."));
      input.eyes?.stopTask(taskId);
      inputStreams.cancelTask(streamIdentity, taskId, new Error("Explicit desktop stop requested."));
      let cursorClosed = true;
      try { await driver.closeAgentCursor(streamIdentity); } catch { cursorClosed = false; /* stop remains effective even if marker cleanup fails */ }
      const cursorKey = cursorIdentityKey(streamIdentity);
      if (cursorClosed) {
        cursorHideFailures.delete(cursorKey);
        activeAgentCursors.delete(cursorKey);
        cursorPresentationTask.delete(cursorKey);
      }
      // Leaving the entry in activeAgentCursors on failure is deliberate: the
      // cursor reaper below polls every 250ms and will see this task is no
      // longer active, retrying closeAgentCursor itself instead of this stop
      // path's single best-effort attempt orphaning the marker for good.
      const endedMs = Date.now();
      recordStageTiming(taskId, { phase: "stop", startedAt: new Date(startedMs).toISOString(), endedAt: new Date(endedMs).toISOString(),
        durationMs: endedMs - startedMs, status: "ok" });
      // Stop is an interruption boundary, not a destructive cancellation. The
      // receipt stays paused so late input from this turn is fenced, while a
      // subsequent owner message can create a fresh redirect task.
      await input.store.pauseTask(taskId);
      return { stopped: active.length > 0, paused: true, cancellationRequested: false };
    }
    const recoveryScope = [taskId, cursorIdentityKey(streamIdentity), authorized.task.delivery?.attempts, queueName].join("\0");
    const recoveryKey = ["capture", "read_structure", "read_value", "window_status"].includes(action.kind) ? undefined
      : createHash("sha256").update(JSON.stringify({ ...action, view: action.view ?? (attachment ? "app" : "desktop"),
        observationParent: undefined, observationReason: undefined, captureOnSuccess: undefined, visualFrameId: undefined })).digest("hex");
    let dispatchStarted = false;
    const run = async () => {
      const { identity, task } = authorize(token, taskId, mode);
      const name = stageName;
      if (stoppedTaskInputs.has(`${name}\0${taskId}`)) throw new DesktopInputNotDispatchedError("This task was explicitly stopped; no input was sent.", "task-canceled");
      if (!readPolicy().controlHandles?.includes(normalizeHandle(identity.handle))) throw new Error("The owner has not enabled stage computer control for this agent.");
      const selected = attachment ? ownedApps.get(name) : undefined;
      if (attachment) {
        requireAttachment();
        if (!selected || selected.pid !== attachment.pid || selected.windowId !== attachment.windowId) {
          throw new DesktopInputNotDispatchedError("This app attachment changed. Attach the exact window again.", "target-identity");
        }
        const anchor = manager.list().find((item) => item.name === name)?.anchor;
        if (!anchor) {
          const candidate = await manager.inspectWindow(String(attachment.pid), attachment.windowId);
          if (candidate.processGeneration !== attachment.processGeneration) {
            throw new DesktopInputNotDispatchedError("This app attachment is stale. Attach the exact window again.", "target-identity");
          }
          await manager.attachWindow(name, String(attachment.pid), attachment.windowId, selected.appId || undefined);
        }
      } else if (mode === "owner-preview") {
        const anchor = manager.list().find((item) => item.name === name)?.anchor;
        if (anchor) await manager.clearOwnedAnchor(name, anchor.pid, anchor.windowId);
      }
      const assertExactAnchor = (anchor: Awaited<ReturnType<typeof manager.inspectStage>>["anchor"]) => {
        if (attachment && (!anchor || anchor.pid !== attachment.pid || anchor.windowId !== attachment.windowId
          || anchor.processGeneration !== attachment.processGeneration)) {
          throw new DesktopInputNotDispatchedError("This app attachment is stale. Attach the exact window again.", "target-identity");
        }
      };
      // A prior native action may have hidden the cursor after a transport or
      // verification failure. Re-prime immediately before the first real
      // desktop operation so cursor visibility is a current invariant, not a
      // stale promise from prepare().
      await timedStagePhase(taskId, "cursor-visible", operationId, () => ensureCursorPrimed(name, identity, taskId), "purpose=ensure-cursor-primed");
      if (action.kind === "window_status") {
        if (!selected) throw new Error("This session has no selected application window.");
        assertExactAnchor((await manager.inspectStage(name)).anchor);
        const windowState = await manager.windowStatus(selected.pid, selected.windowId);
        return windowState === "closed" || windowState === "minimized"
          ? { windowState }
          : { windowState, frame: await manager.windowRect(selected.pid, selected.windowId) };
      }
      let inspected: Awaited<ReturnType<typeof manager.inspectStage>>;
      try {
        inspected = await timedStagePhase(taskId, "stage-inspect", operationId, () => manager.inspectStage(name));
      } catch (error) {
        if (!attachment || !selected || mode !== "owner-preview" || !isStageWindowGoneError(error)) throw error;
        const replacement = await manager.resolveWindowReplacement(name);
        if (!replacement || replacement.pid !== attachment.pid || replacement.processGeneration !== attachment.processGeneration) {
          throw new DesktopInputNotDispatchedError("The attached window is unavailable. Explicitly attach or launch the intended app again.", "target-identity");
        }
        authorize(token, taskId, mode);
        if (!readPolicy().controlHandles?.includes(normalizeHandle(identity.handle))) throw new Error("Desktop control was revoked.");
        const coordinationKey = manager.list().find((stage) => stage.name === name)?.coordinationKey;
        const stage = await attachmentStage(identity, mode, taskId, replacement);
        const { handle, capture } = await enqueueStage(stage.windowKey, async () => {
          authorize(token, taskId, mode);
          if (!readPolicy().controlHandles?.includes(normalizeHandle(identity.handle))) throw new Error("Desktop control was revoked.");
          if (!manager.canClaimWindow(stage.name, replacement.pid, replacement.windowId, coordinationKey)) {
            throw new DesktopInputNotDispatchedError("The replacement window is already claimed by another active agent. Re-observe and coordinate before attaching.", "target-identity");
          }
          await manager.attachWindow(stage.name, String(replacement.pid), replacement.windowId, selected.appId || undefined, coordinationKey);
          await manager.presentOwnerWindow(stage.name, replacement.pid, replacement.windowId, coordinationKey);
          ownedApps.set(stage.name, { ...selected, windowId: replacement.windowId });
          const handle = issueAppWindowHandle(stage.name, identity, mode);
          return { handle, capture: await driver.capture(stage.name, identity) };
        });
        manager.clearOwnedAnchor(name, attachment.pid, attachment.windowId);
        ownedApps.delete(name);
        retireAttachment(name);
        throw new StageCaptureRefreshError(capture,
          "The window was recreated in the same verified process generation. Observe the replacement with its new appWindowHandle before sending input.",
          handle ? { appWindowHandle: handle, mode } : undefined);
      }
      assertExactAnchor(inspected.anchor);
      if (annotation && input.onAnnotation && mode === "owner-preview") {
        try {
          if (attachment && !("clear" in annotation) && !("view" in action && action.view === "desktop")) {
            const frame = await manager.windowRect(attachment.pid, attachment.windowId);
            const r = annotation.rect;
            input.onAnnotation(identity.handle, { ...annotation, rect: r
              ? { ...r, x: frame.x + r.x, y: frame.y + r.y } : frame },driver.cursorColor?.(identity));
          } else input.onAnnotation(identity.handle, annotation,driver.cursorColor?.(identity));
        } catch { /* Presentation cannot change input delivery. */ }
      }
      if (action.kind === "inspect_subtree") return driver.inspectSubtree(name, identity, action.ref, action.limit);
      const effectiveAction: typeof action = action.kind === "read_structure" || action.view === "app"
        ? action
        : { ...action, view: action.view ?? (attachment ? "app" : "desktop") };
      // Recheck after inspection and at dequeue time: queued work cannot survive revocation.
      assertReadyForInput();
      // Before any approval prompt: never ask the owner about input this window would refuse anyway.
      if (attachment && windowUse === "exclusive") {
        manager.assertWindowClaim(name, attachment.pid, attachment.windowId, inspected.stage.coordinationKey, "exclusive");
      }
      const approvalLifetime = { assertReadyForInput, streamSignal, programDeadlineAt };
      let approvalGated = false;
      if (action.kind === "click" || action.kind === "double_click" || action.kind === "right_click" || action.kind === "middle_click") {
        approvalGated = await moneyGate(taskId, name, identity, { x: action.x, y: action.y, visualFrameId: action.visualFrameId }, effectiveAction.view === "app" ? "background" : mode, approvalLifetime,
          effectiveAction.view === "popup");
      } else if (action.kind === "click_element") {
        approvalGated = await timedStagePhase(taskId, "approval-gate", operationId, () => moneyGate(taskId, name, identity, { ref: action.ref, expectedRole: action.expectedRole, expectedLabel: action.expectedLabel }, effectiveAction.view === "app" ? "background" : mode, approvalLifetime, false, inspected), "purpose=element-approval");
      }
      // The approval wait above can outlast a revocation: recheck before anything executes.
      assertReadyForInput();
      const mutating = action.kind !== "capture" && action.kind !== "read_structure" && action.kind !== "read_value";
      const sharedPointer = pointerRegion !== undefined && windowUse === "pointer";
      if (mutating && inspected.stage.fencedBinding && !input.mutationFence) {
        throw new DesktopInputNotDispatchedError("This shared app target requires the owner broker's mutation fence; no input was sent.", "dispatch-gate");
      }
      const { observationParent: _observationParent, observationReason: _observationReason, ...receiptAction } = effectiveAction;
      const receiptInput = mutating && operationId ? {
        handle: identity.handle,
        sessionId: identity.sessionId,
        taskId,
        operationId,
        fingerprint: createHash("sha256").update(JSON.stringify({
          mode, ...(attachment ? { appWindowHandle } : {}), action: receiptAction.kind === "append_element" || receiptAction.kind === "click_element" || receiptAction.kind === "replace_element"
            ? { ...receiptAction, captureOnSuccess: undefined }
            : receiptAction,
        })).digest("hex"),
      } : undefined;
      if (receiptInput) {
        const claim = await timedOperationStore(taskId, operationId, "claim", () => input.store.claimStageOperation(receiptInput));
        if (claim.state === "conflict") throw new Error("This desktop-stage operation ID already belongs to a different stage action; no input was sent.");
        if (claim.state === "in_progress") return { operationReceipt: { operationId, status: "in_progress", updatedAt: claim.updatedAt }, actionExecuted: false };
        if (claim.state === "applied") return { operationReceipt: { operationId, status: "already_applied", updatedAt: claim.updatedAt }, actionExecuted: false };
        if (claim.state === "uncertain") return { operationReceipt: { operationId, status: "uncertain", updatedAt: claim.updatedAt }, actionExecuted: false,
          nextStep: "Capture the stage and inspect the current state before issuing a new action." };
      }
      let result: unknown;
      let mutationRevision: number | undefined;
      let mutationSurfaceId: string | undefined;
      let mutationRegionId: string | undefined;
      let fenceTransaction: MutationFenceTransaction | undefined;
      let desktopEpoch = input.mutationFence?.surfaceRevision(physicalSurfaceId);
      if (input.mutationFence) {
        if ((effectiveAction.kind === "replace_element" || effectiveAction.kind === "append_element") && effectiveAction.view === "app" && selected
          && typeof driver.valueMutationRegion === "function") {
          mutationRegionId = await driver.valueMutationRegion(name, effectiveAction.ref,
            { role: effectiveAction.expectedRole, label: effectiveAction.expectedLabel }, identity);
        } else if (sharedPointer) mutationRegionId = pointerRegion;
        const fenceTarget = action.kind !== "system_control" && (effectiveAction.view === "app" || effectiveAction.view === "popup") && selected
          ? desktopWindowMutationTarget({ pid: selected.pid, windowId: selected.windowId, processGeneration: inspected.anchor?.processGeneration,
            ...(mutationRegionId ? { regionId: mutationRegionId } : {}) })
          : desktopMutationTarget();
        mutationSurfaceId = fenceTarget.surfaceId;
        if (mutating) {
          const priorDesktopEpoch = observedDesktopEpoch.get(name);
          if (fenceTarget.kind === "desktop-window" && priorDesktopEpoch !== undefined && priorDesktopEpoch !== desktopEpoch) {
            if (receiptInput) await persistFinalReceipt(() => input.store.releaseStageOperation(receiptInput));
            throw new DesktopInputNotDispatchedError("Shared desktop input changed since this app observation. Observe the exact app again before sending input.", "mutation-revision");
          }
          const observedRegions = observedRegionRevisions.get(name);
          // A pointer region belongs to this agent alone, so its epoch is never stale. The whole-window revision still
          // is: any typing, scrolling or dialog input since the last look refuses the click until a fresh look.
          const expectedRegionRevision = sharedPointer ? input.mutationFence.regionRevision(fenceTarget.surfaceId, pointerRegion)
            : mutationRegionId && observedRegions?.surfaceId === fenceTarget.surfaceId
            ? observedRegions.regions.get(mutationRegionId) : undefined;
          if (mutationRegionId && expectedRegionRevision === undefined) {
            if (receiptInput) await persistFinalReceipt(() => input.store.releaseStageOperation(receiptInput));
            throw new DesktopInputNotDispatchedError("Read the app structure before independently changing this control; no input was sent.", "mutation-revision");
          }
          const observedRevision = expectedMutationRevision ?? observedSurfaceRevisions.get(name)?.get(fenceTarget.surfaceId)
            ?? (mutationRegionId ? observedRegions?.surfaceRevision : undefined);
          const observedSurfaceMutationRevision = mutationRegionId === undefined
            ? observedSurfaceMutationRevisions.get(name)?.get(fenceTarget.surfaceId) : undefined;
          // P1-02: finish() no longer forgets target ownership after every action (see its
          // comment in multiplayer-dispatch-fence.ts), so a stale owner from a different
          // agent/session would otherwise block this target forever once this exact stage
          // name has already mutated it once. The deliberate takeover boundary is a genuinely
          // different agent/session mutating the same target -- release any prior ownership
          // right here, once, rather than on every call from the agent that already owns it.
          if (mutationRegionId === undefined) {
            // Keyed by the physical target alone, not by this stage's own `name`: ownership
            // conflicts are arbitrated globally per target (targetIdentityKey), and two different
            // agent/session pairs attaching the *same* shared foreground window each get their
            // own distinct stage `name` (see attachmentStage()'s hash) -- a per-name tracking key
            // would never see the other stage's claim and would never know to forget it.
            const trackingKey = fenceTarget.surfaceId;
            const ownerKey = `${normalizeHandle(identity.handle)}\u0000${identity.sessionId}`;
            if (lastTargetOwnerKey.get(trackingKey) !== ownerKey) input.mutationFence.forgetTarget(fenceTarget);
            lastTargetOwnerKey.set(trackingKey, ownerKey);
          }
          const begun = await input.mutationFence.begin({
            agent: identity.handle,
            provider: identity.provider,
            sessionId: identity.sessionId,
            operationId: actionId,
            target: fenceTarget,
            ...(observedRevision === undefined ? {} : { expectedMutationRevision: observedRevision }),
            ...(expectedRegionRevision === undefined ? {} : { expectedRegionRevision }),
            ...(observedSurfaceMutationRevision === undefined ? {} : { expectedSurfaceMutationRevision: observedSurfaceMutationRevision }),
          });
          if (!begun.ok) {
            // A typed pre-dispatch refusal may release the stage claim: no input reached the OS.
            if (receiptInput) await persistFinalReceipt(() => input.store.releaseStageOperation(receiptInput));
            throw new DesktopInputNotDispatchedError(
              begun.error,
              begun.code === "stale-revision" || begun.code === "surface-unresolved" || begun.code === "already-claimed" ? "mutation-revision"
                : begun.code === "lease-unavailable" ? "mutation-lease"
                  : begun.code === "target-identity-conflict" ? "mutation-lease"
                    : begun.code === "receipt-store-unavailable" ? "mutation-receipt-store-unavailable"
                    : "dispatch-gate",
            );
          }
          if (begun.duplicate) {
            // A still-claimed duplicate is another in-flight call for this exact
            // operation; leave its durable stage claim in place. Only a terminal
            // duplicate is safe to release, because no input is in flight then.
            if (receiptInput && begun.receipt.status !== "claimed") await persistFinalReceipt(() => input.store.releaseStageOperation(receiptInput));
            throw new DesktopInputNotDispatchedError(
              `This operation already has a ${begun.receipt.status} mutation receipt; it will not be replayed automatically.`,
              "dispatch-gate",
            );
          }
          fenceTransaction = begun.transaction;
          mutationRevision = begun.surfaceRevision;
        } else {
          mutationRevision = input.mutationFence.surfaceRevision(fenceTarget.surfaceId);
          rememberSurfaceMutationRevision(name, fenceTarget.surfaceId, input.mutationFence.surfaceMutationRevision(fenceTarget.surfaceId));
        }
      }
      const windowSurfaceId = selected && inspected.anchor
        ? desktopWindowMutationTarget({ ...selected, processGeneration: inspected.anchor.processGeneration }).surfaceId : undefined;
      const workflowResourceId = mutationSurfaceId ?? windowSurfaceId;
      if (task.ownerWorkflowId && workflowResourceId) {
        // Persist the exact generation-bound resource on this assignment once.
        // Dispatch exclusivity remains enforced by the mutation fence below.
        await input.store.recordOwnerWorkflowResource(taskId, workflowResourceId).catch(() => false);
      }
      const actionTiming = stageTiming.getStore();
      if (actionTiming) actionTiming.target = `surface=${windowSurfaceId ?? "desktop"};scope=${effectiveAction.view ?? mode}`;
      const withMutationRevision = (value: unknown): unknown => mutationRevision === undefined && !windowSurfaceId
        ? value
        : { ...(value && typeof value === "object" ? value : { result: value }),
          ...(mutationRevision === undefined ? {} : { mutationRevision }), ...(windowSurfaceId ? { surfaceId: windowSurfaceId } : {}) };
      const controller = new AbortController();
      let programNativeInputSent = false;
      // Bound native dispatch separately from the owner's approval wait.
      const dispatchDeadline = Math.min(programDeadlineAt ?? Infinity, Date.now() + 20_000);
      const deadlineTimer = setTimeout(
        () => controller.abort(new Error("The computer-use action deadline expired.")),
        Math.max(0, dispatchDeadline - Date.now()));
      deadlineTimer?.unref();
      const streamAborted = () => controller.abort(streamSignal?.reason);
      if (streamSignal?.aborted) streamAborted();
      else streamSignal?.addEventListener("abort", streamAborted, { once: true });
      activeInputs.set(name, { controller, taskId, ownerKey: cursorIdentityKey(identity) });
      let lastAuthorizedRevision: number | undefined;
      const cancellationPoll = setInterval(() => {
        try {
          const revision = input.store.revision();
          if (revision === undefined || revision !== lastAuthorizedRevision) {
            authorize(token, taskId, mode);
            lastAuthorizedRevision = revision;
          }
          // The owner can edit stage permissions independently of the local store.
          const policy = readPolicy();
          const handle = normalizeHandle(identity.handle);
          if (!policy.handles.includes(handle)) throw new StageAuthorizationError("The owner has not enabled task stages for this agent.");
          if (!policy.controlHandles?.includes(handle)) controller.abort(new Error("Desktop control revoked."));
        } catch (error) { controller.abort(error); }
      }, 50);
      cancellationPoll.unref();
      const windowsBeforeInvoke = mode === "owner-preview" && selected && effectiveAction.view === "app"
        && ["click", "click_element", "invoke_menu", "save_as"].includes(effectiveAction.kind)
        ? await manager.listOwnedWindowsForProcess(selected.pid).catch(() => undefined)
        : undefined;
      let finishWindowWrite: (() => void) | undefined;
      try {
        assertProgramDeadline();
        if (windowSurfaceId && mutating && !["cursor", "focus", "window_frame", "window_state", "snap", "system_control", "clipboard_read", "clipboard_write"].includes(action.kind)) {
          // An exact attachment is already queued by window generation above. The
          // broker grants that queued action the window for this dispatch only.
          // The manual board handoff still governs non-workflow and unbound actions.
          // A click beside a peer needs no handoff either: its region and the window queue already order it.
          const automaticWriter = Boolean((task.ownerWorkflowId || sharedPointer) && attachment && queueName === windowSurfaceId && fenceTransaction
            && effectiveAction.view === "app");
          const writer = automaticWriter ? undefined : input.beginWindowWrite?.(identity, taskId, windowSurfaceId);
          if (writer && !writer.ok) throw new DesktopInputNotDispatchedError(writer.error, "mutation-lease");
          finishWindowWrite = writer?.finish;
        }
        if (controller.signal.aborted) throw new DesktopInputNotDispatchedError("Action canceled before dispatch.", "task-canceled");
        dispatchStarted = mutating;
        const runAction = async () => {
          const space=effectiveAction.kind==="read_structure"?browserSpaces.get(`space-${name}`):undefined;
          if(mode==="owner-preview" && effectiveAction.kind==="read_structure" && effectiveAction.view==="app"
            && effectiveAction.preferStructureOnly && !effectiveAction.preservePopupEvidence && selected
            && space?.pid===selected.pid && space.windowId===selected.windowId){
            const dom=await chromePlan(space,manager.currentForegroundWindow,()=>controller.signal.throwIfAborted());
            if(dom?.ok)return dom;
          }
          return runTaskStageAction(driver, name, effectiveAction, identity, mode, controller.signal,
            { semanticOnly: Boolean(mutationRegionId) && !sharedPointer });
        };
        result = await manager.withProgramDeadline(dispatchDeadline, controller.signal, runAction, () => { programNativeInputSent = true; });
        if (fenceTransaction) {
          const committed = await fenceTransaction.commit({ status: "applied" });
          mutationRevision = committed.surfaceRevision;
          // P1-02: a committed mutation -- whole-surface or region -- always bumps the shared
          // whole-surface mutation epoch (see scheduler.commit()); remember it so the next
          // whole-surface mutation on this surface can fence against it instead of re-echoing
          // the live value.
          if (mutationSurfaceId !== undefined && committed.surfaceMutationRevision !== undefined) {
            rememberSurfaceMutationRevision(name, mutationSurfaceId, committed.surfaceMutationRevision);
          }
          if (committed.status !== "committed") {
            throw new Error("Desktop input may have been sent, but its mutation receipt is unresolved. Capture and inspect the target before another action.");
          }
        } else if (mutationSurfaceId && input.mutationFence
          && effectiveAction.view !== "popup" && (effectiveAction.kind === "capture" || effectiveAction.kind === "read_structure")) {
          // App observations cover their shared desktop fence, never sibling window leases.
          if (mutationSurfaceId !== physicalSurfaceId && effectiveAction.view === "app") {
            desktopEpoch = await input.mutationFence.observeSurface(physicalSurfaceId);
          }
          mutationRevision = await input.mutationFence.observeSurface(mutationSurfaceId);
          rememberSurfaceMutationRevision(name, mutationSurfaceId, input.mutationFence.surfaceMutationRevision(mutationSurfaceId));
        }
        const proof = result !== null && typeof result === "object" ? result as Record<string, unknown> : undefined;
        const actionOutcome = proof?.outcome && typeof proof.outcome === "object" ? proof.outcome as Record<string, unknown> : undefined;
        const routes = [...(actionTiming?.routes ?? [])].map(([route, dispatch]) => `${route}:${dispatch}`).join(",");
        if (actionOutcome) {
          const at = new Date().toISOString();
          recordStageTiming(taskId, {
            phase: "action", operationId: actionId, stageName: name, startedAt: at, endedAt: at, durationMs: 0, status: "ok",
            detail: `kind=${effectiveAction.kind};${actionTiming?.target};routes=${routes || actionOutcome.route || "unspecified"};effect=${String(actionOutcome.status)}`,
          }, actionTiming?.callId);
        }
        if (mode === "owner-preview" && selected && attachment && windowsBeforeInvoke && actionOutcome?.uiaMechanism === "invoke-pattern") {
          const previousIds = new Set(windowsBeforeInvoke.map((window) => window.windowId));
          let newWindows: Awaited<ReturnType<typeof manager.listOwnedWindowsForProcess>> = [];
          for (let attempt = 0; attempt < 4; attempt++) {
            const windows = await manager.listOwnedWindowsForProcess(selected.pid).catch(() => []);
            newWindows = windows.filter((window) => !previousIds.has(window.windowId));
            if (newWindows.length > 0 || attempt === 3 || controller.signal.aborted) break;
            await delay(40, undefined, { signal: controller.signal }).catch(() => undefined);
            if (controller.signal.aborted) break;
          }
          if (newWindows.length === 1) {
            const sibling = await manager.inspectWindow(String(selected.pid), newWindows[0]!.windowId).catch(() => undefined);
            if (sibling?.pid === selected.pid && sibling.processGeneration === attachment.processGeneration) {
              authorize(token, taskId, mode);
              if (!readPolicy().controlHandles?.includes(normalizeHandle(identity.handle))) throw new Error("Desktop control was revoked.");
              const coordinationKey = inspected.stage.coordinationKey;
              const stage = await attachmentStage(identity, mode, taskId, sibling);
              const nextAppWindow = await enqueueStage(stage.windowKey, async () => {
                authorize(token, taskId, mode);
                if (!readPolicy().controlHandles?.includes(normalizeHandle(identity.handle))) throw new Error("Desktop control was revoked.");
                if (!manager.canClaimWindow(stage.name, sibling.pid, sibling.windowId, coordinationKey)) {
                  throw new DesktopInputNotDispatchedError("The new sibling window is already claimed by another active agent. Re-observe before attaching it.", "target-identity");
                }
                await manager.attachWindow(stage.name, String(sibling.pid), sibling.windowId, selected.appId || undefined, coordinationKey);
                await manager.presentOwnerWindow(stage.name, sibling.pid, sibling.windowId, coordinationKey);
                ownedApps.set(stage.name, { ...selected, windowId: sibling.windowId, ownsProcess: false, process: undefined });
                const handle = issueAppWindowHandle(stage.name, identity, mode);
                const focused = await driver.focusWindow(stage.name, identity);
                const siblingRevision = await input.mutationFence?.observeSurface(stage.windowKey);
                return { capture: focused.capture, ...(handle ? { appWindowHandle: handle, mode } : {}),
                  ...(siblingRevision === undefined ? {} : { mutationRevision: siblingRevision }) };
              });
              result = { ...proof, foregroundSiblingWindow: true, nextAppWindow };
            }
          }
        }
        if (mutationSurfaceId && mutationSurfaceId !== physicalSurfaceId && desktopEpoch !== undefined && effectiveAction.view === "app"
          && (fenceTransaction || effectiveAction.kind === "capture" || effectiveAction.kind === "read_structure")) {
          observedDesktopEpoch.set(name, desktopEpoch);
        }
        if (mutationSurfaceId && mutationRevision !== undefined
          && (fenceTransaction || effectiveAction.kind === "capture" || effectiveAction.kind === "read_structure")) {
          let revisions = observedSurfaceRevisions.get(name);
          if (!revisions) { revisions = new Map(); observedSurfaceRevisions.set(name, revisions); }
          revisions.delete(mutationSurfaceId);
          revisions.set(mutationSurfaceId, mutationRevision);
          while (revisions.size > 64) revisions.delete(revisions.keys().next().value!);
        }
        if (effectiveAction.kind === "read_structure" && effectiveAction.view === "app" && selected
          && input.mutationFence && mutationSurfaceId && typeof driver.observedValueMutationRegions === "function") {
          const regions = await driver.observedValueMutationRegions(name, identity);
          observedRegionRevisions.set(name, { surfaceId: mutationSurfaceId, surfaceRevision: mutationRevision ?? 0,
            regions: new Map(regions.map((region) => [region, input.mutationFence!.regionRevision(mutationSurfaceId!, region)])) });
        }
      } catch (error) {
        if ((error instanceof StageInputNotDispatchedError || error instanceof DesktopInputNotDispatchedError)
          && !(programNativeInputSent && (controller.signal.aborted || Date.now() >= dispatchDeadline))) {
          // This typed gate proves the OS input driver was never called. Remove
          // the claim so the exact same operation ID can retry after the gate is fixed.
          await fenceTransaction?.release(error.message);
          if (receiptInput) await persistFinalReceipt(() => input.store.releaseStageOperation(receiptInput));
          throw error;
        }
        const detail = error instanceof Error ? error.message : String(error);
        const aborted = await fenceTransaction?.abort(detail, { status: "uncertain" });
        if (aborted) mutationRevision = aborted.surfaceRevision;
        if (receiptInput) {
          try { await persistFinalReceipt(() => input.store.settleStageOperation({ ...receiptInput, state: "uncertain" })); } catch { /* the durable running claim still blocks a replay */ }
          if (effectiveAction.kind === "drag" && effectiveAction.view === "app" && error instanceof DesktopInputOutcomeUnknownError
            && !controller.signal.aborted && programDeadlineAt === undefined) {
            authorize(token, taskId, mode);
            return uncertainDragReceipt(operationId!, detail, await driver.capture(name, identity).catch(() => undefined), mutationRevision);
          }
          throw new Error(`The desktop input outcome is uncertain; the operation will not be replayed automatically. Capture the stage before issuing a new action. ${detail}`, { cause: error });
        }
        throw error;
      } finally {
        finishWindowWrite?.();
        clearTimeout(deadlineTimer);
        streamSignal?.removeEventListener("abort", streamAborted);
        clearInterval(cancellationPoll);
        if (activeInputs.get(name)?.controller === controller) activeInputs.delete(name);
      }
      const withApprovalGate = (value: unknown): unknown => approvalGated
        ? { ...(value && typeof value === "object" ? value : { result: value }), approvalGated: true }
        : value;
      if (!receiptInput) return withMutationRevision(withApprovalGate(result));
      try {
        const settled = await timedOperationStore(taskId, operationId, "settle", () => persistFinalReceipt(() => input.store.settleStageOperation({ ...receiptInput, state: "applied" })));
        return settled
          ? { ...(withApprovalGate(result) && typeof withApprovalGate(result) === "object" ? withApprovalGate(result) as Record<string, unknown> : { result: withApprovalGate(result) }), operationReceipt: { operationId, status: "applied", driverReturned: true }, actionExecuted: true, ...(mutationRevision === undefined ? {} : { mutationRevision }) }
          : { ...(withApprovalGate(result) && typeof withApprovalGate(result) === "object" ? withApprovalGate(result) as Record<string, unknown> : { result: withApprovalGate(result) }), operationReceipt: { operationId, status: "uncertain", driverReturned: true }, actionExecuted: true, ...(mutationRevision === undefined ? {} : { mutationRevision }),
            nextStep: "The input was sent, but its receipt could not be finalized; capture and inspect before issuing another action." };
      } catch (error) {
        const approvedResult = withApprovalGate(result);
        return { ...(approvedResult && typeof approvedResult === "object" ? approvedResult : { result: approvedResult }), operationReceipt: { operationId, status: "uncertain", driverReturned: true }, actionExecuted: true, ...(mutationRevision === undefined ? {} : { mutationRevision }),
          receiptError: error instanceof Error ? error.message.slice(0, 180) : "The durable operation receipt could not be finalized.",
          nextStep: "The input was sent; capture and inspect before issuing another action." };
      }
    };
    const guardedRun = async () => {
      try {
        assertProgramDeadline();
        streamSignal?.throwIfAborted();
        // Moving the virtual pointer is neither new evidence nor progress on a refused action.
        if (action.kind === "cursor") return await run();
        return await recovery.run(recoveryScope, recoveryKey, streamSignal, run);
      }
      catch (error) {
        if (!dispatchStarted && !(error instanceof StageInputNotDispatchedError) && !(error instanceof DesktopInputNotDispatchedError)) {
          throw new StageInputNotDispatchedError(error instanceof Error ? error.message : "The stage refused before dispatch.", { cause: error });
        }
        throw error;
      }
    };
    const outcome = await inInputStream(streamIdentity, taskId, "action", (context) => {
      streamSignal = context.signal;
      const observationDetail = `parent=${action.observationParent ?? action.kind}${action.observationReason ? `;request-reason=${action.observationReason}` : ""}`;
      return enqueueTimedStage(queueName, taskId, "action", actionId, guardedRun, stageName, observationDetail, pointerRegion);
    }, { stageName, ...(attachment ? { windowKey: queueName } : {}), ...(operationId ? { operationId } : {}) });
    return outcome;
  }

  /**
   * Money carve-out: a click whose target looks like it moves or commits money always waits for the
   * owner, no matter what standing approvals exist. Anything else proceeds to the normal action path.
   * The signal is the control's readable label. A control with no label (icons, thumbnails, canvases)
   * carries no money signal, so it is not held; holding every one stalled ordinary media and app work.
   */
  async function moneyGate(taskId: string, name: string, identity: { handle: string; sessionId: string; provider: string },
    clickTarget: { x: number; y: number; visualFrameId?: string } | { ref: string; expectedRole?: string; expectedLabel?: string }, mode: TaskStageMode,
    lifetime: { assertReadyForInput: () => void; streamSignal?: AbortSignal; programDeadlineAt?: number },
    popupTargeted = false, inspected?: Awaited<ReturnType<typeof manager.inspectStage>>): Promise<boolean> {
    const described = "ref" in clickTarget
      // click_element has no coordinates at all -- it was skipping this gate
      // entirely before, a real security gap, not just a reliability one.
      ? await driver.describeElementTarget(name, clickTarget.ref, { role: clickTarget.expectedRole, label: clickTarget.expectedLabel }, identity, inspected)
      : popupTargeted
        ? await driver.describePopupTarget(name, clickTarget.x, clickTarget.y, clickTarget.visualFrameId)
      : mode === "owner-preview"
        ? await driver.describeDesktopTarget(name, clickTarget.x, clickTarget.y, identity)
        : await driver.describeTarget(name, clickTarget.x, clickTarget.y, identity);
    // An element reference that no longer resolves is stale: the click itself would miss, so refuse
    // and let the provider look again. A point that cannot be described is simply unlabeled.
    if (!described && "ref" in clickTarget) throw new DesktopInputNotDispatchedError(
      "The stage click target could not be resolved from the current observation; refresh the exact app structure or capture and try again. No input was sent.", "control-missing",
    );
    const gate = stageClickNeedsApproval(described);
    if (!gate.hold) return false;
    const approvals = input.approvals?.();
    const target = gate.label ? `“${gate.label}”` : "the unlabeled control in the exact current visual observation";
    if (!approvals) throw new DesktopInputNotDispatchedError(`This click targets ${target}, which requires owner review, and this broker has no owner approval route attached; no input was sent.`, "foreground-approval");
    const { assertReadyForInput, streamSignal, programDeadlineAt } = lifetime;
    assertReadyForInput();
    const waiting = new AbortController();
    const checkLifetime = () => {
      try { assertReadyForInput(); }
      catch (error) { waiting.abort(error); }
    };
    streamSignal?.addEventListener("abort", checkLifetime, { once: true });
    const authorizationPoll = setInterval(checkLifetime, 50);
    authorizationPoll.unref();
    const deadlineTimer = programDeadlineAt === undefined ? undefined
      : setTimeout(checkLifetime, Math.max(0, programDeadlineAt - Date.now()));
    deadlineTimer?.unref();
    let rejectCanceled: (reason: unknown) => void = () => {};
    const canceled = new Promise<never>((_, reject) => { rejectCanceled = reject; });
    const cancelWait = () => rejectCanceled(waiting.signal.reason);
    waiting.signal.addEventListener("abort", cancelWait, { once: true });
    try {
      // Release the window even if an injected approval route ignores the abort signal.
      const approved = await Promise.race([canceled, approvals.requestApproval({
        taskId,
        agent: normalizeHandle(identity.handle),
        provider: identity.provider,
        sessionId: identity.sessionId,
        step: `Clicking ${target} on the stage`,
        ...(gate.label ? { targetLabel: gate.label } : {}),
        // Resolve a slow owner decision before the MCP transport times out.
        timeoutMs: 55_000,
        signal: waiting.signal,
      })]);
      waiting.signal.throwIfAborted();
      assertReadyForInput();
      if (!approved) throw new DesktopInputNotDispatchedError(`The owner did not approve clicking ${target}; the action was not sent. Ask them to approve it in the pill, then try again.`, "foreground-approval");
      return true;
    } finally {
      clearInterval(authorizationPoll);
      clearTimeout(deadlineTimer);
      streamSignal?.removeEventListener("abort", checkLifetime);
      waiting.signal.removeEventListener("abort", cancelWait);
    }
  }

  async function launch(token: string, taskId: string, appId: string, requestedMode?: TaskStageMode, operationId?: string,
    options?: { selectExisting?: boolean; windowTitle?: string; unique?:boolean }): Promise<StageLaunchResult> {
    const requestedStageMode = stageMode(requestedMode);
    // An agent must not downgrade an explicit "use the existing window" task
    // into background mode merely because that window is minimized. Unless the
    // owner explicitly asked us not to activate/focus it, restore the exact
    // existing window through owner-preview so normal desktop input can work.
    const mode = requestedStageMode;
    if (operationId !== undefined && !/^[a-zA-Z0-9._:-]{1,128}$/.test(operationId)) throw new Error("Invalid desktop-stage operation ID.");
    // Only used to route this call to its own stage's queue; run() below re-authorizes
    // at dequeue time, exactly as before this call existed.
    const initial = authorize(token, taskId, mode);
    await input.store.recordOwnerProviderActivity?.(taskId, token, "authenticated-active");
    if (manager.list().find((stage) => stage.name === initial.name)?.fencedBinding && !input.mutationFence) {
      throw new DesktopInputNotDispatchedError("This app target requires the owner broker's mutation fence; no launch or focus action was sent.", "dispatch-gate");
    }
    // Every provider in the same resolved task lineage shares a queue for this
    // app, while unrelated apps and tasks remain able to launch independently.
    const queueName = ownerPreviewLaunchQueueKey(coordinationRootKey(initial.task, id => input.store.getTask(id)), appId);
    const run = async (signal: AbortSignal) => {
      signal.throwIfAborted();
      const { name, identity, task } = authorize(token, taskId, mode);
      const windowTitle = options?.windowTitle?.trim().toLowerCase();
      const selectExisting = !!windowTitle || options?.selectExisting === true;
      const coordinationKey = stageCoordinationKey(coordinationRootKey(task, id => input.store.getTask(id)));
      if (!readPolicy().controlHandles?.includes(normalizeHandle(identity.handle))) throw new Error("The owner has not enabled stage computer control for this agent.");
      // Broker startup warming is intentionally asynchronous, but app launch
      // must not race that warm-up and accidentally make the first task pay
      // cold helper startup while other desktop requests are already queued.
      await timedStagePhase(taskId, "stage-warm", operationId, warmNativeStageHost);
      // m9r_stage_app is itself a desktop operation and may be the first tool
      // call in a task. Establish the provider's visible overlay before any
      // window discovery, launch, or focus-related work begins.
      await timedStagePhase(taskId, "cursor-visible", operationId, () => ensureCursorPrimed(name, identity, taskId), "purpose=ensure-cursor-primed");
      const receiptInput = operationId ? {
        handle: identity.handle,
        sessionId: identity.sessionId,
        taskId,
        operationId,
        fingerprint: createHash("sha256").update(JSON.stringify({ mode, appId, windowTitle, ...(selectExisting ? { selectExisting: true } : {}) })).digest("hex"),
      } : undefined;
      const finishLaunch = async (result: StageLaunchResult): Promise<StageLaunchResult> => {
        const appWindowHandle = result.name ? issueAppWindowHandle(result.name, identity, mode, operationId ? { taskId, operationId } : undefined) : undefined;
        result = { ...result, mode, ...(appWindowHandle ? { appWindowHandle } : {}) };
        if (!receiptInput) return result;
        const settled = await timedOperationStore(taskId, operationId, "settle", () => persistFinalReceipt(() => input.store.settleStageOperation({ ...receiptInput, state: "applied" })));
        return settled
          ? { ...result, operationReceipt: { operationId, status: "applied", driverReturned: true }, actionExecuted: true }
          : { ...result, operationReceipt: { operationId, status: "uncertain", driverReturned: true }, actionExecuted: true,
            nextStep: "The launch completed, but its durable receipt could not be finalized; inspect the stage before issuing another launch." };
      };
      const attachAfterSelection = async (target: { pid: number; windowId: string }, executable: string,
        options: { launched?: boolean } = {}) => {
        signal.throwIfAborted();
        const stage = await attachmentStage(identity, mode, taskId, target);
        return enqueueStage(stage.windowKey, async () => {
          signal.throwIfAborted();
          authorize(token, taskId, mode);
          if (!readPolicy().controlHandles?.includes(normalizeHandle(identity.handle))) throw new Error("Desktop computer control was revoked.");
          if (manager.list().find((item) => item.name === stage.name)?.fencedBinding && !input.mutationFence) {
            throw new DesktopInputNotDispatchedError("This app target requires the owner broker's mutation fence; no launch or focus action was sent.", "dispatch-gate");
          }
          if (!manager.canClaimWindow(stage.name, target.pid, target.windowId, coordinationKey, "shared")) {
            throw new DesktopInputNotDispatchedError("The selected app window is already claimed by another active agent. Re-observe and select an unclaimed window or coordinate with its owner.", "target-identity");
          }
          // Persist the broker-wide window claim before presenting/focusing it.
          // A competing provider must see this claim before it can adopt the HWND.
          try {
            await timedStagePhase(taskId, "window-bind", operationId,
              () => manager.attachWindow(stage.name, String(target.pid), target.windowId, appId, coordinationKey));
          } catch (error) {
            if (error instanceof DesktopInputNotDispatchedError) throw error;
            throw new DesktopInputNotDispatchedError(`The selected window could not be claimed before input dispatch. Refresh the window inventory and retry. ${error instanceof Error ? error.message : String(error)}`, "target-identity");
          }
          if (mode === "owner-preview") {
            signal.throwIfAborted();
            launchAttempted = true;
            await manager.presentOwnerWindow(stage.name, target.pid, target.windowId, coordinationKey);
          }
          const existing = ownedApps.get(stage.name);
          ownedApps.set(stage.name, { taskId, appId, pid: target.pid, windowId: target.windowId,
            ownsProcess: existing?.ownsProcess ?? false, ...(existing?.process ? { process: existing.process } : {}) });
          bindBrowserSpace(stage.name, executable, target.pid, target.windowId);
          if (options.launched) ownerWorkPolicy.carryLaunchGrant(appId, target.pid, target.windowId);
          if (mode === "owner-preview") await driver.focusWindow(stage.name, identity, { captureAfter: false });
          return finishLaunch({ name: stage.name, taskId, appId, running: true, reused: !options.launched, view: "app",
            foregroundConfirmed: mode === "owner-preview" });
        });
      };
      if (receiptInput) {
        const claim = await timedOperationStore(taskId, operationId, "claim", () => input.store.claimStageOperation(receiptInput));
        if (claim.state === "conflict") throw new Error("This desktop-stage operation ID already belongs to a different launch; no app was started.");
        if (claim.state === "in_progress") return { operationReceipt: { operationId, status: "in_progress" as const, updatedAt: claim.updatedAt }, actionExecuted: false };
        if (claim.state === "applied") {
          const attachment = attachmentsForScope(identity, mode).find((item) =>
            item.launchReceipt?.taskId === taskId && item.launchReceipt.operationId === operationId);
          return { operationReceipt: { operationId, status: "already_applied" as const, updatedAt: claim.updatedAt }, actionExecuted: false,
            ...(attachment && attachment.launchReceipt?.taskId === taskId
              && attachment.launchReceipt.operationId === operationId && attachment.provider === identity.provider
              ? { appWindowHandle: attachment.handle, mode }
              : { nextStep: "Explicitly attach the existing app again to obtain a current appWindowHandle." }) };
        }
        if (claim.state === "uncertain") return { operationReceipt: { operationId, status: "uncertain" as const, updatedAt: claim.updatedAt }, actionExecuted: false,
          nextStep: "Inspect the stage before issuing another launch; the previous launch outcome is not replayable." };
      }
      let launchAttempted = false;
      try {
      let target: StageLaunchTarget;
      if (input.resolveStageAppForTest) {
        target = { app: input.resolveStageAppForTest(appId) };
      } else {
        if (stageAccessMode(readPolicy(), identity.handle) !== "full") {
          throw new Error("This agent has not been granted task-stage access.");
        }
        target = { app: await timedStagePhase(taskId, "app-resolve", operationId, () => resolveStageLaunchApp(appId, {
          env: input.stage?.env ?? process.env,
          resolveDirect: () => resolveLaunchTarget(readPolicy(), identity.handle, appId, { env: input.stage?.env ?? process.env }).app,
          discoverInstalledApp: installedApps.discover,
        }), "purpose=resolve-target") };
      }
      let approved = target.app;
      const requiresExisting = selectExisting;
      // Resolve the launcher-to-window identity before checking any existing
      // windows. A compatibility stub, shortcut or packaged activation may
      // have a different executable identity from the HWND it creates.
      const resolveWindowIdentity = input.resolveWindowIdentity
        ?? (input.resolveStageAppForTest ? undefined : installedApps.resolveWindowIdentity);
      if (resolveWindowIdentity && (!approved.windowExecutablePath || !approved.appUserModelId)) {
        const resolved = await timedStagePhase(taskId, "app-resolve", operationId,
          () => resolveWindowIdentity(approved.executable, approved.appUserModelId), "purpose=resolve-window-identity");
        if (resolved) approved = {
          ...approved,
          ...(approved.windowExecutablePath || !resolved.windowExecutablePath ? {} : { windowExecutablePath: resolved.windowExecutablePath }),
          ...(approved.appUserModelId || !resolved.appUserModelId ? {} : { appUserModelId: resolved.appUserModelId }),
        };
      }
      const matchesLaunchedWindows = async (windows: Parameters<typeof stageWindowMatchesApp>[0][]) =>
        windows.filter((window) => stageWindowMatchesApp(window, approved));
      if (windowTitle || (requiresExisting && mode === "owner-preview")) {
        const visibleWindows = await listVisibleWindows({ includeMinimized: true });
        const matches = (await matchesLaunchedWindows(visibleWindows)).filter(w => !windowTitle || w.title?.toLowerCase().includes(windowTitle));
        if ((windowTitle || options?.unique) && matches.length > 1) throw new DesktopInputNotDispatchedError("Multiple windows match. Supply a more specific window title.", "target-identity");
        const foreground = matches.length > 1 ? await manager.currentForegroundWindow().catch(() => undefined) : undefined;
        const selected = selectTargetAppWindow(matches, foreground);
        if (!selected) {
          // "No existing window could be verified" previously gave no way to tell, after the
          // fact, whether the window really wasn't there or the identity match was just too
          // strict (e.g. a packaged app's live AppUserModelId not matching what was resolved
          // for launch) -- confirmed live 2026-11-30 (T659) with no way to diagnose it from the
          // receipt alone. Log exactly what was on screen and why each candidate was rejected.
          console.error(`[window-match] no selection for appId=${appId} approved=${JSON.stringify({
            executable: approved.executable, windowExecutable: approved.windowExecutable,
            windowExecutablePath: approved.windowExecutablePath, appUserModelId: approved.appUserModelId,
          })} candidates=${JSON.stringify(visibleWindows.map((window) => ({
            title: window.title, appName: window.appName, pid: window.pid,
            appUserModelId: window.appUserModelId, processPath: window.processPath,
          })))} matchCount=${matches.length}`);
        }
        if (!selected) throw new DesktopInputNotDispatchedError(`No existing ${appId} window could be verified. Re-observe the available windows and confirm the requested target.`, "target-identity");
        return await attachAfterSelection(selected, approved.executable);
      }
      // The "same app already running" reuse check previously only ran for the
      // background-mode branch below -- owner-preview launches skipped it
      // entirely, so a follow-up launch of the same app under a new taskId
      // (the normal case for a continuing session) always opened a second
      // window instead of reusing the one already open, regardless of mode.
      const priorAttachment = attachmentsForScope(identity, mode).reverse()
        .find((item) => ownedApps.get(item.stageName)?.appId === appId);
      const priorStage = priorAttachment?.stageName ?? name;
      const priorOwned = ownedApps.get(priorStage) ?? recoverPersistedApp(priorStage, taskId);
      if (priorOwned && priorOwned.appId === appId) {
        let sameWindowIsRunning = false;
        try {
          // A PID/HWND/process-generation match only proves that the same
          // process still owns that numeric window handle. ApplicationFrameHost
          // can reuse one long-lived HWND for a different packaged app, so a
          // persisted stage anchor is not proof that this is still the app the
          // task selected. Recheck the app identity from the live native
          // inventory before treating a saved anchor as an already-open app.
          const liveWindows = await timedStagePhase(taskId, "window-inventory", operationId, () => manager.listOwnedWindowsForProcess(priorOwned.pid), "scope=selected-process");
          const live = liveWindows.find((window) => window.windowId.toLowerCase() === priorOwned.windowId.toLowerCase());
          sameWindowIsRunning = Boolean(live && stageWindowMatchesApp({
            pid: live.pid,
            windowId: live.windowId,
            appName: live.processName ?? live.className ?? "",
            processName: live.processName,
            className: live.className,
            processPath: live.processPath,
            appUserModelId: live.appUserModelId,
            title: live.title,
          }, approved));
        } catch (error) {
          if (!isStageWindowGoneError(error)) {
            // Timeouts and malformed inspection responses never imply that
            // the prior app is gone, and must not trigger a duplicate launch.
            throw error;
          }
        }
        if (sameWindowIsRunning) return await attachAfterSelection(priorOwned, approved.executable);
        // Retire the stale mapping without closing whichever window now occupies the numeric HWND.
        if (priorAttachment) {
          await enqueueStage(desktopWindowMutationTarget(priorAttachment).surfaceId, async () => {
            if (appAttachments.has(priorAttachment.handle)) {
              manager.clearOwnedAnchor(priorStage, priorOwned.pid, priorOwned.windowId);
              ownedApps.delete(priorStage);
              retireAttachment(priorStage);
              browserSpaces.remove(`space-${priorStage}`);
            }
          });
        }
      }
      if (!requiresExisting) {
        const preLoopStartedAt = Date.now();
        const preLoopStartedTick = performance.now();
        await manager.ensureStage(name);
        // Existing app discovery includes minimized top-level windows so an
        // already-open personal browser is restored and reused instead of
        // spawning a duplicate. Ordinary launch polling stays visible-only.
        const before = await timedStagePhase(taskId, "window-inventory", operationId,
          () => listVisibleWindows({ includeMinimized: true }), "scope=desktop");
        process.stderr.write(`[stage-launch-pre] ${taskId}: listVisibleWindows done after ${Date.now() - preLoopStartedAt}ms total, found ${before.length} windows\n`);
        const preLoopEndedAt = new Date().toISOString();
        recordStageTiming(taskId, {
          phase: "launch-preflight",
          startedAt: new Date(preLoopStartedAt).toISOString(),
          endedAt: preLoopEndedAt,
          durationMs: performance.now() - preLoopStartedTick,
          status: "ok",
          ...(operationId ? { operationId } : {}),
          detail: `visibleWindows=${before.length}`,
        });
        const matchingWindows = await timedStagePhase(taskId, "app-resolve", operationId,
          () => matchesLaunchedWindows(before), "purpose=match-existing");
        // A window nobody else holds comes first; one held by another agent is joined for looking and clicking.
        const claimable = (use: "exclusive" | "shared") => matchingWindows.filter((window) =>
          manager.canClaimWindow(name, window.pid, window.windowId, coordinationKey, use));
        const unheldMatches = claimable("exclusive");
        const existingMatches = unheldMatches.length ? unheldMatches : claimable("shared");
        // A same-intent task from another provider may already have selected
        // this exact window. Join that durable coordination group instead of
        // launching a second window. The registry
        // lease is shared only for the same hashed intent; unrelated stages
        // remain isolated and cannot silently adopt one another's HWND.
        if (coordinationKey) {
          const coordinated = [] as Array<Parameters<typeof selectTargetAppWindow>[0][number]>;
          for (const candidate of manager.list().filter((stage) => stage.name !== name
            && stage.appId === appId && stage.coordinationKey === coordinationKey && stage.anchor)) {
            try {
              const inspected = await manager.inspectStage(candidate.name);
              if (!inspected.anchor) continue;
              // Cross-check against the live window inventory before trusting another
              // stage's anchor: a coordination group can carry forward a stale anchor
              // (e.g. a shell/desktop window mistakenly captured by an earlier launch)
              // that stageWindowMatchesApp would otherwise have refused to join.
              const live = before.find((window) => window.pid === inspected.anchor!.pid
                && window.windowId.toLowerCase() === inspected.anchor!.windowId.toLowerCase());
              // A durable registry anchor is only a hint. It must still exist
              // in the current native inventory and match this app's exact
              // identity before it can be joined.
              if (!live || !stageWindowMatchesApp(live, approved)) continue;
              coordinated.push(live);
            } catch { /* stale groups are retained as recovery evidence, not adopted */ }
          }
          if (coordinated.length > 0) {
            let foreground: Awaited<ReturnType<typeof manager.currentForegroundWindow>> | undefined;
            if (coordinated.length > 1) {
              try { foreground = await manager.currentForegroundWindow(); } catch { /* Win32 z-order remains the fallback among exact matches. */ }
            }
            const selected = selectTargetAppWindow(coordinated, foreground);
            if (!selected) throw new Error("The coordinated app window disappeared before it could be joined.");
            authorize(token, taskId, mode);
            if (!readPolicy().controlHandles?.includes(normalizeHandle(identity.handle))) throw new Error("Desktop computer control was revoked.");
            return await attachAfterSelection(selected, approved.executable);
          }
        }
        if (matchingWindows.length > 0 && existingMatches.length === 0) {
          throw new DesktopInputNotDispatchedError(`Every matching ${appId} window is already claimed by another active agent. Coordinate with its owner or select a different window; M9R did not start a duplicate app instance.`, "target-identity");
        }
        let foreground: Awaited<ReturnType<typeof manager.currentForegroundWindow>> | undefined;
        if (existingMatches.length > 1) {
          try { foreground = await manager.currentForegroundWindow(); } catch { /* Exact candidates and native Z order remain available. */ }
        }
        const existing = selectTargetAppWindow(existingMatches, foreground);
        if (existing) {
          authorize(token, taskId, mode);
          if (!readPolicy().controlHandles?.includes(normalizeHandle(identity.handle))) throw new Error("Desktop computer control was revoked.");
          return await attachAfterSelection(existing, approved.executable);
        }
        // Use the resolved launcher. Supported browser adapters request a
        // normal-profile window when no existing exact match can be reused.
        const launchSpec = ownedBrowserLaunch(root, name, approved);
        // Owner work mode: starting a NEW process needs the scoped launch approval BEFORE anything is spawned (Agents Free passes).
        // Commit 7765f0b6 (2026-12-05, "Track launch ownership by PID") deleted this call while rewriting launch tracking, so safe
        // and working modes spawned new processes unapproved; scripts/owner-work-mode.test.ts caught it once it could run again.
        // Section 6-3B: a launch's 9-18 s could not be split from retained data (sub-phase rows are pruned and the first poll
        // succeeds in ~13 ms, so the time is before polling). Authorization can include a human approval click; log each
        // part so the next live run shows pre-work vs approval wait vs activation.
        const authorizeStartedAt = Date.now();
        await ownerWorkPolicy.authorize({ op: "launch", windowId: `app:${appId}` });
        const authorizeMs = Date.now() - authorizeStartedAt;
        signal.throwIfAborted();
        launchAttempted = true;
        const child = launchSpec.launchRoute ? undefined
          : (input.launchStageAppForTest ?? launchStageApp)(launchSpec, { windowsHide: false, cwd: stageAppLaunchCwd(task.cwd) });
        let launchedPid = child?.pid;
        let launchError: Error | undefined;
        child?.on("error", (error) => { launchError = error; });
        try {
          if (launchSpec.launchRoute) launchedPid = input.activateInstalledAppForTest
            ? await input.activateInstalledAppForTest(launchSpec) : await installedApps.activate(launchSpec);
          const pollStartedAt = Date.now();
          process.stderr.write(`[stage-launch-timing] ${taskId}: preWorkMs=${authorizeStartedAt - preLoopStartedAt} authorizeMs=${authorizeMs} activateMs=${pollStartedAt - authorizeStartedAt - authorizeMs}\n`);
          // Window enumeration can be slow while Windows is creating a packaged
          // ApplicationFrameHost view or delegating a browser launch. Use an
          // elapsed-time budget rather than a fixed number of probes, and leave
          // a small margin below the broker mutation/transport deadlines. The
          // budget is shared by every app; no app-specific timeout is needed.
          const LAUNCH_POLL_BUDGET_MS = input.launchDiscoveryBudgetMsForTest ?? 15_000;
          const LAUNCH_POLL_ATTEMPTS = 60;
          const normalizeWindowId = (windowId: string) => {
            try { return BigInt(windowId).toString(10); } catch { return windowId.toLowerCase(); }
          };
          const windowKey = (window: { pid: number; windowId: string }) => `${window.pid}:${normalizeWindowId(window.windowId)}`;
          const skippedClaimedWindows = new Set<string>();
          const discoveryStartedAtMs = Date.now();
          const discoveryStartedTick = performance.now();
          let discoveryAttempts = 0;
          let slowPollCount = 0;
          let maxPollMs = 0;
          const slowPollAttempts: number[] = [];
          let discoveryCompletedAt: { atMs: number; tick: number } | undefined;
          let noPidWindowIterations = 0;
          let lastIdentityScanAt = 0;
          let lastAmbiguousCandidateCount = 0;
          let loggedNoMatchDiagnostic = false;
          const tryAttachLaunchedWindow = async (selected: { pid: number; windowId: string }) => {
            try {
              const result = await attachAfterSelection(selected, approved.executable, { launched: true });
              discoveryCompletedAt = { atMs: Date.now(), tick: performance.now() };
              return result;
            } catch (error) {
              if (error instanceof DesktopInputNotDispatchedError && error.code === "target-identity") {
                skippedClaimedWindows.add(windowKey(selected));
                return undefined;
              }
              throw error;
            }
          };
          try {
          for (let attempt = 0; attempt < LAUNCH_POLL_ATTEMPTS && Date.now() - pollStartedAt < LAUNCH_POLL_BUDGET_MS; attempt++) {
            discoveryAttempts = attempt + 1;
            signal.throwIfAborted();
            authorize(token, taskId, mode);
            if (!readPolicy().controlHandles?.includes(normalizeHandle(identity.handle))) throw new Error("Desktop computer control was revoked.");
            if (launchError) throw launchError;
            const iterationStartedAt = Date.now();
            const processWindows = launchedPid && Number.isSafeInteger(launchedPid)
              ? await manager.listOwnedWindowsForProcess(launchedPid).catch(() => []) : [];
            const pidMatches = await matchesLaunchedWindows(processWindows.map((window) => ({
              ...window,
              appName: window.processName ?? window.className ?? "",
            })).filter((window) => !skippedClaimedWindows.has(windowKey(window))
              // Section 6-5B (T810): for a moment after a packaged app starts, its inner CoreWindow is still top-level. Windows then moves it into a
              // frame owned by another process, and only that frame can be the foreground window. Keep polling for the frame.
              && window.className !== "Windows.UI.Core.CoreWindow"));
            noPidWindowIterations = processWindows.length === 0 ? noPidWindowIterations + 1 : 0;
            const iterationMs = Date.now() - iterationStartedAt;
            maxPollMs = Math.max(maxPollMs, iterationMs);
            if (iterationMs > 500) {
              slowPollCount += 1;
              if (slowPollAttempts.length < 4) slowPollAttempts.push(attempt);
            }
            if (iterationMs > 500 || attempt % 10 === 0) {
              process.stderr.write(`[stage-launch-poll] ${taskId}: attempt ${attempt} took ${iterationMs}ms (${Date.now() - pollStartedAt}ms elapsed total)\n`);
            }
            // The activation PID is a fast path only. New HWND identity from
            // the native desktop inventory is authoritative for delegated
            // launches whose process exits or hands work to another process.
            if (pidMatches.length) {
              let currentForeground: Awaited<ReturnType<typeof manager.currentForegroundWindow>> | undefined;
              if (pidMatches.length > 1) {
                try { currentForeground = await manager.currentForegroundWindow(); } catch { /* Exact identity and native Z order remain the fallback. */ }
              }
              const selected = selectTargetAppWindow(pidMatches, currentForeground);
              if (selected) {
                const attached = await tryAttachLaunchedWindow(selected);
                if (attached) return attached;
              }
            }
            const identityScanDue = !Number.isSafeInteger(launchedPid) || (launchedPid ?? 0) < 1
              || Date.now() - pollStartedAt >= 1_000 || noPidWindowIterations >= 3;
            if (identityScanDue && Date.now() - lastIdentityScanAt >= 400) {
              lastIdentityScanAt = Date.now();
              const visible = await manager.listVisibleWindows();
              const visibleMatches = await matchesLaunchedWindows(visible.map((window) => ({
                ...window,
                appName: window.processName ?? window.className ?? "",
              })));
              const exactNewMatches = newStageIdentityWindows(matchingWindows, visibleMatches).filter((window) =>
                !skippedClaimedWindows.has(windowKey(window))
                && manager.canClaimWindow(name, window.pid, window.windowId, coordinationKey));
              lastAmbiguousCandidateCount = exactNewMatches.length > 1 ? exactNewMatches.length : 0;
              if (exactNewMatches.length === 1) {
                const attached = await tryAttachLaunchedWindow(exactNewMatches[0]!);
                if (attached) return attached;
              } else if (exactNewMatches.length === 0) {
                // Singleton/reused-instance apps (Calculator, Settings, Photos, Mail,
                // most packaged/UWP apps) don't create a new process or window when
                // launched again -- the OS just re-activates the existing instance
                // under its original PID. Neither match above can ever succeed for
                // this whole class of app, so this loop would otherwise poll out
                // its full budget every time. Accept an existing, claimable match
                // once the OS itself confirms activation actually brought it
                // forward (it is now the foreground window) -- that proves this
                // launch, not some unrelated already-open window, won the activation.
                let fg: Awaited<ReturnType<typeof manager.currentForegroundWindow>> | undefined;
                try { fg = await manager.currentForegroundWindow(); } catch { /* no reactivation signal available this iteration */ }
                const reactivated = fg && visibleMatches.find((window) =>
                  window.pid === fg!.pid && normalizeWindowId(window.windowId) === normalizeWindowId(fg!.windowId)
                  && !skippedClaimedWindows.has(windowKey(window))
                  && manager.canClaimWindow(name, window.pid, window.windowId, coordinationKey));
                if (reactivated) {
                  const attached = await tryAttachLaunchedWindow(reactivated);
                  if (attached) return attached;
                }
                // The "no existing window" owner-preview branch already logs rejected
                // candidates on a miss (see the window-match diagnostic above); this launch-
                // poll path had no equivalent, so a stale AUMID/path mismatch or a window
                // that genuinely never appears was indistinguishable from "it just hasn't
                // shown up yet" across the discovery budget. Log once, not per attempt.
                if (!loggedNoMatchDiagnostic) {
                  loggedNoMatchDiagnostic = true;
                  console.error(`[window-match] launch-poll no new match for appId=${appId} attempt=${attempt} approved=${JSON.stringify({
                    executable: approved.executable, windowExecutable: approved.windowExecutable,
                    windowExecutablePath: approved.windowExecutablePath, appUserModelId: approved.appUserModelId,
                  })} foreground=${JSON.stringify(fg ?? null)} visible=${JSON.stringify(visible.map((window) => ({
                    title: window.title, pid: window.pid, processName: window.processName, processPath: window.processPath,
                    appUserModelId: window.appUserModelId, className: window.className,
                  })))}`);
                }
              }
            }
            // Start responsive, then back off slightly under a busy desktop so
            // polling does not starve the window-creation work it is waiting for.
            await delay(Math.min(400, 100 + attempt * 5), undefined, { signal });
          }
          if (lastAmbiguousCandidateCount > 1) {
            throw new Error(`The launch produced ${lastAmbiguousCandidateCount} new unclaimed windows with the requested exact identity; M9R did not guess which one to bind.`);
          }
          throw new Error("The launch was accepted, but no new unclaimed window with the requested exact identity appeared before discovery timed out.");
          } finally {
            recordStageTiming(taskId, {
              phase: "launch-discovery",
              startedAt: new Date(discoveryStartedAtMs).toISOString(),
              endedAt: new Date(discoveryCompletedAt?.atMs ?? Date.now()).toISOString(),
              durationMs: (discoveryCompletedAt?.tick ?? performance.now()) - discoveryStartedTick,
              status: discoveryCompletedAt ? "ok" : "error",
              ...(operationId ? { operationId } : {}),
              detail: `path=owner-preview;pollAttempts=${discoveryAttempts};pollBudgetMs=${LAUNCH_POLL_BUDGET_MS};window=${discoveryCompletedAt ? "found" : "not-found"};slowPolls=${slowPollCount};maxPollMs=${maxPollMs};slowAttempts=${slowPollAttempts.join(",") || "none"}`,
            });
          }
        } catch (error) {
          // A failed owner-preview launch must not leave a task-created ordinary
          // app behind. Personal browser launches are delegation stubs and are
          // safe to leave only when they have already exited; never terminate a
          // pre-existing owner browser process.
          if (child && child.exitCode === null && !child.killed && !launchSpec.launchMayDelegateToExistingProcess) child.kill();
          throw error;
        }
      }
      authorize(token, taskId, mode);
      if (!readPolicy().controlHandles?.includes(normalizeHandle(identity.handle))) throw new Error("Stage computer control was revoked.");
      // Snapshot every visible window before launch. Packaged Windows apps and
      // launcher-style apps (Explorer, Notepad, Calculator, etc.) are allowed
      // to hand the request to another process and exit immediately; the new
      // window, not the launcher PID, is the durable ownership signal.
      // A minimized existing target is still the user's app. Include it in
      // the pre-launch selection pass; never mistake it for a newly-created
      // window during the later visible-only launch poll.
      const beforeLaunchWindows = await timedStagePhase(taskId, "window-inventory", operationId, () => listVisibleWindows({ includeMinimized: true }), "scope=desktop");
      const beforeTargetWindows = await timedStagePhase(taskId, "app-resolve", operationId, () => matchesLaunchedWindows(beforeLaunchWindows), "purpose=match-existing");
      // Background mode only attaches to an exact matching app window and
      // selects the most recently active one when several matches exist. It
      // never starts or presents a new app; owner-preview is the explicit
      // route for visible launch and target selection.
      if (beforeTargetWindows.length === 0) throw new DesktopInputNotDispatchedError(
        `No existing ${appId} window matches this selection request. Use operation=launch to start it.`, "target-identity");
      const foreground = beforeTargetWindows.length > 1
        ? await manager.currentForegroundWindow().catch(() => undefined)
        : undefined;
      const existing = selectTargetAppWindow(beforeTargetWindows, foreground);
      if (!existing) throw new DesktopInputNotDispatchedError(`No existing ${appId} window could be selected from the current window inventory. Re-observe before retrying.`, "target-identity");
      if (!Number.isSafeInteger(existing.pid)) throw new DesktopInputNotDispatchedError(`The existing ${appId} window has no verified process identity. No new window was opened.`, "target-identity");
      authorize(token, taskId, mode);
      if (!readPolicy().controlHandles?.includes(normalizeHandle(identity.handle))) throw new Error("Stage computer control was revoked.");
      return await attachAfterSelection(existing, approved.executable);
      } catch (error) {
        if (receiptInput) {
          if (error instanceof DesktopInputNotDispatchedError && !launchAttempted) {
            await persistFinalReceipt(() => input.store.releaseStageOperation(receiptInput));
            throw error;
          }
          try { await persistFinalReceipt(() => input.store.settleStageOperation({ ...receiptInput, state: "uncertain" })); } catch { /* preserve the running receipt to block replay */ }
          const detail = error instanceof Error ? error.message : String(error);
          throw new Error(`The desktop launch outcome is uncertain; inspect the stage before issuing another launch. ${detail}`, { cause: error });
        }
        throw error;
      }
      };
    const pending = inInputStream(initial.identity, taskId, "launch", ({signal}) =>
      enqueueTimedStage(queueName, taskId, "launch", operationId, () => run(signal), initial.name));
    return pending;
  }

  async function closeApp(token: string, taskId: string, requestedMode?: TaskStageMode, appWindowHandle?: string) {
    const { identity: streamIdentity } = authorize(token, taskId, stageMode(requestedMode));
    const attachment = appWindowHandle ? attachmentForIdentity(appWindowHandle, streamIdentity) : undefined;
    if (!attachment || (requestedMode !== undefined && requestedMode !== attachment.mode)) {
      throw new DesktopInputNotDispatchedError("Discard requires the current appWindowHandle for the exact attached window.", "target-identity");
    }
    const { stageName: name, mode } = attachment;
    const queueName = desktopWindowMutationTarget(attachment).surfaceId;
    const run = async () => {
      const { identity } = authorize(token, taskId, mode);
      const app = ownedApps.get(name);
      if (!attachmentForIdentity(attachment.handle, identity) || !app) {
        throw new DesktopInputNotDispatchedError("This app attachment changed before discard.", "target-identity");
      }
      manager.clearOwnedAnchor(name, app.pid, app.windowId);
      // Personal Chrome belongs to the user. Discarding a task detaches the
      // stage anchor but never closes the user's browser process.
      const sharedWithAnotherTask = manager.list().some((stage) => stage.name !== name
        && stage.anchor?.pid === app.pid && stage.anchor.windowId === app.windowId
        && stage.agentAssignment?.taskId && taskActive(stage.agentAssignment.taskId));
      if (!sharedWithAnotherTask && app.ownsProcess && app.process && app.process.exitCode === null && !app.process.killed) app.process.kill();
      ownedApps.delete(name);
      retireAttachment(name);
      browserSpaces.remove(`space-${name}`);
      return { name, taskId, closed: true };
    };
    return inInputStream(streamIdentity, taskId, "close", () => enqueueTimedStage(queueName, taskId, "close", undefined, run, name),
      { stageName: name, windowKey: queueName });
  }

  // Foreground approvals carry a native physical-input hook while they are
  // valid. Reap paused/completed tasks and mode revisions even when no cursor
  // happens to be registered (for example after an owner closes the pill).
  // This does its own synchronous file read (readOwnerWorkPreference) every
  // tick, so it keeps its own slower, independent cadence rather than sharing
  // one with the cursor reconcile below -- tightening cursor-hide latency
  // must not multiply this unrelated file-I/O cost.
  const grantReaper = setInterval(() => { ownerWorkPolicy.reapRevokedGrants(); }, 2000);
  grantReaper.unref();

  function finishCursorHide(key: string, active: { identity: CuaAgentCursorIdentity; taskId: string; primedAt: number }): boolean {
    const current = activeAgentCursors.get(key);
    if (current !== active) {
      // A new task may have shown this same session's marker while hide was
      // awaiting the compositor. Keep its cleanup ownership and restore it.
      if (current && taskActive(current.taskId)) {
        cursorPresentationTask.delete(key);
        void ensureCursorPrimed(cursorStageName(current.identity), current.identity, current.taskId);
      }
      return false;
    }
    activeAgentCursors.delete(key);
    cursorPresentationTask.delete(key);
    cursorAuthFailures.delete(key);
    cursorHideFailures.delete(key);
    cursorInactiveTicks.delete(key);
    return true;
  }

  function reportCursorHideFailure(key: string, active: { identity: CuaAgentCursorIdentity; taskId: string }, category: string, error: unknown): void {
    const failures = (cursorHideFailures.get(key) ?? 0) + 1;
    cursorHideFailures.set(key, failures);
    // Test doubles may intentionally omit the visual-only seam. In production
    // the driver always has it; report only its real failures, with bounded log volume.
    if (typeof driver.closeAgentCursor === "function" && (failures === 1 || failures % 12 === 0)) {
      console.error(`[cursor-lifecycle] ${category}-hide-failed task=${active.taskId} session=${active.identity.sessionId} consecutiveFailures=${failures} reason=${error instanceof Error ? error.message : String(error)}`);
    }
  }

  type ActiveCursorEntry = { identity: CuaAgentCursorIdentity; taskId: string; primedAt: number };

  /**
   * The terminal-cleanup body the poll below used to run inline, extracted so the committed
   * task-ended event (Batch 2 of the 2026-12-08 stale-state audit) can run the exact same cleanup
   * immediately -- synchronously with the commit, not up to CURSOR_REAP_AFTER_INACTIVE_TICKS*250ms
   * later. `expired` is only ever true from the poll's own TTL backstop below; the event path never
   * passes it, since a task-ended event is never the thing the TTL backstop exists to guard against.
   */
  async function reapEndedCursorEntry(key: string, active: ActiveCursorEntry, expired: boolean): Promise<void> {
    if (active.taskId) ownerWorkPolicy.revokeTask({ agent: active.identity.handle, provider: active.identity.handle,
      sessionId: active.identity.sessionId, taskId: active.taskId });
    // A completed peer turn can temporarily own the marker while its recipient
    // still has an active owner assignment in the same provider session.
    if (!expired && input.store.getTask(active.taskId)?.origin !== "human_typed") {
      const ownerTasks = input.store.snapshot().tasks.filter(task =>
        task.origin === "human_typed" && normalizeHandle(task.to) === normalizeHandle(active.identity.handle)
        && (task.targetSession ?? task.deliveredSession) === active.identity.sessionId && taskActive(task.id));
      if (ownerTasks.length === 1 && resolveCursorTarget(undefined, ownerTasks[0].id, true)) {
        activeAgentCursors.set(key, { ...active, taskId: ownerTasks[0].id });
        cursorPresentationTask.set(key, ownerTasks[0].id);
        return;
      }
    }
    try {
      await driver.closeAgentCursor(active.identity);
      cursorHideFailures.delete(key);
      // The visible marker is task-scoped; the native input host is
      // agent-session-scoped and must survive a completed task so the
      // next task keeps the same independent stream identity/process.
      finishCursorHide(key, active);
    } catch (error) {
      reportCursorHideFailure(key, active, "terminal", error);
      /* retry terminal-task cleanup on the next tick */
    }
  }

  /**
   * Fast path: a committed task-ended event means this task's own durable record already shows it
   * is done -- there is nothing left to debounce or poll for. Serialized through reaperPending so
   * this can never race the 250ms poll's own pass over the same entries.
   */
  function reapEndedTaskCursorsNow(taskId: string): void {
    recovery.end(taskId);
    const entries = Array.from(activeAgentCursors.entries()).filter(([, active]) => active.taskId === taskId);
    if (entries.length === 0) return;
    const run = async () => {
      for (const [key, active] of entries) {
        if (activeAgentCursors.get(key) === active) await reapEndedCursorEntry(key, active, false);
      }
    };
    reaperPending = reaperPending.then(run, run).catch(() => undefined);
  }

  const unsubscribeLifecycleCursorReap = input.store.lifecycleEvents.subscribe({
    committed(batch) {
      for (const event of batch.events) if (event.kind === "task-ended") {
        inputStreams.cancelTask(null, event.taskId, new Error(`Task ${event.reason}; no longer active.`));
        reapEndedTaskCursorsNow(event.taskId);
      }
    },
  });

  const cursorReaper = setInterval(() => {
    if (activeAgentCursors.size === 0 || cursorReaperQueued) return;
    cursorReaperQueued = true;
    const reconcile = async () => {
      for (const [key, active] of activeAgentCursors) {
        // A task stuck forever in a non-terminal lifecycle state (never completed, never failed, never
        // canceled) would otherwise hold its cursor indefinitely -- taskActive() alone never goes false
        // for it. Force the same cleanup once the cursor has clearly outlived any legitimate task.
        if (!active.taskId) {
          if (Date.now()-active.primedAt >= 1500) await reapEndedCursorEntry(key, active, true);
          continue;
        }
        const expired = Date.now() - active.primedAt >= CURSOR_MAX_LIFETIME_MS;
        const inactive = !taskActive(active.taskId);
        // A definitive terminal lifecycle state (the task actually finished or
        // failed) is never the transient approval/receipt blip the debounce
        // above exists for -- reap it immediately, same as the age backstop.
        const lifecycleTerminal = ["completed", "failed"].includes(input.store.getTask(active.taskId)?.lifecycle?.state ?? "");
        if (!inactive) {
          cursorInactiveTicks.delete(key);
        } else if (!expired && !lifecycleTerminal) {
          const ticks = (cursorInactiveTicks.get(key) ?? 0) + 1;
          cursorInactiveTicks.set(key, ticks);
          if (ticks < CURSOR_REAP_AFTER_INACTIVE_TICKS) continue;
        }
        if (inactive || expired) {
          // Normally already reaped by reapEndedTaskCursorsNow's event-driven fast path above, the
          // instant the underlying commit landed -- this remains the backstop for the TTL expiry
          // case (never an event) and for any store that does not route through a committed
          // lifecycle bus (a test double, say).
          await reapEndedCursorEntry(key, active, expired);
          continue;
        }
        let authorized = false;
        try {
          const token = input.store.identityTokenFor(active.identity.handle, active.identity.sessionId);
          const current = token ? input.store.verifyIdentity(token) : null;
          const policy = readPolicy();
          authorized = Boolean(current && current.sessionId === active.identity.sessionId
            && normalizeHandle(current.handle) === normalizeHandle(active.identity.handle)
            && policy.handles.includes(normalizeHandle(active.identity.handle)));
        } catch { /* policy or identity storage failure counts as a failed tick below */ }
        if (authorized) {
          cursorAuthFailures.delete(key);
          if(active.taskId)await ensureCursorPrimed(cursorStageName(active.identity),active.identity,active.taskId);
          continue;
        }
        const failures = (cursorAuthFailures.get(key) ?? 0) + 1;
        cursorAuthFailures.set(key, failures);
        if (failures === 1 || failures === CURSOR_REVOKE_AFTER_FAILURES) {
          console.error(`[cursor-lifecycle] authorization-${failures === 1 ? "unavailable" : "revoked"} task=${active.taskId} session=${active.identity.sessionId} consecutiveFailures=${failures}`);
        }
        if (failures < CURSOR_REVOKE_AFTER_FAILURES) continue;
        try {
          await driver.closeAgentCursor(active.identity);
          cursorHideFailures.delete(key);
          if (finishCursorHide(key, active)) manager.closeInputStream?.(agentInputStreamId(active.identity));
        } catch (error) {
          reportCursorHideFailure(key, active, "revoke", error);
          /* retry revocation on the next tick; Driver idle-hide is the fail-safe */
        }
      }
    };
    const result = reaperPending.then(reconcile, reconcile);
    reaperPending = result.catch(() => undefined).finally(() => { cursorReaperQueued = false; });
  }, 250);
  cursorReaper.unref();

  async function close() {
    clearInterval(grantReaper);
    clearInterval(cursorReaper);
    unsubscribeLifecycleCursorReap();
    for (const active of activeInputs.values()) active.controller.abort(new Error("Stage service closing."));
    await inputStreams.close();
    await Promise.all([stageQueuesSettled(), reaperPending]);
    activeAgentCursors.clear();
    cursorPresentationTask.clear();
    cursorHideFailures.clear();
    cursorInactiveTicks.clear();
    observedRegionRevisions.clear();
    observedSurfaceRevisions.clear();
    observedSurfaceMutationRevisions.clear();
    lastTargetOwnerKey.clear();
    observedDesktopEpoch.clear();
    try {
      await driver.shutdown();
    } finally {
      // The task service owns the shared Windows stage manager.  Closing it
      // here prevents the persistent native helper from surviving a broker
      // restart and guarantees the next service starts with one clean host.
      if (ownsManager) manager.close?.();
    }
  }

  function hasObservedWindow(identity: VerifiedIdentity, surfaceId: string): boolean {
    return [...attachmentsForScope(identity, "background"), ...attachmentsForScope(identity, "owner-preview")]
      .some((attachment) => desktopWindowMutationTarget(attachment).surfaceId === surfaceId
        && observedSurfaceRevisions.get(attachment.stageName)?.has(surfaceId));
  }

  async function isWindowGone(identity: { pid: number; windowId: string; processGeneration?: string }): Promise<boolean> {
    try {
      const window = await manager.inspectWindow(String(identity.pid), identity.windowId);
      return Boolean(identity.processGeneration && window.processGeneration
        && identity.processGeneration !== window.processGeneration);
    } catch (error) {
      return isWindowHandleGone(error);
    }
  }

  const eyes=input.eyes && input.mutationFence && input.beginWindowWrite ? eyesDispatch({
    chrome:(window,v,check)=>{
      const space=browserSpaces.get(`space-${window.stageName}`);
      return space?.pid===window.pid && space.windowId===window.windowId
        ? chromePlan(space,manager.currentForegroundWindow,check,v) : Promise.resolve(undefined);
    },
    host:input.eyes,fence:input.mutationFence,beginWrite:input.beginWindowWrite,queue:enqueueStage,
    authorize(token,id){
      const verified=authorize(token,id,"owner-preview");
      if (!readPolicy().controlHandles?.includes(normalizeHandle(verified.identity.handle))) throw Error("Desktop control disabled");
      return verified;
    },
    async prepare(token,id,v){
      const selected=v.appId ? await launch(token,id,v.appId,"owner-preview",v.operationId+".select",
        {selectExisting:true,windowTitle:v.windowTitle,unique:true}) : undefined;
      const app=selected?.appWindowHandle ?? v.appWindowHandle;
      if(!app || (selected && selected.operationReceipt?.status!=="applied"))throw Error("Select one verified foreground window");
      await act(token,id,{kind:"read_structure",view:"app",preferStructureOnly:true},"owner-preview",undefined,undefined,undefined,app);
      return app;
    },
    cursor:(identity,x,y)=>spatialCursor(identity,x,y,false),
    attachment:attachmentForIdentity,
    revision:(window,surface)=>[observedSurfaceRevisions.get(window.stageName)?.get(surface),observedSurfaceMutationRevisions.get(window.stageName)?.get(surface)],
    approve:request=>input.approvals?.()?.requestApproval(request)??Promise.resolve(false),
  }):undefined;
  return { eyes, prepare, cursorColor:driver.cursorColor, spatialCursor, primeCursor, primeCursorForOwner, act, launch, closeApp, close, hasObservedWindow, isWindowGone, inputStreamSnapshot: inputStreams.snapshot };
}
