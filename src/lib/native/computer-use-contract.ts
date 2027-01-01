import { z } from "zod";
import { normalizeActionAliases } from "./action-wire-aliases";
import { isKeyName } from "./key-names";

/**
 * Provider-neutral wire contract shared by native desktop, browser-chrome,
 * and website routes. Target-specific metadata stays opaque to callers.
 */

const opaqueRef = z.string().min(1).max(512);
const observationRevision = z.string().min(1).max(128);
const timestampMs = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const computerUseCapabilitySchema = z.enum([
  "observe.screenshot",
  "observe.accessibility",
  "observe.dom",
  "input.click.element",
  "input.click.point",
  "input.click.middle",
  "input.click.right",
  "input.click.double.element",
  "input.click.double.point",
  "input.text.insert",
  "input.text.replace",
  "input.key",
  "input.select-text.all",
  "input.select-text.text",
  "input.scroll.pixel.horizontal",
  "input.scroll.pixel.vertical",
  "input.scroll.line.horizontal",
  "input.scroll.line.vertical",
  "input.scroll.page.horizontal",
  "input.scroll.page.vertical",
  "input.drag",
  "input.drag.duration",
  "input.focus",
  "input.shared-os",
  "browser.navigate",
  "browser.tabs",
  "window.frame",
  "window.state",
  "menu.invoke",
  "clipboard.read",
  "clipboard.write",
  "system.display-brightness",
  "system.output-audio",
  "system.media",
  "system.microphone",
]);

const targetIdentity = {
  targetId: opaqueRef,
  revision: observationRevision,
  observedAt: timestampMs,
  capabilities: z.array(computerUseCapabilitySchema).max(32)
    .refine((values) => new Set(values).size === values.length, "Target capabilities must be unique."),
};

/** A target is a snapshot-scoped identity, not a display name or raw coordinate. */
export const computerUseTargetSchema = z.discriminatedUnion("kind", [
  z.object({
    ...targetIdentity,
    kind: z.literal("desktop"),
  }).strict(),
  z.object({
    ...targetIdentity,
    kind: z.literal("desktop-window"),
    windowRef: opaqueRef,
    processId: z.number().int().min(1).max(0xffff_ffff).optional(),
  }).strict(),
  z.object({
    ...targetIdentity,
    kind: z.literal("browser-chrome"),
    browserInstanceId: opaqueRef.optional(),
  }).strict(),
  z.object({
    ...targetIdentity,
    kind: z.literal("browser-tab"),
    browserInstanceId: opaqueRef.optional(),
    tabId: opaqueRef.optional(),
    url: z.string().max(4096).optional(),
  }).strict(),
  z.object({
    ...targetIdentity,
    kind: z.literal("browser-frame"),
    browserInstanceId: opaqueRef.optional(),
    tabId: opaqueRef.optional(),
    frameId: opaqueRef.optional(),
    origin: z.string().max(2048).optional(),
  }).strict(),
  z.object({
    ...targetIdentity,
    kind: z.literal("web-element"),
    browserInstanceId: opaqueRef.optional(),
    tabId: opaqueRef.optional(),
    frameId: opaqueRef.optional(),
    documentId: opaqueRef.optional(),
    snapshotId: opaqueRef,
    elementRef: opaqueRef,
  }).strict(),
]);

const coordinate = z.number().int().min(-65_536).max(65_535);
const pointLocatorSchema = z.object({
  kind: z.literal("point"),
  x: coordinate,
  y: coordinate,
  coordinateSpace: z.enum(["target-local", "desktop-screen", "page-viewport"]),
}).strict().superRefine((point, context) => {
  if (point.coordinateSpace !== "desktop-screen" && (point.x < 0 || point.y < 0 || point.x > 16_383 || point.y > 16_383)) {
    context.addIssue({ code: "custom", path: ["coordinateSpace"], message: "Local and viewport coordinates must be nonnegative and within the captured target." });
  }
});

export const computerUseLocatorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("element"), ref: opaqueRef, snapshotId: opaqueRef }).strict(),
  pointLocatorSchema,
]);

const textValue = z.string().min(1).max(5_000)
  .regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+$/, "Text contains unsupported control characters.");
const MODIFIER_NAMES: Record<string, "Control" | "Alt" | "Shift" | "Meta" | "Win"> = { ctrl: "Control", control: "Control", alt: "Alt", shift: "Shift", meta: "Meta", win: "Win" };

