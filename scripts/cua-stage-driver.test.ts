import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { createCuaStageDriver as createCuaStageDriverCore, topmostWindowAtScreenPoint, type CuaStageDriverDependencies } from "../src/lib/native/cua-stage-driver";
import { createWindowsDesktopStageManager, type NativeDesktopLayoutWindow, type NativeWindowStructureElement } from "../src/lib/native/windows-desktop-stage";
import { parseTaskStageAction, runTaskStageAction } from "../src/lib/native/task-stage-actions";
import { DesktopInputNotDispatchedError, DesktopInputOutcomeUnknownError } from "../src/lib/native/desktop-input-errors";
import { StageCaptureRefreshError } from "../src/lib/native/stage-errors";

const windowId = "9223372036854775807";
const imageData = Buffer.from("stage-window-image").toString("base64");
type NativeStageFixture = {
  state?: Record<string, unknown>;
  windows?: Array<Record<string, unknown>>;
  screenSize?: { width: number; height: number };
  desktopOrigin?: { x: number; y: number };
  desktopLayout?: NativeDesktopLayoutWindow[] | null;
  foregroundWindow?: { pid: number; windowId: string; title?: string; className?: string; visible?: boolean; minimized?: boolean };
  responses?: Record<string, Record<string, unknown>>;
  responseSequences?: Record<string, Record<string, unknown>[]>;
  structureRevision?: number;
  calls: Array<Record<string, unknown>>;
};
const nativeStageFixtures = new Map<string, NativeStageFixture>();
function nativeFixture(root: string): NativeStageFixture {
  let fixture = nativeStageFixtures.get(root);
  if (!fixture) {
    fixture = { calls: [], structureRevision: 0 };
    nativeStageFixtures.set(root, fixture);
  }
  return fixture;
}
function setNativeFixture(root: string, fixture: Partial<NativeStageFixture>): void {
  Object.assign(nativeFixture(root), fixture);
}

test("app hotkey and clipboard read do not wait on full-window accessibility evidence", async () => withRoot(async root => {
  await registerStage(root);
  const fixture = nativeFixture(root);
  fixture.responses = { clipboardRead: { ok: true, result: { text: "clipboard result" } } };
  const stage = stageDependencies(root);
  const driver = createCuaStageDriver({ stage: {
    ...stage,
    invokeNative: async (request) => {
      assert.notEqual(request.op, "inspectWindowStructure", "do not start a full-window UIA read");
      return stage.invokeNative!(request);
    },
  } });
  try {
    const proof = await driver.hotkey("stage", ["Ctrl", "A"], undefined, { confirmFocusForeground: true });
    assert.ok("capture" in proof && proof.capture.dataUrl);
    assert.equal(fixture.calls.filter((call) => call.op === "sendKeyCombo").length, 1);
    fixture.calls.length = 0;
    const clipboard = await driver.clipboardRead("stage", true);
    assert.deepEqual(clipboard.clipboard, { text: "clipboard result" });
    assert.equal(fixture.calls.some((call) => call.op === "captureWindow"), false);
  } finally { await driver.shutdown(); }
}));

test("native refs survive token-prefix rotation and revalidate changed control identity before dispatch", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{method: string; value?: unknown}> = [];
  const element = { elementIndex: BigInt(0), elementToken: "walk1:0", role: "Button", depth: 1, label: "Search", enabled: true,
    actions: ["invoke"], frame: { x: 120, y: 70, w: 40, h: 20 } };
  const state = { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
    windowBounds: { x: 100, y: 50, width: 400, height: 200 }, elements: [element], images: [{mimeType:"image/png", dataBase64:imageData}] };
  const driver = createCuaStageDriver({stage:stageDependencies(root),loadSdk:async()=>makeSdk({ testRoot: root,calls,state}) as never});
  const snapshot = await driver.readStructure("stage");
  const readsAfterObservation = calls.filter(call => call.method === "getWindowState").length;
  element.elementToken = "walk2:0";
  assert.equal((await driver.describeElementTarget("stage", snapshot.elements[0]!.ref, {}))?.label, "Search");
  assert.equal(calls.filter(call => call.method === "getWindowState").length, readsAfterObservation,
    "the money gate reuses the label from the observation instead of rereading UIA");
  element.label = "Pay now";
  assert.equal((await driver.describeElementTarget("stage", snapshot.elements[0]!.ref, {}))?.label, "Search",
    "the ref describes exactly what was observed; the action itself revalidates the live control before dispatch");
  await assert.rejects(() => driver.clickElement("stage", snapshot.elements[0]!.ref, undefined,
    { expectedRole: "Button", expectedLabel: "Search" }), (error: unknown) => error instanceof DesktopInputNotDispatchedError && error.code==="control-changed",
    "the actual click still revalidates the live control before dispatch");
  element.label = "Search"; element.frame.x += 100;
  const refreshed = await driver.readStructure("stage");
  assert.equal((await driver.describeElementTarget("stage", refreshed.elements[0]!.ref, {}))?.label, "Search");
  await driver.clickElement("stage", refreshed.elements[0]!.ref, undefined,
    { expectedRole: "Button", expectedLabel: "Search" });
  assert.ok(nativeFixture(root).calls.some((call) => call.op === "invokeWindowElement"),
    "a moved but semantically identical control resolves at its current location instead of treating layout movement as identity loss");
  assert.equal(calls.some(call=>call.method==="callTool"),false,"resolution does not dispatch input");
  await driver.shutdown();
}));

test("a stateless Calculator button accepts native activation with null state verification", async () => withRoot(async root => {
  await registerStage(root);
  const element = { elementIndex: BigInt(0), elementToken: "walk1:0", role: "Button", depth: 1, label: "Seven",
    enabled: true, actions: ["invoke"], frame: { x: 120, y: 70, w: 40, h: 20 } };
  const state = { pid: 4321, windowId: BigInt(windowId), elements: [element], stateVerification: null };
  setNativeFixture(root, { state });
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls: [], state }) as never });
  try {
    const observation = await driver.readStructure("stage");
    const proof = await driver.clickElement("stage", observation.elements[0]!.ref);
    assert.equal(proof.outcome.uiaMechanism, "test-uia");
    assert.equal(proof.outcome.stateVerification, undefined);
    assert.equal(nativeFixture(root).calls.filter((call) => call.op === "invokeWindowElement").length, 1);
  } finally { await driver.shutdown(); }
}));

test("semantic activation carries state-pattern readback and marks a no-op as a mismatch", async () => withRoot(async root => {
  await registerStage(root);
  const element = { elementIndex: BigInt(0), elementToken: "walk1:0", role: "Button", depth: 1, label: "Expand",
    enabled: true, actions: ["invoke"], frame: { x: 120, y: 70, w: 40, h: 20 } };
  const state = { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
    windowBounds: { x: 100, y: 50, width: 400, height: 200 }, elements: [element],
    stateVerification: { pattern: "expand-collapse", status: "mismatch", before: 0, after: 0 },
    images: [{ mimeType: "image/png", dataBase64: imageData }] };
  setNativeFixture(root, { state });
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls: [], state }) as never });
  try {
    const observation = await driver.readStructure("stage");
    const proof = await driver.clickElement("stage", observation.elements[0]!.ref);
    assert.equal(proof.outcome.uiaMechanism, "test-uia");
    assert.deepEqual(proof.outcome.stateVerification, state.stateVerification);
    assert.equal(proof.outcome.status, "suspected-noop");
  } finally { await driver.shutdown(); }
}));

test("only the latest raw ref authorizes dispatch on the selected window",async()=>withRoot(async root=>{
  await registerStage(root);
  const calls: Array<{method: string; value?: unknown}> = [];
  const element = { elementIndex: BigInt(0), elementToken: "walk1:0", role: "Button", depth: 1, label: "Search", enabled: true,
    actions: ["invoke"], frame: { x: 120, y: 70, w: 40, h: 20 } };
  const state = { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
    windowBounds: { x: 100, y: 50, width: 400, height: 200 }, elements: [element], images: [{mimeType:"image/png", dataBase64:imageData}] };
  const driver = createCuaStageDriver({stage:stageDependencies(root),loadSdk:async()=>makeSdk({ testRoot: root,calls,state}) as never});
  const snapshot = await driver.readStructure("stage");
  const ref = snapshot.elements[0]!.ref;
  // Two later, unrelated observations (as any other action's own pre/post-
  // dispatch reads would trigger) each issue a brand new snapshot-local
  // token for the exact same, unchanged control.
  element.elementToken = "walk2:0";
  await driver.readStructure("stage");
  element.elementToken = "walk3:0";
  const fresh=await driver.readStructure("stage");
  assert.equal(await driver.describeElementTarget("stage",ref,{}),undefined);
  await assert.rejects(driver.clickElement("stage",ref),{code:"control-missing"});
  await driver.clickElement("stage",fresh.elements[0]!.ref,undefined,{expectedRole:"Button",expectedLabel:"Search"});
  assert.ok(nativeFixture(root).calls.some((call) => call.op === "invokeWindowElement"),
    "the current locator is still usable");
  await driver.shutdown();
}));

test("explicit background click uses the exact-window message route without the owner's physical pointer", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{method:string;value?:unknown}> = [];
  const driver=createCuaStageDriver({stage:stageDependencies(root),loadSdk:async()=>makeSdk({ testRoot: root,calls,
    callToolResult:{isError:true,errorCode:"background_unavailable",text:"background input is unavailable"}}) as never});
  const result = await driver.click("stage",42,24,undefined,{deliveryMode:"background"});
  assert.equal(result.outcome.status,"unverified");
  assert.equal(nativeFixture(root).calls.some(call => call.op === "postClickToWindow"), true);
  assert.equal(nativeFixture(root).calls.some(call => ["bringToForeground", "sendClick"].includes(String(call.op))), false);
  assert.equal(calls.some(call=>call.method==="click"),false,"the overlay SDK never dispatches app input");
  await driver.shutdown();
}));

test("Cut 9 a dispatched close click needs exact HWND lifecycle proof after capture loss",async()=>withRoot(async root=>{
  await registerStage(root);
  const stage=stageDependencies(root),invoke=stage.invokeNative!;
  let clicked=false,closed=false;
  stage.invokeNative=async request=>{
    if(request.op==="postClickToWindow")clicked=true;
    if(clicked && request.op==="captureWindow")throw Error("window handle is no longer valid");
    if(request.op==="windowStatus")return {ok:true,windowState:closed?"closed":"visible"};
    return invoke(request);
  };
  const driver=createCuaStageDriver({stage,loadSdk:async()=>makeSdk({testRoot:root,calls:[]}) as never});
  const click=()=>driver.click("stage",42,24,undefined,{deliveryMode:"background"});
  try{
    await assert.rejects(click(),/window handle is no longer valid/);
    clicked=false;closed=true;
    const proof=await click();
    assert.ok("postcondition" in proof && (proof.postcondition as {kind:string}).kind==="window-closed");
  }finally{await driver.shutdown();}
}));

test("explicit foreground activation uses native physical input without SDK dispatch", async () => withRoot(async root => {
  await registerStage(root);
  const calls:Array<{method:string;value?:unknown}>=[];
  const driver=createCuaStageDriver({stage:stageDependencies(root),loadSdk:async()=>makeSdk({ testRoot: root,calls}) as never,
    ownerPointer:{get:async()=>{throw Error("native pointer operation missing")},restore:async()=>{throw Error("must not restore")}}});
  const result = await driver.click("stage",42,24,undefined,{confirmFocusForeground:true});
  assert.equal(result.outcome.status,"unverified");
  assert.ok(nativeFixture(root).calls.some(call => call.op === "bringToForeground"), "the requested target window is activated");
  assert.equal(nativeFixture(root).calls.some(call => call.op === "postClickToWindow"), false, "explicit foreground input is not replaced by a queued message");
  assert.ok(nativeFixture(root).calls.some(call => call.op === "sendClick"), "the explicitly requested physical click is dispatched");
  assert.equal(calls.some(call=>call.method==="callTool"),false);
  await driver.shutdown();
}));

test("foreground input dispatches immediately regardless of concurrent owner pointer movement, then restores the pointer", async () => withRoot(async root => {
  await registerStage(root);
  setNativeFixture(root, { responses: { postClickToWindow: {
    ok: false, dispatchState: "not-dispatched", error: "target does not accept window messages",
  } } });
  const calls: Array<{ method: string; value?: unknown }> = [];
  const positions = [{ x: 10, y: 10 }, { x: 30, y: 30 }, { x: 30, y: 30 }];
  const restored: Array<{ x: number; y: number }> = [];
  const driver = createCuaStageDriver({
    stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls }) as never,
    ownerPointer: { get: async () => positions.shift() ?? { x: 30, y: 30 }, restore: async (x, y) => { restored.push({ x, y }); } },
  });
  const result = await driver.click("stage", 42, 24, undefined, { confirmFocusForeground: true });
  assert.equal(result.outcome.foregroundConfirmed, true);
  assert.ok(nativeFixture(root).calls.some((call) => call.op === "sendClick"), "a proven message refusal uses the authorized foreground fallback");
  assert.equal(restored.length, 1, "the owner's resting pointer position is restored after physical input fallback");
  assert.deepEqual(restored,[{x:10,y:10}]);
  await driver.shutdown();
}));

function createCuaStageDriver(deps: CuaStageDriverDependencies & { skipNativeFixturePreload?: boolean } = {}) {
  const manager = deps.manager ?? createWindowsDesktopStageManager(deps.stage);
  let connected: Awaited<ReturnType<NonNullable<CuaStageDriverDependencies["connectRuntime"]>>>;
  const injectedLoadSdk = deps.loadSdk;
  const preloadedSdk = deps.skipNativeFixturePreload ? undefined : injectedLoadSdk?.();
  if (preloadedSdk) void preloadedSdk.catch(() => undefined);
  const driver = createCuaStageDriverCore({
    ...deps,
    manager,
    ...(preloadedSdk ? { loadSdk: async () => await preloadedSdk } : {}),
    connectRuntime: async (sdk) => {
      const driver = sdk.CuaDriver.create(undefined);
      connected = deps.connectRuntime ? await deps.connectRuntime(sdk) : { driver, close: async () => driver.shutdown() };
      return connected;
    },
  });
  // Existing dispatch regressions exercise the explicitly authorized legacy
  // foreground route. The owner-work-mode suite tests the default/refusal gate.
  return new Proxy(driver, { get(target, key) {
    const value = Reflect.get(target, key);
    return typeof value === "function" ? (...args: unknown[]) => manager.withForegroundAuthorization(async () => {}, () => value(...args)) : value;
  } });
}

test("native window capture owns its dimensions instead of inheriting retired Cua frame flags", async () => withRoot(async (root) => {
  await registerStage(root);
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB9sAAAAASUVORK5CYII=";
  const state = { pid: 4321, windowId: BigInt(windowId), screenshotWidth: 1, screenshotHeight: 1,
    windowBounds: { x: 100, y: 50, width: 1, height: 1 },
    images: [{ mimeType: "image/png", dataBase64: png }] };
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, state, calls }) as never });
  const capture = await driver.capture("stage");
  assert.equal(capture.width, 1);
  assert.equal(capture.height, 1);
  assert.ok(nativeFixture(root).calls.some(call => call.op === "captureWindow"));
  assert.equal(calls.some(call => call.method === "getWindowState"), false,"native capture does not depend on Cua snapshots");
}));

test("native stage capture overlaps screenshot and UIA reads while preserving both results", async () => withRoot(async (root) => {
  await registerStage(root);
  const state = { elements: [{ role: "Button", label: "Save", className: "Button", automationId: "save",
    enabled: true, actions: ["invoke"], frame: { x: 120, y: 70, w: 40, h: 20 } }] };
  const stage = stageDependencies(root);
  const invokeNative = stage.invokeNative!;
  const inFlight = new Set<string>();
  let screenshotAndTreeOverlapped = false;
  stage.invokeNative = async (request) => {
    const operation = String(request.op);
    if (operation === "captureWindow" || operation === "inspectWindowStructure") {
      inFlight.add(operation);
      if (inFlight.has("captureWindow") && inFlight.has("inspectWindowStructure")) screenshotAndTreeOverlapped = true;
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight.delete(operation);
    }
    return invokeNative(request);
  };
  const driver = createCuaStageDriver({ stage, loadSdk: async () => makeSdk({ testRoot: root, state, calls: [] }) as never });

  const capture = await driver.capture("stage");
  assert.equal(screenshotAndTreeOverlapped, true, "independent read-only observations start concurrently");
  assert.match(capture.dataUrl, /^data:image\/png;base64,/);
  assert.deepEqual(capture.controls, [{ label: "Save", role: "Button", rect: { x: 20, y: 20, width: 40, height: 20 } }]);
  assert.equal(capture.structure?.elements[0]?.label, "Save");
  assert.equal(nativeFixture(root).calls.filter(call => call.op === "inspectWindowStructure").length, 1);
  await driver.shutdown();
}));

test("a moved exact app window invalidates its observed point before input", async () => withRoot(async (root) => {
  await registerStage(root);
  setNativeFixture(root, { state: { windowBounds: { x: 100, y: 50, width: 200, height: 100 } } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  const initial = await driver.capture("stage");
  assert.ok(initial.captureId);
  setNativeFixture(root, { state: { windowBounds: { x: 120, y: 50, width: 200, height: 100 } } });

  await assert.rejects(driver.click("stage", 10, 10, undefined, { visualFrameId: initial.captureId }), (error) =>
    error instanceof StageCaptureRefreshError && Boolean(error.capture.captureId) && error.capture.captureId !== initial.captureId);
  assert.equal(nativeFixture(root).calls.some(call => ["postClickToWindow", "sendClick", "invokePointControl"].includes(String(call.op))), false);
}));

test("a newer app capture invalidates the previous frame ID at identical bounds", async () => withRoot(async (root) => {
  await registerStage(root);
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  const first = await driver.capture("stage");
  const second = await driver.capture("stage");
  assert.ok(first.captureId);
  assert.notEqual(first.captureId, second.captureId);

  await assert.rejects(driver.click("stage", 10, 10, undefined, { visualFrameId: first.captureId }), (error) =>
    error instanceof StageCaptureRefreshError && Boolean(error.capture.captureId) && error.capture.captureId !== second.captureId);
  assert.equal(nativeFixture(root).calls.some(call => ["postClickToWindow", "sendClick", "invokePointControl"].includes(String(call.op))), false);
}));

test("a different topmost window invalidates an observed desktop point before input", async () => withRoot(async (root) => {
  const identity = { handle: "codex", sessionId: "desktop-layout" };
  await registerOwnerPreview(root, identity);
  const original = { pid: 4321, windowId, x: 0, y: 0, width: 400, height: 300 };
  const covering = { pid: 4322, windowId: "22", x: 0, y: 0, width: 200, height: 150 };
  setNativeFixture(root, { desktopLayout: [original], windows: [original] });
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  const initial = await driver.captureDesktop("preview", identity);
  assert.ok(initial.captureId);
  setNativeFixture(root, { desktopLayout: [covering, original], windows: [original, covering] });

  await assert.rejects(driver.clickDesktop("preview", 10, 10, identity, { visualFrameId: initial.captureId }), (error) =>
    error instanceof StageCaptureRefreshError && Boolean(error.capture.captureId) && error.capture.captureId !== initial.captureId);
  assert.equal(nativeFixture(root).calls.some(call => ["postClickToWindow", "sendClick", "invokePointControl"].includes(String(call.op))), false);
}));

test("the saved branch ref can be inspected with native bounds and returns read-only local hierarchy", async () => withRoot(async (root) => {
  await registerStage(root);
  const identity = { handle: "codex", sessionId: "subtree-read" };
  const elements = [
    { role: "Group", label: "Results", path: [2], depth: 1, runtimeId: [42], childrenTruncated: true },
    { role: "Button", label: "Open", path: [2, 4, 0], depth: 3, actions: ["invoke"] },
  ];
  setNativeFixture(root, { state: { elementsComplete: true, elements } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  const observed = await driver.readStructure("stage", identity, true);
  const [branch, child] = observed.elements;
  assert.ok(branch?.ref);
  assert.equal(branch.childrenTruncated, true);
  assert.equal(child?.parentRef, branch.ref);
  assert.ok(child?.actions?.includes("invoke"));

  const subtree = await driver.inspectSubtree("stage", identity, branch.ref, 25);
  const request = nativeFixture(root).calls.find(call => call.op === "inspectWindowStructure" && call.root);
  assert.deepEqual(request?.root, { path: [2], runtimeId: [42] });
  assert.equal(request?.maxDepth, 8);
  assert.equal(request?.maxElements, 25);
  assert.deepEqual(subtree.elements.map(({ id, parentId, label }) => ({ id, parentId, label })), [
    { id: 1, parentId: undefined, label: "Results" }, { id: 2, parentId: 1, label: "Open" },
  ]);
  assert.equal(subtree.elements.some(element => "ref" in element || "actions" in element), false);
}));

test("semantic owner-preview replacement asks for pixels only when requested", async () => withRoot(async (root) => {
  await registerStage(root);
  setNativeFixture(root, { responses: { listOwnedPopups: { ok: true, windows: [] } }, state: { elementsComplete: true, elements: [{ role: "Edit", label: "Search",
    runtimeId: [17], actions: ["set_value"], frame: { x: 120, y: 70, w: 80, h: 24 } }] } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  const before = await driver.readStructure("stage", undefined, true);
  const result = await driver.replaceElement("stage", before.elements[0]!.ref, "first", undefined, { deliveryMode: "owner-preview" });
  assert.ok(result.capture.structure);
  assert.equal(result.capture.dataUrl, "");
  assert.equal(nativeFixture(root).calls.filter(call => call.op === "captureWindow").length, 0);

  const next = result.capture.structure.elements[0]!;
  const withImage = await driver.replaceElement("stage", next.ref, "second", undefined, { deliveryMode: "owner-preview", captureOnSuccess: true });
  assert.match(withImage.capture.dataUrl, /^data:image\/png;base64,/);
  assert.ok(withImage.capture.structure);
  assert.equal(nativeFixture(root).calls.filter(call => call.op === "captureWindow").length, 1);
}));

test("a field edit moves keyboard focus only on the owner-visible route, and its native read-back is carried as valueConfirmed", async () => withRoot(async (root) => {
  await registerStage(root);
  setNativeFixture(root, { responses: { listOwnedPopups: { ok: true, windows: [] } }, state: { elementsComplete: true, elements: [
    { role: "Edit", label: "Search", runtimeId: [17], actions: ["set_value"], value: "old text", frame: { x: 120, y: 70, w: 80, h: 24 } },
    { role: "Edit", label: "Password", runtimeId: [18], actions: ["set_value"], valueRedacted: true, frame: { x: 120, y: 100, w: 80, h: 24 } }] } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  const before = await driver.readStructure("stage", undefined, true);
  assert.equal(before.elements[0]!.value, "old text");
  assert.equal(before.elements[1]!.valueRedacted, true);
  assert.equal("value" in before.elements[1]!, false);
  const visible = await driver.replaceElement("stage", before.elements[0]!.ref, "first", undefined, { deliveryMode: "owner-preview" });
  assert.equal(visible.outcome.valueConfirmed, true);
  await driver.replaceElement("stage", visible.capture.structure!.elements[0]!.ref, "second", undefined, { deliveryMode: "background" });
  assert.deepEqual(nativeFixture(root).calls.filter((call) => call.op === "invokeWindowElement").map((call) => call.moveFocus), [true, undefined]);
}));

test("enterElement presses Enter once only after the exact field confirms its text and keyboard focus", async () => withRoot(async (root) => {
  await registerStage(root);
  for (const [state, enters] of [[{ valueConfirmed: true, focusConfirmed: true }, 1], [{ valueConfirmed: true, focusConfirmed: false }, 0], [{ valueConfirmed: false, focusConfirmed: true }, 0]] as const) {
    setNativeFixture(root, { calls: [], responses: { listOwnedPopups: { ok: true, windows: [] } }, state: { elementsComplete: true, ...state,
      elements: [{ role: "Edit", label: "Address", runtimeId: [17], actions: ["set_value"], frame: { x: 120, y: 70, w: 80, h: 24 } }] } });
    const driver = createCuaStageDriver({ stage: stageDependencies(root) });
    const before = await driver.readStructure("stage", undefined, true);
    const entered = await driver.enterElement("stage", before.elements[0]!.ref, "https://example.test/", undefined, { deliveryMode: "owner-preview" });
    const calls = nativeFixture(root).calls;
    assert.equal(calls.filter((call) => call.op === "sendKeyCombo").length, enters, JSON.stringify(state));
    assert.equal(Boolean(entered.enterStopped), enters === 0);
    assert.equal(calls.filter((call) => call.op === "invokeWindowElement" && call.action === "setValue").length, 1);
  }
}));

test("replace_element moves the M9R cursor to the field before dispatch, even when the value is not yet confirmed", async () => withRoot(async (root) => {
  await registerStage(root);
  setNativeFixture(root, { responses: { listOwnedPopups: { ok: true, windows: [] } }, state: { elementsComplete: true, valueConfirmed: false,
    elements: [{ role: "Edit", label: "Search", runtimeId: [17], actions: ["set_value"], frame: { x: 120, y: 70, w: 80, h: 24 } }] } });
  const points: Array<{ x: number; y: number }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async (point) => { points.push({ x: point.x, y: point.y }); return true; }) });
  const identity = { handle: "codex", sessionId: "replace-cursor" };
  await driver.showAgentCursor("stage", identity);
  const before = await driver.readStructure("stage", identity, true);
  const result = await driver.replaceElement("stage", before.elements[0]!.ref, "new value", identity);
  assert.equal(result.outcome.status, "unverified");
  assert.ok(points.length > 0, "the cursor must move to the field before (or during) a dispatched-but-unconfirmed replace, not stay wherever it was");
  await driver.shutdown();
}));

test("app captures expose bounded accessibility targets in screenshot coordinates", async () => withRoot(async (root) => {
  await registerStage(root);
  const state = { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true,
    screenshotWidth: 200, screenshotHeight: 100, windowBounds: { x: 100, y: 50, width: 400, height: 200 },
    images: [{ mimeType: "image/png", dataBase64: imageData }],
    elements: [{ label: "Search\nfield", role: "Edit", enabled: true, frame: { x: 120, y: 70, w: 200, h: 40 } },
      { label: "Disabled", enabled: false, frame: { x: 120, y: 70, w: 200, h: 40 } }] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, state, calls: [] }) as never });
  assert.deepEqual((await driver.capture("stage")).controls, [{ label: "Search field", role: "Edit", rect: { x: 20, y: 20, width: 200, height: 40 } }]);
}));

test("targeted UIA value reads return one fresh non-password control without moving focus", async () => withRoot(async (root) => {
  await registerStage(root);
  setNativeFixture(root, { state: { elementsComplete: true, windowBounds: { x: 100, y: 50, width: 400, height: 200 },
    elements: [{ role: "Text", label: "Calculator result", className: "Text", automationId: "Result", enabled: true,
      actions: { readValue: true }, accessibleValue: "432", frame: { x: 120, y: 70, w: 100, h: 30 } }] } });
  const nativeStructure = await createWindowsDesktopStageManager(stageDependencies(root)).windowStructure(4321, windowId, { maxElements: 4096, maxDepth: 64 });
  assert.equal(nativeStructure.elements[0]?.actions?.readValue, true, "the native UIA structure advertises a readable value pattern");
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({
    testRoot: root, state: nativeFixture(root).state as Record<string, unknown>, calls: [],
  }) as never });
  const structure = await driver.readStructure("stage");
  assert.equal(structure.elements[0]?.canReadValue, true, "the provider-neutral app structure exposes targeted readback");
  assert.ok(structure.elements[0]?.actions?.includes("read_value"));
  const result = await driver.readElementValue("stage", structure.elements[0]!.ref,
    undefined, { expectedRole: "Text", expectedLabel: "Calculator result", maxChars: 32 });
  assert.deepEqual(result, { status: "read", value: "432", truncated: false });
  assert.equal(nativeFixture(root).calls.some((call) => ["bringToForeground", "sendClick", "sendText", "sendKeyCombo"].includes(String(call.op))), false,
    "targeted UIA readback is observational and does not take focus or dispatch input");
  await driver.shutdown();
}));

test("app structure exposes its absolute window frame separately from local element coordinates", async () => withRoot(async (root) => {
  await registerStage(root);
  const state = { pid: 4321, windowId: BigInt(windowId), appName: "Test App", windowTitle: "Window",
    screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
    windowBounds: { x: -1200, y: 80, width: 400, height: 200 },
    images: [{ mimeType: "image/png", dataBase64: imageData }],
    elements: [{ label: "Search", role: "Edit", enabled: true, frame: { x: -1180, y: 100, w: 200, h: 40 } }] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, state, calls: [] }) as never });
  const structure = await driver.readStructure("stage");
  assert.deepEqual(structure.screenRect, { x: -1200, y: 80, width: 400, height: 200 });
  assert.deepEqual(structure.elements[0]?.rect, { x: 20, y: 20, width: 200, height: 40 });
  await driver.shutdown();
}));

