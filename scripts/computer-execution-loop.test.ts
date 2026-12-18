import assert from "node:assert/strict";
import test from "node:test";
import { compactObservationPayload } from "../src/lib/native/observation-payload";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { registerComputerUseTools } from "../src/lib/native/computer-use-mcp";
import { createLocalStore } from "../src/lib/native/local-store";
import type { WebBrokerClient } from "../src/lib/native/web-broker-client";
import type { ComputerUseTarget, ComputerUseResult } from "../src/lib/native/computer-use-contract";
import type { StageTimingEvent } from "../src/lib/native/inbox-core";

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

async function fixture() {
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
  let browserAddress=false;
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
  const web: Pick<WebBrokerClient, "prepareTaskStage" | "taskStageAction"> = {
    prepareTaskStage: async () => ({ ok: true }),
    async taskStageAction(_token, _taskId, input, _mode, operationId) {
      const action = input as { kind: string; preservePopupEvidence?: boolean };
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
          elements: [
            ...["Four", "Three", "Equals", "Multiply by"].map((label, index) => ({ ref: `uia:${index + 1}`, label, role: "Button",
              enabled: true, actions: ["invoke"], rect: { x: 1 + index * 52, y: 2, width: 50, height: 20 } })),
            { ref: "uia:5", label: label ?? "Display is 127", role: "Text" },
          ] } };
      }
      if (action.kind === "read_structure") return { ok: true, result: { status: unlabeled || completeStructure ? "complete" : "partial",
        windowRef: "fixture-window", capturedAt: new Date().toISOString(),
        ...(structureCoverage ? { coverage: structureCoverage } : {}),
        ...(structureScreenRect ? { screenRect: structureScreenRect } : {}),
        ...(desktopWindows ? { scope: "desktop", windows: desktopWindows } : {}),
        elements: [{ canReplaceValue: controlActions?.includes('setValue'), browserAddress, ref: `uia:${++structureReadCount}`, stableIdentity: "a".repeat(64), label: unlabeled ? "" : observedLabel,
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
    { store, web: web as WebBrokerClient, requireIdentity: async () => identity, identityToken: async () => token, resolveTaskId: () => activeTaskId,
      ownerTaskGoal: () => ownerGoal,
      recordStageTiming: (_id, event) => { imageDelivery.push(event); return true; },
      resolveWorkIdentity: () => ({ workId: "work-original", planRevision: activeTaskId === "T1" ? 0 : 1 }),
      now: () => new Date(clockMs ?? Date.now()) });
  return { markAddress:()=>{browserAddress=true;}, calls, actionsSent, imageDelivery, holdNextStructureRead: () => { const entered = Promise.withResolvers<void>(); const released = Promise.withResolvers<void>(); heldStructureRead = { entered, released }; return { entered: entered.promise, release: () => released.resolve() }; }, startCalculator: (fromOperand = false, expressionDelay = 1) => { calculatorStep = fromOperand ? -1 : 0; delayedExpressionReads = fromOperand ? expressionDelay : 0; }, setNativeFocus: (value: boolean) => { nativeFocus = value; }, setTask: (taskId: string) => { activeTaskId = taskId; }, setFailure: (value: typeof failure) => { failure = value; }, setUnlabeled: () => { unlabeled = true; }, setObservedLabel: (value: string) => { observedLabel = value; },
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

test("compact observations reconstruct complete element details and preserve differing evidence", () => {
  const control = { ref: "one", label: "Rectangle", role: "button", selected: true, rect: { x: 1, y: 2, width: 30, height: 40 } };
  const original = { controls: [control], structure: { status: "partial", coverage: { offscreenContent: "unknown" }, elements: [
    { ...control }, { ...control, label: "Different evidence", selected: false }, { ref: "unmatched", label: "Keep me" },
  ] } };
  const result = compactObservationPayload(original) as typeof original;
  assert.ok(JSON.stringify(result).length < JSON.stringify(original).length);
  assert.deepEqual(result.structure.elements.map(element => ({ ...(element.ref === "one" ? control : {}), ...element })), original.structure.elements);
  assert.equal(result.structure.status, "partial");
  assert.deepEqual(result.structure.coverage, original.structure.coverage);
  assert.equal(original.structure.elements[0].label, "Rectangle", "compaction must not mutate the source evidence");
});

test("selection verification distinguishes present, selected, and unknown without dispatching input", async () => {
  const f = await fixture(); try {
    for (const state of [undefined, false, true]) {
      f.setSelected(state);
      const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
      const structure = observed.observation.structure as unknown as { elementDetails: string; elements: Array<{ ref: string }> };
      assert.match(structure.elementDetails, /observation.controls/);
      assert.ok(structure.elements.every((element: { ref: string }) =>
        observed.observation.controls.some((control: { ref: string }) => control.ref === element.ref)));
      const result = await f.call("m9r_computer_action", { action: { kind: "observe", operationId: `verify-${state}`,
        targetId: observed.target.targetId, targetRevision: observed.target.revision,
        postcondition: { kind: "accessible-control-selected", label: "Action", selected: true } } });
      assert.equal(result.result.effectStatus, state === undefined ? "unknown" : state ? "verified" : "mismatch");
    }
    assert.ok(f.actionsSent.every(action => (action as { kind: string }).kind === "read_structure"), "selection verification dispatches no input");
  } finally { f.close(); }
});

test("computer observations label UIA/OCR text and pixels as untrusted evidence", async () => {
  const f = await fixture(); try {
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const boundary = observed.observation.trustBoundary as { trust?: string; instructionAuthority?: string };
    assert.equal(boundary.trust, "untrusted-observation");
    assert.equal(boundary.instructionAuthority, "none");
  } finally { f.close(); }
});

test("the broker blocks an injected Submit button despite model-provided intent", async () => {
  const f = await fixture(); try {
    f.setObservedLabel("Submit");
    f.setOwnerGoal("Play the video and report its title");
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const result = await f.call("m9r_computer_action", { action: {
      ...click(observed.target, "injected-submit", observed.observation.controls[0]!.ref),
      intent: { mode: "submit", allowAdvance: true, allowSubmit: true },
    } });
    assert.equal(result.result.dispatchStatus, "not-dispatched");
    assert.match(result.result.error?.message ?? "", /owner's task did not explicitly request/);
    assert.equal(f.calls.filter(call => call.kind === "click_element").length, 0);
  } finally { f.close(); }
});

test("isolated-browser tools remain unregistered even if the retired opt-in variable is set", async () => {
  const temp = resolve(".test-tmp"); mkdirSync(temp, { recursive: true });
  const root = mkdtempSync(join(temp, "execution-loop-default-"));
  const store = createLocalStore(root);
  const token = (await store.issueIdentity("codex", "codex", "execution-loop-default")).token;
  const identity = store.verifyIdentity(token)!;
  const handlers = new Map<string, Handler>();
  const priorOptIn = process.env.M9R_ENABLE_ISOLATED_BROWSER;
  try {
    process.env.M9R_ENABLE_ISOLATED_BROWSER = "1";
    registerComputerUseTools({ registerTool(name: string, _descriptor: unknown, handler: Handler) { handlers.set(name, handler); } } as never,
      { store, requireIdentity: async () => identity, identityToken: async () => token, resolveTaskId: () => "T1" });
    assert.equal(handlers.has("m9r_browser_open"), false, "the retired isolated-browser launch tool must not be registered");
    assert.equal(handlers.has("m9r_browser_tabs"), false, "the retired isolated-browser tab tool must not be registered");
  } finally {
    if (priorOptIn === undefined) delete process.env.M9R_ENABLE_ISOLATED_BROWSER;
    else process.env.M9R_ENABLE_ISOLATED_BROWSER = priorOptIn;
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

function click(target: ComputerUseTarget, operationId = "click-one", elementRef = ref) {
  return { kind: "click", operationId, targetId: target.targetId, targetRevision: target.revision,
    locator: { kind: "element", ref: elementRef, snapshotId: target.revision },
    postcondition: { kind: "accessible-control-present", label: "Action" }, includeScreenshot: undefined as boolean | undefined };
}

test("subtree inspection remains revision-qualified and missing partial evidence stays unknown", async () => {
  const f = await fixture(); try {
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const before = f.calls.length;
    const inspected = await f.call("m9r_computer_inspect", { targetId: observed.target.targetId, targetRevision: observed.target.revision,
      rootRef: observed.observation.controls[0]!.ref, query: "Action", limit: 1 });
    assert.equal(inspected.observation.controls.length, 1);
    assert.equal(f.calls.length, before, "inspection adds no redundant native runtime probe");
    assert.equal((inspected.observation as unknown as { absenceEvidence: string }).absenceEvidence, "unknown");
  } finally { f.close(); }
});

test("unlabeled controls qualify for the same-capture visual fallback even when the tree is complete", async () => {
  const f = await fixture(); try {
    f.setUnlabeled();
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    assert.equal(observed.target.capabilities.includes("input.click.point"), true);
    assert.ok((observed.observation as unknown as { capture: unknown }).capture);
    assert.equal(f.calls.length, 1, "the accessibility capture already contained the needed frame");
  } finally { f.close(); }
});

test("desktop observation exposes only the bounded scroll-coverage contract", async () => {
  const f = await fixture(); try {
    f.setCoverage({ scope: "window", visibleViewport: "observed", scrollability: "indicated", offscreenContent: "possible",
      min: 0, max: 99, currentValue: "must-not-leak" });
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    assert.deepEqual((observed.observation as unknown as { structure: { coverage: unknown } }).structure.coverage,
      { scope: "window", visibleViewport: "observed", scrollability: "indicated", offscreenContent: "possible" });
    assert.equal(JSON.stringify(observed.observation).includes("must-not-leak"), false);
    assert.equal(JSON.stringify(observed.observation).includes("\"max\""), false);
  } finally { f.close(); }
});

test("computer-use observation preserves absolute window bounds separately from screenshot-local bounds", async () => {
  const f = await fixture(); try {
    f.setDesktopWindows([{ ref: "desktop-window-1", appName: "editor.exe", title: "Document",
      rect: { x: 120, y: 20, width: 800, height: 600 },
      screenRect: { x: -1800, y: 60, width: 800, height: 600 },
      elements: [] }]);
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const windows = (observed.observation.structure as unknown as { windows: Array<Record<string, unknown>> }).windows;
    assert.deepEqual(windows[0]?.rect, { x: 120, y: 20, width: 800, height: 600 });
    assert.deepEqual(windows[0]?.screenRect, { x: -1800, y: 60, width: 800, height: 600 });
    assert.equal(JSON.stringify(windows).includes("windowId"), false, "opaque native handles never leave the stage boundary");
  } finally { f.close(); }
});

test("app observation exposes its absolute screen frame for later generic window placement", async () => {
  const f = await fixture(); try {
    f.setStructureScreenRect({ x: -1200, y: 40, width: 900, height: 700 });
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    assert.deepEqual((observed.observation.structure as unknown as { screenRect: unknown }).screenRect,
      { x: -1200, y: 40, width: 900, height: 700 });
  } finally { f.close(); }
});

test("computer-use resize result carries the requested and actual native frame", async () => {
  const f = await fixture(); try {
    f.setStructureScreenRect({ x: 100, y: 50, width: 700, height: 500 });
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const requested = { x: 120, y: 70, width: 1, height: 1 };
    const actual = { x: 120, y: 70, width: 320, height: 200 };
    f.setWindowFrameOutcome({ requested, actual, verified: false });
    const result = await f.call("m9r_computer_action", { action: {
      kind: "window_frame", operationId: "window-frame-adjusted", targetId: observed.target.targetId,
      targetRevision: observed.target.revision, ...requested,
    } });
    assert.deepEqual(result.result.windowFrame, { requested, actual, verified: false });
  } finally { f.close(); }
});

test("post-action pixel captures are paired with a fresh accessibility structure read", async () => {
  const f = await fixture(); try {
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const structureReadsBefore = f.calls.filter((call) => call.kind === "read_structure").length;
    const result = await f.call("m9r_computer_action", { action: click(observed.target, "post-action-uia-refresh", observed.observation.controls[0]!.ref) });

    assert.equal(f.calls.filter((call) => call.kind === "read_structure").length, structureReadsBefore + 1,
      "the changed surface must be re-read after the action instead of returning pixels as if they were a structured observation");
    assert.equal(result.observation.structure?.status, "partial");
    assert.equal(result.observation.controls.some((control: { label?: string }) => control.label === "Action"), true,
      "fresh semantic controls remain available for the next decision");
    assert.ok(result.observation.capture, "the refreshed tree retains its same-read screenshot fallback");
  } finally { f.close(); }
});

test("a stale element reference rebases only to the same unique enabled control in the same window", async () => {
  const f = await fixture(); try {
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const refreshed = await f.call("m9r_computer_action", { action: { kind: "observe", operationId: "stable-control-refresh",
      targetId: observed.target.targetId, targetRevision: observed.target.revision } });
    assert.notEqual(refreshed.target.revision, observed.target.revision);
    const result = await f.call("m9r_computer_action", { action: click(observed.target, "stable-control-rebase", observed.observation.controls[0]!.ref) });
    assert.equal(result.result.dispatchStatus, "dispatched");
    assert.equal(result.result.error, undefined);
    const dispatchedClick = [...f.actionsSent].reverse().find((entry) => (entry as { kind?: string }).kind === "click_element") as { ref?: string } | undefined;
    assert.equal(dispatchedClick?.ref, "uia:2",
      "dispatch must use the current native locator resolved from stable identity");
    assert.notEqual(result.target.revision, observed.target.revision,
      "the action response should carry a fresh post-dispatch observation revision");
  } finally { f.close(); }
});

test("a button that remains enabled after dispatch allows the next action using the refreshed revision", async () => {
  const f = await fixture(); try {
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const first = await f.call("m9r_computer_action", { action: {
      ...click(observed.target, "button-review-first", observed.observation.controls[0]!.ref), postcondition: undefined,
    } });
    assert.equal(first.result.dispatchStatus, "dispatched");
    assert.equal(first.result.effectStatus, "observed");
    assert.equal(first.result.error, undefined);

    const second = await f.call("m9r_computer_action", { action: click(first.target, "button-review-second", first.observation.controls[0]!.ref) });
    assert.equal(second.result.dispatchStatus, "dispatched");
    assert.equal(second.result.error, undefined);
    assert.equal(f.calls.filter(call => call.kind === "click_element").length, 2);
  } finally { f.close(); }
});

test("a button click still requires review if the control becomes disabled", async () => {
  const f = await fixture(); try {
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    f.disableControl();
    const result = await f.call("m9r_computer_action", { action: click(observed.target, "button-review-disabled", observed.observation.controls[0]!.ref) });
    assert.equal(result.result.dispatchStatus, "dispatched");
    assert.equal(result.result.error?.code, "post-action-review-required");
    assert.equal(Reflect.get(result,"recovery")?.reason,"control-changed");
    assert.equal(Reflect.get(result,"review")?.revision,result.target.revision);
  } finally { f.close(); }
});

test("a button click still enforces an explicit effect postcondition", async () => {
  const f = await fixture(); try {
    f.setSelected(false);
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const result = await f.call("m9r_computer_action", { action: {
      ...click(observed.target, "button-review-mismatch", observed.observation.controls[0]!.ref),
      postcondition: { kind: "accessible-control-selected", label: "Action", selected: true },
    } });
    assert.equal(result.result.dispatchStatus, "dispatched");
    assert.equal(result.result.error?.code, "postcondition-mismatch");
  } finally { f.close(); }
});

test("an unsupported optional postcondition is reported as observed when dispatch and fresh state are available", async () => {
  const f = await fixture(); try {
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const result = await f.call("m9r_computer_action", { action: {
      ...click(observed.target, "unsupported-proof-format", observed.observation.controls[0]!.ref),
      postcondition: { kind: "visible-text-contains", text: "a browser-only text observation" },
    } });
    assert.equal(result.result.dispatchStatus, "dispatched");
    assert.equal(result.result.effectStatus, "observed");
    assert.equal(result.result.error, undefined);
  } finally { f.close(); }
});

test("ordinary text field and toggle clicks continue from a fresh non-contradictory observation", async (t) => {
  for (const [role, action] of [["Edit", "invoke"], ["Button", "toggle"]] as const) {
    await t.test(`${role} (${action})`, async () => {
      const f = await fixture(); try {
        f.setControlType(role, [action]);
        const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
        const clickResult = await f.call("m9r_computer_action", { action: click(observed.target, "review-gate-click", observed.observation.controls[0]!.ref) });
        assert.equal(clickResult.result.dispatchStatus, "dispatched");
        assert.equal(clickResult.result.effectStatus, "observed");
        assert.equal(clickResult.result.error, undefined, JSON.stringify(clickResult));
        const continued = await f.call("m9r_computer_action", { action: click(clickResult.target, "review-gate-resolved", clickResult.observation.controls[0]!.ref) });
        assert.equal(continued.result.dispatchStatus, "dispatched");
        assert.equal(f.calls.filter((call) => call.kind === "click_element").length, 2,
          "a fresh observation is enough without a control-specific postcondition recipe");
      } finally { f.close(); }
    });
  }
});

test("repeating a stale handle gets one observation and no blind click", async () => {
  const f = await fixture(); try {
    const observed = await f.call("m9r_computer_observe", { target:"app-window", appWindowHandle });
    const stale = { ...observed.target, revision: "never-issued" };
    const first = await f.call("m9r_computer_action", { action: click(stale,"first-stale") });
    assert.ok(first.observation);
    const calls = f.calls.length;
    const repeated = await f.call("m9r_computer_action", { action: click(stale,"second-stale") });
    assert.equal(f.calls.length, calls);
    assert.equal(f.calls.some(call => call.kind === "click_element"), false);
    assert.equal(Reflect.get(first,"recovery")?.decision, "re_observe_and_replan");
    assert.equal(Reflect.get(repeated,"recovery")?.decision, "fail_fast_and_report");
  } finally { f.close(); }
});

test("repeated pre-dispatch resource waits do not exhaust the action failure breaker", async () => {
  const f = await fixture(); try {
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    f.setFailure("before");
    for (let attempt = 1; attempt <= 3; attempt++) {
      const refused = await f.call("m9r_computer_action", { action: click(observed.target, `resource-wait-${attempt}`, observed.observation.controls[0]!.ref) });
      assert.equal(refused.result.dispatchStatus, "not-dispatched");
      assert.equal(refused.result.error?.code, "foreground-lease");
      assert.equal(refused.result.error?.retry, "wait");
    }
    f.setFailure("none");
    const fresh = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const resumed = await f.call("m9r_computer_action", { action: click(fresh.target, "resource-wait-resumed", fresh.observation.controls[0]!.ref) });
    assert.equal(resumed.result.dispatchStatus, "dispatched", "the same task can continue after the temporary resource clears");
  } finally { f.close(); }
});

test("a fresh observation after a mismatch clears the review latch so the agent can correct state", async () => {
  const f = await fixture(); try {
    f.setSelected(false);
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const mismatched = await f.call("m9r_computer_action", { action: {
      ...click(observed.target, "mismatch-before-recovery", observed.observation.controls[0]!.ref),
      postcondition: { kind: "accessible-control-selected", label: "Action", selected: true },
    } });
    assert.equal(mismatched.result.effectStatus, "mismatch");

    const stillContradictory = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const resumed = await f.call("m9r_computer_action", { action: click(stillContradictory.target, "correct-after-reviewed-mismatch", stillContradictory.observation.controls[0]!.ref) });
    assert.equal(resumed.result.dispatchStatus, "dispatched");
    assert.equal(resumed.result.error, undefined);
  } finally { f.close(); }
});

test("popup field clicks select the owned modal and allow subsequent popup text insertion", async () => {
  const f = await fixture(); try {
    f.showPopup();
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const selected = await f.call("m9r_computer_action", { action: {
      kind: "click", operationId: "save-dialog-field", targetId: observed.target.targetId, targetRevision: observed.target.revision,
      locator: { kind: "point", x: 46, y: 18, coordinateSpace: "target-local" }, targetPopup: true,
    } });
    const freshTarget = (await f.call("m9r_computer_action", { action: { kind: "observe", operationId: "save-dialog-reobserve",
      targetId: selected.target.targetId, targetRevision: selected.target.revision } })).target;
    const entered = await f.call("m9r_computer_action", { action: {
      kind: "text", mode: "insert", text: "M9R-demo-smoke.txt", targetPopup: true,
      operationId: "save-dialog-filename", targetId: freshTarget.targetId, targetRevision: freshTarget.revision,
    } });
    assert.equal(entered.result.dispatchStatus, "dispatched");
    assert.deepEqual(f.actionsSent.filter((action) => ["click", "type"].includes((action as { kind: string }).kind))
      .map((action) => ({ kind: (action as { kind: string }).kind, view: (action as { view?: string }).view })),
    [{ kind: "click", view: "popup" }, { kind: "type", view: "popup" }]);
    const dispatchedBeforeInvalidReplace = f.actionsSent.length;
    const invalidReplace = await f.callRaw("m9r_computer_action", { action: {
      kind: "text", mode: "replace", text: "bad", targetPopup: true, operationId: "popup-replace-no-ref",
      targetId: freshTarget.targetId, targetRevision: freshTarget.revision,
    } });
    assert.match(JSON.stringify(invalidReplace), /Popup text insertion/);
    assert.equal(f.actionsSent.length, dispatchedBeforeInvalidReplace, "popup replacement is rejected before dispatch because it has no exact popup-local field point");
  } finally { f.close(); }
});

test("capability refusal reports only alternatives observed on the same stable control or target", async () => {
  const f = await fixture(); try {
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const callsBefore = f.actionsSent.length;
    const refused = await f.callRaw("m9r_computer_action", { action: {
      kind: "text", mode: "replace", text: "replacement", operationId: "unsupported-replace",
      targetId: observed.target.targetId, targetRevision: observed.target.revision,
      locator: { kind: "element", ref: observed.observation.controls[0]!.ref, snapshotId: observed.target.revision },
    } });
    const response = JSON.stringify(refused.structuredContent);
    assert.match(response, /same enabled control/);
    assert.match(response, /advertises keyboard input/);
    assert.match(response, /preserve the requested replace-versus-insert behavior/);
    assert.equal(f.actionsSent.length, callsBefore, "alternatives are surfaced for re-planning and are not silently substituted");
  } finally { f.close(); }
});

test("popup-local fallback pixels are never reused as a fresh app observation", async () => {
  const f = await fixture(); try {
    f.showPopup();
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const structureReadsBefore = f.calls.filter((call) => call.kind === "read_structure").length;
    f.setPopupCaptureFallback();
    const result = await f.call("m9r_computer_action", { action: {
      kind: "click", operationId: "popup-close-no-parent-capture", targetId: observed.target.targetId,
      targetRevision: observed.target.revision,
      locator: { kind: "point", x: 46, y: 18, coordinateSpace: "target-local" }, targetPopup: true,
    } });

    assert.equal(result.result.dispatchStatus, "dispatched", "the successful input receipt survives the missing parent capture");
    assert.equal(result.result.effectStatus, "unknown", "the popup-local image cannot verify an app-window effect");
    assert.equal(result.result.error?.code, "post-action-observation-failed");
    assert.equal(f.calls.filter((call) => call.kind === "read_structure").length, structureReadsBefore,
      "popup-local pixels must not trigger an app-window UIA reread using the wrong coordinate frame");
    assert.equal(result.observation, undefined, "no popup-scoped pixels are presented as the app target's latest observation");
  } finally { f.close(); }
});

test("program observations return bounded image attachments and keep bytes out of the VM data", async () => {
  const f = await fixture(); try {
    f.showPopup();
    const { content, structuredContent } = await f.callRaw("m9r_computer_program", { code: `
      const first = await m9r.observe({ target: "app-window", appWindowHandle: "${appWindowHandle}", representation: "visual" });
      await m9r.sleep(0);
      const second = await m9r.observe({ target: "app-window", appWindowHandle: "${appWindowHandle}", representation: "visual" });
      await m9r.observe({ target: "app-window", appWindowHandle: "${appWindowHandle}", representation: "visual" });
      return { first, second };
    ` });
    assert.equal(content?.filter((block) => block.type === "image").length, 4);
    assert.deepEqual(structuredContent.imageEvidence?.map(({ imageIndex, call, source }) => [imageIndex, call, source]),
      [[1, 1, "observe"], [2, 1, "observe"], [3, 2, "observe"], [4, 2, "observe"]]);
    assert.deepEqual({ delivered: structuredContent.imageDelivery?.delivered, omitted: structuredContent.imageDelivery?.omitted }, { delivered: 4, omitted: 2 });
    assert.doesNotMatch(JSON.stringify(structuredContent.program?.value), /data:image|dataUrl/);
    assert.deepEqual(f.imageDelivery.filter(({ phase }) => phase === "image-delivery").map(({ images }) => images),
      [{ count: 4, decodedBytes: 4, base64Bytes: 16, omitted: 2 }]);
  } finally { f.close(); }
});

test("a visual action reuses its returned read-back image and a program delivers it", async () => {
  const f = await fixture(); try {
    const { content, structuredContent } = await f.callRaw("m9r_computer_program", { code: `
      const observed = await m9r.observe({target: "app-window", appWindowHandle: "${appWindowHandle}", representation: "visual"});
      const outcome = await m9r.act({ kind: "click", operationId: "program-pixel-click",
        targetId: observed.target.targetId, targetRevision: observed.target.revision,
        locator: { kind: "point", x: 46, y: 18, coordinateSpace: "target-local" } });
      return outcome.result.dispatchStatus;
    ` });
    assert.equal(structuredContent.program?.value, "dispatched");
    assert.deepEqual(f.calls.map(({ kind }) => kind), ["capture", "click"]);
    assert.equal(content?.filter((block) => block.type === "image").length, 2);
    assert.deepEqual(structuredContent.imageEvidence?.map(({ source }) => source), ["observe", "act"]);
  } finally { f.close(); }
});

test("retired browser targets fail explicitly instead of waiting for an extension", async () => {
  const f = await fixture(); try {
    const result = await f.callRaw("m9r_computer_observe", { target: "browser-tab", tab: "one" });
    assert.match(JSON.stringify(result), /extension-backed browser route is retired|stage_app/i);
  } finally { f.close(); }
});

test("partial desktop evidence uses its same-capture fallback and recoverable pointer refusals release claims", async () => {
  const f = await fixture(); try {
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const element = observed.observation.controls[0]!;
    const action = click(observed.target, "desktop-click", element.ref);
    f.setFailure("before");
    const refused = await f.call("m9r_computer_action", { action });
    assert.equal(refused.result.deliveryReceipt?.delivery, "not-delivered");
    assert.equal(refused.result.error?.retry, "wait");
    const refusedActionEvidence = f.imageDelivery.find((event) => event.phase === "action" && event.status === "error");
    assert.match(refusedActionEvidence?.detail ?? "", /computer-use: dispatch=not-dispatched; effect=not-checked/,
      "a refused computer-use action must be recorded so a later completion cannot hide it");
    f.setFailure("none");
    const fresh = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const success = await f.call("m9r_computer_action", { action: click(fresh.target, "desktop-click", fresh.observation.controls[0]!.ref) });
    assert.equal(success.result.dispatchStatus, "dispatched");
    assert.equal(f.calls.some((call) => call.kind === "window_status" || call.kind === "capture"), false, "no duplicate lifecycle/screenshot probe");
    assert.equal(f.calls.filter((call) => call.kind === "click_element").length, 2, "the first attempt was a proven pre-dispatch refusal");
  } finally { f.close(); }
});

test("desktop actions with complete structure return a semantic change summary and attach requested pixels", async () => {
  const f = await fixture(); try {
    f.setCompleteStructure();
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const action = click(observed.target, "desktop-click-summary", observed.observation.controls[0]!.ref);
    const normal = await f.callRaw("m9r_computer_action", { action });
    const normalBody = normal.structuredContent as unknown as { observation?: { structure?: unknown; change?: { summary?: string } } };
    assert.equal(typeof normalBody.observation?.change?.summary, "string");
    assert.match(normalBody.observation!.change!.summary!, /control changes|changed|unchanged/i);
    assert.equal(normal.content?.some((item) => item.type === "image"), false,
      `structured actions should not repeat a screenshot by default (structure=${Boolean(normalBody.observation?.structure)}, content=${JSON.stringify(normal.content?.map((item) => item.type))})`);
    assert.equal(([...f.actionsSent].reverse().find((item) => (item as { kind?: string }).kind === "click_element") as { captureOnSuccess?: boolean } | undefined)?.captureOnSuccess, false,
      "semantic clicks ask the native stage for structure-only proof instead of capturing and discarding a bitmap");

    const reviewed = await f.call("m9r_computer_action", { action: { kind: "observe", operationId: "desktop-click-explicit-image-review",
      targetId: normal.structuredContent.target.targetId, targetRevision: normal.structuredContent.target.revision } });
    const visualAction = click(reviewed.target, "desktop-click-explicit-image", reviewed.observation.controls[0]!.ref);
    visualAction.includeScreenshot = true;
    const visual = await f.callRaw("m9r_computer_action", { action: visualAction });
    assert.equal(visual.content?.some((item) => item.type === "image"), true, "the caller can request a screenshot explicitly");
    assert.equal(([...f.actionsSent].reverse().find((item) => (item as { kind?: string }).kind === "click_element") as { captureOnSuccess?: boolean } | undefined)?.captureOnSuccess, true);
  } finally { f.close(); }
});

test("observation refs expire on a new revision, not on wall-clock age", async () => {
  const f = await fixture(); try {
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    f.setNow(observed.target.observedAt + 180_000);
    const result = await f.call("m9r_computer_action", { action: click(observed.target, "aged-but-current-ref", observed.observation.controls[0]!.ref) });
    assert.equal(result.result.dispatchStatus, "dispatched");
    assert.equal(f.calls.filter((call) => call.kind === "click_element").length, 1, "the still-current ref is dispatched instead of rejected and refreshed");
  } finally { f.close(); }
});

test("a target observed for a task is invalidated the instant that task ends, not on the next LRU/TTL pass", async () => {
  // Batch 3 of the 2026-12-08 stale-state audit: pruneTargets() is a pure capacity/TTL cap and
  // never consults task state, so before this fix an ended task's ref stayed fully resolvable
  // until eviction or the next unrelated observation happened to touch the same key. Prove the
  // committed task-ended event removes it immediately, with no revision change and no new
  // observation involved at all.
  const f = await fixture(); try {
    const { task } = await f.store.addTask({ from: "you", to: "codex", goal: "Observe then finish", origin: "human_typed", idempotencyKey: "batch-3-task" });
    f.setTask(task.id);
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    assert.ok(observed.observation.controls.length > 0);
    assert.equal((await f.store.cancelTask(task.id, "done for this test"))?.receipt?.state, "canceled");
    const clicksBefore = f.calls.filter((call) => call.kind === "click_element").length;
    const result = await f.call("m9r_computer_action", { action: click(observed.target, "stale-after-task-end", observed.observation.controls[0]!.ref) });
    assert.equal(result.result.dispatchStatus, "not-dispatched");
    assert.equal(f.calls.filter((call) => call.kind === "click_element").length, clicksBefore,
      "the ended task's target must never dispatch a click, even against its exact un-superseded revision");
  } finally { f.close(); }
});

test("a late observation cannot recreate computer-use refs after its task attempt ends", async () => {
  const f = await fixture();
  const { task } = await f.store.addTask({ from: "you", to: "codex", goal: "Observe the active app", origin: "human_typed", idempotencyKey: "late-observation" });
  f.setTask(task.id);
  const gate = f.holdNextStructureRead();
  try {
    const pending = f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    await gate.entered;
    await f.store.cancelTask(task.id, "end attempt while read is in flight");
    gate.release();
    const outcome = await pending;
    assert.equal(outcome.target, undefined);
    assert.match(String(outcome.error), /attempt changed during observation/);
  } finally { gate.release(); f.close(); }
});

test("an unverified semantic click uses fresh native keyboard focus, never a requested focus flag, to select text input", async () => {
  const f = await fixture(); try {
    for (const focused of [false, true]) {
      f.setNativeFocus(focused);
      const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
      const selected = await f.call("m9r_computer_action", { action: { ...click(observed.target, `focus-${focused}`, observed.observation.controls[0]!.ref),
        postcondition: undefined, confirmFocusForeground: !focused } });
      const reviewed = await f.call("m9r_computer_action", { action: { kind: "observe", operationId: `focus-review-${focused}`,
        targetId: selected.target.targetId, targetRevision: selected.target.revision } });
      const text = await f.call("m9r_computer_action", { action: { kind: "text_then_enter", operationId: `query-${focused}`,
        targetId: reviewed.target.targetId, targetRevision: reviewed.target.revision, text: "A search query" } });
      assert.equal(text.result.dispatchStatus, focused ? "dispatched" : "not-dispatched");
    }
    assert.equal(f.calls.filter(call => call.kind === "type_then_enter").length, 1);
  } finally { f.close(); }
});

test("desktop text-then-Enter batches require a selected exact app target and never replay or bypass no-submit intent", async () => {
  const f = await fixture(); try {
    const observed = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const selected = await f.call("m9r_computer_action", { action: click(observed.target, "batch-select", observed.observation.controls[0]!.ref) });
    const target = (await f.call("m9r_computer_action", { action: { kind: "observe", operationId: "batch-select-review",
      targetId: selected.target.targetId, targetRevision: selected.target.revision } })).target;
    const action = { kind: "text_then_enter", operationId: "text-enter-once", targetId: target.targetId, targetRevision: target.revision, text: "bounded query" };
    const completed = await f.call("m9r_computer_action", { action });
    assert.equal(completed.result.dispatchStatus, "dispatched");
    assert.deepEqual(completed.result.batchOutcome, { status: "complete", completedSteps: 2, totalSteps: 2 });
    await f.call("m9r_computer_action", { action });
    assert.equal(f.calls.filter((call) => call.kind === "type_then_enter").length, 1, "same operation receipt prevents replay");

    const after = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const selectedAgain = await f.call("m9r_computer_action", { action: click(after.target, "batch-select-no-submit", after.observation.controls[0]!.ref) });
    const selectedAgainReviewed = await f.call("m9r_computer_action", { action: { kind: "observe", operationId: "batch-select-no-submit-review",
      targetId: selectedAgain.target.targetId, targetRevision: selectedAgain.target.revision } });
    const noSubmitAction = { kind: "text_then_enter", operationId: "text-enter-forbidden", targetId: selectedAgainReviewed.target.targetId,
      targetRevision: selectedAgainReviewed.target.revision, text: "must stay local", intent: { mode: "prepare", allowAdvance: false, allowSubmit: false } };
    const beforeForbidden = f.calls.filter((call) => call.kind === "type_then_enter").length;
    const refused = await f.call("m9r_computer_action", { action: noSubmitAction });
    assert.equal(refused.result.dispatchStatus, "not-dispatched");
    assert.match(refused.result.error?.message ?? "", /forbids submit-like Enter/);
    assert.equal(f.calls.filter((call) => call.kind === "type_then_enter").length, beforeForbidden, "no-submit blocks both batch steps before text dispatch");

    const fresh = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle });
    const selectedPartial = await f.call("m9r_computer_action", { action: click(fresh.target, "batch-select-partial", fresh.observation.controls[0]!.ref) });
    const selectedPartialReviewed = await f.call("m9r_computer_action", { action: { kind: "observe", operationId: "batch-select-partial-review",
      targetId: selectedPartial.target.targetId, targetRevision: selectedPartial.target.revision } });
    const partialAction = { kind: "text_then_enter", operationId: "text-enter-partial", targetId: selectedPartialReviewed.target.targetId,
      targetRevision: selectedPartialReviewed.target.revision, text: "already inserted" };
    f.setBatchFailure("partial");
    const partial = await f.call("m9r_computer_action", { action: partialAction });
    assert.equal(partial.result.dispatchStatus, "dispatched", "the text step was delivered");
    assert.deepEqual(partial.result.batchOutcome, { status: "partial", completedSteps: 1, totalSteps: 2,
      stoppedAt: "enter", message: "Owner interaction paused before Enter; no key was sent." });
    assert.equal(partial.result.error?.retry, "never", "the completed text step must not be replayed");
  } finally { f.close(); }
});

test("background button sequence continues from the applied Calculator operator", async () => {
  const f = await fixture();
  try {
    f.startCalculator();
    const { target } = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "background" });
    const input = { targetId: target.targetId, targetRevision: target.revision, sequenceId: "continue-multiplication",
      steps: [
        { buttonLabel: "Four", expectedLabel: "Display is 4" },
        { buttonLabel: "Three", expectedLabel: "Display is 43" },
        { buttonLabel: "Equals", expectedLabel: "Display is 5,461" },
      ] };
    const result = await f.call("m9r_background_buttons", input);
    const sequence = (result as unknown as { sequence: { completed: number; total: number; status: string; stepChanges: Array<{ revision: string; axDiff: { status: string } }> } }).sequence;
    assert.equal(sequence.completed, 3);
    assert.equal(sequence.total, 3);
    assert.equal(sequence.status, "verified");
    assert.equal(sequence.stepChanges.length, 3);
    assert.ok(sequence.stepChanges.every(step => step.revision && step.axDiff?.status), "each batched action includes its compact AX change summary and fresh revision");
    assert.equal(f.calls.filter(call => call.kind === "click_element").length, 3);
    await f.call("m9r_background_buttons", input);
    assert.equal(f.calls.filter(call => call.kind === "click_element").length, 3);
  } finally { f.close(); }
});
test("background button refusal identifies the incompatible mode and forbids blind retry", async () => {
  const f = await fixture();
  try {
    const { target } = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "owner-preview" });
    const result = await f.call("m9r_background_buttons", { targetId: target.targetId, targetRevision: target.revision,
      sequenceId: "wrong-mode", steps: [{ buttonLabel: "One", expectedLabel: "Display is 1" }] });
    const reason = (result as unknown as { sequence: { reason: string; completed: number } }).sequence;
    assert.equal(reason.completed, 0);
    assert.match(reason.reason, /not in background mode/i);
    assert.match(reason.reason, /Do not retry/i);
    assert.equal(f.calls.some((call) => call.kind === "click_element"), false);
  } finally { f.close(); }
});
test("background sequence preserves exact checks when available without invoking buttons twice", async () => {
  const f = await fixture();
  try {
    f.startCalculator(true);
    const { target } = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "background" });
    const result = await f.call("m9r_background_buttons", {
      targetId: target.targetId, targetRevision: target.revision, sequenceId: "full-multiply",
      steps: [
        { buttonLabel: "Multiply by", expectedLabel: "127 ×" },
        { buttonLabel: "Four", expectedLabel: "Display is 4" },
        { buttonLabel: "Three", expectedLabel: "Display is 43" },
        { buttonLabel: "Equals", expectedLabel: "Display is 5461" },
      ],
    });
    const sequence = (result as unknown as { sequence: { completed: number; total: number; status: string; stepChanges: Array<unknown> } }).sequence;
    assert.equal(sequence.completed, 4);
    assert.equal(sequence.total, 4);
    assert.ok(sequence.status === "verified" || sequence.status === "observed");
    assert.equal(sequence.stepChanges.length, 4);
    assert.equal(f.calls.filter(call => call.kind === "click_element").length, 4);
  } finally { f.close(); }
});
test("background sequence proceeds as observed when no specialized effect label is available", async () => {
  const f = await fixture();
  try {
    const { target } = await f.call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "background" });
    const result = await f.call("m9r_background_buttons", {
      targetId: target.targetId, targetRevision: target.revision, sequenceId: "generic-observed-effect",
      steps: [{ buttonLabel: "Action", expectedLabel: "A specialized proof label unavailable in this UI" }],
    });
    const sequence = (result as unknown as { sequence: { completed: number; status: string; stepChanges: Array<{ effectStatus: string }> } }).sequence;
    assert.equal(sequence.completed, 1);
    assert.equal(sequence.status, "observed");
    assert.equal(sequence.stepChanges[0]?.effectStatus, "observed");
    assert.equal(f.calls.filter(call => call.kind === "click_element").length, 1);
  } finally { f.close(); }
});

