import { createHash } from "node:crypto";
import { isSqliteBusy } from "./local-store-sqlite";
import type { ComputerUseCapability, ComputerUseTarget } from "./computer-use-contract";
import {
  LocalStateCapacityError,
  MutationReceiptCapacityError,
  type LocalStore,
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
  /**
   * P1-02: the whole-surface mutation epoch the caller last observed (from a prior readback's
   * `surfaceMutationRevision`). Required to actually fence a surface-wide mutation against region
   * edits that landed since; omit only for a genuine first observation of this surface.
   */
  readonly expectedSurfaceMutationRevision?: number;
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
  /** P1-02: current whole-surface mutation epoch; pass back as expectedSurfaceMutationRevision. */
  readonly surfaceMutationRevision?: number;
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
  /** P1-02: current whole-surface mutation epoch; required by begin() for a surface-wide mutation. */
  surfaceMutationRevision(surfaceId: string): number;
  /** Reconcile a prior uncertain dispatch after a fresh, successful observation. */
  observeSurface(surfaceId: string): Promise<number>;
  /**
   * P1-02: explicitly release a target's recorded ownership. finish() no longer does this after
   * every action (see its comment), so a caller that deliberately takes over a target for a new,
   * unrelated task/agent -- e.g. attaching a fresh stage to an already-owned window -- must call
   * this once, at that takeover boundary, instead of relying on it happening automatically.
   */
  forgetTarget(target: MutationFenceTarget): void;
  /** Current epoch for the broker's canonical browser tab identity. */
  browserSurfaceRevision(ownerId: string | undefined, tab: string): number;
  snapshot(): { readonly activeSurfaceRevisions: Readonly<Record<string, number>> };
}

export interface MultiplayerDispatchFenceOptions {
  /** Only the sole broker can retire abandoned desktop leases on its first dispatch. */
  recoverDesktop?: boolean;
  readonly store: Pick<LocalStore,
    "recordMutationReceipt" | "inspectMutationReceipt" | "removeMutationReceipt" | "listMutationReceipts"
    | "claimMutationReceipt" | "reconcileMutationSurface">;
  /** One owner broker is one run for fencing purposes; the roster is learned dynamically. */
  readonly runId?: string;
  readonly now?: () => number;
  readonly leaseTtlMs?: number;
  readonly targetRegistry?: TargetIdentityRegistry;
  readonly isWindowGone?: (window: WindowReceiptIdentity) => Promise<boolean>;
}

const MAX_IDENTIFIER = 128;

function safeId(prefix: string, value: string): string {
  return `${prefix}-${createHash("sha256").update(value).digest("hex").slice(0, 32)}`;
}