test("structure completeness does not imply offscreen content is absent", async () => withRoot(async (root) => {
  await registerStage(root);
  const state = { pid: 4321, windowId: BigInt(windowId), appName: "File Explorer", windowTitle: "Documents",
    screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
    windowBounds: { x: 100, y: 50, width: 400, height: 200 },
    images: [{ mimeType: "image/png", dataBase64: imageData }],
    elementsComplete: true,
    elements: [
      { elementIndex: BigInt(0), elementToken: "snapshot:scrollbar", role: "ScrollBar", depth: 1, enabled: true,
        min: 0, max: 100, frame: { x: 480, y: 55, w: 12, h: 180 } },
      { elementIndex: BigInt(1), elementToken: "snapshot:slider", role: "Slider", depth: 1, enabled: true,
        min: 0, max: 100, frame: { x: 200, y: 80, w: 100, h: 20 } },
    ],
  };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, state, calls: [] }) as never });
  const structure = await driver.readStructure("stage");
  assert.equal(structure.status, "complete", "the accessibility walk itself is complete");
  assert.deepEqual(structure.coverage, { scope: "window", visibleViewport: "observed", scrollability: "indicated", offscreenContent: "possible" });
  assert.equal(JSON.stringify(structure).includes("\"max\""), false, "raw range values are not exposed to the provider");
  await driver.shutdown();
}));

test("a complete structure without scroll evidence reports unknown, not no offscreen content", async () => withRoot(async (root) => {
  await registerStage(root);
  const state = { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true,
    screenshotWidth: 200, screenshotHeight: 100, windowBounds: { x: 100, y: 50, width: 400, height: 200 },
    images: [{ mimeType: "image/png", dataBase64: imageData }], elementsComplete: true,
    elements: [{ elementIndex: BigInt(0), elementToken: "snapshot:button", role: "Button", depth: 1, enabled: true, actions: ["invoke"] }],
  };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, state, calls: [] }) as never });
  const structure = await driver.readStructure("stage");
  assert.equal(structure.status, "complete");
  assert.deepEqual(structure.coverage, { scope: "window", visibleViewport: "observed", scrollability: "unknown", offscreenContent: "unknown" });
  await driver.shutdown();
}));

test("desktop coverage aggregates generic scroll evidence per visible window", async () => withRoot(async (root) => {
  await registerOwnerPreview(root);
  const identity = { handle: "codex", sessionId: "desktop-session" };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls: [],
    windows: [{ pid: 4321, windowId: BigInt(windowId), appName: "File Explorer", title: "Documents",
      bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, minimized: false, onCurrentSpace: true, zIndex: BigInt(1) }],
    state: { pid: 4321, windowId: BigInt(windowId), appName: "File Explorer", windowTitle: "Documents",
      screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
      windowBounds: { x: 0, y: 0, width: 1920, height: 1080 }, elementsComplete: true,
      elements: [{ elementIndex: BigInt(0), elementToken: "snapshot:scrollbar", role: "ScrollBar", depth: 1, enabled: true,
        min: 0, max: 100, frame: { x: 1900, y: 0, w: 20, h: 100 } }],
      images: [{ mimeType: "image/png", dataBase64: imageData }] },
  }) as never });
  const structure = await driver.readDesktopStructure("preview", identity);
  assert.deepEqual(structure.coverage, { scope: "desktop", visibleViewport: "observed", scrollability: "indicated", offscreenContent: "possible" });
  assert.deepEqual(structure.windows[0]?.coverage, { scope: "window", visibleViewport: "observed", scrollability: "indicated", offscreenContent: "possible" });
  await driver.shutdown();
}));

test("desktop structure keeps screenshot-local click bounds separate from absolute window placement bounds", async () => withRoot(async (root) => {
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await registerOwnerPreview(root, identity);
  setNativeFixture(root, {
    desktopOrigin: { x: -1920, y: 40 }, screenSize: { width: 1920, height: 1080 },
    windows: [{ pid: 4321, windowId: BigInt(windowId), appName: "editor.exe", title: "Document",
      bounds: { x: -1800, y: 60, width: 800, height: 600 }, isOnScreen: true, minimized: false, zIndex: BigInt(1) }],
  });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls: [] }) as never });
  const structure = await driver.readDesktopStructure("preview", identity);
  assert.deepEqual(structure.windows[0]?.rect, { x: 120, y: 20, width: 800, height: 600 });
  assert.deepEqual(structure.windows[0]?.screenRect, { x: -1800, y: 60, width: 800, height: 600 });
  await driver.shutdown();
}));

test("window_frame reports the exact native frame and selected HWND", async () => withRoot(async (root) => {
  await registerStage(root);
  const requested = { x: 120, y: 80, width: 640, height: 480 };
  setNativeFixture(root, { responses: { setWindowFrame: { ok: true, rect: requested } } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls: [] }) as never });
  const proof = await driver.windowFrame("stage", requested.x, requested.y, requested.width, requested.height);
  assert.equal(proof.outcome.status, "confirmed");
  assert.deepEqual(proof.outcome.windowFrame, { requested, actual: requested, verified: true });
  assert.ok(nativeFixture(root).calls.some((call) => call.op === "setWindowFrame" && call.pid === 4321
    && call.windowId === windowId && call.x === 120 && call.y === 80 && call.width === 640 && call.height === 480));
  await driver.shutdown();
}));

test("window_frame reports app or Windows size constraints as partial with the actual frame", async () => withRoot(async (root) => {
  await registerStage(root);
  const requested = { x: 120, y: 80, width: 1, height: 1 };
  const actual = { x: 120, y: 80, width: 320, height: 200 };
  setNativeFixture(root, { responses: { setWindowFrame: { ok: true, rect: actual } } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls: [] }) as never });
  const proof = await driver.windowFrame("stage", requested.x, requested.y, requested.width, requested.height);
  assert.equal(proof.outcome.status, "partial");
  assert.deepEqual(proof.outcome.windowFrame, { requested, actual, verified: false });
  await driver.shutdown();
}));

test("snap docks the exact selected window to its fresh monitor work area and reports actual bounds", async () => withRoot(async (root) => {
  await registerStage(root);
  const workArea = { x: -1600, y: 40, width: 1600, height: 860 };
  const frame = { x: -800, y: 40, width: 800, height: 860 };
  setNativeFixture(root, { responses: {
    workArea: { ok: true, rect: workArea },
    setWindowFrame: { ok: true, rect: frame },
  } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls: [] }) as never });
  const proof = await driver.snapWindow("stage", "right");
  assert.equal(proof.outcome.status, "confirmed");
  assert.deepEqual(proof.outcome.windowFrame, { requested: frame, actual: frame, verified: true });
  assert.ok(nativeFixture(root).calls.some((call) => call.op === "workArea" && call.pid === 4321 && call.windowId === windowId));
  assert.ok(nativeFixture(root).calls.some((call) => call.op === "setWindowFrame" && call.pid === 4321 && call.windowId === windowId));
  await driver.shutdown();
}));

test("native accessibility failure retains the exact-window screenshot route", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls, accessibilityError: new Error("custom UI tree unavailable") }) as never });
  assert.equal((await driver.capture("stage")).width, 200);
  const ops = nativeFixture(root).calls.map(call => call.op);
  assert.ok(ops.includes("inspectWindowStructure"));
  assert.ok(ops.includes("captureWindow"));
  assert.equal(calls.some((call) => call.method === "click" || call.method === "callTool"), false);
}));

test("stage key parsing accepts the case-insensitive names advertised by MCP", () => {
  assert.deepEqual(parseTaskStageAction({ kind: "press_key", key: "enter" }), { kind: "press_key", key: "Enter" });
  assert.deepEqual(parseTaskStageAction({ kind: "hotkey", keys: ["ctrl", "l"] }), { kind: "hotkey", keys: ["Ctrl", "l"] });
});

test("background text refusal is reported without activating the window or retrying through global input", async () => withRoot(async (root) => {
  await registerStage(root, "4567");
  const identity = { handle: "codex", sessionId: "terminal-session" };
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driverError = new Error("Background delivery is not available for target window class 'CASCADIA_HOSTING_WINDOW_CLASS' on this event kind (text_input).");
  const state = { pid: 4321, windowId: BigInt(4567), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
    windowBounds: { x: 100, y: 50, width: 400, height: 200 },
    images: [{ mimeType: "image/png", dataBase64: imageData }] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls, state,
    typeTextError: driverError,
  }) as never });
  // Background mode now tries the WM_CHAR channel (sendTextToWindow) before giving up; force
  // that to fail too, so this exercises the real "nothing works" fail-closed case rather than
  // the one the new channel is designed to resolve.
  setNativeFixture(root, { responses: { sendTextToWindow: { ok: false, dispatchState: "not-dispatched",
    error: "Windows declined to queue a WM_CHAR message for the target window." } } });

  await assert.rejects(driver.typeText("stage", "echo M9R_TERM_OK", identity, { deliveryMode: "background" }),
    error => error instanceof DesktopInputNotDispatchedError && error.code === "native-dispatch-unavailable");
  assert.throws(() => parseTaskStageAction({ kind: "type", text: "echo M9R_TERM_OK", deliveryMode: "foreground" }), /Invalid stage action fields/);
  assert.equal(nativeFixture(root).calls.some((item) => ["bringToForeground", "sendText"].includes(String(item.op))), false,
    "background refusal never retries with global foreground input");
}));

test("background text delivers through the WM_CHAR channel without touching real foreground input", async () => withRoot(async (root) => {
  await registerStage(root, "4567");
  const identity = { handle: "codex", sessionId: "terminal-session" };
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driverError = new Error("Background delivery is not available for target window class 'CASCADIA_HOSTING_WINDOW_CLASS' on this event kind (text_input).");
  const state = { pid: 4321, windowId: BigInt(4567), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
    windowBounds: { x: 100, y: 50, width: 400, height: 200 },
    images: [{ mimeType: "image/png", dataBase64: imageData }] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls, state,
    typeTextError: driverError,
  }) as never });
  setNativeFixture(root, { responses: { sendTextToWindow: { ok: true, dispatchState: "dispatched",
    route: "wm-char-post-message", target: { pid: 4321, windowId: "4567" } } } });

  const proof = await driver.typeText("stage", "echo M9R_TERM_OK", identity, { deliveryMode: "background" });
  assert.equal(nativeFixture(root).calls.find(c=>c.op==="sendTextToWindow")?.delayMs,8,"presentation speed must not throttle native delivery");
  assert.equal(proof.outcome.status, "unverifiable");
  assert.deepEqual(proof.outcome.dispatch, { channel: "wm-char", state: "dispatched",
    route: "wm-char-post-message", targetMatches: true },
  "the action reports the helper's explicit route and matching-target receipt without claiming app persistence");
  assert.ok(nativeFixture(root).calls.some((item) => item.op === "sendTextToWindow" && item.pid === 4321 && item.windowId === "4567" && item.text === "echo M9R_TERM_OK"),
    "background mode dispatches the new WM_CHAR channel to the exact target window");
  assert.equal(nativeFixture(root).calls.some((item) => ["bringToForeground", "sendText"].includes(String(item.op))), false,
    "the background-safe channel never falls through to global foreground input");
  assert.equal(calls.some((call) => ["callTool", "typeText"].includes(call.method)), false,
    "Cua's own driver is never invoked once the native background channel succeeds");
}));

test("owner-preview preserves the clicked HWND for the next native text step", async () => withRoot(async (root) => {
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await registerOwnerPreview(root, identity);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const windows = [{ pid: 4321, windowId: BigInt(windowId), appName: "notepad.exe", title: "Untitled - Notepad",
    bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, zIndex: BigInt(1) }];
  const backgroundError = new Error("Background delivery is not available for target window class 'CASCADIA_HOSTING_WINDOW_CLASS' on this event kind (text_input).");
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls, windows, typeTextError: backgroundError,
      state: { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
        windowBounds: { x: 0, y: 0, width: 1920, height: 1080 }, images: [{ mimeType: "image/png", dataBase64: imageData }] },
    }) as never,
    windowAtPoint: async () => ({ pid: 4321, windowId: BigInt(windowId) }),
  });

  await driver.captureDesktop("preview", identity);
  await driver.clickDesktop("preview", 0, 0, identity);
  await driver.typeTextDesktop("preview", "hello", identity);
  assert.equal(nativeFixture(root).calls.find(c=>c.op==="sendText"||c.op==="sendTextToWindow")?.delayMs,8,"exact-window delivery must use the bounded native pace");
  const ops = nativeFixture(root).calls.map((call) => String(call.op));
  assert.ok(ops.includes("postClickToWindow"));
  assert.ok(ops.includes("sendText"), "the click's exact HWND remains the target for subsequent typing");
  assert.ok(ops.includes("bringToForeground"), "the keyboard step acquires its own exact-window foreground lease");
  assert.equal(calls.some((call) => ["click", "typeText"].includes(call.method)), false, "app input stays on the native path");
}));

function withRoot(run: (root: string) => Promise<void>): Promise<void> {
  const fixtureRoot = resolve(process.cwd(), ".workcache", "native-test-fixtures");
  mkdirSync(fixtureRoot, { recursive: true });
  const root = mkdtempSync(join(fixtureRoot, "m9r-cua-stage-"));
  return run(root).finally(() => {
    nativeStageFixtures.delete(root);
    // Async cursor diagnostics can finish between directory enumeration and removal.
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 });
  });
}

function testCursorOverlayHost(upsert: (point: { id: string; label: string; color: readonly [number, number, number]; x: number; y: number }) => Promise<boolean> = async () => true,
  hidden: string[] = [], closed: { count: number } = { count: 0 }) {
  return {
    upsert,
    hide: async (id: string) => { hidden.push(id); return true; },
    close: async () => { closed.count += 1; },
  };
}

test("untitled taskbar controls use exact UIA invocation and the M9R overlay without CUA cursor calls", async () => withRoot(async (root) => {
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await registerOwnerPreview(root, identity);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const cursorPoints: Array<{ x: number; y: number }> = [];
  const control = { label: "Start", pid: 123, windowPid: 123, windowId: "456", rect: { x: 0, y: 0, width: 50, height: 50 }, invoked: false };
  let invocations = 0;
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async (point) => { cursorPoints.push({ x: point.x, y: point.y }); return true; }),
    loadSdk: async () => makeSdk({ testRoot: root, calls, screenSize: { width: 1, height: 1 },
      state: { screenshotWidth: 1, screenshotHeight: 1, windowBounds: { x: 0, y: 0, width: 1, height: 1 } } }) as never,
    windowAtPoint: async () => ({ pid: 123, windowId: BigInt(456), shell: true, screenOrigin: { x: 0, y: 0 } }),
    pointControl: async (_x, _y, expected) => { if (expected) { assert.deepEqual(expected, control); invocations++; } return { ...control, invoked: Boolean(expected) }; } });
  await driver.showAgentCursor("preview", identity);
  await driver.captureDesktop("preview", identity);
  assert.equal((await driver.describeDesktopTarget("preview", 0, 0, identity))?.label, "Start");
  assert.equal((await driver.clickDesktop("preview", 0, 0, identity)).outcome.status, "unverified");
  assert.equal(invocations, 1);
  assert.deepEqual(cursorPoints.at(-1), { x: 0, y: 0 }, "the shell point is rendered by M9R's overlay in screen coordinates");
  assert.equal(calls.length, 0, "cursor presentation and shell interaction do not initialize or call CUA");
  assert.equal(nativeFixture(root).calls.some((c) => ["sendClick", "restoreCursorPosition"].includes(String(c.op))), false,
    "the successful UIA path never moves or restores the owner's physical pointer");
  await assert.rejects(driver.typeTextDesktop("preview", "hello", identity), /desktop-wide view has no input window/);
}));

function stageDependencies(root: string): NonNullable<CuaStageDriverDependencies["stage"]> {
  return {
    platform: "win32",
    root,
    terminal: true,
    // The cursor runtime is injected for its presentation-only overlay.
    env: { M9R_ENABLE_CUA_COMPAT: "1" },
    invokeNative: async (request) => {
      const fixture = nativeFixture(root);
      fixture.calls.push({ ...request });
      const queued = fixture.responseSequences?.[String(request.op)]?.shift();
      if (queued) return queued as never;
      const configured = fixture.responses?.[String(request.op)];
      if (configured) return configured as never;
      if (["currentDesktop", "createDesktop", "inspectDesktop", "activateDesktop", "moveWindowToDesktop"].includes(String(request.op))) {
        return { ok: false, error: "Windows desktop operations are retired." };
      }
      const matchingWindow = fixture.windows?.find((window) => Number(window.pid) === Number(request.pid)
        && String(window.windowId) === String(request.windowId));
      const captureBounds = matchingWindow?.bounds as { x?: number; y?: number; width?: number; height?: number } | undefined
        ?? fixture.state?.windowBounds as { x?: number; y?: number; width?: number; height?: number } | undefined
        ?? { x: 100, y: 50, width: 200, height: 100 };
      if (request.op === "captureWindow") {
        const state = fixture.state;
        const image = (state?.images as Array<{ dataBase64?: string }> | undefined)?.[0]?.dataBase64 ?? imageData;
        return { ok: true, capture: {
          dataUrl: `data:image/png;base64,${image}`,
          width: Number(captureBounds.width ?? state?.screenshotWidth ?? 200),
          height: Number(captureBounds.height ?? state?.screenshotHeight ?? 100),
          originX: Number(captureBounds.x ?? 100), originY: Number(captureBounds.y ?? 50),
        } };
      }
      if (request.op === "captureDesktop") {
        const image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB9sAAAAASUVORK5CYII=";
        return { ok: true, capture: { dataUrl: `data:image/png;base64,${image}`,
          width: fixture.screenSize?.width ?? 1920, height: fixture.screenSize?.height ?? 1080,
          originX: fixture.desktopOrigin?.x ?? 0, originY: fixture.desktopOrigin?.y ?? 0,
          ...(fixture.desktopLayout !== undefined ? { layout: fixture.desktopLayout } : {}) } };
      }
      if (request.op === "windowRect") {
        return { ok: true, rect: captureBounds };
      }
      if (request.op === "inspectDesktopStructure") {
        const source = (fixture.state?.elements as Array<Record<string, unknown>> | undefined) ?? [];
        const elements = source.flatMap((element, index) => {
          const frame = (element.frame ?? element.rect ?? {}) as { x?: number; y?: number; w?: number; h?: number; width?: number; height?: number };
          const width = Number(frame.width ?? frame.w ?? 0), height = Number(frame.height ?? frame.h ?? 0);
          if (width <= 0 || height <= 0) return [];
          return [{ ref: `desktop-ui-element-${index + 1}`, label: String(element.label ?? ""), role: String(element.role ?? ""),
            className: String(element.className ?? ""), depth: Number(element.depth ?? 1), enabled: element.enabled !== false,
            focused: element.focused === true, rect: { x: Number(frame.x ?? 0), y: Number(frame.y ?? 0), width, height } }];
        });
        return { ok: true, desktopStructure: { scope: "desktop", status: fixture.state?.elementsComplete === true ? "complete" : "partial",
          truncated: false, screen: { x: fixture.desktopOrigin?.x ?? 0, y: fixture.desktopOrigin?.y ?? 0,
            width: fixture.screenSize?.width ?? 1920, height: fixture.screenSize?.height ?? 1080 }, elements } };
      }
      if (request.op === "inspectPointControl" || request.op === "invokePointControl") {
        const x = Number(request.x), y = Number(request.y);
        const source = (fixture.state?.elements as Array<Record<string, unknown>> | undefined) ?? [];
        const candidates = source.flatMap((element) => {
          const frame = (element.frame ?? element.rect ?? {}) as { x?: number; y?: number; w?: number; h?: number; width?: number; height?: number };
          const left = Number(frame.x ?? 0), top = Number(frame.y ?? 0);
          const width = Number(frame.width ?? frame.w ?? 0), height = Number(frame.height ?? frame.h ?? 0);
          const label = String(element.label ?? "");
          if (element.enabled === false || !label.trim() || width <= 0 || height <= 0
            || x < left || y < top || x >= left + width || y >= top + height) return [];
          return [{ element, label, rect: { x: left, y: top, width, height }, area: width * height }];
        }).sort((a, b) => a.area - b.area);
        const hit = candidates[0];
        if (!hit) return { ok: false, error: "No named enabled accessibility control at the exact point." };
        const window = fixture.windows?.find((item) => Number(item.pid) === Number(hit.element.pid ?? 4321))
          ?? { pid: 4321, windowId: BigInt(windowId) };
        const control = { label: hit.label, pid: Number(hit.element.pid ?? window.pid),
          windowId: String(hit.element.windowId ?? window.windowId), windowPid: Number(hit.element.windowPid ?? window.pid),
          rect: hit.rect, invoked: request.op === "invokePointControl", confirmed: request.op === "invokePointControl" };
        return { ok: true, control };
      }
      if (request.op === "inspectWindowStructure") {
        const state = fixture.state;
        fixture.structureRevision = (fixture.structureRevision ?? 0) + 1;
        const structureRevision = fixture.structureRevision;
        const source = (state?.elements as Array<Record<string, unknown>> | undefined) ?? [];
        const elements = source.map((element, index) => {
          const frame = (element.frame ?? element.rect ?? {}) as { x?: number; y?: number; w?: number; h?: number; width?: number; height?: number };
          const actionNames = Array.isArray(element.actions) ? element.actions.map(String) : [];
          const actions = element.actions && !Array.isArray(element.actions) && typeof element.actions === "object"
            ? element.actions as Record<string, unknown> : {};
          return {
            // Native refs are snapshot-qualified, so a later tree read can
            // never make an old provider ref silently point at a new element.
            ref: `window-ui-element-${structureRevision}-${index + 1}`, path: Array.isArray(element.path) ? element.path : [index], depth: Number(element.depth ?? 1),
            role: String(element.role ?? ""), label: String(element.label ?? ""),
            className: String(element.className ?? ""), automationId: String(element.automationId ?? ""),
            ...(Array.isArray(element.runtimeId) ? { runtimeId: element.runtimeId as number[] } : {}),
            enabled: element.enabled !== false, focused: element.focused === true,
            ...(typeof element.selected === "boolean" ? { selected: element.selected } : {}),
            ...(element.childrenTruncated === true ? { childrenTruncated: true as const } : {}),
            ...(typeof element.value === "string" ? { value: element.value } : {}),
            ...(element.valueRedacted === true ? { valueRedacted: true as const } : {}),
            rect: { x: Number(frame.x ?? 100), y: Number(frame.y ?? 50),
              width: Number(frame.width ?? frame.w ?? 10), height: Number(frame.height ?? frame.h ?? 10) },
            actions: {
              invoke: actionNames.some((name) => ["invoke", "click"].includes(name)) || actions.invoke === true,
              select: actionNames.includes("select") || actions.select === true,
              toggle: actionNames.includes("toggle") || actions.toggle === true,
              legacy: actionNames.includes("legacy") || actions.legacy === true,
              setValue: actionNames.includes("set_value") || actions.setValue === true || actions.set_value === true,
              readValue: actionNames.includes("read_value") || actions.readValue === true || actions.read_value === true,
              scroll: actionNames.includes("scroll") || actions.scroll === true,
            },
            scroll: (element.scroll ?? null) as NativeWindowStructureElement["scroll"],
          };
        });
        const subtreeRoot = request.root as { path: number[] } | undefined;
        const observedElements = subtreeRoot ? elements
          .filter(element => subtreeRoot.path.every((index, i) => element.path[i] === index))
          .map(element => ({ ...element, depth: element.path.length - subtreeRoot.path.length })) : elements;
        return { ok: true, windowStructure: { scope: "window", windowId: String(request.windowId), rooted: Boolean(subtreeRoot),
          status: state?.elementsComplete === true ? "complete" : "partial", truncated: false, elements: observedElements } };
      }
      if (request.op === "invokeWindowElement") {
        const input = request as Record<string, unknown>;
        const path = input.path as number[] | undefined;
        const element = (fixture.state?.elements as Array<Record<string, unknown>> | undefined)?.[path?.[0] ?? -1];
        const actions = Array.isArray(element?.actions) ? element.actions.map(String) : [];
        const elementActions = element?.actions && !Array.isArray(element.actions) && typeof element.actions === "object"
          ? element.actions as Record<string, unknown> : {};
        const canRun = input.action === "setValue" ? actions.includes("set_value") || elementActions.setValue === true
          : input.action === "readValue" ? actions.includes("read_value") || elementActions.readValue === true
            : input.action === "scroll" ? actions.includes("scroll")
            : actions.some((name) => ["invoke", "click", "select", "toggle", "expand"].includes(name));
        const sameIdentity = element && String(element.role ?? "") === input.expectedRole
          && String(element.label ?? "") === input.expectedLabel
          && String(element.className ?? "") === input.expectedClassName
          && String(element.automationId ?? "") === input.expectedAutomationId;
        if (!sameIdentity) return { ok: false, dispatchState: "not-dispatched", error: "The native semantic target changed; no semantic input was sent." };
        const caret = element.caret as { x?: unknown; y?: unknown } | undefined;
        if (canRun && input.action === "readValue") return { ok: true, semanticAction: {
          dispatched: false, read: true, focused: element?.focused===true || fixture.state?.focusConfirmed === true, value: String(element?.accessibleValue ?? ""), truncated: false,
          ...(input.includeCaret === true && typeof caret?.x === "number" && typeof caret.y === "number"
            ? { caret: { x: caret.x, y: caret.y } } : {}),
          ...(typeof input.appendedText === "string" && typeof caret?.x === "number" && typeof caret.y === "number"
            ? { editPoint: { x: caret.x, y: caret.y } } : {}),
        } };
        if (canRun && input.action === "setValue" && element?.caret) element.accessibleValue = input.text;
        return canRun
          ? { ok: true, semanticAction: { dispatched: true, mechanism: "test-uia",
            ...(fixture.state?.stateVerification !== undefined ? { stateVerification: fixture.state.stateVerification as {
              pattern: string; status: "verified" | "mismatch"; before: unknown; after: unknown;
            } | null } : {}),
            ...(input.action === "setValue" ? { valueConfirmed: fixture.state?.valueConfirmed !== false,
              ...(input.moveFocus === true ? { focused: fixture.state?.focusConfirmed !== false } : {}) } : {}),
            ...(input.action === "scroll" ? { scrollBefore: { horizontal: null, vertical: Number(fixture.state?.scrollBeforePercent ?? 20) },
              scrollAfter: { horizontal: null, vertical: Number(fixture.state?.scrollAfterPercent ?? 25) }, moved: fixture.state?.scrollMoved !== false } : {}) } }
          : { ok: true, semanticAction: { dispatched: false, reason: input.action === "scroll" ? "scroll-pattern-unavailable" : "activation-pattern-unavailable" } };
      }
      if (request.op === "listVisibleWindows") {
        const source = fixture.windows;
        const windows = (source ?? [{ pid: 4321, windowId: BigInt(windowId), title: "Stage window",
          appName: "test-app.exe", bounds: { x: 100, y: 50, width: 400, height: 200 }, isOnScreen: true, minimized: false, zIndex: BigInt(1) }])
          .map((window, index) => {
            const bounds = (window.bounds ?? {}) as { x?: number; y?: number; width?: number; height?: number };
            return { pid: Number(window.pid), windowId: String(window.windowId), title: String(window.title ?? ""),
              width: Number(bounds.width ?? window.width ?? 800), height: Number(bounds.height ?? window.height ?? 600),
              x: Number(bounds.x ?? window.x ?? 100), y: Number(bounds.y ?? window.y ?? 50), zOrder: index,
              className: String(window.className ?? ""), processName: String(window.processName ?? window.appName ?? "test-app.exe"),
              processPath: null, appUserModelId: null };
          });
        return { ok: true, windows };
      }
      if (request.op === "currentForegroundWindow") {
        return { ok: true, foregroundWindow: fixture.foregroundWindow ?? { pid: 4321, windowId, title: "Stage window", className: "TestWindow", visible: true, minimized: false } };
      }
      if (request.op === "foregroundWindow") {
        return { ok: true, foregroundWindow: fixture.foregroundWindow ?? { pid: Number(request.pid), windowId: String(request.windowId) } };
      }
      if (request.op === "windowAtPoint") {
        const x = Number(request.x), y = Number(request.y);
        const source = fixture.windows?.length ? fixture.windows : [{ pid: 4321, windowId: BigInt(windowId), title: "Stage window",
          bounds: { x: 0, y: 0, width: 400, height: 300 }, isOnScreen: true, minimized: false, zIndex: BigInt(1) }];
        const window = [...source].reverse().find((candidate) => {
          const bounds = (candidate.bounds ?? {}) as { x?: number; y?: number; width?: number; height?: number };
          const left = Number(bounds.x ?? candidate.x ?? 0), top = Number(bounds.y ?? candidate.y ?? 0);
          const width = Number(bounds.width ?? candidate.width ?? 0), height = Number(bounds.height ?? candidate.height ?? 0);
          return x >= left && y >= top && x < left + width && y < top + height;
        });
        return window ? { ok: true, pointWindow: { pid: Number(window.pid), windowId: String(window.windowId),
          screenOrigin: { x: Number((window.bounds as { x?: number } | undefined)?.x ?? window.x ?? 0),
            y: Number((window.bounds as { y?: number } | undefined)?.y ?? window.y ?? 0) } } }
          : { ok: false, error: "No test window contains the requested point." };
      }
      if (request.op === "desktopStructure") return { ok: false, error: "Unexpected legacy desktopStructure operation." };
      if (["bringToForeground", "sendClick", "sendDrag", "sendScroll", "sendKeyCombo", "sendText"].includes(String(request.op))) {
        return { ok: true };
      }
      if (["postClickToWindow", "postScrollToWindow"].includes(String(request.op))) {
        if(request.verify && fixture.state?.swallowed && !request.retryStamp)return {ok:false,retryStamp:"123",dispatchState:"dispatched"};
        return { ok: true,moved:request.verify===true && !fixture.state?.phantom, dispatchState: "dispatched", route: "PostMessageW", target: "exact-window" };
      }
      return { ok: true, window: { pid: Number(request.pid), windowId: String(request.windowId) } };
    },
  };
}