/** "Ctrl+Shift+S" as canonical modifiers plus one key; undefined when a prefix is not a known modifier. */
export function parseKeyChord(chord: string): { key: string; modifiers: Array<"Control" | "Alt" | "Shift" | "Meta" | "Win"> } | undefined {
  // A "+" that ends the text is the plus key itself: "+", or "Ctrl++".
  const plus = chord === "+" || chord.endsWith("++");
  const parts = (plus ? chord.slice(0, -1) : chord).split("+");
  const key = plus ? (parts.pop(), "+") : parts.pop()!;
  const modifiers = parts.map((part) => MODIFIER_NAMES[part.toLowerCase()]);
  if (!key || modifiers.some((modifier) => !modifier) || new Set(modifiers).size !== modifiers.length) return undefined;
  return { key, modifiers: modifiers as Array<"Control" | "Alt" | "Shift" | "Meta" | "Win"> };
}

/** These press whatever holds focus, so each must be its own action, checked against a fresh observation. */
export const isActivationKey = (key: string): boolean => ["enter", "return", "space"].includes(key.toLowerCase());

/**
 * Accept spellings with exactly one possible meaning: a JSON-serialized action, a chord inside `key`, modifier
 * aliases and case, and the locator and submit spellings in action-wire-aliases.ts. Anything else is left for the schema to refuse.
 */
export function normalizeComputerUseActionWire(value: unknown): unknown {
  if (typeof value === "string") {
    try { const parsed: unknown = JSON.parse(value); return parsed !== null && typeof parsed === "object" ? normalizeComputerUseActionWire(parsed) : value; }
    catch { return value; }
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  const action = normalizeActionAliases(value as Record<string, unknown>);
  // Some providers encode a single shortcut as a flat key list. Normalize before
  // policy checks so the approved chord and the dispatched chord are identical.
  if (action.kind === "keys" && Array.isArray(action.keys)) {
    const keys:unknown[]=action.keys;
    if(keys.length>=2 && keys.length<=4 &&
      keys.slice(0,-1).every(k=>typeof k==="string" && Object.hasOwn(MODIFIER_NAMES,k.toLowerCase())) &&
      typeof keys.at(-1)==="string" && isKeyName(keys.at(-1)) &&
      !Object.hasOwn(MODIFIER_NAMES,String(keys.at(-1)).toLowerCase()))
      return {...action,keys:[keys.join("+")]};
  }
  if (action.kind !== "key") return action;
  if (Array.isArray(action.modifiers)) action.modifiers = action.modifiers.map((item) => typeof item === "string" ? MODIFIER_NAMES[item.toLowerCase()] ?? item : item);
  const chord = typeof action.key === "string" && action.modifiers === undefined && action.key.includes("+") ? parseKeyChord(action.key) : undefined;
  return chord ? { ...action, ...chord } : action;
}

const navigationUrl = z.string().max(4096).url().refine((value) => {
  const protocol = new URL(value).protocol;
  return protocol === "http:" || protocol === "https:";
}, "Navigation only accepts HTTP or HTTPS URLs.");

/** Durable user boundary carried with an action; it is provider-neutral and
 * enforced before any native input is dispatched. */
export const computerUseIntentSchema = z.object({
  mode: z.enum(["explain", "prepare", "advance", "submit"]),
  allowAdvance: z.boolean(),
  allowSubmit: z.boolean(),
  // Optional and separate from allowSubmit: granted only for the one Enter
  // keystroke that commits a URL-bar navigation, never for clicking an actual
  // submit/send control. Optional so an intent object carried over from
  // before this field existed still validates.
  allowNavigationCommit: z.boolean().optional(),
}).strict();

export const computerUsePostconditionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("url-equals"), url: navigationUrl }).strict(),
    z.object({ kind: z.literal("visible-text-contains"), text: textValue }).strict(),
    z.object({ kind: z.literal("accessible-control-selected"), label: z.string().min(1).max(160),
      role: z.string().min(1).max(80).optional(), selected: z.boolean() }).strict(),
  z.object({
    kind: z.literal("accessible-control-present"),
    role: z.string().min(1).max(80).optional(),
    label: z.string().min(1).max(160).optional(),
  }).strict(),
]).superRefine((condition, context) => {
  if (condition.kind === "accessible-control-present" && condition.role === undefined && condition.label === undefined) {
    context.addIssue({ code: "custom", path: ["label"], message: "Match an accessible control by role, label, or both." });
  }
});

