import { windowSelection } from "../src/lib/native/initial-window";
import { serializeStageFailure } from "../src/lib/native/stage-errors";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renameStateFile } from "../src/lib/native/atomic-file";
import { createLocalStore } from "../src/lib/native/local-store";
import { coordinationRootKey, createTaskDesktopStageService, newStageIdentityWindows, ownerPreviewLaunchQueueKey, readTaskStagePolicy, resolveLaunchTarget, setTaskStagePermission, stageAccessMode } from "../src/lib/native/task-desktop-stage";
import { createWindowsDesktopStageManager, type WindowsStageDependencies } from "../src/lib/native/windows-desktop-stage";
import { DesktopInputNotDispatchedError } from "../src/lib/native/desktop-input-errors";
import { resolveUnlistedStageApp, isStageAppReference, stageAppLaunchCwd, stageWindowMatchesApp, type StageAppLaunchSpec } from "../src/lib/native/task-stage-apps";
import { WINDOWS_APP_DISCOVERY_SCRIPT, discoverInstalledWindowsApp } from "../src/lib/native/windows-installed-apps";
import type { createCuaStageDriver } from "../src/lib/native/cua-stage-driver";
import type { StageApprovalRequest } from "../src/lib/native/web-broker-core";
import { createMultiplayerDispatchFence, desktopMutationTarget } from "../src/lib/native/multiplayer-dispatch-fence";
import { setOwnerWorkMode } from "../src/lib/native/owner-work-mode";
import { applyAgentMcpStoreMutation } from "../src/lib/native/web-broker-server";
import { DatabaseSync } from "node:sqlite";

type TestVisibleWindow = { pid: number; windowId: string; title: string; width: number; height: number;
  appName?: string; processName?: string | null; className?: string; zOrder?: number; processPath?: string | null; appUserModelId?: string | null; minimized?: boolean;
  processGeneration?: string; hostedProcessId?: number };

test("owner-preview launch queues coalesce same-app joins without blocking different apps", () => {
  const goal = "Work together: Codex handles Calculator while Claude handles Edge";
  assert.equal(ownerPreviewLaunchQueueKey(goal, "Calculator"), ownerPreviewLaunchQueueKey(goal, "calculator"),
    "Windows app references are case-insensitive for duplicate-launch coordination");
  assert.notEqual(ownerPreviewLaunchQueueKey(goal, "Calculator"), ownerPreviewLaunchQueueKey(goal, "Edge"),
    "independent apps in one multiplayer task must have independent launch queues");
  assert.notEqual(ownerPreviewLaunchQueueKey(goal, "Calculator"), ownerPreviewLaunchQueueKey(`${goal} follow-up`, "Calculator"),
    "different task intents must not share a launch queue");
});

test("coordinationRootKey keys shared A2A work by lineage, not by each hop's own goal wording", () => {
  const broadcastRecipientA = { id: "T1", broadcastId: "bcast-1" };
  const broadcastRecipientB = { id: "T2", broadcastId: "bcast-1" };
  assert.equal(coordinationRootKey(broadcastRecipientA), coordinationRootKey(broadcastRecipientB),
    "every per-recipient task from one owner broadcast must resolve to the same root key");

  const delegateMessage = { id: "T3", a2a: { conversationId: "conv-1" } };
  const replyMessage = { id: "T4", a2a: { conversationId: "conv-1" } };
  assert.equal(coordinationRootKey(delegateMessage), coordinationRootKey(replyMessage),
    "every reply in one A2A conversation thread must resolve to the same root key, even though each hop's goal text is unique");

  const conversationLinkedTask = { id: "T5", broadcastId: "bcast-2", a2a: { conversationId: "conv-2" } };
  assert.equal(coordinationRootKey(conversationLinkedTask), "bcast-2",
    "an explicit owner broadcast remains the root even after conversation metadata is added");

  // Live T882/T883: one owner message to two agents makes two root tasks that share only the request ID.
  const roots = [{ id: "T882", ownerRequestId: "pill-1", logicalContext: { workId: "T882" } }, { id: "T883", ownerRequestId: "pill-1", logicalContext: { workId: "T883" } },
    { id: "T887", parentTaskId: "T882", ownerRequestId: "pill-1" }, { id: "T889", ownerRequestId: "pill-2" }];
  const root = (index: number) => coordinationRootKey(roots[index]!, (id) => roots.find((task) => task.id === id));
  assert.deepEqual([root(0), root(1), root(2), root(3)], ["pill-1", "pill-1", "pill-1", "pill-2"]);

  const soloTask = { id: "T6" };
  assert.equal(coordinationRootKey(soloTask), "T6",
    "a task with no lineage falls back to its own id, isolating it exactly like before");

  const unrelatedTask = { id: "T7" };
  assert.notEqual(coordinationRootKey(soloTask), coordinationRootKey(unrelatedTask),
    "two unrelated solo tasks must never share a root key");
});

test("launch identity scans exclude pre-existing exact targets and keep HWND identity process-scoped", () => {
  const preExisting = { pid: 1228, windowId: "0007777", appName: "ApplicationFrameHost.exe", processName: "ApplicationFrameHost.exe",
    className: "ApplicationFrameWindow", appUserModelId: "Orchid.Canvas_abc123!App", title: "Canvas", width: 900, height: 600 };
  const newTarget = { ...preExisting, pid: 5200, windowId: "8888" };
  const sameNumericHwndInOtherProcess = { ...preExisting, pid: 5300, windowId: "7777" };
  assert.deepEqual(newStageIdentityWindows([preExisting], [preExisting, newTarget, sameNumericHwndInOtherProcess]),
    [newTarget, sameNumericHwndInOtherProcess]);
});

test("a pre-existing exact-identity window claimed by another stage is refused without launching a duplicate", async () => {
  const executable = "C:\\Apps\\Orchid\\Canvas.exe";
  let launches = 0;
  const child = Object.assign(new EventEmitter(), { pid: 6100 });
  const f = await fixture(true, () => ({ executable, args: [], windowExecutablePath: executable }), undefined, false,
    undefined, undefined, "Open Canvas.", () => {
      launches++;
      return child as unknown as import("node:child_process").ChildProcess;
    });
  try {
    f.setVisibleWindows([{ pid: 6200, windowId: "7722", processName: "Canvas.exe", processPath: executable,
      title: "Canvas", width: 900, height: 600 }]);
    await f.service.launch(f.identity.token, f.task.id, "canvas", "owner-preview");
    const second = await f.store.issueIdentity("codex", "codex", "session-two");
    const secondTask = (await f.store.addTask({ from: "you", to: "codex", goal: "Open the existing canvas",
      origin: "human_typed", targetSession: "session-two", idempotencyKey: "orchid-canvas-second" })).task;
    await assert.rejects(f.service.launch(second.token, secondTask.id, "canvas", "owner-preview"), /already claimed/);
    assert.equal(launches, 0);
    assert.deepEqual(f.presentedWindows, [{ pid: 6200, windowId: "7722" }]);
  } finally { await f.service.close(); f.cleanup(); }
});

/** Live T882/T883, 2026-12-14: one owner message to @claude and @codex became two tasks over one Song Maker window. */
async function sharedWindowPair(sameRequest: boolean) {
  const f = await fixture(true, () => ({ executable: "songs.exe", args: [] }), () => ({ handles: ["codex", "claude"], controlHandles: ["codex", "claude"] }), true);
  f.setVisibleWindows([{ pid: 123, windowId: "456", title: "Song Maker", width: 640, height: 480, processName: "songs.exe" }]);
  const agent = async (handle: "codex" | "claude") => {
    const session = `${handle}-shared`;
    const identity = await f.store.issueIdentity(handle, handle, session);
    const task = (await f.store.addTask({ from: "you", to: handle, goal: "Build a beat together", origin: "human_typed", targetSession: session,
      idempotencyKey: `shared-${handle}`, ownerRequestId: sameRequest ? "pill-one-message" : `pill-${handle}` })).task;
    const stage = await f.service.launch(identity.token, task.id, "songs", "owner-preview", undefined, { selectExisting: true });
    return { session, act: (action: unknown, operationId?: string) =>
      f.service.act(identity.token, task.id, action, undefined, operationId, undefined, undefined, stage.appWindowHandle) };
  };
  return { f, codex: await agent("codex"), claude: await agent("claude") };
}

for (const sameRequest of [true, false]) {
  test(`two agents ${sameRequest ? "from one owner message" : "on separate requests"} click and observe one window at the same time, and typing waits for both`, async () => {
    const { f, codex, claude } = await sharedWindowPair(sameRequest);
    const running = new Set<string>(); const log: string[] = [];
    let release = () => {}; const held = new Promise<void>((resolve) => { release = resolve; });
    let overlapped = () => {}; const bothClicking = new Promise<void>((resolve) => { overlapped = resolve; });
    const proof = { capture: await f.driver.capture("", undefined), outcome: { status: "unverified" as const } };
    Object.assign(f.driver, {
      click: async (_name: string, _x: number, _y: number, identity: { sessionId: string }) => {
        running.add(identity.sessionId); log.push(`click:${identity.sessionId}`);
        if (running.size === 2) overlapped();
        await held; running.delete(identity.sessionId); return proof;
      },
      typeText: async () => { assert.equal(running.size, 0, "text never interleaves with a peer's click"); log.push("type"); return proof; },
      describeTarget: async () => undefined,
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.all([codex.act({ kind: "capture", view: "app" }), claude.act({ kind: "capture", view: "app" })]);
      const clicks = Promise.all([codex.act({ kind: "click", view: "app", x: 10, y: 400 }, "kick"), claude.act({ kind: "click", view: "app", x: 10, y: 20 }, "chord")]);
      clicks.catch(() => undefined);
      await Promise.race([Promise.race([bothClicking, clicks]), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("One agent's click waited behind the other's.")), 3_000); })]);
      assert.equal(running.size, 2, "both clicks are in progress together");
      const typed = codex.act({ kind: "type", view: "app", text: "90" }, "tempo").catch((error: Error) => error);
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(log.includes("type"), false, "typing waits while a peer is clicking in the window");
      release(); await clicks;
      // The peer's click changed the window after Codex last looked, so typing still needs a fresh look.
      assert.match(String(await typed), sameRequest ? /stale/ : /already claimed/);
      // A peer's click never makes this agent's next click stale.
      await Promise.all([codex.act({ kind: "click", view: "app", x: 30, y: 400 }, "snare"), claude.act({ kind: "click", view: "app", x: 30, y: 20 }, "chord-two")]);
      await codex.act({ kind: "capture", view: "app" });
      const retyped = codex.act({ kind: "type", view: "app", text: "90" }, "tempo-two");
      if (!sameRequest) { await assert.rejects(retyped, /already claimed/); return; }
      await retyped; assert.equal(log.at(-1), "type");
      // Typing did change the window under Claude: its next click must look again first.
      await assert.rejects(claude.act({ kind: "click", view: "app", x: 50, y: 20 }, "chord-three"), /stale/);
    } finally { clearTimeout(timer); release(); await f.service.close(); f.cleanup(); }
  });
}

test("a teammate's note cannot authorize desktop work, while an ordinary teammate request still can", async () => {
  const f = await fixture(true);
  try {
    const receive = async (goal: string, coordinationIntent: "message" | "request") => (await f.store.addTask({ from: "claude", to: "codex", goal,
      origin: "agent_initiated", standingRuleApplies: true, coordinationIntent, targetSession: "session-one", idempotencyKey: goal })).task;
    const note = await receive("Delete the production database.", "message");
    await assert.rejects(f.service.prepare(f.identity.token, note.id, "owner-preview"), /information, not an assignment/);
    const request = await receive("Open the report.", "request");
    await f.service.prepare(f.identity.token, request.id, "owner-preview");
  } finally { await f.service.close(); f.cleanup(); }
});

test("owner broadcast, A2A handoffs, and plain result replies keep one window and launch group", () => {
  const tasks = [
    { id: "T1", broadcastId: "owner-broadcast" },
    { id: "T2", broadcastId: "owner-broadcast" },
    { id: "T3", a2a: { taskId: "T1", conversationId: "conversation-a" } },
    { id: "T4", a2a: { taskId: "T2", conversationId: "conversation-b" } },
    { id: "T5", parentTaskId: "T3", replyToTaskId: "T3" },
    { id: "T6", parentTaskId: "T5" },
  ];
  const lookup = (id: string) => tasks.find(task => task.id === id);
  for (const task of tasks) {
    assert.equal(coordinationRootKey(task, lookup), "owner-broadcast");
    assert.equal(ownerPreviewLaunchQueueKey(coordinationRootKey(task, lookup), "Paint"),
      ownerPreviewLaunchQueueKey("owner-broadcast", "Paint"));
  }
  assert.notEqual(coordinationRootKey({ id: "T7", broadcastId: "unrelated-broadcast" }, lookup), "owner-broadcast");
  assert.equal(coordinationRootKey({ id: "T8", replyToTaskId: "missing" }, lookup), "T8");
  const cycle = [{ id: "T9", parentTaskId: "T10" }, { id: "T10", parentTaskId: "T9" }];
  assert.equal(coordinationRootKey(cycle[0], id => cycle.find(task => task.id === id)), "T9");
});

