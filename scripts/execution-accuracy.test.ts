import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { registerComputerUseTools } from "../src/lib/native/computer-use-mcp";
import { createLocalStore } from "../src/lib/native/local-store";
import { buildNumberedList } from "../src/lib/native/observation-numbered-list";
import type { WebBrokerClient } from "../src/lib/native/web-broker-client";
import type { StageTimingEvent } from "../src/lib/native/inbox-core";

// Section 6-4A. The real computer-use MCP handlers run against a fake native broker that answers the way T804-T806's broker did.
type Json = Record<string, unknown>;
type Reply = { structuredContent: Json; content: Array<{ type: string; text?: string }>; isError?: boolean };
const appWindowHandle = "10c9f8a7-b654-4321-89ab-000000000001";
const PNG = "data:image/png;base64,eA==";

async function harness(state: { elements: Json[]; postStatus?: "complete" | "partial"; postImage?: boolean; outcome?: Json; capture?: Json; onAction?: (action: Json) => void }) {
  const temp = resolve(".test-tmp"); mkdirSync(temp, { recursive: true });
  const root = mkdtempSync(join(temp, "execution-accuracy-"));
  const store = createLocalStore(root);
  const token = (await store.issueIdentity("codex", "codex", "execution-accuracy")).token;
  const identity = store.verifyIdentity(token)!;
  const handlers = new Map<string, (input: Json) => Promise<Reply>>();
  const sent: Json[] = [];
  const timings: StageTimingEvent[] = [];
  let generation = 0;
  const structure = (status: string) => { generation += 1; return { status, appName: "fixture", windowRef: "fixture-window", capturedAt: new Date().toISOString(),
    screenRect: { x: 0, y: 0, width: 800, height: 600 }, elements: state.elements.map((element) => ({ ...element, ref: `${String(element.ref)}-g${generation}` })) }; };
  const web = {
    prepareTaskStage: async () => ({ ok: true }),
    async taskStageAction(_token: string, _task: string, input: unknown) {
      const action = input as Json;
      sent.push(action);
      if (action.kind === "read_structure") return { ok: true, result: structure("complete") };
      state.onAction?.(action);
      const status = state.postStatus ?? "complete";
      const pixels = state.postImage ?? status === "partial";
      return { ok: true, result: { capture: state.capture ?? { dataUrl: pixels ? PNG : "", width: pixels ? 800 : 0, height: pixels ? 600 : 0, capturedAt: new Date().toISOString(), structure: structure(status) },
        outcome: state.outcome ?? { status: "unverified" }, operationReceipt: { status: "applied" }, actionExecuted: true } };
    },
  };
  registerComputerUseTools({ registerTool(name: string, _d: unknown, handler: (input: Json) => Promise<Reply>) { handlers.set(name, handler); } } as never,
    { numberedObservations: true, store, web: web as unknown as WebBrokerClient, requireIdentity: async () => identity, identityToken: async () => token,
      resolveTaskId: () => "T1", recordStageTiming: (_id, event) => { timings.push(event); return true; } });
  const call = async (name: string, input: Json) => handlers.get(name)!(input);
  const observe = async () => { const reply = (await call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "owner-preview" })).structuredContent;
    const target = reply.target as { targetId: string; revision: string };
    return { ...target, tree: String((reply.observation as Json).numberedTree).split("\n") }; };
  const act = (action: Json) => call("m9r_computer_action", { action });
  return { sent, timings, observe, act, close: () => { store.close(); rmSync(root, { recursive: true, force: true }); } };
}
const numberOf = (tree: string[], pattern: RegExp) => { const line = tree.find((item) => pattern.test(item)); assert.ok(line, `${pattern} in ${tree.join(" | ")}`); return line.split(".")[0]!; };
const result = (reply: Reply) => reply.structuredContent.result as Json & { error?: { code: string; message: string }; observation?: { revision: string } };
const field = (over: Json = {}): Json => ({ ref: "uia:field", stableIdentity: "a".repeat(64), label: "File name:", role: "Edit", enabled: true, actions: ["set_value"], canReplaceValue: true, depth: 2, rect: { x: 10, y: 10, width: 300, height: 24 }, ...over });
const list: Json = { ref: "uia:list", stableIdentity: "b".repeat(64), label: "Items View", role: "List", enabled: true, actions: ["scroll"], depth: 2, rect: { x: 10, y: 50, width: 300, height: 400 },
  scroll: { horizontal: { scrollable: false, percent: null, viewSize: null }, vertical: { scrollable: true, percent: 0, viewSize: 40 } } };
const button = (label: string, id: string): Json => ({ ref: `uia:${label}`, stableIdentity: id.repeat(64), label, role: "Button", enabled: true, actions: ["invoke"], depth: 2, rect: { x: 10, y: 100, width: 40, height: 24 } });

