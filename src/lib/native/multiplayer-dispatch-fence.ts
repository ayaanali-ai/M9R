import { createHash } from "node:crypto";
import type { ComputerUseCapability, ComputerUseTarget } from "./computer-use-contract";
import {
  type LocalStore,
  MutationReceiptCapacityError,
  type MutationReceiptRecord,
  type MutationReceiptStatus,
} from "./local-store";
import {
  createMultiplayerMutationScheduler,
  type MutationRejectionCode,
  type MutationRetryAction,
  type MultiplayerMutationScheduler,
} from "./multiplayer-mutation-scheduler";
import type { MultiplayerOperation } from "./multiplayer-contract";
import {
  createTargetIdentityRegistry,
  type MultiplayerTargetBinding,
  type TargetIdentityRegistry,
} from "./multiplayer-target-identity";

/**
 * Broker-owned mutation fence for the real production dispatch paths.
 *
 * The pure `multiplayer-mutation-scheduler` is intentionally process-local. The
 * owner broker is the one process that actually dispatches browser and desktop
 * input, so this module constructs exactly one scheduler there and shares it
 * between the browser broker and the desktop stage service. Provider MCP child
 * processes never own a fence; they carry a stable operation ID and observed
 * target revision to the owner.
 *
 * A transaction is deliberately short: acquire a lease, perform exactly one
 * bounded action, read the outcome back, then commit or abort. A terminal
 * receipt is durable in the shared local store so an owner-broker restart does
 * not forget which surface epoch it already committed.
 */

export type MutationFenceTargetKind = "browser-tab" | "desktop-window" | "desktop";

export interface MutationFenceTarget {
  readonly kind: MutationFenceTargetKind;
  /** Fence-owned surface identity. Stable across agents observing the same target. */
  readonly surfaceId: string;
  /** Opaque target identity used only for the target-identity registry. */
  readonly targetId: string;
  /** Provider-observed target revision string. Never used as the fence epoch. */
  readonly revision: string;
  /** Stable identity key persisted with the receipt, without a revision. */
  readonly targetKey: string;
  /** Optional semantic region inside the surface. Independent regions may run concurrently. */
  readonly regionId?: string;
  readonly browserInstanceId?: string;
  readonly tabId?: string;
  readonly windowRef?: string;
  readonly processId?: number;
}

export interface MutationFenceBeginInput {
  /** Authenticated provider handle. */
  readonly agent: string;
  readonly provider: string;
  readonly sessionId: string;
  /** Stable per-action identity supplied by the provider-facing computer-use tool. */
  readonly operationId: string;
  readonly target: MutationFenceTarget;
  /** Last fence epoch the caller observed. Omit only for a first observation. */
  readonly expectedMutationRevision?: number;
  /** Independent semantic-region epoch, when this is a region-scoped mutation. */
  readonly expectedRegionRevision?: number;
}

export type MutationFenceRejectionCode =
  | MutationRejectionCode
  | "already-terminal"
  | "already-claimed"
  | "surface-unresolved"
  | "receipt-store-unavailable"
  | "invalid-agent";

export interface MutationFenceReadback {
  readonly operationId: string;
  readonly surfaceId: string;
  readonly status: MutationReceiptStatus;
  readonly surfaceRevision: number;
  readonly targetRevision?: string;
  readonly detail?: string;
  /** False when the terminal state reached the in-memory fence but not the durable store. */
  readonly durable: boolean;
}

export interface MutationFenceOutcome {
  readonly status: "applied" | "refused" | "uncertain";
  readonly detail?: string;
}

export interface MutationFenceTransaction {
  readonly operationId: string;
  readonly surfaceId: string;
  readonly surfaceRevision: number;
  commit(outcome: MutationFenceOutcome): Promise<MutationFenceReadback>;
  abort(reason: string, outcome?: MutationFenceOutcome): Promise<MutationFenceReadback>;
  /** Release a transaction that provably never dispatched, so its operation ID may be retried. */
  release(reason: string): Promise<boolean>;
}

export type MutationFenceBeginResult =
  | { readonly ok: true; readonly duplicate: false; readonly transaction: MutationFenceTransaction; readonly surfaceRevision: number }
  | { readonly ok: true; readonly duplicate: true; readonly receipt: MutationFenceReadback }
  | {
      readonly ok: false;
      readonly code: MutationFenceRejectionCode;
      readonly error: string;
      readonly retry: MutationRetryAction;
      readonly surfaceRevision?: number;
    };