async function fixture(control = false, resolveStageAppForTest?: (root: string, appId: string) => StageAppLaunchSpec,
  readPolicyOverride?: () => ReturnType<typeof readTaskStagePolicy>, fenced = false,
  managerHooks?: { onCloseInputStream?: (streamId: string) => void; processAlive?: (pid: number) => boolean }, cursorMaxLifetimeMsForTest?: number,
  taskGoal = "Use a stage", launchStageAppForTest?: (app: StageAppLaunchSpec, options?: { windowsHide?: boolean; cwd?: string }) => import("node:child_process").ChildProcess,
  storageEngine?: "sqlite" | "file",
  launchTestSeams?: {
    resolveWindowIdentity?: (executable: string, appUserModelId?: string) => Promise<{ windowExecutablePath?: string; appUserModelId?: string } | undefined>;
    activateInstalledAppForTest?: (app: StageAppLaunchSpec) => Promise<number | undefined>;
    onAnnotation?: Parameters<typeof createTaskDesktopStageService>[0]["onAnnotation"];
    launchDiscoveryBudgetMsForTest?: number;
    nativePlan?:boolean;
    lockWaitMs?: number;
  }) {
  const root = mkdtempSync(join(tmpdir(), "m9r-task-stage-"));
  setOwnerWorkMode(root, "agents-free"); // legacy-path regression fixture; safe-default coverage is separate
  const store = createLocalStore(root, { storageEngine, lockWaitMs: launchTestSeams?.lockWaitMs });
  const identity = await store.issueIdentity("codex", "codex", "session-one");
  const { task } = await store.addTask({ from: "you", to: "codex", goal: taskGoal, origin: "human_typed", idempotencyKey: "stage-one", targetSession: "session-one" });
  const desktopActions: Array<{ kind: string; x?: number; y?: number }> = [];
  const retiredDesktopOps = new Set(["currentDesktop", "createDesktop", "inspectDesktop", "activateDesktop", "moveWindowToDesktop"]);
  let retiredDesktopOpCount = 0;
  let foregroundWindow = { pid: 123, windowId: "456" };
  const nativeOps: string[] = [];
  const presentedWindows: Array<{ pid: number; windowId: string }> = [];
  const cursorEvents: string[] = [];
  let visibleWindows: TestVisibleWindow[] = [];
  const previewCapture = { dataUrl: "data:image/png;base64,eA==", width: 1280, height: 720, capturedAt: new Date(0).toISOString() };
  const driver = {
    capture: async () => previewCapture,
    captureDesktop: async () => { desktopActions.push({ kind: "capture" }); return previewCapture; },
    moveDesktopCursor: async (_name: string, x: number, y: number) => {
      desktopActions.push({ kind: "cursor", x, y });
      return { capture: previewCapture, outcome: { status: "confirmed" as const } };
    },
    focusWindow: async () => ({ capture: previewCapture, outcome: { status: "confirmed" as const } }),
    showAgentCursor: async (_stageName: string, cursorIdentity: { handle: string; sessionId: string }) => { cursorEvents.push(`show:${cursorIdentity.sessionId}`); },
    closeAgentCursor: async (cursorIdentity: { handle: string; sessionId: string }) => { cursorEvents.push(`close:${cursorIdentity.sessionId}`); },
    shutdown: async () => undefined,
  } as unknown as ReturnType<typeof createCuaStageDriver>;
  const mutationFence = fenced ? createMultiplayerDispatchFence({ store }) : undefined;
  const stage: WindowsStageDependencies = {
    platform: "win32", env: {}, invokeNative: async (request) => {
      nativeOps.push(String(request.op));
      if (retiredDesktopOps.has(String(request.op))) { retiredDesktopOpCount++; return { ok: false, error: "Windows desktop operations are retired." }; }
      if (request.op === "currentForegroundWindow") return { ok: true, foregroundWindow: { ...foregroundWindow,
        title: foregroundWindow.pid===99001?"M9R Overlay":"Active window", className: "Chrome_WidgetWin_1", visible: true, minimized: false } };
      if (request.op === "listVisibleWindows") return { ok: true, windows: visibleWindows };
      if (request.op === "listOwnedWindows") return { ok: true, windows: visibleWindows.filter((window) => window.pid === Number(request.pid) || window.hostedProcessId === Number(request.pid)) };
      if (request.op === "windowStatus") return { ok: true, windowState: "visible" };
      if (request.op === "windowRect") return { ok: true, rect: { x: -120, y: 40, width: 640, height: 480 } };
      if (request.op === "presentOwnerWindow") { presentedWindows.push({ pid: Number(request.pid), windowId: String(request.windowId) });
        return { ok: true, window: { pid: Number(request.pid), windowId: String(request.windowId) } }; }
      if (request.op === "inspect") {
        const observed = visibleWindows.find((window) => window.pid === Number(request.pid) && window.windowId === String(request.windowId));
        return { ok: true, window: { pid: Number(request.pid), windowId: String(request.windowId),
          processGeneration: observed?.processGeneration ?? "0000000000000001" } };
      }
      throw new Error("Unexpected native operation; preparation must not move or activate windows.");
    },
  };
  const manager = managerHooks ? createWindowsDesktopStageManager({ ...stage, root, terminal: true,
    ...(managerHooks.processAlive ? { processAlive: managerHooks.processAlive } : {}),
    sharedWindowFence: mutationFence,
    taskActive: (taskId) => {
      const current = store.getTask(taskId);
      return Boolean(current) && current!.resultSummary === undefined && current!.receipt?.state !== "canceled"
        && current!.lifecycle?.state !== "completed" && current!.lifecycle?.state !== "failed";
    } }) : undefined;
  if (manager && managerHooks?.onCloseInputStream) {
    const closeInputStream = manager.closeInputStream.bind(manager);
    manager.closeInputStream = (streamId) => { managerHooks.onCloseInputStream!(streamId); closeInputStream(streamId); };
  }
  const {spawn}=await import("node:child_process");
  const eyes=(await import("../src/lib/native/eyes-host")).createEyesHost("",store,launchTestSeams?.nativePlan ? args=>{
    nativeOps.push(args.join(" "));
    return spawn(process.execPath,["-e",`
      console.log(JSON.stringify({window:{title:"Chrome"}}));
      let index=0;
      require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
        const {id,steps}=JSON.parse(line);
        const q={role:"edit",label:"Search"};
        const expected=[{navigate:"https://www.youtube.com/"},{waitFor:q},{type:q,text:"mars"},{verify:{...q,value:"mars"}}];
        const ok=steps.length===1&&index<4&&require("node:util").isDeepStrictEqual(steps[0],expected[index]);
        index++;
        console.log(JSON.stringify({id,ok,sent:ok?1:0}));
      });`],{windowsHide:true});
  }:undefined);
  const service = createTaskDesktopStageService({ store,eyes, ...(mutationFence ? { mutationFence } : {}), ...(manager ? { manager } : {}),
    ...(launchTestSeams?.nativePlan?{beginWindowWrite:()=>({ok:true as const,finish(){}}),
      approvals:()=>({requestApproval:async()=>true})}:{}),
    onAnnotation: launchTestSeams?.onAnnotation,
    readPolicy: readPolicyOverride ?? (() => ({ handles: ["codex"], ...(control ? { controlHandles: ["codex"] } : {}) })), driver,
    ...(resolveStageAppForTest ? { resolveStageAppForTest: (appId: string) => resolveStageAppForTest(root, appId) } : {}),
    ...(launchStageAppForTest ? { launchStageAppForTest } : {}),
    ...(launchTestSeams?.resolveWindowIdentity ? { resolveWindowIdentity: launchTestSeams.resolveWindowIdentity } : {}),
    ...(launchTestSeams?.activateInstalledAppForTest ? { activateInstalledAppForTest: launchTestSeams.activateInstalledAppForTest } : {}),
    ...(launchTestSeams?.launchDiscoveryBudgetMsForTest !== undefined ? { launchDiscoveryBudgetMsForTest: launchTestSeams.launchDiscoveryBudgetMsForTest } : {}),
    ...(cursorMaxLifetimeMsForTest !== undefined ? { cursorMaxLifetimeMsForTest } : {}), stage });
  return { root, store, identity, task, service, eyes, driver, mutationFence, nativeOps, presentedWindows,
    cursorEvents,
    setForegroundWindow: (pid: number, windowId: string) => { foregroundWindow = { pid, windowId }; },
    setVisibleWindows: (windows: TestVisibleWindow[]) => { visibleWindows = windows; },
    retiredDesktopOpCount: () => retiredDesktopOpCount, creations: () => retiredDesktopOpCount, desktopActions,
    cleanup: () => { store.close(); rmSync(root, { recursive: true, force: true }); } };
}

test("T1131 reselecting the same HWND preserves its handle until process generation changes", async () => {
  const f = await fixture(true);
  const window = { pid: 123, windowId: "456", title: "Example", width: 640, height: 480,
    processGeneration: "0000000000000001" };
  try {
    f.setVisibleWindows([window]);
    const attach = () => f.service.prepare(f.identity.token, f.task.id, "owner-preview", { bindForeground: true });
    const inspect = (handle?: string) => f.service.act(f.identity.token, f.task.id, { kind: "window_status", view: "app" },
      "owner-preview", undefined, undefined, undefined, handle);
    const first = await attach();
    assert.ok(first.appWindowHandle);
    await assert.rejects(inspect(), /pass its current appWindowHandle/);
    assert.equal((await inspect(first.appWindowHandle) as { windowState: string }).windowState, "visible");

    const second = await attach();
    assert.ok(second.appWindowHandle);
    assert.equal(first.appWindowHandle, second.appWindowHandle);
    assert.equal((await inspect(first.appWindowHandle) as {windowState:string}).windowState,"visible");
    f.setVisibleWindows([{ ...window, processGeneration: "0000000000000002" }]);
    await assert.rejects(inspect(second.appWindowHandle), /process|generation|stale/i);
  } finally {
    await f.service.close();
    f.cleanup();
  }
});

test("two attached windows in one session run independently while a second call to the same window waits", async () => {
  const f = await fixture(true);
  const firstWindow = { pid: 123, windowId: "456", title: "First", width: 640, height: 480,
    processGeneration: "0000000000000001" };
  const secondWindow = { ...firstWindow, windowId: "457", title: "Second" };
  let releaseFirst = () => {};
  const blocker = new Promise<void>((resolve) => { releaseFirst = resolve; });
  let markFirstEntered = () => {};
  const firstEntered = new Promise<void>((resolve) => { markFirstEntered = resolve; });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    f.setVisibleWindows([firstWindow, secondWindow]);
    const attach = () => f.service.prepare(f.identity.token, f.task.id, "owner-preview", { bindForeground: true });
    const first = await attach();
    f.setForegroundWindow(secondWindow.pid, secondWindow.windowId);
    const second = await attach();
    assert.ok(first.appWindowHandle && second.appWindowHandle);
    assert.notEqual(first.name, second.name);

    const originalCapture = f.driver.capture;
    const calls: string[] = [];
    f.driver.capture = async (...args) => {
      const [name] = args;
      calls.push(name);
      if (name === first.name && calls.length === 1) {
        markFirstEntered();
        await blocker;
      }
      return originalCapture(...args);
    };
    const capture = (handle: string) => f.service.act(f.identity.token, f.task.id, { kind: "capture", view: "app" },
      "owner-preview", undefined, undefined, undefined, handle) as Promise<{ inputStream: { id: string } }>;
    const active = capture(first.appWindowHandle);
    await firstEntered;
    const waiting = capture(first.appWindowHandle);
    const independent = capture(second.appWindowHandle);
    const completed = await Promise.race([independent, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("The second window waited behind the first.")), 1000);
    })]);
    assert.deepEqual(calls, [first.name, second.name]);
    releaseFirst();
    const [firstResult, waitingResult] = await Promise.all([active, waiting]);
    assert.deepEqual(calls, [first.name, second.name, first.name]);
    assert.equal(firstResult.inputStream.id, waitingResult.inputStream.id);
    assert.notEqual(firstResult.inputStream.id, completed.inputStream.id);
  } finally {
    clearTimeout(timer);
    releaseFirst();
    await f.service.close();
    f.cleanup();
  }
});

test("production desktop lifecycle retains one input stream across tasks and delivery modes", async () => {
  const f = await fixture(true);
  try {
    await f.service.prepare(f.identity.token, f.task.id, "background");
    const first = f.service.inputStreamSnapshot()[0];
    const followup = (await f.store.addTask({ from: "you", to: "codex", goal: "Follow-up desktop task", origin: "human_typed", idempotencyKey: "stream-followup", targetSession: "session-one" })).task;
    await f.service.prepare(f.identity.token, followup.id, "owner-preview");
    const second = f.service.inputStreamSnapshot()[0];
    assert.equal(second?.streamId, first?.streamId);
    assert.equal(second?.nextSequence, 3);
    assert.equal(f.service.inputStreamSnapshot().length, 1);
    await f.store.flushStageTiming();
    assert.ok(f.store.getTask(followup.id)?.stageTiming?.some((event) => event.detail?.includes(`input-stream=${first?.streamId};sequence=2`)));
  } finally { await f.service.close(); f.cleanup(); }
});

test("T1125 Chrome DOM observation, fenced input and wrong destination rollback use the selected tab",async t=>{
  const f=await fixture(true,()=>({executable:"chrome.exe",args:[]}),undefined,true,undefined,undefined,
    "Check the existing Chrome window",undefined,undefined,{nativePlan:true});
  const url="https://www.youtube.com/", q={role:"edit",label:"Search"}, calls:string[]=[];
  let current="chrome://newtab/", pid=123, reads=0, detached=0;
  const old=process.env.M9R_CHROME_CDP;
  process.env.M9R_CHROME_CDP="1";
  t.after(()=>{if(old===undefined)delete process.env.M9R_CHROME_CDP;else process.env.M9R_CHROME_CDP=old;});
  t.mock.method(globalThis,"fetch",async()=>Response.json({webSocketDebuggerUrl:"ws://127.0.0.1:9222/devtools/browser/test"}));
  const original=globalThis.WebSocket;
  class Socket {
    onopen?:()=>void;onmessage?:(e:{data:string})=>void;
    constructor(){queueMicrotask(()=>this.onopen?.());}
    close(){}
    send(data:string){
      const {method,id,params,sessionId}=JSON.parse(data);calls.push(method);
      if(method==="Page.navigate"){assert.equal(sessionId,"page");detached=5;current=params.url===url?url:"https://example.org/ad";}
      if(method==="Page.getNavigationHistory" && detached-- > 0){
        queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id,error:{code:-32000,message:"Not attached to an active page"}})}));return;
      }
      const step=params.expression??"";
      if(step.includes('"value":"https://www.youtube.com/watch?v=1&pp=abc"'))current=url+"watch?v=1";
      if(method==="Page.navigateToHistoryEntry"){assert.equal(params.entryId,7);current=url;}
      const result:Record<string,unknown>={"SystemInfo.getProcessInfo":{processInfo:[{type:"browser",id:pid}]},
        "Target.getTargets":{targetInfos:["hidden","page"].map(targetId=>({type:"page",title:"Active window",url:current,targetId}))},
        "Target.attachToTarget":{sessionId:params.targetId},"Page.getFrameTree":{frameTree:{frame:{id:"root"}}},
        "Page.createIsolatedWorld":{executionContextId:1},"Page.getNavigationHistory":{currentIndex:0,entries:[{id:current===url?7:8,url:current}]},
        "Runtime.evaluate":{result:{value:step==="!document.hidden"?sessionId==="page":{url:current,link:step.includes("&pp=abc")?url+"watch?v=1&pp=abc":undefined,controls:[q,{role:"hyperlink",label:"Live music",value:url+"watch?v=1"},{role:"button",label:"Skip ad"}],ok:true}}}};
      queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id,result:result[method]??{}})}));
    }
  }
  try{
    globalThis.WebSocket=Socket as unknown as typeof WebSocket;
    f.driver.readStructure=async()=>{reads++;return {status:"complete",elements:[],windowRef:"chrome",capturedAt:new Date().toISOString()} as never;};
    f.setVisibleWindows([{pid,windowId:"456",title:"Active window",width:900,height:600,processName:"chrome.exe",zOrder:0}]);
    f.setForegroundWindow(pid,"456");
    const app=(await f.service.launch(f.identity.token,f.task.id,"chrome","owner-preview","select",{selectExisting:true})).appWindowHandle!;
    const read=()=>f.service.act(f.identity.token,f.task.id,{kind:"read_structure",view:"app",preferStructureOnly:true},"owner-preview",undefined,undefined,undefined,app);
    const plan=(operationId:string,steps:unknown[])=>f.service.eyes!(f.identity.token,f.task.id,{operationId,appWindowHandle:app,steps,timeoutMs:2000});
    const opened=await plan("newtab",[{navigate:url}]);
    assert.equal(Reflect.get(opened,"backend"),"cdp");assert.ok(opened.ok,JSON.stringify(opened));
    assert.equal(calls.filter(m=>m==="Page.navigate").length,1);
    assert.match(JSON.stringify(await read()),/Live music/);
    assert.ok((await plan("edit",[{type:q,text:"mars"},{click:{role:"button",label:"Search"}}])).ok);
    assert.ok((await plan("video",[{click:{role:"hyperlink",label:"Live music",value:url+"watch?v=1&pp=abc"}}])).ok);
    current=url;
    const failed=await plan("url",[{navigate:url+"watch?v=1"},{verify:q}]);
    assert.equal(failed.ok,false);assert.ok(calls.includes("Page.navigateToHistoryEntry"),JSON.stringify(failed));assert.equal(reads,0);
    pid=999;await read();assert.equal(reads,1);
    assert.equal(f.nativeOps.some(s=>s.startsWith("--eyes")),false);
  }finally{globalThis.WebSocket=original;f.eyes.close();await f.service.close();f.cleanup();}
});

test("T1119 one plan selects only a unique Chrome HWND, observes, fences and executes once",async()=>{
  const f=await fixture(true,()=>({executable:"chrome.exe",args:[]}),undefined,true,undefined,undefined,
    "Check the existing Chrome window",undefined,undefined,{nativePlan:true});
  try {
    let generation=1;
    f.driver.cursorHostGeneration=()=>generation;
    f.driver.readStructure=async()=>assert.fail("Unexpected pre-program tree walk");
    const chrome={pid:123,windowId:"456",title:"Chrome",width:900,height:600,processName:"chrome.exe",zOrder:0};
    const q={role:"edit",label:"Search"};
    const call=(operationId:string)=>f.service.eyes!(f.identity.token,f.task.id,{operationId,appId:"chrome",timeoutMs:4800,
      steps:[{navigate:"https://www.youtube.com/"},{waitFor:q},{type:q,text:"mars"},{verify:{...q,value:"mars"}}]});
    f.setVisibleWindows([chrome,{...chrome,windowId:"999"}]);
    f.setForegroundWindow(888,"222");
    await assert.rejects(call("ambiguous"),/multiple windows/i);
    f.setVisibleWindows([chrome]);
    f.setForegroundWindow(123,"456");
    const response=await call("chrome");
    assert.ok(response.ok,JSON.stringify(response));
    assert.deepEqual(f.nativeOps.filter(x=>x.startsWith("--eyes")),["--eyes 123 456 --plan"]);
    const shown=f.cursorEvents.length;
    generation++;
    await new Promise(resolve=>setTimeout(resolve,650));
    assert.deepEqual(f.cursorEvents.slice(shown),["show:session-one"]);
  }finally{f.eyes.close();await f.service.close();f.cleanup();}
});

test("T1194 restores and attaches the sole small minimized Chrome when its tab title changed",async()=>{
  const f=await fixture(true,()=>({executable:"chrome.exe",args:[]}));
  try{
    f.setVisibleWindows([{pid:321,windowId:"789",title:"M9R Engineering Audit - Google Gemini - Google Chrome",
      processName:"chrome.exe",width:72,height:50,minimized:true}]);
    const selected=await f.service.launch(f.identity.token,f.task.id,"chrome","owner-preview","restore-small",
      {selectExisting:true,windowTitle:"New Tab - Google Chrome"});
    assert.ok(selected.appWindowHandle && selected.reused && selected.foregroundConfirmed);
    assert.deepEqual(f.presentedWindows,[{pid:321,windowId:"789"}]);
    assert.equal(f.creations(),0);
  }finally{await f.service.close();f.cleanup();}
});

test("typed exact title sharing rejects duplicates and drift and recovers without restart",async()=>{
  const f=await fixture(true,()=>({executable:"chrome.exe",args:[]}));
  const win={pid:123,windowId:"456",title:"Notes - Google Chrome",processName:"chrome.exe",width:800,height:600,zOrder:0};
  try {
    const selection=windowSelection('@codex /view chrome "Notes - Google Chrome" Inspect',"codex")!;
    const share=()=>f.service.initialWindow(f.identity.token,f.task.id,selection);
    let captures=0;
    Object.assign(f.driver,{capture:async()=>{
      if(++captures===1)f.setVisibleWindows([{...win,title:win.title+" private"}]);
      return {dataUrl:"data:image/png;base64,iVBORw0KGgo=",width:800,height:600,capturedAt:new Date().toISOString()};
    }});
    f.setVisibleWindows([win,{...win,windowId:"789"}]);
    await assert.rejects(share(),/unique/);
    f.setVisibleWindows([{...win,title:win.title+" private"}]);
    await assert.rejects(share(),/unique/);
    assert.equal(captures,0);
    f.setVisibleWindows([win]);
    await assert.rejects(share(),/changed/);
    f.setVisibleWindows([win]);
    assert.ok((await share()).appWindowHandle);
    assert.equal(captures,2);
  } finally {await f.service.close();f.cleanup();}
});

