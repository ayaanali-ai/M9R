import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { registerComputerUseTools } from "../src/lib/native/computer-use-mcp";
import { createLocalStore } from "../src/lib/native/local-store";
import type { WebBrokerClient } from "../src/lib/native/web-broker-client";
import type { ComputerUseTarget, ComputerUseResult } from "../src/lib/native/computer-use-contract";
import type { StageTimingEvent } from "../src/lib/native/inbox-core";

// Section 6-2: numbered interactive observation. A realistic Win11 Calculator tree (digits, operators, memory/history chrome, an
// off-screen pane, static noise) runs through the REAL computer-use MCP handlers with a fake native broker that counts every read.
function calculatorTree(display: string) {
  const buttons = ["Zero","One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Plus","Minus","Multiply by","Divide by","Equals","Decimal separator","Positive negative","Percent","Clear entry","Clear","Backspace","Square root","Square","Reciprocal","Memory clear","Memory recall","Memory add","Memory subtract","Memory store","History","Open navigation","Always on top"];
  const interactive = buttons.map((label, index) => ({ ref: `uia:${index + 1}`, label, role: "Button", enabled: true, actions: ["invoke"], depth: 4,
    parentRef: "uia:100", rect: { x: 1 + (index % 4) * 52, y: 60 + Math.floor(index / 4) * 30, width: 50, height: 28 }, className: "Button", automationId: "num" + index, path: [0, 1, index] }));
  const noise = Array.from({ length: 24 }, (_, index) => ({ ref: `uia:n${index}`, label: "", role: index % 2 ? "Group" : "Pane", enabled: true, actions: [], depth: 3,
    parentRef: "uia:100", rect: { x: 0, y: 0, width: 300, height: 400 }, className: "NamedContainerAutomationPeer", automationId: "", path: [0, 2, index] }));
  const offscreen = Array.from({ length: 12 }, (_, index) => ({ ref: `uia:off${index}`, label: `History entry ${index}`, role: "ListItem", enabled: true, actions: ["select"], depth: 4,
    parentRef: "uia:100", rect: { x: 400, y: 900 + index * 30, width: 200, height: 28 }, className: "ListViewItem", automationId: "", path: [0, 3, index] }));
  return [
    { ref: "uia:100", label: "Calculator", role: "Window", enabled: true, actions: [], depth: 1, rect: { x: 0, y: 0, width: 300, height: 400 }, path: [0] },
    { ref: "uia:200", label: display, role: "Text", enabled: true, actions: [], depth: 3, parentRef: "uia:100", rect: { x: 4, y: 10, width: 290, height: 44 }, path: [0, 0] },
    ...interactive, ...noise, ...offscreen,
  ];
}
type Payload = { target: ComputerUseTarget; result: ComputerUseResult; observation: {
  elements: { ref: string }[];
  controls: { ref: string; label?: string }[];
  trustBoundary?: { trust: string; instructionAuthority: string };
  structure?: { status: string };
  capture?: unknown;
}; error?: string; program?: { value: unknown }; imageEvidence?: Array<{ imageIndex: number; call: number; source: string; revision: string }>;
  imageDelivery?: { delivered: number; omitted: number }; content?: unknown };
type Handler = (input: Record<string, unknown>) => Promise<{ structuredContent: Payload; content?: { type: string }[] }>;
const appWindowHandle = "10c9f8a7-b654-4321-89ab-000000000001";
const ref = `e${"a".repeat(24)}_1`;