async function registerStage(root: string, registeredWindowId = windowId): Promise<void> {
  nativeFixture(root);
  const manager = createWindowsDesktopStageManager(stageDependencies(root));
  await manager.register("stage", "4321", registeredWindowId);
}

async function registerOwnerPreview(root: string, identity = { handle: "codex", sessionId: "desktop-session" }): Promise<void> {
  nativeFixture(root);
  const manager = createWindowsDesktopStageManager(stageDependencies(root));
  await manager.ensureStage("preview");
  const sessionTag = createHash("sha256").update(`${identity.handle}\0${identity.sessionId}`).digest("hex").slice(0, 8);
  manager.assignAgent("preview", { handle: identity.handle, sessionTag });
}

function makeSdk(options: {
  testRoot?: string;
  state?: Record<string, unknown>;
  cursorState?: { enabled: boolean; position: { x: number; y: number } };
  actionResult?: Record<string, unknown>;
  toolResult?: Record<string, unknown>;
  windows?: Array<Record<string, unknown>>;
  screenSize?: { width: number; height: number };
  cursorVisible?: boolean;
  cursorVisibleSequence?: boolean[];
  desktopMetadata?: Record<string, unknown>;
  sessionStateError?: Error;
  escalationError?: Error;
  windowStateError?: Error;
  accessibilityError?: Error;
  typeTextError?: Error;
  typeTextErrors?: Error[];
  callToolResult?: Record<string, unknown>;
  callToolErrors?: Record<string, Error>;
  moveCursorError?: Error;
  moveCursorBarrier?: (input: unknown) => Promise<void>;
  calls: Array<{ method: string; value?: unknown }>;
}) {
  // Legacy CUA expectations in this file were formerly also the only source
  // of test UI state. Mirror those fixtures into the native Windows test seam
  // so every assertion now exercises M9R's production perception/dispatch
  // contract; the SDK mock remains solely for cursor-overlay behavior.
  if (options.testRoot) setNativeFixture(options.testRoot, {
    ...(options.state ? { state: options.state } : {}),
    ...(options.windows ? { windows: options.windows } : {}),
    ...(options.screenSize ? { screenSize: options.screenSize } : {}),
  });
  const actionResult = options.actionResult ?? { effect: 0, route: 1, summary: "action confirmed" };
  const toolResult = options.toolResult ?? { text: "", images: [], isError: false, degraded: false, rawJson: "", action: actionResult };
  const driver = {
    async startSession(input: unknown) {
      options.calls.push({ method: "startSession", value: input });
      return { state: {}, active: true, revived: false,
        ...(typeof input === "object" && input !== null && "cursorMotion" in input
          ? { cursorMotion: (input as { cursorMotion: unknown }).cursorMotion } : {}) };
    },
    async setAgentCursorMotion(input: unknown) { options.calls.push({ method: "setAgentCursorMotion", value: input }); return { isError: false }; },
    async getWindowState(input: unknown) {
      options.calls.push({ method: "getWindowState", value: input });
      if (options.accessibilityError && (input as { includeAccessibilityTree?: boolean }).includeAccessibilityTree) throw options.accessibilityError;
      if (options.windowStateError) throw options.windowStateError;
      return options.state ?? {
        pid: 4321,
        windowId: BigInt(windowId),
        screenshotFrameValid: true,
        screenshotWidth: 200,
        screenshotHeight: 100,
        windowBounds: { x: 100, y: 50, width: 400, height: 200 },
        images: [{ mimeType: "image/png", dataBase64: imageData }],
      };
    },
    async getDesktopState(input: unknown) {
      options.calls.push({ method: "getDesktopState", value: input });
      return { text: "", images: [{ mimeType: "image/png", dataBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB9sAAAAASUVORK5CYII=" }],
        structuredJson: JSON.stringify(options.desktopMetadata ?? { captureId: "desktop-capture" }), isError: false, degraded: false, rawJson: "" };
    },
    async getScreenSize(input: unknown) {
      options.calls.push({ method: "getScreenSize", value: input });
      return { text: "", images: [], isError: false, degraded: false, rawJson: "",
        structuredJson: JSON.stringify(options.screenSize ?? { width: 1920, height: 1080 }) };
    },
    async getSessionState(input: unknown) {
      options.calls.push({ method: "getSessionState", value: input });
      if (options.sessionStateError) throw options.sessionStateError;
      return { desktopCaptureAuthorized: true };
    },
    async escalateSession(input: unknown) {
      options.calls.push({ method: "escalateSession", value: input });
      if (options.escalationError) throw options.escalationError;
      return { desktopCaptureAuthorized: true };
    },
    async parseVisualRegions(input: unknown) {
      options.calls.push({ method: "parseVisualRegions", value: input });
      return { text: "", images: [], isError: false, degraded: false, rawJson: "",
        structuredJson: JSON.stringify({ regions: [{ label: "Chrome", bounds: { x: 0, y: 0, width: 1, height: 1 } }] }) };
    },
    async setAgentCursorEnabled(input: unknown) { options.calls.push({ method: "setAgentCursorEnabled", value: input }); return { isError: false }; },
    async moveCursor(input: unknown) {
      options.calls.push({ method: "moveCursor", value: input });
      await options.moveCursorBarrier?.(input);
      if (options.moveCursorError) return { isError: true, text: options.moveCursorError.message };
      return { isError: false };
    },
    async callTool(name: string, argumentsJson: string) {
      options.calls.push({ method: "callTool", value: { name, args: JSON.parse(argumentsJson) } });
      if (options.callToolErrors?.[name]) throw options.callToolErrors[name];
      return options.callToolResult ?? { isError: false };
    },
    async getAgentCursorState() {
      options.calls.push({ method: "getAgentCursorState" });
      const latest = [...options.calls].reverse().find((call) => call.method === "moveCursor" || call.method === "callTool");
      const lastMove = (latest?.method === "callTool" ? (latest.value as { args: unknown }).args : latest?.value) as {
        x?: number; y?: number; target?: { input?: { pid?: number; windowId?: bigint } };
      } | undefined;
      // Cua reports a window-target cursor in the same window-local screenshot
      // space the caller moved it in (see cua-stage-driver.ts's own comment on
      // this): moveCursor/getAgentCursorState round-trip in window-local
      // pixels, never desktop-screen pixels, for a real window target. This
      // fixture previously rescaled the reported position into desktop-screen
      // space via windowBounds whenever a window target was present, which
      // does not match that documented real-driver behavior and made every
      // position-confirmation check in production code fail against a
      // correctly-moved cursor (Package 3 diagnosis, M9R Source of Truth 5.0).
      const position = { x: lastMove?.x ?? 42, y: lastMove?.y ?? 24 };
      return { isError: false, structuredJson: JSON.stringify(options.cursorState ?? { enabled: true, position }) };
    },
    async getSession(input: unknown) {
      options.calls.push({ method: "getSession", value: input });
      return { cursorVisible: options.cursorVisibleSequence?.shift() ?? options.cursorVisible ?? true };
    },
    async listWindows(input: unknown) {
      options.calls.push({ method: "listWindows", value: input });
      return { windows: options.windows ?? [] };
    },
    async click(input: unknown) {
      options.calls.push({ method: "click", value: input });
      if (options.callToolResult) options.calls.push({ method: "callTool", value: { name: "click", args: { delivery_mode: "background" } } });
      return (options.callToolResult ?? actionResult) as never;
    },
    async pressKey(input: unknown) { options.calls.push({ method: "pressKey", value: input }); return toolResult; },
    async hotkey(input: unknown) { options.calls.push({ method: "hotkey", value: input }); return toolResult; },
    async typeText(input: unknown) {
      options.calls.push({ method: "typeText", value: input });
      const error = options.typeTextErrors?.shift() ?? options.typeTextError;
      if (error) throw error;
      return (options.callToolResult ?? toolResult) as never;
    },
    async scroll(input: unknown) { options.calls.push({ method: "scroll", value: input }); return toolResult; },
    async drag(input: unknown) { options.calls.push({ method: "drag", value: input }); return toolResult; },
    async endSession(input: unknown) { options.calls.push({ method: "endSession", value: input }); },
    async shutdown() { options.calls.push({ method: "shutdown" }); },
  };
  class WindowTarget {
    readonly input: { pid: number; windowId: bigint };
    constructor(input: { pid: number; windowId: bigint }) {
      this.input = input;
      options.calls.push({ method: "windowTarget", value: input });
    }
  }
  class DesktopTarget {
    readonly input: { displayId: string };
    constructor(input: { displayId: string }) { this.input = input; options.calls.push({ method: "desktopTarget", value: input }); }
  }
  class CoordinatePosition {
    readonly inner: { x: number; y: number };
    constructor(input: { x: number; y: number }) { this.inner = input; }
  }
  class ElementPosition {
    readonly inner: { elementToken: string };
    constructor(input: { elementToken: string }) { this.inner = input; }
  }
  class CapturedPosition {
    readonly inner: { x: number; y: number; captureId: string };
    constructor(input: { x: number; y: number; captureId: string }) { this.inner = input; options.calls.push({ method: "capturedPosition", value: input }); }
  }
  const sdk = {
    CuaDriver: { create() { options.calls.push({ method: "create" }); return driver; } },
    ActionTarget: { Window: WindowTarget, Desktop: DesktopTarget },
    ClickPosition: { Coordinates: CoordinatePosition, Element: ElementPosition, CapturedCoordinates: CapturedPosition },
    InputDeliveryMode: { Background: 0, Foreground: 1 },
    EscalationReason: { NoWindowTarget: 3 },
    CaptureScope: { Desktop: 2 },
    ClickButton: { Left: 0, Right: 1, Middle: 2 },
    ScrollDirection: { Up: 0, Down: 1 },
    ScrollBy: { Line: 0 },
    VisualRegionKind: { Text: 0, Icon: 1 },
    CursorReducedMotion: { Auto: 0 },
    CursorMotionStyle: { Adaptive: 4 },
    CursorMotionTiming: { Native: 0 },
  };
  const fixtureState = {
    pid: 4321,
    windowId: BigInt(windowId),
    screenshotFrameValid: true,
    screenshotWidth: 200,
    screenshotHeight: 100,
    windowBounds: { x: 100, y: 50, width: 200, height: 100 },
    images: [{ mimeType: "image/png", dataBase64: imageData }],
    ...options.state,
  };
  const responses: Record<string, Record<string, unknown>> = {};
  if (options.accessibilityError) responses.inspectWindowStructure = { ok: false, error: options.accessibilityError.message };
  if (options.windowStateError) responses.captureWindow = { ok: false, error: options.windowStateError.message };
  if (options.testRoot) setNativeFixture(options.testRoot, {
    state: fixtureState,
    ...(options.windows ? { windows: options.windows } : {}),
    ...(options.screenSize ? { screenSize: options.screenSize } : {}),
    ...(Object.keys(responses).length ? { responses } : {}),
  });
  return sdk;
}

test("native capture stays scoped to the registered HWND without starting the cursor runtime", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({
    stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls }) as never,
    now: () => new Date("2026-10-05T12:00:00.000Z"),
  });

  const capture = await driver.capture("stage");
  assert.equal(capture.dataUrl, `data:image/png;base64,${imageData}`);
  assert.equal(capture.width, 200);
  assert.equal(capture.height, 100);
  assert.equal(capture.capturedAt, "2026-10-05T12:00:00.000Z");
  const native = nativeFixture(root).calls;
  assert.ok(native.some(call => call.op === "inspect" && call.pid === 4321 && call.windowId === windowId));
  assert.ok(native.some(call => call.op === "captureWindow" && call.pid === 4321 && call.windowId === windowId));
  assert.deepEqual(capture.controls, []);
  assert.equal(calls.some(call => ["startSession", "getWindowState", "click"].includes(call.method)), false);
}));

test("native action timings separate observation, targeting, dispatch, and the refreshed observation", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const timings: Array<{ phase: string; stageName?: string; durationMs: number; status: string }> = [];
  const driver = createCuaStageDriver({
    stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls }) as never,
    onTiming: (event) => timings.push(event),
  });

  const result = await driver.click("stage", 42, 24);
  assert.equal(result.outcome.status, "unverified", "instrumentation must not turn OS delivery into semantic success");
  const phases = timings.map(({ phase }) => phase);
  for (const phase of ["accessibility-read", "target-resolution", "input-dispatch", "post-action-observation"]) {
    assert.ok(phases.includes(phase), `missing measured phase: ${phase}`);
  }
  // A click's pre-dispatch bounds check and coordinate reprojection only need
  // the window's geometry, never its pixels -- it must not pay for a second,
  // pixel-wasting captureWindow() alongside the one real post-dispatch
  // observation. "target-resolution" above already covers the cheap geometry
  // read.
  assert.equal(phases.filter((phase) => phase === "window-capture").length, 0,
    "a click's only real screenshot is the post-dispatch observation (measured as post-action-observation), never an unused pre-dispatch one");
  const dispatchIndex = phases.indexOf("input-dispatch");
  const postObservationIndex = phases.indexOf("post-action-observation");
  assert.ok(dispatchIndex >= 0 && postObservationIndex > dispatchIndex, "the refreshed observation follows actual input delivery");
  assert.ok(timings.every((event) => event.stageName === "stage" && Number.isFinite(event.durationMs)
    && event.durationMs >= 0 && ["ok", "error"].includes(event.status)), JSON.stringify(timings));
  assert.equal(nativeFixture(root).calls.filter((call) => call.op === "postClickToWindow").length, 1,
    "timing instrumentation must preserve the existing single-dispatch behavior");
  await driver.shutdown();
}));

test("a click's post-dispatch UIA read is trimmed to cut per-action latency", async () => withRoot(async (root) => {
  // Item #21 (live, 2026-11-13): 1731 real accessibility-read events across
  // 851 real actions (~1.4s average each) -- the single biggest contributor
  // to the 7.16s/action average. A raw-point click's only UIA tree read is
  // this post-dispatch one (its pre-dispatch step only needs window
  // geometry, never the element tree -- see the timings test above). It
  // never re-resolves a target, so it can be trimmed without weakening the
  // money-gate/target-resolution reads elsewhere that must stay full
  // fidelity.
  await registerStage(root);
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls: [] }) as never });
  await driver.click("stage", 42, 24);
  const structureCalls = nativeFixture(root).calls.filter((call) => call.op === "inspectWindowStructure");
  assert.equal(structureCalls.length, 1, "a raw-point click's only UIA read is its post-dispatch observation");
  assert.deepEqual([structureCalls[0]!.maxElements, structureCalls[0]!.maxDepth], [2048, 40],
    "the post-dispatch read is trimmed from the old 4096/64 -- it only shows the agent what changed, never re-resolves a target");
  await driver.shutdown();
}));

test("moves the M9R cursor to the exact screen point without starting a CUA cursor session", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const points: Array<{ id: string; label: string; x: number; y: number }> = [];
  const driver = createCuaStageDriver({
    stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async (point) => { points.push(point); return true; }),
    loadSdk: async () => makeSdk({ testRoot: root, calls }) as never,
    now: () => new Date("2026-10-05T12:00:00.000Z"),
  });

  const identity = { handle: "codex", sessionId: "cursor-move" };
  await driver.showAgentCursor("stage", identity);
  const result = await driver.moveCursor("stage", 42, 24, identity);
  assert.deepEqual(result.cursor, { x: 42, y: 24, screenX: 142, screenY: 74, enabled: true, visible: true });
  assert.deepEqual(points.at(-1) && { x: points.at(-1)!.x, y: points.at(-1)!.y }, { x: 142, y: 74 },
    "the current HWND bounds map native capture pixels directly to the screen");
  assert.equal(calls.length, 0, "cursor presentation has no CUA runtime or cursor dependency");
}));

test("native click waits briefly for the matching M9R overlay position when presentation is healthy", async () => withRoot(async (root) => {
  await registerStage(root);
  let releaseMove!: () => void;
  let announceMove!: () => void;
  const moveStarted = new Promise<void>((resolve) => { announceMove = resolve; });
  const moveGate = new Promise<void>((resolve) => { releaseMove = resolve; });
  let moveCompleted = false;
  const stage = stageDependencies(root);
  const invokeNative = stage.invokeNative!;
  stage.invokeNative = async (request) => {
    if (request.op === "postClickToWindow") assert.equal(moveCompleted, true, "native target delivery must follow its visible cursor move");
    return invokeNative(request);
  };
  const driver = createCuaStageDriver({ stage,
    cursorOverlayHost: testCursorOverlayHost(async (point) => {
      if (point.x === 142 && point.y === 74) {
        announceMove();
        await moveGate;
        moveCompleted = true;
      }
      return true;
    }),
  });
  const identity = { handle: "codex", sessionId: "cursor-follows-click" };
  await driver.showAgentCursor("stage", identity);
  const click = driver.click("stage", 42, 24, identity);
  await moveStarted;
  assert.equal(nativeFixture(root).calls.some((call) => call.op === "postClickToWindow"), false,
    "target delivery cannot overtake an in-flight overlay move");
  releaseMove();
  await click;
  assert.equal(nativeFixture(root).calls.filter((call) => call.op === "postClickToWindow").length, 1);
  await driver.shutdown();
}));

test("a stalled M9R overlay move is bounded and cannot block native input", async () => withRoot(async (root) => {
  await registerStage(root);
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async () => new Promise<boolean>(() => {})),
  });
  const identity = { handle: "codex", sessionId: "cursor-overlay-stall" };
  await driver.showAgentCursor("stage", identity);
  const result = await driver.click("stage", 42, 24, identity);
  assert.equal(result.outcome.status, "unverified");
  assert.equal(nativeFixture(root).calls.filter((call) => call.op === "postClickToWindow").length, 1,
    "a presentation-only compositor stall does not suppress a valid native click");
  await driver.shutdown();
}));

test("cursor moves for one agent identity are serialized to preserve action order", async () => withRoot(async (root) => {
  await registerStage(root);
  const points: Array<{ x: number; y: number }> = [];
  let releaseFirst!: () => void;
  let announceFirst!: () => void;
  const firstStarted = new Promise<void>((resolve) => { announceFirst = resolve; });
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async (point) => {
      points.push({ x: point.x, y: point.y });
      if (point.x === 110 && point.y === 70) { announceFirst(); await firstGate; }
      return true;
    }),
  });
  const identity = { handle: "codex", sessionId: "cursor-ordered" };
  await driver.showAgentCursor("stage", identity);
  const first = driver.moveCursor("stage", 10, 20, identity);
  await firstStarted;
  const second = driver.moveCursor("stage", 80, 30, identity);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(points.slice(-2), [{ x: 110, y: 70 }],
    "the next overlay move waits behind the currently moving cursor");
  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(points.slice(-2), [{ x: 110, y: 70 }, { x: 180, y: 80 }]);
  await driver.shutdown();
}));

test("an M9R overlay refusal is typed for cursor proof but does not block ordinary native input", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root), cursorOverlayHost: testCursorOverlayHost(async () => false),
    loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });
  const identity = { handle: "codex", sessionId: "cursor-refusal" };
  await driver.showAgentCursor("stage", identity);
  await assert.rejects(driver.moveCursor("stage", 42, 24, identity), (error: unknown) =>
    error instanceof DesktopInputNotDispatchedError && error.code === "overlay-not-visible");
  assert.equal((await driver.click("stage", 42, 24, identity)).outcome.status, "unverified");
  assert.equal(nativeFixture(root).calls.filter((call) => call.op === "postClickToWindow").length, 1);
  await driver.shutdown();
}));

test("owner preview captures the whole desktop and positions the M9R cursor in screen coordinates", async () => withRoot(async (root) => {
  await registerOwnerPreview(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const points: Array<{ x: number; y: number }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root), cursorOverlayHost: testCursorOverlayHost(async (point) => {
    points.push({ x: point.x, y: point.y }); return true;
  }), loadSdk: async () => makeSdk({ testRoot: root, calls,
    windows: [{ pid: 4321, windowId: BigInt(windowId), appName: "Explorer", title: "Program Manager",
      bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, zIndex: BigInt(1) }],
    state: { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
      windowBounds: { x: 0, y: 0, width: 1920, height: 1080 },
      elements: [{ label: "Chrome", role: "Button", enabled: true, frame: { x: 0, y: 0, w: 40, h: 40 } }],
      images: [{ mimeType: "image/png", dataBase64: imageData }] },
  }) as never });

  const identity = { handle: "codex", sessionId: "desktop-session" };
  await driver.showAgentCursor("preview", identity);
  const capture = await driver.captureDesktop("preview", identity);
  assert.equal(capture.width, 1920);
  assert.equal(capture.height, 1080);
  assert.ok(capture.captureId, "the stage broker can bind point input to this exact visual observation");
  assert.equal((await driver.describeDesktopTarget("preview", 0, 0, identity))?.label, "Chrome");
  const cursor = await driver.moveDesktopCursor("preview", 0, 0, identity);
  assert.equal(cursor.cursor.visible, true);
  const click = await driver.clickDesktop("preview", 0, 0, identity, { count: 2 });
  assert.equal(click.outcome.status, "unverified");
  await driver.typeTextDesktop("preview", "hello", identity);
  await driver.hotkeyDesktop("preview", ["Ctrl", "L"], identity);

  assert.equal(calls.length, 0, "desktop observation and cursor presentation never start CUA");
  const nativeClick = nativeFixture(root).calls.find((call) => call.op === "postClickToWindow");
  assert.ok(nativeClick, "a single desktop click uses the headless exact-HWND message sender");
  assert.equal(nativeClick?.pid, 4321);
  assert.equal(nativeClick?.windowId, windowId);
  assert.deepEqual(points.at(-1), { x: 0, y: 0 }, "the desktop point is rendered at its resolved screen coordinate");
  assert.equal(nativeFixture(root).calls.filter((call) => call.op === "sendText").length, 1);
  assert.equal(nativeFixture(root).calls.filter((call) => call.op === "sendKeyCombo").length, 1);
  assert.equal(calls.length, 0, "no CUA driver call dispatches input or captures the desktop");
  await driver.shutdown();
}));

test("desktop pointer actions reproject through the hit window's screenshot size", async () => withRoot(async (root) => {
  const identity = { handle: "codex", sessionId: "restored-window-mapping" };
  await registerOwnerPreview(root, identity);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const window = { pid: 4321, windowId: BigInt(windowId), processName: "notepad.exe", title: "Untitled",
    bounds: { x: 100, y: 50, width: 400, height: 200 }, isOnScreen: true, minimized: false, zIndex: BigInt(1) };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls,
    windows: [window], screenSize: { width: 1920, height: 1080 },
    state: { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
      windowBounds: window.bounds, images: [{ mimeType: "image/png", dataBase64: imageData }] },
  }) as never });

  await driver.captureDesktop("preview", identity);
  await driver.clickDesktop("preview", 300, 150, identity, { button: "right" });
  await driver.scrollDesktop("preview", 300, 150, "down", identity);
  await driver.scrollDeltaDesktop("preview", 300, 150, 0, -3, "line", identity);

  for (const operation of ["postClickToWindow", "postScrollToWindow"]) {
    const callsForOperation = nativeFixture(root).calls.filter((call) => call.op === operation);
    assert.equal(callsForOperation.length, operation === "postScrollToWindow" ? 2 : 1);
    for (const call of callsForOperation) {
      assert.ok(Math.abs(Number(call.x) - 300) <= 2, `${operation} x should stay at the observed desktop point, got ${call.x}`);
      assert.ok(Math.abs(Number(call.y) - 150) <= 2, `${operation} y should stay at the observed desktop point, got ${call.y}`);
    }
  }
  assert.equal(nativeFixture(root).calls.filter((call) => call.op === "captureWindow").length, 0,
    "desktop point resolution uses the live HWND rectangle instead of taking an extra full-window screenshot");
  assert.ok(nativeFixture(root).calls.some((call) => call.op === "windowRect"),
    "coordinate mapping still reads the exact target's current native bounds");
  await driver.shutdown();
}));

test("owner-preview desktop drag can cross into another window while retaining the exact drag-start HWND", async () => withRoot(async (root) => {
  const identity = { handle: "codex", sessionId: "cross-window-drag" };
  await registerOwnerPreview(root, identity);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const first = { pid: 4321, windowId: BigInt(windowId), processName: "notepad.exe", title: "Source",
    bounds: { x: 100, y: 50, width: 400, height: 200 }, isOnScreen: true, minimized: false, zIndex: BigInt(1) };
  const second = { pid: 5678, windowId: BigInt(7777), processName: "explorer.exe", title: "Destination",
    bounds: { x: 500, y: 50, width: 400, height: 200 }, isOnScreen: true, minimized: false, zIndex: BigInt(2) };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls,
    windows: [first, second], screenSize: { width: 1920, height: 1080 },
    state: { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
      windowBounds: first.bounds, images: [{ mimeType: "image/png", dataBase64: imageData }] },
  }) as never });

  await driver.captureDesktop("preview", identity);
  await driver.dragDesktop("preview", 300, 150, 600, 150, identity);

  const drag = nativeFixture(root).calls.find((call) => call.op === "sendDrag");
  assert.ok(drag, "owner-preview sends one physical drag across the observed endpoints");
  assert.equal(drag?.pid, first.pid);
  assert.equal(drag?.windowId, windowId, "the drag remains bound to the exact window under its start point");
  assert.ok(Math.abs(Number(drag?.fromX) - 300) <= 2);
  assert.ok(Math.abs(Number(drag?.fromY) - 150) <= 2);
  assert.ok(Math.abs(Number(drag?.toX) - 600) <= 2);
  assert.ok(Math.abs(Number(drag?.toY) - 150) <= 2);
  await driver.shutdown();
}));

test("owner-preview excludes the daemon's unlabeled overlay before snapshot and input", async () => withRoot(async (root) => {
  await registerOwnerPreview(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const windows = [
    { pid: 999, windowId: BigInt(99), appName: "", title: "", bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, zIndex: BigInt(99) },
    { pid: 4321, windowId: BigInt(windowId), appName: "Notepad", title: "Untitled", bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, zIndex: BigInt(1) },
  ];
  const sdk = makeSdk({ testRoot: root, calls, windows, state: { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true,
    screenshotWidth: 200, screenshotHeight: 100, windowBounds: { x: 0, y: 0, width: 1920, height: 1080 },
    images: [{ mimeType: "image/png", dataBase64: imageData }] } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), cursorOverlayHost: testCursorOverlayHost(), loadSdk: async () => sdk as never,
    connectRuntime: async () => ({ driver: sdk.CuaDriver.create() as never, processId: 999, close: async () => {} }) });
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await driver.showAgentCursor("preview", identity);
  await driver.captureDesktop("preview", identity);
  await driver.moveDesktopCursor("preview", 0, 0, identity);
  await driver.clickDesktop("preview", 0, 0, identity);
  await driver.typeTextDesktop("preview", "hello", identity);
  const appInput = nativeFixture(root).calls.filter((call) => ["postClickToWindow", "sendClick", "sendText"].includes(String(call.op)));
  assert.ok(appInput.length > 0, "the selected app received the task's input");
  assert.ok(appInput.every((call) => call.pid === 4321 && String(call.windowId) === windowId),
    "the daemon overlay HWND is never selected as the input target");
  assert.equal(calls.some((call) => call.method === "desktopTarget"), false);
  await driver.shutdown();
}));