const actionEnvelope = {
  operationId: z.string().regex(/^[a-zA-Z0-9._:-]{1,128}$/),
  targetId: opaqueRef,
  /** Binds the request to the exact observation used to plan it. */
  targetRevision: observationRevision,
  /** Attach pixels to the action response when visual confirmation is useful. */
  includeScreenshot: z.boolean().optional(),
  /** Optional generic postcondition. Only a fresh observable match can produce a verified result. */
  postcondition: computerUsePostconditionSchema.optional(),
  /** Optional durable intent boundary from m9r_computer_intent. */
  intent: computerUseIntentSchema.optional(),
};

export const computerUseActionSchema = z.discriminatedUnion("kind", [
  z.object({ ...actionEnvelope, kind: z.literal("observe") }).strict(),
  z.object({ ...actionEnvelope, kind: z.literal("focus") }).strict(),
  z.object({ ...actionEnvelope, kind: z.literal("browser_tab"), operation: z.enum(["select", "close"]) }).strict(),
  z.object({
    ...actionEnvelope,
    kind: z.literal("system_control"),
    control: z.enum(["display_brightness", "output_audio", "media", "microphone"]),
    action: z.enum(["get", "set", "increase", "decrease", "mute", "unmute", "play_pause", "next", "previous"]),
    value: z.number().int().min(0).max(100).optional(),
    step: z.number().int().min(1).max(50).optional(),
  }).strict().superRefine((action, context) => {
    const allowed = action.control === "media" ? ["play_pause", "next", "previous"]
      : action.control === "display_brightness" ? ["get", "set", "increase", "decrease"]
        : ["get", "set", "increase", "decrease", "mute", "unmute"];
    if (!allowed.includes(action.action)) context.addIssue({ code: "custom", path: ["action"], message: `That action is not supported for ${action.control}.` });
    if (action.action === "set" && action.value === undefined) context.addIssue({ code: "custom", path: ["value"], message: "Set requires a level from 0 to 100." });
    if (action.action !== "set" && action.value !== undefined) context.addIssue({ code: "custom", path: ["value"], message: "Only set accepts an explicit level." });
    if (["increase", "decrease"].includes(action.action)) {
      // The default step is 10 when omitted.
    } else if (action.step !== undefined) context.addIssue({ code: "custom", path: ["step"], message: "Only increase and decrease accept a step." });
  }),
  z.object({
    ...actionEnvelope,
    kind: z.literal("click"),
    locator: computerUseLocatorSchema,
    button: z.enum(["left", "middle", "right"]).default("left"),
    count: z.union([z.literal(1), z.literal(2)]).default(1),
    // Explicit per-action foreground delivery is an owner-authorized rung,
    // not an automatic retry or standing mode. It requires input.shared-os
    // to be advertised by the exact desktop-window target.
    confirmFocusForeground: z.boolean().optional(),
    // Targets the exact app's currently owned popup window (a Windows error
    // dialog, a Save As box -- listed as `ownedPopups` on a prior
    // observation) instead of the app's own window. Point coordinates are
    // relative to that popup's own capture, not the app window's.
    targetPopup: z.boolean().optional(),
  }).strict().superRefine((action, context) => {
    if (action.count === 2 && action.button !== "left") {
      context.addIssue({ code: "custom", path: ["button"], message: "Double-click is defined as two left-button activations." });
    }
    if (action.targetPopup && action.locator.kind !== "point") {
      context.addIssue({ code: "custom", path: ["locator"], message: "A popup-targeted click requires a point locator; popups have no observed element references." });
    }
  }),
  z.object({
    ...actionEnvelope,
    kind: z.literal("text"),
    /** insert preserves existing content; replace explicitly replaces the field value. */
    mode: z.enum(["insert", "replace"]),
    text: textValue,
    /** Browser routes require an explicit fresh field ref; desktop routes may use current caret focus. */
    locator: computerUseLocatorSchema.optional(),
    confirmFocusForeground: z.boolean().optional(),
    /** Send caret insertion to the selected app's current owned popup, after a popup-targeted click. */
    targetPopup: z.boolean().optional(),
    submit: z.boolean().optional().describe("With mode:'replace' and an element locator: set the field, verify its exact value and focus, then press Enter, all in one action. Enter is not sent if either check fails. Text up to 500 characters."),
  }).strict().superRefine((action, context) => {
    // The wire step already turned a valid submit into text_then_enter, so one that is still here was not valid.
    if (action.submit) {
      context.addIssue({ code: "custom", path: ["submit"], message: "Nothing was sent. submit:true needs mode:'replace', an element locator, no popup, and at most 500 characters of text." });
    }
    if (action.confirmFocusForeground && action.mode !== "insert") {
      context.addIssue({ code: "custom", path: ["confirmFocusForeground"], message: "Foreground delivery is only valid for caret insertion, not whole-field replacement." });
    }
    if (action.targetPopup && (action.mode !== "insert" || action.locator !== undefined)) {
      context.addIssue({ code: "custom", path: ["targetPopup"], message: "Popup text insertion uses the caret selected by a preceding popup-targeted click; it does not accept an app-window locator or replace mode." });
    }
  }),
  z.object({
    ...actionEnvelope,
    kind: z.literal("text_then_enter"),
    /** A bounded two-step desktop batch: with a locator, set that exact field, confirm it holds focus, then press Enter; without one, insert at the confirmed caret. */
    locator: computerUseLocatorSchema.optional(),
    text: z.string().min(1).max(500)
      .regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+$/, "Text contains unsupported control characters."),
    confirmFocusForeground: z.boolean().optional(),
  }).strict(),
  z.object({
    ...actionEnvelope,
    kind: z.literal("key"),
    key: z.string().min(1).max(32).regex(/^(?:[\w-]+|[!-~])$/, "Use one key name, with Ctrl/Alt/Shift/Win in modifiers; for several keys in a row use kind:'keys'."),
    // "Win" is the actual OS modifier key on Windows (Win+E, Win+D, Win+L, ...). It is not
    // an alias of "Meta" downstream -- task-stage-actions.ts's KEY_NAMES and mcp-server.ts's
    // press_key schema already treat them as distinct supported key names -- so it must be
    // offered explicitly rather than asking the agent to guess "Meta" means the Windows key.
    modifiers: z.array(z.enum(["Control", "Alt", "Shift", "Meta", "Win"])).max(3)
      .refine((values) => new Set(values).size === values.length, "Key modifiers must be unique.").optional(),
    confirmFocusForeground: z.boolean().optional(),
    // Sends the key/hotkey to the exact app's currently owned popup window
    // instead of the app's own window. See `targetPopup` on "click".
    targetPopup: z.boolean().optional(),
  }).strict(),
  z.object({
    ...actionEnvelope,
    kind: z.literal("keys"),
    /** Up to eight chords pressed in order in one exact app window, such as ["Ctrl+A", "Delete"] or ["1", "2", "+", "3", "="]. */
    keys: z.array(z.string().min(1).max(48)
      .refine(chord=>!Object.hasOwn(MODIFIER_NAMES,parseKeyChord(chord)?.key.toLowerCase()??""),"Group modifiers with their key in one chord, for example Ctrl+T.")
      .refine((chord) => isKeyName(parseKeyChord(chord)?.key), "Each item is one key, optionally with Ctrl+, Alt+, Shift+ or Win+ before it.")
      .refine((chord) => !isActivationKey(parseKeyChord(chord)?.key ?? ""), "Enter and Space activate whatever has focus, so they cannot be in a sequence. Nothing was sent. Send the same list without it, then press it as its own kind:'key' action, or use submit:true when filling a field."))
      .min(1).max(8)
      .describe("1 to 8 keys or chords pressed in order. Never put Enter, Return or Space in this list: the whole list is refused and nothing is pressed. End a calculation with \"=\", fill a field with submit:true, or press Enter afterwards as its own kind:'key' action."),
    confirmFocusForeground: z.boolean().optional(),
  }).strict(),
  z.object({
    ...actionEnvelope,
    kind: z.literal("select_text"),
    locator: computerUseLocatorSchema,
    selection: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("all") }).strict(),
      z.object({ kind: z.literal("text"), text: textValue, occurrence: z.number().int().min(0).max(100).optional() }).strict(),
    ]),
  }).strict(),
  z.object({
    ...actionEnvelope,
    kind: z.literal("scroll"),
    unit: z.enum(["pixel", "line", "page"]),
    deltaX: z.number().int().min(-16_383).max(16_383),
    deltaY: z.number().int().min(-16_383).max(16_383),
    at: computerUseLocatorSchema.optional(),
    // One explicit foreground delivery for this one scroll action.
    confirmFocusForeground: z.boolean().optional(),
  }).strict().superRefine((action, context) => {
    if (action.deltaX === 0 && action.deltaY === 0) {
      context.addIssue({ code: "custom", path: ["deltaY"], message: "Scroll must move at least one axis." });
    }
    if (action.deltaX !== 0 && action.deltaY !== 0) {
      context.addIssue({ code: "custom", path: ["deltaY"], message: "Use one axis per scroll operation so each dispatch and its effect can be reconciled independently." });
    }
  }),
  z.object({
    ...actionEnvelope,
    kind: z.literal("drag"),
    from: computerUseLocatorSchema,
    to: computerUseLocatorSchema,
    durationMs: z.number().int().min(1).max(10_000).optional(),
    confirmFocusForeground: z.boolean().optional(),
  }).strict().superRefine((action, context) => {
    if (action.from.kind === "point" && action.to.kind === "point"
      && action.from.coordinateSpace !== action.to.coordinateSpace) {
      context.addIssue({ code: "custom", path: ["to", "coordinateSpace"], message: "A point drag must use one coordinate frame." });
    }
  }),
  z.object({ ...actionEnvelope, kind: z.literal("navigate"), url: navigationUrl }).strict(),
  z.object({ ...actionEnvelope, kind: z.literal("window_frame"), x: coordinate, y: coordinate,
    width: z.number().int().min(1).max(16383), height: z.number().int().min(1).max(16383) }).strict(),
  z.object({ ...actionEnvelope, kind: z.literal("window_state"), state: z.enum(["minimized", "maximized", "restored"]) }).strict(),
  z.object({ ...actionEnvelope, kind: z.literal("invoke_menu"), path: z.array(z.string().trim().min(1).max(160)).min(1).max(16) }).strict(),
  z.object({ ...actionEnvelope, kind: z.literal("clipboard"), mode: z.enum(["read", "write"]), includeText: z.boolean().optional(),
    text: z.string().min(1).max(500).optional(), confirmSharedClipboard: z.literal(true).optional() }).strict().superRefine((action, context) => {
      if ((action.mode === "write" || action.includeText) && !action.confirmSharedClipboard) context.addIssue({ code: "custom", path: ["confirmSharedClipboard"],
        message: "Shared clipboard text access requires explicit confirmation." });
      if (action.mode === "write" && (!action.text || action.includeText !== undefined) || action.mode === "read" && action.text !== undefined) {
        context.addIssue({ code: "custom", path: ["mode"], message: "Clipboard read and write have distinct semantics." });
      }
    }),
]);