async function fixture(options: { numbered?: boolean } = {}) {
  const temp = resolve(".test-tmp"); mkdirSync(temp, { recursive: true });
  const root = mkdtempSync(join(temp, "execution-loop-"));
  const store = createLocalStore(root);
  const token = (await store.issueIdentity("codex", "codex", "execution-loop")).token;
  const identity = store.verifyIdentity(token)!;
  const handlers = new Map<string, Handler>();
  const calls: { kind: string; operationId?: string }[] = [];
  const actionsSent: unknown[] = [];
  let calculatorStep: number | undefined;
  let delayedExpressionReads = 0;
  let ownerGoal: string | undefined;
  let failure: "none" | "before" | "uncertain" = "none";
  let batchFailure: "none" | "partial" = "none";
  let unlabeled = false;
  let observedLabel = "Action";
  let popupCaptureFallback = false;
  let ownedPopup = false;
  let structureCoverage: Record<string, unknown> | undefined;
  let desktopWindows: Array<Record<string, unknown>> | undefined;
  let structureScreenRect: Record<string, number> | undefined;
  let stageWindowFrame: { requested: { x: number; y: number; width: number; height: number }; actual: { x: number; y: number; width: number; height: number }; verified: boolean } | undefined;
  let activeTaskId = "T1";
  let nativeFocus: boolean | undefined;
  let controlRole: string | undefined;
  let controlActions = ["invoke"];
  let controlEnabled = true;
  let selectedState: boolean | undefined;
  let completeStructure = false;
  let structureReadCount = 0;
  let clockMs: number | undefined;
  let heldStructureRead: { entered: PromiseWithResolvers<void>; released: PromiseWithResolvers<void> } | undefined;
  const imageDelivery: StageTimingEvent[] = [];
  const capture = () => ({ dataUrl: "data:image/png;base64,eA==", width: 300, height: 200, capturedAt: new Date().toISOString(),
    ...(ownedPopup ? { popupCaptureStatus: "complete", ownedPopups: [{ captureId: "popup-frame", width: 100, height: 80,
      dataUrl: "data:image/png;base64,eQ==" }] } : {}) });
  let surfaceRevision: number | undefined;
  const withRevision = (response: { ok: true; result: Record<string, unknown> }) => ({ ...response, result: { ...response.result, mutationRevision: surfaceRevision } });
  const structure = async () => ({ ok: true as const, result: { status: "complete", windowRef: "fixture-window", capturedAt: new Date().toISOString(),
    elements: [{ ref: "uia:1", label: "Address", role: "Edit", enabled: true, actions: ["invoke"], rect: { x: 1, y: 2, width: 50, height: 20 } }], fallbackCapture: capture() } });
  const web: Pick<WebBrokerClient, "prepareTaskStage" | "taskStageAction"> = {
    prepareTaskStage: async () => ({ ok: true }),
    async taskStageAction(_token, _taskId, input, _mode, operationId, expectedRevision) {
      const action = input as { kind: string; preservePopupEvidence?: boolean };
      if (surfaceRevision !== undefined) {
        // The broker's fence: every delivered change advances the window's revision, and a call based on an older one is refused.
        if (action.kind === "read_structure") return withRevision(await structure());
        if (expectedRevision !== surfaceRevision) return { ok: false, error: "The observed surface or region revision is stale; refresh and rebase before mutating.",
          dispatchState: "not-dispatched", gateCode: "mutation-revision" };
        surfaceRevision++;
        calls.push({ kind: action.kind, operationId });
        return withRevision({ ok: true, result: { ...(action.kind.startsWith("clipboard") ? {} : { capture: capture() }), outcome: { status: "unverified" }, operationReceipt: { status: "applied" }, actionExecuted: true } });
      }
      calls.push({ kind: action.kind, operationId });
      actionsSent.push(input);
      if (action.kind === "read_structure" && heldStructureRead) {
        const gate = heldStructureRead;
        heldStructureRead = undefined;
        gate.entered.resolve();
        await gate.released.promise;
      }
      if (calculatorStep !== undefined && action.kind === "click_element") calculatorStep++;
      if (calculatorStep !== undefined && action.kind === "read_structure") {
        const labels = ["Expression is 127 ×", "Display is 4", "Display is 43", "Display is 5,461"];
        const label = calculatorStep === 0 && delayedExpressionReads-- > 0 ? "Display is 127" : labels[calculatorStep];
        return { ok: true, result: { status: "complete", appName: "Calculator",
          ...(action.preservePopupEvidence ? { ownedPopupsClear: true } : {}),
          windowRef: "calculator-fixture-window",
          capturedAt: new Date().toISOString(),
          elements: calculatorTree(label ?? "Display is 127") } };
      }
      if (action.kind === "read_structure") return { ok: true, result: { status: unlabeled || completeStructure ? "complete" : "partial",
        windowRef: "fixture-window", capturedAt: new Date().toISOString(),
        ...(structureCoverage ? { coverage: structureCoverage } : {}),
        ...(structureScreenRect ? { screenRect: structureScreenRect } : {}),
        ...(desktopWindows ? { scope: "desktop", windows: desktopWindows } : {}),
        elements: [{ ref: `uia:${++structureReadCount}`, stableIdentity: "a".repeat(64), label: unlabeled ? "" : observedLabel,
          role: controlRole ?? (nativeFocus === undefined ? "Button" : "Edit"), focused: nativeFocus,
          enabled: controlEnabled, ...(selectedState === undefined ? {} : { selected: selectedState }), actions: controlActions, rect: { x: 1, y: 2, width: 50, height: 20 } }], fallbackCapture: capture() } };
      if (failure === "before") return { ok: false, error: "Owner pointer is active", dispatchState: "not-dispatched", gateCode: "foreground-lease" };
      if (failure === "uncertain") throw new Error("Response lost after input");
      if (action.kind === "type_then_enter") return { ok: true, result: { capture: capture(), outcome: { status: "confirmed" },
        batchOutcome: batchFailure === "partial"
          ? { status: "partial", completedSteps: 1, totalSteps: 2, stoppedAt: "enter", message: "Owner interaction paused before Enter; no key was sent." }
          : { status: "complete", completedSteps: 2, totalSteps: 2 },
        operationReceipt: { status: "applied" }, actionExecuted: true } };
      const outcome = action.kind === "window_frame" && stageWindowFrame
        ? { status: stageWindowFrame.verified ? "confirmed" : "partial", windowFrame: stageWindowFrame }
        : action.kind === "click" && (input as { view?: string }).view === "popup"
          ? { status: "unverified", foregroundConfirmed: true }
          : { status: nativeFocus === undefined ? "confirmed" : "unverified" };
      return { ok: true, result: { ...(popupCaptureFallback && (input as { view?: string }).view === "popup" ? { captureScope: "popup" } : {}),
        capture: capture(), outcome, operationReceipt: { status: "applied" }, actionExecuted: true } };
    },
  };
  registerComputerUseTools({ registerTool(name: string, _descriptor: unknown, handler: Handler) { handlers.set(name, handler); } } as never,
    { ...(options.numbered ? { numberedObservations: true } : {}), store, web: web as WebBrokerClient, requireIdentity: async () => identity, identityToken: async () => token, resolveTaskId: () => activeTaskId,
      ownerTaskGoal: () => ownerGoal,
      recordStageTiming: (_id, event) => { imageDelivery.push(event); return true; },
      resolveWorkIdentity: () => ({ workId: "work-original", planRevision: activeTaskId === "T1" ? 0 : 1 }),
      now: () => new Date(clockMs ?? Date.now()) });
  return { calls, actionsSent, imageDelivery, holdNextStructureRead: () => { const entered = Promise.withResolvers<void>(); const released = Promise.withResolvers<void>(); heldStructureRead = { entered, released }; return { entered: entered.promise, release: () => released.resolve() }; }, startFence: () => { surfaceRevision = 5; }, advanceFence: () => { surfaceRevision!++; }, startCalculator: (fromOperand = false, expressionDelay = 1) => { calculatorStep = fromOperand ? -1 : 0; delayedExpressionReads = fromOperand ? expressionDelay : 0; }, setNativeFocus: (value: boolean) => { nativeFocus = value; }, setTask: (taskId: string) => { activeTaskId = taskId; }, setFailure: (value: typeof failure) => { failure = value; }, setUnlabeled: () => { unlabeled = true; }, setObservedLabel: (value: string) => { observedLabel = value; },
    setCompleteStructure: () => { completeStructure = true; },
    showPopup: () => { ownedPopup = true; },
    setOwnerGoal: (goal: string) => { ownerGoal = goal; },
    setPopupCaptureFallback: () => { popupCaptureFallback = true; },
    setSelected: (value: boolean | undefined) => { selectedState = value; },
    setControlType: (role: string, actions = ["invoke"]) => { controlRole = role; controlActions = actions; },
    disableControl: () => { controlEnabled = false; },
    setCoverage: (value: Record<string, unknown>) => { structureCoverage = value; },
    setDesktopWindows: (value: Array<Record<string, unknown>>) => { desktopWindows = value; },
    setStructureScreenRect: (value: Record<string, number>) => { structureScreenRect = value; },
    setWindowFrameOutcome: (value: NonNullable<typeof stageWindowFrame>) => { stageWindowFrame = value; },
    setBatchFailure: (value: typeof batchFailure) => { batchFailure = value; },
    setNow: (value: number) => { clockMs = value; },
    call: async (name: string, input: Record<string, unknown>) => (await handlers.get(name)!(input)).structuredContent,
    callRaw: async (name: string, input: Record<string, unknown>) => handlers.get(name)!(input),
    store, identity,
    close: () => { store.close(); rmSync(root, { recursive: true, force: true }); } };
}


