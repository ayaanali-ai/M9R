/**
 * Section 6-5: m9r_stage_action used to serialize the whole post-action tree (T809: 14 calls, 374 KB), and because none of
 * it was registered as an observation, the model paid for a full m9r_computer_observe walk after every click. These two
 * helpers hand that already-read tree to the normal numbered observation and drop the raw copy from the answer.
 */
type Fields = Record<string, unknown>;
export interface StageActionReply { result?: unknown; recovery?: unknown }

const fieldsOf = (value: unknown): Fields | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Fields : undefined;
const hasTree = (value: unknown): value is Fields => Array.isArray(fieldsOf(value)?.elements) && fieldsOf(value)!.scope !== "desktop";

/**
 * The fresh app-window tree this answer already carries, shaped as a capture. Undefined when there is none, or when it shows a
 * different window than the one addressed (a popup, or a replacement window that needs its own handle).
 * `withPixels` is false when the answer will not deliver the image, so point input is never offered on unseen pixels.
 */
export function stageActionTree(reply: StageActionReply, withPixels: boolean): Fields | undefined {
  const result = fieldsOf(reply.result);
  const recovery = fieldsOf(reply.recovery);
  if (result?.nextAppWindow || recovery?.nextAppWindow || result?.captureScope === "popup") return undefined;
  const source = [result?.capture, result?.fallbackCapture, recovery?.kind === "capture_refreshed" ? recovery.capture : undefined]
    .map(fieldsOf).find((capture) => hasTree(capture?.structure))
    ?? (hasTree(result) ? { ...fieldsOf(result.fallbackCapture), capturedAt: result.capturedAt, structure: result } : undefined);
  if (!source) return undefined;
  // "on-request": formatting an answer must never trigger another screenshot.
  const { fallbackCapture: _pixels, ...structure } = source.structure as Fields;
  return { ...source, ...(withPixels ? {} : { dataUrl: "" }), structure: { ...structure, visualFallback: "on-request" } };
}

function withoutTree(value: unknown): unknown {
  const capture = fieldsOf(value);
  if (!capture) return value;
  const { structure: _structure, controls: _controls, controlsTruncated: _truncated, ...rest } = capture;
  return rest;
}

/** The same answer with the raw tree replaced by the numbered observation. Receipts, outcomes and popups are untouched. */
export function compactStageReply(reply: StageActionReply, observed: { target: unknown; observation: Fields }): Fields {
  const { capture: _capture, ...observation } = observed.observation;
  const result = fieldsOf(reply.result);
  const { elements: _elements, ...kept } = result ?? {};
  const recovery = fieldsOf(reply.recovery);
  return { ...reply,
    ...(result ? { result: { ...kept, ...(kept.capture === undefined ? {} : { capture: withoutTree(kept.capture) }),
      ...(kept.fallbackCapture === undefined ? {} : { fallbackCapture: withoutTree(kept.fallbackCapture) }) } } : {}),
    ...(recovery?.capture === undefined ? {} : { recovery: { ...recovery, capture: withoutTree(recovery.capture) } }),
    target: observed.target, observation };
}
