import { DesktopInputNotDispatchedError } from "./desktop-input-errors";
import { StageCaptureRefreshError } from "./stage-errors";

/** Retry advice never grants permission or dispatches input. Callers must still
 * re-authorize, resolve the target and acquire its mutation fence. */
export type ComputerUseRetry = "never" | "wait" | "same-operation-id" | "refresh-target" | "new-operation-id";

export type ComputerUseGateClass = "policy" | "resource-busy" | "receipt-reconciliation" | "stale-state" | "new-operation" | "unknown";

/** Map native gate codes to one provider-facing recovery class. This is advice only; it never dispatches. */
export function classifyComputerUseGate(code: string): ComputerUseGateClass {
  if (["task-canceled", "identity-revoked", "intent-forbidden", "invalid-action", "foreground-approval",
    "recovery-budget-exhausted", "driver-refused", "action-safety-breaker-open", "authorization", "validation"].includes(code)) return "policy";
  if (["mutation-lease", "mutation-lease-unavailable", "active-window-writer", "foreground-lease",
    "target-identity-conflict", "mutation-target-identity-conflict"].includes(code)) return "resource-busy";
  if (["operation-receipt-unavailable", "mutation-receipt-store-unavailable", "operation-in-progress",
    "mutation-already-claimed"].includes(code)) return "receipt-reconciliation";
  if (["mutation-stale-revision", "mutation-revision", "mutation-surface-unresolved", "stale-observation",
    "control-missing", "control-disabled", "control-changed", "target-identity", "position-unconfirmed"].includes(code)) return "stale-state";
  if (["operation-id-conflict", "mutation-operation-conflict"].includes(code)) return "new-operation";
  return "unknown";
}

export function preDispatchRetry(code: string): ComputerUseRetry {
  switch (classifyComputerUseGate(code)) {
    case "new-operation": return "new-operation-id";
    case "policy": return "never";
    case "resource-busy": return "wait";
    case "receipt-reconciliation": return "same-operation-id";
    case "stale-state": return "refresh-target";
  }
  // Unknown gates are recoverable through fresh evidence, never blind replay.
  // In particular pointer activity, missing overlay, stale refs, focus and
  // background capability failures are not proof that the task is terminal.
  return "refresh-target";
}

// Instructions describe the next safe step. No decision authorizes another OS input.
export function recoveryDecision(code: string, dispatch: string, retry = preDispatchRetry(code)) {
  const stop = (reason: string) => ({ decision: "fail_fast_and_report", next: reason, retriesLeft: 0 });
  if (dispatch !== "not-dispatched") return stop(dispatch === "dispatched" ? "inspect_effect" : "reconcile_receipt");
  if (code === "foreground-approval") return stop("await_approval");
  if (code === "mutation-receipt-store-unavailable" || code === "operation-receipt-unavailable") return stop("await_storage");
  if (retry === "same-operation-id") return stop("reconcile_receipt");
  if (retry === "never" || retry === "new-operation-id" || classifyComputerUseGate(code) === "policy") return stop("report");
  if (retry === "wait" || code === "overlay-not-visible") {
    return { decision: "retry_once_transient", next: "wait_for_resource", retriesLeft: 1 };
  }
  if (["background-unavailable", "unsupported-target-action", "native-dispatch-unavailable"].includes(code)) {
    return { decision: "fallback_path", next: "verify_alternate_capability", retriesLeft: 0 };
  }
  return { decision: "re_observe_and_replan", next: "inspect_fresh_evidence", retriesLeft: 0 };
}

// Run under the existing serialized stage lane. Ignore operation IDs and capture metadata.
// A read can re-arm one stale plan, never replenish a retry budget for the same input.
export function stageRecoveryBudget() {
  type Failures = Map<string, { count: number; needsRead: boolean; limit: number }>;
  const scopes = new Map<string, Failures>();
  const maxPlans = 4;
  return {
    end(task: string) {
      for (const key of scopes.keys()) if (key.startsWith(task + "\0")) scopes.delete(key);
    },
    async run<T>(scope: string, key: string | undefined, signal: AbortSignal | undefined, run: () => Promise<T>) {
      const failures = scopes.get(scope);
      const prior = key ? failures?.get(key) : undefined;
      if (key && (prior ? prior.needsRead || prior.count >= prior.limit : (failures?.size ?? 0) >= maxPlans)) {
        throw new DesktopInputNotDispatchedError("Recovery budget exhausted. No input sent. Inspect the target and change the plan or report the blocker.", "recovery-budget-exhausted");
      }
      try {
        const result = await run();
        if (key) {
          if (!result || typeof result !== "object" || !("actionExecuted" in result) || result.actionExecuted !== false) scopes.delete(scope);
        }
        else if (failures) {
          for (const failure of failures.values()) failure.needsRead = false;
          // Keep the most recent refusals, but allow a corrected plan after a fresh look.
          if (failures.size >= maxPlans) failures.delete(failures.keys().next().value!);
        }
        return result;
      } catch (error) {
        if (key && !signal?.aborted && (error instanceof DesktopInputNotDispatchedError || error instanceof StageCaptureRefreshError)) {
          const refreshed = error instanceof StageCaptureRefreshError;
          const { decision, next } = recoveryDecision(refreshed ? "stale-observation" : error.code, error.dispatchState);
          // These gates are authoritative and can recover independently of the task.
          if (next === "await_storage" || next === "await_approval") throw error;
          const stale = decision === "re_observe_and_replan";
          const bucket: Failures = failures ?? new Map();
          const count = (prior?.count ?? 0) + 1;
          bucket.set(key, { count, needsRead: stale && !refreshed, limit: stale || decision === "retry_once_transient" ? 2 : 1 });
          scopes.set(scope, bucket);
          if (count >= 2 && !refreshed) {
            throw new DesktopInputNotDispatchedError(`Recovery budget exhausted after ${error.code}. No input sent. Report the blocker.`, "recovery-budget-exhausted");
          }
        }
        throw error;
      }
    },
  };
}