const textOf = (raw: { content?: Array<{ type: string; text?: string }> }) => (raw.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("");
const bytes = (text: string) => Buffer.byteLength(text);

test("numbered mode: the observation is one compact numbered list, far smaller than the legacy controls + elements payload", async (t) => {
  const legacy = await fixture();
  const numbered = await fixture({ numbered: true });
  try {
    legacy.startCalculator(); numbered.startCalculator();
    const before = await legacy.callRaw("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "background" });
    const after = await numbered.callRaw("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "background" });
    const beforeBytes = bytes(textOf(before)), afterBytes = bytes(textOf(after));
    t.diagnostic(`Calculator observation: legacy ${beforeBytes} bytes (~${Math.ceil(beforeBytes / 4)} tokens) -> numbered ${afterBytes} bytes (~${Math.ceil(afterBytes / 4)} tokens)`);
    const observation = after.structuredContent.observation as unknown as Record<string, unknown>;
    assert.equal("controls" in observation, false, "no duplicated controls array");
    assert.equal(Array.isArray((observation.structure as Record<string, unknown> | undefined)?.elements), false, "no duplicated structure.elements array");
    const tree = String(observation.numberedTree).split("\n");
    assert.match(tree[0]!, /^1\. \[/);
    assert.ok(tree.some((line) => /\[button\] Seven$/.test(line)) || tree.some((line) => /\[button\] Four/.test(line)), "digit buttons are listed");
    assert.ok(tree.some((line) => /\[text\] Display is|Expression is/.test(line)), "the display text is kept: " + tree.join(" | "));
    assert.equal(tree.some((line) => /History entry/.test(line)), false, "off-screen entries are pruned");
    assert.equal(tree.some((line) => /\[(?:group|pane)\]/.test(line)), false, "unlabeled container noise is pruned");
    tree.forEach((line, index) => assert.ok(line.startsWith(`${index + 1}. `), "stable consecutive numbering 1..N"));
    assert.ok(afterBytes * 3 < beforeBytes, `expected at least a 3x byte reduction, got ${beforeBytes} -> ${afterBytes}`);
  } finally { legacy.close(); numbered.close(); }
});

test("numbered mode: an action can pass the short number, and it dispatches to the right native element", async () => {
  const f = await fixture({ numbered: true });
  try {
    f.startCalculator();
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "background" });
    const tree = String((observed.observation as unknown as Record<string, unknown>).numberedTree).split("\n");
    const four = tree.find((line) => /\[button\] Four$/.test(line))!;
    const number = four.split(".")[0]!;
    const sent = f.actionsSent.length;
    const result = await f.call("m9r_computer_action", { action: { kind: "click", operationId: "numbered-click-1", targetId: observed.target.targetId,
      targetRevision: observed.target.revision, locator: { kind: "element", ref: number, snapshotId: observed.target.revision }, button: "left", count: 1 } });
    assert.equal((result.result as { dispatchStatus?: string }).dispatchStatus, "dispatched", JSON.stringify(result.error ?? result.result));
    const click = f.actionsSent.slice(sent).find((item) => (item as { kind: string }).kind === "click_element") as { ref: string } | undefined;
    assert.equal(click?.ref, "uia:5", "number resolved to the control that carries the label 'Four' (uia:5)");
  } finally { f.close(); }
});

test("numbered mode: an unknown number is a typed stale-target refusal with no input sent", async () => {
  const f = await fixture({ numbered: true });
  try {
    f.startCalculator();
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "background" });
    const sent = f.actionsSent.length;
    const result = await f.call("m9r_computer_action", { action: { kind: "click", operationId: "numbered-stale-1", targetId: observed.target.targetId,
      targetRevision: observed.target.revision, locator: { kind: "element", ref: "999", snapshotId: observed.target.revision }, button: "left", count: 1 } });
    assert.equal(f.actionsSent.length, sent, "nothing was dispatched");
    assert.equal((result.result as { error?: { code?: string } }).error?.code ?? (result as unknown as { error?: { code?: string } }).error?.code, "stale-target", JSON.stringify(result));
  } finally { f.close(); }
});

