import { createHash } from "node:crypto";
import type { NativeWindowStructureElement } from "./windows-desktop-stage";

function providerIdentity(element: NativeWindowStructureElement) {
  return { automationId: element.automationId, role: element.role, className: element.className };
}
function canonicalIdentity(element: NativeWindowStructureElement): string {
  return JSON.stringify(providerIdentity(element));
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
  // Providers without RuntimeId have only weak evidence. Retain the full
  // semantic/path comparison there and never pretend a mutable label is a
  // strong identity by itself.
  return JSON.stringify(observed.path) === JSON.stringify(current.path)
    && current.role === observed.role && current.className === observed.className
    && current.automationId === observed.automationId && current.label === observed.label;
}

/** The nearest exposed document owns the field even when one window hosts several documents. */
export function nativeDocumentAncestor(element: NativeWindowStructureElement,
  elements: Iterable<NativeWindowStructureElement>): NativeWindowStructureElement | undefined {
  let nearest: NativeWindowStructureElement | undefined;
  for (const candidate of elements) {
    if (candidate.role.toLowerCase() !== "document" || candidate.path.length >= element.path.length
      || (nearest && candidate.path.length <= nearest.path.length)) continue;
    if (candidate.path.every((segment, index) => element.path[index] === segment)) nearest = candidate;
  }
  return nearest;
}
