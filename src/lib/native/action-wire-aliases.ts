/**
 * Section 6-5: spellings with exactly one possible meaning, folded into the canonical action before the schema runs.
 * T807-T809 lost 7 calls to -32602 because the numbered list prints `12. [edit] Name` and the model answered with that
 * role as `locator.kind`. These only rename fields. Every ref, revision, focus, intent and approval gate runs afterwards.
 */
type Fields = Record<string, unknown>;

/** Control roles the numbered list prints. The ref alone names the control; the role here is never used to find one. */
const ROLE_KINDS = new Set(["edit", "text", "button", "link", "hyperlink", "combobox", "menuitem", "tab", "tabitem", "listitem", "checkbox", "radiobutton", "document"]);
const LOCATOR_FIELDS = ["locator", "at", "from", "to"];
/** The only actions that take a `locator`; a ref on any other action stays put so the strict schema refuses it. */
const LOCATOR_ACTIONS = new Set(["click", "text", "text_then_enter", "select_text"]);
/** text_then_enter's own bound. */
const MAX_SUBMIT_TEXT = 500;

const fieldsOf = (value: unknown): Fields | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Fields : undefined;
const isRef = (value: unknown): value is string | number => typeof value === "string" || (typeof value === "number" && Number.isSafeInteger(value));

function canonicalLocator(value: unknown, revision: unknown): unknown {
  if (isRef(value)) return canonicalLocator({ kind: "element", ref: value }, revision);
  const raw = fieldsOf(value);
  if (!raw) return value;
  const { type, ...rest } = raw;
  const locator: Fields = raw.kind === undefined && typeof type === "string" ? { ...rest, kind: type } : raw;
  if (!isRef(locator.ref)) return locator;
  const kind = locator.kind === undefined ? "element" : typeof locator.kind === "string" && ROLE_KINDS.has(locator.kind.toLowerCase()) ? "element" : locator.kind;
  if (kind !== "element") return locator;
  return { ...locator, kind, ref: String(locator.ref), ...(locator.snapshotId === undefined && typeof revision === "string" ? { snapshotId: revision } : {}) };
}

/** Locator spellings, then `submit: true` on one exact field replacement, which is text_then_enter: set, verify, confirm focus, Enter. */
export function normalizeActionAliases(input: Fields): Fields {
  const action = { ...input };
  if (typeof action.kind === "string" && LOCATOR_ACTIONS.has(action.kind) && action.locator === undefined) {
    for (const alias of ["element", "ref"]) {
      if (action[alias] === undefined || action.locator !== undefined) continue;
      action.locator = action[alias];
      delete action[alias];
    }
  }
  for (const name of LOCATOR_FIELDS) if (action[name] !== undefined) action[name] = canonicalLocator(action[name], action.targetRevision);
  if (action.kind !== "text" || typeof action.submit !== "boolean") return action;
  const { submit, mode, ...rest } = action;
  if (!submit) return { ...rest, ...(mode === undefined ? {} : { mode }) };
  const exactReplacement = mode === "replace" && fieldsOf(action.locator)?.kind === "element"
    && action.targetPopup === undefined && typeof action.text === "string" && action.text.length <= MAX_SUBMIT_TEXT;
  return exactReplacement ? { ...rest, kind: "text_then_enter" } : action;
}

/** m9r_stage_action spellings: `destinationPath` for save_as's `path` (always the app view), and `key` for press_key. */
export function normalizeStageActionWire(value: unknown): unknown {
  const action = fieldsOf(value);
  if (action?.kind === "key") return { ...action, kind: "press_key" };
  if (action?.kind !== "save_as") return value;
  const { destinationPath, ...rest } = action;
  return { view: "app", ...rest, ...(destinationPath === undefined ? {}
    : rest.path === undefined || rest.path === destinationPath ? { path: destinationPath } : { destinationPath }) };
}