test("numbered mode: an old revision's number is refused after re-observing, even though numbers themselves now stay stable", async () => {
  const f = await fixture({ numbered: true });
  try {
    f.startCalculator();
    const first = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "background" });
    const second = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "background" });
    const secondTree = String((second.observation as unknown as Record<string, unknown>).numberedTree).split("\n");
    const firstTree = String((first.observation as unknown as Record<string, unknown>).numberedTree).split("\n");
    assert.equal(Number.parseInt(secondTree[0]!, 10), firstTree.length + 1, "this fixture reports no native identity, so nothing proves a control is the same one and every number is fresh");
    const sent = f.actionsSent.length;
    const stale = await f.call("m9r_computer_action", { action: { kind: "click", operationId: "numbered-old-1", targetId: first.target.targetId,
      targetRevision: first.target.revision, locator: { kind: "element", ref: "2", snapshotId: first.target.revision }, button: "left", count: 1 } });
    assert.equal(f.actionsSent.length, sent, "the older revision's number is never silently re-pointed at the new tree, and nothing is re-read");
    assert.equal((stale as unknown as { result?: { error?: { code?: string } } }).result?.error?.code ?? (stale as unknown as { error?: { code?: string } }).error?.code, "stale-target", JSON.stringify(stale));
  } finally { f.close(); }
});

