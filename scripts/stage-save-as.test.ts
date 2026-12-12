import assert from "node:assert/strict";
import test from "node:test";
import { classifySaveAsConflict, findSaveAsButton, findSaveAsNameField, resolveSaveAsTarget } from "../src/lib/native/stage-save-as";

test("Save As target parsing keeps absolute parent and basename separate", () => {
  assert.deepEqual(resolveSaveAsTarget("C:\\Users\\owner\\Desktop\\M9R Benchmark\\I1 Run1\\M9R-demo-smoke.txt"), {
    path: "C:\\Users\\owner\\Desktop\\M9R Benchmark\\I1 Run1\\M9R-demo-smoke.txt",
    directory: "C:\\Users\\owner\\Desktop\\M9R Benchmark\\I1 Run1",
    fileName: "M9R-demo-smoke.txt",
  });
  assert.deepEqual(resolveSaveAsTarget("\\\\fileserver\\share\\folder\\drawing.png"), {
    path: "\\\\fileserver\\share\\folder\\drawing.png",
    directory: "\\\\fileserver\\share\\folder",
    fileName: "drawing.png",
  });
});

test("Save As target parsing rejects relative paths, directories, and invalid Windows filenames", () => {
  for (const value of ["Desktop\\file.txt", "C:\\folder\\", "C:\\folder\\CON.txt", "C:\\folder\\bad?.txt", "C:\\folder\\trailing. ",
    "\\\\?\\C:\\folder\\file.txt", "\\\\.\\C:\\folder\\file.txt"]) {
    assert.throws(() => resolveSaveAsTarget(value), /Save As/);
  }
});

test("Save As control resolution requires one accessible editable name field and one Save action", () => {
  const controls = [
    { role: "Edit", label: "File name", automationId: "", enabled: true, runtimeId: [7, 1], path: [0], className: "Edit", actions: { setValue: true } },
    { role: "Button", label: "&Save", automationId: "1", enabled: true, actions: { invoke: true } },
    { role: "Button", label: "Cancel", automationId: "2", enabled: true, actions: { invoke: true } },
  ];
  assert.equal(findSaveAsNameField(controls), controls[0]);
  assert.equal(findSaveAsButton(controls), controls[1]);
  assert.equal(findSaveAsNameField([...controls, { ...controls[0] }]), undefined);
  assert.equal(findSaveAsButton([...controls, { ...controls[1] }]), undefined);
  assert.equal(findSaveAsNameField([{ ...controls[0], actions: { setValue: false } }]), undefined);
});

test("Save As filename resolution is independent of localized labels and requires a unique stable editable identity", () => {
  const localized = { role: "ComboBox", label: "Nom du fichier", automationId: "FileNameControlHost", enabled: true,
    className: "ComboBox", runtimeId: [12, 4], path: [2, 1], actions: { setValue: true } };
  assert.equal(findSaveAsNameField([localized]), localized);
  assert.equal(findSaveAsNameField([{ ...localized, runtimeId: undefined, automationId: "", path: undefined }]), undefined,
    "a localized label alone is not treated as stable control identity");
  // Two genuinely distinct editable controls that both carry the canonical
  // FileNameControlHost automationId are a real ambiguity (should never
  // happen on a real dialog, but the resolver must still refuse to guess).
  assert.equal(findSaveAsNameField([localized, { ...localized, runtimeId: [12, 5], path: [2, 2] }]), undefined,
    "two controls sharing the canonical filename automationId are ambiguous");
});