export const computerUseResultSchema = z.object({
  windowClosed:z.boolean().optional(),
  inlineDelta:z.object({worldVersion:z.number().int(),windowAlive:z.boolean(),dirtyRects:z.array(z.array(z.number()).length(4)).max(64),
    changedControls:z.array(z.object({role:z.string().optional(),label:z.string().optional(),enabled:z.boolean().optional()})).max(64)}).optional(),
  operationId: opaqueRef,
  targetId: opaqueRef,
  routeId: opaqueRef.optional(),
  dispatchStatus: z.enum(["not-dispatched", "dispatched", "unknown"]),
  effectStatus: z.enum(["not-checked", "observed", "verified", "mismatch", "unknown"]),
  deliveryReceipt: z.object({
    delivery: z.enum(["delivered", "not-delivered", "uncertain"]),
    verification: z.enum(["verified", "unverified"]),
    retry: z.enum(["never", "wait", "same-operation-id", "refresh-target", "new-operation-id"]),
  }).strict().optional(),
  operationReceipt: z.object({
    status: z.enum(["in_progress", "applied", "uncertain"]),
    updatedAt: z.string().datetime().optional(),
  }).strict().optional(),
  observation: z.object({
    revision: observationRevision,
    observedAt: timestampMs,
    evidenceRef: opaqueRef,
  }).strict().optional(),
  /** Requested and actual native outer-window bounds for resize or placement actions. */
  windowFrame: z.object({
    requested: z.object({ x: z.number().int(), y: z.number().int(), width: z.number().int().min(1), height: z.number().int().min(1) }).strict(),
    actual: z.object({ x: z.number().int(), y: z.number().int(), width: z.number().int().min(1), height: z.number().int().min(1) }).strict(),
    verified: z.boolean(),
  }).strict().optional(),
  systemControl: z.discriminatedUnion("control", [
    z.object({ control: z.literal("display_brightness"), level: z.number().int().min(0).max(100).optional(),
      requestedLevel: z.number().int().min(0).max(100).optional(), verification: z.enum(["readback", "write-dispatched"]),
      observedAt: timestampMs }).strict(),
    z.object({ control: z.enum(["output_audio", "microphone"]), level: z.number().int().min(0).max(100),
      muted: z.boolean(), verification: z.literal("readback"), observedAt: timestampMs }).strict(),
    z.object({ control: z.literal("media"), action: z.enum(["play_pause", "next", "previous"]),
      verification: z.literal("write-dispatched"), observedAt: timestampMs }).strict(),
  ]).optional(),
  error: z.object({
    code: z.string().min(1).max(128),
    message: z.string().min(1).max(2_000),
    retry: z.enum(["never", "wait", "same-operation-id", "refresh-target", "new-operation-id"]),
  }).strict().optional(),
  batchOutcome: z.object({
    status: z.enum(["complete", "partial"]),
    completedSteps: z.number().int().min(0).max(8),
    totalSteps: z.number().int().min(1).max(8),
    stoppedAt: z.enum(["enter", "key"]).optional(),
    message: z.string().min(1).max(500).optional(),
  }).strict().superRefine((outcome, context) => {
    if (outcome.status === "complete" && (outcome.completedSteps !== outcome.totalSteps || outcome.stoppedAt !== undefined || outcome.message !== undefined)) {
      context.addIssue({ code: "custom", path: ["completedSteps"], message: "A complete batch must report every step and no failure details." });
    }
    if (outcome.status === "partial" && (outcome.completedSteps < 1 || outcome.completedSteps >= outcome.totalSteps || !outcome.stoppedAt || !outcome.message)) {
      context.addIssue({ code: "custom", path: ["completedSteps"], message: "A partial batch must report the steps delivered, where it stopped, and why." });
    }
  }).optional(),
}).strict().superRefine((result, context) => {
  if (["observed", "verified", "mismatch"].includes(result.effectStatus) && !result.observation
    && result.systemControl?.verification !== "readback") {
    context.addIssue({ code: "custom", path: ["observation"], message: "Observed effect status requires fresh observation evidence." });
  }
});