test("local selection proof follows stable identity across rotated refs",async()=>{
  const f=await fixture();
  try {
    f.setControlType("TabItem",["select"]);
    f.setSelected(false);
    const before=await f.call("m9r_computer_observe",{target:"app-window",appWindowHandle});
    f.setSelected(true);
    const after=await f.call("m9r_computer_action",{action:{...click(before.target,"selection-local",before.observation.controls[0]!.ref),postcondition:undefined}});
    assert.equal(after.result.effectStatus,"verified",JSON.stringify(after.result));
    assert.equal(after.result.error,undefined);
  }finally{f.close();}
});

test("navigation uses only the identified owner-preview address field",async()=>{
 for(const address of [false,true]){
   const f=await fixture();
   try{
     if(address)f.markAddress();
     f.setNativeFocus(true);
     f.setControlType("Edit",["setValue"]);
     const {target}=await f.call("m9r_computer_observe",{target:"app-window",appWindowHandle,mode:"owner-preview"});
     const r=await f.call("m9r_computer_action",{action:{kind:"navigate",url:"https://example.org/",targetId:target.targetId,targetRevision:target.revision,operationId:"url"}});
     assert.equal(f.calls.some(c=>c.kind==="type_then_enter"),address,JSON.stringify(r.result.error));
   }finally{f.close();}
 }
});
