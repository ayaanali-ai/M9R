/**
 * Local transport for the owner broker:
 * - authenticated native desktop stage/action routes; browser-extension command routes are not registered.
 * - a local named pipe/Unix socket for read-only status plus narrowly scoped, session-token-authorized agent task
 *   mutations; owner approvals and authority changes require the protected owner credential.
 *   Arbitrary store writes are never accepted on this pipe.
 * - the broker-owned desktop/owner-pipe routes. The former browser-extension
 *   websocket and isolated-browser transports are retired and are not started
 *   by production code.
 */
import {voiceConfig} from "./eleven-voice";
import { applyManagedWrite, type ManagedWriter } from "./managed-mcp-store";
import { recoveryDecision } from "./computer-use-recovery";
import { createRenderHost } from "./render-host";
import { spatialSchema } from "./workspace-annotations";
import { resolveDelegation } from "./teammate-delegation";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { DesktopInputNotDispatchedError } from "./desktop-input-errors";
import { taskCompletionReportSchema } from "./task-completion-contract";
import { StageInputNotDispatchedError, serializeStageFailure } from "./stage-errors";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { VerifiedIdentity } from "./identity-core";
import { workspace,type Windows } from "./workspace-board";
import type { LocalStore } from "./local-store";
import type { WorkerLocalStore } from "./local-store-worker";
import { readManagedWebBrokerIdentity, type RuntimeBuildIdentity } from "./runtime-build-identity";
import { dirname } from "node:path";
import { platform } from "node:os";
import { verifyAudit, type WebAuthority, type WebAuthoritySnapshot } from "./web-authority-core";
import { createWebBroker, ROOM_MODES, type RoomMode, type StageApprovalRequest, type WebAction } from "./web-broker-core";
import type { MultiplayerDispatchFence } from "./multiplayer-dispatch-fence";
import { DEFAULT_BROKER_PORT } from "./web-broker-paths";
import { isStageAppReference } from "./task-stage-apps";
import { startOwnerPipe, type OwnerPipeRequest } from "./owner-pipe";
import { parseUiMessage, type WebUiBridge } from "./web-ui-bridge";
import { canQueue } from "./codex-delivery-core";
import { MAX_AGENT_REPLY_DEPTH, normalizeHandle } from "./inbox-core";
import { createProtocolLedger, MAX_AWARE_PROTOCOL_FRAMES, type ProtocolMessage, type ProtocolMessageType } from "../../../packages/web-protocol-placeholder/src/index";
import type { MultiplayerA2ASendInput, MultiplayerRuntime } from "./multiplayer-runtime";
import { windowWriterRequestSchema, type TaskContext } from "./multiplayer-task-context";
import { computerUseLatencySummary, createBrokerCallMonitor, MCP_CALL_ID_HEADER } from "./computer-use-latency";

const MAX_BODY_BYTES = 16 * 1024;
const LOCAL_AWARE_ROOM_ID = "room-local";

// Capture at process start. Re-reading process.execPath on each health request
// could hash a replacement file after an update while the old image is still mapped.
const runtimeIdentityAtProcessStart = readManagedWebBrokerIdentity();
declare const __devBuildId:string|null;

/**
 * Windows ignores the 0o600 file mode entirely, so without this any process running as the same OS user -- including a
 * Codex sandbox, which carries the explicit CodexSandboxUsers group grant a sandbox needs to read its own files -- can
 * read the broker key and use it to approve its own risky actions or flip the room to hands-off. This narrows the file's
 * ACL to the current user only and explicitly denies CodexSandboxUsers. If the required owner-only ACL cannot be
 * applied, startup fails closed instead of exposing the owner credential.
 */
export interface KeyFileAclOptions {
  platform?: NodeJS.Platform;
  username?: string;
  run?: (args: string[]) => void;
}

export function tightenKeyFileAcl(path: string, options: KeyFileAclOptions = {}): void {
  if ((options.platform ?? platform()) !== "win32") return;
  const username = options.username ?? process.env.USERNAME;
  if (!username) throw new Error("cannot secure the M9R broker key: the current Windows username is unavailable");
  const run = options.run ?? ((args: string[]) => { execFileSync("icacls", args, { windowsHide: true, stdio: "ignore" }); });
  try {
    run([path, "/inheritance:r"]);
    run([path, "/grant:r", `${username}:(R,W)`]);
  } catch {
    throw new Error("cannot secure the M9R broker key ACL; refusing to start with an exposed owner credential");
  }
  try {
    run([path, "/remove:d", "CodexSandboxUsers"]);
  } catch {
    // The optional sandbox group may not exist on this machine.
    return;
  }
  // Once removed, failure to restore this deny must abort startup.
  run([path, "/deny", "CodexSandboxUsers:(R,W)"]);
}

