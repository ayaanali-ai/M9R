/** Retry advice never grants permission or dispatches input. Callers must still
 * re-authorize, resolve the target and acquire its mutation fence. */
export type ComputerUseRetry = "never" | "wait" | "same-operation-id" | "refresh-target" | "new-operation-id";

export type ComputerUseGateClass = "policy" | "resource-busy" | "receipt-reconciliation" | "stale-state" | "new-operation" | "unknown";

/** Map native gate codes to one provider-facing recovery class. This is advice only; it never dispatches. */
export function classifyComputerUseGate(code: string): ComputerUseGateClass {
  if (["task-canceled", "identity-revoked", "intent-forbidden", "invalid-action", "foreground-approval"].includes(code)) return "policy";
  if (["mutation-lease", "mutation-lease-unavailable", "active-window-writer", "foreground-lease",
    "target-identity-conflict", "mutation-target-identity-conflict"].includes(code)) return "resource-busy";
  if (["operation-receipt-unavailable", "mutation-receipt-store-unavailable", "operation-in-progress",
    "mutation-already-claimed"].includes(code)) return "receipt-reconciliation";
  if (["mutation-stale-revision", "mutation-revision", "mutation-surface-unresolved", "stale-observation",
    "target-identity", "position-unconfirmed"].includes(code)) return "stale-state";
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
