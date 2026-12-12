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
  verifiedAppend: boolean;
  captureHasRecoveryImage: boolean;
  /** `capture.structure.status` of the returned capture, when the native route supplied one. */
  structureStatus?: string;
}

export function shouldDeliverStageImage(input: StageImageDeliveryInput): boolean {
  if (!input.ok || input.includeScreenshot === true) return true;
  if (input.includeScreenshot === false) return false;
  if (input.semanticAction) return input.captureHasRecoveryImage;
  if (input.verifiedAppend) return false;
  if (input.actionKind === "capture") return true;
  return input.structureStatus !== "complete";
}