/** Per-call timing telemetry is separate from effect evidence: elapsed time never proves an action succeeded. */
export const computerUseTelemetrySchema = z.object({
  timingsMs: z.object({
    observationMs: z.number().finite().min(0).optional(),
    routingMs: z.number().finite().min(0).optional(),
    actionMs: z.number().finite().min(0).optional(),
    verificationMs: z.number().finite().min(0).optional(),
    totalMs: z.number().finite().min(0),
  }).strict(),
  /** True when this call found an existing durable operation receipt instead of creating a new dispatch. */
  priorReceiptFound: z.boolean(),
}).strict();

export type ComputerUseCapability = z.infer<typeof computerUseCapabilitySchema>;
export type ComputerUseTarget = z.infer<typeof computerUseTargetSchema>;
export type ComputerUseLocator = z.infer<typeof computerUseLocatorSchema>;
export type ComputerUseAction = z.infer<typeof computerUseActionSchema>;
export type ComputerUsePostcondition = z.infer<typeof computerUsePostconditionSchema>;
export type ComputerUseResult = z.infer<typeof computerUseResultSchema>;
export type ComputerUseTelemetry = z.infer<typeof computerUseTelemetrySchema>;
export interface ComputerUseActionRequirements {
  capabilities: ComputerUseCapability[];
  match: "all" | "any";
}