test("P1-09: findSaveAsNameField resolves the real 4-editable-control IFileSaveDialog shape by automationId", () => {
  // A real Windows IFileSaveDialog exposes several editable controls at once
  // (address-bar Search, a navigation ComboBox, the filename Edit, and the
  // Save-as-type ComboBox) -- `editable.length === 1` is never true there.
  const search = { role: "Edit", label: "Search", automationId: "SearchEditBox", enabled: true,
    className: "Edit", runtimeId: [1, 1], path: [0, 1], actions: { setValue: true } };
  const nav = { role: "ComboBox", label: "Address", automationId: "1137", enabled: true,
    className: "ComboBoxEx32", runtimeId: [1, 2], path: [0, 2], actions: { setValue: false } };
  const fileName = { role: "ComboBox", label: "File name", automationId: "FileNameControlHost", enabled: true,
    className: "ComboBox", runtimeId: [1, 3], path: [0, 3], actions: { setValue: true } };
  const saveAsType = { role: "ComboBox", label: "Save as type", automationId: "FileTypeControlHost", enabled: true,
    className: "ComboBox", runtimeId: [1, 4], path: [0, 4], actions: { setValue: true } };
  assert.equal(findSaveAsNameField([search, nav, fileName, saveAsType]), fileName);

  // The label-text fallback resolves the same real shape when automationId
  // "1001"/"FileNameControlHost" is unavailable (e.g. a provider quirk), by
  // matching the "File name" label instead.
  const unlabeledFileName = { ...fileName, automationId: "", runtimeId: [1, 5] };
  assert.equal(findSaveAsNameField([search, unlabeledFileName, saveAsType]), unlabeledFileName);
});

test("overwrite prompts are handled only when they name the requested target and the policy allows it", () => {
  const prompt = [
    { role: "Text", label: "M9R-demo-smoke.txt already exists. Do you want to replace it?", automationId: "", enabled: true },
    { role: "Button", label: "Yes", automationId: "6", enabled: true, actions: { invoke: true } },
    { role: "Button", label: "No", automationId: "7", enabled: true, actions: { invoke: true } },
  ];
  assert.deepEqual(classifySaveAsConflict(prompt, "M9R-demo-smoke.txt", true), { recognized: true, confirm: true, buttonLabel: "yes" });
  assert.deepEqual(classifySaveAsConflict(prompt, "M9R-demo-smoke.txt", false), {
    recognized: true, dismiss: true, buttonLabel: "no", reason: "The existing file was preserved because replacement was not authorized.",
  });
  assert.equal(classifySaveAsConflict(prompt, "other.txt", true).recognized, false);
  assert.equal(classifySaveAsConflict([{ ...prompt[0]!, label: "M9R-demo-smoke.txt.backup already exists. Replace it?" }, ...prompt.slice(1)],
    "M9R-demo-smoke.txt", true).recognized, false, "a neighboring filename is not an exact target match");
});

test("P1-09: classifySaveAsConflict does not false-positive on a destination path merely containing the word 'replace'", () => {
  const prompt = [
    { role: "Text", label: "Save to C:\\Users\\owner\\replace-logo\\M9R-demo-smoke.txt?", automationId: "", enabled: true },
    { role: "Button", label: "Save", automationId: "1", enabled: true, actions: { invoke: true } },
    { role: "Button", label: "Cancel", automationId: "2", enabled: true, actions: { invoke: true } },
  ];
  // No "already exists"/"overwrite" language and no Yes/No/Replace buttons --
  // this is an ordinary confirm-save prompt, not an overwrite conflict, even
  // though its path happens to contain the literal word "replace".
  assert.equal(classifySaveAsConflict(prompt, "M9R-demo-smoke.txt", true).recognized, false);
  assert.equal(classifySaveAsConflict(prompt, "M9R-demo-smoke.txt", false).recognized, false);
});

test("P1-09: classifySaveAsConflict recognizes a generic [Yes][No][Cancel] overwrite prompt and allows safe dismissal", () => {
  // A locale-specific or reworded Explorer prompt with no exact-filename text
  // at all, but with the classic overwrite button shape.
  const prompt = [
    { role: "Text", label: "Confirm Save As", automationId: "", enabled: true },
    { role: "Button", label: "Yes", automationId: "1", enabled: true, actions: { invoke: true } },
    { role: "Button", label: "No", automationId: "2", enabled: true, actions: { invoke: true } },
    { role: "Button", label: "Cancel", automationId: "3", enabled: true, actions: { invoke: true } },
  ];
  assert.deepEqual(classifySaveAsConflict(prompt, "M9R-demo-smoke.txt", false), {
    recognized: true, dismiss: true, buttonLabel: "cancel", reason: "The existing file was preserved because replacement was not authorized.",
  });
  // When replacement IS authorized but the dialog named no exact target text,
  // M9R still refuses to guess which file it would actually be replacing.
  assert.equal(classifySaveAsConflict(prompt, "M9R-demo-smoke.txt", true).recognized, false);
  assert.equal(classifySaveAsConflict(prompt.slice(0, 1), "M9R-demo-smoke.txt", true).confirm, undefined);
});