test("desktop target description uses exact UIA point inspection for readable labels", async () => withRoot(async (root) => {
  await registerOwnerPreview(root);
  for (const label of ["Start", "Pay now"]) {
    const calls: Array<{ method: string; value?: unknown }> = [];
    const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls,
      windows: [{ pid: 4321, windowId: BigInt(windowId), appName: "Explorer", title: "Desktop",
        bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, zIndex: BigInt(1) }],
      state: { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
        windowBounds: { x: 0, y: 0, width: 1920, height: 1080 }, images: [{ mimeType: "image/png", dataBase64: imageData }],
        elements: [{ label: "Window", role: "Window", enabled: true, frame: { x: 0, y: 0, w: 1920, h: 1080 } },
          { label, role: "Button", enabled: true, frame: { x: 950, y: 530, w: 40, h: 40 } }] },
    }) as never });
    const identity = { handle: "codex", sessionId: "desktop-session" };
    await driver.captureDesktop("preview", identity);
    assert.equal((await driver.describeDesktopTarget("preview", 970, 550, identity))?.label, label);
    assert.equal(calls.some((call) => call.method === "parseVisualRegions"), false);
    assert.deepEqual(nativeFixture(root).calls.find((call) => call.op === "inspectPointControl") && {
      op: nativeFixture(root).calls.find((call) => call.op === "inspectPointControl")?.op,
      x: nativeFixture(root).calls.find((call) => call.op === "inspectPointControl")?.x,
      y: nativeFixture(root).calls.find((call) => call.op === "inspectPointControl")?.y,
    }, { op: "inspectPointControl", x: 970, y: 550 });
    assert.equal(nativeFixture(root).calls.some((call) => call.op === "inspectWindowStructure"), false,
      "a one-point money-label check does not walk the full window tree");
    await driver.shutdown();
  }
}));

test("desktop target description treats an unreadable point as unlabeled without invoking an unrelated route", async () => withRoot(async (root) => {
  await registerOwnerPreview(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls,
    windows: [{ pid: 4321, windowId: BigInt(windowId), appName: "Explorer", title: "Desktop",
      bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, zIndex: BigInt(1) }],
  }) as never });
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await driver.captureDesktop("preview", identity);
  assert.equal(await driver.describeDesktopTarget("preview", 0, 0, identity), undefined);
  assert.equal(calls.some((call) => call.method === "parseVisualRegions"), false);
  assert.equal(nativeFixture(root).calls.some((call) => call.op === "inspectWindowStructure"), false);
  await driver.shutdown();
}));

test("desktop hit testing chooses the documented frontmost HWND and refuses unknown or tied stacking", () => {
  const back = { pid: 100, windowId: BigInt(10), appName: "back.exe", title: "Back",
    bounds: { x: 0, y: 0, width: 500, height: 400 }, isOnScreen: true, minimized: false, zIndex: BigInt(1) };
  const front = { pid: 200, windowId: BigInt(20), appName: "front.exe", title: "Front",
    bounds: { x: 50, y: 50, width: 300, height: 250 }, isOnScreen: true, minimized: false, zIndex: BigInt(9) };
  assert.equal(topmostWindowAtScreenPoint([front, back], 100, 100).pid, 200, "higher zIndex is documented as closer to the front");
  assert.equal(topmostWindowAtScreenPoint([{ ...front, onCurrentSpace: false }, back], 100, 100).pid, 200,
    "retired desktop-affinity metadata cannot hide a valid topmost HWND");
  assert.equal(topmostWindowAtScreenPoint([back, front], 400, 300).pid, 100, "a point outside the front window resolves to the back window");
  assert.throws(() => topmostWindowAtScreenPoint([{ ...back, zIndex: undefined }, front], 100, 100), /stacking order/);
  assert.throws(() => topmostWindowAtScreenPoint([back, { ...front, zIndex: BigInt(1) }], 100, 100), /ambiguous stacking order/);
});

test("owner-preview discards a stale HWND before sending keyboard input", async () => withRoot(async (root) => {
  await registerOwnerPreview(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const windows: Array<Record<string, unknown>> = [{ pid: 4321, windowId: BigInt(windowId), appName: "notepad.exe", title: "Untitled - Notepad",
    bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, zIndex: BigInt(1) }];
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls, windows,
    state: { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
      windowBounds: { x: 0, y: 0, width: 1920, height: 1080 },
      images: [{ mimeType: "image/png", dataBase64: imageData }] },
  }) as never });
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await driver.captureDesktop("preview", identity);
  await driver.clickDesktop("preview", 0, 0, identity);
  windows.splice(0, windows.length);
  await assert.rejects(() => driver.typeTextDesktop("preview", "hello", identity), /selected background window could not be verified/);
  assert.equal(calls.some((call) => call.method === "typeText"), false, "stale window identity is never sent to CUA input");
  await assert.rejects(() => driver.hotkeyDesktop("preview", ["Enter"], identity), /desktop-wide view has no input window/);
  await driver.shutdown();
}));

test("owner-preview ignores legacy desktop-affinity metadata and keeps using the exact selected HWND", async () => withRoot(async (root) => {
  await registerOwnerPreview(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const nativeOps: string[] = [];
  const stage = stageDependencies(root);
  const baseInvoke = stage.invokeNative!;
  stage.invokeNative = async (request) => { nativeOps.push(String(request.op)); return baseInvoke(request); };
  const windows: Array<Record<string, unknown>> = [{ pid: 4321, windowId: BigInt(windowId), appName: "notepad.exe", title: "Untitled - Notepad",
    bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, onCurrentSpace: true, zIndex: BigInt(1) }];
  const driver = createCuaStageDriver({ stage, loadSdk: async () => makeSdk({ testRoot: root, calls, windows,
    state: { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
      windowBounds: { x: 0, y: 0, width: 1920, height: 1080 },
      images: [{ mimeType: "image/png", dataBase64: imageData }] },
  }) as never });
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await driver.captureDesktop("preview", identity);
  await driver.clickDesktop("preview", 0, 0, identity);
  windows[0]!.onCurrentSpace = false;
  await assert.doesNotReject(() => driver.typeTextDesktop("preview", "hello", identity));
  assert.ok(nativeOps.includes("sendText"), "obsolete desktop metadata does not block exact-window input");
  await driver.shutdown();
}));

test("owner-preview clears the keyboard target when an agent cursor session closes", async () => withRoot(async (root) => {
  await registerOwnerPreview(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls,
    windows: [{ pid: 4321, windowId: BigInt(windowId), appName: "notepad.exe", title: "Untitled - Notepad",
      bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, zIndex: BigInt(1) }],
    state: { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
      windowBounds: { x: 0, y: 0, width: 1920, height: 1080 },
      images: [{ mimeType: "image/png", dataBase64: imageData }] },
  }) as never });
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await driver.captureDesktop("preview", identity);
  await driver.clickDesktop("preview", 0, 0, identity);
  await driver.closeAgentCursor(identity);
  await assert.rejects(() => driver.typeTextDesktop("preview", "hello", identity), /desktop-wide view has no input window/);
  assert.equal(calls.some((call) => call.method === "typeText"), false, "a recreated cursor session must click a window again before typing");
  await driver.shutdown();
}));

test("owner-preview refuses ambiguous or missing window targets without sending foreground input", async () => withRoot(async (root) => {
  await registerOwnerPreview(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await driver.captureDesktop("preview", identity);
  await assert.rejects(() => driver.clickDesktop("preview", 0, 0, identity), /screen point moved outside the exact target window/);
  assert.equal(calls.some((call) => call.method === "click"), false);
  await assert.rejects(() => driver.typeTextDesktop("preview", "hello", identity), /desktop-wide view has no input window/);
  assert.equal(calls.some((call) => call.method === "typeText"), false);
  await driver.shutdown();
}));

test("owner-preview keeps exact HWND identity after unverified SendInput click for continuation", async () => withRoot(async (root) => {
  await registerOwnerPreview(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls,
    actionResult: { effect: 3, route: 1, summary: "click may not have reached the app" },
    windows: [{ pid: 4321, windowId: BigInt(windowId), appName: "notepad.exe", title: "Untitled - Notepad",
      bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, zIndex: BigInt(1) }],
    state: { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
      windowBounds: { x: 0, y: 0, width: 1920, height: 1080 },
      images: [{ mimeType: "image/png", dataBase64: imageData }] },
  }) as never });
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await driver.captureDesktop("preview", identity);
  const click = await driver.clickDesktop("preview", 0, 0, identity);
  assert.equal(click.outcome.status, "unverified", "OS dispatch and app effect remain distinct signals");
  await driver.typeTextDesktop("preview", "hello", identity);
  const ops = nativeFixture(root).calls.map((call) => String(call.op));
  assert.ok(ops.includes("sendText"), "the following action can proceed against the exact still-visible HWND");
  assert.ok(ops.includes("bringToForeground"), "the following keyboard action performs its own focus step");
  assert.equal(calls.some((call) => call.method === "typeText"), false, "the overlay SDK never dispatches application text");
  await driver.shutdown();
}));

test("owner-preview types to a reinspected accessibility field without relying on click focus", async () => withRoot(async (root) => {
  await registerOwnerPreview(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const field = { elementToken: "snapshot:field", label: "Text editor", role: "Document", enabled: true,
    actions: ["set_value"], frame: { x: 0, y: 0, w: 1920, h: 1080 } };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls,
    actionResult: { effect: 3, route: 1, summary: "click remains unverified" },
    windows: [{ pid: 4321, windowId: BigInt(12345), appName: "notepad.exe", title: "Untitled - Notepad",
      bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, zIndex: BigInt(1) }],
    state: { pid: 4321, windowId: BigInt(12345), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
      windowBounds: { x: 0, y: 0, width: 1920, height: 1080 }, elements: [field],
      images: [{ mimeType: "image/png", dataBase64: imageData }] },
  }) as never });
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await driver.captureDesktop("preview", identity);
  assert.equal((await driver.clickDesktop("preview", 0, 0, identity)).outcome.status, "unverified");
  await driver.typeTextDesktop("preview", "hello", identity);
  assert.ok(nativeFixture(root).calls.some((call) => call.op === "sendText" && call.pid === 4321),
    "the exact focused document window receives native text input");
  assert.equal(calls.some((call) => call.method === "typeText" || call.method === "callTool"), false,
    "application text never uses the cursor adapter");
  field.label = "Different editor";
  await assert.doesNotReject(driver.typeTextDesktop("preview", "continues in the same exact window", identity));
  assert.equal(nativeFixture(root).calls.filter((call) => call.op === "sendText").length, 2);
  await driver.shutdown();
}));

test("owner-preview falls back to exact-window foreground typing when Chrome rejects background ValuePattern input", async () => withRoot(async (root) => {
  await registerOwnerPreview(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const field = { elementToken: "snapshot:search", label: "Search", role: "Edit", enabled: true,
    actions: ["set_value"], frame: { x: 0, y: 0, w: 1920, h: 1080 } };
  const backgroundError = new Error("Background delivery is not available for target window class 'Chrome_WidgetWin_1' on this event kind (text_input).");
  const driver = createCuaStageDriver({ stage: stageDependencies(root), ownerPointer: {
    get: async () => ({ x: 100, y: 100 }), restore: async () => undefined,
  }, loadSdk: async () => makeSdk({ testRoot: root, calls,
    callToolErrors: { set_value: backgroundError },
    typeTextErrors: [backgroundError],
    windows: [{ pid: 4321, windowId: BigInt(12345), appName: "chrome.exe", title: "New tab",
      bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, minimized: false }],
    state: { pid: 4321, windowId: BigInt(12345), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
      windowBounds: { x: 0, y: 0, width: 1920, height: 1080 }, elements: [field],
      images: [{ mimeType: "image/png", dataBase64: imageData }] },
  }) as never });
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await driver.captureDesktop("preview", identity);
  await driver.clickDesktop("preview", 0, 0, identity);
  const proof = await driver.typeTextDesktop("preview", "Strawberry Park latest video", identity, { deliveryMode: "owner-preview" });
  assert.equal(proof.outcome.status, "unverified");
  assert.ok(nativeFixture(root).calls.some((call) => call.op === "bringToForeground"), "owner-preview brings the exact window forward before physical keyboard input");
  assert.ok(nativeFixture(root).calls.some((call) => call.op === "sendText"), "owner-preview dispatches one native exact-window text action");
  assert.equal(calls.some((call) => ["callTool", "typeText"].includes(call.method)), false,
    "the overlay adapter never dispatches text or focuses an app");
  await driver.shutdown();
}));

test("an explicit background text request never steals focus when no semantic field action is available", async () => withRoot(async (root) => {
  await registerStage(root, "12345");
  const calls: Array<{ method: string; value?: unknown }> = [];
  const field = { elementToken: "snapshot:search", label: "Search", role: "Edit", enabled: true,
    actions: ["set_value"], frame: { x: 0, y: 0, w: 1920, h: 1080 } };
  const backgroundError = new Error("Background delivery is not available for target window class 'Chrome_WidgetWin_1' on this event kind (text_input).");
  const driver = createCuaStageDriver({ stage: stageDependencies(root), ownerPointer: {
    get: async () => ({ x: 100, y: 100 }), restore: async () => undefined,
  }, loadSdk: async () => makeSdk({ testRoot: root, calls,
    callToolErrors: { set_value: backgroundError },
    typeTextErrors: [backgroundError],
    state: { pid: 4321, windowId: BigInt(12345), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
      windowBounds: { x: 0, y: 0, width: 1920, height: 1080 }, elements: [field],
      images: [{ mimeType: "image/png", dataBase64: imageData }] },
  }) as never });
  // Background mode now tries the WM_CHAR channel (sendTextToWindow) before giving up; force
  // that to fail too, so this still exercises the true "nothing works" fail-closed case.
  setNativeFixture(root, { responses: { sendTextToWindow: { ok: false, dispatchState: "not-dispatched",
    error: "Windows declined to queue a WM_CHAR message for the target window." } } });
  await assert.rejects(driver.typeText("stage", "Strawberry Park latest video", undefined, { deliveryMode: "background" }),
    error => error instanceof DesktopInputNotDispatchedError && error.code === "native-dispatch-unavailable");
  assert.equal(nativeFixture(root).calls.some((call) => ["bringToForeground", "sendText"].includes(String(call.op))), false);
  assert.equal(calls.some((call) => ["bring_to_front", "typeText"].includes(call.method)), false);
  await driver.shutdown();
}));

test("owner-preview scroll and drag use the exact window under the cursor", async () => withRoot(async (root) => {
  await registerOwnerPreview(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls,
    windows: [{ pid: 4321, windowId: BigInt(windowId), appName: "Explorer", title: "Program Manager",
      bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, zIndex: BigInt(1) }],
    state: { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
      windowBounds: { x: 0, y: 0, width: 1920, height: 1080 },
      images: [{ mimeType: "image/png", dataBase64: imageData }] },
  }) as never });
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await driver.captureDesktop("preview", identity);
  await driver.scrollDesktop("preview", 0, 0, "down", identity);
  await driver.dragDesktop("preview", 0, 0, 0, 0, identity);

  assert.ok(nativeFixture(root).calls.some((call) => call.op === "postScrollToWindow" && call.pid === 4321));
  assert.ok(nativeFixture(root).calls.some((call) => call.op === "sendDrag" && call.pid === 4321));
  assert.equal(calls.some((call) => ["scroll", "drag", "capturedPosition"].includes(call.method)), false);
  await driver.shutdown();
}));

test("refuses to move the ghost cursor when the stage frame has no screen bounds", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const stage = stageDependencies(root);
  const baseInvoke = stage.invokeNative!;
  stage.invokeNative = async (request) => request.op === "windowRect"
    ? { ok: true, rect: { x: 100, y: 50, width: 0, height: 200 } }
    : baseInvoke(request);
  const driver = createCuaStageDriver({
    stage,
    loadSdk: async () => makeSdk({ testRoot: root, calls, state: {
      pid: 4321,
      windowId: BigInt(windowId),
      screenshotFrameValid: true,
      screenshotWidth: 200,
      screenshotHeight: 100,
      images: [{ mimeType: "image/png", dataBase64: imageData }],
    } }) as never,
  });

  await assert.rejects(() => driver.moveCursor("stage", 42, 24, { handle: "codex", sessionId: "no-bounds" }));
  assert.equal(calls.some((call) => call.method === "setAgentCursorEnabled" || call.method === "moveCursor"), false);
  await driver.shutdown();
}));

test("shows a stable M9R label and color for each independent agent cursor", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const points: Array<{ id: string; label: string; color: readonly [number, number, number]; x: number; y: number }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async (point) => { points.push(point); return true; }),
    skipNativeFixturePreload: true,
    loadSdk: async () => { calls.push({ method: "loadSdk" }); throw new Error("CUA must not be loaded for cursor presentation"); },
  });
  const identities = [
    { handle: "codex", sessionId: "codex-session-a" },
    { handle: "claude-code", sessionId: "claude-session-b" },
  ] as const;

  for (const identity of identities) {
    await driver.showAgentCursor("stage", identity);
    await driver.moveCursor("stage", 42, 24, identity);
  }

  assert.deepEqual(points.map(({ label }) => label), ["Codex", "Claude"]);
  assert.notEqual(points[0]!.id, points[1]!.id, "each logical agent owns a separate overlay marker");
  assert.notDeepEqual(points[0]!.color, points[1]!.color, "per-agent marker colors remain distinct");
  assert.deepEqual(calls, [], "cursor rendering is independent from the CUA package and session runtime");
  for (const identity of identities) await driver.closeAgentCursor(identity);
}));

test("concurrently active agent cursors never receive visually similar colors", async () => withRoot(async (root) => {
  // A hash-derived hue previously let two active agents land on near-identical colors (both
  // orangeish, say) by chance; colors must now come from a fixed, well-separated palette with
  // no two concurrently active identities assigned the same slot.
  await registerStage(root);
  const points: Array<{ id: string; label: string; color: readonly [number, number, number]; x: number; y: number }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async (point) => { points.push(point); return true; }),
    skipNativeFixturePreload: true,
    loadSdk: async () => { throw new Error("CUA must not be loaded for cursor presentation"); },
  });
  const identities = [
    { handle: "codex", sessionId: "session-a" },
    { handle: "claude-code", sessionId: "session-b" },
    { handle: "opencode", sessionId: "session-c" },
  ] as const;
  for (const identity of identities) { await driver.showAgentCursor("stage", identity); await driver.moveCursor("stage", 42, 24, identity); }

  const colors = points.map(({ color }) => color.join(","));
  assert.equal(new Set(colors).size, colors.length, "every concurrently active identity gets its own color slot");
  for (const identity of identities) await driver.closeAgentCursor(identity);
}));

test("keeps an M9R cursor visible across repeated task preparation without an idle session expiry", async () => withRoot(async (root) => {
  await registerStage(root);
  let at = new Date("2026-11-05T12:00:00.000Z");
  const points: Array<{ id: string; x: number; y: number }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root), now: () => at,
    cursorOverlayHost: testCursorOverlayHost(async (point) => { points.push({ id: point.id, x: point.x, y: point.y }); return true; }),
  });
  const identity = { handle: "codex", sessionId: "cursor-never-hide-refresh" };
  await driver.showAgentCursor("stage", identity);
  await driver.moveCursor("stage", 42, 24, identity);
  at = new Date(at.getTime() + 60_001);
  await driver.moveCursor("stage", 42, 24, identity);
  assert.equal(points.length, 2);
  assert.equal(points[0]!.id, points[1]!.id, "the same agent keeps the same marker identity across idle time");
  await driver.shutdown();
}));

test("registers an idle cursor without placing it on the foreground window", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const points: Array<{ x: number; y: number }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async (point) => { points.push({ x: point.x, y: point.y }); return true; }),
    skipNativeFixturePreload: true,
    loadSdk: async () => { calls.push({ method: "loadSdk" }); throw new Error("CUA must not be loaded for cursor presentation"); },
  });
  await driver.showAgentCursor("stage", { handle: "codex", sessionId: "cursor-starts-on-window" });

  assert.deepEqual(points, [], "cursor placement waits for a verified target");
  assert.equal(calls.length, 0, "the idle marker does not create a CUA cursor session");
  assert.equal(nativeFixture(root).calls.some((call) => ["sendClick", "sendDrag", "restoreCursorPosition"].includes(String(call.op))), false,
    "priming an overlay never moves or restores the owner's physical pointer");
  await driver.shutdown();
}));

test("uses the M9R marker at verified screen points for the full agent session and cleans it up", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const updates: Array<{ id: string; label: string; color: readonly [number, number, number]; x: number; y: number }> = [];
  const hidden: string[] = [];
  const closed = { count: 0 };
  const driver = createCuaStageDriver({
    stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async (point) => { updates.push(point); return true; }, hidden, closed),
    loadSdk: async () => makeSdk({ testRoot: root, calls }) as never,
  });
  const identity = { handle: "codex", sessionId: "m9r-overlay-live-stream" };
  const shown = await driver.showAgentCursor("stage", identity);
  assert.equal(shown.visible, false);
  assert.equal(updates.length, 0);
  assert.equal(calls.length, 0, "M9R's marker renders without initializing CUA or hiding a duplicate cursor");

  const moved = await driver.moveCursor("stage", 42, 24, identity);
  assert.equal(moved.cursor.visible, true);
  assert.deepEqual({ x: updates.at(-1)!.x, y: updates.at(-1)!.y }, { x: 142, y: 74 },
    "each target update uses the verified screen point, not a guessed cursor location");
  await driver.moveCursor("stage", 43, 25, identity);
  assert.equal(updates[0]!.id, updates[1]!.id, "one stable marker identity follows the same agent session");
  assert.equal(updates[0]!.label, updates[1]!.label);
  assert.deepEqual(updates[0]!.color, updates[1]!.color, "the per-agent color remains stable across moves");

  await driver.closeAgentCursor(identity);
  assert.deepEqual(hidden, [updates[0]!.id], "revoking the session removes its persistent marker");
  await driver.shutdown();
  assert.equal(closed.count, 1, "broker shutdown closes the shared overlay process");
}));

test("coalesces delayed cursor moves to the latest target while native actions continue", async () => withRoot(async (root) => {
  await registerStage(root);
  const points: Array<{ x: number; y: number }> = [];
  let releaseFirstMove!: () => void;
  let announceFirstMove!: () => void;
  let announceLatestMove!: () => void;
  const firstMoveStarted = new Promise<void>((resolve) => { announceFirstMove = resolve; });
  const latestMoveStarted = new Promise<void>((resolve) => { announceLatestMove = resolve; });
  const firstMoveGate = new Promise<void>((resolve) => { releaseFirstMove = resolve; });
  const timings: Array<{ phase: string; status: string; detail?: string }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root), onTiming: (event) => timings.push(event),
    cursorOverlayHost: testCursorOverlayHost(async (point) => {
      points.push({ x: point.x, y: point.y });
      if (point.x === 120 && point.y === 70) {
        announceFirstMove();
        await firstMoveGate;
      } else if (point.x === 160 && point.y === 110) announceLatestMove();
      return true;
    }),
  });
  const identity = { handle: "codex", sessionId: "cursor-latest-target" };
  await driver.showAgentCursor("stage", identity);
  const firstClick = driver.click("stage", 20, 20, identity);
  await firstMoveStarted;
  const secondClick = driver.click("stage", 60, 60, identity);
  await secondClick;
  assert.equal(nativeFixture(root).calls.filter((call) => call.op === "postClickToWindow").length, 2,
    "the second native action is not held behind a slow presentation move");

  releaseFirstMove();
  await latestMoveStarted;
  await firstClick;
  assert.deepEqual(points.slice(-2), [{ x: 120, y: 70 }, { x: 160, y: 110 }], "only the latest queued presentation target follows the in-flight move");
  assert.ok(timings.some((event) => event.phase === "cursor-position" && event.detail?.includes("arrival=after-dispatch")),
    "late renderer evidence is recorded without turning the native action into a failure");
  await driver.shutdown();
}));

test("owner desktop capture does not use legacy capture-scope session escalation", async () => withRoot(async (root) => {
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await registerOwnerPreview(root, identity);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({
    stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root,
      calls,
      sessionStateError: new Error("session has no capture policy; call start_session first"),
      escalationError: new Error("legacy capture-scope escalation is unavailable for this session"),
    }) as never,
  });

  const capture = await driver.captureDesktop("preview", identity);

  assert.equal(capture.width, 1920);
  assert.equal(capture.height, 1080);
  assert.equal(calls.some((call) => ["startSession", "getDesktopState", "getSessionState", "escalateSession"].includes(call.method)), false,
    "native desktop capture does not start or depend on the cursor presentation adapter");
  await driver.shutdown();
}));

test("warm native actions and task observations never initialize CUA", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  let at = Date.now();
  let loads = 0;
  const driver = createCuaStageDriver({ stage: stageDependencies(root), now: () => new Date(at),
    skipNativeFixturePreload: true,
    loadSdk: async () => { loads++; return makeSdk({ testRoot: root, calls, cursorVisible: false }) as never; } });
  const identity = { handle: "codex", sessionId: "warm-runtime" };
  await driver.click("stage", 42, 24, identity);
  await driver.click("stage", 42, 24, identity);
  assert.equal(loads, 0, "the CUA SDK loader remains unused after repeated native actions");
  assert.equal(calls.length, 0, "native input and observation use no CUA cursor runtime");
  assert.equal(nativeFixture(root).calls.filter((c) => c.op === "postClickToWindow").length, 2,
    "native clicks continue when no overlay session is present");
  at += 60_001;
  await driver.capture("stage", identity);
  assert.equal(calls.length, 0, "native observation does not require an overlay session");
  await driver.shutdown();
}));

test("parallel identities from the same provider get distinct M9R cursor labels without exposing identity digests", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const points: Array<{ id: string; label: string }> = [];
  const hidden: string[] = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async (point) => { points.push({ id: point.id, label: point.label }); return true; }, hidden),
    skipNativeFixturePreload: true,
    loadSdk: async () => { calls.push({ method: "loadSdk" }); throw new Error("CUA must not be loaded for cursor presentation"); },
  });
  const identities = [{ handle: "codex", sessionId: "one" }, { handle: "codex", sessionId: "two" }];
  await Promise.all(identities.map(async (identity) => { await driver.showAgentCursor("stage", identity); return driver.moveCursor("stage", 42, 24, identity); }));
  assert.deepEqual(points.map(({ label }) => label), ["Codex", "Codex 2"]);
  assert.notEqual(points[0]!.id, points[1]!.id, "the marker identity is private and independent per agent session");
  await driver.closeAgentCursor(identities[1]!);
  assert.equal(hidden[0], points[1]!.id, "closing one session hides only its marker");
  await driver.closeAgentCursor(identities[0]!);
  const replacementIdentity = { handle: "codex", sessionId: "three" };
  await driver.showAgentCursor("stage", replacementIdentity);
  await driver.moveCursor("stage", 44, 24, replacementIdentity);
  assert.equal(points[2]?.label, "Codex", "a later session can reuse the released public label");
  await driver.closeAgentCursor(identities[0]!);
  assert.equal(hidden.length, 2, "a stale close cannot hide a different identity that reused its display label");
  assert.equal(calls.length, 0);
  await driver.shutdown();
}));

test("refuses out-of-bounds cursor input before enabling or moving the ghost cursor", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({
    stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls }) as never,
  });

  await assert.rejects(() => driver.moveCursor("stage", 200, 24), /inside the current stage window snapshot/);
  assert.equal(calls.some((call) => call.method === "setAgentCursorEnabled" || call.method === "moveCursor"), false);
  assert.equal(calls.some((call) => call.method === "shutdown"), false, "rejecting a local coordinate does not need an overlay process");
}));

test("does not report an agent cursor move as successful when the OS overlay is absent", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls, cursorVisible: false }) as never });
  const result = await driver.showAgentCursor("stage", { handle: "codex", sessionId: "overlay-missing" });
  assert.equal(result.visible, false, "a missing visual overlay is reported honestly without blocking native task actions");
  await driver.shutdown();
}));

test("cursor visibility follows the M9R renderer acknowledgement", async () => withRoot(async (root) => {
  await registerStage(root);
  let acknowledgements = 0;
  const driver = createCuaStageDriver({
    stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async () => { acknowledgements += 1; return acknowledgements === 2; }),
  });
  const identity = { handle: "codex", sessionId: "overlay-delayed" };
  await driver.showAgentCursor("stage", identity);
  await assert.rejects(driver.moveCursor("stage", 42, 24, identity), /did not acknowledge/);
  assert.equal((await driver.moveCursor("stage", 42, 24, identity)).cursor.visible, true);
  assert.equal(acknowledgements, 2);
  await driver.shutdown();
}));