function normalizeAgent(value: string): string {
  return value.replace(/^@+/, "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 160);
}

/**
 * P1-14: identity used only to derive the scheduler's opaque agentId. Case alone (`@Claude` vs.
 * `@claude`) reconnecting under the same session must resolve to the same agent, not collide with
 * it as a "different agent" and hard-refuse with invalid-agent.
 */
function agentIdentityKey(handle: string): string {
  return handle.toLowerCase();
}

function validIdentifier(value: string): boolean {
  return value.length > 0 && value.length <= MAX_IDENTIFIER && /^[A-Za-z0-9][A-Za-z0-9._:%-]*$/.test(value);
}

function isRetryableReceiptStoreError(error: unknown): boolean {
  return isSqliteBusy(error) || error instanceof MutationReceiptCapacityError || error instanceof LocalStateCapacityError;
}

function regionScopeKey(surfaceId: string, regionId: string): string {
  return `region:${surfaceId}:${regionId}`;
}
interface WindowReceiptIdentity { pid: number; windowId: string; processGeneration?: string }
interface MutationScope { surfaceId: string; regionId?: string; desktop?: "physical" | "window"; window?: WindowReceiptIdentity }
function mutationScopeKey(scope: MutationScope): string {
  return scope.regionId ? regionScopeKey(scope.surfaceId, scope.regionId) : `surface:${scope.surfaceId}`;
}
function receiptScope(receipt: Pick<MutationReceiptRecord, "surfaceId" | "targetKey">): MutationScope {
  const regionId = receipt.targetKey.match(/\|region=([A-Za-z0-9._:%-]{1,128})$/)?.[1];
  const window = /^desktop-window\|pid=(\d+)\|window=([^|]+)(?:\|generation=([^|]+))?/.exec(receipt.targetKey);
  const pid = Number(window?.[1]);
  return { surfaceId: receipt.surfaceId, ...(regionId ? { regionId } : {}),
    ...(window && Number.isSafeInteger(pid) && pid > 0 ? {
      window: { pid, windowId: window[2]!, ...(window[3] ? { processGeneration: window[3] } : {}) },
    } : {}),
    ...(receipt.targetKey.startsWith("desktop|physical") ? { desktop: "physical" as const }
      : receipt.targetKey.startsWith("desktop-window|") ? { desktop: "window" as const } : {}) };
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
  surfaceMutationRevision?: number;
}): MutationFenceReadback {
  return {
    operationId: input.operationId,
    surfaceId: input.surfaceId,
    status: input.status,
    surfaceRevision: input.surfaceRevision,
    ...(input.targetRevision === undefined ? {} : { targetRevision: input.targetRevision }),
    ...(input.detail === undefined ? {} : { detail: input.detail.slice(0, 240) }),
    durable: input.durable,
    ...(input.surfaceMutationRevision === undefined ? {} : { surfaceMutationRevision: input.surfaceMutationRevision }),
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
  try {
    prior = store.listMutationReceipts();
  } catch (error) {
    storeError = error instanceof Error ? error.message : "The multiplayer mutation receipt store could not be read.";
  }
  const initialSurfaceRevisions: Record<string, number> = {};
  // P1-02: region revisions have no dedicated durable column (MutationReceiptRecord persists one
  // `surfaceRevision`, not a per-region counter), so resetting to 0 on every restart would let a
  // post-restart agent race a region another agent already committed past epoch 0. Reconstruct the
  // best available signal from receipt history instead: each committed region receipt represents
  // exactly one accepted mutation of that region, so counting them recovers the true epoch as long
  // as the receipt-pruning window (P0-04, 24h) hasn't already dropped the older ones.
  const initialRegionRevisions: Record<string, number> = {};
  const unresolvedScopes = new Map<string, MutationScope>();
  for (const receipt of prior) {
    if (receipt.status === "claimed" || receipt.status === "uncertain") {
      const scope = receiptScope(receipt); const key = mutationScopeKey(scope);
      unresolvedScopes.set(key, scope);
    }
    if (receipt.status === "committed") {
      const regionId = receiptScope(receipt).regionId;
      if (regionId !== undefined) {
        const key = regionScopeKey(receipt.surfaceId, regionId);
        initialRegionRevisions[key] = (initialRegionRevisions[key] ?? 0) + 1;
      }
    }
    if (!Number.isSafeInteger(receipt.surfaceRevision) || receipt.surfaceRevision < 0) continue;
    initialSurfaceRevisions[receipt.surfaceId] = Math.max(initialSurfaceRevisions[receipt.surfaceId] ?? 0, receipt.surfaceRevision);
  }
  const inFlightScopeByOperation = new Map<string, MutationScope>();
  // A lease expiring (heartbeat renew failure) marks a surface uncertain without releasing its
  // in-flight guard, deliberately: the underlying OS dispatch call that the lease was tracking
  // may still be running and could still land after the lease window closes, so a second action
  // must not race it. But if that dispatch call never returns at all -- a genuinely hung driver,
  // not just a slow one -- nothing else ever clears the guard, and every later refresh/observe on
  // that surface (the owner's only recovery path) refuses forever with "unresolved prior action",
  // even on a brand new window the agent only just opened. Bound it: once a lease-expiry mark has
  // sat in-flight for comfortably longer than the lease itself could plausibly still be relevant,
  // let a fresh observation through instead of refusing indefinitely.
  const staleInFlightTimeoutMs = leaseTtlMs * 5;
  const inFlightUncertainSince = new Map<string, number>();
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
      initialRegionRevisions,
      targetRegistry,
    },
  );

  function currentRevision(surfaceId: string): number {
    return scheduler.snapshot().surfaceRevisions[surfaceId] ?? 0;
  }

  async function reconcileClosedWindows(): Promise<void> {
    if (!options.isWindowGone) return;
    for (const scope of [...new Map([...unresolvedScopes.values()].map((entry) => [entry.surfaceId, entry])).values()]) {
      if (!scope.window || hasInFlightSurface(scope.surfaceId)) continue;
      try {
        if (!await options.isWindowGone(scope.window) || hasInFlightSurface(scope.surfaceId)
          || unresolvedScopes.get(mutationScopeKey(scope)) !== scope) continue;
        const next = scheduler.advanceSurfaceRevision(scope.surfaceId);
        if (next === undefined) continue;
        await store.reconcileMutationSurface(scope.surfaceId, next);
        clearUnresolvedSurface(scope.surfaceId);
        // P1-02 stopped forget()-ing a target on every terminal transaction (that
        // wiped ownership mid-sequence, before a caller could confirm the target
        // was actually gone) -- but nothing was ever added back here to forget()
        // once that confirmation actually happens, so a window's writer stayed
        // permanently recorded as owned by whichever agent last wrote to it even
        // after the window itself closed, locking every other agent out forever.
        // This is the confirmation reconcileClosedWindows() exists to provide.
        try {
          const closedTarget = desktopWindowMutationTarget({
            pid: scope.window.pid,
            windowId: scope.window.windowId,
            ...(scope.window.processGeneration ? { processGeneration: scope.window.processGeneration } : {}),
          });
          targetRegistry.forget({ runId, branchId: "forget", agentId: "forget", surfaceId: closedTarget.surfaceId,
            target: targetForBinding(closedTarget, Date.now()) });
        } catch { /* best-effort release; a missing registration is not an error */ }
      } catch {
        // Keep the durable fence if the window identity or reconciliation could not be verified.
      }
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
        // Another writer (the heartbeat's markUncertain, or a reconciliation pass) already
        // recorded a different forward/terminal status for this exact receipt -- local-store's
        // forward-only guard did its job, it did not fail. This is a lost race for this one
        // operation, not a store malfunction: never latch the global storeError over it, or a
        // single ordinary race on one surface would permanently refuse every other agent on
        // every other surface until the broker is restarted. The caller already treats a
        // non-durable persist as "not durably confirmed" via the `durable: false` readback.
        return false;
      }
      return true;
    } catch (error) {
      if (!isRetryableReceiptStoreError(error)) storeError = error instanceof Error ? error.message : "The multiplayer mutation receipt could not be persisted.";
      return false;
    }
  }

  async function observeSurface(surfaceId: string) {
    const current = currentRevision(surfaceId);
    if (surfaceId === desktopMutationTarget().surfaceId) await reconcileClosedWindows();
    if (!hasUnresolvedSurface(surfaceId)) return current;
    for (const [operationId, candidate] of inFlightScopeByOperation) {
      if (candidate.surfaceId !== surfaceId) continue;
      const key = mutationScopeKey(candidate);
      const uncertainSince = inFlightUncertainSince.get(key);
      if (uncertainSince !== undefined && now() - uncertainSince >= staleInFlightTimeoutMs) {
        inFlightScopeByOperation.delete(operationId); inFlightUncertainSince.delete(key);
      }
    }
    if (hasInFlightSurface(surfaceId)) return current;
    const next = scheduler.advanceSurfaceRevision(surfaceId);
    if (next === undefined) return current;
    try {
      await store.reconcileMutationSurface(surfaceId, next);
      clearUnresolvedSurface(surfaceId);
      return next;
    } catch (error) {
      if (!isRetryableReceiptStoreError(error)) storeError = error instanceof Error ? error.message : "The mutation receipt could not be reconciled.";
      return current;
    }
  }

  const inherited = options.recoverDesktop ? [...unresolvedScopes.values()].filter(s=>s.desktop) : [];
  let recovery: Promise<void> | undefined;
  async function recover() {
    for (const scope of inherited) {
      if (unresolvedScopes.get(mutationScopeKey(scope)) === scope) await observeSurface(scope.surfaceId);
    }
    inherited.length = 0;
  }

  return {
    async begin(input) {
      if (inherited.length) await (recovery ??= recover().finally(()=>{ recovery=undefined; }));
      if (storeError) {
        return refusal("receipt-store-unavailable",
          `The owner broker cannot read its durable mutation receipts; no input was sent. ${storeError}`.slice(0, 240), "inspect-receipt");
      }
      if (!validIdentifier(input.operationId) || !input.target.surfaceId.trim() || !input.sessionId.trim()) {
        return refusal("invalid", "The mutation operation identity is invalid.", "never");
      }
      const handle = normalizeAgent(input.agent);
      if (!handle) return refusal("invalid-agent", "The mutation request has no authenticated agent handle.", "never");
      const agentId = safeId("agent", `${agentIdentityKey(handle)}\u0000${input.sessionId}`);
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
      if (scope.desktop === "physical") await reconcileClosedWindows();
      const unresolved = [...unresolvedScopes.values()].find((candidate) => scopesConflict(candidate, scope));
      if (unresolved) {
        const target = unresolved.desktop === "physical" ? "shared desktop" : "target";
        return refusal("surface-unresolved", `A prior action has an unresolved outcome. Observe the ${target} and inspect its current state before another action.`, "refresh-target", surfaceRevision);
      }
      if ([...inFlightScopeByOperation.values()].some((candidate) => candidate.surfaceId !== surfaceId && scopesConflict(candidate, scope))) {
        return refusal("lease-unavailable", "An active input may overlap this target through the shared desktop. Wait for its receipt and refresh before retrying.", "refresh-target", surfaceRevision);
      }
      const receiptKey = { runId, branchId, agentId, surfaceId, operationId: input.operationId };
      let priorReceipt: MutationReceiptRecord | undefined;
      try {
        priorReceipt = store.inspectMutationReceipt(receiptKey);
      } catch (error) {
        if (!isRetryableReceiptStoreError(error)) storeError = error instanceof Error ? error.message : "The multiplayer mutation receipt could not be read.";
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

      // P1-02: this used to echo the scheduler's own live value straight back into itself, so the
      // whole-surface staleness check always "matched" by construction and never caught a region
      // edit that landed since the caller last observed the surface. Only take the live value when
      // the caller genuinely has no prior observation (mirrors expectedMutationRevision's contract).
      const expectedSurfaceMutationRevision = regionId === undefined
        ? (input.expectedSurfaceMutationRevision ?? (input.expectedMutationRevision === undefined
          ? scheduler.snapshot().surfaceMutationRevisions[surfaceId] ?? 0
          : undefined))
        : undefined;
      if (regionId === undefined && !Number.isSafeInteger(expectedSurfaceMutationRevision)) {
        return refusal("invalid", "A whole-surface mutation must supply expectedSurfaceMutationRevision after its first observation.", "refresh-target", surfaceRevision);
      }
      let begun;
      try {
        begun = scheduler.begin({
          operation,
          targetBinding: binding,
          expectedSurfaceRevision: expected,
          ...(regionId === undefined ? { expectedSurfaceMutationRevision } : { expectedRegionRevision }),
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
            surfaceMutationRevision: receipt.resultingSurfaceMutationRevision ?? receipt.baseSurfaceMutationRevision,
          }),
        };
      }

      let durableClaim;
      try {
        durableClaim = await store.claimMutationReceipt({
          runId, branchId, agentId, handle, provider: input.provider,
          operationId: input.operationId, surfaceId, targetKey: input.target.targetKey,
          surfaceRevision, targetRevision: input.target.revision,
        });
      } catch (error) {
        if (!isRetryableReceiptStoreError(error)) storeError = error instanceof Error ? error.message : "The multiplayer mutation receipt could not be persisted.";
        // scheduler.release() already clears the target-identity claim (see its own implementation);
        // forget()-ing the binding here too would wipe the agent's persistent target ownership over
        // a transient receipt-store failure that has nothing to do with the target itself (P1-02).
        scheduler.release(schedulerOperationId);
        return refusal("receipt-store-unavailable", "The owner broker could not reserve the action receipt; no input was sent.", "inspect-receipt", surfaceRevision);
      }
      if (!durableClaim.claimed) {
        scheduler.release(schedulerOperationId);
        const unresolved = durableClaim.record.status === "claimed" || durableClaim.record.status === "uncertain";
        if (unresolved) {
          const priorScope = receiptScope(durableClaim.record); const priorScopeKey = mutationScopeKey(priorScope);
          unresolvedScopes.set(priorScopeKey, priorScope);
        }
        return refusal(unresolved
          ? durableClaim.reason === "operation-exists" ? "already-claimed" : "surface-unresolved"
          : "already-terminal",
        unresolved ? "Another broker operation has an unresolved receipt for this surface. Refresh and inspect before trying another action."
          : `This operation already has a ${durableClaim.record.status} receipt and cannot be replayed.`,
        unresolved ? "refresh-target" : "inspect-receipt", surfaceRevision);
      }

      inFlightScopeByOperation.set(schedulerOperationId, scope);
      let terminal: MutationFenceReadback | undefined;
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      const clearHeartbeat = (): void => { if (heartbeat) clearInterval(heartbeat); heartbeat = undefined; };
      const releaseInFlight = (): void => { inFlightScopeByOperation.delete(schedulerOperationId); inFlightUncertainSince.delete(scopeKey); };
      // P1-02: this used to call targetRegistry.forget(binding) on every terminal transaction, which
      // wiped the agent's recorded ownership of the window/tab after every single action -- even a
      // normal commit in the middle of an ongoing sequence of actions on the same target. The
      // scheduler's own commit()/abort() already call targetRegistry.release(operationId), which
      // clears only the *active-operation* claim and deliberately leaves ownership bound to the
      // agent (see multiplayer-target-identity.ts's release() comment); that is the correct lifetime
      // for ownership that should span a sequence of related actions. forget() should only run once
      // the caller has actually confirmed the target is gone, which reconcileClosedWindows() does.
      const finish = (result: MutationFenceReadback): MutationFenceReadback => {
        terminal = result;
        clearHeartbeat();
        return result;
      };
      // Settling begins the instant a transaction decides its own outcome -- BEFORE the awaited receipt write. The
      // heartbeat must be gone by then: otherwise a tick landing while commit() is suspended inside persist() sees the
      // already-committed lease fail to renew, calls markUncertain(), and writes an "uncertain" receipt that poisons
      // unresolvedScopes (and the durable surface) for an operation that actually succeeded.
      let settling = false;
      const beginSettling = (): void => { settling = true; clearHeartbeat(); };
      // markUncertain is shared: a second caller (commit() after the heartbeat already marked this operation) gets the
      // same in-flight result instead of aborting, persisting, and finishing a second time.
      let uncertainSettle: Promise<MutationFenceReadback> | undefined;
      const markUncertain = (reason: string, dispatchFinished: boolean): Promise<MutationFenceReadback> => {
        if (terminal) {
          if (dispatchFinished) releaseInFlight();
          return Promise.resolve(terminal);
        }
        if (uncertainSettle) {
          if (dispatchFinished) releaseInFlight();
          return uncertainSettle;
        }
        beginSettling();
        uncertainSettle = recordUncertain(reason, dispatchFinished);
        return uncertainSettle;
      };
      const recordUncertain = async (reason: string, dispatchFinished: boolean): Promise<MutationFenceReadback> => {
        const stopped = scheduler.abort(schedulerOperationId, reason);
        targetRegistry.release(schedulerOperationId);
        unresolvedScopes.set(scopeKey, scope);
        if (dispatchFinished) releaseInFlight();
        else if (!inFlightUncertainSince.has(scopeKey)) inFlightUncertainSince.set(scopeKey, now());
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
          surfaceMutationRevision: stopped.receipt?.resultingSurfaceMutationRevision ?? stopped.receipt?.baseSurfaceMutationRevision,
        }));
      };
      const heartbeatMs = Math.max(25, Math.floor(leaseTtlMs / 3));
      heartbeat = setInterval(() => {
        if (terminal || settling) return;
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
          const prior = terminal ?? (uncertainSettle ? await uncertainSettle : undefined);
          if (prior) {
            if (prior.status === "uncertain") releaseInFlight();
            return prior;
          }
          if (outcome.status === "uncertain") return markUncertain(outcome.detail ?? "The action outcome is uncertain.", true);
          if (outcome.status === "refused") return transaction.abort(outcome.detail ?? "The action was refused before it could be applied.", outcome);
          const committed = scheduler.commit(schedulerOperationId);
          if (!committed.ok) {
            // Input may already have changed the page/window; a failed lease
            // commit is an unknown outcome, never a clean expired/aborted retry.
            return markUncertain(outcome.detail ?? committed.error, true);
          }
          const receipt = committed.receipt;
          const revision = receipt.resultingSurfaceRevision ?? surfaceRevision + 1;
          beginSettling();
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
            surfaceMutationRevision: receipt.resultingSurfaceMutationRevision,
          }));
          unresolvedScopes.delete(scopeKey);
          releaseInFlight();
          return result;
        },
        async abort(reason, outcome = { status: "refused" }) {
          const prior = terminal ?? (uncertainSettle ? await uncertainSettle : undefined);
          if (prior) {
            if (prior.status === "uncertain") releaseInFlight();
            return prior;
          }
          if (outcome.status === "uncertain") return markUncertain(outcome.detail ?? reason, true);
          const aborted = scheduler.abort(schedulerOperationId, reason);
          const receipt = aborted.receipt;
          const status: MutationReceiptStatus = receipt?.status === "expired" ? "expired"
            : receipt?.status === "stale" ? "stale" : "aborted";
          const revision = receipt?.resultingSurfaceRevision ?? receipt?.baseSurfaceRevision ?? surfaceRevision;
          const detail = outcome.detail ?? reason;
          beginSettling();
          const persisted = await persist({
            branchId, agentId, handle, provider: input.provider, operationId: input.operationId,
            surfaceId, targetKey: input.target.targetKey, status, surfaceRevision: revision,
            targetRevision: input.target.revision, detail,
          });
          const result = finish(readback({
            operationId: input.operationId, surfaceId, status, surfaceRevision: revision,
            targetRevision: input.target.revision, detail, durable: persisted,
          }));
          unresolvedScopes.delete(scopeKey);
          releaseInFlight();
          return result;
        },
        async release(reason) {
          if (terminal || uncertainSettle) return false;
          const released = scheduler.release(schedulerOperationId);
          if (!released) return false;
          beginSettling();
          try {
            await store.removeMutationReceipt({
              runId, branchId, agentId, surfaceId, operationId: input.operationId,
            });
          } catch {
            // A claimed receipt left behind still blocks replay; it is not a reason to dispatch again.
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
    surfaceMutationRevision(surfaceId) {
      return scheduler.snapshot().surfaceMutationRevisions[surfaceId] ?? 0;
    },

    forgetTarget(target) {
      // Only targetIdentityKey(target) matters to forget(); runId/branchId/agentId here are just
      // placeholders to satisfy the binding shape, not an ownership comparison.
      targetRegistry.forget({ runId, branchId: "forget", agentId: "forget", surfaceId: target.surfaceId, target: targetForBinding(target, now()) });
    },

    observeSurface,

    browserSurfaceRevision(ownerId, tab) {
      return currentRevision(browserMutationTarget({ ownerId, tab }).surfaceId);
    },

    snapshot() {
      return { activeSurfaceRevisions: { ...scheduler.snapshot().surfaceRevisions } };
    },
  };
}
