import assert from "node:assert/strict";
import test from "node:test";
test("Cut 9 matches the packaged terminal host instead of waiting for a launcher HWND",async()=>{
  const dir="C:\\Program Files\\WindowsApps\\Microsoft.WindowsTerminal_1.25.3551.0_x64__8wekyb3d8bbwe";
  const host={pid:55,windowId:"91",title:"Console",appName:"WindowsTerminal",processPath:dir+"\\WindowsTerminal.exe"};
  for(const alias of ["windows-terminal","terminal","wt"]){
    const app=await resolveStageLaunchApp(alias,{resolveDirect:()=>({executable:dir+"\\wt.exe",args:[]}),
      discoverInstalledApp:async name=>name==="Windows Terminal"?{executable:dir+"\\wt.exe",args:[]}:undefined});
    assert.ok(stageWindowMatchesApp(host,app));
    assert.equal(stageWindowMatchesApp({...host,processPath:"C:\\Temp\\WindowsTerminal.exe"},app),false);
  }
});
import { join } from "node:path";
import { isPackageManagerShimPath, ownedBrowserLaunch,
  resolveStageLaunchApp, selectTargetAppWindow, stageWindowMatchesApp } from "../src/lib/native/task-stage-apps";

test("Cut 3 selecting an existing system browser avoids packaged app discovery only for the exact installed image",async()=>{
  const path=String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`;
  let scans=0;
  const options={
    env:{ProgramFiles:"C:\\Program Files"},existingWindows:[{processPath:path}],
    resolveDirect:()=>{throw Error("not on PATH");},
    discoverInstalledApp:async()=>{scans++;return {executable:"fallback",args:[]};}
  };
  const target=await resolveStageLaunchApp("chrome",options);
  assert.equal(target.windowExecutablePath,path);
  assert.equal(scans,0);
  assert.equal((await resolveStageLaunchApp("chrome",{...options,existingWindows:[{processPath:"C:\\Temp\\chrome.exe"}]})).executable,"fallback");
  assert.equal(scans,1);
});

test("Cut 3 viewport read is not queued behind screen encoding on the serial host",async()=>{
  const {createWindowsDesktopStageManager}=await import("../src/lib/native/windows-desktop-stage");
  const {createTestFixtureRoot,removeTestFixtureRoot}=await import("./test-fixture-temp.ts");
  const root=createTestFixtureRoot("cut3-viewport-"),streamId="stream-aaaaaaaaaaaaaaaaaaaaaaaa";
  const manager=createWindowsDesktopStageManager({platform:"win32",root,terminal:true,env:{},nativeHostFactory:stream=>({
    async invoke(request){
      assert.equal(request.viewportOnly,true);
      assert.notEqual(stream,streamId);
      return {ok:true,windowStructure:{scope:"window",rooted:false,windowId:"42",status:"partial",elements:[],truncated:true}};
    },close(){}
  })});
  try{
    await manager.withInputStream(streamId,()=>manager.windowStructure(32,"42",{viewportOnly:true,maxDurationMs:500,fresh:true}));
  }finally{manager.close();removeTestFixtureRoot(root);}
});

test("personal browser launch uses the user's profile and asks Chrome for a new window", () => {
  const app = { executable: join("browser", "chrome.exe"), args: [] };
  const first = ownedBrowserLaunch("root", "preview-agent-0123456789abcdef01234567", app);
  const second = ownedBrowserLaunch("root", "preview-agent-1123456789abcdef01234567", app);
  assert.deepEqual(first.args, ["--new-window"]);
  assert.deepEqual(second.args, ["--new-window"]);
  assert.equal(first.launchMayDelegateToExistingProcess, true);
  assert.deepEqual(app.args, []);
  const explicit = { ...app, args: ["--owner-configured"] };
  assert.equal(ownedBrowserLaunch("root", "agent-0123456789abcdef01234567", explicit), explicit);
  assert.throws(() => ownedBrowserLaunch("root", "../escape", app), /Invalid browser stage/);
});

test("exact app windows use foreground identity, then the native top-to-bottom order", () => {
  const top = { pid: 10, windowId: "0x10", appName: "CalculatorApp.exe", title: "Calculator", zOrder: 0 };
  const foreground = { pid: 11, windowId: "0x11", appName: "CalculatorApp.exe", title: "Calculator", zOrder: 1 };
  assert.deepEqual(selectTargetAppWindow([foreground, top]), top,
    "EnumWindows order is the deterministic fallback when foreground metadata is unavailable");
  assert.deepEqual(selectTargetAppWindow([top, foreground], { pid: 11, windowId: "0x11", visible: true, minimized: false }), foreground,
    "an exact foreground target wins when the app has multiple windows");
});

test("exact app windows carrying zIndex instead of zOrder still prefer the nearest-foreground match", () => {
  // zIndex is the same zero-based, smaller-is-nearer-the-foreground EnumWindows
  // convention as zOrder (cua-stage-driver.ts populates it directly from
  // window.zOrder), just serialized as a string for a different candidate shape.
  const top = { pid: 10, windowId: "0x10", appName: "CalculatorApp.exe", title: "Calculator", zIndex: "0" };
  const back = { pid: 11, windowId: "0x11", appName: "CalculatorApp.exe", title: "Calculator", zIndex: "1" };
  assert.deepEqual(selectTargetAppWindow([back, top]), top,
    "the lower zIndex (nearer the foreground) must win, not the higher one");
});

test("native window identity distinguishes arbitrary apps with the same image name", () => {
  for (const image of ["Orchid-Canvas", "LumenNotes", "Ω Studio"]) {
    const executable = "C:\\Installed\\" + image + ".exe";
    const app = { executable, args: [] };
    const target = { pid: 14, windowId: "0x3", appName: image + ".exe", title: "Independent window title",
      processPath: executable.toUpperCase().replaceAll("\\", "/") };
    assert.equal(stageWindowMatchesApp(target, app), true);
    assert.equal(stageWindowMatchesApp({ ...target, processPath: "C:\\Other\\" + image + ".exe" }, app), false);
    assert.equal(stageWindowMatchesApp({ ...target, processPath: undefined, processName: "other.exe", title: image }, app), false);
    assert.equal(stageWindowMatchesApp({ ...target, className: "Progman" }, app), false);

    const shortcut = { executable: "C:\\Windows\\explorer.exe", args: ["C:\\Shortcuts\\" + image + ".lnk"],
      windowExecutable: image + ".exe", windowExecutablePath: executable };
    assert.equal(stageWindowMatchesApp(target, shortcut), true);
    assert.equal(stageWindowMatchesApp({ ...target, processPath: undefined }, shortcut), false);
  }
});

test("desktop app launch resolution prefers Windows-installed apps over package-manager shims", async () => {
  const env = { APPDATA: "C:\\Users\\owner\\AppData\\Roaming", PNPM_HOME: "C:\\Users\\owner\\.local\\share\\pnpm" };
  const npmShim = join(env.APPDATA, "npm", "codex.exe");
  const pnpmShim = join(env.PNPM_HOME, "codex.exe");
  assert.equal(isPackageManagerShimPath(npmShim, env), true);
  assert.equal(isPackageManagerShimPath(pnpmShim, env), true);
  assert.equal(isPackageManagerShimPath(join("C:\\Program Files", "Codex", "Codex.exe"), env), false);

  const installed = { executable: "C:\\Program Files\\WindowsApps\\Codex.exe", args: ["--registered-app"] };
  let discoveryCount = 0;
  assert.deepEqual(await resolveStageLaunchApp("codex", {
    env,
    resolveDirect: () => ({ executable: npmShim, args: [] }),
    discoverInstalledApp: async (name) => { assert.equal(name, "codex"); discoveryCount++; return installed; },
  }), installed);
  assert.equal(discoveryCount, 1);
  await assert.rejects(resolveStageLaunchApp("codex", {
    env,
    resolveDirect: () => ({ executable: npmShim, args: [] }),
    discoverInstalledApp: async () => undefined,
  }), /package-manager command shim.*was not launched/);

  const direct = { executable: "C:\\Program Files\\Notepad\\notepad.exe", args: [] };
  const packagedNotepad = { executable: "C:\\Windows\\explorer.exe", args: ["shell:AppsFolder\\Microsoft.WindowsNotepad_8wekyb3d8bbwe!App"], windowExecutable: "Notepad.exe", windowExecutablePath: "C:\\Program Files\\WindowsApps\\Microsoft.WindowsNotepad_11.2607.14.0_x64__8wekyb3d8bbwe\\Notepad\\Notepad.exe", appUserModelId: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App" };
  assert.deepEqual(await resolveStageLaunchApp("notepad", {
    env, resolveDirect: () => direct, discoverInstalledApp: async () => packagedNotepad,
  }), packagedNotepad, "friendly names prefer the registered packaged app over a legacy compatibility executable");
  assert.deepEqual(await resolveStageLaunchApp("C:\\Program Files\\Notepad\\notepad.exe", {
    env, resolveDirect: () => direct, discoverInstalledApp: async () => assert.fail("an explicit executable path must bypass installed-app discovery"),
  }), direct);
  assert.deepEqual(await resolveStageLaunchApp("notepad", {
    env, resolveDirect: () => { throw new Error("No direct executable on PATH"); }, discoverInstalledApp: async () => installed,
  }), installed, "Windows app discovery also resolves names that have no direct executable");
});

test("packaged Windows apps bind only the ApplicationFrameHost window with the exact app identity", () => {
  const appUserModelId = "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App";
  const packaged = { executable: "C:\\Windows\\explorer.exe", args: [`shell:AppsFolder\\${appUserModelId}`], windowExecutable: "CalculatorApp.exe", appUserModelId };
  assert.equal(stageWindowMatchesApp({ pid: 42, windowId: "0x1", appName: "ApplicationFrameHost.exe", appUserModelId, title: "Calculator", width: 800, height: 600 }, packaged), true);
  assert.equal(stageWindowMatchesApp({ pid: 43, windowId: "0x2", appName: "ApplicationFrameHost.exe", appUserModelId: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App", title: "Notepad", width: 800, height: 600 }, packaged), false);
  assert.equal(stageWindowMatchesApp({ pid: 44, windowId: "0x3", appName: "ApplicationFrameWindow", title: "Settings", width: 800, height: 600 }, packaged), false,
    "a generic nonempty frame title is not proof of the requested app identity");
  assert.equal(stageWindowMatchesApp({ pid: 42, windowId: "0x1", appName: "explorer.exe", title: "Program Manager", width: 800, height: 600 }, packaged), false);

  const packagedNotepad = {
    executable: "C:\\Windows\\explorer.exe",
    args: ["shell:AppsFolder\\Microsoft.WindowsNotepad_8wekyb3d8bbwe!App"],
    windowExecutable: "Notepad.exe",
    windowExecutablePath: "C:\\Program Files\\WindowsApps\\Microsoft.WindowsNotepad_11.2607.14.0_x64__8wekyb3d8bbwe\\Notepad\\Notepad.exe",
    appUserModelId: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App",
  };
  assert.equal(stageWindowMatchesApp({ pid: 45, windowId: "0x4", appName: "Notepad.exe", processPath: packagedNotepad.windowExecutablePath, title: "Notepad", width: 800, height: 600 }, packagedNotepad), true,
    "self-hosted packaged apps match their exact manifest path when the HWND has no AppUserModelId");
  assert.equal(stageWindowMatchesApp({ pid: 46, windowId: "0x5", appName: "Notepad.exe", processPath: "C:\\Windows\\System32\\notepad.exe", title: "Notepad", width: 800, height: 600 }, packagedNotepad), false,
    "the legacy same-named executable cannot impersonate the packaged app");
});

test("Cut6 edge selects the installed msedge image",async()=>{
 const path="C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe";
 const target=await resolveStageLaunchApp("edge",{env:{ProgramFiles:"C:\\Program Files"},existingWindows:[{processPath:path}],
 resolveDirect:()=>{throw Error("no alias");},discoverInstalledApp:async()=>undefined});
 assert.equal(target.windowExecutablePath,path);
});

test("Cut6 exact packaged Notepad selection skips app inventory without trusting arbitrary images",async()=>{
 const path="C:\\Program Files\\WindowsApps\\Microsoft.WindowsNotepad_11.2501.2.0_x64__8wekyb3d8bbwe\\Notepad\\Notepad.exe";
 const input={env:{ProgramFiles:"C:\\Program Files"},resolveDirect:()=>({executable:"stub",args:[]}),discoverInstalledApp:async()=>undefined};
 for(const p of [path,"C:\\Temp\\Notepad.exe"]){
   const result=await resolveStageLaunchApp("notepad",{...input,existingWindows:[{processPath:p}]});
   assert.equal(result.windowExecutablePath,p===path?path:undefined);
 }
});