test("an absent M9R overlay fails explicit cursor proof without suppressing normal app actions", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({
    stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async () => false),
    skipNativeFixturePreload: true,
    loadSdk: async () => { calls.push({ method: "loadSdk" }); throw new Error("CUA must not be used for cursor proof"); },
  });
  const identity = { handle: "codex", sessionId: "overlay-timeout" };
  assert.equal((await driver.showAgentCursor("stage", identity)).visible, false);
  await assert.rejects(driver.moveCursor("stage", 42, 24, identity), (error: unknown) =>
    error instanceof DesktopInputNotDispatchedError && error.code === "overlay-not-visible");
  assert.equal((await driver.click("stage", 42, 24, identity)).outcome.status, "unverified");
  assert.equal(nativeFixture(root).calls.filter((call) => call.op === "postClickToWindow").length, 1);
  assert.equal(calls.length, 0);
  await driver.shutdown();
}));

test("records overlay render failure as privacy-safe cursor timing without misreporting input", async () => withRoot(async (root) => {
  await registerStage(root);
  const timings: Array<{ phase: string; status: string; durationMs: number; stageName?: string; detail?: string }> = [];
  const driver = createCuaStageDriver({
    stage: stageDependencies(root),
    onTiming: (event) => timings.push(event),
    cursorOverlayHost: testCursorOverlayHost(async () => false),
  });
  await driver.showAgentCursor("stage", { handle: "codex", sessionId: "overlay-diagnostic" });
  await driver.click("stage", 42, 24, { handle: "codex", sessionId: "overlay-diagnostic" });
  const position = timings.find((event) => event.phase === "cursor-position");
  assert.deepEqual(position && { phase: position.phase, status: position.status, stageName: position.stageName }, {
    phase: "cursor-position", status: "error", stageName: "stage",
  });
  assert.equal(typeof position?.durationMs, "number");
  assert.match(position?.detail ?? "", /renderer=m9r;.*presentation=failed/);
  await driver.shutdown();
}));

test("missing cursor presentation never initializes or replaces the native input path", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({
    stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async () => false),
    skipNativeFixturePreload: true,
    loadSdk: async () => {
      calls.push({ method: "loadSdk" });
      throw new Error("CUA must not be loaded when the overlay is missing");
    },
  });
  const result = await driver.showAgentCursor!("stage", { handle: "codex", sessionId: "overlay-recovered" });
  assert.equal(result.visible, false);
  assert.equal(calls.length, 0, "a missing marker does not start or replace a CUA session");
  await driver.shutdown();
}));

test("native capture ignores stale Cua snapshot metadata and stays bound to the registered HWND", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({
    stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls, state: {
      pid: 9999,
      windowId: BigInt(windowId),
      screenshotFrameValid: true,
      screenshotWidth: 200,
      screenshotHeight: 100,
      images: [{ mimeType: "image/png", dataBase64: imageData }],
    } }) as never,
  });

  const capture = await driver.capture("stage");
  assert.equal(capture.width, 200);
  const native = nativeFixture(root).calls;
  assert.ok(native.some(call => call.op === "captureWindow" && call.pid === 4321 && call.windowId === windowId));
  assert.equal(calls.some((call) => call.method === "getWindowState"), false,
    "Cua snapshot metadata cannot retarget or veto native capture");
  await driver.shutdown();
}));

test("lists only eligible visible app windows from the native inventory", async () => withRoot(async (root) => {
  await registerStage(root);
  const nativeOps: string[] = [];
  const windows = [
    { pid: 4321, windowId: "101", processName: "notepad.exe", className: "Notepad", title: "C5 fixture", x: 10, y: 20, width: 800, height: 600, zOrder: 0 },
    { pid: process.pid, windowId: "104", processName: "m9r.exe", className: "M9R", title: "Agent child", x: 0, y: 0, width: 800, height: 600, zOrder: 1 },
    { pid: 4321, windowId: "105", processName: "m9r-overlay.exe", className: "M9ROverlay", title: "Overlay", x: 0, y: 0, width: 800, height: 600, zOrder: 2 },
    { pid: 4321, windowId: "107", processName: "pill-shell.exe", className: "M9R", title: "M9R", x: 0, y: 0, width: 800, height: 600, zOrder: 3 },
    { pid: 7777, windowId: "106", processName: "browser.exe", className: "Chrome_WidgetWin_1", title: "A\nprivate title", x: 0, y: 0, width: 900, height: 700, zOrder: 4 },
  ];
  const driver = createCuaStageDriver({ stage: { ...stageDependencies(root), invokeNative: async (request) => {
    nativeOps.push(String(request.op));
    if (request.op === "listVisibleWindows") return { ok: true, windows };
    if (request.op === "inspect") return { ok: true, window: { pid: Number(request.pid), windowId: String(request.windowId) } };
    throw new Error(`Unexpected native operation: ${String(request.op)}`);
  } }, skipNativeFixturePreload: true, loadSdk: async () => { throw new Error("window inventory must not use Cua Driver"); } });
  const options = await driver.listWindows("stage");
  assert.deepEqual(options, [
    { pid: 4321, windowId: "101", appName: "notepad.exe", title: "C5 fixture", width: 800, height: 600, isOnScreen: true, minimized: false, zIndex: "0" },
    { pid: 7777, windowId: "106", appName: "browser.exe", title: "A private title", width: 900, height: 700, isOnScreen: true, minimized: false, zIndex: "4" },
  ]);
  assert.equal(nativeOps.includes("listVisibleWindows"), true);
  const all = await driver.listVisibleWindows({ onScreenOnly: false });
  assert.equal(all.some((window) => window.windowId === "102"), false, "hidden windows never enter owner-visible discovery");
  await driver.shutdown();
}));

test("window discovery reads the native owner inventory without starting the cursor runtime or silently capping windows", async () => withRoot(async (root) => {
  const calls: string[] = [];
  const windows = Array.from({ length: 300 }, (_, index) => ({
    pid: 500_000 + index,
    windowId: String(10_000 + index),
    title: `Document ${index}`,
    width: 900,
    height: 700,
    zOrder: index,
    className: "Chrome_WidgetWin_1",
    processName: "chrome.exe",
  }));
  const driver = createCuaStageDriver({
    stage: { ...stageDependencies(root), invokeNative: async (request) => {
      calls.push(String(request.op));
      if (request.op === "listVisibleWindows") return { ok: true, windows };
      throw new Error(`Unexpected native operation: ${String(request.op)}`);
    } },
    skipNativeFixturePreload: true,
    loadSdk: async () => { throw new Error("window discovery must not start the cursor overlay runtime"); },
  });
  const listed = await driver.listVisibleWindows();
  assert.equal(listed.length, windows.length);
  assert.equal(calls.includes("listVisibleWindows"), true);
  assert.equal(calls.some((op) => ["currentDesktop", "createDesktop", "inspectDesktop", "activateDesktop", "moveWindowToDesktop"].includes(op)), false,
    "inventory reads do not depend on Windows desktop identity or switching");
  await driver.shutdown();
}));

test("targets a headless click at exact window-local coordinates through PostMessageW", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });
  const proof = await driver.click("stage", 42, 24);
  assert.equal(proof.outcome.status, "unverified");
  assert.ok("capture" in proof);
  assert.equal(proof.capture.width, 200);
  const click = nativeFixture(root).calls.find((call) => call.op === "postClickToWindow");
  assert.equal(click?.pid, 4321);
  assert.equal(click?.windowId, windowId);
  assert.equal(click?.x, 142);
  assert.equal(click?.y, 74);
  assert.equal(calls.some((call) => call.method === "click"), false, "app input does not pass through Cua Driver");
}));

test("click uses native exact-window point targeting when no semantic target is named", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const state = { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true,
    screenshotWidth: 200, screenshotHeight: 100, windowBounds: { x: 0, y: 0, width: 200, height: 100 }, images: [{ mimeType: "image/png", dataBase64: imageData }],
    elements: [
      { elementToken: "root", frame: { x: 0, y: 0, w: 200, h: 100 } },
      { elementToken: "disabled", enabled: false, frame: { x: 40, y: 20, w: 5, h: 5 } },
      { elementToken: "button", frame: { x: 20, y: 10, w: 70, h: 30 } },
    ] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls, state }) as never });
  await driver.click("stage", 42, 24);
  const native = nativeFixture(root).calls;
  assert.ok(native.some((call) => call.op === "postClickToWindow"), "unnamed UIA nodes remain reachable through the exact native point");
  assert.equal(calls.some((call) => call.method === "click"), false);
}));

test("native input dispatch uses exact HWND routes instead of Cua action calls", async () => withRoot(async (root) => {
  await registerStage(root);
  const nativeCalls: Record<string, unknown>[] = [];
  const base = stageDependencies(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: { ...base, invokeNative: async (request) => {
    if (["bringToForeground", "sendClick", "postClickToWindow", "sendText", "sendScroll", "postScrollToWindow"].includes(String(request.op))) nativeCalls.push(request);
    return base.invokeNative!(request);
  } }, loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });
  await driver.click("stage", 42, 24);
  await driver.typeText("stage", "hello");
  await driver.scroll("stage", 42, 24, "down");
  const dispatched = nativeCalls.filter((call) => ["sendClick", "postClickToWindow", "sendText", "sendScroll", "postScrollToWindow"].includes(String(call.op)));
  assert.deepEqual(dispatched.map((call) => call.op), ["postClickToWindow", "sendText", "postScrollToWindow"]);
  for (const call of dispatched) {
    assert.equal(call.pid, 4321);
    assert.equal(call.windowId, windowId);
    assert.equal("desktopId" in call, false, "OS desktop identity is not part of native HWND dispatch");
  }
  assert.equal(calls.some((call) => ["click", "typeText", "scroll"].includes(call.method)), false);
}));

test("typeText re-clicks the last clicked point for real before SendInput, even when the click found no UIA field", async () => withRoot(async (root) => {
  // Regression for Paint's Text tool (T324): a coordinate click that lands on
  // something UIA doesn't expose as a known text-control role (a raw canvas,
  // or a transient text-entry overlay) used to leave no remembered target at
  // all, so the keyboard-focus-establishing step before typing was skipped --
  // the later SendInput typed into whatever already had OS focus, not
  // necessarily the just-clicked spot. The fix remembers the plain clicked
  // point regardless of role and re-clicks it for real immediately before
  // the foreground keystroke dispatch.
  await registerStage(root);
  const nativeCalls: Record<string, unknown>[] = [];
  const base = stageDependencies(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: { ...base, invokeNative: async (request) => {
    if (["bringToForeground", "sendClick", "postClickToWindow", "sendText"].includes(String(request.op))) nativeCalls.push(request);
    return base.invokeNative!(request);
  } }, loadSdk: async () => makeSdk({ testRoot: root, calls, state: {
    pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
    windowBounds: { x: 0, y: 0, width: 200, height: 100 }, images: [{ mimeType: "image/png", dataBase64: imageData }],
  } }) as never });
  const identity = { handle: "codex", sessionId: "paint-text-tool" };
  await driver.click("stage", 42, 24, identity);
  await driver.typeText("stage", "hello", identity);
  const dispatched = nativeCalls.filter((call) => ["sendClick", "postClickToWindow", "sendText"].includes(String(call.op)));
  assert.deepEqual(dispatched.map((call) => call.op), ["postClickToWindow", "sendClick", "sendText"],
    "typeText re-clicks the remembered point for real before sending keystrokes");
  const refocus = dispatched.find((call) => call.op === "sendClick");
  assert.equal(refocus?.pid, 4321);
  assert.equal(refocus?.windowId, windowId);
  await driver.shutdown();
}));

test("desktop coordinate clicks use UIA ElementFromPoint for overlapping controls, not the smallest tree rectangle", async () => withRoot(async (root) => {
  const identity = { handle: "codex", sessionId: "desktop-session" };
  await registerOwnerPreview(root, identity);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const control = { label: "Video player", pid: 4321, windowId, windowPid: 4321,
    rect: { x: 80, y: 30, width: 500, height: 300 }, invoked: false };
  const fixture = nativeFixture(root);
  fixture.responses = {
    inspectPointControl: { ok: true, control },
    invokePointControl: { ok: true, control: { ...control, invoked: true, confirmed: true } },
  };
  const windows = [{ pid: 4321, windowId: BigInt(windowId), processName: "chrome.exe", title: "Video",
    bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isOnScreen: true, zIndex: BigInt(1) }];
  const state = { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true, screenshotWidth: 200, screenshotHeight: 100,
    windowBounds: { x: 0, y: 0, width: 1920, height: 1080 }, images: [{ mimeType: "image/png", dataBase64: imageData }],
    elements: [
      { elementToken: "video", label: "Video player", role: "Pane", enabled: true, frame: { x: 20, y: 10, w: 160, h: 80 } },
      { elementToken: "suggestion", label: "Search suggestion", role: "ListItem", enabled: true, frame: { x: 80, y: 30, w: 40, h: 20 } },
    ] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls, windows, state }) as never });

  await driver.captureDesktop("preview", identity);
  const result = await driver.clickDesktop("preview", 100, 50, identity);
  assert.equal(result.outcome.status, "unverified");
  const invoke = fixture.calls.find((call) => call.op === "invokePointControl");
  assert.equal(invoke?.label, "Video player", "the native point hit-test, not overlapping rectangle area, chooses the semantic control");
  assert.equal(fixture.calls.some((call) => call.op === "inspectWindowStructure"), false,
    "coordinate dispatch does not walk the full UIA tree to guess the target");
  assert.equal(fixture.calls.some((call) => call.op === "sendClick"), false,
    "the exact accessible control is invoked headlessly when UIA can name it");
  assert.equal(calls.some((call) => call.method === "callTool"), false, "the cursor overlay is not an input transport");
  await driver.shutdown();
}));

test("types bounded text through native input to the exact focused window without echoing it in the result", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const secretLikeText = "local-only fixture text";
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });
  const proof = await driver.typeText("stage", secretLikeText);
  const request = nativeFixture(root).calls.find((call) => call.op === "sendText");
  assert.equal(request?.text, secretLikeText);
  assert.equal(request?.pid, 4321);
  assert.equal(request?.windowId, windowId);
  assert.equal(proof.outcome.status, "unverified");
  assert.doesNotMatch(JSON.stringify(proof), /local-only fixture text/);
  assert.equal(calls.some((call) => call.method === "typeText"), false);
  await assert.rejects(() => driver.typeText("stage", ""), /1–5000 characters/);
  await assert.rejects(() => driver.typeText("stage", "x".repeat(5001)), /1–5000 characters/);
}));

test("scroll and drag use native screen coordinates and validate bounds before dispatch", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const cursorPoints: Array<{ x: number; y: number }> = [];
  const stage = stageDependencies(root);
  const driver = createCuaStageDriver({ stage: { ...stage, async invokeNative(request, dragProgress) {
    if (request.op === "sendDrag") dragProgress?.(155, 100);
    return stage.invokeNative!(request);
  } }, skipNativeFixturePreload: true,
    cursorOverlayHost: testCursorOverlayHost(async (point) => { cursorPoints.push({ x: point.x, y: point.y }); return true; }),
    loadSdk: async () => { calls.push({ method: "loadSdk" }); throw new Error("CUA cursor is not used by native drag"); },
  });
  await driver.scroll("stage", 42, 24, "down");
  const native = nativeFixture(root).calls;
  const scroll = native.find((call) => call.op === "postScrollToWindow");
  assert.equal(scroll?.x, 142);
  assert.equal(scroll?.y, 74);
  assert.equal(scroll?.amount, -3);
  assert.equal(scroll?.pid, 4321);
  assert.equal(scroll?.windowId, windowId);
  const identity = { handle: "codex", sessionId: "window-drag-cursor" };
  await driver.showAgentCursor("stage", identity);
  await driver.drag("stage", 10, 20, 100, 80, identity);
  const drag = native.find((call) => call.op === "sendDrag");
  assert.deepEqual({ fromX: drag?.fromX, fromY: drag?.fromY, toX: drag?.toX, toY: drag?.toY },
    { fromX: 110, fromY: 70, toX: 200, toY: 130 });
  assert.equal(drag?.pid, 4321);
  assert.equal(drag?.windowId, windowId);
  assert.equal(drag?.dragProgress, true);
  assert.deepEqual(cursorPoints.slice(-3), [{ x: 110, y: 70 }, { x: 155, y: 100 }, { x: 200, y: 130 }],
    "the M9R presentation cursor follows native drag progress between the grab and drop points");
  assert.equal(calls.length, 0, "native scrolling and dragging do not initialize the CUA cursor runtime");
  assert.equal(native.filter((call) => call.op === "captureWindow").length, 2,
    "exactly one real screenshot each for scroll and drag: their post-dispatch observations, never an unused pre-dispatch one");
  assert.ok(native.some((call) => call.op === "windowRect"), "scroll/drag read cheap geometry instead of a pixel capture before dispatch");
  const callsBeforeInvalid = native.filter((call) => call.op === "sendDrag").length;
  await assert.rejects(() => driver.drag("stage", 10, 20, 200, 80, identity), /Both drag points must fall inside/);
  assert.equal(native.filter((call) => call.op === "sendDrag").length, callsBeforeInvalid);
  assert.equal(calls.some((call) => ["scroll", "drag"].includes(call.method)), false);
}));

test("a clean native input refusal is typed as not dispatched", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  setNativeFixture(root, { responses: { postClickToWindow: { ok: false, dispatchState: "not-dispatched", error: "OS rejected test click" } } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });
  await assert.rejects(() => driver.click("stage", 42, 24, undefined, { deliveryMode: "background" }), error =>
    error instanceof DesktopInputNotDispatchedError && error.code === "background-unavailable");
  assert.equal(calls.some((call) => call.method === "click"), false);
}));

test("a native input failure without dispatch certainty is typed uncertain and is not replayed", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  setNativeFixture(root, { responses: { postClickToWindow: { ok: false, error: "helper disconnected during PostMessageW" } } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });
  await assert.rejects(driver.click("stage", 42, 24), (error: unknown) =>
    error instanceof DesktopInputOutcomeUnknownError);
  assert.equal(nativeFixture(root).calls.filter(call => call.op === "postClickToWindow").length, 1,
    "uncertain OS delivery is observed rather than replayed");
  assert.equal(calls.some((call) => call.method === "click"), false);
}));

test("describeTarget reports the exact native point-control label for the money gate", async () => withRoot(async (root) => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const state = { pid: 4321, windowId: BigInt(windowId), screenshotFrameValid: true,
    screenshotWidth: 200, screenshotHeight: 100, windowBounds: { x: 0, y: 0, width: 200, height: 100 },
    images: [{ mimeType: "image/png", dataBase64: imageData }],
    elements: [
      { frame: { x: 0, y: 0, w: 200, h: 100 } },
      { elementToken: "pay", label: "Pay $49 now", role: "button", frame: { x: 20, y: 10, w: 70, h: 30 } },
    ] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls, state }) as never });
  assert.deepEqual(await driver.describeTarget("stage", 42, 24),
    { label: "Pay $49 now", rect: { x: 20, y: 10, width: 70, height: 30 } });
  assert.equal(await driver.describeTarget("stage", 199, 99), undefined, "a point with no named native control describes nothing");
  await assert.rejects(() => driver.describeTarget("stage", 200, 24), /inside the current stage window snapshot/);
  assert.equal(calls.some((call) => ["click", "typeText", "scroll", "drag"].includes(call.method)), false, "describing never acts");
  assert.equal(nativeFixture(root).calls.some((call) => call.op === "captureWindow"), false,
    "the money-gate coordinate conversion only needs geometry, never a pixel capture");
}));

test("native UI Automation click dispatch is headless and reports verification separately", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls, state: { elements: [{ role: "Button", label: "Open", enabled: true,
      actions: ["invoke"], frame: { x: 120, y: 58, w: 60, h: 24 } }] } }) as never });

  const result = await driver.click("stage", 20, 10, undefined, { deliveryMode: "background" });
  assert.equal(result.outcome.status, "unverified");
  assert.match(result.outcome.summary ?? "", /Native UI Automation activated/);
  assert.equal(nativeFixture(root).calls.filter(call => call.op === "invokePointControl").length, 1);
  assert.equal(nativeFixture(root).calls.some(call => ["bringToForeground", "sendClick"].includes(String(call.op))), false);
  assert.equal(calls.some(call => ["click", "callTool"].includes(call.method)), false,
    "the overlay SDK does not dispatch app input");
  await driver.shutdown();
}));

test("explicit foreground clicks use physical input instead of returning a queued headless click", async () => withRoot(async root => {
  await registerStage(root);
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls: [],
    state: { elements: [{ role: "Button", label: "Rectangle", enabled: true, actions: ["invoke"], frame: { x: 120, y: 58, w: 60, h: 24 } }] } }) as never });
  try {
    await driver.click("stage", 20, 10, undefined, { confirmFocusForeground: true });
    const observed = await driver.readStructure("stage");
    await driver.clickElement("stage", observed.elements[0]!.ref, undefined, { confirmFocusForeground: true });
    const calls = nativeFixture(root).calls;
    assert.equal(calls.filter(call => call.op === "sendClick").length, 2);
    assert.equal(calls.some(call => ["postClickToWindow", "invokePointControl", "invokeWindowElement"].includes(String(call.op))), false,
      "an explicitly requested physical click must not return a different headless strategy");
    await assert.rejects(driver.click("stage", 20, 10, undefined, { confirmFocusForeground: true, deliveryMode: "background" }),
      error => error instanceof DesktopInputNotDispatchedError && error.code === "background-unavailable");
    assert.equal(nativeFixture(root).calls.filter(call => call.op === "sendClick").length, 2);
  } finally { await driver.shutdown(); }
}));

test("explicit background click never falls through after a proven headless refusal", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  setNativeFixture(root, { responses: { postClickToWindow: { ok: false, dispatchState: "not-dispatched", error: "unsupported target" } } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });

  await assert.rejects(() => driver.click("stage", 42, 24, undefined, { deliveryMode: "background" }),
    error => error instanceof DesktopInputNotDispatchedError && error.code === "background-unavailable");
  assert.equal(nativeFixture(root).calls.some(call => ["bringToForeground", "sendClick"].includes(String(call.op))), false);
  assert.equal(calls.some(call => call.method === "click"), false);
  await driver.shutdown();
}));

test("owner-preview click uses the headless exact-window route when no semantic action exists", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });

  const result = await driver.click("stage", 42, 24);
  assert.equal(result.outcome.status, "unverified");
  assert.equal(nativeFixture(root).calls.filter(call => call.op === "bringToForeground").length, 0);
  assert.equal(nativeFixture(root).calls.filter(call => call.op === "postClickToWindow").length, 1);
  assert.equal(calls.some(call => call.method === "click"), false);
  await driver.shutdown();
}));

test("a click on a raw canvas control (supportsInvoke false) skips UIA invocation and uses native point-click", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const canvasControl = { label: "Canvas", pid: 4321, windowId, windowPid: 4321, rect: { x: 0, y: 0, width: 200, height: 100 }, invoked: false, supportsInvoke: false };
  setNativeFixture(root, { responses: { inspectPointControl: { ok: true, control: canvasControl } } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });

  const result = await driver.click("stage", 42, 24);
  assert.equal(result.outcome.status, "unverified");
  assert.equal(nativeFixture(root).calls.filter(call => call.op === "invokePointControl").length, 0,
    "a control UIA itself marked as having no semantic action is never invoked");
  assert.equal(nativeFixture(root).calls.filter(call => call.op === "postClickToWindow").length, 1,
    "the click falls straight through to native pointer input");
  await driver.shutdown();
}));

test("background semantic clicks skip pixels for complete structure without an owned dialog", async () => withRoot(async root => {
  await registerStage(root);
  const state = { elementsComplete: true, elements: [{ role: "Button", label: "Seven",
    className: "Button", automationId: "seven", enabled: true, actions: ["invoke"],
    frame: { x: 120, y: 70, w: 60, h: 24 } }] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls: [], state }) as never });
  setNativeFixture(root, { responses: { listOwnedPopups: { ok: true, windows: [] } } });
  try {
    const observed = await driver.readStructure("stage", undefined, true);
    const ref = observed.elements[0]!.ref;
    const result = await driver.clickElement("stage", ref, undefined, { deliveryMode: "background" });
    assert.equal(result.outcome.status, "unverified");
    assert.ok("capture" in result);
    assert.equal(result.capture.structure?.status, "complete");
    assert.equal(result.capture.dataUrl, "");
    assert.equal(nativeFixture(root).calls.filter(call => call.op === "captureWindow").length, 0);

    const requested = await driver.clickElement("stage", result.capture.structure!.elements[0]!.ref, undefined, {
      deliveryMode: "background", captureOnSuccess: true,
    });
    assert.ok("capture" in requested);
    assert.ok(requested.capture.dataUrl);

    state.elementsComplete = false;
    setNativeFixture(root, { state });
    const partial = await driver.clickElement("stage", requested.capture.structure!.elements[0]!.ref, undefined, { deliveryMode: "background" });
    assert.ok("capture" in partial);
    assert.equal(partial.capture.structure?.status, "partial");
    assert.equal(partial.capture.dataUrl,"");
    assert.equal(partial.capture.structure?.visualFallback,"on-request");
    const calls = nativeFixture(root).calls;
    assert.equal(calls.filter(call => call.op === "captureWindow").length, 1);
    assert.equal(calls.filter(call => call.op === "invokeWindowElement").length, 3);
    assert.equal(calls.some(call => call.op === "bringToForeground"), false);

    state.elementsComplete = true;
    setNativeFixture(root, { state, responses: { listOwnedPopups: { ok: true, windows: [{ pid: 4321, windowId: "1234" }] } } });
    const dialog = await driver.clickElement("stage", partial.capture.structure!.elements[0]!.ref, undefined, { deliveryMode: "background",captureOnSuccess:true });
    assert.ok("capture" in dialog);
    assert.ok(dialog.capture.dataUrl);
    assert.equal(dialog.capture.ownedPopups?.length, 1);
  } finally {
    await driver.shutdown();
  }
}));

test("an exact UIA ref with no advertised activation pattern still uses native point-click fallback", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls, state: { elements: [{ role: "Button", label: "Open item",
      className: "CustomControl", automationId: "open-item", enabled: true, actions: ["focus"],
      frame: { x: 120, y: 70, w: 60, h: 24 } }] } }) as never });

  const observation = await driver.readStructure("stage");
  const result = await driver.clickElement("stage", observation.elements[0]!.ref, undefined,
    { expectedRole: "Button", expectedLabel: "Open item" });
  assert.equal(result.outcome.status, "unverified");
  const native = nativeFixture(root).calls;
  assert.ok(native.some(call => call.op === "invokeWindowElement"), "M9R tries the semantic route first");
  assert.ok(native.some(call => call.op === "postClickToWindow"), "unsupported UIA patterns do not veto a headless exact-point click");
  assert.equal(calls.some(call => call.method === "click"), false, "the native fallback does not route through Cua input dispatch");
  await driver.shutdown();
}));

test("app accessibility observations retain native keyboard focus separately from dispatch success", async () => withRoot(async root => {
  await registerStage(root);
  const state = { elements: [{ role: "Edit", label: "Search", focused: true, selected: false, enabled: true,
    frame: { x: 120, y: 70, w: 60, h: 24 } }] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls: [], state }) as never });
  try {
    assert.equal((await driver.readStructure("stage")).elements[0]!.focused, true);
    assert.equal((await driver.readStructure("stage")).elements[0]!.selected, false);
    state.elements[0].focused = false;
    state.elements[0].selected = true;
    assert.equal((await driver.readStructure("stage")).elements[0]!.focused, false);
    assert.equal((await driver.readStructure("stage")).elements[0]!.selected, true);
  } finally { await driver.shutdown(); }
}));

test("UIA refs position the M9R cursor from fresh screen bounds without a pre-action screenshot", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const cursorPoints: Array<{ x: number; y: number }> = [];
  const snappedPoints: boolean[] = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async point => {
      snappedPoints.push("snap" in point);
      cursorPoints.push({ x: point.x, y: point.y });
      return true;
    }),
    loadSdk: async () => makeSdk({ testRoot: root, calls, state: { elements: [{ role: "Button", label: "Multiply",
      className: "Button", automationId: "multiply", enabled: true, actions: ["invoke"], frame: { x: 210, y: 130, w: 40, h: 32 } }] } }) as never });
  const identity = { handle: "codex", sessionId: "uia-screen-cursor" };
  await driver.showAgentCursor("stage", identity);
  const observation = await driver.readStructure("stage", identity);
  const beforeCaptureCount = nativeFixture(root).calls.filter(call => call.op === "captureWindow").length;

  await driver.clickElement("stage", observation.elements[0]!.ref, identity,
    { expectedRole: "Button", expectedLabel: "Multiply",captureOnSuccess:true });

  const afterCaptureCount = nativeFixture(root).calls.filter(call => call.op === "captureWindow").length;
  assert.equal(afterCaptureCount - beforeCaptureCount, 1,
    "semantic UIA action takes only its post-action evidence capture; geometry does not trigger a screenshot first");
  assert.deepEqual(cursorPoints.at(-1), { x: 230, y: 146 },
    "the persistent agent marker follows the freshly re-resolved UIA screen rectangle");
  assert.ok(snappedPoints.every(snapped => !snapped), "ordinary UIA actions use the renderer's animated path");
  const native = nativeFixture(root).calls;
  const invokeIndex = native.findIndex(call => call.op === "invokeWindowElement");
  const captureIndices = native.flatMap((call, index) => call.op === "captureWindow" ? [index] : []);
  assert.ok(invokeIndex >= 0 && captureIndices.at(-1)! > invokeIndex,
    "the semantic dispatch happens before the sole post-action screenshot");
  assert.equal(native.some(call => ["bringToForeground", "sendClick"].includes(String(call.op))), false,
    "UIA activation and cursor presentation do not use the owner's physical pointer or foreground");
  await driver.shutdown();
}));