test("a three-press background batch performs exactly one native structure read per press, and a clipboard action performs none", async () => {
  const f = await fixture({ numbered: true });
  try {
    f.startCalculator();
    const { target } = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "background" });
    const before = f.calls.length;
    await f.call("m9r_background_buttons", { targetId: target.targetId, targetRevision: target.revision, sequenceId: "numbered-batch",
      steps: [{ buttonLabel: "Four", expectedLabel: "Display is 4" }, { buttonLabel: "Three", expectedLabel: "Display is 43" }, { buttonLabel: "Equals", expectedLabel: "Display is 5,461" }] });
    const kinds = f.calls.slice(before).map((call) => call.kind);
    assert.equal(kinds.filter((kind) => kind === "read_structure").length, 3, kinds.join(","));
    assert.equal(kinds.filter((kind) => kind === "click_element").length, 3);
  } finally { f.close(); }
});


import { buildNumberedList, isNumberedRef, resolveNumberedActionRefs, type NumberedControlInput } from "../src/lib/native/observation-numbered-list";

const winFixture = (name: string) => JSON.parse(readFileSync(join(process.cwd(), "scripts", "fixtures", "uia-win11", `${name}.json`), "utf8")) as
  { structure: { elements: Array<Record<string, unknown> & { ref: string; role: string; label: string; rect: { x: number; y: number; width: number; height: number }; actions?: Record<string, boolean> }> } };

