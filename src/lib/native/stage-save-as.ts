import { win32 } from "node:path";

export interface SaveAsTarget {
  /** Canonical absolute Windows path to the file the user requested. */
  path: string;
  /** Parent directory, kept distinct from the filename throughout the flow. */
  directory: string;
  /** The requested leaf name, never a directory or a path fragment. */
  fileName: string;
}

export interface SaveAsControl {
  role: string;
  label: string;
  automationId: string;
  enabled: boolean;
  actions?: { invoke?: boolean; legacy?: boolean; setValue?: boolean };
  runtimeId?: readonly number[] | null;
  path?: readonly number[];
  className?: string;
}

function normalizeSaveLabel(value: string): string {
  return value.replace(/&/g, "").replace(/[:.…]+$/g, "").replace(/\s+/g, " ").trim().toLocaleLowerCase("en-US");
}

function containsExactFileName(text: string, fileName: string): boolean {
  const escaped = fileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}_.-])${escaped}(?![\\p{L}\\p{N}_.-])`, "iu").test(text);
}

/**
 * Split and validate a requested Windows save path before any dialog input.
 * The original spelling is normalized once; later code never asks the model
 * to decide which part belongs in the file-name field.
 */
export function resolveSaveAsTarget(input: string, pathApi: typeof win32 = win32): SaveAsTarget {
  if (typeof input !== "string" || input.length === 0 || input.length > 32_760
    || /[\u0000-\u001f\u007f]/.test(input) || /[\\/]$/.test(input) || !pathApi.isAbsolute(input)
    // `\\notes.txt` is "absolute" to Node but resolves against whichever drive the dialog is currently on: require a drive or a UNC share.
    || !/^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+[\\/])/.test(input)) {
    throw new Error("Save As needs one absolute Windows file path; no dialog input was sent.");
  }
  const windowsInput = input.replace(/\//g, "\\").toLocaleLowerCase("en-US");
  if (windowsInput.startsWith("\\\\?\\") || windowsInput.startsWith("\\\\.\\") || windowsInput.startsWith("\\??\\")) {
    throw new Error("Save As does not accept Windows device namespace paths; no dialog input was sent.");
  }
  const canonical = pathApi.normalize(input);
  const root = pathApi.parse(canonical).root;
  const fileName = pathApi.basename(canonical);
  if (!root || canonical === root || !fileName || fileName === "." || fileName === ".."
    || /[<>:"|?*]/.test(fileName) || /[ .]$/.test(fileName)
    || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(fileName)) {
    throw new Error("Save As path has no valid Windows filename; no dialog input was sent.");
  }
  const directory = pathApi.dirname(canonical);
  if (directory === canonical) {
    throw new Error("Save As needs a file path, not a directory; no dialog input was sent.");
  }
  return { path: canonical, directory, fileName };
}

function saveControlIdentity(control: SaveAsControl): string | undefined {
  if (control.runtimeId?.length) return `runtime:${JSON.stringify(control.runtimeId)}`;
  if (control.automationId.trim()) return `automation:${control.role.toLocaleLowerCase("en-US")}\0${control.className ?? ""}\0${control.automationId}`;
  if (control.path?.length) return `path:${control.role.toLocaleLowerCase("en-US")}\0${control.className ?? ""}\0${JSON.stringify(control.path)}`;
  return undefined;
}

/**
 * Win11's IFileSaveDialog exposes ONE logical file-name field as two UIA layers: the `FileNameControlHost` ComboBox and the
 * `1001` Edit inside it, both accepting a value. When every match sits on a single ancestor chain they are the same field and
 * the innermost (the real text box) is used; matches that are not nested are a genuine ambiguity and stay refused.
 */
function innermostIfNested<T extends SaveAsControl>(matches: T[]): T[] {
  if (matches.length < 2 || matches.some((control) => !control.path?.length)) return matches;
  const ordered = [...matches].sort((a, b) => a.path!.length - b.path!.length);
  const nested = ordered.every((control, index) => index === 0
    || (control.path!.length > ordered[index - 1]!.path!.length && ordered[index - 1]!.path!.every((segment, i) => control.path![i] === segment)));
  return nested ? [ordered[ordered.length - 1]!] : matches;
}

/**
 * Resolve one uniquely identified editable control in the current owned
 * dialog. A real IFileSaveDialog exposes several editable controls (the
 * breadcrumb/Search box, a navigation ComboBox, the file-name Edit, and the
 * Save-as-type ComboBox) -- `editable.length === 1` is never true there, so
 * identity must be matched by automationId/label, not by uniqueness of role
 * alone.
 */
export function findSaveAsNameField<T extends SaveAsControl>(controls: readonly T[]): T | undefined {
  const editable = controls.filter((control) => control.enabled
    && /^(?:edit|combobox)$/i.test(control.role)
    && control.actions?.setValue === true && saveControlIdentity(control) !== undefined);
  const byAutomationId = innermostIfNested(editable.filter((control) => control.automationId === "1001" || control.automationId === "FileNameControlHost"));
  const byLabel = editable.filter((control) => normalizeSaveLabel(control.label) === "file name");
  const candidates = byAutomationId.length === 1 ? byAutomationId : byLabel.length === 1 ? byLabel : editable.length === 1 ? editable : [];
  if (candidates.length !== 1) return undefined;
  const identity = saveControlIdentity(candidates[0]!);
  return identity && controls.filter((control) => saveControlIdentity(control) === identity).length === 1
    ? candidates[0] : undefined;
}

/** Resolve one explicit Save button, never a coincidental toolbar or menu item. */
export function findSaveAsButton<T extends SaveAsControl>(controls: readonly T[]): T | undefined {
  const buttons = controls.filter((control) => control.enabled && /^button$/i.test(control.role)
    && (control.actions?.invoke === true || control.actions?.legacy === true)
    && /^(?:save|save as)$/i.test(normalizeSaveLabel(control.label)));
  return buttons.length === 1 ? buttons[0] : undefined;
}

/**
 * Resolve one explicit, enabled button in a dialog by its exact accessible
 * label (e.g. "Save", "Don't Save", "Cancel") -- the generic sibling of
 * findSaveAsButton for ordinary confirm/prompt dialogs that have no file
 * name field at all. Ambiguity (zero or more than one match) is never
 * guessed through.
 */
export function findDialogButton<T extends SaveAsControl>(controls: readonly T[], label: string): T | undefined {
  const target = normalizeSaveLabel(label);
  const buttons = controls.filter((control) => control.enabled && /^button$/i.test(control.role)
    && (control.actions?.invoke === true || control.actions?.legacy === true)
    && normalizeSaveLabel(control.label) === target);
  return buttons.length === 1 ? buttons[0] : undefined;
}

export interface SaveAsConflictDecision {
  recognized: boolean;
  /** Normalized label of the one button to activate for this decision (the driver matches it exactly). */
  buttonLabel?: string;
  confirm?: boolean;
  dismiss?: boolean;
  reason?: string;
}

/**
 * A conflict dialog is actionable only if its accessible text names the exact
 * requested leaf and clearly asks to replace/overwrite it. Generic prompts are
 * left untouched for a fresh observation.
 */
export function classifySaveAsConflict(controls: readonly SaveAsControl[], fileName: string, replaceAuthorized: boolean): SaveAsConflictDecision {
  const buttonControls = controls.filter((control) => control.enabled && /^button$/i.test(control.role)
    && (control.actions?.invoke === true || control.actions?.legacy === true));
  const buttonLabels = buttonControls.map((control) => normalizeSaveLabel(control.label));
  const positive = buttonLabels.filter((label) => /^(?:replace|yes|overwrite)$/i.test(label));
  const negative = buttonLabels.filter((label) => /^(?:no|cancel|keep both)$/i.test(label));
  // Win11's Confirm Save As can offer [Yes][No][Cancel]: two dismissals. Prefer the one that aborts outright, then No; "Keep both"
  // creates a different file, so it is used only when it is the sole dismissal. Two buttons of the same label stay ambiguous.
  const dismissLabel = ((): string | undefined => {
    for (const label of ["cancel", "no", "keep both"]) {
      const count = negative.filter((candidate) => candidate === label).length;
      if (count === 1 && (label === "keep both" ? negative.length === 1 : true)) return label;
      if (count > 1) return undefined;
    }
    return undefined;
  })();
  // Non-button labels (static text, the folder path shown in the dialog body)
  // can themselves legitimately contain the word "replace" -- e.g. a target
  // path like "C:\Projects\replace-logo\out.txt", where \b still matches
  // "replace" as a standalone word around the hyphen. Only the dialog's own
  // prompt text (everything that isn't a clickable button) should be scanned
  // for "asks to replace"; scanning button labels too would also double with
  // the button-label checks below. And requiring full overwrite phrasing
  // ("already exists", "overwrite", "want to replace it") rather than a bare
  // "replace" keeps a path segment from matching at all.
  const promptText = controls.filter((control) => !buttonControls.includes(control))
    .map((control) => control.label).join(" ").replace(/\s+/g, " ").trim();
  const namesTarget = containsExactFileName(promptText, fileName);
  const asksReplace = /\b(?:already exists|overwrite|want to replace\b|replace it\b)/i.test(promptText);
  if (namesTarget && asksReplace) {
    if (replaceAuthorized && positive.length === 1) return { recognized: true, confirm: true, buttonLabel: positive[0]! };
    if (!replaceAuthorized && dismissLabel) return { recognized: true, dismiss: true, buttonLabel: dismissLabel, reason: "The existing file was preserved because replacement was not authorized." };
    return { recognized: true, reason: replaceAuthorized
      ? "The exact target conflict was recognized, but there is no unique Replace/Yes control."
      : "The exact target conflict was recognized, but there is no unique safe dismissal control." };
  }
  // A generic [Yes][No][Cancel] prompt (no exact-filename text at all, e.g. a
  // locale-specific or reworded Explorer prompt) is still recognizable as an
  // overwrite conflict by its button shape alone, and still has an
  // always-safe dismissal: Cancel (preferred, since it aborts outright) or
  // No, either of which never risks a replace the caller didn't authorize.
  if (!replaceAuthorized && positive.length === 1 && dismissLabel) {
    return { recognized: true, dismiss: true, buttonLabel: dismissLabel, reason: "The existing file was preserved because replacement was not authorized." };
  }
  return { recognized: false, reason: "The conflict dialog did not identify the exact requested file." };
}
