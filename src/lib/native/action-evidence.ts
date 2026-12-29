import type { ComputerUseResult } from "./computer-use-contract";

export function isOrdinaryReversibleAction(action: { kind: string; intent?: { allowSubmit?: boolean; allowNavigationCommit?: boolean } }): boolean {
  return ["click", "key", "keys", "text", "drag", "scroll"].includes(action.kind)
    && action.kind !== "text_then_enter"
    && action.intent?.allowSubmit !== true && action.intent?.allowNavigationCommit !== true;
}

interface FocusableControl { stableIdentity?: string; role?: string; label?: string; enabled?: boolean; focused?: boolean; canReplaceValue?: boolean }

/** A control that takes typed text when it holds keyboard focus. */
export function isTextInputControl(control: FocusableControl): boolean {
  return /^(?:edit|textfield|textarea)$/i.test(control.role ?? "")
    || (control.canReplaceValue === true && /^(?:document|combo\s?box)$/i.test(control.role ?? ""));
}

/**
 * A bare Enter goes to whatever holds focus. Right after an edit, if focus is in a different
 * text input, that Enter would submit someone else's text (T804), so name that input and refuse.
 */
export function enterFocusMismatch(edited: FocusableControl | undefined, controls: Iterable<FocusableControl>): FocusableControl | undefined {
  if (!edited?.stableIdentity) return undefined;
  for (const control of controls) {
    if (control.focused && control.enabled !== false && isTextInputControl(control)
      && control.stableIdentity && control.stableIdentity !== edited.stableIdentity) return control;
  }
  return undefined;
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
  // A matching value may predate this action. Keep the observation for reconciliation.
  if (input.dispatchStatus !== "dispatched" || !input.hasFreshObservation) return "unknown";
  return input.verified ? "verified" : "observed";
}
