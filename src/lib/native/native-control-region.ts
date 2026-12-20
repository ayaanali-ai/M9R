import { DesktopInputNotDispatchedError } from "./desktop-input-errors";
import { createHash } from "node:crypto";
import type { NativeWindowStructureElement } from "./windows-desktop-stage";

export function checkClickIdentity(before:NativeWindowStructureElement, current?:NativeWindowStructureElement) {
  if (!current || before.role!==current.role || (before.label ?? "") !== (current.label ?? ""))
    throw new DesktopInputNotDispatchedError("The observed control changed, no click was sent. Refresh the window before clicking.", "control-changed");
  if (current.enabled === false) throw new DesktopInputNotDispatchedError("The observed control is disabled, no click was sent.", "control-disabled");
}

function canonicalIdentity(element: NativeWindowStructureElement): string {
  // Once automationId uniqueness within this generation is established below,
  // it alone is the identity. role/className can change on focus or edit
  // (e.g. a combo box toggling edit/read-only chrome) without the control
  // actually becoming a different one; baking them into the hash would split
  // one live control's lock into two unrelated regions across that mutation.
  return element.automationId;
}

/**
 * A window/process generation supplies the outer scope. Inside it, only a unique
 * semantic ValuePattern control gets an independent region. RuntimeId is required
 * as a live revalidation epoch, never used as the persistent region identity.
 * Weak/partial trees retain the whole-window mutation fence.
 */
export function nativeValueControlRegion(element: NativeWindowStructureElement,
  elements: readonly NativeWindowStructureElement[], complete: boolean): string | undefined {
  if (!complete || !element.enabled || !element.actions?.setValue || !element.runtimeId?.length || !element.automationId.trim()) return undefined;
  const identity = canonicalIdentity(element);
  // Require window-wide uniqueness rather than baking mutable ancestor/index
  // paths into the key. A reparented live field must retain the same lock.
  const twins = elements.filter((candidate) => candidate.automationId === element.automationId);
  if (twins.length !== 1) return undefined;
  return `uia-value-${createHash("sha256").update(identity).digest("hex").slice(0, 32)}`;
}

export function sameNativeControlEpoch(observed: NativeWindowStructureElement, current: NativeWindowStructureElement): boolean {
  // RuntimeId is scoped by the caller to the same process generation and exact
  // window. When it is available, it is the identity; mutable role metadata,
  // automation names, labels, and tree positions must not veto a same-element
  // re-resolution. Enabled state is checked by the dispatch caller.
  if (observed.runtimeId?.length) return JSON.stringify(observed.runtimeId) === JSON.stringify(current.runtimeId);
  // Providers without RuntimeId have only weak evidence: a positional
  // Win32/MSAA path plus role/className. Don't also hard-require the label --
  // a legitimately mutating accessible name (e.g. on focus or edit) would
  // otherwise veto an identity that automationId already confirms. Fall back
  // to the label only when neither side has an automationId to compare.
  if (JSON.stringify(observed.path) !== JSON.stringify(current.path)
    || current.role !== observed.role || current.className !== observed.className) return false;
  if (observed.automationId.trim() && current.automationId.trim()) return observed.automationId === current.automationId;
  return (current.label ?? "") === (observed.label ?? "");
}

/**
 * The nearest exposed document owns the field even when one window hosts
 * several documents. A document-role control is its own nearest ancestor
 * (e.g. Win11 Notepad's `RichEditD2DPT`, which is simultaneously the
 * value-editable field and the document) -- excluding the element itself
 * (`path.length > element.path.length` instead of `>=`) would silently
 * bypass `verifyDocument` for every such self-document control.
 */
export function nativeDocumentAncestor(element: NativeWindowStructureElement,
  elements: Iterable<NativeWindowStructureElement>): NativeWindowStructureElement | undefined {
  let nearest: NativeWindowStructureElement | undefined;
  for (const candidate of elements) {
    if (candidate.role.toLowerCase() !== "document" || candidate.path.length > element.path.length
      || (nearest && candidate.path.length <= nearest.path.length)) continue;
    if (candidate.path.every((segment, index) => element.path[index] === segment)) nearest = candidate;
  }
  return nearest;
}

export function nativeElementActions(element: NativeWindowStructureElement): string[] {
  return [
    ...(element.actions?.invoke ? ["invoke"] : []),
    ...(element.actions?.select ? ["select"] : []),
    ...(element.actions?.toggle ? ["toggle"] : []),
    ...(element.actions?.legacy ? ["click"] : []),
    ...(element.actions?.setValue ? ["set_value"] : []),
    ...(element.actions?.readValue ? ["read_value"] : []),
    ...(element.actions?.scroll ? ["scroll"] : []),
  ];
}

type RootedRead = (root: { path: number[]; runtimeId: number[] }) => Promise<{ elements: NativeWindowStructureElement[] }>;

/**
 * Re-read one observed control where it was seen. The native host walks to its path and refuses unless the RuntimeId
 * there is still the observed one, so this proves identity as strictly as finding it in a whole-window walk, which
 * costs 4-9 s in a browser. With `document`, the page that owned the control must also still be the same element.
 * Undefined means "not proven here" (moved, replaced, disabled, no RuntimeId): the caller must then walk the whole
 * window, which alone decides a refusal.
 */
export async function readObservedControl(observed: NativeWindowStructureElement, read: RootedRead,
  document?: NativeWindowStructureElement): Promise<NativeWindowStructureElement | undefined> {
  const exact = async (control: NativeWindowStructureElement) => {
    if (!control.runtimeId?.length) return undefined;
    const { elements } = await read({ path: control.path, runtimeId: control.runtimeId });
    return elements.length === 1 && sameNativeControlEpoch(control, elements[0]!) ? elements[0] : undefined;
  };
  try {
    if (document && !sameNativeControlEpoch(document, observed) && !await exact(document)) return undefined;
    const current = await exact(observed);
    return current?.enabled ? current : undefined;
  } catch { return undefined; }
}