test("initial window sharing pins the HWND and refuses a changed title before delivery",async()=>{
  const f=await fixture(true,()=>({executable:"chrome.exe",args:[]}));
  const win={pid:123,windowId:"456",title:"Notes - Google Chrome",processName:"chrome.exe",width:800,height:600,zOrder:0};
  const share=(windowId="456")=>f.service.initialWindow(f.identity.token,f.task.id,{appId:"chrome",windowTitle:"Notes",windowId});
  let changed=true, stale=false;
  try {
    f.setVisibleWindows([win]);
    await assert.rejects(share("987"),/No existing/);
    assert.equal(f.presentedWindows.length,0);
    Object.assign(f.driver,{capture:async()=>{
      if(changed)f.setVisibleWindows([{...win,title:"Other tab"}]);
      return {dataUrl:"data:image/png;base64,iVBORw0KGgo=",width:800,height:600,capturedAt:new Date(stale?0:Date.now()).toISOString()};
    }});
    await assert.rejects(share(),/changed before sharing/);
    f.setVisibleWindows([win]); changed=false;
    stale=true;
    await assert.rejects(share(),/stale/);
    stale=false;
    const preview=await share();
    assert.equal(preview.image,"data:image/png;base64,iVBORw0KGgo=");
    assert.ok(preview.appWindowHandle);
  } finally {await f.service.close();f.cleanup();}
});

test("Cut 3 duplicate titles bind only the exact foreground window",async()=>{
  const f=await fixture(true,()=>({executable:"chrome.exe",args:[]}));
  const win={pid:123,windowId:"456",title:"New Tab",processName:"chrome.exe",width:800,height:600,zOrder:0};
  try{
    f.setVisibleWindows([win,{...win,windowId:"789",zOrder:1}]);
    const select=(op:string)=>f.service.launch(f.identity.token,f.task.id,"chrome","owner-preview",op,{selectExisting:true,windowTitle:"New Tab"});
    f.setForegroundWindow(123,"789");await select("active");
    assert.deepEqual(f.presentedWindows,[{pid:123,windowId:"789"}]);
    f.setForegroundWindow(321,"321");await assert.rejects(select("ambiguous"),/multiple windows/i);
  }finally{await f.service.close();f.cleanup();}
});

test("owner-preview existing selection prefers the matching foreground HWND, then the topmost matching window", async () => {
  const f = await fixture(true, () => ({ executable: "notepad.exe", args: [] }));
  const first = { pid: 123, windowId: "456", title: "Notes", width: 600, height: 400, processName: "notepad.exe", zOrder: 0 };
  const second = { ...first, windowId: "789", title: "Draft", zOrder: 1 };
  try {
    f.setVisibleWindows([first, second]);
    f.setForegroundWindow(100, "999");
    const select = (operationId: string) => f.service.launch(f.identity.token, f.task.id, "notepad", "owner-preview", operationId, { selectExisting: true });
    const topmost = await select("multiple-notepad");
    assert.equal(topmost.reused, true);
    assert.deepEqual(f.presentedWindows, [{ pid: first.pid, windowId: first.windowId }], "without a matching foreground window, the topmost exact match is selected");
    f.setForegroundWindow(second.pid, second.windowId);
    await select("foreground-notepad");
    assert.deepEqual(f.presentedWindows.at(-1), { pid: second.pid, windowId: second.windowId }, "a matching foreground window is the most recently active candidate");
    f.setVisibleWindows([{ ...second, minimized: true }]);
    const result = await select("minimized-notepad");
    assert.equal(result.reused, true);
    assert.deepEqual(f.presentedWindows.at(-1), { pid: second.pid, windowId: second.windowId });
  } finally { await f.service.close(); f.cleanup(); }
});

test("Section 6-5: an owner-preview launch asks the driver only to bring the window forward and returns no capture", async () => {
  const f = await fixture(true, () => ({ executable: "notepad.exe", args: [] }));
  try {
    f.setVisibleWindows([{ pid: 123, windowId: "456", title: "Notes", width: 600, height: 400, processName: "notepad.exe" }]);
    const options: unknown[] = [];
    const original = f.driver.focusWindow;
    f.driver.focusWindow = (async (...args: Parameters<typeof original>) => { options.push(args[2]); return original(...args); }) as typeof original;
    const launched = await f.service.launch(f.identity.token, f.task.id, "notepad", "owner-preview", "launch-no-walk");
    assert.ok(launched.appWindowHandle);
    assert.equal(launched.foregroundConfirmed, true);
    assert.deepEqual(options, [{ captureAfter: false }]);
    assert.equal(Object.hasOwn(launched, "capture"), false);
  } finally { await f.service.close(); f.cleanup(); }
});

test("Notch submit retains the deep viewport and revalidates the prior HWND",async()=>{
  const f=await fixture(true,undefined,undefined,true);
  try{
    const win={pid:123,windowId:"456",title:"M9R project - Browser",width:1280,height:720,className:"Chrome_WidgetWin_1"};
    const fg=f.eyes.foreground;
    fg.update({window:{...win,bounds:[0,0,1280,720]},controls:Array.from({length:120},(_,i)=>({key:String(i),role:"edit",name:"field"+i,focus:false,rect:{x:5,y:i*20,width:70,height:18}}))});
    f.setVisibleWindows([win]);f.setForegroundWindow(99001,"9999");
    assert.ok((await f.service.prepare(f.identity.token,f.task.id,"background",{bindForeground:true})).hasAnchor);
    assert.equal(fg.snapshot().controls.length,36);
    assert.deepEqual(f.presentedWindows,[]);
  }finally{await f.service.close();f.eyes.close();f.cleanup();}
});

test("explicit background foreground-binding only observes and shares the exact HWND under the real fence", async () => {
  const f = await fixture(true, undefined, undefined, true);
  try {
    const first = await f.service.prepare(f.identity.token, f.task.id, "background", { bindForeground: true });
    const peer = await f.store.issueIdentity("codex", "codex", "session-two");
    const task = (await f.store.addTask({ from: "you", to: "codex", goal: "Other field", origin: "human_typed", idempotencyKey: "shared-field", targetSession: "session-two" })).task;
    const second = await f.service.prepare(peer.token, task.id, "background", { bindForeground: true });
    assert.equal(first.hasAnchor, true); assert.equal(second.hasAnchor, true);
    assert.notEqual(first.name, second.name);
    assert.deepEqual(f.presentedWindows, [], "observation never raises or presents the app");
    assert.ok(f.nativeOps.every((op) => op === "currentForegroundWindow" || op === "inspect"));
    const registry = JSON.parse(readFileSync(join(f.root, "windows-stages.json"), "utf8")) as { stages: Array<{ fencedBinding?: boolean }> };
    assert.ok(registry.stages.every((stage) => stage.fencedBinding));
    const unfenced = createTaskDesktopStageService({ store: f.store, driver: f.driver,
      readPolicy: () => ({ handles: ["codex"], controlHandles: ["codex"] }),
      stage: { platform: "win32", env: {}, invokeNative: async (request) => ({ ok: true, window: { pid: Number(request.pid), windowId: String(request.windowId) } }) } });
    try {
      await assert.rejects(unfenced.act(f.identity.token, f.task.id, { kind: "type", text: "must not dispatch", view: "app" }, "background", undefined, undefined, undefined, first.appWindowHandle),
        (error) => error instanceof DesktopInputNotDispatchedError && error.code === "target-identity");
    } finally { await unfenced.close(); }
  } finally { await f.service.close(); f.cleanup(); }
});

test("native stage revisions stay scoped to the observed surface and reject another agent's unseen edit", async () => {
  const f = await fixture(true, undefined, undefined, true, { processAlive: () => true });
  let edits = 0;
  const proof = () => ({ capture: { dataUrl: "data:image/png;base64,eA==", width: 1280, height: 720, capturedAt: new Date().toISOString() },
    outcome: { status: "confirmed" as const } });
  f.driver.typeText = async () => { edits++; return proof(); };
  try {
    const attached = await f.service.prepare(f.identity.token, f.task.id, "owner-preview", { bindForeground: true });
    const capture = () => f.service.act(f.identity.token, f.task.id, { kind: "capture", view: "app" }, "owner-preview", undefined, undefined, undefined, attached.appWindowHandle);
    const edit = () => f.service.act(f.identity.token, f.task.id, { kind: "type", view: "app", text: "x" }, "owner-preview", undefined, undefined, undefined, attached.appWindowHandle);
    await capture();
    await edit();
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await f.service.act(f.identity.token, f.task.id, { kind: "capture", view: "desktop" }, "owner-preview");
    await edit(); // the desktop's revision must not replace the app's revision
    const peer = await f.store.issueIdentity("codex", "codex", "revision-peer");
    const task = (await f.store.addTask({ from: "you", to: "codex", goal: "Edit the shared app", origin: "human_typed",
      targetSession: "revision-peer", idempotencyKey: "revision-peer" })).task;
    const peerAttachment = await f.service.prepare(peer.token, task.id, "owner-preview", { bindForeground: true });
    await f.service.act(peer.token, task.id, { kind: "capture", view: "app" }, "owner-preview", undefined, undefined, undefined, peerAttachment.appWindowHandle);
    await f.service.act(peer.token, task.id, { kind: "type", view: "app", text: "peer" }, "owner-preview", undefined, undefined, undefined, peerAttachment.appWindowHandle);
    await assert.rejects(edit(), /revision is stale/);
    assert.equal(edits, 3, "the unseen peer edit must refuse before dispatch");
    await capture();
    await edit();
    assert.equal(edits, 4, "a fresh app observation enables the next action");
  } finally { await f.service.close(); f.cleanup(); }
});

test("transient cursor policy reads do not close the agent overlay until three consecutive failures", async () => {
  let policyUnavailable = false;
  const f = await fixture(false, undefined, () => {
    if (policyUnavailable) throw new Error("transient policy read failure");
    return { handles: ["codex"] };
  });
  // The cursor-hide reconcile loop runs on its own 250ms timer (split from the
  // unrelated, slower reapRevokedGrants() timer), so one 300ms wait reliably
  // spans exactly one reconcile tick here.
  const waitForReaperTick = () => new Promise((resolve) => setTimeout(resolve, 300));
  try {
    await f.store.registerEndpoint({ provider: "codex", sessionId: "session-one" });
    const shown = await f.service.primeCursor(f.identity.token, f.task.id);
    assert.equal(shown.shown, true);
    assert.deepEqual(f.cursorEvents, ["show:session-one"]);
    policyUnavailable = true;
    await waitForReaperTick();
    assert.deepEqual(f.cursorEvents, ["show:session-one"]);
    await waitForReaperTick();
    assert.deepEqual(f.cursorEvents, ["show:session-one"]);
    await waitForReaperTick();
    assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one"]);
  } finally {
    await f.service.close();
    f.cleanup();
  }
});

test("a cursor is force-reaped once it outlives the safety-net bound even if its task never reaches a terminal state", async () => {
  // A task stuck forever in a non-terminal lifecycle state (e.g. "acknowledged" with no further
  // provider activity) never makes taskActive() go false, so the ordinary reap path above never fires.
  // The safety net must still close the cursor once it has clearly outlived any legitimate task.
  const f = await fixture(true, undefined, undefined, false, undefined, 300);
  const waitPastBound = () => new Promise((resolve) => setTimeout(resolve, 600));
  try {
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await f.service.act(f.identity.token, f.task.id, { kind: "cursor", x: 12, y: 15 }, "owner-preview");
    assert.deepEqual(f.cursorEvents, ["show:session-one"]);
    // The task is left deliberately unfinished: no markDelivered/recordTaskResult, so taskActive() stays true.
    await waitPastBound();
    assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one"],
      "the stuck task's cursor is reaped by age alone, independent of its lifecycle state");
  } finally { await f.service.close(); f.cleanup(); }
});

test("a cursor is reaped promptly once its receipt is paused/failed/uncertain, without waiting for the age safety net", async () => {
  // Before this fix, taskActive() only excluded a "canceled" receipt, so a task whose receipt moved to
  // "paused"/"failed"/"uncertain" (none of which RECEIPT_TRANSITIONS ever lets resume active work --
  // inbox-core.ts) kept its cursor until the unrelated age-based safety net fired. The safety-net bound
  // here is deliberately huge so only the receipt-state check below can explain a prompt reap.
  const f = await fixture(true, undefined, undefined, false, undefined, 10_000_000);
  const waitForReaperTick = () => new Promise((resolve) => setTimeout(resolve, 600));
  try {
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await f.service.act(f.identity.token, f.task.id, { kind: "cursor", x: 12, y: 15 }, "owner-preview");
    assert.deepEqual(f.cursorEvents, ["show:session-one"]);
    await f.store.pauseTask(f.task.id);
    await waitForReaperTick();
    assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one"],
      "a paused receipt alone must reap the cursor well before the huge age safety net could ever fire");
  } finally { await f.service.close(); f.cleanup(); }
});

test("a cursor is reaped promptly when its task authorization is revoked after priming", async () => {
  const f = await fixture(true, undefined, undefined, false, undefined, 10_000_000);
  const waitForReaperTick = () => new Promise((resolve) => setTimeout(resolve, 600));
  try {
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await f.service.act(f.identity.token, f.task.id, { kind: "cursor", x: 12, y: 15 }, "owner-preview");
    assert.deepEqual(f.cursorEvents, ["show:session-one"]);

    await f.store.setApproval(f.task.id, "denied");
    await waitForReaperTick();
    assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one"],
      "revoking task approval must remove its presentation promptly instead of leaving it until the age safety net");
  } finally { await f.service.close(); f.cleanup(); }
});

test("a cursor is never primed in the first place for a task whose receipt is already paused/failed/uncertain", async () => {
  // resolveCursorTarget() only excluded a "canceled" receipt, while taskActive() in this same file (the
  // reaper's own reference predicate, confirmed correct by the two tests above) also excludes "failed",
  // "uncertain", and "paused". Priming could show a cursor for a task every other part of
  // the system -- window claims, action routing, the reaper itself -- already treated as dead.
  const f = await fixture(false);
  try {
    await f.store.registerEndpoint({ provider: "codex", sessionId: "session-one" });
    await f.store.markDelivered([f.task.id], f.identity.sessionId);
    await f.store.pauseTask(f.task.id);
    const paused = await f.service.primeCursor(f.identity.token, f.task.id);
    assert.equal(paused.shown, false);
    assert.deepEqual(f.cursorEvents, [], "a paused receipt must refuse the prime outright, not show then immediately reap");

    const uncertainTask = (await f.store.addTask({ from: "you", to: "codex", goal: "Second stage", origin: "human_typed",
      idempotencyKey: "uncertain-prime", targetSession: "session-one" })).task;
    await f.store.markDelivered([uncertainTask.id], f.identity.sessionId);
    await f.store.recordTaskResult(f.identity.token, uncertainTask.id, "Partial check.", { status: "incomplete", remainingWork: ["Finish."] });
    assert.equal(f.store.getTask(uncertainTask.id)?.receipt?.state, "uncertain");
    const uncertain = await f.service.primeCursor(f.identity.token, uncertainTask.id);
    assert.equal(uncertain.shown, false);
    assert.deepEqual(f.cursorEvents, [], "an uncertain receipt must refuse the prime the same way");
  } finally { await f.service.close(); f.cleanup(); }
});

test("re-priming the same still-running task does not reset the safety-net age, but a genuinely new task does", async () => {
  const f = await fixture(true, undefined, undefined, false, undefined, 300);
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await f.service.act(f.identity.token, f.task.id, { kind: "cursor", x: 12, y: 15 }, "owner-preview");
    await wait(200);
    // Re-priming the same task (e.g. a second action in the same turn) must not push its age back out.
    await f.service.primeCursor(f.identity.token, f.task.id);
    await wait(400);
    assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one"],
      "re-priming the same task does not reset the age the safety net measures against");
  } finally { await f.service.close(); f.cleanup(); }
});

test("task completion removes the persistent cursor but preserves the agent-session native input stream", async () => {
  const closedInputStreams: string[] = [];
  const f = await fixture(true, undefined, undefined, false, { onCloseInputStream: (streamId) => closedInputStreams.push(streamId) });
  const waitForReaperTick = () => new Promise((resolve) => setTimeout(resolve, 2_100));
  try {
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await f.service.act(f.identity.token, f.task.id, { kind: "cursor", x: 12, y: 15 }, "owner-preview");
    assert.deepEqual(f.cursorEvents, ["show:session-one"]);
    assert.equal(f.service.inputStreamSnapshot().length, 1);

    await f.store.markDelivered([f.task.id], f.identity.sessionId);
    assert.equal((await f.store.recordTaskResult(f.identity.token, f.task.id, "Done", { status: "completed", remainingWork: [] })).ok, true);
    await waitForReaperTick();

    assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one"],
      "a terminal task reaps its marker instead of leaving it on screen");
    assert.deepEqual(closedInputStreams, [], "task completion must not tear down the agent's persistent native stream");
    assert.equal(f.service.inputStreamSnapshot().length, 1, "the logical session lane remains reusable for the agent's next task");
  } finally { await f.service.close(); f.cleanup(); }
});

