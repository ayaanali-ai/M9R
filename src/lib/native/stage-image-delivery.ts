type Tree = Record<string,unknown> | undefined;

// A toolbar can survive a truncated page read. It says nothing about the new page.
export function browserPixels(tree:Tree,status=tree?.status,initial=false){
  return tree?.browserWindow===true && !tree.chrome && (initial || status!=="complete");
}

export function usableActionTree(parent:string|undefined,status:unknown,capture:Tree,unlabeled:boolean,elements:Record<string,unknown>[]){
  return parent==="action" && status==="partial" && !unlabeled &&
    !(capture?.dataUrl && (!capture.width || !capture.height)) &&
    elements.some(el=>el.enabled!==false && el.label && el.ref);
}

export function publicTab(tree:Tree){
  return tree?.browserWindow===true && typeof tree.selectedTabRef==="string" && /^[a-f0-9]{24}$/.test(tree.selectedTabRef)
    ? {selectedTabRef:tree.selectedTabRef} : {};
}

/**
 * Section 6-3B: decides whether a legacy m9r_stage_action response carries pixels back to the model.
 * Live Notepad Save As (T796/T797) attached a 68-130 KB PNG after every key press and a 248 KB window+popup pair, even
 * though each response already held a complete UIA structure. Pixels stay the default only when the structured
 * evidence cannot be trusted: a failure, an explicit request, an explicit capture, or a capture whose structure is
 * partial, unavailable or absent.
 */
export interface StageImageDeliveryInput {
  ok: boolean;
  includeScreenshot?: boolean;
  semanticAction: boolean;
  actionKind: string;
  /** The host read the edited field back and it holds exactly the requested text. */
  verifiedEdit: boolean;
  captureHasRecoveryImage: boolean;
  /** `capture.structure.status` of the returned capture, when the native route supplied one. */
  structureStatus?: string;
}

export function shouldDeliverStageImage(input: StageImageDeliveryInput): boolean {
  if (!input.ok || input.includeScreenshot === true) return true;
  if (input.includeScreenshot === false) return false;
  if (input.verifiedEdit) return false;
  if (input.semanticAction) return input.captureHasRecoveryImage;
  if (input.actionKind === "capture") return true;
  return input.structureStatus !== "complete";
}

/**
 * The same rule for m9r_computer_action. A successful action whose window has a complete tree sends no pixels, however
 * it was addressed: a point click or a visually observed target used to attach 68-921 KB every time. An owned popup has
 * no tree of its own, so its pixels are its only evidence. Pass includeScreenshot to judge a canvas or visual effect.
 */
export function shouldDeliverActionImage(input: { includeScreenshot: boolean; failed: boolean; popupOpen: boolean; effectVerified: boolean; partialUsable?: boolean; structureStatus?: unknown }): boolean {
  return input.includeScreenshot || input.failed || input.popupOpen || (!input.effectVerified && input.structureStatus !== "complete" && !(input.structureStatus === "partial" && input.partialUsable));
}