test("Error A: a dispatched edit whose truncated post-action read carries pixels and a scrollable control still returns a fresh observation", async () => {
  const f = await harness({ elements: [field(), list], postStatus: "partial" });
  try {
    const seen = await f.observe();
    const reply = await f.act({ kind: "text", mode: "replace", text: "m9r-live-test01.txt", operationId: "error-a", targetId: seen.targetId, targetRevision: seen.revision,
      locator: { kind: "element", ref: numberOf(seen.tree, /File name/), snapshotId: seen.revision } });
    assert.equal(result(reply).error, undefined, JSON.stringify(result(reply)));
    assert.equal(result(reply).dispatchStatus, "dispatched");
    assert.ok(result(reply).observation?.revision, "the next action has a fresh revision to bind to");
    const capabilities = (reply.structuredContent.target as { capabilities: string[] }).capabilities;
    assert.equal(new Set(capabilities).size, capabilities.length);
  } finally { f.close(); }
});

test("a post-action refresh that really fails names its cause in the tool error and in stage timing instead of vanishing in an empty catch", async () => {
  const f = await harness({ elements: [field()], capture: { dataUrl: PNG, width: 0, height: 0, capturedAt: new Date().toISOString(),
    structure: { status: "partial", capturedAt: new Date().toISOString(), elements: [field()] } } });
  try {
    const seen = await f.observe();
    const reply = await f.act({ kind: "key", key: "Escape", operationId: "refresh-fails", targetId: seen.targetId, targetRevision: seen.revision });
    assert.equal(result(reply).error?.code, "post-action-observation-failed");
    assert.match(result(reply).error!.message, /invalid capture dimensions/);
    assert.ok(f.timings.some((event) => event.status === "error" && /invalid capture dimensions/.test(event.detail ?? "")), JSON.stringify(f.timings));
  } finally { f.close(); }
});

test("a set-value the native host read back as exact is reported verified, not unverified", async () => {
  const f = await harness({ elements: [field()], outcome: { status: "confirmed", valueConfirmed: true } });
  try {
    const seen = await f.observe();
    const reply = await f.act({ kind: "text", mode: "replace", text: "m9r-live-test01.txt", operationId: "confirmed", targetId: seen.targetId, targetRevision: seen.revision,
      locator: { kind: "element", ref: numberOf(seen.tree, /File name/), snapshotId: seen.revision } });
    assert.equal(result(reply).effectStatus, "verified");
    assert.equal((result(reply).deliveryReceipt as Json).verification, "verified");
  } finally { f.close(); }
});

test("field contents reach the numbered list, a changed value is reported as a change, and a password never leaks", async () => {
  const name = field(); const secret = field({ ref: "uia:pw", stableIdentity: "c".repeat(64), label: "Password", valueRedacted: true, value: "hunter2" });
  const f = await harness({ elements: [name, secret] });
  try {
    const before = await f.observe();
    assert.ok(before.tree.some((line) => /\[edit\] File name: \(editable\)$/.test(line)), "no value reported means no value shown");
    name.value = "m9r-live-test01.txt";
    const seen = await f.observe();
    assert.ok(seen.tree.some((line) => /\[edit\] File name: "m9r-live-test01\.txt" \(editable\)$/.test(line)), seen.tree.join(" | "));
    assert.ok(seen.tree.some((line) => /\[edit\] Password \(editable, value hidden\)$/.test(line)), seen.tree.join(" | "));
    assert.equal(seen.tree.join("\n").includes("hunter2"), false);
  } finally { f.close(); }
});

test("numbered list: values are bounded to one quoted line, and an empty field is shown as empty", () => {
  const { text } = buildNumberedList([{ ref: "a", role: "Edit", label: "Notes", canReplaceValue: true, value: `line one\nline "two" ${"x".repeat(500)}` },
    { ref: "b", role: "Edit", label: "Empty", canReplaceValue: true, value: "" }, { ref: "c", role: "Edit", label: "Pin", canReplaceValue: true, value: "1234", valueRedacted: true }]);
  const [long, empty, pin] = text.split("\n");
  assert.match(long!, /^1\. \[edit\] Notes "line one line 'two' x+…" \(editable\)$/);
  assert.ok(long!.length < 180);
  assert.equal(empty, '2. [edit] Empty "" (editable)');
  assert.equal(pin, "3. [edit] Pin (editable, value hidden)");
});

test("T804 revision crash: a click loop over numbers from one list keeps working as revisions advance, reading result.observation.revision each time", async () => {
  const f = await harness({ elements: [button("Two", "2"), button("Five", "5")] });
  try {
    const seen = await f.observe();
    let revision = seen.revision;
    for (const [label, operationId] of [["Two", "loop-1"], ["Five", "loop-2"], ["Two", "loop-3"]] as const) {
      const reply = await f.act({ kind: "click", operationId, targetId: seen.targetId, targetRevision: revision,
        locator: { kind: "element", ref: numberOf(seen.tree, new RegExp(`\\] ${label}$`)), snapshotId: revision } });
      revision = result(reply).observation!.revision;
      assert.equal(result(reply).error, undefined, JSON.stringify(result(reply).error));
    }
    const clicks = f.sent.filter((action) => action.kind === "click_element").map((action) => String(action.ref).replace(/-g\d+$/, ""));
    assert.deepEqual(clicks, ["uia:Two", "uia:Five", "uia:Two"], "each number still names the same control");
  } finally { f.close(); }
});

