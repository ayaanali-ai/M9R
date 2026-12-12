import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { classifySaveAsConflict, findSaveAsButton, findSaveAsNameField, resolveSaveAsTarget } from "../src/lib/native/stage-save-as";
import { nativeDocumentAncestor, nativeValueControlRegion, sameNativeControlEpoch } from "../src/lib/native/native-control-region";
import type { NativeWindowStructure, NativeWindowStructureElement } from "../src/lib/native/windows-desktop-stage";

// Section 3B-2: Windows 11 UIA tree fixtures run through the REAL resolvers. The fixtures are MODELED from the documented Win11
// control shape (see `_provenance` in each file); they are not captures from a live machine. They exist because the earlier
// 2-control toy trees could not express the shapes that broke: a ComboBox host AND its child Edit sharing one dialog field, a
// Notepad document that is itself the value control, and a prompt owned by another dialog.

interface Fixture { _provenance: string; app: string; structure: NativeWindowStructure }
const load = (name: string): Fixture => JSON.parse(readFileSync(join(process.cwd(), "scripts", "fixtures", "uia-win11", `${name}.json`), "utf8")) as Fixture;
const elementsOf = (name: string) => load(name).structure.elements;
const byAutomationId = (elements: NativeWindowStructureElement[], id: string) => {
  const found = elements.filter((element) => element.automationId === id);
  assert.equal(found.length, 1, `fixture has exactly one ${id}`);
  return found[0]!;
};

test("every Win11 fixture is a well-formed, honestly-labelled NativeWindowStructure", () => {
  for (const name of ["notepad", "save-as-dialog", "confirm-save-as", "confirm-save-as-other-file", "calculator", "chrome"]) {
    const fixture = load(name);
    assert.match(fixture._provenance, /MODELED .* NOT captured/, `${name} must not claim to be a live capture`);
    assert.equal(fixture.structure.scope, "window");
    assert.equal(fixture.structure.status, "complete");
    const refs = new Set<string>();
    for (const element of fixture.structure.elements) {
      assert.ok(element.ref && !refs.has(element.ref), `${name}: unique ref`); refs.add(element.ref);
      assert.ok(Array.isArray(element.path) && element.path.every(Number.isInteger), `${name}: integer path`);
      assert.equal(typeof element.automationId, "string");
      assert.equal(typeof element.enabled, "boolean");
      assert.ok([element.rect.x, element.rect.y, element.rect.width, element.rect.height].every(Number.isFinite));
    }
  }
});

test("Save As: the real Win11 dialog exposes a ComboBox host AND its child Edit for one field, and the resolver still finds the field", () => {
  const elements = elementsOf("save-as-dialog");
  const host = byAutomationId(elements, "FileNameControlHost");
  const edit = byAutomationId(elements, "1001");
  assert.ok(host.actions?.setValue && edit.actions?.setValue, "precondition: both layers accept a value");
  assert.deepEqual(edit.path.slice(0, host.path.length), host.path, "precondition: the Edit is inside the host");
  const field = findSaveAsNameField(elements);
  assert.ok(field, "one logical file-name field must resolve, not be refused as ambiguous");
  assert.equal(field.automationId, "1001", "the innermost Edit is the real text field");
  assert.equal(findSaveAsButton(elements)?.label, "Save");
});

test("Save As: two unrelated controls sharing the filename identity are still refused", () => {
  const elements = elementsOf("save-as-dialog");
  const edit = byAutomationId(elements, "1001");
  const stray = { ...edit, ref: "stray", runtimeId: [42, 9999], path: [0, 9, 9] };
  assert.equal(findSaveAsNameField([...elements, stray]), undefined, "a non-nested twin is a real ambiguity");
});

test("Confirm Save As owned by the dialog: [Yes][No][Cancel] is recognised only for the exact requested file", () => {
  const confirm = elementsOf("confirm-save-as");
  const authorized = classifySaveAsConflict(confirm, "notes.txt", true);
  assert.equal(authorized.recognized, true);
  assert.equal(authorized.confirm, true, "replace was authorized: Yes");
  assert.equal(authorized.buttonLabel, "yes");
  const unauthorized = classifySaveAsConflict(confirm, "notes.txt", false);
  assert.equal(unauthorized.recognized, true);
  assert.equal(unauthorized.confirm, undefined);
  assert.equal(unauthorized.dismiss, true, "replace not authorized: dismissed, never confirmed");
  assert.equal(unauthorized.buttonLabel, "cancel", "with both No and Cancel offered, the aborting Cancel is the one unambiguous dismissal");
  assert.equal(classifySaveAsConflict(elementsOf("confirm-save-as-other-file"), "notes.txt", true).recognized, false,
    "a prompt about a different file is left alone");
});

test("Save As paths: drive-relative, rooted-without-drive, and UNC-without-share forms are rejected before any dialog input", () => {
  for (const value of ["C:notes.txt", "\\notes.txt", "C:..\\notes.txt", "\\\\server\\notes.txt", "C:\\", "C:\\folder\\..\\"]) {
    assert.throws(() => resolveSaveAsTarget(value), /Save As/, value);
  }
  assert.equal(resolveSaveAsTarget("C:/Users/o/notes.txt").directory, "C:\\Users\\o");
});

test("Notepad: the RichEditD2DPT document is its own document ancestor and gets an independent, stable region", () => {
  const elements = elementsOf("notepad");
  const editor = byAutomationId(elements, "RichEditD2DPT");
  assert.equal(nativeDocumentAncestor(editor, elements)?.ref, editor.ref);
  const region = nativeValueControlRegion(editor, elements, true);
  assert.match(String(region), /^uia-value-[0-9a-f]{32}$/);
  assert.equal(nativeValueControlRegion({ ...editor, role: "Edit", className: "RichEditD2DPT-focused" }, elements, true), region,
    "role/className churn on focus does not move the lock");
  assert.equal(nativeValueControlRegion(editor, elements, false), undefined, "an incomplete tree keeps the whole-window fence");
  assert.equal(nativeValueControlRegion(editor, [...elements, { ...editor, ref: "twin", runtimeId: [1, 2] }], true), undefined, "a twin automationId removes uniqueness");
  assert.equal(sameNativeControlEpoch(editor, { ...editor, role: "Edit" }), true, "runtime id is the identity");
});

test("Calculator: stateless buttons, the display and the unlabeled container never get a value-control region", () => {
  const elements = elementsOf("calculator");
  for (const element of elements) assert.equal(nativeValueControlRegion(element, elements, true), undefined, `${element.label || element.className}`);
  assert.equal(elements.some((element) => element.label === "" && element.role === "Group"), true, "precondition: the unlabeled container is present");
});

test("Chrome: the omnibox (no automation id) keeps the window fence; the page field is scoped to its document", () => {
  const elements = elementsOf("chrome");
  const omnibox = elements.find((element) => element.className === "OmniboxViewViews")!;
  assert.equal(nativeValueControlRegion(omnibox, elements, true), undefined);
  assert.equal(nativeDocumentAncestor(omnibox, elements), undefined, "the omnibox is outside the page document");
  const field = byAutomationId(elements, "APjFqb");
  assert.equal(nativeDocumentAncestor(field, elements)?.automationId, "RootWebArea");
  assert.match(String(nativeValueControlRegion(field, elements, true)), /^uia-value-/);
});
