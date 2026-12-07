import type { ComputerUseResult } from "./computer-use-contract";

export function isOrdinaryReversibleAction(action: { kind: string; intent?: { allowSubmit?: boolean; allowNavigationCommit?: boolean } }): boolean {
  return ["click", "key", "text", "drag", "scroll"].includes(action.kind)
    && action.kind !== "text_then_enter"
    && action.intent?.allowSubmit !== true && action.intent?.allowNavigationCommit !== true;
}

/**
 * Classify whether a dispatched, ordinary action has enough current evidence
 * to let the caller continue. Observation is deliberately weaker than proof:
 * it permits planning, but never upgrades the result to verified.
 */
export function ordinaryActionMayContinue(input: {
  dispatchStatus: ComputerUseResult["dispatchStatus"];
  responseOk: boolean;
  hasFreshObservation: boolean;
  contradiction: boolean;
  approvalGated?: boolean;
}): boolean {
  return input.dispatchStatus === "dispatched" && input.responseOk
    && input.hasFreshObservation && !input.contradiction && input.approvalGated !== true;
}

/** A dispatch receipt plus a fresh non-contradictory observation is observed, not verified. */
export function ordinaryActionEffectStatus(input: {
  dispatchStatus: ComputerUseResult["dispatchStatus"];
  hasFreshObservation: boolean;
  contradiction: boolean;
  verified?: boolean;
}): ComputerUseResult["effectStatus"] {
  if (input.dispatchStatus === "not-dispatched") return "not-checked";
  if (input.contradiction) return "mismatch";
  if (input.verified) return "verified";
  if (input.dispatchStatus === "dispatched" && input.hasFreshObservation) return "observed";
  return "unknown";
}