export interface MultiplayerDispatchFence {
  begin(input: MutationFenceBeginInput): Promise<MutationFenceBeginResult>;
  /** Current durable fence epoch for a surface. */
  surfaceRevision(surfaceId: string): number;
  regionRevision(surfaceId: string, regionId: string): number;
  /** Reconcile a prior uncertain dispatch after a fresh, successful observation. */
  observeSurface(surfaceId: string): Promise<number>;
  /** Snapshot recovery candidates before a desktop read. Invoke the returned function only after a successful read. */
  beginDesktopObservation(target: MutationFenceTarget,
    isWindowIdentityGone?: (identity: DesktopWindowIdentity) => Promise<boolean>): () => Promise<number>;
  /** Current epoch for the broker's canonical browser tab identity. */
  browserSurfaceRevision(ownerId: string | undefined, tab: string): number;
  snapshot(): { readonly activeSurfaceRevisions: Readonly<Record<string, number>> };
}

export interface MultiplayerDispatchFenceOptions {
  readonly store: Pick<LocalStore,
    "recordMutationReceipt" | "inspectMutationReceipt" | "removeMutationReceipt" | "listMutationReceipts"
    | "claimMutationReceipt" | "reconcileMutationSurface" | "listArchivedMutationSurfaceRevisions">;
  /** One owner broker is one run for fencing purposes; the roster is learned dynamically. */
  readonly runId?: string;
  readonly now?: () => number;
  readonly leaseTtlMs?: number;
  readonly targetRegistry?: TargetIdentityRegistry;
}

const MAX_IDENTIFIER = 128;

function safeId(prefix: string, value: string): string {
  return `${prefix}-${createHash("sha256").update(value).digest("hex").slice(0, 32)}`;
}

