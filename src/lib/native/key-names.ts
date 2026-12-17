/**
 * The one list of keyboard key names M9R accepts. The tool schemas, the broker's action check and
 * the native host all take what this file allows, so a key can no longer pass one layer and be
 * dropped by the next (T827/T834: no layer knew "+" or "Plus", so 1067+1323+8835 lost its operators).
 */
const NAMED_KEYS = [
  "volume_up", "volume_down", "volume_mute", "media_play_pause", "media_next", "media_prev",
  "Ctrl", "Control", "Alt", "Shift", "Meta", "Win", "Enter", "Return", "Escape", "Esc", "Tab", "Space",
  "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown", "ArrowUp", "ArrowDown", "ArrowLeft",
  "ArrowRight", "Up", "Down", "Left", "Right", "CapsLock", "PrintScreen", "Multiply", "NumpadMultiply",
] as const;

/** Spoken names for a symbol key. The native host only ever sees the symbol. */
const SYMBOL_NAMES: Readonly<Record<string, string>> = {
  Plus: "+", Add: "+", NumpadAdd: "+", Minus: "-", Subtract: "-", NumpadSubtract: "-",
  Divide: "/", NumpadDivide: "/", Equal: "=", Equals: "=", Decimal: ".", NumpadDecimal: ".",
};

/** One printable ASCII character, F1-F24, or a name above, in any case. */
export const KEY_NAME_PATTERN = new RegExp(
  `^(?:[!-~]|F(?:[1-9]|1[0-9]|2[0-4])|${[...NAMED_KEYS, ...Object.keys(SYMBOL_NAMES)].join("|")})$`, "i");

const CANONICAL_KEYS = new Map([
  ...NAMED_KEYS.map((key) => [key.toLowerCase(), key] as const),
  ...Object.entries(SYMBOL_NAMES).map(([name, symbol]) => [name.toLowerCase(), symbol] as const),
]);

export const isKeyName = (value: unknown): value is string => typeof value === "string" && KEY_NAME_PATTERN.test(value);

export const canonicalKeyName = (key: string): string => CANONICAL_KEYS.get(key.toLowerCase()) ?? key;