test("an old number whose control is gone, replaced, or ambiguous is refused with no input, and the refusal carries the current revision", async () => {
  const two = button("Two", "2"); const elements = [two, button("Five", "5")];
  const f = await harness({ elements });
  try {
    const seen = await f.observe();
    const number = numberOf(seen.tree, /\] Two$/);
    two.stableIdentity = "d".repeat(64);
    const now = await f.observe();
    const reply = await f.act({ kind: "click", operationId: "replaced-control", targetId: now.targetId, targetRevision: now.revision, locator: { kind: "element", ref: number, snapshotId: now.revision } });
    assert.equal(result(reply).error?.code, "stale-target");
    assert.equal(result(reply).observation?.revision, now.revision);
    assert.equal(f.sent.some((action) => action.kind === "click_element"), false);
  } finally { f.close(); }
});

test("numbers never repeat between explicit observations and post-action observations of one window", async () => {
  const f = await harness({ elements: [button("Two", "2"), button("Five", "5")] });
  try {
    const seen = await f.observe();
    const reply = await f.act({ kind: "click", operationId: "count-1", targetId: seen.targetId, targetRevision: seen.revision, locator: { kind: "element", ref: numberOf(seen.tree, /\] Two$/), snapshotId: seen.revision } });
    const afterAction = String((reply.structuredContent.observation as Json).numberedTree).split("\n");
    const again = await f.observe();
    const numbers = [...seen.tree, ...afterAction, ...again.tree].map((line) => line.split(".")[0]);
    assert.equal(new Set(numbers).size, numbers.length, numbers.join(","));
  } finally { f.close(); }
});

test("text_then_enter accepts a numbered field and reaches the broker as one atomic action on that exact control", async () => {
  const f = await harness({ elements: [field({ label: "Address and search bar" })], outcome: { status: "confirmed", valueConfirmed: true } });
  try {
    const seen = await f.observe();
    const reply = await f.act({ kind: "text_then_enter", text: "https://example.test/", operationId: "atomic", targetId: seen.targetId, targetRevision: seen.revision,
      locator: { kind: "element", ref: numberOf(seen.tree, /Address/), snapshotId: seen.revision } });
    assert.equal(result(reply).dispatchStatus, "dispatched", JSON.stringify(result(reply)));
    const inputs = f.sent.filter((action) => action.kind !== "read_structure");
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0]!.kind, "type_then_enter");
    assert.match(String(inputs[0]!.ref), /^uia:field/);
  } finally { f.close(); }
});

test("T804 focus bleed: Enter right after an edit is refused when a different text field holds focus, and shortcuts or a focused field are not", async () => {
  const address = field({ label: "Address and search bar" });
  const gemini = field({ ref: "uia:gemini", stableIdentity: "e".repeat(64), label: "Ask Gemini", focused: true });
  const f = await harness({ elements: [address, gemini] });
  try {
    const seen = await f.observe();
    const edit = async (operationId: string, revision: string) => result(await f.act({ kind: "text", mode: "replace", text: "https://example.test/", operationId, targetId: seen.targetId, targetRevision: revision,
      locator: { kind: "element", ref: numberOf(seen.tree, /Address/), snapshotId: revision } })).observation!.revision;
    const press = (operationId: string, revision: string, extra: Json = {}) => f.act({ kind: "key", key: "Enter", operationId, targetId: seen.targetId, targetRevision: revision, ...extra });
    const keys = () => f.sent.filter((action) => action.kind === "press_key" || action.kind === "hotkey").length;
    let revision = await edit("edit-1", seen.revision);
    const refused = await press("enter-1", revision);
    assert.equal(result(refused).dispatchStatus, "not-dispatched");
    assert.match(result(refused).error!.message, /Ask Gemini.*Address and search bar/);
    assert.equal(keys(), 0, "no key reached the broker");
    const shortcut = await press("enter-2", result(refused).observation!.revision, { modifiers: ["Control"] });
    assert.equal(result(shortcut).dispatchStatus, "dispatched", "a shortcut is not a bare Enter");
    revision = await edit("edit-2", result(shortcut).observation!.revision);
    gemini.focused = false; address.focused = true;
    revision = await edit("edit-3", revision);
    assert.equal(result(await press("enter-3", revision)).dispatchStatus, "dispatched", "Enter into the field just edited is normal");
  } finally { f.close(); }
});