function normalizeAgent(value: string): string {
  return value.replace(/^@+/, "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 160);
}

function validIdentifier(value: string): boolean {
  return value.length > 0 && value.length <= MAX_IDENTIFIER && /^[A-Za-z0-9][A-Za-z0-9._:%-]*$/.test(value);
}

function regionScopeKey(surfaceId: string, regionId: string): string {
  return `region:${surfaceId}:${regionId}`;
}
interface DesktopWindowIdentity { pid: number; windowId: string; processGeneration?: string }
interface MutationScope { surfaceId: string; regionId?: string; desktop?: "physical" | "window"; window?: DesktopWindowIdentity }
function mutationScopeKey(scope: MutationScope): string {
  return scope.regionId ? regionScopeKey(scope.surfaceId, scope.regionId) : `surface:${scope.surfaceId}`;
}
function receiptScope(receipt: Pick<MutationReceiptRecord, "surfaceId" | "targetKey">): MutationScope {
  const regionId = receipt.targetKey.match(/\|region=([A-Za-z0-9._:%-]{1,128})$/)?.[1];
  const identity = receipt.targetKey.match(/^desktop-window\|pid=([1-9]\d{0,9})\|window=(0[xX][\da-fA-F]{1,16}|\d{1,20})(?:\|generation=([\da-fA-F]{16}))?(?:\|region=[A-Za-z0-9._:%-]{1,128})?$/);
  return { surfaceId: receipt.surfaceId, ...(regionId ? { regionId } : {}),
    ...(receipt.targetKey.startsWith("desktop|physical") ? { desktop: "physical" as const }
      : receipt.targetKey.startsWith("desktop-window|") ? { desktop: "window" as const } : {}),
    ...(identity ? { window: { pid: Number(identity[1]), windowId: identity[2], processGeneration: identity[3] } } : {}) };
}
function scopesConflict(left: MutationScope, right: MutationScope): boolean {
  if (left.surfaceId === right.surfaceId) return !left.regionId || !right.regionId || left.regionId === right.regionId;
  return (left.desktop === "physical" && right.desktop === "window") || (left.desktop === "window" && right.desktop === "physical");
}

/**
 * The broker's tab name is the canonical browser target inside the one owner
 * broker that actually dispatches input. It is explicit (never "the focused
 * tab"), and every agent targeting that tab derives the same surface ID.
 */
export function browserMutationTarget(input: {
  ownerId?: string;
  tab: string;
  revision?: string;
  regionId?: string;
}): MutationFenceTarget {
  const owner = input.ownerId?.trim() || "local-machine";
  const tabKey = `${owner}\u0000${input.tab}`;
  const browserInstanceId = safeId("browser", owner);
  const tabId = safeId("tab", tabKey);
  const regionId = input.regionId?.trim().slice(0, 128) || undefined;
  const surfaceKey = `browser-tab|instance=${browserInstanceId}|tab=${tabId}`;
  const targetKey = `${surfaceKey}${regionId ? `|region=${regionId}` : ""}`;
  return {
    kind: "browser-tab",
    surfaceId: safeId("surface", surfaceKey),
    targetId: safeId("target", targetKey),
    revision: input.revision?.trim().slice(0, 128) || "broker-observed",
    targetKey,
    ...(regionId ? { regionId } : {}),
    browserInstanceId,
    tabId,
  };
}

/** One exact observed app window, keyed by the stage registry's verified PID/HWND pair. */
export function desktopWindowMutationTarget(input: {
  pid: number;
  windowId: string;
  revision?: string;
  processGeneration?: string;
  regionId?: string;
}): MutationFenceTarget {
  const surfaceKey = `desktop-window|pid=${input.pid}|window=${input.windowId}${input.processGeneration ? `|generation=${input.processGeneration}` : ""}`;
  const regionId = input.regionId?.trim();
  if (regionId !== undefined && !validIdentifier(regionId)) throw new Error("Invalid desktop control-region identity.");
  const targetKey = `${surfaceKey}${regionId ? `|region=${regionId}` : ""}`;
  return {
    kind: "desktop-window",
    surfaceId: safeId("surface", surfaceKey),
    targetId: safeId("target", targetKey),
    revision: input.revision?.trim().slice(0, 128) || "stage-observed",
    targetKey,
    ...(regionId ? { regionId } : {}),
    windowRef: safeId("window", surfaceKey),
    processId: input.pid,
  };
}

/** The physical desktop is one shared surface; separate windows use their own key. */
export function desktopMutationTarget(input: { revision?: string } = {}): MutationFenceTarget {
  const targetKey = "desktop|physical";
  return {
    kind: "desktop",
    surfaceId: safeId("surface", targetKey),
    targetId: safeId("target", targetKey),
    revision: input.revision?.trim().slice(0, 128) || "stage-observed",
    targetKey,
  };
}

function targetForBinding(target: MutationFenceTarget, now: number): ComputerUseTarget {
  const common = {
    targetId: target.targetId,
    revision: target.revision,
    observedAt: now,
    capabilities: [] as ComputerUseCapability[],
  };
  switch (target.kind) {
    case "browser-tab":
      return { ...common, kind: "browser-tab", browserInstanceId: target.browserInstanceId!, tabId: target.tabId! };
    case "desktop-window":
      return { ...common, kind: "desktop-window", windowRef: target.windowRef!, ...(target.processId ? { processId: target.processId } : {}) };
    case "desktop":
      return { ...common, kind: "desktop" };
  }
}

function refusal(
  code: MutationFenceRejectionCode,
  error: string,
  retry: MutationRetryAction,
  surfaceRevision?: number,
): MutationFenceBeginResult {
  return {
    ok: false,
    code,
    error: error.slice(0, 240),
    retry,
    ...(surfaceRevision === undefined ? {} : { surfaceRevision }),
  };
}

function readback(input: {
  operationId: string;
  surfaceId: string;
  status: MutationReceiptStatus;
  surfaceRevision: number;
  targetRevision?: string;
  detail?: string;
  durable: boolean;
}): MutationFenceReadback {
  return {
    operationId: input.operationId,
    surfaceId: input.surfaceId,
    status: input.status,
    surfaceRevision: input.surfaceRevision,
    ...(input.targetRevision === undefined ? {} : { targetRevision: input.targetRevision }),
    ...(input.detail === undefined ? {} : { detail: input.detail.slice(0, 240) }),
    durable: input.durable,
  };
}

export function createMultiplayerDispatchFence(options: MultiplayerDispatchFenceOptions): MultiplayerDispatchFence {
  const store = options.store;
  const now = options.now ?? Date.now;
  const runId = options.runId?.trim() || "m9r-owner";
  if (!validIdentifier(runId)) throw new Error("The multiplayer dispatch fence run ID is invalid.");
  const leaseTtlMs = options.leaseTtlMs ?? 60_000;

  // Restore committed epochs before accepting any new lease. A store read failure
  // is fail-closed: the broker refuses mutations rather than silently resetting
  // every surface to epoch zero.
  let storeError: string | undefined;
  let prior: MutationReceiptRecord[] = [];
  let archivedRevisions: Readonly<Record<string, number>> = {};
  try {
    archivedRevisions = store.listArchivedMutationSurfaceRevisions();
    prior = store.listMutationReceipts();
  } catch (error) {
    storeError = error instanceof Error ? error.message : "The multiplayer mutation receipt store could not be read.";
  }
  const initialSurfaceRevisions: Record<string, number> = { ...archivedRevisions };
  const unresolvedScopes = new Map<string, MutationScope>();
  for (const receipt of prior) {
    if (receipt.status === "claimed" || receipt.status === "uncertain") {
      const scope = receiptScope(receipt); unresolvedScopes.set(mutationScopeKey(scope), scope);
    }
    if (!Number.isSafeInteger(receipt.surfaceRevision) || receipt.surfaceRevision < 0) continue;
    const archivedRevision = Object.hasOwn(initialSurfaceRevisions, receipt.surfaceId) ? initialSurfaceRevisions[receipt.surfaceId] : 0;
    initialSurfaceRevisions[receipt.surfaceId] = Math.max(archivedRevision, receipt.surfaceRevision);
  }
  const inFlightScopeByOperation = new Map<string, MutationScope>();
  // A lease expiring (heartbeat renew failure) marks a surface uncertain without releasing its
  // in-flight guard, deliberately: the underlying OS dispatch call that the lease was tracking
  // may still be running and could still land after the lease window closes, so a second action
  // must not race it. Desktop recovery waits until the local dispatch has settled.
  // The browser path retains its existing grace period before observation recovery.
  const staleInFlightTimeoutMs = leaseTtlMs * 5;
  const inFlightUncertainSince = new Map<string, number>();
  const reconcilingSurfaces = new Set<string>();
  let nextWindowProbe = 0;
  const hasUnresolvedSurface = (surfaceId: string) => [...unresolvedScopes.values()].some((scope) => scope.surfaceId === surfaceId);
  const hasInFlightSurface = (surfaceId: string) => [...inFlightScopeByOperation.values()].some((scope) => scope.surfaceId === surfaceId);
  const clearUnresolvedSurface = (surfaceId: string) => {
    for (const [key, scope] of unresolvedScopes) if (scope.surfaceId === surfaceId) {
      unresolvedScopes.delete(key); inFlightUncertainSince.delete(key);
    }
  };

  const targetRegistry = options.targetRegistry ?? createTargetIdentityRegistry();
  const scheduler: MultiplayerMutationScheduler = createMultiplayerMutationScheduler(
    {
      runId,
      agents: [{ agentId: "bootstrap", branchId: "bootstrap", provider: "m9r-owner" }],
    },
    {
      now,
      leaseTtlMs,
      initialSurfaceRevisions,
      targetRegistry,
    },
  );

  function currentRevision(surfaceId: string): number {
    return scheduler.snapshot().surfaceRevisions[surfaceId] ?? 0;
  }

  function recoverReceiptStore(): boolean {
    if (!storeError) return true;
    if (inFlightScopeByOperation.size || reconcilingSurfaces.size) return false;
    try {
      for (const [surfaceId, revision] of Object.entries(store.listArchivedMutationSurfaceRevisions())) {
        scheduler.restoreSurfaceRevision(surfaceId, revision);
      }
      const receipts = store.listMutationReceipts();
      for (const receipt of receipts) {
        scheduler.restoreSurfaceRevision(receipt.surfaceId, receipt.surfaceRevision);
        if (receipt.status === "claimed" || receipt.status === "uncertain") {
          const scope = receiptScope(receipt);
          unresolvedScopes.set(mutationScopeKey(scope), scope);
        }
      }
      storeError = undefined;
      return true;
    } catch {
      return false;
    }
  }

  async function persist(input: {
    branchId: string;
    agentId: string;
    handle: string;
    provider: string;
    operationId: string;
    surfaceId: string;
    targetKey: string;
    status: MutationReceiptStatus;
    surfaceRevision: number;
    targetRevision?: string;
    detail?: string;
  }): Promise<boolean> {
    if (storeError) return false;
    try {
      const record = await store.recordMutationReceipt({
        runId,
        branchId: input.branchId,
        agentId: input.agentId,
        handle: input.handle,
        provider: input.provider,
        operationId: input.operationId,
        surfaceId: input.surfaceId,
        targetKey: input.targetKey,
        status: input.status,
        surfaceRevision: input.surfaceRevision,
        ...(input.targetRevision === undefined ? {} : { targetRevision: input.targetRevision }),
        ...(input.detail === undefined ? {} : { detail: input.detail.slice(0, 240) }),
      });
      if (record.status !== input.status) {
        storeError = `The durable mutation receipt stayed ${record.status} instead of recording ${input.status}.`;
        return false;
      }
      return true;
    } catch (error) {
      storeError = error instanceof Error ? error.message : "The multiplayer mutation receipt could not be persisted.";
      return false;
    }
  }

  async function reconcileObservedSurface(surfaceId: string, evidence?: "window-identity-gone"): Promise<number> {
    const current = currentRevision(surfaceId);
    if (storeError || reconcilingSurfaces.has(surfaceId)) return current;
    reconcilingSurfaces.add(surfaceId);
    try {
      const next = scheduler.advanceSurfaceRevision(surfaceId);
      if (next === undefined) return current;
      if (evidence) await store.reconcileMutationSurface(surfaceId, next, evidence);
      else await store.reconcileMutationSurface(surfaceId, next);
      clearUnresolvedSurface(surfaceId);
      return next;
    } catch (error) {
      storeError = error instanceof Error ? error.message : "The mutation receipt could not be reconciled.";
      return current;
    } finally {
      reconcilingSurfaces.delete(surfaceId);
    }
  }

  return {
    async begin(input) {
      if (!recoverReceiptStore()) {
        return refusal("receipt-store-unavailable",
          `The owner broker cannot read its durable mutation receipts; no input was sent. ${storeError}`.slice(0, 240), "inspect-receipt");
      }
      if (!validIdentifier(input.operationId) || !input.target.surfaceId.trim() || !input.sessionId.trim()) {
        return refusal("invalid", "The mutation operation identity is invalid.", "never");
      }
      const handle = normalizeAgent(input.agent);
      if (!handle) return refusal("invalid-agent", "The mutation request has no authenticated agent handle.", "never");
      const agentId = safeId("agent", `${handle}\u0000${input.sessionId}`);
      const branchId = safeId("branch", input.sessionId);
      try {
        scheduler.registerAgent({ agentId, branchId, provider: input.provider.slice(0, 160) || "unknown", handle });
      } catch (error) {
        return refusal("invalid-agent", error instanceof Error ? error.message : "The mutation agent could not be registered.", "never");
      }

      const surfaceId = input.target.surfaceId;
      const scope = receiptScope({ surfaceId, targetKey: input.target.targetKey });
      const scopeKey = mutationScopeKey(scope);
      const surfaceRevision = currentRevision(surfaceId);
      const unresolved = [...unresolvedScopes.values()].find((candidate) => scopesConflict(candidate, scope));
      if (unresolved) {
        const recovery = unresolved.desktop === "physical" ? "Capture the shared desktop and inspect its current state."
          : unresolved.desktop === "window" ? "Capture the original app window. If it closed, capture the shared desktop to verify its identity is gone."
            : "Observe the target and inspect its current state before another action.";
        return refusal("surface-unresolved", `A prior action has an unresolved outcome. ${recovery}`, "refresh-target", surfaceRevision);
      }
      if ([...inFlightScopeByOperation.values()].some((candidate) => candidate.surfaceId !== surfaceId && scopesConflict(candidate, scope))) {
        return refusal("lease-unavailable", "An active input may overlap this target through the shared desktop. Wait for its receipt and refresh before retrying.", "refresh-target", surfaceRevision);
      }
      const receiptKey = { runId, branchId, agentId, surfaceId, operationId: input.operationId };
      let priorReceipt: MutationReceiptRecord | undefined;
      try {
        priorReceipt = store.inspectMutationReceipt(receiptKey);
      } catch (error) {
        storeError = error instanceof Error ? error.message : "The multiplayer mutation receipt could not be read.";
        return refusal("receipt-store-unavailable", "The owner broker cannot verify the action receipt; no input was sent.", "inspect-receipt", surfaceRevision);
      }
      if (priorReceipt) {
        if (priorReceipt.status === "claimed" || priorReceipt.status === "uncertain") {
          unresolvedScopes.set(scopeKey, scope);
          return refusal("already-claimed", "This operation already has an unresolved receipt. Do not replay it; refresh the target and inspect the result first.", "refresh-target", surfaceRevision);
        }
        return refusal("already-terminal", `This operation already has a ${priorReceipt.status} receipt and cannot be replayed.`, "inspect-receipt", surfaceRevision);
      }
      const expected = input.expectedMutationRevision ?? surfaceRevision;
      if (!Number.isSafeInteger(expected) || expected < 0) {
        return refusal("invalid", "The expected mutation revision must be a nonnegative integer.", "never", surfaceRevision);
      }
      const schedulerOperationId = safeId("mut", `${agentId}\u0000${surfaceId}\u0000${input.operationId}`);
      const target = targetForBinding(input.target, now());
      const binding: MultiplayerTargetBinding = { runId, branchId, agentId, surfaceId, target };
      const regionId = input.target.regionId;
      const expectedRegionRevision = regionId === undefined
        ? undefined
        : (input.expectedRegionRevision ?? scheduler.snapshot().regionRevisions[regionScopeKey(surfaceId, regionId)] ?? 0);
      const operation: MultiplayerOperation = {
        runId,
        branchId,
        agentId,
        operationId: schedulerOperationId,
        surfaceId,
        ...(regionId === undefined ? {} : { regionId }),
        revision: expected,
        kind: "mutate",
        createdAt: now(),
      };

      let begun;
      try {
        begun = scheduler.begin({
          operation,
          targetBinding: binding,
          expectedSurfaceRevision: expected,
          ...(regionId === undefined
            ? { expectedSurfaceMutationRevision: scheduler.snapshot().surfaceMutationRevisions[surfaceId] ?? 0 }
            : { expectedRegionRevision }),
        });
      } catch (error) {
        return refusal("invalid", error instanceof Error ? error.message : "The mutation fence refused the operation.", "never", surfaceRevision);
      }

      if (!begun.ok) {
        const code: MutationFenceRejectionCode = begun.code === "already-terminal" ? "already-terminal" : begun.code;
        return refusal(code, begun.error, begun.retry.action, surfaceRevision);
      }
      if (begun.duplicate) {
        const receipt = begun.receipt;
        return {
          ok: true,
          duplicate: true,
          receipt: readback({
            operationId: input.operationId,
            surfaceId,
            status: receipt.status,
            surfaceRevision: receipt.resultingSurfaceRevision ?? receipt.baseSurfaceRevision ?? surfaceRevision,
            targetRevision: input.target.revision,
            ...(receipt.detail === undefined ? {} : { detail: receipt.detail }),
            durable: true,
          }),
        };
      }

      inFlightScopeByOperation.set(schedulerOperationId, scope);
      let durableClaim;
      try {
        durableClaim = await store.claimMutationReceipt({
          runId, branchId, agentId, handle, provider: input.provider,
          operationId: input.operationId, surfaceId, targetKey: input.target.targetKey,
          surfaceRevision, targetRevision: input.target.revision,
        });
      } catch (error) {
        inFlightScopeByOperation.delete(schedulerOperationId);
        scheduler.release(schedulerOperationId);
        targetRegistry.forget(binding);
        if (error instanceof MutationReceiptCapacityError) {
          return refusal("receipt-store-unavailable", error.message, "inspect-receipt", surfaceRevision);
        }
        storeError = error instanceof Error ? error.message : "The multiplayer mutation receipt could not be persisted.";
        return refusal("receipt-store-unavailable", "The owner broker could not reserve the action receipt; no input was sent.", "inspect-receipt", surfaceRevision);
      }
      if (!durableClaim.claimed) {
        inFlightScopeByOperation.delete(schedulerOperationId);
        scheduler.release(schedulerOperationId);
        targetRegistry.forget(binding);
        if (durableClaim.reason === "operation-archived") {
          return refusal("already-terminal", "This action's receipt was archived. The action cannot be replayed.", "inspect-receipt", surfaceRevision);
        }
        const unresolved = durableClaim.record.status === "claimed" || durableClaim.record.status === "uncertain";
        if (unresolved) { const priorScope = receiptScope(durableClaim.record); unresolvedScopes.set(mutationScopeKey(priorScope), priorScope); }
        return refusal(unresolved
          ? durableClaim.reason === "operation-exists" ? "already-claimed" : "surface-unresolved"
          : "already-terminal",
        unresolved ? "Another broker operation has an unresolved receipt for this surface. Refresh and inspect before trying another action."
          : `This operation already has a ${durableClaim.record.status} receipt and cannot be replayed.`,
        unresolved ? "refresh-target" : "inspect-receipt", surfaceRevision);
      }

      let terminal: MutationFenceReadback | undefined;
      let uncertainPersistence: Promise<MutationFenceReadback> | undefined;
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      const clearHeartbeat = (): void => { if (heartbeat) clearInterval(heartbeat); heartbeat = undefined; };
      const releaseInFlight = (): void => { inFlightScopeByOperation.delete(schedulerOperationId); inFlightUncertainSince.delete(scopeKey); };
      const finish = (result: MutationFenceReadback): MutationFenceReadback => {
        terminal = result;
        clearHeartbeat();
        targetRegistry.forget(binding);
        return result;
      };
      const markUncertain = async (reason: string, dispatchFinished: boolean): Promise<MutationFenceReadback> => {
        if (terminal) {
          if (dispatchFinished) releaseInFlight();
          return terminal;
        }
        uncertainPersistence ??= (async () => {
          const stopped = scheduler.abort(schedulerOperationId, reason);
          targetRegistry.release(schedulerOperationId);
          unresolvedScopes.set(scopeKey, scope);
          if (!dispatchFinished) inFlightUncertainSince.set(scopeKey, now());
          const revision = stopped.receipt?.resultingSurfaceRevision ?? stopped.receipt?.baseSurfaceRevision ?? surfaceRevision;
          const detail = reason.slice(0, 240);
          const durable = await persist({
            branchId, agentId, handle, provider: input.provider, operationId: input.operationId,
            surfaceId, targetKey: input.target.targetKey, status: "uncertain", surfaceRevision: revision,
            targetRevision: input.target.revision, detail,
          });
          return finish(readback({
            operationId: input.operationId, surfaceId, status: "uncertain", surfaceRevision: revision,
            targetRevision: input.target.revision, detail, durable,
          }));
        })();
        const result = await uncertainPersistence;
        if (dispatchFinished) releaseInFlight();
        return result;
      };
      const heartbeatMs = Math.max(25, Math.floor(leaseTtlMs / 3));
      heartbeat = setInterval(() => {
        if (terminal || uncertainPersistence) return;
        if (!scheduler.renew(schedulerOperationId)) {
          // A timed-out dispatch must keep the surface closed until a read can
          // establish what the browser/desktop actually did. The heartbeat
          // callback itself cannot be async; the mark is fire-and-forget here,
          // same as other best-effort lease bookkeeping elsewhere in native/.
          void markUncertain("The mutation lease expired while the action outcome was still pending.", false).catch(() => undefined);
        }
      }, heartbeatMs);
      heartbeat.unref?.();
      const transaction: MutationFenceTransaction = {
        operationId: input.operationId,
        surfaceId,
        surfaceRevision,
        async commit(outcome) {
          if (uncertainPersistence) return markUncertain("The dispatch finished after its lease expired.", true);
          if (terminal) {
            if (terminal.status === "uncertain") releaseInFlight();
            return terminal;
          }
          if (outcome.status === "uncertain") return markUncertain(outcome.detail ?? "The action outcome is uncertain.", true);
          if (outcome.status === "refused") return transaction.abort(outcome.detail ?? "The action was refused before it could be applied.", outcome);
          const committed = scheduler.commit(schedulerOperationId);
          if (!committed.ok) {
            // Input may already have changed the page/window; a failed lease
            // commit is an unknown outcome, never a clean expired/aborted retry.
            return markUncertain(outcome.detail ?? committed.error, true);
          }
          clearHeartbeat();
          const receipt = committed.receipt;
          const revision = receipt.resultingSurfaceRevision ?? surfaceRevision + 1;
          const persisted = await persist({
            branchId, agentId, handle, provider: input.provider, operationId: input.operationId,
            surfaceId, targetKey: input.target.targetKey, status: "committed", surfaceRevision: revision,
            targetRevision: input.target.revision, ...(outcome.detail === undefined ? {} : { detail: outcome.detail }),
          });
          const result = finish(readback({
            operationId: input.operationId, surfaceId, status: "committed", surfaceRevision: revision,
            targetRevision: input.target.revision,
            ...(outcome.detail === undefined ? {} : { detail: outcome.detail }),
            durable: persisted,
          }));
          if (persisted) unresolvedScopes.delete(scopeKey);
          else unresolvedScopes.set(scopeKey, scope);
          releaseInFlight();
          return result;
        },
        async abort(reason, outcome = { status: "refused" }) {
          if (uncertainPersistence) return markUncertain(reason, true);
          if (terminal) {
            if (terminal.status === "uncertain") releaseInFlight();
            return terminal;
          }
          if (outcome.status === "uncertain") return markUncertain(outcome.detail ?? reason, true);
          const aborted = scheduler.abort(schedulerOperationId, reason);
          clearHeartbeat();
          const receipt = aborted.receipt;
          const status: MutationReceiptStatus = receipt?.status === "expired" ? "expired"
            : receipt?.status === "stale" ? "stale" : "aborted";
          const revision = receipt?.resultingSurfaceRevision ?? receipt?.baseSurfaceRevision ?? surfaceRevision;
          const detail = outcome.detail ?? reason;
          const persisted = await persist({
            branchId, agentId, handle, provider: input.provider, operationId: input.operationId,
            surfaceId, targetKey: input.target.targetKey, status, surfaceRevision: revision,
            targetRevision: input.target.revision, detail,
          });
          const result = finish(readback({
            operationId: input.operationId, surfaceId, status, surfaceRevision: revision,
            targetRevision: input.target.revision, detail, durable: persisted,
          }));
          if (persisted) unresolvedScopes.delete(scopeKey);
          else unresolvedScopes.set(scopeKey, scope);
          releaseInFlight();
          return result;
        },
        async release(reason) {
          if (uncertainPersistence) {
            await markUncertain(reason, true);
            return false;
          }
          if (terminal) return false;
          const released = scheduler.release(schedulerOperationId);
          if (!released) {
            await markUncertain(reason, true);
            return false;
          }
          clearHeartbeat();
          try {
            await store.removeMutationReceipt({
              runId, branchId, agentId, surfaceId, operationId: input.operationId,
            });
          } catch (error) {
            storeError = error instanceof Error ? error.message : "The mutation receipt could not be released.";
            unresolvedScopes.set(scopeKey, scope);
          }
          finish(readback({
            operationId: input.operationId, surfaceId, status: "aborted", surfaceRevision,
            targetRevision: input.target.revision, detail: reason, durable: true,
          }));
          releaseInFlight();
          return true;
        },
      };
      return { ok: true, duplicate: false, transaction, surfaceRevision };
    },

    surfaceRevision(surfaceId) {
      return currentRevision(surfaceId);
    },
    regionRevision(surfaceId, regionId) {
      return scheduler.snapshot().regionRevisions[regionScopeKey(surfaceId, regionId)] ?? 0;
    },

    async observeSurface(surfaceId) {
      recoverReceiptStore();
      const current = currentRevision(surfaceId);
      if (!hasUnresolvedSurface(surfaceId)) return current;
      const unresolved = [...unresolvedScopes.values()].find((scope) => scope.surfaceId === surfaceId);
      if (unresolved?.desktop && [...inFlightScopeByOperation.values()].some((scope) =>
        scopesConflict(scope, { ...unresolved, regionId: undefined }))) return current;
      for (const [operationId, candidate] of inFlightScopeByOperation) {
        if (candidate.surfaceId !== surfaceId) continue;
        const key = mutationScopeKey(candidate);
        const uncertainSince = inFlightUncertainSince.get(key);
        if (!candidate.desktop && uncertainSince !== undefined && now() - uncertainSince >= staleInFlightTimeoutMs) {
          inFlightScopeByOperation.delete(operationId); inFlightUncertainSince.delete(key);
        }
      }
      if (hasInFlightSurface(surfaceId)) return current;
      return reconcileObservedSurface(surfaceId);
    },

    beginDesktopObservation(target, isWindowIdentityGone) {
      recoverReceiptStore();
      const observed = receiptScope(target);
      const observedRevision = currentRevision(observed.surfaceId);
      const hasOverlappingDispatch = (scope: MutationScope) => [...inFlightScopeByOperation.values()]
        .some((candidate) => scopesConflict(candidate, { ...scope, regionId: undefined }));
      const snapshots = new Map<string, MutationScope[]>();
      for (const scope of unresolvedScopes.values()) {
        if (!scope.desktop || hasOverlappingDispatch(scope)) continue;
        const scopes = snapshots.get(scope.surfaceId);
        if (scopes) scopes.push(scope);
        else snapshots.set(scope.surfaceId, [scope]);
      }
      const canReconcile = (scopes: MutationScope[]) => {
        const [scope] = scopes;
        const currentScopes = [...unresolvedScopes.values()].filter((entry) => entry.surfaceId === scope.surfaceId);
        return currentScopes.length === scopes.length && currentScopes.every((entry) => scopes.includes(entry)) && !hasOverlappingDispatch(scope);
      };
      const exact = snapshots.get(observed.surfaceId);
      const windows = isWindowIdentityGone && observed.desktop === "physical"
        ? [...snapshots.values()].filter(([scope]) => scope.window) : [];
      // Bound native work per capture, while rotating through the backlog.
      const probeStart = nextWindowProbe;
      return async () => {
        const revision = exact && canReconcile(exact) && currentRevision(observed.surfaceId) === observedRevision
          ? await reconcileObservedSurface(observed.surfaceId) : observedRevision;
        const deadline = performance.now() + 500;
        for (let index = 0; index < Math.min(windows.length, 8); index += 1) {
          if (index > 0 && performance.now() >= deadline) break;
          const probe = windows[(probeStart + index) % windows.length];
          nextWindowProbe += 1;
          const originalWindow = probe[0].window;
          if (originalWindow && canReconcile(probe) && isWindowIdentityGone) {
            const gone = await isWindowIdentityGone(originalWindow).catch(() => false);
            if (gone && canReconcile(probe)) await reconcileObservedSurface(probe[0].surfaceId, "window-identity-gone");
          }
        }
        return revision;
      };
    },

    browserSurfaceRevision(ownerId, tab) {
      return currentRevision(browserMutationTarget({ ownerId, tab }).surfaceId);
    },

    snapshot() {
      return { activeSurfaceRevisions: { ...scheduler.snapshot().surfaceRevisions } };
    },
  };
}
