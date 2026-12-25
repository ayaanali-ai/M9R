import { irreversibleControl } from "./irreversible-control";

/** Only the bound control can indicate an effect. Task prose cannot grant consent. */
export function desktopEffect(target?: { role?: string; label?: string; value?: string }) {
  return target ? irreversibleControl(target) : undefined;
}
