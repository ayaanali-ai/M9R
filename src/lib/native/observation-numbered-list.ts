/**
 * Section 6-2: the compact numbered interactive list handed to the model in place of the verbose controls + structure.elements arrays.
 * Numbers keep counting across observations of one window, so no number is reused for another control, and map straight to the existing control
 * refs, so an action can pass either the short number or the long ref through the same locator schema.
 */
export interface NumberedControlInput {
  ref: string;
  role?: string;
  label?: string;
  enabled?: boolean;
  selected?: boolean;
  focused?: boolean;
  actions?: readonly string[];
  canReplaceValue?: boolean;
  stableIdentity?: string;
  /** Current field contents; never rendered when valueRedacted. */
  value?: string;
  valueRedacted?: boolean;
  rect?: { x: number; y: number; width: number; height: number };
}

export interface NumberedList {
  text: string;
  /** "1" -> control ref. Authoritative resolver for numeric locator refs of this observation. */
  byNumber: Map<string, string>;
  shown: number;
  omittedOffscreen: number;
  omittedNoise: number;
}

const MAX_NUMBERED = 400;
const MAX_NUMBER = 9_999;
/** Where the next observation of the same target starts numbering: the list never reuses a number until the counter wraps. */
export function nextNumberStart(list: NumberedList, startAt: number): number {
  const next = startAt + list.shown;
  return next > MAX_NUMBER - MAX_NUMBERED ? 1 : next;
}
const MAX_LABEL = 100;
const MAX_VALUE = 100;
const MIN_VIEWPORT_WIDTH = 200;
const MIN_VIEWPORT_HEIGHT = 100;
/** Roles whose visible text carries state the agent reads (a display, an editor, a status bar), even though they are not clickable. */
const STATE_ROLES = /^(?:text|edit|document|statusbar|status|title|header|label|static)$/i;
const ROOT_ROLES = /^(?:window|pane|titlebar|application)$/i;

function intersects(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function buildNumberedList(controls: readonly NumberedControlInput[], options: { viewport?: { x: number; y: number; width: number; height: number }; startAt?: number } = {}): NumberedList {
  const first = Math.max(1, Math.floor(options.startAt ?? 1));
  // Prune off-screen controls only against a plausible window rect: a degenerate root rect must never hide a real control.
  const root = controls.find((control) => /^window$/i.test(control.role ?? "") && control.rect && control.rect.width >= MIN_VIEWPORT_WIDTH && control.rect.height >= MIN_VIEWPORT_HEIGHT)?.rect;
  const viewport = options.viewport ?? root;
  const byNumber = new Map<string, string>();
  const lines: string[] = [];
  let omittedOffscreen = 0;
  let omittedNoise = 0;
  for (const control of controls) {
    const role = (control.role ?? "").trim();
    const label = (control.label ?? "").replace(/\s+/g, " ").trim();
    const actionable = Boolean(control.canReplaceValue) || (control.actions?.length ?? 0) > 0;
    const stateful = STATE_ROLES.test(role) && label.length > 0;
    if (ROOT_ROLES.test(role) && !actionable) { omittedNoise++; continue; }
    if (!actionable && !stateful) { omittedNoise++; continue; }
    if (viewport && control.rect && control.rect.width > 0 && control.rect.height > 0 && !intersects(control.rect, viewport)) { omittedOffscreen++; continue; }
    if (lines.length >= MAX_NUMBERED || first + lines.length > MAX_NUMBER) { omittedNoise++; continue; }
    const number = String(first + lines.length);
    byNumber.set(number, control.ref);
    const states = [control.focused ? "focused" : "", control.selected ? "selected" : "", control.enabled === false ? "disabled" : "",
      control.canReplaceValue ? "editable" : "", control.valueRedacted ? "value hidden" : ""].filter(Boolean);
    const shownLabel = label ? label.slice(0, MAX_LABEL) : "(unlabeled)";
    const value = control.valueRedacted || control.value === undefined ? undefined : control.value.replace(/\s+/g, " ").trim().replaceAll('"', "'");
    const shownValue = value === undefined ? "" : ` "${value.slice(0, MAX_VALUE)}${value.length > MAX_VALUE ? "…" : ""}"`;
    lines.push(`${number}. [${(role || "control").toLowerCase().replace(/\s+/g, "-")}] ${shownLabel}${shownValue}${states.length ? ` (${states.join(", ")})` : ""}`);
  }
  return { text: lines.join("\n"), byNumber, shown: lines.length, omittedOffscreen, omittedNoise };
}

/** What a number named when it was shown, so it can outlive its own observation without ever pointing at a different control. */
export interface NumberedIdentity { stableIdentity: string; role?: string; label?: string }
const MAX_REMEMBERED_NUMBERS = 2_000;

/** Adds one list's numbers to the window's bounded memory of issued numbers. */
export function rememberNumbers(previous: ReadonlyMap<string, NumberedIdentity> | undefined, list: NumberedList,
  controls: readonly NumberedControlInput[]): Map<string, NumberedIdentity> {
  const byRef = new Map(controls.map((control) => [control.ref, control]));
  const next = new Map(previous);
  for (const [number, ref] of list.byNumber) {
    const control = byRef.get(ref);
    next.delete(number);
    if (control?.stableIdentity) next.set(number, { stableIdentity: control.stableIdentity, role: control.role, label: control.label });
  }
  while (next.size > MAX_REMEMBERED_NUMBERS) next.delete(next.keys().next().value!);
  return next;
}

/** An earlier number in the current revision resolves only to the one enabled control with the same native identity, role and label. */
export function recallNumber(issued: ReadonlyMap<string, NumberedIdentity> | undefined, number: string, controls: Iterable<NumberedControlInput>): string | undefined {
  const known = issued?.get(number);
  if (!known) return undefined;
  const matches = [...controls].filter((control) => control.stableIdentity === known.stableIdentity);
  const match = matches.length === 1 ? matches[0]! : undefined;
  return match && match.enabled !== false && match.role === known.role && match.label === known.label ? match.ref : undefined;
}

/** A bare small integer is a numbered-list reference; everything else is a normal control ref. */
export function isNumberedRef(ref: string): boolean {
  return /^[1-9]\d{0,3}$/.test(ref);
}

const LOCATOR_FIELDS = ["locator", "at", "from", "to"] as const;

/** Rewrites numeric element refs inside one action (click/text/scroll/drag locators) to real control refs. */
export function resolveNumberedActionRefs<T extends object>(action: T, byNumber: ReadonlyMap<string, string> | undefined, revision?: string,
  recall?: (number: string) => string | undefined):
  { action: T } | { unresolved: string } {
  let next: Record<string, unknown> | undefined;
  for (const field of LOCATOR_FIELDS) {
    const locator = (action as Record<string, unknown>)[field] as { kind?: unknown; ref?: unknown; snapshotId?: unknown } | undefined;
    if (!locator || locator.kind !== "element" || typeof locator.ref !== "string" || !isNumberedRef(locator.ref)) continue;
    // A number is only meaningful against the observation it was issued for: another snapshot's number is a stale target.
    const resolved = revision !== undefined && locator.snapshotId !== revision ? undefined : byNumber?.get(locator.ref) ?? recall?.(locator.ref);
    if (!resolved) return { unresolved: locator.ref };
    next ??= { ...(action as Record<string, unknown>) };
    next[field] = { ...locator, ref: resolved };
  }
  return { action: (next ?? action) as T };
}