export function loadOrCreateBrokerKey(path: string, applyAcl: (path: string) => void = tightenKeyFileAcl): string {
  let existing: string | null = null;
  try {
    existing = readFileSync(path, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (existing && existing.length >= 32) {
    // Never rotate a readable key just because its ACL could not be tightened. In that case the broker must fail
    // closed, leaving the existing credential untouched for an explicit recovery decision.
    applyAcl(path);
    return existing;
  }
  const key = randomBytes(32).toString("hex");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${key}\n`, { mode: 0o600 });
  try {
    applyAcl(path);
  } catch (error) {
    try { rmSync(path, { force: true }); } catch { /* startup still fails closed if cleanup is blocked */ }
    throw error;
  }
  return key;
}

function sameSecret(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function reply(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function stageFailure(error: unknown, fallback: string): Record<string, unknown> {
  const failure = serializeStageFailure(error, fallback);
  const reason = error instanceof DesktopInputNotDispatchedError ? error.code : failure.code ?? failure.failureKind;
  return {
    ...failure,
    recoveryDecision: recoveryDecision(reason, failure.dispatchState ?? "unknown"),
    ...(error instanceof StageInputNotDispatchedError || error instanceof DesktopInputNotDispatchedError
      ? { code: "desktop-input-not-dispatched" } : {}),
    ...(error instanceof DesktopInputNotDispatchedError ? { gateCode: error.code } : {}),
  };
}

function replyStageFailure(res: ServerResponse, error: unknown, fallback: string): void {
  const body = stageFailure(error, fallback);
  // A native execution failure is not a rejection of the caller's credentials.
  // Keep genuine stage authorization refusals on the existing forbidden route.
  reply(res, body.driverError ? 502 : 403, body);
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0;
    let oversized = false;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      if (oversized) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        oversized = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(oversized ? null : Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(null));
  });
}

export interface WebBrokerServerOptions {
  presentationRoom?:(handle:string,sessionId:string)=>string|undefined;
  canPresent?:(handle:string,sessionId:string)=>boolean;
  board?:()=>unknown;
  eyes?: (token:string,id:string,request:unknown)=>Promise<Record<string,unknown>>;
  /** Owner-hosted, task-authorized desktop preparation; absent means desktop access is unavailable. */
  taskStages?: { prepare(token: string, taskId: string, mode?: "background" | "owner-preview", options?: { bindForeground?: boolean }): Promise<unknown>; act?(token: string, taskId: string, action: unknown, mode?: "background" | "owner-preview", operationId?: string, expectedMutationRevision?: number, programDeadlineAt?: number, appWindowHandle?: string): Promise<unknown>;
    launch?(token: string, taskId: string, appId: string, mode?: "background" | "owner-preview", operationId?: string, options?: { selectExisting?: boolean; windowTitle?: string; manualLayout?:boolean }): Promise<unknown>; closeApp?(token: string, taskId: string, mode?: "background" | "owner-preview", appWindowHandle?: string): Promise<unknown>;
    cursorColor?(identity: Pick<VerifiedIdentity,"handle"|"sessionId">): readonly [number,number,number];
    spatialCursor?(identity: Pick<VerifiedIdentity,"handle"|"sessionId">, x:number, y:number, start:boolean): Promise<boolean>;
    primeCursor?(token: string, taskId: string): Promise<unknown>;
    workspaceWindows?:Windows;
    hasObservedWindow?(identity: VerifiedIdentity, surfaceId: string): boolean;
    primeCursorForOwner?(taskId: string): Promise<unknown> };
  /** The owner process applies narrowly scoped MCP mutations after verifying the per-session token. */
  agentMcpStore?: Partial<ManagedWriter> & Pick<LocalStore, "verifyIdentity" | "addTask" | "delegationParentFor" | "setCursor" | "getTask" | "setResult" | "setDelivery" | "claimInboxTasks" | "recordTaskResult" | "markResultShown">
    & Partial<Pick<LocalStore,"lifecycleEvents"|"tasksFrom"| "broadcastParentFor" | "claimOwnerWorkflowEvidence" | "recordOwnerProviderActivity">>
    & Partial<Pick<WorkerLocalStore, "workerStatus">>;
  /** Production owner broker has a native desktop route; no extension handshake is required. */
  nativeDesktopRoute?: boolean;
  key: string;
  ownerKey?: string;
  port?: number;
  host?: string;
  timeoutMs?: number;
  claimTtlMs?: number;
  loopGuard?: { repeat: number; budget: number; windowMs: number };
  approvalTimeoutMs?: number;
  ownerId?: string;
  authority?: WebAuthority;
  authorityStore?: {
    load(): WebAuthoritySnapshot;
    save(snapshot: WebAuthoritySnapshot): void;
    loadProtocolFrames?(): unknown[];
    saveProtocolFrames?(frames: readonly unknown[]): void;
  };
  /** The broker-owned desktop pill bridge (web-ui-bridge.ts). */
  ui?: WebUiBridge;
  eleven?: ReturnType<typeof import("./eleven-voice").elevenVoice>;
  /** Native pill actions executed in the resident owner process, never through an engine subprocess. */
  pillActions?: {
    dismiss(taskId: string): Promise<string> | string;
    undo(taskId: string, apply: boolean): Promise<string> | string;
    reconnect(provider: string): Promise<string> | string;
    connect(provider: string, command?: string, args?: string[]): Promise<string> | string;
    checkForUpdate(): Promise<string> | string;
  };
  /** Where the room mode (watch / ask / hands-off) is kept between runs. Defaults to watch. */
  renderRoot?: string;
  modeFile?: string;
  /** Test seam for reporting a known process-start identity. Production uses the startup-captured executable identity. */
  runtimeIdentity?: RuntimeBuildIdentity;
  /** Plain-words `step`/`phase` on presence frames; on by default when `ui` is set. */
  narrate?: boolean;
  /** Called on a real POST /web/shutdown, in addition to closing this HTTP/WS server, so the caller can also stop its own
   * timers, sessions and exit the process. Without this the server socket closes but the process (and any interval it
   * started that isn't unref'd) keeps running. */
  onShutdownRequested?: () => void | Promise<void>;
  /** When set, this local endpoint exposes read-only status; mutations use the broker-key HTTP API after CLI confirmation. */
  ownerPipePath?: string;
  /** Best-effort delivery-time cursor prime for a task created through the authenticated agent-store pipe. */
  onAgentTaskCreated?: (token: string, taskId: string) => void | Promise<void>;
  /** Deliver an eligible owner-created native task through the resident provider-session owner. Owner-pipe only. */
  deliverOwnerTask?: (taskId: string) => unknown | Promise<unknown>;
  /** Structured multiplayer runtime shared by the authenticated MCP and owner broker. */
  multiplayerRuntime?: MultiplayerRuntime;
  /**
   * One owner-broker mutation fence shared by browser and desktop dispatch.
   * Optional so existing brokers/tests keep their current serialization.
   */
  mutationFence?: MultiplayerDispatchFence;
}

type AgentMcpStoreResult = {
  status: number;
  diagnosticCode?: "invalid-request" | "identity-state-unavailable" | "inactive-identity" | "shared-context-unavailable"
    | "shared-context-persistence" | "delegation-depth" | "existing-owner-assignment" | "store-unavailable";
  body: {
    result?: unknown;
    board?:unknown;
    ok: boolean;
    error?: string;
    image?: string;
    taskId?: string;
    created?: boolean;
    taskIds?: string[];
    alreadyRecorded?: boolean;
    /** Durable provider-to-provider result reply, if one was eligible and queued. */
    answerTaskId?: string;
    answerDelivery?: "queued" | "explicit-reply-queued" | "depth-limit" | "missing-sender-session" | "capacity" | "not-applicable" | "conflict";
    /** Structured A2A response fields are returned intact to the provider MCP client. */
    messageId?: string;
    duplicate?: boolean;
    message?: unknown;
    recipientAgentIds?: string[];
    delivery?: { state: "queued" | "already-present" | "pending" | "uncertain" | "completed" | "held-no-progress" | "not-configured" | "failed"; taskId?: string; created?: boolean; error?: string };
    context?: TaskContext;
    evidence?: import("./owner-workflow").OwnerWorkflowEvidence[];
  };
};

/**
 * Apply only the narrowly scoped durable MCP mutations needed by agent messaging. The
 * provider MCP process may be sandboxed from ~/.m9r, so the trusted owner
 * broker verifies the same session token and performs these writes under its
 * own user ACL. This is intentionally not a generic store/RPC endpoint.
 */
export async function applyAgentMcpStoreMutation(
  store: NonNullable<WebBrokerServerOptions["agentMcpStore"]>,
  input: unknown,
  multiplayerRuntime?: MultiplayerRuntime,
  hasObservedWindow?: (identity: VerifiedIdentity, surfaceId: string) => boolean,
  spatial?: WebUiBridge["spatial"],
  render?: ReturnType<typeof createRenderHost>["run"], windows?:Windows,
): Promise<AgentMcpStoreResult> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { status: 400, body: { ok: false, error: "request body must be an object" } };
  const value = input as Record<string, unknown>;
  if (typeof value.token !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(value.token)) return { status: 400, diagnosticCode: "invalid-request", body: { ok: false, error: "M9R session token is malformed." } };
  let identity: VerifiedIdentity | null;
  try { identity = store.verifyIdentity(value.token); }
  catch { return { status: 503, diagnosticCode: "identity-state-unavailable", body: { ok: false, error: "M9R identity state could not be read by the owner broker." } }; }
  if (!identity) return { status: 403, diagnosticCode: "inactive-identity", body: { ok: false, error: "This M9R session identity is not active in the owner broker." } };
  const inRoom = identity.sessionId.startsWith("web-");
  const ownHandle = identity.handle.toLowerCase();
  const inboxHandle = inRoom ? `web-${ownHandle}` : ownHandle;

  try {
    if (value.action === "managed_write") {
      const result = await applyManagedWrite(store, identity, value.token, value);
      return { status: 200, body: { ok:true, result } };
    }
    if (value.action === "render") {
      if (inRoom || !render) return {status:403,body:{ok:false,error:"Desktop renderer unavailable"}};
      try { return {status:200,body:{ok:true,image:await render(value.input,ownHandle)}}; }
      catch(e) { return {status:400,body:{ok:false,error:e instanceof Error ? e.message : String(e)}}; }
    }
    if(value.action==="board" && !inRoom)return {status:200,body:{ok:true,board:await workspace(store,identity,value.token,value,windows)}};
    if (value.action === "spatial") {
      const parsed = spatialSchema.safeParse(value.overlay);
      if (inRoom || !parsed.success || !spatial?.(ownHandle, parsed.data, identity.sessionId))
        return { status: 400, body: { ok: false, error: "Invalid or unavailable desktop overlay, or agent limit reached (16)." } };
      return { status: 200, body: { ok: true } };
    }
    if (value.action === "claim_workflow_evidence") {
      if (!store.claimOwnerWorkflowEvidence || typeof value.taskId !== "string" || !/^T[0-9]{1,12}$/.test(value.taskId)) {
        return { status: 400, body: { ok: false, error: "The collaboration update request is invalid." } };
      }
      const evidence = await store.claimOwnerWorkflowEvidence(value.token, value.taskId);
      return { status: 200, body: { ok: true, evidence } };
    }
    if (value.action === "a2a") {
      if (!multiplayerRuntime || Object.keys(value).some((key) => !["action", "token", "to", "summary", "kind", "priority", "taskId", "conversationId", "details", "idempotencyKey", "replyToMessageId", "supersedesMessageId", "progressFingerprint", "progressKind"].includes(key))
        || typeof value.to !== "string" || typeof value.summary !== "string" || value.summary.trim().length < 1 || value.summary.length > 280
        || (value.taskId !== undefined && (typeof value.taskId !== "string" || value.taskId.length > 128))
        || (value.conversationId !== undefined && (typeof value.conversationId !== "string" || value.conversationId.length > 128))
        || (value.kind !== undefined && typeof value.kind !== "string") || (value.priority !== undefined && typeof value.priority !== "string")) {
        return { status: 400, body: { ok: false, error: "Invalid structured M9R teammate message." } };
      }
      const actionableKinds = new Set(["update", "help-request", "help-result", "delegate", "blocker", "surface-handoff", "edit-confirmation", "verification-request"]);
      if (typeof value.taskId === "string" && actionableKinds.has(String(value.kind ?? "delegate"))
        && (typeof value.progressFingerprint !== "string" || typeof value.progressKind !== "string")) {
        return { status: 400, body: { ok: false, error: "A task-bound teammate message needs a progressFingerprint and progressKind. Use a stable fingerprint of the current task state so M9R can stop repeated no-progress handoffs." } };
      }
      const result = multiplayerRuntime.send(identity, {
        to: value.to,
        summary: value.summary,
        ...(value.kind ? { kind: value.kind as MultiplayerA2ASendInput["kind"] } : {}),
        ...(value.priority ? { priority: value.priority as MultiplayerA2ASendInput["priority"] } : {}),
        ...(typeof value.taskId === "string" ? { taskId: value.taskId } : {}),
        ...(typeof value.conversationId === "string" ? { conversationId: value.conversationId } : {}),
        ...(value.details && typeof value.details === "object" && !Array.isArray(value.details) ? { details: value.details as MultiplayerA2ASendInput["details"] } : {}),
        ...(typeof value.idempotencyKey === "string" ? { idempotencyKey: value.idempotencyKey } : {}),
        ...(typeof value.replyToMessageId === "string" ? { replyToMessageId: value.replyToMessageId } : {}),
        ...(typeof value.supersedesMessageId === "string" ? { supersedesMessageId: value.supersedesMessageId } : {}),
        ...(typeof value.progressFingerprint === "string" ? { progressFingerprint: value.progressFingerprint } : {}),
        ...(typeof value.progressKind === "string" ? { progressKind: value.progressKind as MultiplayerA2ASendInput["progressKind"] } : {}),
      });
      if (!result.ok) return { status: 409, body: { ok: false, error: result.error } };
      if (typeof value.taskId === "string") {
        await store.recordOwnerProviderActivity?.(value.taskId, value.token, "authenticated-active");
      }
      if (result.message.taskId) {
        const persisted = await multiplayerRuntime.flushTaskContext(result.message.taskId);
        if (!persisted.ok) return { status: 503, body: { ok: false, error: persisted.error ?? "Shared task board persistence failed." } };
      }
      return {
        status: 200,
        body: {
          ok: true,
          ...(result.delivery.taskId ? { taskId: result.delivery.taskId } : {}),
          created: !result.duplicate,
          messageId: result.message.messageId,
          duplicate: result.duplicate,
          message: result.message,
          recipientAgentIds: [...result.recipientAgentIds],
          delivery: result.delivery,
        },
      };
    }
    if (value.action === "task_state") {
      if (!multiplayerRuntime || Object.keys(value).some((key) => !["action", "token", "taskId"].includes(key))
        || typeof value.taskId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:%-]{0,127}$/.test(value.taskId)) {
        return { status: 400, body: { ok: false, error: "Invalid shared task-state request." } };
      }
      const result = multiplayerRuntime.readTaskContext(identity, value.taskId);
      if (!result.ok || !result.context) return { status: 404, diagnosticCode: "shared-context-unavailable", body: { ok: false, error: result.error ?? "Shared task state is unavailable." } };
      const persisted = await multiplayerRuntime.flushTaskContext(result.context.taskId);
      if (!persisted.ok) return { status: 503, diagnosticCode: "shared-context-persistence", body: { ok: false, error: persisted.error ?? "Shared task board persistence failed." } };
      return { status: 200, body: { ok: true, context: result.context } };
    }
    if (value.action === "task_update") {
      const lease = value.lease;
      const resultReport = value.result;
      if (value.writer !== undefined) {
        const writer = windowWriterRequestSchema.safeParse(value.writer);
        if (!multiplayerRuntime || !writer.success || typeof value.taskId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:%-]{0,127}$/.test(value.taskId)
          || Object.keys(value).some((key) => !["action", "token", "taskId", "writer"].includes(key))) {
          return { status: 400, body: { ok: false, error: "Send a writer request, grant, or release as its own task update." } };
        }
        if (writer.data.operation === "request" && hasObservedWindow && !hasObservedWindow(identity, writer.data.surfaceId)) {
          return { status: 409, body: { ok: false, error: "Observe this window through your own current app attachment before requesting the writer." } };
        }
        const result = multiplayerRuntime.updateWindowWriter(identity, value.taskId, writer.data);
        return { status: result.ok ? 200 : 409, body: result };
      }
      const validLease = lease === undefined || (!!lease && typeof lease === "object" && !Array.isArray(lease)
        && Object.keys(lease).every((key) => ["operation", "surfaceId", "label", "ttlMs"].includes(key))
        && ((lease as Record<string, unknown>).operation === "claim" || (lease as Record<string, unknown>).operation === "release")
        && typeof (lease as Record<string, unknown>).surfaceId === "string"
        && ((lease as Record<string, unknown>).label === undefined || typeof (lease as Record<string, unknown>).label === "string")
        && ((lease as Record<string, unknown>).ttlMs === undefined || Number.isInteger((lease as Record<string, unknown>).ttlMs)));
      const validResult = resultReport === undefined || (!!resultReport && typeof resultReport === "object" && !Array.isArray(resultReport)
        && Object.keys(resultReport).every((key) => ["resultId", "summary"].includes(key))
        && typeof (resultReport as Record<string, unknown>).resultId === "string"
        && typeof (resultReport as Record<string, unknown>).summary === "string");
      if (!multiplayerRuntime || Object.keys(value).some((key) => !["action", "token", "taskId", "intent", "goal", "lease", "result"].includes(key))
        || typeof value.taskId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:%-]{0,127}$/.test(value.taskId)
        || (value.intent !== undefined && (typeof value.intent !== "string" || value.intent.length > 280))
        || (value.goal !== undefined && (typeof value.goal !== "string" || value.goal.length > 280)) || !validLease || !validResult) {
        return { status: 400, body: { ok: false, error: "Invalid shared task-board update." } };
      }
      const result = multiplayerRuntime.updateTaskBoard(identity, {
        taskId: value.taskId,
        ...(typeof value.intent === "string" ? { intent: value.intent } : {}),
        ...(typeof value.goal === "string" ? { goal: value.goal } : {}),
        ...(lease ? { lease: lease as { operation: "claim" | "release"; surfaceId: string; label?: string; ttlMs?: number } } : {}),
        ...(resultReport ? { result: resultReport as { resultId: string; summary: string } } : {}),
      });
      if (!result.ok || !result.context) return { status: 409, body: { ok: false, error: result.error ?? "Shared task-board update was refused.", context: result.context } };
      const persisted = await multiplayerRuntime.flushTaskContext(value.taskId);
      return persisted.ok
        ? { status: 200, body: { ok: true, context: result.context } }
        : { status: 503, body: { ok: false, error: persisted.error ?? "Shared task board could not be saved.", context: result.context } };
    }
    if (value.action === "claim_work") {
      if (!multiplayerRuntime || Object.keys(value).some((key) => !["action", "token", "taskId", "assignmentId", "workKey", "summary"].includes(key))
        || typeof value.taskId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:%-]{0,127}$/.test(value.taskId)
        || typeof value.assignmentId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:%-]{0,127}$/.test(value.assignmentId)
        || typeof value.workKey !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:%-]{0,127}$/.test(value.workKey)
        || typeof value.summary !== "string" || value.summary.trim().length < 1 || value.summary.length > 280) {
        return { status: 400, body: { ok: false, error: "Invalid shared-work claim." } };
      }
      const result = multiplayerRuntime.claimWork(identity, {
        taskId: value.taskId,
        assignmentId: value.assignmentId,
        workKey: value.workKey,
        summary: value.summary,
      });
      if (result.ok) {
        const persisted = await multiplayerRuntime.flushTaskContext(value.taskId);
        if (!persisted.ok) return { status: 503, body: { ok: false, error: persisted.error ?? "Shared task state persistence failed.", context: result.context } };
      }
      return result.ok
        ? { status: 200, body: { ok: true, duplicate: result.duplicate === true, context: result.context } }
        : { status: 409, body: { ok: false, error: result.error ?? "Shared-work claim was refused.", context: result.context } };
    }
    if (value.action === "complete_work" || value.action === "release_work") {
      if (!multiplayerRuntime || Object.keys(value).some((key) => !["action", "token", "taskId", "assignmentId"].includes(key))
        || typeof value.taskId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:%-]{0,127}$/.test(value.taskId)
        || typeof value.assignmentId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:%-]{0,127}$/.test(value.assignmentId)) {
        return { status: 400, body: { ok: false, error: "Invalid shared-work assignment update." } };
      }
      const result = value.action === "complete_work"
        ? multiplayerRuntime.completeWork(identity, value.taskId, value.assignmentId)
        : multiplayerRuntime.releaseWork(identity, value.taskId, value.assignmentId);
      if (result.ok) {
        const persisted = await multiplayerRuntime.flushTaskContext(value.taskId);
        if (!persisted.ok) return { status: 503, body: { ok: false, error: persisted.error ?? "Shared task state persistence failed.", context: result.context } };
      }
      return result.ok
        ? { status: 200, body: { ok: true, duplicate: result.duplicate === true, context: result.context } }
        : { status: 409, body: { ok: false, error: result.error ?? "Shared-work assignment update was refused.", context: result.context } };
    }
    if (value.action === "send") {
      if (Object.keys(value).some((key) => !["action", "token", "to", "goal"].includes(key))
        || typeof value.to !== "string" || typeof value.goal !== "string" || value.goal.trim().length < 1 || value.goal.length > 4_000) {
        return { status: 400, body: { ok: false, error: "Invalid M9R task message." } };
      }
      const to = value.to.replace(/^@+/, "").trim().toLowerCase();
      if (!/^[a-z][a-z0-9_-]{0,39}$/.test(to) || to === "you") return { status: 400, body: { ok: false, error: "Recipient must be a valid M9R agent handle." } };
      const taskTo = inRoom && !to.startsWith("web-") ? `web-${to}` : to;
      const taskFrom = inboxHandle;
      const { parent, approval } = resolveDelegation(store, ownHandle, identity.sessionId, taskTo, value.goal);
      if (parent) await store.recordOwnerProviderActivity?.(parent.id, value.token, "authenticated-active");
      const replyDepth = parent ? (parent.replyDepth ?? 0) + 1 : 0;
      if (replyDepth > MAX_AGENT_REPLY_DEPTH) {
        return { status: 409, diagnosticCode: "delegation-depth", body: { ok: false, error: `M9R paused this teammate exchange at its bounded reply depth (${MAX_AGENT_REPLY_DEPTH}); start a new owner task instead of continuing the loop.` } };
      }
      const result = await store.addTask({
        to: taskTo,
        from: taskFrom,
        goal: value.goal,
        fromSession: identity.sessionId,
        origin: "agent_initiated",
        idempotencyKey: `mcp:${identity.sessionId}:${parent?.id ?? "standalone"}:${to}:${createHash("sha256").update(value.goal).digest("hex")}`,
        replyDepth,
        ...approval,
      });
      if (result.created && canQueue(result.task)) await store.setDelivery(result.task.id, { state: "deferred" });
      return { status: 200, body: { ok: true, taskId: result.task.id, created: result.created } };
    }

    if (value.action === "cursor") {
      if (Object.keys(value).some((key) => !["action", "token", "seq"].includes(key))
        || !Number.isSafeInteger(value.seq) || (value.seq as number) < 0) {
        return { status: 400, body: { ok: false, error: "Invalid M9R inbox cursor." } };
      }
      await store.setCursor(inboxHandle, inRoom ? undefined : identity.sessionId, value.seq as number);
      return { status: 200, body: { ok: true } };
    }

    if (value.action === "claim_inbox") {
      if (inRoom || Object.keys(value).some((key) => !["action", "token", "taskIds"].includes(key))
        || !Array.isArray(value.taskIds) || value.taskIds.length > 50
        || value.taskIds.some((id) => typeof id !== "string" || !/^T[0-9]{1,12}$/.test(id))) {
        return { status: 400, body: { ok: false, error: "Invalid native M9R inbox claim." } };
      }
      const tasks = await store.claimInboxTasks(ownHandle, identity.sessionId, value.taskIds as string[]);
      return { status: 200, body: { ok: true, taskIds: tasks.map((task) => task.id) } };
    }

    if (value.action === "mark_results_shown") {
      if (inRoom || Object.keys(value).some((key) => !["action", "token", "taskIds"].includes(key))
        || !Array.isArray(value.taskIds) || value.taskIds.length > 10
        || value.taskIds.some((id) => typeof id !== "string" || !/^T[0-9]{1,12}$/.test(id))) {
        return { status: 400, body: { ok: false, error: "Invalid native M9R teammate-result acknowledgement." } };
      }
      const taskIds = value.taskIds as string[];
      const valid = taskIds.every((id) => {
        const task = store.getTask(id);
        return task !== undefined
          && task.origin === "agent_initiated"
          && normalizeHandle(task.from) === ownHandle
          && task.fromSession === identity!.sessionId
          && Boolean(task.resultSummary || (task.completion?.status === "incomplete" && task.completion.summary));
      });
      if (!valid) return { status: 403, body: { ok: false, error: "A teammate result is not addressed to this provider session." } };
      await store.markResultShown(taskIds);
      return { status: 200, body: { ok: true, taskIds } };
    }

    if (value.action === "result") {
      if (Object.keys(value).some((key) => !["action", "token", "taskId", "summary", "completion", "handledPeerTaskIds", "replyMessageId"].includes(key))
        || typeof value.taskId !== "string" || !/^T[0-9]{1,12}$/.test(value.taskId)
        || typeof value.summary !== "string" || value.summary.trim().length < 1 || value.summary.length > 20_000
        || (value.completion !== undefined && !taskCompletionReportSchema.safeParse(value.completion).success)
        || (value.replyMessageId !== undefined && (typeof value.replyMessageId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:%-]{0,127}$/.test(value.replyMessageId)))
        || (value.handledPeerTaskIds !== undefined && (!Array.isArray(value.handledPeerTaskIds) || value.handledPeerTaskIds.length > 20
          || value.handledPeerTaskIds.some(id => typeof id !== "string" || !/^T[0-9]{1,12}$/.test(id))))) {
        return { status: 400, body: { ok: false, error: "Invalid M9R task result." } };
      }
      const recorded = await store.recordTaskResult(value.token, value.taskId, value.summary,
        value.completion === undefined ? undefined : taskCompletionReportSchema.parse(value.completion), value.handledPeerTaskIds as string[] | undefined, value.replyMessageId as string | undefined);
      if (!recorded.ok) {
        const status = /No task/.test(recorded.error ?? "") ? 404
          : /belongs to another session|not sent to you|not been delivered/.test(recorded.error ?? "") ? 403
          : /identity is not active/.test(recorded.error ?? "") ? 403 : 400;
        return { status, body: { ok: false, error: recorded.error } };
      }
      return { status: 200, body: {
        ok: true,
        alreadyRecorded: recorded.alreadyRecorded,
        ...(recorded.answerTaskId ? { answerTaskId: recorded.answerTaskId } : {}),
        ...(recorded.answerDelivery ? { answerDelivery: recorded.answerDelivery } : {}),
      } };
    }
    return { status: 400, body: { ok: false, error: "Unknown M9R agent-store action." } };
  } catch {
    return { status: 503, body: { ok: false, error: "The owner broker could not update M9R task state; the task was not accepted." } };
  }
}

export async function startWebBroker(options: WebBrokerServerOptions): Promise<{ port: number; close: () => Promise<void>; requestStageApproval: (request: StageApprovalRequest) => Promise<boolean> }> {
  const host = "127.0.0.1";
  if(options.host!==undefined && options.host!==host)throw Error("Broker requires IPv4 loopback");
  if(options.ownerKey!==undefined && (options.ownerKey.length<32 || options.ownerKey===options.key))throw Error("Independent owner credential required");
  const isOwner=(key?:string)=>!!options.ownerKey && sameSecret(key,options.ownerKey);
  const callMonitor = createBrokerCallMonitor();
  const authority = options.authority;
  if (authority && options.authorityStore) authority.restore(options.authorityStore.load());
  const persistAuthority = () => {
    if (authority && options.authorityStore) options.authorityStore.save(authority.snapshot());
  };
  let closeServer: () => Promise<void> = async () => undefined;
  const ownerId = options.ownerId ?? "local-machine";
  // Bind semantic protocol decisions to the same owner identity used by the
  // authenticated local transport. Without this, the ledger only validated
  // frames and silently skipped its owner/member/disclosure checks.
  const ownerPrincipalId = `owner:${ownerId}`;
  const protocolLedger = createProtocolLedger({ ownerId: ownerPrincipalId, maxFrames: MAX_AWARE_PROTOCOL_FRAMES });
  protocolLedger.restore(options.authorityStore?.loadProtocolFrames?.() ?? []);
  let protocolJournalPersisted = true;
  function persistProtocolLedger(): boolean {
    if (!options.authorityStore?.saveProtocolFrames) return true;
    try {
      options.authorityStore.saveProtocolFrames(protocolLedger.snapshot());
      protocolJournalPersisted = true;
      return true;
    } catch {
      protocolJournalPersisted = false;
      return false;
    }
  }
  function ensureProtocolJournalDurable(): boolean {
    return protocolJournalPersisted || persistProtocolLedger();
  }
  function nextProtocolSequence(principalId: string): number {
    return protocolLedger.snapshot().reduce((max, frame) =>
      frame.session_id === LOCAL_AWARE_ROOM_ID && frame.sender.principal_id === principalId ? Math.max(max, frame.sequence) : max, 0) + 1;
  }
  function makeProtocolFrame(messageType: ProtocolMessageType, principalId: string, payload: Record<string, unknown>): ProtocolMessage {
    const sequence = nextProtocolSequence(principalId);
    const at = new Date().toISOString();
    return {
      protocol: "m9r-web/0", message_id: randomUUID(), session_id: LOCAL_AWARE_ROOM_ID,
      sender: { principal_id: principalId, key_id: principalId === ownerPrincipalId ? "local-owner" : "local-agent" },
      sequence, created_at: at, causal: { lamport: sequence, observed: [] },
      message_type: messageType, payload, signature: "local-reference",
    };
  }
  function acceptProtocolFrame(frame: ProtocolMessage, principalId: string): { ok: true; message: ProtocolMessage } | { ok: false; error: string } {
    const accepted = protocolLedger.accept(frame, { principalId });
    if (!accepted.ok) return accepted;
    if (!persistProtocolLedger()) return { ok: false, error: "could not persist AWARE policy state; browser action is refused" };
    return accepted;
  }
  let roomMode: RoomMode = "watch";
  try { if (options.modeFile) { const saved = readFileSync(options.modeFile, "utf8").trim() as RoomMode; if (ROOM_MODES.includes(saved)) roomMode = saved; } } catch { /* no saved mode yet */ }
  const broker = createWebBroker({
    trustDeliveryReceipts: false,
    roomMode: () => roomMode,
    // Browser command delivery is retired. The core remains as the local
    // activity/approval ledger used by the desktop broker, but it has no
    // socket or isolated-browser transport to send to.
    send: () => false,
    timeoutMs: options.timeoutMs,
    claimTtlMs: options.claimTtlMs,
    loopGuard: options.loopGuard,
    approvalTimeoutMs: options.approvalTimeoutMs,
    ownerId: options.ownerId,
    authority,
    onAuthorityChange: persistAuthority,
    narrate: options.narrate ?? options.ui !== undefined,
    onActivity: options.ui ? (activity) => options.ui!.onActivity(activity) : undefined,
    ...(options.mutationFence ? { mutationFence: options.mutationFence } : {}),
  });
  options.ui?.attachBroker(broker);

  const renders = options.renderRoot ? createRenderHost(options.renderRoot) : undefined;
  const ownerOnlyPaths = new Set([
    "/web/shutdown", "/web/provider-delivery", "/web/stage/prime-cursor-owner", "/web/render-access", "/web/mode", "/web/approve", "/web/deny", "/web/revoke", "/web/revoke-all",
    "/web/actions/approve", "/web/actions/deny", "/web/aware/members/invite", "/web/aware/members/remove",
    "/web/aware/disclosures/decision", "/web/protocol",
    "/web/ui/voice", "/web/ui/stop-all", "/web/ui/command", "/web/ui/approve", "/web/ui/deny", "/web/ui/save-note", "/web/ui/model", "/web/ui/work-mode",
    "/web/ui/spatial-cursor", "/web/ui/dismiss", "/web/ui/undo", "/web/ui/reconnect", "/web/ui/update-check",
  ]);
  const needsOwner=(method:string,path:string)=>method==="POST" && ownerOnlyPaths.has(path)
    || method==="GET" && path==="/web/ui/state";
  const ownerPipeReadPaths = new Set(["/web/aware/members", "/web/aware/disclosures", "/web/diagnostics/latency", "/web/ui/state"]);
  const ownerReply = (ok: boolean, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ ok, ...extra });
  function memberPrincipal(body: Record<string, unknown>): string | null {
    const agent = body.agent;
    const memberOwner = body.owner === undefined ? ownerId : body.owner;
    if (typeof agent !== "string" || !/^[A-Za-z0-9_.-]{1,80}$/.test(agent) ||
        typeof memberOwner !== "string" || !/^[A-Za-z0-9_.-]{1,80}$/.test(memberOwner)) return null;
    const principalId = `agent:${memberOwner}/${agent}`;
    return principalId.length <= 128 ? principalId : null;
  }
  function scheduleShutdown(): void {
    setTimeout(() => {
      if (!options.onShutdownRequested) {
        void closeServer();
        return;
      }
      try {
        // The process owner must finish draining its desktop/session resources before the
        // listener closes. Otherwise health disappears while the process is still alive,
        // and an updater can mistake an early HTTP close for a completed shutdown.
        void Promise.resolve(options.onShutdownRequested()).then(() => closeServer()).catch(() => undefined);
      } catch {
        // Leave the broker available if the owner's shutdown hook cannot start; callers
        // will time out safely instead of replacing a live image.
      }
    }, 0);
  }
  function decideDisclosure(requestId: string, decision: "approve" | "deny"): { ok: true; receiptId: string } | { ok: false; error: string } {
    const open = protocolLedger.pendingDisclosures(LOCAL_AWARE_ROOM_ID).find((frame) => frame.payload.request_id === requestId);
    if (!open) return { ok: false, error: "disclosure request was not found or has expired" };
    const receiptId = randomUUID();
    const frame = makeProtocolFrame("disclosure-decision", ownerPrincipalId, {
      request_id: requestId, decision, decided_by: ownerPrincipalId, receipt_id: receiptId,
    });
    const result = acceptProtocolFrame(frame, ownerPrincipalId);
    return result.ok ? { ok: true, receiptId } : result;
  }
  const handleOwnerRequest = async (request: OwnerPipeRequest): Promise<Record<string, unknown>> => {
    if (!ownerOnlyPaths.has(request.path) && !ownerPipeReadPaths.has(request.path)) return ownerReply(false, { error: "route is not owner-only" });
    if (request.path === "/web/aware/members" && request.method === "GET") {
      return ownerReply(true, { roomId: LOCAL_AWARE_ROOM_ID, members: protocolLedger.members(LOCAL_AWARE_ROOM_ID) });
    }
    if (request.path === "/web/aware/disclosures" && request.method === "GET") {
      return ownerReply(true, { roomId: LOCAL_AWARE_ROOM_ID, requests: protocolLedger.pendingDisclosures(LOCAL_AWARE_ROOM_ID) });
    }
    if (request.path === "/web/protocol" && request.method === "GET") {
      return ownerReply(true, { protocol: "m9r-web/0", messages: protocolLedger.snapshot() });
    }
    if (request.path === "/web/diagnostics/latency" && request.method === "GET") {
      return ownerReply(true, { summary: computerUseLatencySummary() });
    }
    if (request.path === "/web/ui/state" && request.method === "GET") {
      return options.ui ? ownerReply(true, { state: options.ui.snapshot() }) : ownerReply(false, { error: "desktop pill state is unavailable" });
    }
    if (request.path === "/web/protocol" && request.method === "POST") {
      if (typeof request.body !== "object" || request.body === null || Array.isArray(request.body)) return ownerReply(false, { error: "protocol message must be an object" });
      const accepted = acceptProtocolFrame(request.body as unknown as ProtocolMessage, ownerPrincipalId);
      return accepted.ok ? ownerReply(true, { message: accepted.message }) : ownerReply(false, { error: accepted.error });
    }
    if (request.path.startsWith("/web/ui/")) {
      if (request.method !== "POST" || !options.ui || typeof request.body !== "object" || request.body === null || Array.isArray(request.body)) {
        return ownerReply(false, { error: "the desktop pill UI bridge is unavailable or the request is invalid" });
      }
      const body = request.body as Record<string, unknown>;
      const keys = Object.keys(body);
      let message: unknown;
      if (request.path === "/web/ui/voice") {
        if(keys.length===1 && body.voiceToken && options.eleven && options.ui.snapshot().voice)
          return ownerReply(true,{result:await options.eleven.token(body.voiceToken)});
        const accepted=body.voiceConfig===true||options.ui.voice(body);
        const result=accepted==="handled"?"handled":accepted&&await voiceConfig(body,options.ui.snapshot().voice?.callId,options.eleven?.config);
        return result ? ownerReply(true,{result}) : ownerReply(false,{error:"Invalid or stale voice request"});
      }
      if (request.path === "/web/ui/spatial-cursor") {
        const {id,x,y,start,bounds} = body;
        const owner = typeof id === "string" && options.ui.spatialOwner(id);
        if (!owner || !options.taskStages?.spatialCursor || keys.length !== (bounds === undefined ? 4 : 5) || typeof start !== "boolean"
          || typeof x !== "number" || typeof y !== "number" || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)
          || Math.abs(x)>65536 || Math.abs(y)>65536) return ownerReply(false,{error:"Invalid or retired spatial cue"});
        if(start && Array.isArray(bounds) && bounds.length===4 && bounds.every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=65536))
          options.ui.measureAnnotation(String(id),bounds as [number,number,number,number]);
        return ownerReply(await options.taskStages.spatialCursor(owner,x,y,start), {});
      }
      if (request.path === "/web/ui/dismiss") {
        if (keys.length !== 1 || typeof body.id !== "string" || !/^T[0-9]{1,12}$/.test(body.id) || !options.pillActions) return ownerReply(false, { error: "desktop pill dismiss action is unavailable or invalid" });
        try { return ownerReply(true, { result: await options.pillActions.dismiss(body.id) }); }
        catch (error) { return ownerReply(false, { error: error instanceof Error ? error.message.slice(0, 500) : "desktop pill dismiss failed" }); }
      }
      if (request.path === "/web/ui/undo") {
        if (keys.length !== 2 || typeof body.id !== "string" || !/^T[0-9]{1,12}$/.test(body.id) || typeof body.apply !== "boolean" || !options.pillActions) return ownerReply(false, { error: "desktop pill undo action is unavailable or invalid" });
        try { return ownerReply(true, { result: await options.pillActions.undo(body.id, body.apply) }); }
        catch (error) { return ownerReply(false, { error: error instanceof Error ? error.message.slice(0, 500) : "desktop pill undo failed" }); }
      }
      if (request.path === "/web/ui/reconnect") {
        if (keys.length !== 1 || typeof body.provider !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(body.provider) || !options.pillActions) return ownerReply(false, { error: "desktop pill reconnect action is unavailable or invalid" });
        try { return ownerReply(true, { result: await options.pillActions.reconnect(body.provider) }); }
        catch (error) { return ownerReply(false, { error: error instanceof Error ? error.message.slice(0, 500) : "desktop pill reconnect failed" }); }
      }
      if (request.path === "/web/ui/connect") {
        const nativeProvider = body.command == null && body.args == null;
        const argsOk = nativeProvider || (Array.isArray(body.args) && body.args.length <= 16 && body.args.every((a) => typeof a === "string" && a.length <= 200));
        const keysOk = keys.every((key) => ["provider", "command", "args"].includes(key))
          && keys.includes("provider")
          && (nativeProvider ? keys.length === 1 || keys.length === 3 : keys.length === 3);
        if (
          !keysOk ||
          typeof body.provider !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(body.provider) ||
          (!nativeProvider && (typeof body.command !== "string" || !/^[A-Za-z0-9._\\/: -]{1,256}$/.test(body.command))) ||
          !argsOk || !options.pillActions
        ) return ownerReply(false, { error: "desktop pill connect action is unavailable or invalid" });
        try { return ownerReply(true, { result: await options.pillActions.connect(body.provider, nativeProvider ? undefined : body.command as string, nativeProvider ? undefined : body.args as string[]) }); }
        catch (error) { return ownerReply(false, { error: error instanceof Error ? error.message.slice(0, 500) : "desktop pill connect failed" }); }
      }
      if (request.path === "/web/ui/update-check") {
        if (keys.length !== 0 || !options.pillActions) return ownerReply(false, { error: "desktop pill update check is unavailable or invalid" });
        try { return ownerReply(true, { result: await options.pillActions.checkForUpdate() }); }
        catch (error) { return ownerReply(false, { error: error instanceof Error ? error.message.slice(0, 500) : "desktop pill update check failed" }); }
      }
      if(request.path==="/web/ui/stop-all" && keys.length===1 && body.source==="user-pause")
        message={type:"ui-stop-all",source:"user-pause"};
      else if (request.path === "/web/ui/command") {
        if (keys.some((key) => !["text", "context", "requestId", "recipients"].includes(key))
          || (body.requestId !== undefined && (typeof body.requestId !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(body.requestId)))
          || (body.context !== undefined && (typeof body.context !== "object" || body.context === null || Array.isArray(body.context)))) {
          return ownerReply(false, { error: "desktop pill command is invalid" });
        }
        message = { ...body, type: "ui-command", context: body.context ?? {} };
        if (!parseUiMessage(message)) return ownerReply(false, { error: "desktop pill command is invalid" });
      } else if (request.path === "/web/ui/approve" || request.path === "/web/ui/deny") {
        if (keys.length !== 1 || typeof body.id !== "string" || !body.id || body.id.length > 128) return ownerReply(false, { error: "desktop pill approval ID is invalid" });
        message = { type: request.path.endsWith("/approve") ? "ui-approve" : "ui-deny", id: body.id };
      } else if (request.path === "/web/ui/work-mode") {
        if (keys.length !== 1 || (body.mode !== "working" && body.mode !== "agents-free")) return ownerReply(false, { error: "invalid owner work mode" });
        message = { type: "ui-work-mode", mode: body.mode };
      } else if (request.path === "/web/ui/model") {
        if (keys.some((key) => !["handle", "model", "effort"].includes(key))
          || typeof body.handle !== "string" || !/^@?[A-Za-z][A-Za-z0-9_.-]{0,39}$/.test(body.handle)
          || (body.model !== undefined && body.model !== null && (typeof body.model !== "string" || !body.model.trim() || body.model.length > 160))
          || (body.effort !== undefined && body.effort !== null && (typeof body.effort !== "string" || !body.effort.trim() || body.effort.length > 160))) {
          return ownerReply(false, { error: "desktop pill model selection is invalid" });
        }
        message = { type: "ui-select-model", handle: body.handle, model: body.model ?? null, effort: body.effort ?? null };
      } else {
        if (keys.length !== 1 || typeof body.text !== "string" || !body.text.trim() || body.text.length > 2_000) return ownerReply(false, { error: "desktop pill note is invalid" });
        message = { type: "ui-save-note", text: body.text };
      }
      return options.ui.handleExtensionMessage(message) ? ownerReply(true) : ownerReply(false, { error: "the desktop pill command was rejected" });
    }
    if (request.path === "/web/aware/members/invite" || request.path === "/web/aware/members/remove") {
      if (request.method !== "POST" || typeof request.body !== "object" || request.body === null || Array.isArray(request.body)) return ownerReply(false, { error: "request body must be an object" });
      const body = request.body as Record<string, unknown>;
      const principalId = memberPrincipal(body);
      if (!principalId) return ownerReply(false, { error: "agent and owner must be valid names" });
      const isInvite = request.path.endsWith("/invite");
      const frame = makeProtocolFrame("membership", ownerPrincipalId, {
        room_id: LOCAL_AWARE_ROOM_ID,
        member_id: principalId,
        state: isInvite ? "active" : "removed",
        ...(isInvite ? { invited_by: ownerPrincipalId } : {}),
        quiet_until_invited: !isInvite,
      });
      const result = acceptProtocolFrame(frame, ownerPrincipalId);
      return result.ok ? ownerReply(true, { member: result.message.payload, principalId }) : ownerReply(false, { error: result.error });
    }
    if (request.path === "/web/aware/disclosures/decision") {
      if (request.method !== "POST" || typeof request.body !== "object" || request.body === null || Array.isArray(request.body)) return ownerReply(false, { error: "request body must be an object" });
      const body = request.body as Record<string, unknown>;
      if (typeof body.requestId !== "string" || !body.requestId || (body.decision !== "approve" && body.decision !== "deny")) return ownerReply(false, { error: "requestId and approve|deny decision are required" });
      const result = decideDisclosure(body.requestId, body.decision);
      return result.ok ? ownerReply(true, { decision: body.decision, receiptId: result.receiptId }) : ownerReply(false, { error: result.error });
    }
    if (request.path === "/web/mode") {
      if (request.method === "GET") return ownerReply(true, { mode: roomMode, modes: ROOM_MODES });
      if (request.method !== "POST" || typeof request.body !== "object" || request.body === null || Array.isArray(request.body)) return ownerReply(false, { error: "request body must be an object" });
      const body = request.body as { mode?: unknown };
      if (!ROOM_MODES.includes(body.mode as RoomMode)) return ownerReply(false, { error: `mode must be one of ${ROOM_MODES.join(", ")}` });
      roomMode = body.mode as RoomMode;
      if (options.modeFile) { try { mkdirSync(dirname(options.modeFile), { recursive: true }); writeFileSync(options.modeFile, roomMode + String.fromCharCode(10)); } catch { /* still applies for this run */ } }
      return ownerReply(true, { mode: roomMode });
    }
    if (request.path === "/web/shutdown") {
      if (request.method !== "POST") return ownerReply(false, { error: "shutdown requires POST" });
      scheduleShutdown();
      // The owner drain runs asynchronously.  A successful request means the
      // broker accepted the stop request, not that its listener/process has
      // already exited.  Reporting `stopped: true` here made callers race the
      // provider/session cleanup and made a still-live broker look gone.
      return ownerReply(true, { stopping: true, stopped: false });
    }
    if (!authority) return ownerReply(false, { error: "web authority is not configured" });
    if (request.method !== "POST" || typeof request.body !== "object" || request.body === null || Array.isArray(request.body)) return ownerReply(false, { error: "request body must be an object" });
    const body = request.body as Record<string, unknown>;
    const persist = (): boolean => { try { persistAuthority(); return true; } catch { return false; } };
    if (request.path === "/web/actions/approve" || request.path === "/web/actions/deny") {
      if (typeof body.id !== "string" || !body.id) return ownerReply(false, { error: "id is required" });
      const decision = request.path.endsWith("/approve") ? "approve" : "deny";
      if (!broker.decideApproval(body.id, decision)) return ownerReply(false, { error: "pending action was not found or has expired" });
      return ownerReply(true, { decision });
    }
    if (request.path === "/web/approve") {
      if (typeof body.id !== "string" || !body.id ||
          (body.actions !== undefined && (!Array.isArray(body.actions) || body.actions.some((item) => !["open", "read", "click", "type"].includes(String(item))))) ||
          (body.ttlMs !== undefined && (!Number.isSafeInteger(body.ttlMs) || (body.ttlMs as number) < 1)) ||
          (body.maxUses !== undefined && (!Number.isSafeInteger(body.maxUses) || (body.maxUses as number) < 1))) return ownerReply(false, { error: "invalid approval options" });
      const result = authority.approve(body.id, {
        ...(Array.isArray(body.actions) ? { actions: body.actions as WebAction[] } : {}),
        ...(typeof body.ttlMs === "number" ? { ttlMs: body.ttlMs } : {}),
        ...(typeof body.maxUses === "number" ? { maxUses: body.maxUses } : {}),
      });
      if (!persist()) return ownerReply(false, { error: "could not persist web authority state" });
      if (result.ok) return result;
      return ownerReply(false, { error: result.error });
    }
    if (request.path === "/web/deny" || request.path === "/web/revoke") {
      if (typeof body.id !== "string" || !body.id) return ownerReply(false, { error: "id is required" });
      const changed = request.path === "/web/deny" ? authority.deny(body.id) : authority.revoke(body.id);
      if (!changed) return ownerReply(false, { error: "request or grant not found" });
      if (!persist()) return ownerReply(false, { error: "could not persist web authority state" });
      return ownerReply(true);
    }
    const revoked = authority.revokeAll();
    if (!persist()) return ownerReply(false, { error: "could not persist web authority state" });
    return ownerReply(true, { revoked });
  };
  const agentStagePaths = new Set(["/web/stage/prepare", "/web/stage/launch", "/web/stage/close", "/web/stage/action", "/web/stage/prime-cursor"]);
  const ownerCursorPath = "/web/stage/prime-cursor-owner";
  const quickStagePath = (path: string): boolean => path === "/web/stage/prime-cursor" || path === ownerCursorPath;
  // Both transports share validation and the task service's identity/approval checks.
  // Owner mutations require the separate owner credential on both transports.
  const handleAgentStage = async (path: string, body: unknown) => {
    try {
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid stage request.");
      const value = body as Record<string, unknown>;
      if (path === ownerCursorPath) {
        if (Object.keys(value).some((key) => key !== "taskId") || typeof value.taskId !== "string" || !/^T[0-9]{1,12}$/.test(value.taskId)
          || !options.taskStages?.primeCursorForOwner) return { status: 503, body: { ok: false, error: "Task cursor presentation is unavailable on this broker." } };
        return { status: 200, body: { ok: true, result: await options.taskStages.primeCursorForOwner(value.taskId) } };
      }
      const extraFields = path.endsWith("/launch") ? ["appId", "operationId", "selectExisting", "windowTitle","manualLayout"] : path.endsWith("/action") ? ["action", "operationId", "expectedMutationRevision", "programDeadlineAt", "appWindowHandle"] : path.endsWith("/prepare") ? ["bindForeground"] : path.endsWith("/close") ? ["appWindowHandle"] : [];
      const fields = path.endsWith("/prime-cursor") ? ["token", "taskId"] : ["token", "taskId", "mode", ...extraFields];
      if (!agentStagePaths.has(path) || Object.keys(value).some((key) => !fields.includes(key))
        || typeof value.token !== "string" || value.token.length > 128
        || typeof value.taskId !== "string" || !/^T[0-9]{1,12}$/.test(value.taskId)
        || (path !== "/web/stage/prime-cursor" && value.mode !== undefined && value.mode !== "background" && value.mode !== "owner-preview")) throw new Error("Invalid stage request.");
      const mode = value.mode as "background" | "owner-preview" | undefined;
      if (path.endsWith("/prepare") && value.bindForeground !== undefined && typeof value.bindForeground !== "boolean") throw new Error("Invalid stage request.");
      const unavailable = () => ({ status: 503, body: { ok: false, error: "Task stage operations are unavailable on this broker." } });
      if (!options.taskStages) return unavailable();
      if (path.endsWith("/prime-cursor")) {
        if (!options.taskStages.primeCursor) return unavailable();
        return { status: 200, body: { ok: true, result: await options.taskStages.primeCursor(value.token, value.taskId) } };
      }
      if (path.endsWith("/prepare")) return { status: 200, body: { ok: true, stage: await options.taskStages.prepare(value.token, value.taskId, mode, { bindForeground: value.bindForeground === true }) } };
      if (value.operationId !== undefined && (typeof value.operationId !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(value.operationId))) throw new Error("Invalid stage request.");
      if (value.expectedMutationRevision !== undefined
        && (typeof value.expectedMutationRevision !== "number" || !Number.isSafeInteger(value.expectedMutationRevision) || value.expectedMutationRevision < 0)) {
        throw new Error("Invalid stage request.");
      }
      const kind = value.action && typeof value.action === "object" && !Array.isArray(value.action) ? (value.action as { kind?: unknown }).kind : undefined;
      const requiresReceipt = path.endsWith("/launch") || (path.endsWith("/action") && !["capture", "read_structure", "inspect_subtree", "read_value", "window_status", "stop"].includes(String(kind)));
      if (requiresReceipt && typeof value.operationId !== "string") return { status: 409, body: { ok: false,
        error: "This M9R MCP runtime does not send desktop-operation receipts. Update the M9R engine before sending desktop input; no action was dispatched." } };
      if (path.endsWith("/launch")) {
        if (!isStageAppReference(value.appId) || (value.selectExisting !== undefined && value.selectExisting !== true)) throw new Error("Invalid stage request.");
        if (value.windowTitle !== undefined && (typeof value.windowTitle !== "string" || !value.windowTitle.trim() || value.windowTitle.length > 256)) throw new Error("Invalid window title.");
        if (!options.taskStages.launch) return unavailable();
        return { status: 200, body: { ok: true, result: await options.taskStages.launch(value.token, value.taskId, value.appId, mode,
          value.operationId as string | undefined, value.manualLayout===true || value.selectExisting===true || typeof value.windowTitle==="string" ? {...(value.manualLayout===true?{manualLayout:true}:{}),...(typeof value.windowTitle==="string"?{selectExisting:true,windowTitle:value.windowTitle}:value.selectExisting===true?{selectExisting:true}:{})}:undefined) } };
      }
      if (value.appWindowHandle !== undefined && (typeof value.appWindowHandle !== "string" || !/^[a-f0-9-]{36}$/i.test(value.appWindowHandle))) {
        throw new Error("Invalid app-window handle.");
      }
      if (path.endsWith("/close")) {
        if (!options.taskStages.closeApp) return unavailable();
        return { status: 200, body: { ok: true, result: await options.taskStages.closeApp(value.token, value.taskId, mode, value.appWindowHandle as string | undefined) } };
      }
      if (!options.taskStages.act) return unavailable();
      if (value.programDeadlineAt !== undefined
        && (typeof value.programDeadlineAt !== "number" || !Number.isSafeInteger(value.programDeadlineAt)
          || value.programDeadlineAt < 0 || value.programDeadlineAt > Date.now() + 120_000)) {
        return { status: 400, body: { ok: false, error: "Invalid computer-use program deadline.", dispatchState: "not-dispatched" } };
      }
      return { status: 200, body: { ok: true, result: await options.taskStages.act(value.token, value.taskId, value.action, mode, value.operationId as string | undefined, value.expectedMutationRevision as number | undefined, value.programDeadlineAt as number | undefined, value.appWindowHandle as string | undefined) } };
    } catch (error) {
      const body = stageFailure(error, "Stage request failed.");
      return { status: body.driverError ? 502 : 403, body };
    }
  };
  const ownerServer = options.ownerPipePath ? await startOwnerPipe({
    path: options.ownerPipePath,
    subscribe: (request, send) => {
      if (request.method !== "GET" || request.path !== "/web/ui/state" || !isOwner(request.ownerKey) || !options.ui) return null;
      return options.ui.subscribeState((state) => send({ ok: true, state }));
    },
    requestTimeoutMs: (request) => request.method === "POST" && agentStagePaths.has(request.path) ? (quickStagePath(request.path) ? 5_000 : 70_000)
      : request.method === "POST" && request.path === "/web/mcp/eyes" ? 60_000
      : request.method === "POST" && request.path === "/web/mcp/store" ? 15_000
      : request.method === "POST" && request.path === ownerCursorPath ? 5_000
      : request.method === "POST" && request.path === "/web/provider-delivery" ? 70_000
      : request.method === "POST" && request.path.startsWith("/web/ui/") ? 15_000
      : 2_000,
    handle: (request) => {
      if(needsOwner(request.method,request.path) && !isOwner(request.ownerKey))return ownerReply(false,{error:"owner credential is required"});
      if(request.method==="GET")return ownerPipeReadPaths.has(request.path) || ["/web/mode","/web/protocol"].includes(request.path)
        ? handleOwnerRequest(request) : ownerReply(false,{error:"invalid read route"});
      if(request.method==="POST" && request.path===ownerCursorPath)return handleAgentStage(request.path,request.body).then(result=>result.body);
      if (request.method === "POST" && request.path === "/web/provider-delivery") {
        if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) return ownerReply(false, { error: "provider delivery body must be an object" });
        const body = request.body as Record<string, unknown>;
        if (Object.keys(body).length !== 1 || typeof body.taskId !== "string" || !/^T[0-9]{1,12}$/.test(body.taskId)) {
          return ownerReply(false, { error: "provider delivery requires one valid task id" });
        }
        if (!options.deliverOwnerTask) return ownerReply(false, { error: "resident provider-session delivery is unavailable" });
        return Promise.resolve(options.deliverOwnerTask(body.taskId)).then((result) => {
          if (!result || typeof result !== "object" || Array.isArray(result)) return ownerReply(false, { error: "resident provider-session owner returned an invalid result" });
          const value = result as Record<string, unknown>;
          return value.ok === true
            ? ownerReply(true, Object.fromEntries(Object.entries(value).filter(([key]) => key !== "ok")))
            : ownerReply(false, { error: typeof value.error === "string" ? value.error.slice(0, 500) : "resident provider-session owner refused delivery" });
        });
      }
      if (request.method === "POST" && ownerOnlyPaths.has(request.path)) {
        if (request.path === "/web/render-access" && renders) return ownerReply(true,{result:JSON.stringify({port,token:renders.token})});
        return handleOwnerRequest(request);
      }
      if (request.method === "POST" && request.path === "/web/mcp/eyes" && options.eyes) {
        const v=request.body as {token?:unknown;id?:unknown;request?:unknown};
        if(typeof v?.token!=="string"||typeof v.id!=="string")return ownerReply(false,{error:"Missing session or task"});
        const {token,id}=v;
        const eyes=options.eyes;
        return callMonitor.run(request.callId, request.path, v, () =>
          eyes(token,id,v.request).catch(e=>ownerReply(false,{error:String(e).slice(0,512)})));
      }
      if (request.method === "POST" && request.path === "/web/mcp/store") return callMonitor.run(request.callId, request.path, request.body, async () => {
        if (!options.agentMcpStore) return { status: 503, diagnosticCode: "store-unavailable", body: { ok: false, error: "Owner-brokered M9R task state writes are unavailable." } };
        const result = await applyAgentMcpStoreMutation(options.agentMcpStore, request.body, options.multiplayerRuntime, options.taskStages?.hasObservedWindow,
          (handle,overlay,sessionId)=>{
            if(!sessionId || !options.ui)return false;
            if(overlay.action!=="clear" && options.canPresent?.(handle,sessionId)===false)return false;
            const room=overlay.barrierId ? options.presentationRoom?.(handle,sessionId) : undefined;
            if(overlay.expectedParticipants && (!room || overlay.expectedParticipants.some(h=>!options.ui?.roster().includes(h))))return false;
            const color=overlay.action!=="clear" ? options.taskStages?.cursorColor?.({handle,sessionId}) : undefined;
            return options.ui.spatial(handle,overlay,sessionId,color,room);
          }, renders?.run,options.taskStages?.workspaceWindows);
        const body = request.body && typeof request.body === "object" ? request.body as Record<string, unknown> : undefined;
        if(result.body.ok && (body?.action==="board" || body?.action==="spatial"))result.body.board={...options.board?.() as object,...result.body.board as object};
        if (result.body.ok && result.body.created === true && typeof result.body.taskId === "string"
          && body?.action === "send" && typeof body.token === "string") {
          void Promise.resolve(options.onAgentTaskCreated?.(body.token, result.body.taskId)).catch(() => undefined);
        }
        return result;
      }).then(result => request.callId && result.status >= 400
        ? {...result.body, brokerStatus:result.status} : result.body);
      if (request.method === "POST" && agentStagePaths.has(request.path)) return callMonitor.run(request.callId, request.path, request.body,
        () => handleAgentStage(request.path, request.body).then((result) => result.body));
      return ownerReply(false, { error: "the local pipe only accepts read-only status and authenticated agent task-state operations" });
    },
  }) : null;

  const server = createServer(async (req, res) => {
    // This is process liveness only. Desktop capture/control is task-scoped and is
    // verified by an actual stage capture; do not imply that liveness proves it.
    if (req.method === "GET" && req.url === "/health") {
      const healthIdentity = options.runtimeIdentity ?? runtimeIdentityAtProcessStart;
      return reply(res, 200, {
        ok: true,
        broker: "alive",
        desktopStage: "not-probed",
        storeWorker: options.agentMcpStore?.workerStatus?.(),
        ...(options.mutationFence && { mutations: options.mutationFence.health() }),
        buildId: typeof __devBuildId==="string"?__devBuildId:healthIdentity.status === "verified" ? healthIdentity.buildId ?? null : null,
        ...(typeof __devBuildId==="string"?{brokerPid:process.pid}:{}),
        runtimeIdentity: healthIdentity,
      });
    }
    const requestUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (renders && requestUrl.pathname.startsWith("/render-stage/")) {
      try { await renders.handle(req,res,requestUrl); }
      catch (e) { if (!res.headersSent) res.writeHead(400); res.end(e instanceof Error ? e.message : "Render request failed"); }
      return;
    }
    if (requestUrl.pathname.startsWith("/web/")) {
      if (req.headers.origin !== undefined) return reply(res, 403, { ok: false, error: "browser-originated requests are refused" });
      const credential=req.headers["x-m9r-key"] as string|undefined;
      const owner=isOwner(credential);
      if (!owner && !sameSecret(credential,options.key)) return reply(res, 401, { ok: false, error: "missing or wrong key" });
      if(!owner && needsOwner(req.method??"",requestUrl.pathname))return reply(res,403,{ok:false,error:"owner credential is required"});
      if (req.method === "POST" && agentStagePaths.has(requestUrl.pathname)) {
        let body: unknown;
        try { body = JSON.parse(await readBody(req) || "null"); }
        catch (error) { return replyStageFailure(res, error, "Invalid stage JSON."); }
        const result = await callMonitor.run(req.headers[MCP_CALL_ID_HEADER], requestUrl.pathname, body,
          () => handleAgentStage(requestUrl.pathname, body));
        return reply(res, result.status, result.body);
      }
      // Owner mutations (work mode, approvals, commands) are reachable ONLY through the owner pipe. The x-m9r-key above is the
      // credential every agent MCP/hook process holds, so serving /web/ui/* POST over HTTP let an agent flip itself to Agents Free.
      // Added by 389325b2 (2026-12-01) for the pill; the pill (overlay main.rs pill_owner_action, runDesktopPillOwnerRequest) uses the
      // pipe, and scripts/owner-work-mode.test.ts pins the refusal.
      if (req.method === "POST" && requestUrl.pathname.startsWith("/web/ui/")) {
        return reply(res, 403, { ok: false, error: "desktop pill mutations are accepted only on the owner pipe" });
      }
      if (req.method === "GET" && requestUrl.pathname === "/web/status") {
        const nativeDesktopRoute = options.nativeDesktopRoute === true;
        return reply(res, 200, {
          ok: true,
          broker: "ready",
          browserTransport: nativeDesktopRoute ? "native-desktop" : "unavailable",
          browserReady: nativeDesktopRoute,
        });
      }
      if (req.method === "GET" && requestUrl.pathname === "/web/agents") {
        return reply(res, 200, { ok: true, agents: options.ui?.roster?.() ?? [] });
      }
      if (requestUrl.pathname === "/web/mode") {
        if (req.method === "GET") return reply(res, 200, { ok: true, mode: roomMode, modes: ROOM_MODES });
        if (req.method === "POST") {
          let body: { mode?: string } = {};
          try { body = JSON.parse(await readBody(req) || "{}") as { mode?: string }; } catch { return reply(res, 400, { ok: false, error: "request body must be JSON" }); }
          if (!ROOM_MODES.includes(body.mode as RoomMode)) return reply(res, 400, { ok: false, error: `mode must be one of ${ROOM_MODES.join(", ")}` });
          roomMode = body.mode as RoomMode;
          if (options.modeFile) { try { mkdirSync(dirname(options.modeFile), { recursive: true }); writeFileSync(options.modeFile, roomMode + String.fromCharCode(10)); } catch { /* still applies for this run */ } }
          return reply(res, 200, { ok: true, mode: roomMode });
        }
      }
      if (req.method === "POST" && requestUrl.pathname === "/web/shutdown") {
        // Keep the acknowledgement truthful: scheduleShutdown closes the
        // listener only after the owner has drained its resources.
        reply(res, 200, { ok: true, stopping: true, stopped: false });
        scheduleShutdown();
        return;
      }
      if (req.method === "GET" && requestUrl.pathname === "/web/feed") return reply(res, 200, broker.feedSnapshot());
      if (req.method === "GET" && requestUrl.pathname === "/web/multiplayer") {
        return reply(res, 200, options.multiplayerRuntime?.snapshot() ?? { roster: { runId: "unavailable", agents: [] }, a2a: [], tasks: [], run: { runId: "unavailable", stopped: false, canceledAgentIds: [], canceledBranchIds: [], actions: [] } });
      }
      if (req.method === "GET" && requestUrl.pathname === "/web/protocol") {
        return reply(res, 200, { protocol: "m9r-web/0", messages: protocolLedger.snapshot() });
      }
      if (req.method === "GET" && requestUrl.pathname === "/web/aware/members") {
        return reply(res, 200, { roomId: LOCAL_AWARE_ROOM_ID, members: protocolLedger.members(LOCAL_AWARE_ROOM_ID) });
      }
      if (req.method === "GET" && requestUrl.pathname === "/web/aware/disclosures") {
        return reply(res, 200, { roomId: LOCAL_AWARE_ROOM_ID, requests: protocolLedger.pendingDisclosures(LOCAL_AWARE_ROOM_ID) });
      }
      if (req.method === "POST" && requestUrl.pathname === "/web/aware/messages/authorize") {
        const bodyText = await readBody(req);
        if (bodyText === null) return reply(res, 413, { ok: false, error: "request too large" });
        let body: unknown;
        try { body = JSON.parse(bodyText) as unknown; }
        catch { return reply(res, 400, { ok: false, error: "invalid JSON" }); }
        if (typeof body !== "object" || body === null || Array.isArray(body)) return reply(res, 400, { ok: false, error: "request body must be an object" });
        const values = body as Record<string, unknown>;
        const sender = memberPrincipal({ agent: values.sender });
        const recipient = memberPrincipal({ agent: values.recipient });
        if (!sender || !recipient) return reply(res, 400, { ok: false, error: "sender and recipient must be valid room agent handles" });
        // AWARE membership enforcement remains disabled here as it is for the local task route.
        return reply(res, 200, { ok: true });
      }
      if (req.method === "POST" && requestUrl.pathname === "/web/protocol") {
        if (!ensureProtocolJournalDurable()) return reply(res, 503, { ok: false, error: "AWARE policy state is not durable; refusing protocol updates" });
        const bodyText = await readBody(req);
        if (bodyText === null) return reply(res, 413, { ok: false, error: "protocol message exceeds broker limit" });
        let frame: unknown;
        try { frame = JSON.parse(bodyText) as unknown; }
        catch { return reply(res, 400, { ok: false, error: "protocol message is not valid JSON" }); }
        const accepted = protocolLedger.accept(frame, { principalId: `owner:${ownerId}` });
        if (!accepted.ok) return reply(res, 400, { ok: false, error: accepted.error });
        if (!persistProtocolLedger()) return reply(res, 503, { ok: false, error: "could not persist AWARE policy state" });
        // The accepted frame is returned and retained in the local protocol feed for subscribers.
        return reply(res, 200, { ok: true, message: accepted.message });
      }
      if (req.method === "POST" && ["/web/aware/members/invite", "/web/aware/members/remove", "/web/aware/disclosures/decision"].includes(requestUrl.pathname)) {
        const bodyText = await readBody(req);
        if (bodyText === null) return reply(res, 413, { ok: false, error: "request too large" });
        let body: unknown;
        try { body = JSON.parse(bodyText) as unknown; }
        catch { return reply(res, 400, { ok: false, error: "invalid json object" }); }
        if (typeof body !== "object" || body === null || Array.isArray(body)) return reply(res, 400, { ok: false, error: "request body must be an object" });
        const ownerResult = await handleOwnerRequest({ path: requestUrl.pathname, method: "POST", body: body as Record<string, unknown> });
        const ok = ownerResult.ok === true;
        return reply(res, ok ? 200 : 400, ownerResult);
      }
      if (req.method === "POST" && requestUrl.pathname === "/web/message") {
        const bodyText = await readBody(req);
        if (bodyText === null) return reply(res, 413, { ok: false, error: "request too large" });
        let body: Record<string, unknown>;
        try {
          const parsed: unknown = JSON.parse(bodyText);
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("body must be an object");
          body = parsed as Record<string, unknown>;
        } catch {
          return reply(res, 400, { ok: false, error: "invalid json object" });
        }
        if (typeof body.agent !== "string" || body.agent.length > 80 || typeof body.provider !== "string" || body.provider.length > 80 ||
            typeof body.sessionId !== "string" || body.sessionId.length > 128 || typeof body.to !== "string" || body.to.length > 80 ||
            typeof body.messageId !== "string" || body.messageId.length > 128 || typeof body.text !== "string" || body.text.length > 4_000 ||
            (body.owner !== undefined && (typeof body.owner !== "string" || body.owner.length > 80))) {
          return reply(res, 400, { ok: false, error: "invalid message notice" });
        }
        const accepted = broker.notifyAgentMessage({
          agent: body.agent, provider: body.provider, sessionId: body.sessionId, to: body.to,
          messageId: body.messageId, text: body.text, ...(typeof body.owner === "string" ? { owner: body.owner } : {}),
        });
        // Agent-to-agent traffic for the pill's thread; display only, it can never become a human-typed message.
        if (body.owner === undefined) options.ui?.onActivity({ kind: "message", agent: body.agent, provider: body.provider, sessionId: body.sessionId, to: body.to, text: body.text });
        return reply(res, 200, { ok: true, displayed: accepted });
      }
      if (req.method === "POST" && requestUrl.pathname === "/web/agent-done") {
        const bodyText = await readBody(req);
        if (bodyText === null) return reply(res, 413, { ok: false, error: "request too large" });
        let body: Record<string, unknown>;
        try {
          const parsed: unknown = JSON.parse(bodyText);
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("body must be an object");
          body = parsed as Record<string, unknown>;
        } catch {
          return reply(res, 400, { ok: false, error: "invalid json object" });
        }
        if (typeof body.agent !== "string" || body.agent.length > 80 || typeof body.provider !== "string" || body.provider.length > 80 ||
            typeof body.sessionId !== "string" || body.sessionId.length === 0 || body.sessionId.length > 128) {
          return reply(res, 400, { ok: false, error: "invalid agent-done notice" });
        }
        const marked = await broker.markAgentDone(body.agent, body.provider, body.sessionId);
        return reply(res, 200, { ok: true, marked });
      }
      if (!authority) return reply(res, 503, { ok: false, error: "web authority is not configured" });

      if (req.method === "GET" && requestUrl.pathname === "/web/pending") return reply(res, 200, { requests: authority.pendingRequests() });
      if (req.method === "GET" && requestUrl.pathname === "/web/grants") return reply(res, 200, { grants: authority.grants() });
      if (req.method === "GET" && requestUrl.pathname === "/web/actions/pending") return reply(res, 200, { actions: broker.pendingApprovals() });
        if (req.method === "GET" && requestUrl.pathname === "/web/audit") {
        const entries = authority.audit();
        const anchor = authority.auditAnchor();
        return reply(res, 200, requestUrl.searchParams.get("verify") === "1" ? { entries, anchor, verification: verifyAudit(entries, anchor) } : { entries, anchor });
      }
      if (req.method !== "POST" || !["/web/approve", "/web/deny", "/web/revoke", "/web/revoke-all", "/web/actions/approve", "/web/actions/deny"].includes(requestUrl.pathname)) {
        return reply(res, 404, { ok: false, error: "not found" });
      }
      const bodyText = await readBody(req);
      if (bodyText === null) return reply(res, 413, { ok: false, error: "request too large" });
      let body: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(bodyText);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("body must be an object");
        body = parsed as Record<string, unknown>;
      } catch {
        return reply(res, 400, { ok: false, error: "invalid json object" });
      }
      const persist = (): boolean => {
        try {
          persistAuthority();
          return true;
        } catch {
          reply(res, 500, { ok: false, error: "could not persist web authority state" });
          return false;
        }
      };
      if (requestUrl.pathname === "/web/actions/approve" || requestUrl.pathname === "/web/actions/deny") {
        if (typeof body.id !== "string" || !body.id) return reply(res, 400, { ok: false, error: "id is required" });
        const decision = requestUrl.pathname.endsWith("/approve") ? "approve" : "deny";
        if (!broker.decideApproval(body.id, decision)) return reply(res, 404, { ok: false, error: "pending action was not found or has expired" });
        return reply(res, 200, { ok: true, decision });
      }
      if (requestUrl.pathname === "/web/approve") {
        if (typeof body.id !== "string" || !body.id ||
            (body.actions !== undefined && (!Array.isArray(body.actions) || body.actions.some((item) => !["open", "read", "click", "type"].includes(String(item))))) ||
            (body.ttlMs !== undefined && (!Number.isSafeInteger(body.ttlMs) || (body.ttlMs as number) < 1)) ||
            (body.maxUses !== undefined && (!Number.isSafeInteger(body.maxUses) || (body.maxUses as number) < 1))) {
          return reply(res, 400, { ok: false, error: "invalid approval options" });
        }
        const result = authority.approve(body.id, {
          ...(Array.isArray(body.actions) ? { actions: body.actions as WebAction[] } : {}),
          ...(typeof body.ttlMs === "number" ? { ttlMs: body.ttlMs } : {}),
          ...(typeof body.maxUses === "number" ? { maxUses: body.maxUses } : {}),
        });
        if (!persist()) return;
        return result.ok ? reply(res, 200, result) : reply(res, 404, { ok: false, error: result.error });
      }
      if (requestUrl.pathname === "/web/deny" || requestUrl.pathname === "/web/revoke") {
        if (typeof body.id !== "string" || !body.id) return reply(res, 400, { ok: false, error: "id is required" });
        const changed = requestUrl.pathname === "/web/deny" ? authority.deny(body.id) : authority.revoke(body.id);
        if (!changed) return reply(res, 404, { ok: false, error: "request or grant not found" });
        if (!persist()) return;
        return reply(res, 200, { ok: true });
      }
      const revoked = authority.revokeAll();
      if (!persist()) return;
      return reply(res, 200, { ok: true, revoked });
    }
    // These legacy command routes once waited for a browser extension. Return
    // an explicit migration hint so stale clients cannot silently wait or
    // mistake the 404 for a transient broker failure.
    if (requestUrl.pathname === "/cmd" || requestUrl.pathname === "/batch") {
      return reply(res, 410, { ok: false, error: "The browser-extension command route is retired; use m9r_computer_program instead." });
    }
    return reply(res, 404, { ok: false, error: "not found" });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? DEFAULT_BROKER_PORT, host, () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : options.port ?? DEFAULT_BROKER_PORT;
  callMonitor.start();

  let closePromise: Promise<void> | null = null;
  const close = () => {
    if (closePromise) return closePromise;
    closePromise = new Promise<void>((resolve) => {
      const ownerClosed = ownerServer
        ? new Promise<void>((done) => ownerServer.close(() => done()))
        : Promise.resolve();
      const httpClosed = new Promise<void>((done) => server.close(() => done()));
      void Promise.allSettled([ownerClosed, httpClosed]).then(() => { callMonitor.stop(); resolve(); });
      ownerServer?.closeClients();
      server.closeAllConnections();
    });
    return closePromise;
  };
  closeServer = close;
  return { port, close, requestStageApproval: (request) => broker.requestStageApproval(request) };
}
