import type {ComputerUseAction} from "./computer-use-contract";
import { irreversibleControl } from "./irreversible-control";

/** Only the bound control can indicate an effect. Task prose cannot grant consent. */
export function desktopEffect(target?: { role?: string; label?: string; value?: string }) {
  return target ? irreversibleControl(target) : undefined;
}

export function computerUseDeliveryProfile(action: ComputerUseAction): {
  backgroundSafe: boolean;
  requiresPhysicalInput?: boolean;
  requiresForegroundTurn?: boolean;
} {
  switch (action.kind) {
    case "observe": case "text": case "invoke_menu": case "clipboard":
      return { backgroundSafe: true };
    case "click":
      return action.locator.kind === "element" && !action.targetPopup && action.button === "left" && action.count === 1
        && !action.confirmFocusForeground
        ? { backgroundSafe: true }
        : { backgroundSafe: false, requiresPhysicalInput: true };
    case "system_control":
      return action.control === "media"
        ? { backgroundSafe: false, requiresPhysicalInput: true }
        : { backgroundSafe: true };
    case "window_frame":
      return { backgroundSafe: true };
    case "focus": case "window_state":
      return { backgroundSafe: false, requiresForegroundTurn: true };
    case "navigate": case "text_then_enter": case "key": case "keys": case "select_text": case "scroll": case "drag":
      return { backgroundSafe: false, requiresPhysicalInput: true };
    case "browser_tab":
      return { backgroundSafe: false };
  }
}