test("T1131 foreground scroll uses one wheel event without a ScrollPattern preflight", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls, state: { elementsComplete: true, elements: [{ role: "List", label: "Installed apps",
      className: "ItemsView", automationId: "InstalledAppsList", enabled: true, actions: ["scroll"],
      scroll: { horizontal: { scrollable: false, percent: null, viewSize: null },
        vertical: { scrollable: true, percent: 20, viewSize: 35 } },
      frame: { x: 120, y: 70, w: 400, h: 300 } }] } }) as never });

  const observation = await driver.readStructure("stage");
  assert.equal(observation.elements[0]?.actions?.includes("scroll"), true);
  assert.equal(observation.elements[0]?.scroll?.vertical.percent, 20);
  const result=await driver.scrollElement("stage",observation.elements[0]!.ref,"down");
  assert.equal(result.outcome.status,"unverified");
  const native=nativeFixture(root).calls;
  assert.equal(native.filter(c=>c.op==="postScrollToWindow").length,1);
  assert.equal(native.some(c=>c.op==="invokeWindowElement"),false);
  await driver.shutdown();
}));

test("scroll-element fallback is one observed wheel notch when UIA has no ScrollPattern", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls, state: { elements: [{ role: "Pane", label: "Custom list",
      className: "CustomList", enabled: true, actions: ["focus"], frame: { x: 120, y: 70, w: 80, h: 60 } }] } }) as never });

  const observation = await driver.readStructure("stage");
  const result = await driver.scrollElement("stage", observation.elements[0]!.ref, "down");
  assert.equal(result.outcome.status, "unverified");
  const native = nativeFixture(root).calls;
  const wheel = native.find((call) => call.op === "postScrollToWindow");
  assert.equal(wheel?.amount, -1);
  assert.equal(native.filter((call) => call.op === "postScrollToWindow").length, 1);
  await driver.shutdown();
}));

test("a UIA scroll request with no progress is reported as partial and is not replayed through wheel input", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls, state: { scrollBeforePercent: 100, scrollAfterPercent: 100, scrollMoved: false,
      elements: [{ role: "List", label: "Installed apps", className: "ItemsView", enabled: true, actions: ["scroll"],
        scroll: { horizontal: { scrollable: false, percent: null, viewSize: null },
          vertical: { scrollable: true, percent: 100, viewSize: 35 } }, frame: { x: 120, y: 70, w: 80, h: 60 } }] } }) as never });

  const observation = await driver.readStructure("stage");
  const result = await driver.scrollElement("stage", observation.elements[0]!.ref, "down",undefined,{deliveryMode:"background",semanticOnly:true});
  assert.equal(result.outcome.status, "partial");
  assert.match(result.outcome.summary ?? "", /no position change/);
  const native = nativeFixture(root).calls;
  assert.equal(native.filter((call) => call.op === "invokeWindowElement" && call.action === "scroll").length, 1);
  assert.equal(native.some((call) => call.op === "sendScroll"), false,
    "an accepted semantic request that reports no progress is reconciled, never blindly replayed through wheel input");
  await driver.shutdown();
}));

test("a missing cursor overlay never blocks native click dispatch", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const identity = { handle: "codex", sessionId: "desktop-session" };
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });

  const result = await driver.click("stage", 42, 24, identity);
  assert.equal(result.outcome.status, "unverified");
  assert.equal(nativeFixture(root).calls.filter(call => call.op === "postClickToWindow").length, 1);
  assert.equal(calls.some(call => call.method === "click"), false);
  await driver.shutdown();
}));

test("replace-mode text uses exact UI Automation ValuePattern before physical fallback", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    loadSdk: async () => makeSdk({ testRoot: root, calls, state: { elements: [{ role: "Edit", label: "Search", enabled: true,
      actions: ["set_value"], frame: { x: 120, y: 58, w: 120, h: 30 } }] } }) as never });

  const result = await driver.typeText("stage", "new value", undefined, { mode: "replace", x: 20, y: 10 });
  assert.equal(result.outcome.status, "unverified");
  const invoke = nativeFixture(root).calls.find(call => call.op === "invokeWindowElement") as Record<string, unknown> | undefined;
  assert.equal(invoke?.action, "setValue");
  assert.equal(invoke?.text, "new value");
  assert.equal(nativeFixture(root).calls.some(call => ["bringToForeground", "sendClick", "sendKeyCombo", "sendText"].includes(String(call.op))), false);
  await driver.shutdown();
}));

test("an independently fenced field refuses recreated UIA identity and never uses caret fallback", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const field = { role: "Edit", label: "Title", className: "Edit", automationId: "Title", runtimeId: [42, 1], enabled: true,
    actions: ["set_value"], frame: { x: 120, y: 58, w: 120, h: 30 } };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls,
    state: { elementsComplete: true, elements: [field] } }) as never });
  const observed = await driver.readStructure("stage");
  field.runtimeId = [42, 2];
  await assert.rejects(driver.replaceElement("stage", observed.elements[0]!.ref, "wrong epoch", undefined, { semanticOnly: true }),
    error => error instanceof DesktopInputNotDispatchedError);
  assert.equal(nativeFixture(root).calls.some(call => call.op === "invokeWindowElement"), false);
  const fresh = await driver.readStructure("stage");
  setNativeFixture(root, { responses: {
    invokeWindowElement: { ok: true, semanticAction: { dispatched: false, reason: "provider no longer supports value replacement" } },
    findEditChildWindow: { ok: true, childWindowId: "777" },
    sendTextToWindow: { ok: true, input: { dispatchState: "dispatched" } },
  } });
  await assert.rejects(driver.replaceElement("stage", fresh.elements[0]!.ref, "no fallback", undefined, { semanticOnly: true }),
    error => error instanceof DesktopInputNotDispatchedError);
  assert.equal(nativeFixture(root).calls.some(call => ["bringToForeground", "sendClick", "sendKeyCombo", "sendText", "findEditChildWindow", "sendTextToWindow"].includes(String(call.op))), false);
  await driver.shutdown();
}));

test("verified background append cues the verified appended text range without sampling or capturing again", async () => withRoot(async root => {
  await registerStage(root);
  const updates: Array<{ x: number; y: number; cue?: string }> = [];
  const field = { role: "Edit", label: "Editor", enabled: true, actions: ["read_value", "set_value"],
    accessibleValue: "Prior", frame: { x: 120, y: 58, w: 120, h: 30 }, caret: { x: 135, y: 65 } };
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async (point) => { updates.push(point); return true; }),
    loadSdk: async () => makeSdk({ testRoot: root, calls: [], state: { elementsComplete: true, elements: [field] } }) as never });
  try {
    const identity = { handle: "codex", sessionId: "caret-append" };
    await driver.showAgentCursor("stage", identity);
    const observed = await driver.readStructure("stage", identity, true);
    const result = await driver.appendElement("stage", observed.elements[0]!.ref, "Next", "newline", identity, { deliveryMode: "background" });
    assert.equal(result.outcome.status, "confirmed");
    assert.equal(result.capture, undefined);
    assert.deepEqual(updates.filter(point => point.cue).map(({ x, y, cue }) => ({ x, y, cue })),
      [{ x: 135, y: 65, cue: "edit" }]);
    assert.equal(nativeFixture(root).calls.filter(call => call.appendedText === "Next").length, 1);
    assert.equal(updates.length, 1, "append must not point at the editor center before read-back");
  } finally { await driver.shutdown(); }
}));

test("background app structure skips pixels for a complete tree and captures for a partial tree", async () => withRoot(async root => {
  await registerStage(root);
  const state = { elementsComplete: true, elements: [{ role: "Edit", label: "Editor", enabled: true }] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls: [], state }) as never });
  try {
    const complete = await driver.readStructure("stage", undefined, true);
    assert.equal(complete.status, "complete");
    assert.equal(complete.fallbackCapture, undefined);
    assert.equal(nativeFixture(root).calls.filter(call => call.op === "captureWindow").length, 0);
    state.elementsComplete = false;
    setNativeFixture(root, { state });
    const partial = await driver.readStructure("stage", undefined, true);
    assert.equal(partial.status, "partial");
    assert.ok(partial.fallbackCapture?.dataUrl);
    assert.equal(nativeFixture(root).calls.filter(call => call.op === "captureWindow").length, 1);
  } finally { await driver.shutdown(); }
}));

test("background append refuses a changed document ancestor even when the editor identity matches", async () => withRoot(async root => {
  await registerStage(root);
  const document = { role: "document", label: "Owner document", runtimeId: [42, 1], path: [0] };
  const field = { role: "Edit", label: "Editor", automationId: "editor", runtimeId: [42, 2], path: [0, 0],
    enabled: true, actions: ["set_value"], frame: { x: 120, y: 58, w: 120, h: 30 } };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls: [],
    state: { elementsComplete: true, elements: [document, field] } }) as never });
  try {
    const observed = await driver.readStructure("stage");
    document.runtimeId = [42, 3];
    await assert.rejects(driver.appendElement("stage", observed.elements[1]!.ref, "New line", "newline", undefined,
      { deliveryMode: "background" }), (error: unknown) => error instanceof DesktopInputNotDispatchedError && error.code === "background-unavailable");
    assert.equal(nativeFixture(root).calls.some(call => call.op === "invokeWindowElement"), false);
  } finally { await driver.shutdown(); }
}));

test("background append refuses a replaced document editor even when its window and label match", async () => withRoot(async root => {
  await registerStage(root);
  const field = { role: "Edit", label: "Document", className: "Edit", automationId: "editor", runtimeId: [42, 1], enabled: true,
    actions: ["set_value"], frame: { x: 120, y: 58, w: 120, h: 30 } };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls: [],
    state: { elementsComplete: true, elements: [field] } }) as never });
  try {
    const observation = await driver.readStructure("stage");
    field.runtimeId = [42, 2];
    await assert.rejects(driver.appendElement("stage", observation.elements[0]!.ref, "New line", "newline", undefined,
      { deliveryMode: "background" }), (error: unknown) => error instanceof DesktopInputNotDispatchedError && error.code === "background-unavailable");
    assert.equal(nativeFixture(root).calls.some(call => ["invokeWindowElement", "sendText", "sendTextToWindow", "bringToForeground"].includes(String(call.op))), false);
  } finally { await driver.shutdown(); }
}));

test("popup replace mode resolves the exact enabled UIA edit and sets its value on the popup HWND", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const popupWindows = [
    { pid: 4321, windowId: BigInt(windowId), title: "Editor", appName: "editor.exe", bounds: { x: 100, y: 50, width: 600, height: 400 }, isOnScreen: true },
    { pid: 4321, windowId: BigInt("1234"), title: "Save As", appName: "editor.exe", bounds: { x: 300, y: 200, width: 400, height: 300 }, isOnScreen: true },
  ];
  const popupElements = [{ role: "Edit", label: "File name", className: "Edit", automationId: "FileName", enabled: true,
    actions: ["set_value"], frame: { x: 320, y: 250, width: 220, height: 24 } }];
  setNativeFixture(root, {
    windows: popupWindows,
    responses: { listOwnedPopups: { ok: true, windows: [{ pid: 4321, windowId: "1234" }] } },
    state: { elements: popupElements },
  });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls,
    state: { elements: popupElements }, windows: popupWindows }) as never });

  const observed = await driver.capturePopup("stage");
  assert.equal(observed.controls?.some((control) => control.role === "Edit" && control.label === "File name"), true,
    "the popup screenshot is accompanied by its accessible field labels and coordinates");
  const result = await driver.typeTextPopup("stage", "M9R-demo-smoke.txt", { mode: "replace", x: 70, y: 60,
    expectedRole: "Edit", expectedLabel: "File name", deliveryMode: "owner-preview" });
  assert.equal(result.outcome.status, "unverified", "ValuePattern delivery is not mistaken for a saved-file effect");
  const native = nativeFixture(root).calls;
  const invoke = native.find((call) => call.op === "invokeWindowElement") as Record<string, unknown> | undefined;
  assert.equal(invoke?.windowId, "1234", "the live semantic action is scoped to the owned popup HWND");
  assert.equal(invoke?.action, "setValue");
  assert.equal(invoke?.text, "M9R-demo-smoke.txt");
  assert.equal(native.some((call) => ["sendClick", "sendKeyCombo", "sendText"].includes(String(call.op))), false,
    "the accessible filename field uses UIA ValuePattern without unnecessary physical input");
  await driver.shutdown();
}));

test("generic Save As creates only the requested parent folder and verifies the exact persisted path without pointer input", async () => withRoot(async root => {
  await registerStage(root);
  const target = join(root, "M9R Benchmark", "F1-Run1", "house.png");
  const popup = { pid: 4321, windowId: "1234" };
  const noPopups = { ok: true, windows: [] };
  const elements = [
    { role: "Edit", label: "Nom du fichier", className: "Edit", automationId: "NameField", enabled: true,
      actions: ["set_value"], rect: { x: 320, y: 250, width: 220, height: 24 } },
    { role: "Button", label: "&Save", className: "Button", automationId: "1", enabled: true,
      actions: ["invoke"], rect: { x: 500, y: 550, width: 80, height: 28 } },
  ];
  setNativeFixture(root, {
    windows: [
      { pid: 4321, windowId: BigInt(windowId), title: "Paint", appName: "mspaint.exe", bounds: { x: 100, y: 50, width: 600, height: 400 }, isOnScreen: true },
      { pid: 4321, windowId: BigInt(popup.windowId), title: "Save As", appName: "mspaint.exe", bounds: { x: 300, y: 200, width: 600, height: 400 }, isOnScreen: true },
    ],
    state: { elements, elementsComplete: true, windowBounds: { x: 100, y: 50, width: 600, height: 400 } },
    responseSequences: { listOwnedPopups: [
      { ok: true, windows: [popup] }, { ok: true, windows: [popup] }, { ok: true, windows: [popup] },
      noPopups, noPopups, noPopups,
    ] },
  });
  const base = stageDependencies(root);
  const deps = { ...base, invokeNative: async (request: Record<string, unknown>) => {
    const response = await base.invokeNative!(request);
    if (request.op === "invokeWindowElement" && request.action === "activate" && request.expectedLabel === "&Save") {
      mkdirSync(join(root, "M9R Benchmark", "F1-Run1"), { recursive: true });
      writeFileSync(target, "paint-bytes", { flag: "wx" });
    }
    return response;
  } };
  const driver = createCuaStageDriver({ stage: deps, loadSdk: async () => makeSdk({ testRoot: root, state: nativeFixture(root).state, calls: [] }) as never });
  const result = await driver.saveAs("stage", target, { createParentDirectories: true });
  assert.equal(result.saveAs?.path, target);
  assert.equal(result.saveAs?.directory, join(root, "M9R Benchmark", "F1-Run1"));
  assert.equal(result.saveAs?.fileName, "house.png");
  assert.equal(result.saveAs?.persisted, true, JSON.stringify(result.outcome));
  assert.equal(result.saveAs?.directoryCreated, true);
  assert.equal(readFileSync(target, "utf8"), "paint-bytes");
  const nativeCalls = nativeFixture(root).calls;
  const setValue = nativeCalls.find(call => call.op === "invokeWindowElement" && call.action === "setValue");
  assert.equal(setValue?.text, target, "the model supplies one absolute path; M9R owns exact path resolution");
  assert.equal(nativeCalls.some(call => ["bringToForeground", "sendClick", "sendKeyCombo", "sendText"].includes(String(call.op))), false,
    "the structured Save As operation uses exact UIA targets without moving the owner's cursor or taking focus");
  await driver.shutdown();
}));

// Section 6-5 (T808 call 8). Windows destroys the dialog's HWND the moment Save succeeds, and the native host then answers any
// question about it with exactly this error.
async function saveWithClosingDialog(root: string, after: { writeFile: boolean; dialogCloses: boolean }) {
  await registerStage(root);
  const target = join(root, "m9r-live-test01.txt");
  const dialog = { pid: 4321, windowId: "1234" };
  setNativeFixture(root, {
    windows: [
      { pid: 4321, windowId: BigInt(windowId), title: "Editor", appName: "editor.exe", bounds: { x: 100, y: 50, width: 600, height: 400 }, isOnScreen: true },
      { pid: 4321, windowId: BigInt(dialog.windowId), title: "Save As", appName: "editor.exe", bounds: { x: 300, y: 200, width: 600, height: 400 }, isOnScreen: true },
    ],
    state: { elementsComplete: true, windowBounds: { x: 100, y: 50, width: 600, height: 400 }, elements: [
      { role: "Edit", label: "File name:", className: "Edit", automationId: "FileName", enabled: true, actions: ["set_value"], rect: { x: 320, y: 250, width: 220, height: 24 } },
      { role: "Button", label: "&Save", className: "Button", automationId: "1", enabled: true, actions: ["invoke"], rect: { x: 500, y: 550, width: 80, height: 28 } },
    ] },
  });
  const base = stageDependencies(root);
  let saved = false;
  const driver = createCuaStageDriver({ stage: { ...base, invokeNative: async (request: Record<string, unknown>) => {
    const gone = saved && after.dialogCloses;
    if (gone && String(request.windowId) === dialog.windowId) return { ok: false, error: "window handle is no longer valid" };
    if (request.op === "listOwnedPopups") return { ok: true, windows: gone || String(request.windowId) === dialog.windowId ? [] : [dialog] };
    const response = await base.invokeNative!(request);
    if (request.op === "invokeWindowElement" && request.action === "activate") { saved = true; if (after.writeFile) writeFileSync(target, "saved", { flag: "wx" }); }
    return response;
  } } as never });
  try { return await driver.saveAs("stage", target); } finally { await driver.shutdown(); }
}

test("Section 6-5: Save As whose dialog window is destroyed by the save is confirmed from the app window and the file, not an uncertain error", async () => withRoot(async root => {
  const result = await saveWithClosingDialog(root, { writeFile: true, dialogCloses: true });
  assert.equal(result.saveAs?.persisted, true, JSON.stringify(result.outcome));
  assert.equal(result.outcome.status, "confirmed");
  assert.equal(result.captureScope, "app", "the evidence is the parent app window, not the closed dialog");
}));

test("Section 6-5: a closed dialog alone never counts as saved, and a file alone never counts while the dialog is still open", async () => {
  await withRoot(async root => {
    const missing = await saveWithClosingDialog(root, { writeFile: false, dialogCloses: true });
    assert.equal(missing.saveAs?.persisted, false); assert.equal(missing.outcome.status, "partial");
  });
  await withRoot(async root => {
    const open = await saveWithClosingDialog(root, { writeFile: true, dialogCloses: false });
    assert.equal(open.saveAs?.persisted, false, JSON.stringify(open.outcome)); assert.equal(open.outcome.status, "partial");
  });
});

test("generic Save As reports the path the file actually landed at when the app silently appends an extension", async () => withRoot(async root => {
  // Notepad's common "Save as type: Text Documents (*.txt)" dialog silently appends ".txt" to an
  // extensionless requested filename, so the file that lands on disk differs from the exact path
  // requested. Before this fix, the result always reported the originally requested (nonexistent)
  // path regardless of which file actually existed on disk.
  await registerStage(root);
  const requested = join(root, "notes", "house");
  const actual = join(root, "notes", "house.txt");
  const popup = { pid: 4321, windowId: "1234" };
  const noPopups = { ok: true, windows: [] };
  const elements = [
    { role: "Edit", label: "File name:", className: "Edit", automationId: "NameField", enabled: true,
      actions: ["set_value"], rect: { x: 320, y: 250, width: 220, height: 24 } },
    { role: "Button", label: "&Save", className: "Button", automationId: "1", enabled: true,
      actions: ["invoke"], rect: { x: 500, y: 550, width: 80, height: 28 } },
  ];
  setNativeFixture(root, {
    windows: [
      { pid: 4321, windowId: BigInt(windowId), title: "Notepad", appName: "notepad.exe", bounds: { x: 100, y: 50, width: 600, height: 400 }, isOnScreen: true },
      { pid: 4321, windowId: BigInt(popup.windowId), title: "Save As", appName: "notepad.exe", bounds: { x: 300, y: 200, width: 600, height: 400 }, isOnScreen: true },
    ],
    state: { elements, elementsComplete: true, windowBounds: { x: 100, y: 50, width: 600, height: 400 } },
    responseSequences: { listOwnedPopups: [
      { ok: true, windows: [popup] }, { ok: true, windows: [popup] }, { ok: true, windows: [popup] },
      noPopups, noPopups, noPopups,
    ] },
  });
  const base = stageDependencies(root);
  const deps = { ...base, invokeNative: async (request: Record<string, unknown>) => {
    const response = await base.invokeNative!(request);
    if (request.op === "invokeWindowElement" && request.action === "activate" && request.expectedLabel === "&Save") {
      mkdirSync(join(root, "notes"), { recursive: true });
      writeFileSync(actual, "typed-notes", { flag: "wx" });
    }
    return response;
  } };
  const driver = createCuaStageDriver({ stage: deps, loadSdk: async () => makeSdk({ testRoot: root, state: nativeFixture(root).state, calls: [] }) as never });
  const result = await driver.saveAs("stage", requested, { createParentDirectories: true });
  assert.equal(result.saveAs?.persisted, true, JSON.stringify(result.outcome));
  assert.equal(result.saveAs?.path, actual, "must report the path the file actually landed at, not the requested extensionless path");
  assert.equal(result.saveAs?.fileName, "house.txt");
  assert.equal(readFileSync(actual, "utf8"), "typed-notes");
  await driver.shutdown();
}));

test("generic Save As does not activate Save when the filename field fails exact value readback", async () => withRoot(async root => {
  await registerStage(root);
  const target = join(root, "folder", "requested.txt");
  const popup = { pid: 4321, windowId: "1234" };
  setNativeFixture(root, {
    windows: [
      { pid: 4321, windowId: BigInt(windowId), title: "Editor", appName: "editor.exe", bounds: { x: 100, y: 50, width: 600, height: 400 }, isOnScreen: true },
      { pid: 4321, windowId: BigInt(popup.windowId), title: "Save As", appName: "editor.exe", bounds: { x: 300, y: 200, width: 600, height: 400 }, isOnScreen: true },
    ],
    state: { elements: [
      { role: "Edit", label: "File name:", className: "Edit", automationId: "FileName", enabled: true, actions: ["set_value"] },
      { role: "Button", label: "&Save", className: "Button", automationId: "1", enabled: true, actions: ["invoke"] },
    ], elementsComplete: true, valueConfirmed: false, windowBounds: { x: 100, y: 50, width: 600, height: 400 } },
    responses: { listOwnedPopups: { ok: true, windows: [popup] } },
  });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, state: nativeFixture(root).state, calls: [] }) as never });
  const result = await driver.saveAs("stage", target, { createParentDirectories: true });
  assert.equal(result.saveAs?.persisted, false);
  assert.match(result.outcome.summary ?? "", /did not confirm the exact requested path/);
  assert.equal(nativeFixture(root).calls.some(call => call.op === "invokeWindowElement" && call.action === "activate"), false,
    "Save is never pressed when the live filename field did not confirm the requested absolute path");
  assert.equal(existsSync(target), false);
  await driver.shutdown();
}));

test("generic Save As preserves an existing exact destination unless replacement was authorized", async () => withRoot(async root => {
  await registerStage(root);
  const target = join(root, "existing.txt");
  writeFileSync(target, "keep-existing", { flag: "wx" });
  const popup = { pid: 4321, windowId: "1234" };
  const elements = [
    { role: "Edit", label: "File name", className: "Edit", automationId: "FileName", enabled: true, actions: ["set_value"] },
    { role: "Button", label: "Save", className: "Button", automationId: "1", enabled: true, actions: ["invoke"] },
  ];
  setNativeFixture(root, {
    windows: [
      { pid: 4321, windowId: BigInt(windowId), title: "Editor", appName: "editor.exe", bounds: { x: 100, y: 50, width: 600, height: 400 }, isOnScreen: true },
      { pid: 4321, windowId: BigInt(popup.windowId), title: "Save As", appName: "editor.exe", bounds: { x: 300, y: 200, width: 600, height: 400 }, isOnScreen: true },
    ],
    state: { elements, elementsComplete: true, windowBounds: { x: 100, y: 50, width: 600, height: 400 } },
    responses: { listOwnedPopups: { ok: true, windows: [popup] } },
  });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, state: nativeFixture(root).state, calls: [] }) as never });
  const result = await driver.saveAs("stage", target);
  assert.equal(result.saveAs?.persisted, false);
  assert.match(result.outcome.summary ?? "", /preserved because replacement was not authorized/);
  assert.equal(readFileSync(target, "utf8"), "keep-existing");
  assert.equal(nativeFixture(root).calls.some(call => call.op === "invokeWindowElement"), false,
    "no file-dialog value or button is touched before explicit overwrite authorization");
  await driver.shutdown();
}));

test("P1-09: saveAs finds a Confirm Save As prompt owned by the Save As dialog itself, not just the app window", async () => withRoot(async root => {
  await registerStage(root);
  const target = join(root, "existing.txt");
  writeFileSync(target, "old-bytes", { flag: "wx" });
  const popup = { pid: 4321, windowId: "1234" };
  const confirm = { pid: 4321, windowId: "5678" };
  const dialogElements = [
    { role: "Edit", label: "File name", className: "Edit", automationId: "FileName", enabled: true, actions: ["set_value"] },
    { role: "Button", label: "Save", className: "Button", automationId: "1", enabled: true, actions: ["invoke"] },
  ];
  const confirmElements = [
    { role: "Text", label: "existing.txt already exists. Do you want to replace it?", className: "Static", automationId: "", enabled: true },
    { role: "Button", label: "Yes", className: "Button", automationId: "6", enabled: true, actions: ["invoke"] },
    { role: "Button", label: "No", className: "Button", automationId: "7", enabled: true, actions: ["invoke"] },
  ];
  let confirmed = false;
  setNativeFixture(root, {
    windows: [
      { pid: 4321, windowId: BigInt(windowId), title: "Editor", appName: "editor.exe", bounds: { x: 100, y: 50, width: 600, height: 400 }, isOnScreen: true },
      { pid: 4321, windowId: BigInt(popup.windowId), title: "Save As", appName: "editor.exe", bounds: { x: 300, y: 200, width: 600, height: 400 }, isOnScreen: true },
      { pid: 4321, windowId: BigInt(confirm.windowId), title: "Confirm Save As", appName: "editor.exe", bounds: { x: 350, y: 250, width: 300, height: 150 }, isOnScreen: true },
    ],
    state: { elements: dialogElements, elementsComplete: true, windowBounds: { x: 100, y: 50, width: 600, height: 400 } },
  });
  const base = stageDependencies(root);
  const deps = { ...base, invokeNative: async (request: Record<string, unknown>) => {
    // "Confirm Save As" is owned by the Save As popup ("1234"), never by the
    // app's own main window -- a non-transitive owner-chain walk would never
    // discover it at all.
    if (request.op === "listOwnedPopups") {
      if (String(request.windowId) === popup.windowId) return { ok: true, windows: confirmed ? [] : [confirm] } as never;
      if (String(request.windowId) === confirm.windowId) return { ok: true, windows: [] } as never;
      return { ok: true, windows: confirmed ? [] : [popup] } as never;
    }
    if (request.op === "inspectWindowStructure" && String(request.windowId) === confirm.windowId) {
      return { ok: true, windowStructure: { scope: "window", windowId: confirm.windowId, rooted: false, status: "complete", truncated: false,
        elements: confirmElements.map((element, index) => ({ ref: `window-ui-element-confirm-${index}`, path: [index], depth: 0,
          role: element.role, label: element.label, className: element.className, automationId: element.automationId,
          enabled: element.enabled, focused: false, rect: { x: 0, y: 0, width: 80, height: 20 },
          actions: { invoke: element.actions?.includes("invoke") ?? false, select: false, toggle: false, legacy: false,
            setValue: element.actions?.includes("set_value") ?? false } })) } } as never;
    }
    if (request.op === "invokeWindowElement" && String(request.windowId) === confirm.windowId
      && request.action === "activate" && request.expectedLabel === "Yes") {
      confirmed = true;
      writeFileSync(target, "new-bytes");
      return { ok: true, semanticAction: { dispatched: true } } as never;
    }
    return base.invokeNative!(request);
  } };
  const driver = createCuaStageDriver({ stage: deps, loadSdk: async () => makeSdk({ testRoot: root, state: nativeFixture(root).state, calls: [] }) as never });
  const result = await driver.saveAs("stage", target, { replaceExisting: true });
  assert.equal(confirmed, true, "the Yes button on the dialog-owned Confirm Save As prompt was found and activated");
  assert.equal(result.saveAs?.persisted, true, JSON.stringify(result.outcome));
  assert.equal(readFileSync(target, "utf8"), "new-bytes");
  await driver.shutdown();
}));