/** The minimum semantic capabilities a route must implement for an action. */
export function computerUseActionRequirements(action: ComputerUseAction): ComputerUseActionRequirements {
  switch (action.kind) {
    case "observe": return { capabilities: ["observe.screenshot", "observe.accessibility", "observe.dom"], match: "any" };
    case "focus": return { capabilities: ["input.focus", "input.shared-os"], match: "all" };
    case "system_control": return { capabilities: [
      action.control === "display_brightness" ? "system.display-brightness"
        : action.control === "output_audio" ? "system.output-audio"
          : action.control === "media" ? "system.media" : "system.microphone",
    ], match: "all" };
    case "click": {
      const capabilities: ComputerUseCapability[] = [action.locator.kind === "element" ? "input.click.element" : "input.click.point"];
      if (action.button === "middle") capabilities.push("input.click.middle");
      if (action.button === "right") capabilities.push("input.click.right");
      if (action.count === 2) capabilities.push(`input.click.double.${action.locator.kind}`);
      // The one-shot foreground focus-confirmation step is itself use of the
      // real shared OS input device, so it requires the same advertised
      // capability every other shared-OS-input path would -- it is not
      // exempted just because it is bounded to one click.
      if (action.confirmFocusForeground) capabilities.push("input.shared-os");
      return { capabilities, match: "all" };
    }
    case "text": return { capabilities: [action.mode === "insert" ? "input.text.insert" : "input.text.replace",
      ...(action.confirmFocusForeground ? ["input.shared-os" as const] : [])], match: "all" };
    case "text_then_enter": return { capabilities: [action.locator ? "input.text.replace" : "input.text.insert", "input.key",
      ...(action.confirmFocusForeground ? ["input.shared-os" as const] : [])], match: "all" };
    case "key": case "keys": return { capabilities: ["input.key", ...(action.confirmFocusForeground ? ["input.shared-os" as const] : [])], match: "all" };
    case "select_text": return { capabilities: [action.selection.kind === "all" ? "input.select-text.all" : "input.select-text.text"], match: "all" };
    case "scroll": {
      const capabilities: ComputerUseCapability[] = [];
      if (action.deltaX !== 0) capabilities.push(`input.scroll.${action.unit}.horizontal`);
      if (action.deltaY !== 0) capabilities.push(`input.scroll.${action.unit}.vertical`);
      if (action.confirmFocusForeground) capabilities.push("input.shared-os");
      return { capabilities, match: "all" };
    }
    case "drag": return {
      capabilities: ["input.drag", ...(action.durationMs === undefined ? [] : ["input.drag.duration" as const]),
        ...(action.confirmFocusForeground ? ["input.shared-os" as const] : [])],
      match: "all",
    };
    case "navigate": return { capabilities: ["browser.navigate"], match: "all" };
    case "window_frame": return { capabilities: ["window.frame"], match: "all" };
    case "window_state": return { capabilities: ["window.state"], match: "all" };
    case "browser_tab": return { capabilities: ["browser.tabs"], match: "all" };
    case "invoke_menu": return { capabilities: ["menu.invoke"], match: "all" };
    case "clipboard": return { capabilities: [action.mode === "read" ? "clipboard.read" : "clipboard.write"], match: "all" };
  }
}

