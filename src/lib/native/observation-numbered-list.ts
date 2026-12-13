/**
 * Section 6-2: the compact numbered interactive list handed to the model in place of the verbose controls + structure.elements arrays.
 * A control keeps its number for as long as the window's memory holds it, and no number is ever given to a different control. Numbers map straight
 * to the existing control refs, so an action can pass either the short number or the long ref through the same locator schema.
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
const MAX_REMEMBERED_NUMBERS = 2_000;
/** One window's numbers. `next` only grows; `issued` is the bounded memory of which control each number names. */
export interface WindowNumbering { next: number; issued: Map<string, string> }
export const createWindowNumbering = (): WindowNumbering => ({ next: 1, issued: new Map() });

/** Windows can recycle a native identity for another list row, so the role and label must match too. No native identity, no key. */
function identityKey(control: NumberedControlInput): string | undefined {
  return control.stableIdentity ? JSON.stringify([control.stableIdentity, control.role ?? "", control.label ?? ""]) : undefined;
}

function numberFor(control: NumberedControlInput, numbering: WindowNumbering, ambiguous: ReadonlySet<string>): string {
  const key = identityKey(control);
  const known = key === undefined ? undefined : numbering.issued.get(key);
  if (key !== undefined) numbering.issued.delete(key);
  if (key === undefined || ambiguous.has(control.stableIdentity!)) return String(numbering.next++);
  const number = known ?? String(numbering.next++);
  numbering.issued.set(key, number);
  return number;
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

export function buildNumberedList(controls: readonly NumberedControlInput[], options: { viewport?: { x: number; y: number; width: number; height: number }; numbering?: WindowNumbering } = {}): NumberedList {
  const numbering = options.numbering ?? createWindowNumbering();
  const identities = new Set<string>(); const ambiguous = new Set<string>();
  for (const { stableIdentity } of controls) if (stableIdentity) (identities.has(stableIdentity) ? ambiguous : identities).add(stableIdentity);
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
    if (lines.length >= MAX_NUMBERED) { omittedNoise++; continue; }
    const number = numberFor(control, numbering, ambiguous);
    byNumber.set(number, control.ref);
    const states = [control.focused ? "focused" : "", control.selected ? "selected" : "", control.enabled === false ? "disabled" : "",
      control.canReplaceValue ? "editable" : "", control.valueRedacted ? "value hidden" : ""].filter(Boolean);
    const shownLabel = label ? label.slice(0, MAX_LABEL) : "(unlabeled)";
    const value = control.valueRedacted || control.value === undefined ? undefined : control.value.replace(/\s+/g, " ").trim().replaceAll('"', "'");
    const shownValue = value === undefined ? "" : ` "${value.slice(0, MAX_VALUE)}${value.length > MAX_VALUE ? "…" : ""}"`;
    lines.push(`${number}. [${(role || "control").toLowerCase().replace(/\s+/g, "-")}] ${shownLabel}${shownValue}${states.length ? ` (${states.join(", ")})` : ""}`);
  }
  while (numbering.issued.size > MAX_REMEMBERED_NUMBERS) numbering.issued.delete(numbering.issued.keys().next().value!);
  return { text: lines.join("\n"), byNumber, shown: lines.length, omittedOffscreen, omittedNoise };
}

/** An earlier number resolves only to the one enabled control that still has the same native identity, role and label. */
export function recallNumber(numbering: WindowNumbering | undefined, number: string, controls: Iterable<NumberedControlInput>): string | undefined {
  const key = [...numbering?.issued ?? []].find(([, issued]) => issued === number)?.[0];
  if (key === undefined) return undefined;
  const all = [...controls];
  const match = all.find((control) => identityKey(control) === key);
  return match && match.enabled !== false && all.filter((control) => control.stableIdentity === match.stableIdentity).length === 1 ? match.ref : undefined;
}

/** A bare integer is a numbered-list reference; everything else is a normal control ref. */
export function isNumberedRef(ref: string): boolean {
  return /^[1-9]\d{0,8}$/.test(ref);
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