test("popup caret insertion sends native text to the selected popup window", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  setNativeFixture(root, {
    windows: [
      { pid: 4321, windowId: BigInt(windowId), title: "Editor", appName: "editor.exe", bounds: { x: 100, y: 50, width: 600, height: 400 }, isOnScreen: true },
      { pid: 4321, windowId: BigInt("1234"), title: "Save As", appName: "editor.exe", bounds: { x: 300, y: 200, width: 400, height: 300 }, isOnScreen: true },
    ],
    foregroundWindow: { pid: 4321, windowId: "1234", title: "Save As", className: "Dialog", visible: true, minimized: false },
    responses: { listOwnedPopups: { ok: true, windows: [{ pid: 4321, windowId: "1234" }] } },
  });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });

  const result = await driver.typeTextPopup("stage", "M9R-demo-smoke.txt", { mode: "insert", deliveryMode: "owner-preview" });
  assert.equal(result.outcome.foregroundConfirmed, true);
  assert.ok(nativeFixture(root).calls.some((call) => call.op === "sendText" && call.windowId === "1234"),
    "native text input carries the exact popup PID/HWND rather than the parent app identity");
  assert.equal(nativeFixture(root).calls.some((call) => call.op === "sendText" && call.windowId === windowId), false);
  await driver.shutdown();
}));

test("popup replacement reports a typed pre-dispatch refusal when its live UIA tree cannot be read", async () => withRoot(async root => {
  await registerStage(root);
  const popupWindows = [
    { pid: 4321, windowId: BigInt(windowId), title: "Editor", appName: "editor.exe", bounds: { x: 100, y: 50, width: 600, height: 400 }, isOnScreen: true },
    { pid: 4321, windowId: BigInt("1234"), title: "Save As", appName: "editor.exe", bounds: { x: 300, y: 200, width: 400, height: 300 }, isOnScreen: true },
  ];
  setNativeFixture(root, {
    windows: popupWindows,
    calls: [],
    responses: {
      listOwnedPopups: { ok: true, windows: [{ pid: 4321, windowId: "1234" }] },
      inspectWindowStructure: { ok: false, error: "Tree unavailable" },
    },
  });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, windows: popupWindows, calls: [] }) as never });

  await assert.rejects(() => driver.typeTextPopup("stage", "M9R-demo-smoke.txt", { mode: "replace", x: 70, y: 60 }),
    error => error instanceof DesktopInputNotDispatchedError && /no input was sent/i.test(error.message));
  assert.equal(nativeFixture(root).calls.some((call) => ["invokeWindowElement", "sendClick", "sendKeyCombo", "sendText"].includes(String(call.op))), false,
    "tree-read failure is reported before any semantic or physical input");
  await driver.shutdown();
}));

test("popup Enter that closes Save As keeps its dispatched receipt and refreshes the parent app", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  const popupList = { ok: true, windows: [{ pid: 4321, windowId: "1234" }] };
  const noPopups = { ok: true, windows: [] };
  setNativeFixture(root, {
    windows: [
      { pid: 4321, windowId: BigInt(windowId), title: "Editor", appName: "editor.exe", bounds: { x: 100, y: 50, width: 600, height: 400 }, isOnScreen: true },
      { pid: 4321, windowId: BigInt("1234"), title: "Save As", appName: "editor.exe", bounds: { x: 300, y: 200, width: 400, height: 300 }, isOnScreen: true },
    ],
    foregroundWindow: { pid: 4321, windowId: "1234", title: "Save As", className: "Dialog", visible: true, minimized: false },
    responseSequences: { listOwnedPopups: [popupList, popupList, noPopups, noPopups] },
  });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });

  const result = await driver.pressKeyPopup("stage", "Enter", { deliveryMode: "owner-preview" });
  assert.equal(result.outcome.status, "unverified");
  assert.match(result.outcome.summary ?? "", /parent app and its current owned popups were recaptured/);
  assert.equal(nativeFixture(root).calls.filter((call) => call.op === "sendKeyCombo" && call.windowId === "1234").length, 1,
    "Enter is dispatched once to the modal");
  assert.equal(result.capture.ownedPopups?.length, 0, "the returned refreshed parent capture reflects the closed modal");
  assert.equal(result.capture.width, 600, "the fallback evidence is the parent app capture, not a false popup capture");
  await driver.shutdown();
}));

test("multiple owned popups resolve by foreground identity, not enumeration order", async () => withRoot(async root => {
  await registerStage(root);
  const calls: Array<{ method: string; value?: unknown }> = [];
  setNativeFixture(root, {
    windows: [
      { pid: 4321, windowId: BigInt(windowId), title: "Editor", appName: "editor.exe", bounds: { x: 100, y: 50, width: 600, height: 400 }, isOnScreen: true },
      { pid: 4321, windowId: BigInt("1234"), title: "Save As", appName: "editor.exe", bounds: { x: 300, y: 200, width: 400, height: 300 }, isOnScreen: true },
      { pid: 4321, windowId: BigInt("5678"), title: "Replace?", appName: "editor.exe", bounds: { x: 330, y: 220, width: 300, height: 180 }, isOnScreen: true },
    ],
    foregroundWindow: { pid: 4321, windowId: "5678", title: "Replace?", className: "Dialog", visible: true, minimized: false },
    responses: { listOwnedPopups: { ok: true, windows: [{ pid: 4321, windowId: "1234" }, { pid: 4321, windowId: "5678" }] } },
  });
  const driver = createCuaStageDriver({ stage: stageDependencies(root), loadSdk: async () => makeSdk({ testRoot: root, calls }) as never });

  await driver.capturePopup("stage");
  assert.ok(nativeFixture(root).calls.some((call) => call.op === "captureWindow" && call.windowId === "5678"),
    "the active conflict prompt is selected using the OS foreground identity");
  assert.equal(nativeFixture(root).calls.some((call) => call.op === "captureWindow" && call.windowId === "1234"), false,
    "an arbitrary list-order popup is never captured as the target");
  await driver.shutdown();
}));

test("popup input refuses a replacement dialog with identical coordinates", async () => withRoot(async root => {
  await registerStage(root);
  const bounds = { x: 300, y: 200, width: 400, height: 300 };
  const windows = [
    { pid: 4321, windowId: BigInt(windowId), title: "Editor", appName: "editor.exe", bounds, isOnScreen: true },
    { pid: 4321, windowId: BigInt(1234), title: "Save As", appName: "editor.exe", bounds, isOnScreen: true },
    { pid: 4321, windowId: BigInt(5678), title: "Replace?", appName: "editor.exe", bounds, isOnScreen: true },
  ];
  const fixture = nativeFixture(root);
  fixture.windows = windows;
  fixture.responses = { listOwnedPopups: { ok: true, windows: [{ pid: 4321, windowId: "1234" }] } };
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  const app = await driver.capture("stage");
  const visualFrameId = app.ownedPopups?.[0]?.captureId;
  assert.ok(visualFrameId);
  fixture.responses.listOwnedPopups = { ok: true, windows: [{ pid: 4321, windowId: "5678" }] };
  await assert.rejects(driver.clickPopup("stage", 40, 50, { visualFrameId }), /observed owned popup changed/);
  await assert.rejects(driver.pressKeyPopup("stage", "Enter", { visualFrameId }), /observed owned popup changed/);
  assert.equal(fixture.calls.some((call) => ["sendKeyCombo", "postClickToWindow", "sendClick", "bringToForeground"].includes(String(call.op))), false);
  await driver.shutdown();
}));

test("a fixed browser HWND refuses point and key input after selection changes to a same-title tab", async () => withRoot(async root => {
  await registerStage(root);
  const fixture = nativeFixture(root);
  const first = { role: "tab item", label: "Same title", selected: true, runtimeId: [42, 1] };
  const other = { ...first, selected: false, runtimeId: [42, 2] };
  fixture.state = { elementsComplete: true, elements: [first, other] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), isBrowserWindow: () => true });
  const observed = await driver.capture("stage");
  assert.ok(observed.captureId);
  first.selected = false;
  other.selected = true;
  await assert.rejects(driver.click("stage", 42, 24, undefined, { visualFrameId: observed.captureId }), /selected browser tab changed/);
  assert.equal(fixture.calls.some((call) => ["postClickToWindow", "sendClick", "bringToForeground"].includes(String(call.op))), false);
  const refreshed = await driver.capture("stage");
  first.selected = true;
  other.selected = false;
  await assert.rejects(driver.pressKey("stage", "Enter"), /selected browser tab changed/);
  assert.equal(fixture.calls.some((call) => ["sendKeyCombo", "bringToForeground"].includes(String(call.op))), false);
  assert.notEqual(refreshed.captureId, observed.captureId);
  const valid = await driver.capture("stage");
  await driver.click("stage", 42, 24, undefined, { visualFrameId: valid.captureId });
  assert.equal(fixture.calls.filter((call) => call.op === "postClickToWindow").length, 1);
  const tabChecks = fixture.calls.filter((call) => call.op === "inspectWindowStructure" && call.maxElements === 1);
  assert.ok(tabChecks.length >= 3, "browser dispatch and capture revalidate the selected tab through bounded rooted reads");
  assert.ok(tabChecks.every((call) => {
    const root = call.root as { path?: number[]; runtimeId?: number[] } | undefined;
    const validIdentity = (JSON.stringify(root?.path) === "[0]" && JSON.stringify(root?.runtimeId) === "[42,1]")
      || (JSON.stringify(root?.path) === "[1]" && JSON.stringify(root?.runtimeId) === "[42,2]");
    return call.maxDepth === 0 && call.identityOnly === true && validIdentity;
  }),
  "tab identity checks must inspect only the observed tab item, not traverse the full Chrome tree");
  assert.equal(fixture.calls.some((call) => call.op === "inspectWindowStructure" && call.maxElements === 512), false,
    "browser tab safety checks must not issue the old 512-element whole-window traversal");
  await driver.shutdown();
}));

// Section 6-4B: T806 spent 68 s on 36 Chrome tree reads. A whole-window walk costs 4-9 s there; one control costs ~0.15 s.
const wholeTreeReads = (calls: Array<Record<string, unknown>>) => calls.filter((call) => call.op === "inspectWindowStructure" && !call.root);

test("Cut 3 browser observation caps the viewport read and pairs it with one frame",async()=>withRoot(root=>
  browserWithTruncatedReads(root,async({driver,fixture})=>{
    const result=await driver.readStructure("stage",undefined,true);
    const reads=wholeTreeReads(fixture.calls);
    assert.equal(reads.length,1);
    assert.equal(reads[0].viewportOnly,true);
    assert.ok(Number(reads[0].maxElements)<=160 && Number(reads[0].maxDurationMs)<=550);
    assert.ok(result.fallbackCapture?.dataUrl);
    assert.equal(fixture.calls.filter(c=>c.op==="captureWindow").length,1);
  })));

test("12 launch checks foreground identity in one native exchange and rejects a mismatched confirmation",async()=>withRoot(async root=>{
  await registerStage(root);
  const stage=stageDependencies(root),invoke=stage.invokeNative!;
  let mismatch=false;
  const waits:unknown[]=[];
  const driver=createCuaStageDriver({stage:{...stage,invokeNative:async request=>{
    if(request.op==="bringToForeground"){
      waits.push(request.verifyMs);
      return {ok:true,foregroundWindow:{pid:Number(request.pid),windowId:mismatch?"999999":String(request.windowId)}};
    }
    if(request.op==="foregroundWindow")assert.fail("duplicate verification round trip");
    return invoke(request);
  }}});
  try{
    await driver.focusWindow("stage",undefined,{captureAfter:false});
    mismatch=true;
    await assert.rejects(driver.focusWindow("stage",undefined,{captureAfter:false}));
    assert.deepEqual(waits,[120,120,400]);
  }finally{await driver.shutdown();}
}));

test("Cut 3 transient activation loss retries focus once before input",async()=>withRoot(async root=>{
  await registerStage(root);
  const stage=stageDependencies(root),invoke=stage.invokeNative!;
  let attempts=0;
  const driver=createCuaStageDriver({stage:{...stage,invokeNative:async request=>{
    if(request.op==="foregroundWindow" && ++attempts===1)return {ok:false,error:"Windows did not confirm the selected application as the foreground window"};
    return invoke(request);
  }}});
  try{
    await driver.focusWindow("stage",undefined,{captureAfter:false});
    assert.equal(attempts,2);
    assert.equal(nativeFixture(root).calls.filter(c=>c.op==="sendClick").length,0);
  }finally{await driver.shutdown();}
}));

test("Section 6-5: presenting a window for launch does no tree walk or screenshot, so launch then observe is one full walk of the live window", async () => withRoot(async root => {
  await registerStage(root);
  const fixture = nativeFixture(root);
  const item = { role: "button", label: "Inbox", actions: ["invoke"], runtimeId: [42, 3], path: [0], depth: 1 };
  fixture.state = { elementsComplete: true, elements: [item] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  const presented = await driver.focusWindow("stage", undefined, { captureAfter: false });
  assert.equal(presented.capture, undefined);
  assert.equal(fixture.calls.filter((call) => call.op === "bringToForeground").length, 1, "the window is still brought forward and confirmed");
  assert.equal(wholeTreeReads(fixture.calls).length, 0);
  assert.equal(fixture.calls.filter((call) => call.op === "captureWindow").length, 0);
  item.label = "Inbox (1)";
  assert.deepEqual((await driver.readStructure("stage", undefined, true)).elements.map((element) => element.label), ["Inbox (1)"],
    "nothing read at launch can be served later: a change right after launch is seen at once");
  assert.equal(wholeTreeReads(fixture.calls).length, 1);
  assert.ok((await driver.focusWindow("stage")).capture, "an explicit focus action still returns its evidence");
  await driver.shutdown();
}));

test("Unified partial UIA click avoids automatic pixels and bounds the delta",async()=>withRoot(async root=>{
 await registerStage(root);
 const f=nativeFixture(root);
 f.responses={listOwnedPopups:{ok:true,windows:[]}};
 f.state={elementsComplete:true,elements:[{role:"button",label:"Archive",actions:["invoke"],runtimeId:[42,3],path:[0],depth:1}]};
 const driver=createCuaStageDriver({stage:stageDependencies(root)});
 try{
  const ref=(await driver.readStructure("stage",undefined,true)).elements[0]!.ref;
  f.calls.length=0;f.state.elementsComplete=false;
  await driver.clickElement("stage",ref,undefined,{deliveryMode:"owner-preview",captureOnSuccess:false});
  assert.equal(f.calls.filter(c=>c.op==="captureWindow").length,0);
  assert.ok(wholeTreeReads(f.calls).every(c=>Number(c.maxElements)<=64));
 }finally{await driver.shutdown();}
}));

test("Chrome unlabeled thumbnail passes approval lookup and click, drift has typed refusals", async () => withRoot(async root => {
  await registerStage(root);
  const f=nativeFixture(root);
  const button={role:"group",label:"",enabled:true,actions:["invoke"],runtimeId:[42,3],path:[2],depth:1};
  const elements=[{role:"tab item",label:"YouTube",selected:true,runtimeId:[42,1],path:[0],depth:1},
    {role:"document",label:"Videos",runtimeId:[42,2],path:[1],depth:1},button];
  f.state={elementsComplete:true,elements};
  const driver=createCuaStageDriver({stage:stageDependencies(root),isBrowserWindow:()=>true});
  try{
    const item=(await driver.readStructure("stage",undefined,true)).elements.find(e=>e.role==="group")!;
    assert.ok(await driver.describeElementTarget("stage",item.ref,item));
    let ref=item.ref;
    const click=()=>driver.clickElement("stage",ref,undefined,{expectedRole:item.role,expectedLabel:item.label});
    const result=await click();assert.ok("capture" in result);
    ref=result.capture.structure!.elements.find(e=>e.role==="group")!.ref;
    button.enabled=false;
    await assert.rejects(click,{code:"control-disabled"});
    elements.pop();
    await assert.rejects(click,{code:"control-missing"});
    assert.equal(f.calls.filter(c=>c.op==="postClickToWindow").length,1);
  }finally{await driver.shutdown();}
}));

test("Section 6-5: an owner-preview element click on a page with a complete tree takes no screenshot and one bounded post-action walk", async () => withRoot(async root => {
  await registerStage(root);
  const fixture = nativeFixture(root);
  fixture.responses = { listOwnedPopups: { ok: true, windows: [] } };
  fixture.state = { elementsComplete: true, elements: [{ role: "tab item", label: "Mail", selected: true, runtimeId: [42, 1], path: [0], depth: 1 },
    { role: "button", label: "Archive", actions: ["invoke"], runtimeId: [42, 3], path: [1], depth: 1 }] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), isBrowserWindow: () => true });
  const ref = (await driver.readStructure("stage", undefined, true)).elements.find((element) => element.label === "Archive")!.ref;
  fixture.calls.length = 0;
  const proof = await driver.clickElement("stage", ref, undefined, { expectedRole: "button", expectedLabel: "Archive", deliveryMode: "owner-preview" });
  assert.equal(fixture.calls.filter((call) => call.op === "captureWindow").length, 0, "m9r_stage_action never asked for pixels");
  assert.equal(wholeTreeReads(fixture.calls).length, 1);
  assert.equal(wholeTreeReads(fixture.calls)[0]!.maxElements, 64, "and that one walk is the bounded post-action read");
  assert.ok("capture" in proof);
  assert.equal(proof.capture.structure?.status, "complete");
  await driver.clickElement("stage", proof.capture.structure!.elements.find(e=>e.label==="Archive")!.ref, undefined, { deliveryMode: "owner-preview", captureOnSuccess: true });
  assert.equal(fixture.calls.filter((call) => call.op === "captureWindow").length, 1, "an explicit request still gets them");
  await driver.shutdown();
}));

test("an element action on an observed browser page re-reads only that control, its document and its tab before input", async () => withRoot(async root => {
  await registerStage(root);
  const fixture = nativeFixture(root);
  const tab = { role: "tab item", label: "Mail", selected: true, runtimeId: [42, 1], path: [0], depth: 1 };
  const page = { role: "document", label: "Mail", runtimeId: [42, 2], path: [1], depth: 1 };
  const send = { role: "button", label: "Archive", actions: ["invoke"], runtimeId: [42, 3], path: [2], depth: 1 };
  fixture.state = { elementsComplete: true, elements: [tab, page, send] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), isBrowserWindow: () => true });
  const seen = await driver.readStructure("stage");
  const ref = seen.elements.find((element) => element.label === "Archive")!.ref;
  fixture.calls.length = 0;
  await driver.clickElement("stage", ref, undefined, { expectedRole: "button", expectedLabel: "Archive", captureOnSuccess: false });
  const sent = fixture.calls.findIndex((call) => call.op === "invokeWindowElement");
  assert.ok(sent > 0, "the click was dispatched");
  assert.equal(wholeTreeReads(fixture.calls.slice(0, sent)).length, 0, "no whole-window walk before input");
  assert.ok(wholeTreeReads(fixture.calls.slice(sent)).length <= 1, "one whole-window walk after input");
  await driver.shutdown();
}));

test("a bounded control read never accepts a replaced control, a disabled control, or another selected tab", async () => withRoot(async root => {
  await registerStage(root);
  const fixture = nativeFixture(root);
  const tab = { role: "tab item", label: "Mail", selected: true, runtimeId: [42, 1], path: [0], depth: 1 };
  const other = { role: "tab item", label: "Mail", selected: false, runtimeId: [42, 9], path: [1], depth: 1 };
  const send: Record<string, unknown> = { role: "button", label: "Archive", actions: ["invoke"], runtimeId: [42, 3], path: [2], depth: 1 };
  fixture.state = { elementsComplete: true, elements: [tab, other, send] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), isBrowserWindow: () => true });
  const options = { expectedRole: "button", expectedLabel: "Archive", captureOnSuccess: false };
  const observe = async () => (await driver.readStructure("stage")).elements.find((element) => element.label === "Archive")!.ref;
  let ref = await observe();
  send.runtimeId = [42, 4];
  await assert.rejects(driver.clickElement("stage", ref, undefined, options), /no click was sent/, "same place and name, different control");
  ref = await observe();
  send.enabled = false;
  await assert.rejects(driver.clickElement("stage", ref, undefined, options), /no click was sent/, "disabled since it was seen");
  send.enabled = true;
  ref = await observe();
  tab.selected = false; other.selected = true;
  await assert.rejects(driver.clickElement("stage", ref, undefined, options), /no click was sent/, "another tab is selected");
  assert.equal(fixture.calls.some((call) => call.op === "invokeWindowElement"), false);
  await driver.shutdown();
}));

test("13C browser popup inspection starts before parent pixel capture settles",async()=>withRoot(async root=>{
  await registerStage(root);
  const stage=stageDependencies(root),invoke=stage.invokeNative!;
  let settled=false,overlap=false;
  stage.invokeNative=async request=>{
    if(request.op==="listOwnedPopups")overlap=!settled;
    const result=await invoke(request);
    if(request.op==="captureWindow"){await new Promise<void>(resolve=>setImmediate(resolve));settled=true;}
    return result;
  };
  const driver=createCuaStageDriver({stage,isBrowserWindow:()=>true});
  try{
    assert.ok((await driver.readStructure("stage",undefined,true)).fallbackCapture?.dataUrl);
    assert.ok(settled && overlap);
  }finally{await driver.shutdown();}
}));

test("T1124 complete browser toolbar with sparse document children needs paired pixels",async()=>withRoot(async root=>{
  await registerStage(root);
  const fixture=nativeFixture(root);
  const row=(role:string,label:string,path:number[])=>({role,label,path,depth:path.length,runtimeId:[42,...path],frame:{x:120,y:70,w:100,h:30},actions:["invoke"]});
  const elements=[{...row("tab item","YouTube",[1]),selected:true},...["Back","Forward","Reload","Bookmark","Extensions","Profile"].map((s,i)=>row("Button",s,[2,i])),
    row("Document","YouTube",[3]),row("Edit","Search",[3,0])];
  fixture.state={elementsComplete:true,elements};
  const driver=createCuaStageDriver({stage:stageDependencies(root),isBrowserWindow:()=>true});
  try{
    const seen=await driver.readStructure("stage",undefined,true);
    assert.ok(seen.fallbackCapture?.dataUrl);
    assert.equal(wholeTreeReads(fixture.calls).length,1);
    elements.push(...Array.from({length:8},(_,i)=>row("Hyperlink","Card "+i,[3,i+1])));
    assert.ok((await driver.readStructure("stage",undefined,true)).fallbackCapture?.dataUrl);
    assert.equal(wholeTreeReads(fixture.calls).length,2);
  }finally{await driver.shutdown();}
}));

test("an incomplete browser tree is paired with one screenshot instead of being walked a second time", async () => withRoot(async root => {
  await registerStage(root);
  const fixture = nativeFixture(root);
  fixture.state = { elementsComplete: false, elements: [{ role: "tab item", label: "Mail", selected: true, runtimeId: [42, 1], path: [0], depth: 1 }] };
  const driver = createCuaStageDriver({ stage: stageDependencies(root), isBrowserWindow: () => true });
  const seen = await driver.readStructure("stage", undefined, true);
  assert.equal(seen.status, "partial");
  assert.ok(seen.fallbackCapture?.dataUrl);
  assert.equal(wholeTreeReads(fixture.calls).length, 1);
  await driver.shutdown();
}));

test("Section 6-5B: every approved key press brings its window forward first, and sends nothing when Windows will not give it the foreground", async () => withRoot(async root => {
  await registerStage(root);
  const fixture = nativeFixture(root);
  const physical = () => fixture.calls.map((call) => String(call.op)).filter((op) => ["bringToForeground", "sendKeyCombo"].includes(op));
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  const preview = { confirmFocusForeground: true, deliveryMode: "owner-preview" as const };
  setNativeFixture(root, { responses: { listOwnedPopups: { ok: true, windows: [] } } });
  await driver.pressKeys("stage", [["Ctrl", "A"], ["1"]], undefined, preview);
  await driver.pressKey("stage", "Tab", undefined, preview);
  assert.deepEqual(physical(), Array(3).fill(["bringToForeground", "sendKeyCombo"]).flat());
  fixture.calls.length = 0;
  setNativeFixture(root, { responses: { listOwnedPopups: { ok: true, windows: [] }, bringToForeground: { ok: false, error: "Windows declined to raise the target window to the foreground" } } });
  await assert.rejects(driver.pressKeys("stage", [["1"]], undefined, preview),
    (error) => error instanceof DesktopInputNotDispatchedError && error.code === "foreground-lease");
  assert.deepEqual(physical(), ["bringToForeground"]);
  await driver.shutdown();
}));

test("a key sequence stops the moment the app opens a dialog, and never re-sends keys that already landed", async () => withRoot(async root => {
  await registerStage(root);
  const fixture = nativeFixture(root);
  const clear = { ok: true, windows: [] };
  const sequence = async (popups: unknown[]) => {
    fixture.calls.length = 0;
    setNativeFixture(root, { responses: { listOwnedPopups: clear }, responseSequences: { listOwnedPopups: popups } as never });
    const driver = createCuaStageDriver({ stage: stageDependencies(root) });
    try { return await driver.pressKeys("stage", [["Ctrl", "A"], ["Delete"], ["Tab"]], undefined, { confirmFocusForeground: true }); }
    finally { await driver.shutdown(); }
  };
  const sent = () => fixture.calls.filter((call) => call.op === "sendKeyCombo").map((call) => (call as unknown as { keys: string[] }).keys);
  const whole = await sequence([clear, clear, clear]);
  assert.equal(whole.completed, 3); assert.equal(whole.stopped, undefined);
  assert.deepEqual(sent(), [["Ctrl", "A"], ["Delete"], ["Tab"]]);
  const dialog = await sequence([clear, { ok: true, windows: [{ pid: 4321, windowId: "1234" }] }]);
  assert.equal(dialog.completed, 1); assert.match(dialog.stopped!, /dialogs changed/);
  assert.deepEqual(sent(), [["Ctrl", "A"]]);
  const unreadable = await sequence([clear, { ok: false, error: "enumeration failed" }]);
  assert.equal(unreadable.completed, 1, "an unreadable popup list is not treated as clear");
  await assert.rejects(() => sequence([{ ok: false, error: "enumeration failed" }]), /no input was sent/);
  assert.deepEqual(sent(), []);
}));

// T837, 2026-12-13: Claude pressed eight Calculator keys while the owner moved the mouse. Each key sampled the owner's
// pointer and forced it back afterwards, and Claude's own cursor stayed over the previous app.
const pointerOps = (root: string) => nativeFixture(root).calls.map((call) => String(call.op))
  .filter((op) => ["getCursorPosition", "restoreCursorPosition", "sendClick"].includes(op));
const noPopups = { listOwnedPopups: { ok: true, windows: [] } };
const agent = { handle: "claude", sessionId: "zero-steal" };