/** Caller supplies the route's freshness budget; future observations fail closed. */
export function isComputerUseTargetFresh(target: ComputerUseTarget, nowMs: number, maxAgeMs?: number): boolean {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0 || !Number.isSafeInteger(target.observedAt) || target.observedAt > nowMs) return false;
  if (maxAgeMs === undefined) return true;
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0) return false;
  return nowMs - target.observedAt <= maxAgeMs;
}

export type ComputerUseActionCheck =
  | { ok: true }
  | { ok: false; code: "target-mismatch" | "stale-observation" }
  | { ok: false; code: "unsupported-capability"; required: ComputerUseCapability[]; match: "all" | "any" };

/**
 * Validate that an action still refers to the observed target and that the
 * target advertised the required semantic capability. This does not select a
 * route or authorize shared OS input; those remain router responsibilities.
 */
export function checkComputerUseAction(target: ComputerUseTarget, action: ComputerUseAction): ComputerUseActionCheck {
  if (target.targetId !== action.targetId) return { ok: false, code: "target-mismatch" };
  if (target.revision !== action.targetRevision) return { ok: false, code: "stale-observation" };
  const { capabilities: required, match } = computerUseActionRequirements(action);
  const supported = match === "all"
    ? required.every((capability) => target.capabilities.includes(capability))
    : required.some((capability) => target.capabilities.includes(capability));
  return supported ? { ok: true } : { ok: false, code: "unsupported-capability", required, match };
}

export const parseComputerUseTarget = (value: unknown): ComputerUseTarget => computerUseTargetSchema.parse(value);
export const parseComputerUseAction = (value: unknown): ComputerUseAction => computerUseActionSchema.parse(value);
export const parseComputerUseResult = (value: unknown): ComputerUseResult => computerUseResultSchema.parse(value);