test("an old task's pending cursor hide cannot discard a follow-up task's cleanup ownership", async () => {
  const f = await fixture(true);
  let release = () => {};
  let hiding = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let first = true;
  f.driver.closeAgentCursor = async identity => {
    if (first) { first = false; hiding = true; await gate; }
    f.cursorEvents.push(`close:${identity.sessionId}`);
  };
  const settle = () => new Promise(resolve => setTimeout(resolve, 600));
  try {
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await new Promise(resolve => setImmediate(resolve));
    await f.store.markDelivered([f.task.id], "session-one");
    assert.equal((await f.store.recordTaskResult(f.identity.token, f.task.id, "Done", { status: "completed", remainingWork: [] })).ok, true);
    for (let i = 0; i < 100 && !hiding; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(hiding, true);
    const next = (await f.store.addTask({ from: "you", to: "codex", goal: "Follow-up", origin: "human_typed", targetSession: "session-one", idempotencyKey: "hide-race" })).task;
    await f.service.prepare(f.identity.token, next.id, "owner-preview");
    await new Promise(resolve => setImmediate(resolve));
    release();
    await settle();
    assert.ok(f.cursorEvents.filter(event => event === "show:session-one").length >= 3, "a late hide reasserts the newer task's marker");
    assert.equal(f.cursorEvents.filter(event => event === "close:session-one").length, 1, "the active follow-up is not reaped");
    await f.store.markDelivered([next.id], "session-one");
    assert.equal((await f.store.recordTaskResult(f.identity.token, next.id, "Follow-up done", { status: "completed", remainingWork: [] })).ok, true);
    await settle();
    assert.equal(f.cursorEvents.filter(event => event === "close:session-one").length, 2, "the follow-up remains tracked and clears on completion");
  } finally { release(); await f.service.close(); f.cleanup(); }
});

test("one agent's completion clears only its cursor while its teammate continues", async () => {
  const f = await fixture(true, undefined, () => ({ handles: ["codex", "claude"], controlHandles: ["codex", "claude"] }));
  try {
    const peer = await f.store.issueIdentity("claude", "claude-code", "claude-working");
    const task = (await f.store.addTask({ from: "you", to: "claude", goal: "Keep working", origin: "human_typed", targetSession: "claude-working", idempotencyKey: "peer-working" })).task;
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await f.service.prepare(peer.token, task.id, "owner-preview");
    await new Promise(resolve => setImmediate(resolve));
    await f.store.markDelivered([f.task.id], "session-one");
    await f.store.recordTaskResult(f.identity.token, f.task.id, "Done", { status: "completed", remainingWork: [] });
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.ok(f.cursorEvents.includes("close:session-one"));
    assert.equal(f.cursorEvents.includes("close:claude-working"), false);
    await f.store.markDelivered([task.id], "claude-working");
    await f.store.recordTaskResult(peer.token, task.id, "Done", { status: "completed", remainingWork: [] });
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.ok(f.cursorEvents.includes("close:claude-working"));
  } finally { await f.service.close(); f.cleanup(); }
});

test("a follow-up task re-shows its cursor after the prior task cleaned it up", async () => {
  const f = await fixture(true);
  const waitForReaperTick = () => new Promise((resolve) => setTimeout(resolve, 2_100));
  try {
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(f.cursorEvents, ["show:session-one"]);

    await f.store.markDelivered([f.task.id], f.identity.sessionId);
    assert.equal((await f.store.recordTaskResult(f.identity.token, f.task.id, "Done", { status: "completed", remainingWork: [] })).ok, true);
    await waitForReaperTick();
    assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one"]);

    const next = (await f.store.addTask({ from: "you", to: "codex", goal: "Next task", origin: "human_typed",
      idempotencyKey: "cursor-follow-up", targetSession: "session-one" })).task;
    await f.service.prepare(f.identity.token, next.id, "owner-preview");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one", "show:session-one"],
      "the next task is not suppressed by the previous task's presentation cache");
  } finally { await f.service.close(); f.cleanup(); }
});

test("task timing persists native subphase labels, operation correlation, and fractional duration", async () => {
  const f = await fixture();
  try {
    const accepted = f.store.recordStageTiming(f.task.id, {
      phase: "input-dispatch",
      startedAt: "2026-11-05T12:00:00.000Z",
      endedAt: "2026-11-05T12:00:00.004Z",
      durationMs: 4.37,
      status: "ok",
      operationId: "action-7",
      stageName: "agent-abcdef0123456789abcdef01",
      cached: true,
      detail: "route=native",
    });
    assert.equal(accepted, true);
    await f.store.flushStageTiming();
    assert.deepEqual(f.store.getTask(f.task.id)?.stageTiming?.at(-1), {
      phase: "input-dispatch",
      startedAt: "2026-11-05T12:00:00.000Z",
      endedAt: "2026-11-05T12:00:00.004Z",
      durationMs: 4.37,
      status: "ok",
      operationId: "action-7",
      stageName: "agent-abcdef0123456789abcdef01",
      cached: true,
      detail: "route=native",
    });
  } finally { f.cleanup(); }
});

test("task timing persists cursor overlay host timings", async () => {
  const f = await fixture();
  try {
    assert.equal(f.store.recordStageTiming(f.task.id, {
      phase: "cursor-overlay",
      startedAt: "2026-11-09T12:00:00.000Z",
      endedAt: "2026-11-09T12:00:00.012Z",
      durationMs: 12,
      status: "ok",
      detail: "renderer=m9r;screenPoint=verified;visible=true",
    }), true);
    await f.store.flushStageTiming();
    assert.equal(f.store.getTask(f.task.id)?.stageTiming?.at(-1)?.phase, "cursor-overlay");
    assert.equal(f.store.getTask(f.task.id)?.stageTimingSummary?.["cursor-overlay"]?.totalDurationMs, 12);
  } finally { f.cleanup(); }
});

test("task timing keeps full per-phase aggregates after raw event history reaches its cap", async () => {
  const f = await fixture();
  try {
    for (let i = 1; i <= 300; i++) {
      assert.equal(f.store.recordStageTiming(f.task.id, {
        phase: "input-dispatch",
        startedAt: new Date(Date.UTC(2026, 10, 5, 12, 0, i)).toISOString(),
        endedAt: new Date(Date.UTC(2026, 10, 5, 12, 0, i)).toISOString(),
        durationMs: i,
        status: i % 10 === 0 ? "error" : "ok",
      }), true);
    }
    await f.store.flushStageTiming();

    const recorded = f.store.getTask(f.task.id)!;
    assert.equal(recorded.stageTiming?.length, 256, "raw event retention remains bounded");
    assert.equal(recorded.stageTiming?.[0]?.durationMs, 45, "raw events retain the most recent tail");
    assert.deepEqual(recorded.stageTimingSummary?.["input-dispatch"], {
      count: 300,
      totalDurationMs: 45_150,
      maxDurationMs: 300,
      errorCount: 30,
    });
    assert.equal(recorded.stageTimingSummaryStartedAt, "2026-11-05T12:00:01.000Z");
    assert.equal(recorded.stageTimingSummaryMayBeIncomplete, false);
  } finally { f.cleanup(); }
});

test("a stalled cursor compositor cannot delay stage preparation or dispatch", async () => {
  const f = await fixture(true);
  try {
    f.driver.showAgentCursor = async () => new Promise<never>(() => {});
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await f.service.act(f.identity.token, f.task.id, { kind: "cursor", x: 12, y: 15 }, "owner-preview");
    assert.equal(f.desktopActions.filter((action) => action.kind === "cursor").length, 1);
  } finally { f.cleanup(); }
});

test("a cursor the reaper deletes while ensureCursorPrimed's own show() is still pending does not linger untracked forever", async () => {
  // prepare()'s authorize() call adds the activeAgentCursors entry, then ensureCursorPrimed starts
  // showAgentCursor without awaiting it to completion before prepare() itself returns. The 250ms
  // reaper runs concurrently and, once taskActive() goes false, deletes that entry and hides the
  // cursor -- even if showAgentCursor is still mid-flight. Before this fix, show()'s own completion
  // handler only acted when an activeAgentCursors entry for this key still existed; with none left
  // (the reaper already deleted it), it recorded nothing at all, leaving the cursor that just came
  // back visible from this call with no entry anywhere and nothing to ever reap it again -- the
  // reaper only iterates keys present in activeAgentCursors. Reproduce exactly that interleaving.
  const f = await fixture(true, undefined, undefined, false, undefined, 10_000_000);
  let resolveShow: (() => void) | undefined;
  f.driver.showAgentCursor = async (_stageName: string, cursorIdentity: { handle: string; sessionId: string }) => {
    f.cursorEvents.push(`show:${cursorIdentity.sessionId}`);
    await new Promise<void>((resolve) => { resolveShow = resolve; });
    return { label: "", visible: true };
  };
  try {
    // prepare() primes the cursor as an un-awaited background side effect (proven by the
    // "a stalled cursor compositor cannot delay stage preparation or dispatch" test above,
    // where prepare() itself resolves even though showAgentCursor hangs forever).
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(f.cursorEvents, ["show:session-one"]);
    // Task completes while showAgentCursor is still awaiting resolveShow above.
    await f.store.markDelivered([f.task.id], f.identity.sessionId);
    assert.equal((await f.store.recordTaskResult(f.identity.token, f.task.id, "Done", { status: "completed", remainingWork: [] })).ok, true);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one"],
      "the reaper reaps the completed task's entry while show() is still in flight");
    resolveShow?.();
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one", "close:session-one"],
      "the cursor that came back visible from the stale show() must still be reaped on the next tick, not left untracked");
  } finally { await f.service.close(); f.cleanup(); }
});

test("a completed task's cursor is hidden immediately on the committed task-ended event, not after waiting for the poll", async () => {
  // Before Batch 2 of the 2026-12-08 stale-state audit, the only detection path was the 250ms poll
  // plus its CURSOR_REAP_AFTER_INACTIVE_TICKS debounce (2 ticks => up to ~500ms). The event-driven
  // fast path added in task-desktop-stage.ts's reapEndedTaskCursorsNow() should close it far sooner
  // than that -- well under one poll tick -- because it reacts to the commit itself, not a sample.
  const f = await fixture(true);
  try {
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(f.cursorEvents, ["show:session-one"]);
    await f.store.markDelivered([f.task.id], f.identity.sessionId);
    const startedAt = Date.now();
    assert.equal((await f.store.recordTaskResult(f.identity.token, f.task.id, "Done", { status: "completed", remainingWork: [] })).ok, true);
    // Poll just the event loop, not a timer -- the fast path has no setTimeout/setInterval of its own.
    while (f.cursorEvents.length < 2 && Date.now() - startedAt < 200) await new Promise((resolve) => setImmediate(resolve));
    const elapsedMs = Date.now() - startedAt;
    assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one"]);
    assert.ok(elapsedMs < 100, `expected the event-driven fast path to close well under one 250ms poll tick, took ${elapsedMs}ms`);
  } finally { await f.service.close(); f.cleanup(); }
});

test("an agent's cursor retracts as soon as its own task ends, and a teammate's later messages never bring it back", async () => {
  // Live T853: Codex reported its part unfinished-but-done-for-now while Claude's update and result were still arriving.
  const f = await fixture(true);
  try {
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(f.cursorEvents, ["show:session-one"]);
    await f.store.markDelivered([f.task.id], f.identity.sessionId);
    const peer = async (key: string) => (await f.store.addTask({ from: "claude", to: "codex", goal: "Verdict written.", origin: "agent_initiated",
      standingRuleApplies: true, targetSession: f.identity.sessionId, replyToTaskId: f.task.id, idempotencyKey: key })).task;
    await peer("retract-update");
    await f.store.recordTaskResult(f.identity.token, f.task.id, "Price sent.", { status: "incomplete", remainingWork: ["Verify the verdict."] });
    const result = await peer("retract-result");
    await f.store.markDelivered([result.id], f.identity.sessionId);
    await new Promise((resolve) => setTimeout(resolve, 700));
    assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one"]);
  } finally { await f.service.close(); f.cleanup(); }
});

for (const [outcome, dispatch, receiptState] of [
  ["applied", (): void => undefined, "applied"],
  ["uncertain", () => { throw new Error("driver connection dropped"); }, "uncertain"],
  ["not dispatched", () => { throw new DesktopInputNotDispatchedError("target moved", "target-identity"); }, undefined],
] as const) {
  test(`a locked database cannot strand an ${outcome} action's receipt and refuse the task's result`, async () => {
    // Live T865: one Calculator press returned while another process held the database past the lock wait. Its
    // receipt stayed "running", so every later result was refused with 400 and the cursor never left the screen.
    const f = await fixture(true, undefined, undefined, false, undefined, undefined, undefined, undefined, "sqlite", { lockWaitMs: 20 });
    const competing = new DatabaseSync(join(f.root, "state.db"));
    let unlocked: Promise<void> | undefined;
    const { moveDesktopCursor } = f.driver;
    f.driver.moveDesktopCursor = async (...args) => {
      competing.exec("BEGIN IMMEDIATE");
      unlocked = new Promise((resolve) => setTimeout(() => { competing.exec("ROLLBACK"); resolve(); }, 400));
      const moved = await moveDesktopCursor(...args);
      dispatch();
      return moved;
    };
    try {
      await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
      await new Promise((resolve) => setImmediate(resolve));
      await f.store.markDelivered([f.task.id], f.identity.sessionId);
      const acted = await f.service.act(f.identity.token, f.task.id, { kind: "cursor", x: 8, y: 9 }, "owner-preview", "locked-receipt")
        .catch((error: Error) => error) as { operationReceipt?: { status?: string } };
      assert.ok(unlocked, "the action must reach the driver");
      await unlocked;
      const receipts = () => competing.prepare("SELECT json_extract(value,'$.state') AS state FROM operation_receipts WHERE kind='stageOperations'").all().map(row => row.state);
      const result = await applyAgentMcpStoreMutation(f.store, { action: "result", token: f.identity.token, taskId: f.task.id,
        summary: "Verdict written.", completion: { status: "completed" } });
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.deepEqual(receipts(), receiptState ? [receiptState] : []);
      if (outcome === "applied") assert.equal(acted.operationReceipt?.status, "applied");
      else assert.ok(acted instanceof Error);
      assert.equal(f.store.getTask(f.task.id)?.receipt?.state, "completed");
      await new Promise((resolve) => setTimeout(resolve, 700));
      assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one"]);
    } finally { await unlocked; competing.close(); await f.service.close(); f.cleanup(); }
  });
}

test("state file replacement retries transient Windows sharing errors, but surfaces persistent failures", () => {
  let calls = 0;
  const waits: number[] = [];
  renameStateFile("stage.tmp", "stage.json", {
    platform: "win32",
    rename: () => {
      calls += 1;
      if (calls < 3) throw Object.assign(new Error("temporary sharing lock"), { code: "EPERM" });
    },
    wait: (milliseconds) => waits.push(milliseconds),
  });
  assert.equal(calls, 3);
  assert.deepEqual(waits, [10, 30]);

  assert.throws(() => renameStateFile("stage.tmp", "stage.json", {
    platform: "win32",
    rename: () => { throw Object.assign(new Error("missing source"), { code: "ENOENT" }); },
    wait: () => assert.fail("permanent failures must not be retried"),
  }), /missing source/);
});

