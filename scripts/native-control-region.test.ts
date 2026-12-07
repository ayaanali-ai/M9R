import assert from "node:assert/strict";
import test from "node:test";
import { nativeDocumentAncestor, nativeValueControlRegion, sameNativeControlEpoch } from "../src/lib/native/native-control-region";
import type { NativeWindowStructureElement } from "../src/lib/native/windows-desktop-stage";

function field(id: string, path: number[], runtimeId: number[], ref = "snapshot-a"): NativeWindowStructureElement {
  return { ref, path, runtimeId, automationId: id, role: "edit", className: "Edit", label: id, enabled: true,
    focused: false, depth: path.length, rect: { x: 0, y: 0, width: 100, height: 20 },
    actions: { setValue: true, invoke: false, select: false, toggle: false, legacy: false } };
}
test("independent snapshots derive the same semantic region, with distinct controls in separate regions", () => {
  const title = field("title", [0], [42, 1]);
  const caption = field("caption", [1], [42, 2]);
  const otherTitle = { ...title, ref: "snapshot-b", path: [2] };
  assert.equal(nativeValueControlRegion(title, [title, caption], true), nativeValueControlRegion(otherTitle, [caption, otherTitle], true));
  assert.notEqual(nativeValueControlRegion(title, [title, caption], true), nativeValueControlRegion(caption, [title, caption], true));
});
test("RuntimeId is a live epoch, while the canonical semantic region survives a recreated control", () => {
  const observed = field("title", [0], [42, 1]);
  const recreated = { ...observed, runtimeId: [42, 99] };
  assert.equal(nativeValueControlRegion(observed, [observed], true), nativeValueControlRegion(recreated, [recreated], true));
  assert.equal(sameNativeControlEpoch(observed, recreated), false);
  assert.equal(sameNativeControlEpoch(observed, { ...observed, path: [3], ref: "new-snapshot" }), true);
});
test("a stable RuntimeId survives a changed UIA label, role, and path across snapshots", () => {
  const observed = field("title", [0], [42, 1]);
  const refreshed = { ...observed, ref: "snapshot-b", path: [3], role: "text", label: "Updated title" };
  assert.equal(sameNativeControlEpoch(observed, refreshed), true);
  assert.equal(sameNativeControlEpoch(observed, { ...refreshed, runtimeId: [42, 2] }), false);
});
test("partial, weak, or ambiguous control identities keep the whole-window fence", () => {
  const title = field("title", [0], [42, 1]);
  assert.equal(nativeValueControlRegion(title, [title], false), undefined);
  assert.equal(nativeValueControlRegion({ ...title, automationId: "" }, [title], true), undefined);
  assert.equal(nativeValueControlRegion({ ...title, runtimeId: undefined }, [title], true), undefined);
  assert.equal(nativeValueControlRegion(title, [title, { ...title, path: [1], runtimeId: [42, 2] }], true), undefined);
});
test("P1-10: nativeValueControlRegion does not split one control's region when role/className mutate", () => {
  const title = field("title", [0], [42, 1]);
  // Same automationId, confirmed unique -- but role/className changed (e.g.
  // a combo box toggling its edit/read-only chrome). This must still be the
  // same semantic region, not a newly-split one.
  const mutated = { ...title, role: "combobox", className: "ComboBoxEdit" };
  assert.equal(nativeValueControlRegion(title, [title], true), nativeValueControlRegion(mutated, [mutated], true));
});
test("P1-10: sameNativeControlEpoch without RuntimeId falls back past a mutated label when automationId agrees", () => {
  const observed = { ...field("title", [0], [0]), runtimeId: undefined };
  // A legitimately mutating accessible name (e.g. on focus/edit) must not
  // veto an identity that path+role+className+automationId already confirm.
  const relabeled = { ...observed, label: "Updated title" };
  assert.equal(sameNativeControlEpoch(observed, relabeled), true);
  // But a real identity change (different automationId) is still refused,
  // and so is a positional/role/className mismatch.
  assert.equal(sameNativeControlEpoch(observed, { ...relabeled, automationId: "other" }), false);
  assert.equal(sameNativeControlEpoch(observed, { ...relabeled, path: [9] }), false);
  // With no automationId on either side, the label is still the only
  // remaining weak evidence and must match.
  const noAutomationId = { ...observed, automationId: "" };
  assert.equal(sameNativeControlEpoch(noAutomationId, { ...noAutomationId, label: "Updated title" }), false);
  assert.equal(sameNativeControlEpoch(noAutomationId, { ...noAutomationId }), true);
});

function documentField(id: string, path: number[], role = "edit"): NativeWindowStructureElement {
  return { ...field(id, path, [1, path.length]), role };
}
test("P1-10: nativeDocumentAncestor treats a self-document control as its own nearest ancestor", () => {
  // Win11 Notepad's RichEditD2DPT is simultaneously the value-editable field
  // and the document -- it must not be excluded as its own ancestor, or
  // verifyDocument silently stops checking it at all.
  const selfDocument = documentField("richEdit", [0, 1], "document");
  assert.equal(nativeDocumentAncestor(selfDocument, [selfDocument]), selfDocument);
});
test("P1-10: nativeDocumentAncestor still finds the nearest real ancestor, not a deeper or unrelated document", () => {
  const outerDoc = documentField("outer", [0], "document");
  const innerDoc = documentField("inner", [0, 1], "document");
  const field1 = documentField("field", [0, 1, 2]);
  const unrelatedDoc = documentField("unrelated", [5], "document");
  assert.equal(nativeDocumentAncestor(field1, [outerDoc, innerDoc, field1, unrelatedDoc]), innerDoc);
  assert.equal(nativeDocumentAncestor(field1, [outerDoc, unrelatedDoc]), outerDoc);
  assert.equal(nativeDocumentAncestor(field1, [unrelatedDoc]), undefined);
});