test("numbered list on the modeled Win11 Notepad, Save As, Chrome and Calculator fixtures: stable numbering and byte reduction (modeled trees, not live captures)", (t) => {
  for (const name of ["notepad", "save-as-dialog", "chrome", "calculator"]) {
    const elements = winFixture(name).structure.elements;
    const controls: NumberedControlInput[] = elements.map((element) => ({ ref: element.ref, role: element.role, label: element.label, rect: element.rect,
      enabled: element.enabled as boolean, focused: element.focused as boolean,
      actions: Object.entries(element.actions ?? {}).filter(([, on]) => on).map(([action]) => action), canReplaceValue: element.actions?.setValue === true }));
    const list = buildNumberedList(controls);
    const legacy = JSON.stringify({ controls: elements.map(({ ref, label, role, enabled, rect, actions, depth }) => ({ ref, label, role, enabled, rect, actions, depth })), structure: { status: "complete", elements } });
    t.diagnostic(`${name}: ${elements.length} elements, legacy ${Buffer.byteLength(legacy)} bytes -> numbered ${Buffer.byteLength(list.text)} bytes (${list.shown} listed)`);
    const numbers = [...list.byNumber.keys()];
    assert.deepEqual(numbers, numbers.map((_, index) => String(index + 1)), `${name}: numbers are 1..N with no gaps`);
    assert.ok(Buffer.byteLength(list.text) * 2 < Buffer.byteLength(legacy), `${name}: numbered list is at least 2x smaller`);
  }
});

test("numbered refs: a numeric ref resolves only against its own observation revision; real refs pass through untouched", () => {
  const byNumber = new Map([["1", "control_a"], ["2", "control_b"]]);
  const click = { kind: "click", locator: { kind: "element", ref: "2", snapshotId: "rev-1" } };
  assert.deepEqual(resolveNumberedActionRefs(click, byNumber, "rev-1"), { action: { kind: "click", locator: { kind: "element", ref: "control_b", snapshotId: "rev-1" } } });
  assert.deepEqual(resolveNumberedActionRefs(click, byNumber, "rev-2"), { unresolved: "2" }, "another revision's number is stale");
  assert.deepEqual(resolveNumberedActionRefs({ ...click, locator: { ...click.locator, ref: "9" } }, byNumber, "rev-1"), { unresolved: "9" });
  const real = { kind: "click", locator: { kind: "element", ref: "control_0f3a", snapshotId: "rev-1" } };
  assert.equal((resolveNumberedActionRefs(real, byNumber, "rev-1") as { action: unknown }).action, real);
  assert.equal(isNumberedRef("12"), true);
  assert.equal(isNumberedRef("0"), false);
  assert.equal(isNumberedRef("control_12"), false);
});

test("a clipboard-only action does not trigger a full structure read of the target", async () => {
  const f = await fixture({ numbered: true });
  try {
    f.startCalculator();
    const { target } = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "background" });
    const before = f.calls.length;
    const result = await f.call("m9r_computer_action", { action: { kind: "clipboard", mode: "read", operationId: "numbered-clipboard-1", targetId: target.targetId,
      targetRevision: target.revision, includeText: false } });
    const kinds = f.calls.slice(before).map((call) => call.kind);
    assert.deepEqual(kinds, ["clipboard_read"], "only the clipboard operation reached the native host; no read_structure");
    assert.equal((result.result as { dispatchStatus?: string }).dispatchStatus, "dispatched");
  } finally { f.close(); }
});

// T838, 2026-12-13: Codex wrote the clipboard, then Ctrl+V was refused as "revision-superseded". Its own clipboard write had
// advanced the window's revision, and nothing told its observation.
test("a paste right after the agent's own clipboard write is not refused as out of date, but another agent's change still is", async () => {
  const f = await fixture({ numbered: true });
  try {
    f.startFence();
    const { target } = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "owner-preview" });
    const base = { targetId: target.targetId, targetRevision: target.revision };
    const write = (operationId: string) => f.call("m9r_computer_action", { action: { ...base, kind: "clipboard", mode: "write", text: "https://example.com/", confirmSharedClipboard: true, operationId } });
    assert.equal((await write("clip-1")).result.dispatchStatus, "dispatched");
    f.advanceFence();
    assert.equal((await write("clip-2")).result.error?.code, "revision-superseded", "another agent changed the window in between");
    const fresh = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "owner-preview" });
    Object.assign(base, { targetId: fresh.target.targetId, targetRevision: fresh.target.revision });
    assert.equal((await write("clip-3")).result.dispatchStatus, "dispatched");
    const paste = await f.call("m9r_computer_action", { action: { ...base, kind: "keys", keys: ["Ctrl+V"], operationId: "paste-1" } });
    assert.equal(paste.result.dispatchStatus, "dispatched", JSON.stringify(paste.result));
  } finally { f.close(); }
});