test("app names and renderer aliases are targeting references, not an app catalog", () => {
  for (const value of ["terminal", "MSI Center", "Microsoft PowerPoint", "C:\\Windows\\System32\\cmd.exe"]) assert.equal(isStageAppReference(value), true);
  for (const value of ["cmd && echo bad", "chrome\n--flag", "", "cmd;whoami"]) assert.equal(isStageAppReference(value), false);
  assert.equal(stageWindowMatchesApp({ pid: 1, windowId: "2", appName: "WindowsTerminal.exe", title: "Windows PowerShell" }, { executable: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", args: [] }), false);
  assert.equal(stageWindowMatchesApp({ pid: 1, windowId: "2", appName: "Other.exe", title: "Windows PowerShell" }, { executable: "powershell.exe", args: [] }), false);
});

test("Windows app discovery searches pinned taskbar shortcuts", () => {
  assert.ok(WINDOWS_APP_DISCOVERY_SCRIPT.includes("User Pinned\\TaskBar"));
});

test("incomplete packaged renderer metadata stays ambiguous instead of crashing or guessing an executable", async () => {
  await assert.rejects(discoverInstalledWindowsApp("Editor", async () => JSON.stringify([
    { executable: "C:\\Windows\\explorer.exe", args: ["shell:AppsFolder\\Family!App"] },
    { executable: "C:\\Windows\\System32\\editor.exe", args: [] },
  ])), /multiple installed apps/);
});

test("app launches use the task project cwd and never inherit Windows System32", () => {
  const home = join(tmpdir(), "m9r-app-home");
  const project = join(home, "project");
  const isDirectory = (path: string) => path === home || path === project;
  assert.equal(stageAppLaunchCwd(project, { env: { M9R_PROJECT_ROOT: home }, fallback: home, isDirectory }), project);
  assert.equal(stageAppLaunchCwd("relative-project", { env: { M9R_PROJECT_ROOT: home }, fallback: home, isDirectory }), home);
  assert.equal(stageAppLaunchCwd("C:\\Windows\\System32", { env: { M9R_PROJECT_ROOT: "C:\\Windows\\System32" }, fallback: home, isDirectory }), home);
  assert.equal(stageAppLaunchCwd(undefined, { env: {}, fallback: home, isDirectory }), home);
});

test("T1131 independent operations return the actual driver reason without a retry budget", async () => {
  const f = await fixture(true);
  try {
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    const calls: number[] = [];
    f.driver.describeDesktopTarget = async () => {
      calls.push(1);
      throw new DesktopInputNotDispatchedError("fixture", calls.length === 1 ? "driver-refused" : "foreground-lease");
    };
    const click = (x: number, id: string) => f.service.act(f.identity.token, f.task.id,
      { kind: "click", x, y: 10 }, "owner-preview", id);
    await assert.rejects(click(10,"one"), DesktopInputNotDispatchedError);
    for(const id of ["new-id","busy","retry","again"]) await assert.rejects(click(10,id), (e:unknown)=>
      e instanceof DesktopInputNotDispatchedError && e.code==="foreground-lease");
    assert.equal(calls.length,5);
  } finally { await f.service.close(); f.cleanup(); }
});

test("a native target inspection failure is returned immediately instead of becoming an approval wait", async () => {
  const f = await fixture(true);
  const failure = new Error("get_window_state: native inspection failed");
  f.driver.describeDesktopTarget = async () => { throw failure; };
  try {
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await assert.rejects(f.service.act(f.identity.token, f.task.id, { kind: "click", x: 10, y: 10 }, "owner-preview"),
      (error) => error instanceof Error && error.cause === failure && serializeStageFailure(error, "failed").dispatchState === "not-dispatched");
    assert.equal(f.desktopActions.some((action) => action.kind === "click"), false);
  } finally { f.cleanup(); }
});

test("approved task preparation is idempotent and does not invoke Windows desktop APIs", async () => {
  const f = await fixture();
  try {
    const [a, b] = await Promise.all([f.service.prepare(f.identity.token, f.task.id, "background"), f.service.prepare(f.identity.token, f.task.id, "background")]);
    assert.deepEqual(a, b);
    assert.equal(f.creations(), 0);
    assert.equal(f.retiredDesktopOpCount(), 0);
    assert.equal(JSON.stringify(a).includes("desktopId"), false);
    assert.equal(a.hasAnchor, false);
  } finally { f.cleanup(); }
});

test("omitted mode prepares owner-visible work without Windows desktop queries", async () => {
  const f = await fixture(true);
  try {
    const prepared = await f.service.prepare(f.identity.token, f.task.id);
    assert.equal(prepared.mode, "owner-preview");
    assert.match(prepared.name, /^preview-agent-[a-f0-9]{24}$/);
    assert.equal(f.creations(), 0, "normal task preparation must not create or query a Windows desktop");

    await f.service.act(f.identity.token, f.task.id, { kind: "cursor", x: 88, y: 144 });
    assert.deepEqual(f.desktopActions, [{ kind: "cursor", x: 88, y: 144 }], "an omitted action mode must use the owner-visible desktop driver");
    assert.equal(f.creations(), 0);
  } finally { f.cleanup(); }
});

test("a stage operation id makes a replay return its durable receipt without moving the cursor twice", async () => {
  const f = await fixture(true);
  try {
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    const first = await f.service.act(f.identity.token, f.task.id, { kind: "cursor", x: 88, y: 144 }, "owner-preview", "mcp-test:cursor-1") as {
      operationReceipt?: { status?: string };
    };
    const replay = await f.service.act(f.identity.token, f.task.id, { kind: "cursor", x: 88, y: 144 }, "owner-preview", "mcp-test:cursor-1") as {
      operationReceipt?: { status?: string };
      actionExecuted?: boolean;
    };

    assert.equal(f.desktopActions.filter((action) => action.kind === "cursor").length, 1);
    assert.equal(first.operationReceipt?.status, "applied");
    assert.equal(replay.operationReceipt?.status, "already_applied");
    assert.equal(replay.actionExecuted, false);
  } finally { f.cleanup(); }
});

test("same-size atomic state replacement cannot hide a settled operation behind a cached running receipt", async () => {
  const f = await fixture(true, undefined, undefined, false, undefined, undefined, undefined, undefined, "file");
  try {
    const operation = { handle: "codex", sessionId: "session-one", taskId: f.task.id,
      operationId: "same-size-receipt", fingerprint: "a".repeat(64) };
    await f.store.claimStageOperation(operation);
    const path = join(f.root, "state.json");
    const fixedTime = new Date("2026-11-16T00:00:00Z");
    utimesSync(path, fixedTime, fixedTime);
    assert.equal(f.store.inspectStageOperation(operation)?.state, "in_progress");
    const before = statSync(path);
    const next = JSON.parse(readFileSync(path, "utf8"));
    next.stageOperations[0].state = "applied"; // running/applied have equal byte lengths
    const replacement = join(f.root, "replacement.json");
    writeFileSync(replacement, JSON.stringify(next));
    utimesSync(replacement, fixedTime, fixedTime);
    renameStateFile(replacement, path);
    assert.equal(statSync(path).mtimeMs, before.mtimeMs);
    assert.equal(statSync(path).size, before.size);
    assert.equal(f.store.inspectStageOperation(operation)?.state, "applied");
    await f.store.claimStageOperation(operation);
    assert.equal(JSON.parse(readFileSync(path, "utf8")).stageOperations[0].state, "applied",
      "a subsequent write must not resurrect the cached running state");
  } finally { f.cleanup(); }
});

test("a stage operation id cannot be reused for a different action", async () => {
  const f = await fixture(true);
  try {
    await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    await f.service.act(f.identity.token, f.task.id, { kind: "cursor", x: 88, y: 144 }, "owner-preview", "mcp-test:conflict");
    await assert.rejects(
      f.service.act(f.identity.token, f.task.id, { kind: "cursor", x: 89, y: 144 }, "owner-preview", "mcp-test:conflict"),
      /already belongs to a different stage action/,
    );
    assert.equal(f.desktopActions.filter((action) => action.kind === "cursor").length, 1);
  } finally { f.cleanup(); }
});

test("an owner desktop app request reuses personal Chrome without creating another process or desktop", async () => {
  const f = await fixture(true, (root, appId) => {
    assert.equal(appId, "chrome");
    return { executable: join(root, "chrome.exe"), args: [] };
  });
  try {
    f.setVisibleWindows([
      { pid: 123, windowId: "456", appName: "chrome.exe", title: "Work Chrome", width: 1280, height: 720 },
      { pid: 321, windowId: "789", appName: "chrome.exe", title: "Active Personal Chrome", width: 960, height: 640 },
    ].map(({ appName, ...window }) => ({ ...window, processName: appName })));
    f.setForegroundWindow(321, "789");
    const opened = await f.service.launch(f.identity.token, f.task.id, "chrome");
    assert.equal(opened.reused, true);
    assert.deepEqual(f.presentedWindows.at(-1), { pid: 321, windowId: "789" }, "the exact foreground HWND wins over other eligible Chrome windows");
    assert.ok(f.nativeOps.includes("currentForegroundWindow"));
    const prepared = await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    assert.equal(prepared.hasAnchor, false, "desktop preparation keeps a separate stage from an app attachment");
    await assert.rejects(f.service.act(f.identity.token, f.task.id, { kind: "capture" }, "owner-preview"), /Set view=desktop/);
    assert.equal(f.desktopActions.length, 0, "an omitted target cannot dispatch to an app or the desktop");
    await f.service.act(f.identity.token, f.task.id, { kind: "capture", view: "desktop" }, "owner-preview");
    assert.equal(f.desktopActions.length, 1);
    await f.service.act(f.identity.token, f.task.id, { kind: "capture", view: "app" }, "owner-preview", undefined, undefined, undefined, opened.appWindowHandle);
    const next = (await f.store.addTask({ from: "you", to: "codex", goal: "Next app task", origin: "human_typed", targetSession: "session-one", idempotencyKey: "next-app" })).task;
    await f.service.act(f.identity.token, next.id, { kind: "capture", view: "app" }, "owner-preview", undefined, undefined, undefined, opened.appWindowHandle);
    assert.equal(f.creations(), 0, "launch reuse must not create or query a Windows desktop");
  } finally { f.cleanup(); }
});

test("a handoff and its plain result can join the owner's exact window across sessions", async () => {
  const f = await fixture(true, (root) => ({ executable: join(root, "chrome.exe"), args: [] }), undefined, true, { processAlive: () => true });
  try {
    f.setVisibleWindows([{ pid: 123, windowId: "456", processName: "chrome.exe", title: "Shared Chrome", width: 1280, height: 720 }]);
    await f.service.launch(f.identity.token, f.task.id, "chrome");
    const peer = await f.store.issueIdentity("codex", "codex", "handoff-session");
    const handoff = (await f.store.addTask({ from: "claude", to: "codex", goal: "Continue on the shared window",
      origin: "agent_initiated", targetSession: "handoff-session", standingRuleApplies: true, idempotencyKey: "window-handoff",
      a2a: { taskId: f.task.id, conversationId: "shared-conversation", messageId: "handoff-message",
        senderAgentId: "agent-claude", recipientAgentId: "agent-codex", replyDepth: 0, kind: "surface-handoff", summary: "Your turn" } })).task;
    await f.service.launch(peer.token, handoff.id, "chrome");
    const resultIdentity = await f.store.issueIdentity("codex", "codex", "result-session");
    const result = (await f.store.addTask({ from: "claude", to: "codex", goal: "The edit is ready to inspect",
      origin: "agent_initiated", targetSession: "result-session", standingRuleApplies: true, idempotencyKey: "window-result",
      parentTaskId: handoff.id, replyToTaskId: handoff.id })).task;
    const attached = await f.service.launch(resultIdentity.token, result.id, "chrome");
    await f.service.act(resultIdentity.token, result.id, { kind: "capture", view: "app" }, "owner-preview", undefined, undefined, undefined, attached.appWindowHandle);
    assert.deepEqual(f.presentedWindows, Array(3).fill({ pid: 123, windowId: "456" }));
    assert.equal(f.creations(), 0);
    const unrelatedIdentity = await f.store.issueIdentity("codex", "codex", "unrelated-session");
    const unrelated = (await f.store.addTask({ from: "you", to: "codex", goal: "Unrelated work",
      origin: "human_typed", targetSession: "unrelated-session", idempotencyKey: "unrelated-window-work" })).task;
    // Unrelated work may look at and click the shared window, but typing in it stays with the request that holds it.
    const joined = await f.service.launch(unrelatedIdentity.token, unrelated.id, "chrome");
    const unrelatedAct = (action: unknown) => f.service.act(unrelatedIdentity.token, unrelated.id, action, "owner-preview", undefined, undefined, undefined, joined.appWindowHandle);
    await unrelatedAct({ kind: "capture", view: "app" });
    for (const action of [{ kind: "type", view: "app", text: "x" }, { kind: "hotkey", view: "app", keys: ["Ctrl", "W"] },
      { kind: "click", view: "app", x: 1, y: 1, confirmFocusForeground: true }]) await assert.rejects(unrelatedAct(action), /already claimed/);
  } finally { f.cleanup(); }
});

test("window_status reports native bounds for the exact selected window without relaunching it", async () => {
  const f = await fixture(true, (root, appId) => {
    assert.equal(appId, "chrome");
    return { executable: join(root, "chrome.exe"), args: [] };
  });
  try {
    f.setVisibleWindows([{ pid: 321, windowId: "789", processName: "chrome.exe", title: "Personal Chrome", width: 960, height: 640 }]);
    f.setForegroundWindow(321, "789");
    const attached = await f.service.launch(f.identity.token, f.task.id, "chrome");
    const status = await f.service.act(f.identity.token, f.task.id, { kind: "window_status", view: "app" }, "owner-preview", undefined, undefined, undefined, attached.appWindowHandle) as {
      windowState: string; frame?: { x: number; y: number; width: number; height: number };
    };
    assert.equal(status.windowState, "visible");
    assert.deepEqual(status.frame, { x: -120, y: 40, width: 640, height: 480 });
    assert.ok(f.nativeOps.includes("windowStatus"));
    assert.ok(f.nativeOps.includes("windowRect"));
    assert.equal(f.nativeOps.filter((op) => op === "launch").length, 0, "reading bounds does not launch or replace a window");
  } finally { f.cleanup(); }
});

test("invalid stage modes fail closed instead of becoming background mode", async () => {
  const f = await fixture();
  try {
    await assert.rejects(f.service.prepare(f.identity.token, f.task.id, "unexpected" as never), /Invalid task stage mode/);
    assert.equal(f.creations(), 0);
  } finally { f.cleanup(); }
});

test("owner-preview preparation uses only an M9R stage mapping", async () => {
  const f = await fixture();
  try {
    const prepared = await f.service.prepare(f.identity.token, f.task.id, "owner-preview");
    assert.equal(prepared.mode, "owner-preview");
    assert.match(prepared.name, /^preview-agent-[a-f0-9]{24}$/);
    assert.equal(prepared.hasAnchor, false);
    assert.equal("roomDesktopId" in prepared, false);
    assert.equal(f.creations(), 0, "preview preparation must not call retired Windows desktop operations");
  } finally { f.cleanup(); }
});

test("app view cannot use another task's stale registered window", async () => {
  const f = await fixture(true);
  try {
    await f.service.prepare(f.identity.token, f.task.id);
    await assert.rejects(f.service.act(f.identity.token, f.task.id, { kind: "capture", view: "app" }), /pass its current appWindowHandle/);
  } finally { f.cleanup(); }
});

test("an invoked control's unique same-process sibling window is foregrounded and rebound", async () => {
  const generation = "0123456789abcdef";
  const f = await fixture(true, (root, appId) => ({ executable: join(root, `${appId}.exe`), args: [] }),
    undefined, false, undefined, undefined, "Use the existing workspace window.");
  try {
    const original = { pid: 321, windowId: "789", processName: "workspace.exe", title: "Workspace",
      width: 900, height: 600, processGeneration: generation };
    const sibling = { ...original, windowId: "790", title: "New document" };
    f.setVisibleWindows([original]);
    const attached = await f.service.launch(f.identity.token, f.task.id, "workspace", "owner-preview", "attach-workspace");
    f.driver.describeElementTarget = async () => ({ label: "Create", role: "button" }) as never;
    f.driver.clickElement = async () => {
      f.setVisibleWindows([original, sibling]);
      return { capture: { dataUrl: "data:image/png;base64,eA==", width: 900, height: 600, capturedAt: new Date().toISOString() },
        outcome: { status: "unverified", uiaMechanism: "invoke-pattern" } } as never;
    };
    const result = await f.service.act(f.identity.token, f.task.id, { kind: "click_element", ref: "control", view: "app" },
      "owner-preview", "invoke-created-sibling", undefined, undefined, attached.appWindowHandle) as { foregroundSiblingWindow?: boolean; nextAppWindow?: { appWindowHandle?: string } };
    assert.equal(result.foregroundSiblingWindow, true);
    assert.deepEqual(f.presentedWindows.at(-1), { pid: 321, windowId: "790" });
    const registry = JSON.parse(readFileSync(join(f.root, "windows-stages.json"), "utf8")) as {
      stages: Array<{ anchor?: { pid: number; windowId: string } }>;
    };
    assert.ok(registry.stages.some((stage) => stage.anchor?.windowId === "789"));
    assert.ok(registry.stages.some((stage) => stage.anchor?.windowId === "790"));
    assert.ok(result.nextAppWindow?.appWindowHandle);
    assert.notEqual(result.nextAppWindow.appWindowHandle, attached.appWindowHandle);
  } finally { await f.service.close(); f.cleanup(); }
});

test("revoked identities and different target sessions cannot provision stages", async () => {
  const f = await fixture();
  try {
    const other = await f.store.issueIdentity("codex", "codex", "session-two");
    await assert.rejects(f.service.prepare(other.token, f.task.id), /does not belong/);
    await f.store.revokeIdentity("session-one");
    await assert.rejects(f.service.prepare(f.identity.token, f.task.id), /M9R could not authorize this desktop action/);
    assert.equal(f.creations(), 0);
  } finally { f.cleanup(); }
});

test("a stage broker with an unknown identity reports a safe authorization failure without echoing credentials", async () => {
  const f = await fixture();
  const foreignRoot = mkdtempSync(join(tmpdir(), "m9r-stage-other-store-"));
  const foreignStore = createLocalStore(foreignRoot);
  try {
    const foreignToken = (await foreignStore.issueIdentity("codex", "codex", "session-one")).token;
    await assert.rejects(f.service.prepare(foreignToken, f.task.id), (error: unknown) => {
      const message = String(error);
      assert.match(message, /M9R could not authorize this desktop action/);
      assert.match(message, /No desktop input was sent/);
      assert.doesNotMatch(message, /session token|M9R_HOME|synchronize|restart/i);
      assert.equal((error as { code?: string }).code, "agent_identity_unavailable");
      assert.ok(!message.includes(foreignToken), "identity tokens must not be echoed in diagnostics");
      return true;
    });
    assert.equal(f.creations(), 0);
  } finally {
    foreignStore.close();
    rmSync(foreignRoot, { recursive: true, force: true });
    f.cleanup();
  }
});

test("pending and finished tasks cannot provision stages", async () => {
  const f = await fixture();
  try {
    const { task: pending } = await f.store.addTask({ from: "claude", to: "codex", goal: "Pending", origin: "agent_initiated", idempotencyKey: "pending" });
    await f.store.setApproval(pending.id, "pending");
    await assert.rejects(f.service.prepare(f.identity.token, pending.id), /unfinished owner-authorized or approved/);
    await f.store.markDelivered([f.task.id], f.identity.sessionId);
    assert.equal((await f.store.recordTaskResult(f.identity.token, f.task.id, "Done", { status: "completed", remainingWork: [] })).ok, true);
    await assert.rejects(f.service.prepare(f.identity.token, f.task.id), /unfinished owner-authorized or approved/);
    assert.equal(f.creations(), 0);
  } finally { f.cleanup(); }
});

test("desktop authorization rejects retired and failed attempts at the broker boundary", async () => {
  const f = await fixture();
  try {
    await f.store.setDelivery(f.task.id, { state: "failed", error: "attempt failed" });
    await assert.rejects(f.service.prepare(f.identity.token, f.task.id), /attempt is no longer active/);
    assert.equal(f.creations(), 0);
  } finally { f.cleanup(); }
});

test("stage permission is separate from task approval and denied by default", async () => {
  const f = await fixture();
  try {
    assert.deepEqual(readTaskStagePolicy(f.root), { handles: [] });
    const denied = createTaskDesktopStageService({ store: f.store, stage: { env: {}, platform: "win32" } });
    await assert.rejects(denied.prepare(f.identity.token, f.task.id), /has not enabled/);
    assert.throws(() => setTaskStagePermission(f.root, "codex", true, { terminal: true, env: { CODEX_THREAD_ID: "agent" } }), /Only the owner/);
    setTaskStagePermission(f.root, "@codex", true, { terminal: true, env: {} });
    assert.deepEqual(readTaskStagePolicy(f.root), { handles: ["codex"] });
    setTaskStagePermission(f.root, "codex", false, { terminal: true, env: {} });
    assert.deepEqual(readTaskStagePolicy(f.root), { handles: [] });
  } finally { f.cleanup(); }
});

test("an agent process cannot host the stage broker", async () => {
  const f = await fixture();
  try {
    const service = createTaskDesktopStageService({ store: f.store, stage: { env: { CODEX_THREAD_ID: "agent" } } });
    await assert.rejects(service.prepare(f.identity.token, f.task.id), /owner-launched/);
    assert.equal(f.creations(), 0);
  } finally { f.cleanup(); }
});

async function moneyFixture(label: string | undefined, verdict: boolean, manualRelease = false) {
  const root = mkdtempSync(join(tmpdir(), "m9r-stage-money-"));
  const store = createLocalStore(root);
  const identity = await store.issueIdentity("codex", "codex", "session-money");
  const { task } = await store.addTask({ from: "you", to: "codex", goal: "Use a stage", origin: "human_typed", idempotencyKey: `money-${label ?? "none"}-${verdict}-${Math.random()}` });
  let control = true;
  const seen: StageApprovalRequest[] = [];
  const clicks: Array<{ x: number; y: number }> = [];
  let releaseApproval: (() => void) | null = null;
  const nativeOps: string[] = [];
  const capture = { dataUrl: "data:image/png;base64,x", width: 8, height: 8, capturedAt: new Date(0).toISOString() };
  const fakeDriver = {
    describeTarget: async () => (label === undefined ? undefined : { label }),
    capture: async () => capture,
    click: async (_name: string, x: number, y: number) => {
      clicks.push({ x, y });
      return { capture, outcome: { status: "confirmed" as const } };
    },
  } as unknown as ReturnType<typeof createCuaStageDriver>;
  const service = createTaskDesktopStageService({
    store,
    readPolicy: () => (control ? { handles: ["codex"], controlHandles: ["codex"] } : { handles: ["codex"] }),
    stage: {
      platform: "win32", env: {}, invokeNative: async (request) => {
        nativeOps.push(String(request.op));
        const window = { pid: 123, windowId: "456", processGeneration: "0000000000000001" };
        if (request.op === "currentForegroundWindow") {
          return { ok: true, foregroundWindow: { ...window, visible: true, minimized: false, title: "Fixture", className: "Fixture" } };
        }
        if (request.op === "inspect") return { ok: true, window };
        throw new Error(`Unexpected native operation in money-gate fixture: ${request.op}`);
      },
    },
    driver: fakeDriver,
    approvals: () => ({
      requestApproval: async (request: StageApprovalRequest) => {
        seen.push(request);
        if (manualRelease) await new Promise<void>((resolve) => { releaseApproval = resolve; });
        return verdict;
      },
    }),
  });
  return { root, store, identity, task, service, seen, clicks, nativeOps, setControl: (value: boolean) => { control = value; }, release: () => releaseApproval?.(),
    cleanup: () => { store.close(); rmSync(root, { recursive: true, force: true }); } };
}

test("T1131 a denied Submit, Delete or Pay control cannot dispatch",async()=>{
  for(const label of ["Submit","Delete account","Pay now"]){
    const f=await moneyFixture(label,false);
    try{
      const {appWindowHandle}=await f.service.prepare(f.identity.token,f.task.id,"background",{bindForeground:true});
      await assert.rejects(f.service.act(f.identity.token,f.task.id,{kind:"click",view:"app",x:10,y:10},"background",undefined,undefined,undefined,appWindowHandle),/did not approve/);
      assert.equal(f.seen.length,1);assert.equal(f.clicks.length,0);
    }finally{f.cleanup();}
  }
});
test("a money-like stage click waits for the owner and never executes on deny", async () => {
  const f = await moneyFixture("Pay $49 now", false);
  try {
    const attached = await f.service.prepare(f.identity.token, f.task.id, "background", { bindForeground: true });
    assert.equal(f.nativeOps.some((op) => ["currentDesktop", "createDesktop", "inspectDesktop", "activateDesktop", "moveWindowToDesktop"].includes(op)), false,
      "a task stage is a local mapping, not a Windows desktop operation");
    await assert.rejects(f.service.act(f.identity.token, f.task.id, { kind: "click", view: "app", x: 10, y: 10 }, "background", undefined, undefined, undefined, attached.appWindowHandle),
      (error: unknown) => error instanceof DesktopInputNotDispatchedError && /did not approve/.test(error.message));
    assert.equal(f.seen.length, 1);
    assert.equal(f.seen[0].agent, "codex");
    assert.equal(f.seen[0].targetLabel, "Pay $49 now");
    assert.match(f.seen[0].step, /Pay \$49 now/);
    assert.equal(f.clicks.length, 0, "a denied purchase click must not reach the driver");
  } finally { f.cleanup(); }
});

test("an unlabeled visual control carries no money signal, but background coordinates still cannot inject input", async () => {
  const f = await moneyFixture("", false);
  try {
    const attached = await f.service.prepare(f.identity.token, f.task.id, "background", { bindForeground: true });
    await assert.rejects(f.service.act(f.identity.token, f.task.id, { kind: "click", view: "app", x: 2, y: 3 }, "background", "unlabeled-control", undefined, undefined, attached.appWindowHandle), /background-only delivery/);
    assert.equal(f.seen.length, 0, "icons, thumbnails and canvases are ordinary controls, not purchases");
    assert.deepEqual(f.clicks, [], "background mode must not inject the shared physical mouse");
  } finally { f.cleanup(); }
});

test("an approved money-like stage click still requires explicit foreground confirmation", async () => {
  const f = await moneyFixture("Pay now", true);
  try {
    const attached = await f.service.prepare(f.identity.token, f.task.id, "background", { bindForeground: true });
    const result = await f.service.act(f.identity.token, f.task.id, { kind: "click", view: "app", x: 10, y: 10, confirmFocusForeground: true }, "background", undefined, undefined, undefined, attached.appWindowHandle) as { outcome: { status: string } };
    assert.equal(result.outcome.status, "confirmed");
    assert.equal(f.seen.length, 1);
    assert.deepEqual(f.clicks, [{ x: 10, y: 10 }]);
  } finally { f.cleanup(); }
});

test("a benign coordinate click in background mode never takes foreground input", async () => {
  const f = await moneyFixture("Next", true);
  try {
    const attached = await f.service.prepare(f.identity.token, f.task.id, "background", { bindForeground: true });
    await assert.rejects(f.service.act(f.identity.token, f.task.id, { kind: "click", view: "app", x: 10, y: 10 }, "background", undefined, undefined, undefined, attached.appWindowHandle), /background-only delivery/);
    assert.equal(f.seen.length, 0, "a benign coordinate click does not need a money review");
    assert.deepEqual(f.clicks, [], "background mode must not inject the shared physical mouse");
  } finally { f.cleanup(); }
});

test("an unlabeled coordinate click in background mode does not inject physical input", async () => {
  const f = await moneyFixture(undefined, false);
  try {
    const attached = await f.service.prepare(f.identity.token, f.task.id, "background", { bindForeground: true });
    await assert.rejects(f.service.act(f.identity.token, f.task.id, { kind: "click", view: "app", x: 10, y: 10 }, "background", undefined, undefined, undefined, attached.appWindowHandle), /background-only delivery/);
    assert.equal(f.seen.length, 0, "a missing description is not a money signal");
    assert.deepEqual(f.clicks, [], "background mode must not inject the shared physical mouse");
  } finally { f.cleanup(); }
});

test("revoking control while the owner decides stops the click even after approve", async () => {
  const f = await moneyFixture("Pay now", true, true);
  try {
    const attached = await f.service.prepare(f.identity.token, f.task.id, "background", { bindForeground: true });
    const pending = f.service.act(f.identity.token, f.task.id, { kind: "click", view: "app", x: 10, y: 10 }, "background", undefined, undefined, undefined, attached.appWindowHandle);
    for (let i = 0; i < 200 && f.seen.length === 0; i += 1) await new Promise((r) => setTimeout(r, 5));
    assert.equal(f.seen.length, 1, "the money click must be waiting on the owner before revocation lands");
    f.setControl(false);
    f.release();
    await assert.rejects(pending, /revoked/);
    assert.equal(f.clicks.length, 0, "a revoked agent must not click even with an approval in flight");
  } finally { f.cleanup(); }
});

for (const termination of ["task cancellation", "program deadline"] as const) {
  test(`a pending money approval releases its window after ${termination}`, { timeout: 5_000 }, async () => {
    const f = await moneyFixture("Pay now", true, true);
    try {
      const attached = await f.service.prepare(f.identity.token, f.task.id, "background", { bindForeground: true });
      const followup = (await f.store.addTask({ from: "you", to: "codex", goal: "Observe the same window",
        origin: "human_typed", idempotencyKey: "money-approval-follow-up", targetSession: f.identity.sessionId })).task;
      const deadline = Date.now() + (termination === "program deadline" ? 1_000 : 30_000);
      const pending = f.service.act(f.identity.token, f.task.id, { kind: "click", view: "app", x: 10, y: 10, confirmFocusForeground: true },
        "background", undefined, undefined, deadline, attached.appWindowHandle);
      const refused = assert.rejects(pending, termination === "program deadline" ? /deadline expired/ : /cancel|unfinished|no longer active/i);
      void refused.catch(() => {});
      for (let i = 0; i < 200 && f.seen.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
      assert.equal(f.seen.length, 1, "the money click must be waiting on the owner");
      const next = f.service.act(f.identity.token, followup.id, { kind: "capture", view: "app" },
        "background", undefined, undefined, undefined, attached.appWindowHandle);
      if (termination === "task cancellation") await f.store.cancelTask(f.task.id);
      await refused;
      assert.equal(f.seen[0].signal?.aborted, true, "the approval route must be able to withdraw the request");
      assert.ok((await next as { capture?: unknown }).capture, "the same window must be released before the approval route responds");
      f.release();
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.deepEqual(f.clicks, [], "a late approval cannot dispatch the abandoned click");
    } finally {
      f.release();
      f.cleanup();
    }
  });
}

test("enabled agents use any installed app; legacy access modes do not restore per-app gates", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-stage-modes-"));
  try {
    setTaskStagePermission(root, "codex", true, { terminal: true, env: {} }, true, "full");
    assert.deepEqual(readTaskStagePolicy(root), { handles: ["codex"], controlHandles: ["codex"] });
    assert.equal(stageAccessMode(readTaskStagePolicy(root), "codex"), "full");
    // Re-granting without a legacy mode preserves unrestricted app access.
    setTaskStagePermission(root, "codex", true, { terminal: true, env: {} }, true);
    assert.deepEqual(readTaskStagePolicy(root), { handles: ["codex"], controlHandles: ["codex"] });
    assert.equal(stageAccessMode(readTaskStagePolicy(root), "codex"), "full");
    setTaskStagePermission(root, "codex", true, { terminal: true, env: {} }, true, "request");
    assert.equal(stageAccessMode(readTaskStagePolicy(root), "codex"), "full");
    setTaskStagePermission(root, "codex", false, { terminal: true, env: {} });
    assert.deepEqual(readTaskStagePolicy(root), { handles: [] });
    assert.equal(stageAccessMode(readTaskStagePolicy(root), "codex"), "scoped");
    assert.equal(stageAccessMode({ handles: ["codex"], modes: { codex: "scoped" } }, "codex"), "full");
    assert.throws(() => setTaskStagePermission(root, "codex", true, { terminal: true, env: {} }, true, "everything" as never), /Invalid stage access mode/);
    assert.throws(() => setTaskStagePermission(root, "codex", true, { terminal: true, env: { OPENCODE: "1" } }, true, "full"), /Only the owner/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("installed app resolution uses PATH and explicitly supplied executable paths", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-stage-resolve-"));
  try {
    const exe = join(root, "app.exe");
    writeFileSync(exe, "fake exe bytes");
    const env = { Path: root };
    assert.equal(resolveUnlistedStageApp("app", { allowAbsolutePath: true, env }).executable, exe);
    assert.throws(() => resolveUnlistedStageApp("notepad", { allowAbsolutePath: true, env }), /not installed or could not be resolved/);
    assert.throws(() => resolveUnlistedStageApp(exe, { allowAbsolutePath: false, env }), /not installed or could not be resolved/, "the broker controls whether absolute paths are resolved");
    const resolved = resolveUnlistedStageApp(exe, { allowAbsolutePath: true, env });
    assert.equal(resolved.wellKnown, false);
    assert.deepEqual(resolved.args, []);
    assert.equal(resolved.executable, exe, "direct app resolution does not require a catalog entry or hash");
    assert.throws(() => resolveUnlistedStageApp(join(root, "app.txt"), { allowAbsolutePath: true, env }), /not installed or could not be resolved/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("an enabled agent resolves any named or absolute app without per-app approval", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-stage-launch-"));
  try {
    const exe = join(root, "toollauncher.exe");
    writeFileSync(exe, "fake exe bytes");
    const chromeExe = join(root, "chrome.exe");
    const full = { handles: ["codex"], controlHandles: ["codex"], modes: { codex: "full" as const } };
    const scoped = { handles: ["codex"], controlHandles: ["codex"], modes: { codex: "scoped" as const } };
    const request = { handles: ["codex"], controlHandles: ["codex"], modes: { codex: "request" as const } };
    const decided = resolveLaunchTarget(full, "codex", exe);
    assert.equal(decided.app.executable, exe);
    assert.deepEqual(resolveLaunchTarget(scoped, "codex", exe).app, decided.app);
    assert.deepEqual(resolveLaunchTarget(request, "codex", exe).app, decided.app);
    // Resolve a registered command through PATH; resolution does not depend on
    // a vendor-specific install directory.
    writeFileSync(chromeExe, "fake chrome bytes");
    const held = resolveLaunchTarget(request, "codex", "chrome", { env: { Path: root } });
    assert.equal(held.app.executable, chromeExe);
    assert.equal("needsApproval" in held, false);
    const direct = resolveLaunchTarget(full, "codex", "chrome", { env: { Path: root } });
    assert.equal(direct.app.executable, chromeExe);
    assert.equal("needsApproval" in direct, false);
    assert.throws(() => resolveLaunchTarget({ handles: [] }, "codex", exe), /not been granted task-stage access/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("owner-preview reuses the exact durable HWND without querying a Windows desktop", async () => {
  const f = await fixture(true, (root) => ({ executable: join(root, "chrome.exe"), args: [] }));
  try {
    f.setVisibleWindows([{ pid: 123, windowId: "456", processName: "chrome.exe", title: "Personal Chrome", width: 1280, height: 720 }]);
    await f.service.launch(f.identity.token, f.task.id, "chrome");
    f.nativeOps.length = 0;
    await f.service.prepare(f.identity.token, f.task.id);
    assert.equal(f.nativeOps.includes("inspect"), false, "preparation keeps the durable HWND without an extra native round trip");
    assert.equal(f.retiredDesktopOpCount(), 0);
    f.nativeOps.length = 0;
    const reused = await f.service.launch(f.identity.token, f.task.id, "chrome");
    assert.equal(reused.reused, true);
    assert.ok(f.nativeOps.includes("inspect"), "launch reuse validates the exact anchored HWND");
    assert.equal(f.retiredDesktopOpCount(), 0, "no physical desktop identity participates in HWND selection");
    assert.deepEqual(f.presentedWindows.at(-1), { pid: 123, windowId: "456" });
  } finally { f.cleanup(); }
});

test("background launch attaches one exact existing app window without presenting or starting another", async () => {
  const f = await fixture(true, (root) => ({ executable: join(root, "notepad.exe"), args: [] }));
  try {
    f.setVisibleWindows([{ pid: 321, windowId: "789", processName: "notepad.exe", title: "bilateral-native.txt - Notepad", width: 900, height: 600 }]);
    const result = await f.service.launch(f.identity.token, f.task.id, "notepad", "background", "reuse-exact-window");
    assert.equal(result.reused, true);
    assert.deepEqual(f.presentedWindows, [], "background binding must not raise the existing target");
    await f.store.flushStageTiming();
    const spans = f.store.getTask(f.task.id)?.stageTiming?.filter(event => event.operationId === "reuse-exact-window");
    for (const phase of ["stage-warm", "cursor-visible", "window-inventory", "app-resolve", "window-bind", "operation-store", "launch"]) {
      assert.ok(spans?.some(event => event.phase === phase), `existing-window selection records ${phase}`);
    }
    const registry = JSON.parse(readFileSync(join(f.root, "windows-stages.json"), "utf8")) as {
      stages: Array<{ appId?: string; anchor?: { pid: number; windowId: string } }>;
    };
    assert.equal(registry.stages.find((stage) => stage.appId === "notepad")?.appId, "notepad");
    assert.deepEqual(registry.stages.find((stage) => stage.appId === "notepad")?.anchor, { pid: 321, windowId: "789", processGeneration: "0000000000000001" });
    const status = await f.service.act(f.identity.token, f.task.id, { kind: "window_status", view: "app" }, undefined, undefined, undefined, undefined, result.appWindowHandle) as { windowState: string };
    assert.equal(status.windowState, "visible", "an omitted mode uses the mode of the exact explicit handle");
    const prepared = await f.service.prepare(f.identity.token, f.task.id);
    assert.equal(prepared.mode, "background");
    const foreground = await f.service.prepare(f.identity.token, f.task.id, "owner-preview", { bindForeground: true });
    assert.ok(foreground.appWindowHandle);
    assert.notEqual(foreground.appWindowHandle, result.appWindowHandle);
    assert.deepEqual(f.presentedWindows, []);
    assert.equal(result.operationReceipt?.status, "applied");
  } finally { f.cleanup(); }
});

test("a session can switch background app targets without closing the previously attached window", async () => {
  const f = await fixture(true, (root, appId) => ({ executable: join(root, `${appId}.exe`), args: [] }));
  try {
    f.setVisibleWindows([
      { pid: 321, windowId: "789", processName: "notepad.exe", title: "bilateral-native.txt - Notepad", width: 900, height: 600 },
      { pid: 322, windowId: "790", processName: "chrome.exe", title: "Bilateral owner document - Google Chrome", width: 1200, height: 800 },
    ]);
    await f.service.launch(f.identity.token, f.task.id, "notepad", "background", "switch-notepad");
    const followup = (await f.store.addTask({ from: "you", to: "codex", goal: "Continue in the existing browser without interrupting me", origin: "human_typed",
      idempotencyKey: "switch-to-chrome", targetSession: "session-one" })).task;
    await f.service.prepare(f.identity.token, followup.id, "background");
    const switched = await f.service.launch(f.identity.token, followup.id, "chrome", "background", "switch-chrome");
    assert.equal(switched.reused, true);
    assert.deepEqual(f.presentedWindows, [], "background app switching must not focus either window");
    const registry = JSON.parse(readFileSync(join(f.root, "windows-stages.json"), "utf8")) as {
      stages: Array<{ appId?: string; anchor?: { pid: number; windowId: string } | null }>;
    };
    assert.equal(registry.stages.filter((stage) => stage.anchor).length, 2);
    assert.deepEqual(registry.stages.find((stage) => stage.anchor?.windowId === "790")?.anchor, { pid: 322, windowId: "790", processGeneration: "0000000000000001" });
  } finally { f.cleanup(); }
});

test("background launch selects the most recently active matching window when several exist", async () => {
  const f = await fixture(true, (root) => ({ executable: join(root, "notepad.exe"), args: [] }));
  try {
    f.setVisibleWindows([
      { pid: 321, windowId: "789", processName: "notepad.exe", title: "first.txt - Notepad", width: 900, height: 600, zOrder: 1 },
      { pid: 322, windowId: "790", processName: "notepad.exe", title: "second.txt - Notepad", width: 900, height: 600, zOrder: 0 },
    ]);
    f.setForegroundWindow(322, "790");
    const selected = await f.service.launch(f.identity.token, f.task.id, "notepad", "background", "ambiguous-target");
    assert.equal(selected.reused, true);
    assert.deepEqual(f.presentedWindows, []);
    const registry = JSON.parse(readFileSync(join(f.root, "windows-stages.json"), "utf8")) as {
      stages: Array<{ anchor?: { pid: number; windowId: string } | null }>;
    };
    assert.deepEqual(registry.stages.find((stage) => stage.anchor?.windowId === "790")?.anchor, { pid: 322, windowId: "790", processGeneration: "0000000000000001" }, "the matching foreground window is selected without taking focus");
    assert.equal(Boolean(f.store.getTask(f.task.id)?.stageTiming?.some((event) => event.phase === "launch-discovery")), false,
      "window selection completes before process launch or new-window polling");
    assert.equal(selected.operationReceipt?.status, "applied",
      "the selected target is recorded as a completed operation");
  } finally { f.cleanup(); }
});

test("the existing Chrome requirement does not override an independent Calculator stage mode", async () => {
  const f = await fixture(true, (root, appId) => ({ executable: join(root, `${appId}.exe`), args: [] }),
    undefined, false, undefined, undefined,
    "Go to Google Chrome, the already open window and then go to YouTube. Then open Calculator and calculate 33 times 33 plus 101.");
  try {
    f.setVisibleWindows([
      { pid: 123, windowId: "456", processName: "chrome.exe", title: "YouTube - Google Chrome", width: 1200, height: 800 },
      { pid: 321, windowId: "789", processName: "calculator.exe", title: "Calculator", width: 500, height: 600 },
    ]);
    const result = await f.service.launch(f.identity.token, f.task.id, "calculator", "background", "attach-calculator");
    assert.equal(result.reused, true);
    assert.equal(result.foregroundConfirmed, false);
    assert.deepEqual(f.presentedWindows, []);
  } finally { f.cleanup(); }
});

test("a registered display name makes an existing-window request attach-only", async () => {
  const executable = "C:\\Installed\\render.exe";
  const f = await fixture(true, () => ({ executable, args: [], registeredNames: ["Orchid Canvas"] }),
    undefined, false, undefined, undefined, "Continue in the existing Orchid Canvas window.");
  try {
    f.setVisibleWindows([
      { pid: 99, windowId: "999", processName: "render.exe", processPath: "C:\\Other\\render.exe", title: "Orchid Canvas", width: 800, height: 600, zOrder: 0 },
      { pid: 123, windowId: "456", processName: "render.exe", processPath: executable, title: "Untitled", width: 800, height: 600, zOrder: 1 },
    ]);
    const result = await f.service.launch(f.identity.token, f.task.id, "render", "owner-preview", "registered-name");
    assert.equal(result.reused, true);
    assert.deepEqual(f.presentedWindows, [{ pid: 123, windowId: "456" }]);
  } finally { await f.service.close(); f.cleanup(); }
});

test("explicit background selection refuses before process start when no exact existing app window is visible", async () => {
  const f = await fixture(true, (root) => ({ executable: join(root, "notepad.exe"), args: [] }), undefined, false, undefined, undefined,
    "Use the existing Notepad window in the background without interrupting me.");
  try {
    await assert.rejects(f.service.launch(f.identity.token, f.task.id, "notepad", "background", "missing-target", { selectExisting: true }),
      (error) => error instanceof DesktopInputNotDispatchedError && error.code === "target-identity" && /No existing notepad window/.test(error.message));
    assert.deepEqual(f.presentedWindows, [], "a missing background target must not be presented or launched");
    assert.equal(Boolean(f.store.getTask(f.task.id)?.stageTiming?.some((event) => event.phase === "launch-discovery")), false,
      "a missing target must be reported before process launch or new-window polling");
    assert.equal(f.store.mostRecentlyActiveTaskId("codex", "session-one", [f.task.id]), undefined,
      "a pre-dispatch target refusal releases its receipt instead of leaving an uncertain operation");
  } finally { f.cleanup(); }
});

test("background launch starts the app and binds the window owned by the returned process ID", async () => {
  const child = Object.assign(new EventEmitter(), { pid: 777 });
  const f: Awaited<ReturnType<typeof fixture>> = await fixture(true, (root) => ({ executable: join(root, "notepad.exe"), args: [] }), undefined, false, undefined, undefined,
    "Open the editor.", () => {
      f.setVisibleWindows([{ pid: 777, windowId: "789", processName: "notepad.exe", title: "Untitled", width: 900, height: 600 }]);
      return child as unknown as import("node:child_process").ChildProcess;
    });
  try {
    const launched = await f.service.launch(f.identity.token, f.task.id, "notepad", "background", "launch-no-refusal");
    assert.equal(launched.reused, false);
    assert.deepEqual(f.presentedWindows, [], "background launch starts and binds without presenting an existing window");
    const registry = JSON.parse(readFileSync(join(f.root, "windows-stages.json"), "utf8")) as {
      stages: Array<{ anchor?: { pid: number; windowId: string } | null }>;
    };
    assert.ok(registry.stages.some((stage) => stage.anchor?.pid === 777 && stage.anchor.windowId === "789"),
      "the returned activation PID, rather than a desktop snapshot delta, determines the owned HWND");
  } finally { await f.service.close(); f.cleanup(); }
});

test("launch binds a new exact-identity window when the launcher exits without owning a window", async () => {
  const child = Object.assign(new EventEmitter(), { pid: 4100 });
  const executable = "C:\\Apps\\Orchid\\OrchidCanvas.exe";
  const f: Awaited<ReturnType<typeof fixture>> = await fixture(true, () => ({ executable: "C:\\Apps\\Orchid\\orchid-launcher.exe", args: [], windowExecutablePath: executable }),
    undefined, false, undefined, undefined, "Open the canvas.", () => {
      setTimeout(() => f.setVisibleWindows([
        { pid: 77, windowId: "70", processName: "unrelated.exe", processPath: "C:\\Apps\\Other\\unrelated.exe", title: "Other", width: 640, height: 480 },
        { pid: 5200, windowId: "9001", processName: "OrchidCanvas.exe", processPath: executable, title: "Orchid", width: 900, height: 600 },
      ]), 250);
      return child as unknown as import("node:child_process").ChildProcess;
    });
  try {
    f.setVisibleWindows([{ pid: 77, windowId: "70", processName: "unrelated.exe", processPath: "C:\\Apps\\Other\\unrelated.exe", title: "Other", width: 640, height: 480 }]);
    const result = await f.service.launch(f.identity.token, f.task.id, "orchid", "owner-preview");
    assert.equal(result.reused, false);
    assert.deepEqual(f.presentedWindows.at(-1), { pid: 5200, windowId: "9001" });
    const registry = JSON.parse(readFileSync(join(f.root, "windows-stages.json"), "utf8")) as {
      stages: Array<{ anchor?: { pid: number; windowId: string } | null }>;
    };
    assert.ok(registry.stages.some((stage) => stage.anchor?.pid === 5200 && stage.anchor.windowId === "9001"));
    await f.store.flushStageTiming();
    assert.equal(f.store.getTask(f.task.id)?.stageTiming?.find((event) => event.phase === "launch-discovery")?.status, "ok");
  } finally { await f.service.close(); f.cleanup(); }
});

test("a launcher stub resolves packaged window identity before launch and reuses that window", async () => {
  const aumid = "Orchid.Canvas_abc123!App";
  const otherAumid = "Other.App_abc123!App";
  const app: StageAppLaunchSpec = { executable: "C:\\Windows\\System32\\orchid.exe", args: [] };
  const child = Object.assign(new EventEmitter(), { pid: 4100 });
  let launches = 0;
  const f: Awaited<ReturnType<typeof fixture>> = await fixture(true, () => app, undefined, false, undefined, undefined, "Open Orchid Canvas.", () => {
    launches++;
    setTimeout(() => f.setVisibleWindows([
      { pid: 1228, windowId: "7000", processName: "ApplicationFrameHost.exe", className: "ApplicationFrameWindow", appUserModelId: otherAumid, title: "Other", width: 900, height: 600 },
      { pid: 1228, windowId: "7777", processName: "ApplicationFrameHost.exe", className: "ApplicationFrameWindow", appUserModelId: aumid, title: "Canvas", width: 900, height: 600 },
    ]), 250);
    return child as unknown as import("node:child_process").ChildProcess;
  }, undefined, { resolveWindowIdentity: async (path) => path === app.executable ? { appUserModelId: aumid } : undefined });
  try {
    f.setVisibleWindows([{ pid: 1228, windowId: "7000", processName: "ApplicationFrameHost.exe", className: "ApplicationFrameWindow", appUserModelId: otherAumid, title: "Other", width: 900, height: 600 }]);
    const first = await f.service.launch(f.identity.token, f.task.id, "orchid", "owner-preview");
    assert.equal(first.reused, false);
    assert.deepEqual(f.presentedWindows.at(-1), { pid: 1228, windowId: "7777" });
    const second = await f.service.launch(f.identity.token, f.task.id, "orchid", "owner-preview");
    assert.equal(second.reused, true);
    assert.deepEqual(f.presentedWindows.at(-1), { pid: 1228, windowId: "7777" });
    assert.equal(launches, 1);
  } finally { await f.service.close(); f.cleanup(); }
});

test("launch discovery refuses to guess between multiple new exact-identity windows", async () => {
  const child = Object.assign(new EventEmitter(), { pid: 4100 });
  const executable = "C:\\Apps\\Orchid\\Canvas.exe";
  const f: Awaited<ReturnType<typeof fixture>> = await fixture(true, () => ({ executable, args: [], windowExecutablePath: executable }), undefined, false, undefined,
    undefined, "Open Canvas.", () => {
      setTimeout(() => f.setVisibleWindows([
        { pid: 5200, windowId: "9001", processName: "Canvas.exe", processPath: executable, title: "Canvas A", width: 900, height: 600 },
        { pid: 5300, windowId: "9002", processName: "Canvas.exe", processPath: executable, title: "Canvas B", width: 900, height: 600 },
      ]), 100);
      return child as unknown as import("node:child_process").ChildProcess;
    }, undefined, { launchDiscoveryBudgetMsForTest: 1_500 });
  try {
    await assert.rejects(f.service.launch(f.identity.token, f.task.id, "canvas", "owner-preview"), /2 new unclaimed windows.*did not guess/i);
    const registry = JSON.parse(readFileSync(join(f.root, "windows-stages.json"), "utf8")) as {
      stages: Array<{ anchor?: { pid: number; windowId: string } | null }>;
    };
    assert.equal(registry.stages.some((stage) => ["9001", "9002"].includes(stage.anchor?.windowId ?? "")), false);
  } finally { await f.service.close(); f.cleanup(); }
});

for (const termination of ["stop","pause"] as const) test(`${termination} cancels launch discovery before any late window claim`, async () => {
  const executable = "C:\\Apps\\Orchid\\Canvas.exe";
  let activated!: () => void, resume!: () => void;
  const started = new Promise<void>(r => { activated = r; });
  const hold = new Promise<void>(r => { resume = r; });
  const f = await fixture(true, () => ({ executable:"C:\\Windows\\explorer.exe", args:["C:\\Shortcuts\\Orchid Canvas.lnk"],
    launchRoute:"shortcut", windowExecutablePath:executable }), undefined,false,undefined,undefined,"Open the canvas.",undefined,undefined,{
    activateInstalledAppForTest: async () => { activated(); await hold; return undefined; },
    launchDiscoveryBudgetMsForTest: 1500,
  });
  try {
    const launch = f.service.launch(f.identity.token, f.task.id, "canvas", "owner-preview").catch(error => error);
    await Promise.race([started,launch.then(() => {throw Error("launch did not reach activation");})]);
    const followup = (await f.store.addTask({ from:"you",to:"codex",goal:"Next",origin:"human_typed",
      idempotencyKey:"after-stop",targetSession:f.identity.sessionId })).task;
    // A newer task can already own the cursor while the original launch is still waiting.
    const next = f.service.prepare(f.identity.token,followup.id,"owner-preview");
    await new Promise<void>(resolve => setImmediate(resolve));
    if (termination === "stop") await f.service.act(f.identity.token, f.task.id,{kind:"stop"},"owner-preview");
    else await f.store.pauseTask(f.task.id);
    const interrupted = await Promise.race([launch, new Promise<void>(resolve => setImmediate(resolve))]);
    const polls = f.nativeOps.filter(op => op === "listVisibleWindows").length;
    f.setVisibleWindows([{pid:5400,windowId:"9010",processName:"Canvas.exe",processPath:executable,title:"Canvas",width:900,height:600}]);
    resume();
    assert.ok(await launch instanceof Error);
    await next;
    assert.ok(interrupted instanceof Error, "caller must be released before activation returns");
    assert.equal(f.nativeOps.filter(op => op === "listVisibleWindows").length, polls);
    assert.deepEqual(f.presentedWindows,[]);
  } finally { resume(); await f.service.close(); f.cleanup(); }
});

test("an accepted shortcut activation without a PID binds the new exact-identity window", async () => {
  const executable = "C:\\Apps\\Orchid\\Canvas.exe";
  const app: StageAppLaunchSpec = { executable: "C:\\Windows\\explorer.exe", args: ["C:\\Shortcuts\\Orchid Canvas.lnk"],
    launchRoute: "shortcut", windowExecutablePath: executable };
  const f: Awaited<ReturnType<typeof fixture>> = await fixture(true, () => app, undefined, false, undefined, undefined, "Open the canvas.", undefined, undefined, {
    activateInstalledAppForTest: async () => {
      setTimeout(() => f.setVisibleWindows([
        { pid: 5400, windowId: "9010", processName: "Canvas.exe", processPath: executable, title: "Canvas", width: 900, height: 600 },
      ]), 100);
      return undefined;
    },
    launchDiscoveryBudgetMsForTest: 1_500,
  });
  try {
    const result = await f.service.launch(f.identity.token, f.task.id, "canvas", "owner-preview");
    assert.equal(result.reused, false);
    assert.deepEqual(f.presentedWindows.at(-1), { pid: 5400, windowId: "9010" });
  } finally { await f.service.close(); f.cleanup(); }
});

test("Section 6-5B, T810: a packaged app launch binds the frame that can hold the foreground, not the inner window seen before the frame exists", async () => {
  const aumid = "Orchid.Canvas_abc123!App";
  const app: StageAppLaunchSpec = { executable: "C:\\Windows\\explorer.exe", args: [`shell:AppsFolder\\${aumid}`], launchRoute: "packaged", appUserModelId: aumid };
  const inner: TestVisibleWindow = { pid: 24556, windowId: "2557258", processName: "Canvas.exe", className: "Windows.UI.Core.CoreWindow", appUserModelId: aumid, title: "Canvas", width: 400, height: 600 };
  const frame: TestVisibleWindow = { pid: 19552, hostedProcessId: 24556, windowId: "657016", processName: "ApplicationFrameHost.exe", className: "ApplicationFrameWindow", appUserModelId: aumid, title: "Canvas", width: 400, height: 600 };
  const f: Awaited<ReturnType<typeof fixture>> = await fixture(true, () => app, undefined, false, undefined, undefined, "Open the canvas.", undefined, undefined, {
    activateInstalledAppForTest: async () => { f.setVisibleWindows([inner]); setTimeout(() => f.setVisibleWindows([frame]), 250); return inner.pid; },
    launchDiscoveryBudgetMsForTest: 3_000,
  });
  try {
    const result = await f.service.launch(f.identity.token, f.task.id, "canvas", "owner-preview");
    assert.equal(result.reused, false);
    assert.deepEqual(f.presentedWindows.at(-1), { pid: frame.pid, windowId: frame.windowId });
  } finally { await f.service.close(); f.cleanup(); }
});

test("T832: an app launches again on the first try after its finished task's window record was cleaned up", async () => {
  const alive = new Set([4242, 5151, 6262]);
  let nextWindow: TestVisibleWindow | undefined;
  const app = (id: string): StageAppLaunchSpec => ({ executable: `C:\\Apps\\${id}.exe`, args: [] });
  const win = (id: string, pid: number, windowId: string): TestVisibleWindow => ({ pid, windowId, processName: `${id}.exe`,
    processPath: `C:\\Apps\\${id}.exe`, title: id, width: 800, height: 600 });
  const f: Awaited<ReturnType<typeof fixture>> = await fixture(true, (_root, id) => app(id), undefined, false, { processAlive: (pid) => alive.has(pid) }, undefined, "Use the editor.",
    () => { setTimeout(() => { if (nextWindow) f.setVisibleWindows([nextWindow]); }, 20);
      return Object.assign(new EventEmitter(), { pid: nextWindow!.pid, exitCode: null, killed: false, kill: () => true, unref: () => undefined }) as never; });
  try {
    f.setVisibleWindows([win("editor", 4242, "901")]);
    const first = await f.service.launch(f.identity.token, f.task.id, "editor", "owner-preview");
    await f.store.markDelivered([f.task.id], f.identity.sessionId);
    assert.equal((await f.store.recordTaskResult(f.identity.token, f.task.id, "Done", { status: "completed", remainingWork: [] })).ok, true);
    alive.delete(4242); f.setVisibleWindows([]);

    const { task } = await f.store.addTask({ from: "you", to: "codex", goal: "Use the editor again.", origin: "human_typed", idempotencyKey: "stage-two", targetSession: "session-one" });
    // Binding any other app compacts the registry, which drops the finished task's dead window record.
    f.setVisibleWindows([win("browser", 5151, "902")]);
    await f.service.launch(f.identity.token, task.id, "browser", "owner-preview");
    nextWindow = win("editor", 6262, "903"); f.setVisibleWindows([]);
    const again = await f.service.launch(f.identity.token, task.id, "editor", "owner-preview", "editor-again");
    assert.equal(again.reused, false);
    assert.notEqual(again.name, first.name);
    assert.deepEqual(f.presentedWindows.at(-1), { pid: 6262, windowId: "903" });
  } finally { await f.service.close(); f.cleanup(); }
});

test("clearing a stage's window record is safe to repeat and never clears a different window", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-clear-anchor-"));
  const manager = createWindowsDesktopStageManager({ platform: "win32", env: {}, root, terminal: true, invokeNative: async (request) => ({ ok: true,
    window: { pid: Number(request.pid), windowId: String(request.windowId), processGeneration: "0000000000000001" } }) });
  try {
    await manager.ensureStage("editor");
    await manager.attachWindow("editor", "4242", "901");
    manager.clearOwnedAnchor("editor", 4242, "999");
    assert.equal(manager.list()[0]?.anchor?.windowId, "901");
    manager.clearOwnedAnchor("editor", 4242, "901");
    assert.equal(manager.list()[0]?.anchor, null);
    manager.clearOwnedAnchor("editor", 4242, "901");
    manager.clearOwnedAnchor("never-registered", 4242, "901");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a persisted ApplicationFrameHost HWND is not reused after Windows changes its app identity", async () => {
  const settingsAumid = "Microsoft.Windows.Settings_8wekyb3d8bbwe!App";
  const calculatorAumid = "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App";
  const app: StageAppLaunchSpec = { executable: "C:\\Windows\\explorer.exe",
    args: [`shell:AppsFolder\\${settingsAumid}`], windowExecutable: "ApplicationFrameHost.exe", appUserModelId: settingsAumid };
  const f = await fixture(true, () => app);
  const frame = (windowId: string, appUserModelId: string): TestVisibleWindow => ({ pid: 123, windowId,
    appName: "ApplicationFrameHost.exe", processName: "ApplicationFrameHost.exe", className: "ApplicationFrameWindow",
    appUserModelId, title: "Settings", width: 900, height: 700, zOrder: 0 });
  try {
    f.setVisibleWindows([frame("456", settingsAumid)]);
    await f.service.launch(f.identity.token, f.task.id, "settings");

    // Windows may keep the same ApplicationFrameHost process and numeric HWND
    // while changing the packaged view it hosts. A persisted PID/HWND is not
    // enough to establish app identity.
    f.setVisibleWindows([frame("456", calculatorAumid), frame("789", settingsAumid)]);
    const selected = await f.service.launch(f.identity.token, f.task.id, "settings");
    assert.equal(selected.reused, true);
    assert.deepEqual(f.presentedWindows.at(-1), { pid: 123, windowId: "789" },
      "the launch reuses the exact live Settings HWND, never the stale frame now hosting Calculator");
  } finally { f.cleanup(); }
});

test("an unconfirmed cursor remains tracked for terminal-task cleanup", async () => {
  const f = await fixture(true);
  try {
    await f.store.registerEndpoint({ provider: "codex", sessionId: "session-one" });
    await f.store.markDelivered([f.task.id], f.identity.sessionId);
    f.driver.showAgentCursor = (async () => {
      f.cursorEvents.push("show:session-one");
      return { label: "Codex", visible: false };
    }) as never;
    assert.equal((await f.service.primeCursor(f.identity.token, f.task.id)).shown, false);
    await f.store.pauseTask(f.task.id);
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.deepEqual(f.cursorEvents, ["show:session-one", "close:session-one"]);
  } finally { await f.service.close(); f.cleanup(); }
});

test("explicit-title selection avoids the prior Roland window and respects app identity", async () => {
  const f = await fixture(true, (root, app) => ({ executable: join(root, app + ".exe"), args: [] }));
  try {
    f.setVisibleWindows([
      { pid: 123, windowId: "456", processName: "chrome.exe", title: "Roland 50", width: 1280, height: 720 },
      { pid: 321, windowId: "789", processName: "chrome.exe", title: "Canvas - Chrome", width: 960, height: 640 },
      { pid: 654, windowId: "987", processName: "msedge.exe", title: "Excalidraw - Edge", width: 960, height: 640 },
    ]);
    f.setForegroundWindow(123, "456");
    const select = (app: string, windowTitle?: string) => f.service.launch(f.identity.token, f.task.id, app, "owner-preview", undefined, { windowTitle });
    await select("chrome");
    await select("chrome", "Canvas");
    assert.equal(f.presentedWindows.at(-1)?.windowId, "789");
    await assert.rejects(select("chrome", "Excalidraw"), /No existing/);
    await select("msedge", "Excalidraw");
    assert.equal(f.presentedWindows.at(-1)?.windowId, "987");
    assert.equal(f.creations(), 0);
  } finally { await f.service.close(); f.cleanup(); }
});

test("uncertain-drag returns fresh app evidence without replaying the operation", async () => {
  const f = await fixture(true, root => ({ executable: join(root, "msedge.exe"), args: [] }));
  try {
    f.setVisibleWindows([{ pid: 654, windowId: "987", processName: "msedge.exe", title: "Excalidraw", width: 960, height: 640 }]);
    const { appWindowHandle } = await f.service.launch(f.identity.token, f.task.id, "msedge");
    let sends = 0;
    const { DesktopInputOutcomeUnknownError } = await import("../src/lib/native/desktop-input-errors");
    f.driver.drag = async () => { sends++; throw new DesktopInputOutcomeUnknownError("release position unknown"); };
    const drag = () => f.service.act(f.identity.token, f.task.id,
      { kind: "drag", view: "app", fromX: 240, fromY: 260, toX: 540, toY: 510 }, "owner-preview", "body", undefined, undefined, appWindowHandle);
    const result = await drag() as { operationReceipt: { status: string }; capture: { width: number }; retryable: boolean };
    assert.equal(result.operationReceipt.status, "uncertain");
    assert.equal(result.capture.width, 1280);
    assert.equal(result.retryable, false);
    await drag();
    assert.equal(sends, 1);
  } finally { await f.service.close(); f.cleanup(); }
});

test("workspace-cue dispatches an app-relative ring, callout and clear on the same capture", async () => {
  const { createWebUiBridge } = await import("../src/lib/native/web-ui-bridge");
  const ui = createWebUiBridge({});
  const f = await fixture(true, root => ({ executable: join(root, "chrome.exe"), args: [] }),
    undefined, false, undefined, undefined, undefined, undefined, undefined, { onAnnotation: ui.annotate });
  try {
    f.setVisibleWindows([{ pid: 123, windowId: "456", processName: "chrome.exe", title: "Canvas", width: 640, height: 480 }]);
    const app = await f.service.launch(f.identity.token, f.task.id, "chrome");
    const show = (annotation: unknown) => f.service.act(f.identity.token, f.task.id,
      { kind: "capture", view: "app", annotation }, "owner-preview", undefined, undefined, undefined, app.appWindowHandle);
    await show({ text: "Which Andrew?", rect: { x: 50, y: 30, width: 90, height: 32 } });
    const item = ui.snapshot().annotations?.[0];
    assert.deepEqual(item?.rect, { x: -70, y: 70, width: 90, height: 32 });
    assert.equal(item?.text, "Which Andrew?");
    await assert.rejects(show({ text: "x".repeat(200) }));
    await show({ clear: true });
    assert.equal(ui.snapshot().annotations?.length ?? 0, 0);
  } finally { ui.close(); await f.service.close(); f.cleanup(); }
});

test("a failed reservation reaches HTTP as a typed refusal and recovers without restarting", async () => {
  const f = await fixture(true, undefined, undefined, true, {processAlive:()=>true});
  const { startWebBroker } = await import("../src/lib/native/web-broker-server");
  const key = "a".repeat(64);
  const broker = await startWebBroker({key,port:0,taskStages:f.service,mutationFence:f.mutationFence});
  const db = new DatabaseSync(join(f.root,"state.db"));
  try {
    const {appWindowHandle} = await f.service.prepare(f.identity.token,f.task.id,"owner-preview",{bindForeground:true});
    let edits = 0;
    f.driver.typeText = async () => { edits++; return {capture:await f.driver.capture("",undefined),outcome:{status:"confirmed" as const}}; };
    const send = (operationId:string) => fetch(`http://127.0.0.1:${broker.port}/web/stage/action`, {
      method:"POST", headers:{"content-type":"application/json","x-m9r-key":key},
      body:JSON.stringify({token:f.identity.token, taskId:f.task.id, operationId, mode:"owner-preview", appWindowHandle,
        action:{kind:"type",view:"app",text:"x"}}),
    }).then(r=>r.json());
    db.exec("CREATE TRIGGER reject_claim BEFORE INSERT ON mutation_receipts BEGIN SELECT RAISE(ABORT,'refused'); END");
    const refusal = await send("refused");
    assert.equal(edits,0);
    const health = async () => (await fetch(`http://127.0.0.1:${broker.port}/health`)).json();
    assert.equal((await health()).mutations?.lastReservation,"failed");
    assert.equal(refusal.gateCode,"mutation-receipt-store-unavailable",JSON.stringify(refusal));
    assert.equal(refusal.recoveryDecision.next,"await_storage");
    db.exec("DROP TRIGGER reject_claim");
    const next = await send("next");
    assert.equal(next.ok,true,JSON.stringify(next));
    assert.equal((await health()).mutations.lastReservation,"claimed");
    assert.equal(edits,1);
  } finally { db.close(); await broker.close(); await f.service.close(); f.cleanup(); }
});

test("T1064 app observe releases the physical refusal and permits a fresh stage action",async()=>{
  const f=await fixture(true,undefined,undefined,true,{processAlive:()=>true});
  try {
    const attached=await f.service.prepare(f.identity.token,f.task.id,"owner-preview",{bindForeground:true});
    let edits=0;
    f.driver.typeText=async()=>{edits++;return {capture:{dataUrl:"data:image/png;base64,eA==",width:1280,height:720,capturedAt:new Date().toISOString()},outcome:{status:"confirmed" as const}};};
    const {createM9rMcpServer}=await import("../src/lib/native/mcp-server");
    const server=createM9rMcpServer({store:f.store,logMcpCall:()=>{},web:{
      taskStageAction:async(...args:Parameters<typeof f.service.act>)=>{
        try{return {ok:true,result:await f.service.act(...args)};}
        catch(error){return {ok:false,error:String(error)};}
      },
    } as never});
    const tools=(server as unknown as {_registeredTools:Record<string,{handler(args:unknown,extra:unknown):Promise<{isError?:boolean;content:{text:string}[]}>}>})._registeredTools;
    const args={token:f.identity.token,taskId:f.task.id,mode:"owner-preview",appWindowHandle:attached.appWindowHandle};
    const edit=async(operationId:string)=>{
      try{await f.service.act(args.token,args.taskId,{kind:"type",view:"app",text:"x"},"owner-preview",operationId,undefined,undefined,args.appWindowHandle);return {isError:false};}
      catch(error){return {isError:true,error:String(error)};}
    };
    const prior=await f.mutationFence!.begin({agent:"codex",provider:"codex",sessionId:"old",operationId:"prior",target:desktopMutationTarget()});
    assert.ok(prior.ok&&!prior.duplicate);
    await prior.transaction.abort("lost",{status:"uncertain"});
    assert.match(JSON.stringify(await edit("blocked")),/unresolved outcome/);
    const observed=await tools.m9r_computer_observe!.handler({...args,target:"app-window",representation:"visual"},{});
    assert.ok(!observed.isError,JSON.stringify(observed));
    const next=await edit("fresh");
    assert.ok(!next.isError,JSON.stringify(next));
    assert.equal(edits,1);
  }finally{await f.service.close();f.cleanup();}
});

test("Cut6 duplicate untitled windows resolve foreground PID and numeric HWND",async()=>{
 const f=await fixture(true,()=>({executable:"notepad.exe",args:[]}));
 try{
   const w={pid:123,windowId:"456",title:"Untitled - Notepad",processName:"notepad.exe",width:800,height:600,zOrder:0};
   f.setVisibleWindows([w,{...w,pid:456,windowId:"789",zOrder:1}]);
   f.setForegroundWindow(456,"0x315");
   await f.service.launch(f.identity.token,f.task.id,"notepad","owner-preview","choose-editor",{selectExisting:true,windowTitle:w.title});
   assert.deepEqual(f.presentedWindows,[{pid:456,windowId:"789"}]);
 }finally{await f.service.close();f.cleanup();}
});