test("zero steal: keyboard input never reads or moves the owner's mouse", async () => withRoot(async root => {
  await registerStage(root);
  setNativeFixture(root, { responses: { ...noPopups, getCursorPosition: { ok: true, position: { x: 7, y: 9 } }, restoreCursorPosition: { ok: true } } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  const foreground = { confirmFocusForeground: true, deliveryMode: "owner-preview" as const };
  await driver.pressKeys("stage", [["2"], ["Plus"], ["1"]], undefined, foreground);
  await driver.pressKey("stage", "Enter", undefined, foreground);
  await driver.hotkey("stage", ["Ctrl", "S"], undefined, foreground);
  assert.equal(nativeFixture(root).calls.filter((call) => call.op === "sendKeyCombo").length, 5);
  assert.deepEqual(pointerOps(root), []);
  await driver.shutdown();
}));

test("zero steal: an unavoidable physical click tells Windows where it left the pointer, so a moving hand is never yanked back", async () => withRoot(async root => {
  await registerStage(root);
  setNativeFixture(root, { responses: { getCursorPosition: { ok: true, position: { x: 7, y: 9 } }, restoreCursorPosition: { ok: true } } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  await driver.click("stage", 42, 24, undefined, { confirmFocusForeground: true });
  const click = nativeFixture(root).calls.find((call) => call.op === "sendClick")!;
  const restore = nativeFixture(root).calls.find((call) => call.op === "restoreCursorPosition")!;
  assert.deepEqual({ x: restore.x, y: restore.y, expectedX: restore.expectedX, expectedY: restore.expectedY },
    { x: 7, y: 9, expectedX: click.x, expectedY: click.y });
  await driver.shutdown();
}));

test("zero steal: a control hosted by another process in the exact window, or one that only toggles or selects, is clicked without the mouse", async () => {
  for (const control of [{ pid: 999, supportsInvoke: true }, { pid: 4321, supportsInvoke: false, supportsToggle: true },
    { pid: 4321, supportsInvoke: false, supportsSelect: true }]) await withRoot(async root => {
    await registerStage(root);
    const base = { label: "Plus", windowId, windowPid: 4321, rect: { x: 130, y: 60, width: 30, height: 30 }, ...control };
    setNativeFixture(root, { responses: { inspectPointControl: { ok: true, control: { ...base, invoked: false } },
      invokePointControl: { ok: true, control: { ...base, invoked: true, mechanism: "invoke-pattern" } },
      postClickToWindow: { ok: false, dispatchState: "not-dispatched", error: "the control belongs to another process" } } });
    const driver = createCuaStageDriver({ stage: stageDependencies(root) });
    await driver.click("stage", 42, 24);
    assert.deepEqual(pointerOps(root), [], JSON.stringify(control));
    assert.equal(nativeFixture(root).calls.filter((call) => call.op === "invokePointControl").length, 1);
    await driver.shutdown();
  });
});

test("zero steal: a control whose top-level window is a different one is never invoked as this window's", async () => withRoot(async root => {
  await registerStage(root);
  const control = { label: "Plus", pid: 999, supportsInvoke: true, windowId: "777", windowPid: 999, rect: { x: 130, y: 60, width: 30, height: 30 }, invoked: false };
  setNativeFixture(root, { responses: { inspectPointControl: { ok: true, control } } });
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  await driver.click("stage", 42, 24);
  assert.equal(nativeFixture(root).calls.some((call) => call.op === "invokePointControl"), false);
  await driver.shutdown();
}));

test("cursor sync: keys in an app glide the agent's cursor to that app's window before the first key lands", async () => withRoot(async root => {
  await registerStage(root);
  setNativeFixture(root, { responses: noPopups });
  const events: string[] = []; const points: Array<{ x: number; y: number }> = [];
  const stage = stageDependencies(root); const invoke = stage.invokeNative!;
  const driver = createCuaStageDriver({
    stage: { ...stage, invokeNative: async (request) => { if (request.op === "sendKeyCombo") events.push("key"); return invoke(request); } },
    cursorOverlayHost: { ...testCursorOverlayHost(async (point) => { events.push("cursor"); points.push({ x: point.x, y: point.y }); return true; }),
      pulse: async (_id: string, point?: { x: number; y: number }) => { if (point) { events.push("cursor"); points.push(point); } return Boolean(point); } } });
  const foreground = { confirmFocusForeground: true, deliveryMode: "owner-preview" as const };
  const sends = [() => driver.pressKeys("stage", [["2"], ["Plus"]], agent, foreground), () => driver.pressKey("stage", "Enter", agent, foreground),
    () => driver.hotkey("stage", ["Ctrl", "S"], agent, foreground), () => driver.typeText("stage", "hi", agent, { deliveryMode: "owner-preview" })];
  await driver.showAgentCursor("stage", agent);
  for (const send of sends) {
    events.length = 0; points.length = 0;
    await send();
    assert.equal(events[0], "cursor", `${sends.indexOf(send)}: ${events}`);
    assert.deepEqual(points[0], { x: 200, y: 100 }, "the center of the 200x100 window at 100,50");
  }
  await driver.shutdown();
}));

test("cursor sync: Save As moves the agent's cursor to the filename field and then the Save button", async () => withRoot(async root => {
  await registerStage(root);
  const target = join(root, "cursor-sync.txt"); const popup = { pid: 4321, windowId: "1234" }; const points: Array<{ x: number; y: number }> = [];
  setNativeFixture(root, {
    windows: [{ pid: 4321, windowId: BigInt(windowId), title: "Editor", bounds: { x: 100, y: 50, width: 600, height: 400 } },
      { pid: 4321, windowId: BigInt(popup.windowId), title: "Save As", bounds: { x: 300, y: 200, width: 600, height: 400 } }],
    state: { elementsComplete: true, windowBounds: { x: 100, y: 50, width: 600, height: 400 }, elements: [
      { role: "Edit", label: "File name", className: "Edit", automationId: "NameField", actions: ["set_value"], rect: { x: 320, y: 250, width: 220, height: 24 } },
      { role: "Button", label: "&Save", className: "Button", automationId: "1", actions: ["invoke"], rect: { x: 500, y: 550, width: 80, height: 28 } }] },
    responseSequences: { listOwnedPopups: [...Array(3).fill({ ok: true, windows: [popup] }), ...Array(3).fill({ ok: true, windows: [] })] } });
  const stage = stageDependencies(root); const invoke = stage.invokeNative!;
  const driver = createCuaStageDriver({ stage: { ...stage, invokeNative: async (request) => {
    if (request.op === "invokeWindowElement" && request.action === "activate") writeFileSync(target, "x");
    return invoke(request);
  } }, cursorOverlayHost: testCursorOverlayHost(async (point) => { points.push({ x: point.x, y: point.y }); return true; }) });
  await driver.showAgentCursor("stage", agent);
  points.length = 0;
  const result = await driver.saveAs("stage", target, { cursorIdentity: agent } as never);
  assert.equal(result.saveAs?.persisted, true, JSON.stringify(result.outcome));
  assert.deepEqual(points.slice(0, 2), [{ x: 430, y: 262 }, { x: 540, y: 564 }]);
  await driver.shutdown();
}));

// T836/T838, 2026-12-13: after Ctrl+L the bounded read stopped before Chrome's tab strip. M9R took "tab not seen" as
// "tab changed" and refused the address bar, although the same tab was selected all along.
async function browserWithTruncatedReads(root: string, act: (kit: { driver: ReturnType<typeof createCuaStageDriver>; tabs: Array<Record<string, unknown>>;
  fixture: NativeStageFixture; select: (index: number) => void; address: () => Promise<string>; keys: (combo: string[]) => Promise<string> }) => Promise<void>) {
  await registerStage(root);
  const tab = (id: number, selected: boolean) => ({ role: "tab item", label: `Page ${id}`, selected, runtimeId: [42, 10 + id], path: [1, id], depth: 2 });
  const tabs: Array<Record<string, unknown>> = [tab(0, true), tab(1, false)];
  const select = (index: number) => tabs.forEach((item, at) => { item.selected = at === index; });
  setNativeFixture(root, { responses: { listOwnedPopups: { ok: true, windows: [] } }, state: { elementsComplete: true, elements: [
    { role: "edit", label: "Address and search bar", actions: ["set_value"], runtimeId: [42, 1], path: [0], depth: 1 },
    { role: "tab", label: "", runtimeId: [42, 2], path: [1], depth: 1 }, ...tabs] } });
  const fixture = nativeFixture(root);
  const stage = stageDependencies(root); const invoke = stage.invokeNative!;
  const driver = createCuaStageDriver({ isBrowserWindow: () => true, stage: { ...stage, invokeNative: async (request) => {
    const answer = await invoke(request);
    if (request.op === "sendKeyCombo" && (request.keys as string[]).join("+") === "Ctrl+T") select(1);
    const tree = answer.windowStructure;
    // The initial viewport includes the tab strip. Only the shorter post-input delta loses it.
    if (!tree || request.root || request.maxDurationMs === undefined || request.viewportOnly && request.maxElements === 144) return answer;
    return { ...answer, windowStructure: { ...tree, status: "partial", truncated: true, elements: tree.elements.slice(0, 1) } };
  } } });
  const address = async () => (await driver.readStructure("stage")).elements.find((element) => element.role === "edit")!.ref;
  const keys = async (combo: string[]) => {
    const proof = await driver.pressKeys("stage", [combo], undefined, { confirmFocusForeground: true, deliveryMode: "owner-preview" });
    return ("capture" in proof && proof.capture.structure?.elements.find((element) => element.role === "edit")?.ref) as string;
  };
  try { await act({ driver, tabs, fixture, select, address, keys }); } finally { await driver.shutdown(); }
}
const go = { expectedRole: "edit", expectedLabel: "Address and search bar", confirmFocusForeground: true, deliveryMode: "owner-preview" as const };
const typed = (fixture: NativeStageFixture) => fixture.calls.filter((call) => call.op === "invokeWindowElement" && call.action === "setValue").length;

test("T1124 Ctrl+L navigation checks foreground and selected tab before keyboard input",async()=>withRoot(root=>
  browserWithTruncatedReads(root,async({driver,fixture,select})=>{
    const identity={handle:"codex",sessionId:"T1124"};
    await driver.readStructure("stage",identity);
    const text="https://www.youtube.com/";
    const action=parseTaskStageAction({kind:"type_then_enter",browserNavigate:true,view:"app",text});
    assert.throws(()=>parseTaskStageAction({...action,text:"file:///not-http"}));
    await assert.rejects(runTaskStageAction(driver,"stage",action,identity,"background"));
    const send=()=>runTaskStageAction(driver,"stage",action,identity);
    const sent=()=>fixture.calls.filter(c=>c.op==="sendKeyCombo"||c.op==="sendText").map(c=>c.keys??c.text);
    fixture.foregroundWindow={pid:111,windowId:"33",title:"Elsewhere",className:"TestWindow",visible:true,minimized:false};
    await assert.rejects(send);
    assert.deepEqual(sent(),[]);
    delete fixture.foregroundWindow;
    await send();
    assert.deepEqual(sent(),[["Ctrl","L"],text,["Enter"]]);
    select(1);
    await assert.rejects(send);
    assert.equal(sent().length,3);
  })));

test("Chrome tab: a field seen in a cut-off read is still usable while its tab stays selected", async () => withRoot((root) =>
  browserWithTruncatedReads(root, async ({ driver, fixture, address, keys }) => {
    await address();
    await driver.enterElement("stage", await keys(["Ctrl", "L"]), "https://example.com/", undefined, go);
    assert.equal(typed(fixture), 1);
    await driver.click("stage", 42, 24);
  })));

test("browser observations expose stable opaque tab identity across truncated reads",async()=>withRoot(root=>
  browserWithTruncatedReads(root,async({driver,select})=>{
    const read=async()=>(await driver.readStructure("stage")).selectedTabRef;
    const before=await read();
    assert.ok(before);
    assert.match(before,/^[a-f0-9]{24}$/);
    assert.equal(await read(),before);
    select(1);
    const after=await read();
    assert.ok(after);
    assert.notEqual(after,before);
  })));

test("Chrome tab: Ctrl+T then the address bar works in the tab it opened", async () => withRoot((root) =>
  browserWithTruncatedReads(root, async ({ driver, fixture, address, keys }) => {
    await address();
    await driver.enterElement("stage", await keys(["Ctrl", "T"]), "https://example.com/", undefined, go);
    assert.equal(typed(fixture), 1);
  })));

test("Chrome tab: a field seen in a cut-off read is refused once another tab is selected", async () => withRoot((root) =>
  browserWithTruncatedReads(root, async ({ driver, fixture, address, keys, select }) => {
    await address();
    const ref = await keys(["Ctrl", "T"]);
    select(0);
    await assert.rejects(driver.enterElement("stage", ref, "https://example.com/", undefined, go), /neither the text nor Enter was sent/);
    await assert.rejects(driver.click("stage", 42, 24), /selected browser tab changed/);
    assert.equal(typed(fixture), 0);
  })));

test("Chrome tab: a click after a fresh look follows that look, not an older screenshot", async () => withRoot((root) =>
  browserWithTruncatedReads(root, async ({ driver, fixture, select }) => {
    await driver.capture("stage");
    select(1);
    await driver.readStructure("stage", undefined, true);
    await driver.click("stage", 42, 24);
    assert.ok(fixture.calls.some((call) => call.op === "postClickToWindow"));
  })));

const canvasMiss = { ...noPopups, inspectPointControl: { ok: false, error: "No accessible element at this point." } };
const labelled = { ...noPopups, inspectPointControl: { ok: true, control: { label: "Pay now", pid: 4321, windowPid: 4321, windowId, invoked: false, rect: { x: 0, y: 0, width: 5, height: 5 } } } };
const postedPoints = (root: string) => nativeFixture(root).calls.filter((call) => call.op === "postClickToWindow");

test("a canvas with no accessible element still receives a single exact-window click", async () => withRoot(async root => {
  await registerStage(root);
  setNativeFixture(root, { responses: canvasMiss });
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  await driver.click("stage", 10, 10, agent, { deliveryMode: "owner-preview" });
  assert.equal(postedPoints(root).length, 1);
  await driver.shutdown();
}));

test("click_points sends every canvas click in order, moves the agent's own cursor to each, and reads the window once", async () => withRoot(async root => {
  await registerStage(root);
  setNativeFixture(root, { responses: canvasMiss });
  const moves: Array<{ id: string; x: number }> = [];
  const driver = createCuaStageDriver({ stage: stageDependencies(root),
    cursorOverlayHost: testCursorOverlayHost(async (point) => { moves.push({ id: String((point as { id?: unknown }).id), x: point.x }); return true; }) });
  const points = [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 30, y: 10 }];
  const peer = { handle: "codex", sessionId: "peer" };
  await driver.showAgentCursor("stage", agent); await driver.showAgentCursor("stage", peer);
  moves.length = 0;
  const proof = await driver.clickPoints("stage", points, agent, { intervalMs: 50 });
  assert.equal(proof.completed, 3); assert.equal(proof.stopped, undefined);
  const sent = postedPoints(root).map((call) => Number(call.x));
  assert.equal(sent.length, 3); assert.ok(sent[0]! < sent[1]! && sent[1]! < sent[2]!);
  assert.deepEqual(moves.map((move) => move.x), sent, "the cursor visits each point");
  assert.equal(new Set(moves.map((move) => move.id)).size, 1, "only this agent's own marker moves");
  const ops = nativeFixture(root).calls.map((call) => String(call.op));
  assert.equal(ops.filter((op) => op === "captureWindow").length, 1);
  assert.equal(ops.filter((op) => op === "inspectWindowStructure").length, 1);
  assert.ok(ops.indexOf("captureWindow") > ops.lastIndexOf("postClickToWindow"), "the one observation follows the last click");
  assert.equal(ops.some((op) => ["sendClick", "bringToForeground"].includes(op)), false);
  moves.length = 0;
  await Promise.all([driver.clickPoints("stage", points, agent, { intervalMs: 50 }), driver.clickPoints("stage", points, peer, { intervalMs: 50 })]);
  const byMarker = Map.groupBy(moves, (move) => move.id);
  assert.equal(byMarker.size, 2, "two agents on one window each drive their own marker");
  for (const own of byMarker.values()) assert.equal(own.length, 3);
  await driver.shutdown();
}));

test("click_points refuses a bad point before any click, and stops partway at a dialog, a money control or a cancel", async () => withRoot(async root => {
  await registerStage(root);
  const driver = createCuaStageDriver({ stage: stageDependencies(root) });
  const points = [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 30, y: 10 }];
  const batch = async (options: object = {}, sequences: object = {}, list = points) => {
    const responses = "needsApproval" in options ? labelled : canvasMiss;
    nativeFixture(root).calls.length = 0;
    setNativeFixture(root, { responses, responseSequences: sequences as never });
    return driver.clickPoints("stage", list, agent, { intervalMs: 50, ...options });
  };
  await assert.rejects(batch({}, {}, [...points, { x: 9_000, y: 10 }]), DesktopInputNotDispatchedError);
  assert.equal(postedPoints(root).length, 0);
  const dialog = await batch({}, { listOwnedPopups: [noPopups.listOwnedPopups, { ok: true, windows: [{ pid: 4321, windowId: "1234" }] }] });
  assert.equal(dialog.completed, 1); assert.match(dialog.stopped!, /dialogs changed/); assert.equal(postedPoints(root).length, 1);
  let seen = 0;
  const money = await batch({ needsApproval: () => ++seen === 2 ? "Pay now" : undefined });
  assert.equal(money.completed, 1); assert.match(money.stopped!, /Pay now/); assert.equal(postedPoints(root).length, 1);
  await assert.rejects(batch({ needsApproval: () => "Pay now" }), (error) => error instanceof DesktopInputNotDispatchedError && error.code === "foreground-approval");
  assert.equal(postedPoints(root).length, 0);
  const stop = new AbortController(); let checks = 0;
  const canceled = await batch({ signal: stop.signal, needsApproval: () => { if (++checks === 2) stop.abort(); return undefined; } });
  assert.ok(canceled.completed < 3); assert.match(canceled.stopped!, /cancel/i);
  await driver.shutdown();
}));

test("typing-caret follows the exact app after keys and text without pointer input", async () => withRoot(async root => {
  await registerStage(root);
  setNativeFixture(root, { responses: noPopups });
  const stage = stageDependencies(root);
  const points: { x: number; y: number }[] = [];
  let x = 131;
  const driver = createCuaStageDriver({
    stage: { ...stage, invokeNative: async request => request.op === "caretPoint"
      ? { ok: true, point: { x, y: 83 } } : stage.invokeNative!(request) },
    cursorOverlayHost: { ...testCursorOverlayHost(async () => true),
      pulse: async (_id, point) => { if (point) points.push(point); return true; } },
  });
  try {
    await driver.showAgentCursor("stage", agent);
    await driver.pressKey("stage", "Enter", agent, { confirmFocusForeground: true, deliveryMode: "owner-preview" });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(points.at(-1), { x: 139, y: 83 });
    x = 185;
    await driver.typeText("stage", "hi", agent, { deliveryMode: "owner-preview" });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(points.at(-1), { x: 193, y: 83 });
    assert.equal(nativeFixture(root).calls.some(c => c.op === "sendClick" || c.op === "sendDrag"), false);
  } finally { await driver.shutdown(); }
}));

test("silent editor SetValue falls through to one approved sendText and requires readback",async()=>withRoot(async root=>{
  await registerStage(root);
  setNativeFixture(root,{responses:{listOwnedPopups:{ok:true,windows:[]}},state:{elementsComplete:true,valueConfirmed:false,elements:[
    {role:"Edit",label:"Compose",runtimeId:[55],actions:["set_value","read_value"],value:"",accessibleValue:"",frame:{x:120,y:70,w:100,h:30}},
  ]}});
  const driver=createCuaStageDriver({stage:stageDependencies(root)});
  const before=await driver.readStructure("stage",undefined,true);
  const proof=await driver.replaceElement("stage",before.elements[0]!.ref,"hello",undefined,{deliveryMode:"owner-preview",confirmFocusForeground:true});
  const calls=nativeFixture(root).calls;
  assert.equal(calls.filter(c=>c.op==="sendText").length,1);
  assert.equal(calls.filter(c=>c.action==="readValue").length,2);
  assert.equal(proof.outcome.status,"unverified");
}));

test("T1124 focused search autocomplete confirms a non-space suffix before Enter",async()=>withRoot(async root=>{
  await registerStage(root);
  setNativeFixture(root,{calls:[],responses:{listOwnedPopups:{ok:true,windows:[]}},state:{elementsComplete:true,focusConfirmed:false,valueConfirmed:false,elements:[
    {role:"tab item",selected:true,label:"YouTube",runtimeId:[42,1],path:[0],depth:1},
    {role:"Document",label:"YouTube",runtimeId:[42,2],path:[1],depth:1},
    {role:"Edit",focused:true,label:"Search",runtimeId:[42,3],path:[2],depth:1,actions:["set_value","read_value"],value:"",accessibleValue:"Strawberry Park",frame:{x:120,y:70,w:100,h:30}},
    {role:"Button",label:"Search",path:[1,1],runtimeId:[42,4],depth:2}
  ]}});
  const driver=createCuaStageDriver({isBrowserWindow:()=>true,stage:stageDependencies(root)});
  try{
    const field=(await driver.readStructure("stage")).elements.find(e=>e.role?.toLowerCase()==="edit")!;
    const result=await driver.enterElement("stage",field.ref,"Strawber",undefined,{deliveryMode:"owner-preview"});
    assert.equal(result.enterStopped,undefined);
    assert.equal(nativeFixture(root).calls.filter(c=>c.op==="sendKeyCombo").length,1);
  }finally{await driver.shutdown();}
}));

test("T1101 browser autocomplete accepts query extensions but rejects unrelated edits",async()=>{
  const {confirmSubmission}=await import("../src/lib/native/editor-readback.ts");
  for(const [value,ok] of [["Hello world",true],["unrelated",false],["hello.evil",false]] as const)
    assert.equal(await confirmSubmission("hello","",async()=>({read:true,focused:true,value}),async()=>assert.fail(),true),ok);
});

test("enterElement confirms delayed exact readback and retries only a focused silent write",async()=>withRoot(async root=>{
  await registerStage(root);
  for(const [value,retries,enters] of [["hello",0,1],["",1,0],["other",0,0]] as const){
    setNativeFixture(root,{calls:[],responses:{listOwnedPopups:{ok:true,windows:[]}},state:{elementsComplete:true,focusConfirmed:false,valueConfirmed:false,elements:[
      {role:"Edit",focused:true,label:"Compose",runtimeId:[55],actions:["set_value","read_value"],value:"",accessibleValue:value,frame:{x:120,y:70,w:100,h:30}},
    ]}});
    const driver=createCuaStageDriver({stage:stageDependencies(root)});
    const before=await driver.readStructure("stage",undefined,true);
    const result=await driver.enterElement("stage",before.elements[0]!.ref,"hello",undefined,{deliveryMode:"owner-preview"});
    assert.equal(Number(!result.enterStopped),enters);
    assert.equal(nativeFixture(root).calls.filter(c=>c.op==="sendText").length,retries);
    await driver.shutdown();
  }
}));

test("system control rejects preflight without poisoning subsequent audio and media actions",()=>withRoot(async root=>{
  const driver=createCuaStageDriver({stage:stageDependencies(root)});
  const requests = [
    {control:"output_audio",action:"increase"},{control:"output_audio",action:"decrease"},
    {control:"output_audio",action:"mute"},{control:"media",action:"play_pause"},
    {control:"media",action:"next"},{control:"media",action:"previous"},
  ] as const;
  setNativeFixture(root,{calls:[],responseSequences:{systemControl:[
    {ok:false,error:"invalid system-control fields",dispatchState:"not-dispatched"},
    ...requests.map(r=>({ok:true,result:r.control==="media"?{...r,dispatched:true,effect:"sent"}:{...r,level:20,muted:false}}))
  ]}});
  await assert.rejects(driver.systemControl(requests[0]),error=>
    error instanceof DesktopInputNotDispatchedError && error.dispatchState==="not-dispatched");
  for(const r of requests)await driver.systemControl(r);
  assert.deepEqual(nativeFixture(root).calls.slice(1),requests.map(r=>({op:"systemControl",...r})));
}));

test("Cut6 explicit foreground scroll still uses one targeted wheel without pointer motion",async()=>withRoot(async root=>{
 await registerStage(root);
 const driver=createCuaStageDriver({stage:stageDependencies(root),skipNativeFixturePreload:true});
 await driver.scrollDelta("stage",undefined,undefined,0,4,"line",undefined,{confirmFocusForeground:true,deliveryMode:"owner-preview"});
 const ops=nativeFixture(root).calls.map(c=>c.op);
 assert.equal(ops.filter(op=>op==="postScrollToWindow").length,1);
 assert.ok(!ops.includes("sendScroll"));
}));

test("Cut7 targeted scroll cannot accept a bare PostMessage receipt",async()=>withRoot(async root=>{
  await registerStage(root);
  const driver=createCuaStageDriver({stage:stageDependencies(root),loadSdk:async()=>makeSdk({testRoot:root,calls:[],state:{phantom:true}}) as never});
  try{await assert.rejects(driver.scroll("stage",42,24,"down"),/movement/i);}
  finally{await driver.shutdown();}
}));

test("Cut7 swallowed background scroll leases once, verifies movement and releases",async()=>withRoot(async root=>{
  await registerStage(root);
  let leases=0,held=false;
  const driver=createCuaStageDriver({stage:stageDependencies(root),foregroundLease:{async run(_owner,_signal,run){
    leases++; held=true;try{return await run();}finally{held=false;}
  }},loadSdk:async()=>makeSdk({testRoot:root,calls:[],state:{swallowed:true}}) as never});
  try{
    const proof=await driver.scroll("stage",42,24,"down");
    assert.match(proof.outcome.summary??"",/Verified viewport movement/);
    assert.deepEqual(nativeFixture(root).calls.filter(c=>c.op==="postScrollToWindow").map(c=>c.retryStamp),[undefined,"123"]);
    assert.equal(leases,1);assert.equal(held,false);
  }finally{await driver.shutdown();}
}));

test("Cut7 tiled Notepad document survives a lost rooted path with the same RuntimeId",async()=>withRoot(async root=>{
  await registerStage(root);
  const stage=stageDependencies(root);
  const editor={role:"Document",label:"Text editor",runtimeId:[42,55],actions:["set_value","read_value"],value:"",frame:{x:120,y:70,w:400,h:300}};
  setNativeFixture(root,{responses:{listOwnedPopups:{ok:true,windows:[]}},state:{elementsComplete:true,valueConfirmed:true,elements:[
    editor,...Array.from({length:48},(_,i)=>({role:"TabItem",label:"note-"+i,runtimeId:[42,100+i]}))
  ]}});
  const driver=createCuaStageDriver({stage:{...stage,invokeNative:async request=>request.root?{ok:false,error:"subtree moved"}:stage.invokeNative!(request)}});
  try{
    const before=await driver.readStructure("stage",undefined,true);
    await driver.replaceElement("stage",before.elements[0]!.ref,"new text",undefined,{deliveryMode:"owner-preview"});
    assert.equal(nativeFixture(root).calls.filter(c=>c.action==="setValue").length,1);
    editor.runtimeId=[42,99];
    await assert.rejects(driver.replaceElement("stage",before.elements[0]!.ref,"wrong tab"));
    assert.equal(nativeFixture(root).calls.filter(c=>c.action==="setValue").length,1);
  }finally{await driver.shutdown();}
}));

test("preview binds a live editor by runtime identity without exporting field names",async()=>withRoot(async root=>{
  const {Foreground}=await import("../src/lib/native/live-foreground");
  const {initialWindowCapture,previewHeader}=await import("../src/lib/native/initial-window");
  await registerStage(root);
  const field={role:"edit",label:"Private field",className:"Edit",automationId:"editor",runtimeId:[42,1],enabled:true,
    actions:["set_value"],frame:{x:120,y:58,w:120,h:30}};
  const address={...field,className:"OmniboxViewViews",runtimeId:[10,20],label:"Address",frame:{x:110,y:51,w:100,h:7}};
  const driver=createCuaStageDriver({stage:stageDependencies(root),loadSdk:async()=>makeSdk({testRoot:root,calls:[],
    state:{elementsComplete:true,elements:[address,field]}}) as never});
  const foreground=new Foreground();
  const win={pid:4321,windowId:String(windowId),title:"Editor",bounds:[100,50,600,400]};
  const update=(key:string,pid=4321)=>foreground.update({window:{...win,pid},controls:[
    {key,name:field.label,role:"edit",rect:{x:120,y:58,width:120,height:30},focus:true}]});
  const deps={foreground,windows:async()=>[win],binding:()=>win,
    select:async()=>({appWindowHandle:"handle",operationReceipt:{status:"applied"}}),
    capture:async()=>({capture:{...await driver.capture("stage"),popupCaptureStatus:"complete",ownedPopups:[],dataUrl:"data:image/png;base64,iVBORw0KGgo="}})};
  const preview=async()=>previewHeader(await initialWindowCapture(deps)("token","T1",{appId:"editor",windowTitle:"Editor",exact:true}));
  try{
    update("[42,1]");
    const first=await preview();
    assert.doesNotMatch(first,/Private field/);
    const id=foreground.snapshot().controls[0]!.id;
    assert.ok(first.includes('"elementId":'+id),first);
    update("[42,2]");
    assert.doesNotMatch(await preview(),/elementId/);
    await assert.rejects(foreground.resolve(id,win,true,async()=>{}));
    update("fallback-key");
    assert.doesNotMatch(await preview(),/elementId/);
    update("[42,1]",777);
    assert.doesNotMatch(await preview(),/elementId/);
    update("[42,1]");
    assert.match(await preview(),/elementId/);
  }finally{await driver.shutdown();}
}));
