import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { stageWindowMatchesApp } from "../src/lib/native/task-stage-apps";
import { createWindowsInstalledAppInventory, discoverInstalledWindowsApp, WINDOWS_APP_DISCOVERY_SCRIPT, WINDOWS_RENDERER_DISCOVERY_SCRIPT } from "../src/lib/native/windows-installed-apps";

const LEGACY_NOTEPAD = { executable: "C:\\Windows\\System32\\notepad.exe", args: [] as string[] };
const PACKAGED_NOTEPAD = {
  executable: "C:\\Windows\\explorer.exe",
  args: ["shell:AppsFolder\\Microsoft.WindowsNotepad_8wekyb3d8bbwe!App"],
  windowExecutable: "Notepad.exe",
  windowExecutablePath: "C:\\Program Files\\WindowsApps\\Microsoft.WindowsNotepad_11.2607.14.0_x64__8wekyb3d8bbwe\\Notepad\\Notepad.exe",
  appUserModelId: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App",
  launchRoute: "packaged" as const,
};

test("prefers the packaged app over a legacy App Paths compatibility stub when both are found", async () => {
  const app = await discoverInstalledWindowsApp("notepad", async () => JSON.stringify([LEGACY_NOTEPAD, PACKAGED_NOTEPAD]));
  assert.deepEqual(app, PACKAGED_NOTEPAD,
    "when a legacy App Paths stub and the modern packaged app are both discovered, the packaged app must win");
});

test("still resolves the legacy exe when no packaged app exists for it", async () => {
  const app = await discoverInstalledWindowsApp("notepad", async () => JSON.stringify([LEGACY_NOTEPAD]));
  assert.deepEqual(app, LEGACY_NOTEPAD);
});

test("still resolves a packaged app when no legacy App Paths stub exists for it", async () => {
  const app = await discoverInstalledWindowsApp("notepad", async () => JSON.stringify([PACKAGED_NOTEPAD]));
  assert.deepEqual(app, PACKAGED_NOTEPAD);
});

test("prefers the packaged app over a legacy stub even when their executable basenames genuinely differ", async () => {
  // Regression guard for the real bug: Calculator's legacy App Paths stub is
  // calc.exe, but its packaged binary is CalculatorApp.exe -- no shared
  // basename at all (unlike Notepad, where both happen to be notepad.exe).
  // Requiring basename equality to trust the packaged match silently let the
  // identity-less legacy stub win, so Calculator could never bind a window.
  const LEGACY_CALC = { executable: "C:\\Windows\\System32\\calc.exe", args: [] as string[] };
  const PACKAGED_CALC = {
    executable: "C:\\Windows\\explorer.exe",
    args: ["shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"],
    windowExecutable: "CalculatorApp.exe",
    windowExecutablePath: "C:\\Program Files\\WindowsApps\\Microsoft.WindowsCalculator_11.2504.0.0_x64__8wekyb3d8bbwe\\CalculatorApp.exe",
    appUserModelId: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App",
    launchRoute: "packaged" as const,
  };
  const app = await discoverInstalledWindowsApp("calc", async () => JSON.stringify([LEGACY_CALC, PACKAGED_CALC]));
  assert.deepEqual(app, PACKAGED_CALC,
    "a lone packaged match must win even when the legacy stub's basename does not match the packaged app's own executable name");
});

test("the packaged-app lookup tolerates a short query name that is a prefix of Get-StartApps' own longer display name", () => {
  // Regression guard: an agent's own free-text tool argument ("calc") is not
  // an M9R-chosen alias and will not always equal Get-StartApps' longer
  // display name ("Calculator") exactly. Without this, the packaged lookup
  // (the one with the real AppUserModelId) was silently skipped.
  assert.match(WINDOWS_APP_DISCOVERY_SCRIPT, /function PrefixMatches/,
    "the packaged-app lookup must tolerate a short query name that prefixes the app's own longer display name");
  assert.match(WINDOWS_APP_DISCOVERY_SCRIPT, /\$packagedMatches\s*=\s*@\(Get-StartApps\s*\|\s*Where-Object\s*\{[^}]*PrefixMatches/,
    "the Get-StartApps filter itself must call the prefix-tolerant match, not only the exact one");
});

test("shortcut discovery preserves an arbitrary app's registered name and exact renderer", async () => {
  const target = { executable: "C:\\Windows\\explorer.exe", args: ["C:\\Shortcuts\\Orchid Canvas.lnk"],
    windowExecutable: "render.exe", windowExecutablePath: "C:\\Installed\\Orchid\\render.exe", registeredNames: ["Orchid Canvas"] };
  const discovered = await discoverInstalledWindowsApp("Orchid Canvas", async (script, env) => {
    assert.deepEqual(env, { M9R_APP_QUERY_NAME: "Orchid Canvas" });
    assert.match(script, /windowExecutablePath\s*=\s*\$link\.TargetPath/);
    return JSON.stringify([target]);
  });
  assert.deepEqual(discovered, target);
});

test("the discovery script collects App Paths matches without exiting before the packaged-app lookup runs", () => {
  // Regression guard for the real bug: an early `exit 0` right after the App
  // Paths loop meant a legacy compatibility stub always won without the
  // packaged-app (Get-StartApps) lookup ever running. Assert the script no
  // longer short-circuits before that lookup.
  const appPathsLoopEnd = WINDOWS_APP_DISCOVERY_SCRIPT.indexOf("Get-StartApps");
  const textBeforePackagedLookup = WINDOWS_APP_DISCOVERY_SCRIPT.slice(0, appPathsLoopEnd);
  assert.ok(appPathsLoopEnd > 0, "the script must still query Get-StartApps for the packaged app");
  assert.equal(/\bexit\s+0\b/.test(textBeforePackagedLookup), false,
    "the script must not exit before the packaged-app (Get-StartApps) lookup runs");
  assert.match(WINDOWS_APP_DISCOVERY_SCRIPT, /appUserModelId\s*=\s*\[string\]\s+\$app\.AppID/,
    "packaged launch results must carry the exact Windows app identity into window matching");
  assert.match(WINDOWS_APP_DISCOVERY_SCRIPT, /windowExecutablePath\s*=\s*\[IO\.Path\]::GetFullPath/,
    "packaged launch results must carry an exact executable path for self-hosted packaged windows");
});

test("renderer identity resolves launcher description to a unique packaged registration", async () => {
  const root = await mkdtemp(join(tmpdir(), "m9r-installed-apps-"));
  const expected = "C:\\Program Files\\WindowsApps\\Orchid.Canvas\\Canvas.exe";
  const aumid = "Orchid.Canvas_abc123!App";
  const snapshot = { version: 1, appPaths: [], packaged: [{ executable: "C:\\Windows\\explorer.exe",
    args: [`shell:AppsFolder\\${aumid}`], launchRoute: "packaged", appUserModelId: aumid,
    registeredNames: ["Orchid Canvas"], windowExecutablePath: expected }], shortcuts: [] };
  try {
    const inventory = createWindowsInstalledAppInventory({ root, nativeHostPath: "native-host.exe", runNative: async (args) => {
      if (args[0] === "--installed-app-inventory") return JSON.stringify(snapshot);
      assert.deepEqual(args, ["--describe-executable", "C:\\Windows\\System32\\orchid.exe"]);
      return JSON.stringify({ fileDescription: "Windows Orchid Canvas", productName: "Orchid", appUserModelId: null });
    } });
    assert.deepEqual(await inventory.resolveWindowIdentity("C:\\Windows\\System32\\orchid.exe"),
      { appUserModelId: aumid, windowExecutablePath: expected });
    assert.match(WINDOWS_RENDERER_DISCOVERY_SCRIPT, /VersionInfo\.FileDescription/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("renderer identity stays unknown when packaged-name mapping is ambiguous", async () => {
  const root = await mkdtemp(join(tmpdir(), "m9r-installed-apps-"));
  const snapshot = { version: 1, appPaths: [], packaged: ["one", "two"].map((suffix) => ({
    executable: "C:\\Windows\\explorer.exe", args: [`shell:AppsFolder\\Orchid.Canvas_${suffix}!App`],
    launchRoute: "packaged", appUserModelId: `Orchid.Canvas_${suffix}!App`, registeredNames: ["Orchid Canvas"],
    windowExecutablePath: `C:\\Program Files\\Orchid\\${suffix}.exe`,
  })), shortcuts: [] };
  try {
    const inventory = createWindowsInstalledAppInventory({ root, nativeHostPath: "native-host.exe", runNative: async (args) =>
      args[0] === "--installed-app-inventory" ? JSON.stringify(snapshot)
        : JSON.stringify({ fileDescription: "Windows Orchid Canvas", productName: "Orchid" }) });
    assert.equal(await inventory.resolveWindowIdentity("C:\\Windows\\System32\\orchid.exe"), undefined);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("renderer identity does not guess from an unrelated packaged registration", async () => {
  const root = await mkdtemp(join(tmpdir(), "m9r-installed-apps-"));
  const snapshot = { version: 1, appPaths: [], packaged: [{ executable: "C:\\Windows\\explorer.exe",
    args: ["shell:AppsFolder\\Terminal_abc123!App"], launchRoute: "packaged", appUserModelId: "Terminal_abc123!App",
    registeredNames: ["Terminal"], windowExecutablePath: "C:\\Program Files\\Terminal\\Terminal.exe" }], shortcuts: [] };
  try {
    const inventory = createWindowsInstalledAppInventory({ root, nativeHostPath: "native-host.exe", runNative: async (args) =>
      args[0] === "--installed-app-inventory" ? JSON.stringify(snapshot)
        : JSON.stringify({ fileDescription: "Windows Shell Thing", productName: "Unrelated" }) });
    assert.equal(await inventory.resolveWindowIdentity("C:\\Windows\\System32\\shellhost.exe"), undefined);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("throws when the same query genuinely matches two unrelated, non-dedupable apps", async () => {
  const unrelatedOne = { executable: "C:\\Program Files\\AppOne\\one.exe", args: [] as string[] };
  const unrelatedTwo = { executable: "C:\\Program Files\\AppTwo\\two.exe", args: [] as string[] };
  await assert.rejects(
    () => discoverInstalledWindowsApp("notepad", async () => JSON.stringify([unrelatedOne, unrelatedTwo])),
    /multiple installed apps/);
});

test("packaged windows without AUMID require the resolved renderer's exact path", () => {
  const renderer = "C:\\Program Files\\WindowsApps\\Drawing.Package\\Drawing.exe";
  const app = { executable: "C:\\Windows\\explorer.exe", args: ["shell:AppsFolder\\Drawing.Package!App"], appUserModelId: "Drawing.Package!App" };
  const window = { pid: 123, windowId: "456", appName: "Drawing.exe", title: "Untitled", className: "DrawingFrame", visible: true, minimized: false, processPath: renderer };
  assert.equal(stageWindowMatchesApp(window, app), false);
  const resolved = { ...app, windowExecutable: renderer, windowExecutablePath: renderer };
  assert.equal(stageWindowMatchesApp(window, resolved), true);
  assert.equal(stageWindowMatchesApp({ ...window, processPath: "C:\\Other\\Drawing.exe" }, resolved), false);
});

test("Cut 4 cold native lookup resolves registered Chrome and packaged Notepad without full inventory",async()=>{
 const root=await mkdtemp(join(tmpdir(),"cut4-inventory-")),calls:string[][]=[];
 try{
   const inventory=createWindowsInstalledAppInventory({root,nativeHostPath:"host",runPowerShell:async()=>assert.fail("no shell enumeration"),
     runNative:async args=>{
       calls.push(args);
       assert.ok(args[1],"cold selection blocked on all apps");
       return JSON.stringify({version:1,shortcuts:[],packaged:[{...PACKAGED_NOTEPAD,registeredNames:["Notepad"]}],
        appPaths:[{executable:String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,args:[],registeredNames:["chrome.exe"]}]});
     }});
   assert.equal((await inventory.discover("Notepad"))?.windowExecutablePath,PACKAGED_NOTEPAD.windowExecutablePath);
   assert.equal((await inventory.discover("Google Chrome"))?.windowExecutablePath,String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`);
   assert.equal((await inventory.discover("notepad.exe"))?.appUserModelId,PACKAGED_NOTEPAD.appUserModelId);
   assert.deepEqual(calls,[["--installed-app-inventory","notepad"],["--installed-app-inventory","chrome"]]);
 }finally{await rm(root,{recursive:true,force:true});}
});

test("native installed-app inventory persists a snapshot and serves later lookups without rescanning", async () => {
  const root = await mkdtemp(join(tmpdir(), "m9r-installed-apps-"));
  const snapshot = { version: 1, appPaths: [], packaged: [{ ...PACKAGED_NOTEPAD, registeredNames: ["Orchid Canvas"], launchRoute: "packaged" }], shortcuts: [] };
  let firstCalls = 0;
  try {
    const first = createWindowsInstalledAppInventory({ root, nativeHostPath: "native-host.exe", env: { M9R_WINDOWS_APP_DISCOVERY_POWERSHELL: "1" },
      runNative: async () => { firstCalls++; return JSON.stringify(snapshot); } });
    assert.deepEqual(await first.discover("Orchid Canvas"), snapshot.packaged[0]);
    assert.equal(firstCalls, 1);
    const saved = JSON.parse(await readFile(join(root, "windows-installed-apps-v1.json"), "utf8"));
    assert.equal(saved.version, 1);

    const second = createWindowsInstalledAppInventory({ root, nativeHostPath: "native-host.exe", env: {},
      runNative: async () => { throw new Error("snapshot lookup unexpectedly rescanned synchronously"); } });
    assert.deepEqual(await second.discover("Orchid Canvas"), snapshot.packaged[0]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("Section 6-5: a failed scan is logged with its reason and duration even when an older list still answers", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "m9r-installed-apps-"));
  const logged: string[] = [];
  t.mock.method(console, "error", (...parts: unknown[]) => { logged.push(parts.join(" ")); });
  try {
    const snapshot = JSON.stringify({ version: 1, appPaths: [], packaged: [{ ...PACKAGED_NOTEPAD, registeredNames: ["Orchid Canvas"] }], shortcuts: [] });
    await createWindowsInstalledAppInventory({ root, nativeHostPath: "native-host.exe", env: {}, runNative: async () => snapshot }).discover("Orchid Canvas");
    assert.equal(logged.length, 0, "a successful scan logs no failure");
    const restarted = createWindowsInstalledAppInventory({ root, nativeHostPath: "native-host.exe", env: {},
      runNative: async () => { throw new Error("scan timed out\nC:\\private\\second line"); } });
    assert.ok(await restarted.discover("Orchid Canvas"), "the older list still answers");
    for (let wait = 0; wait < 50 && !logged.length; wait++) await new Promise((done) => setTimeout(done, 10));
    assert.equal(logged.length, 1);
    assert.match(logged[0]!, /^\[app-inventory\] \{/);
    const entry = JSON.parse(logged[0]!.slice("[app-inventory] ".length));
    assert.equal(entry.status, "error"); assert.equal(entry.reason, "scan timed out"); assert.equal(entry.olderListInUse, true);
    assert.ok(Number.isFinite(entry.durationMs) && entry.durationMs >= 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("native installed-app discovery failure does not invoke PowerShell unless explicitly enabled", async () => {
  const root = await mkdtemp(join(tmpdir(), "m9r-installed-apps-"));
  try {
    const inventory = createWindowsInstalledAppInventory({ root, nativeHostPath: "native-host.exe", env: {},
      runNative: async () => { throw new Error("native enumeration unavailable"); } });
    await assert.rejects(inventory.discover("Canvas"), /native enumeration unavailable/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("falls back to PowerShell for packaged identity when native enumeration succeeds but returns zero packaged apps", async () => {
  // Regression guard for the real, still-unexplained native bug (see
  // packaged-apps-diagnostic.log): packaged_apps() in installed_apps.rs can
  // succeed with no COM error yet return zero packaged apps system-wide,
  // while the registry-based App Paths data in the same call stays healthy.
  // Before the native rewrite this ran entirely through PowerShell and
  // worked, so recover packaged identity through that proven path rather
  // than silently losing it whenever the native scan's packaged list is
  // empty.
  const root = await mkdtemp(join(tmpdir(), "m9r-installed-apps-"));
  const packagedCalculator = {
    executable: "C:\\Windows\\explorer.exe", args: ["shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"],
    windowExecutable: "CalculatorApp.exe", appUserModelId: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App",
    registeredNames: ["Calculator"], launchRoute: "packaged" as const,
  };
  let powerShellCalls = 0;
  try {
    const inventory = createWindowsInstalledAppInventory({
      root, nativeHostPath: "native-host.exe", env: {},
      runNative: async () => JSON.stringify({ version: 1, appPaths: [{ executable: "C:\\Windows\\system32\\calc.exe", args: [] }], packaged: [], shortcuts: [] }),
      runPowerShell: async () => { powerShellCalls += 1; return JSON.stringify([packagedCalculator]); },
    });
    const app = await inventory.discover("calc");
    assert.equal(powerShellCalls, 1);
    assert.equal(app?.appUserModelId, packagedCalculator.appUserModelId);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a successful PowerShell renderer fallback is reused across launches", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "m9r-renderer-"));
  let calls = 0;
  try {
    const inventory = createWindowsInstalledAppInventory({
      root, nativeHostPath: "unused", env: { M9R_WINDOWS_APP_DISCOVERY_POWERSHELL: "1" },
      runNative: async ([op]) => {
        if (op === "--describe-executable") throw new Error("unavailable");
        return JSON.stringify({ version: 1, appPaths: [], packaged: [], shortcuts: [] });
      },
      runPowerShell: async () => {
        calls++;
        await new Promise(resolve => setTimeout(resolve, 40));
        return JSON.stringify({ fileDescription: "Orchid" });
      },
    });
    const start = performance.now();
    for (let i = 0; i < 4; i++) await inventory.resolveWindowIdentity("C:\\Apps\\orchid.exe");
    t.diagnostic(`four renderer lookups elapsed ${performance.now() - start} ms, ${calls} shells`);
    assert.equal(calls, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("an empty packaged scan pays the slow PowerShell lookup and executable description once per app, not once per launch", async () => {
  const root = await mkdtemp(join(tmpdir(), "m9r-installed-apps-"));
  const calls: string[] = [];
  try {
    const inventory = createWindowsInstalledAppInventory({
      root, nativeHostPath: "native-host.exe", env: {},
      runNative: async (args) => {
        calls.push(args[0]!);
        return args[0] === "--describe-executable" ? JSON.stringify({ fileDescription: "Orchid" })
          : JSON.stringify({ version: 1, appPaths: [{ executable: "C:\\Apps\\orchid.exe", args: [], registeredNames: ["orchid.exe"] }], packaged: [], shortcuts: [] });
      },
      runPowerShell: async () => { calls.push("powershell"); return "[]"; },
    });
    for (let launch = 0; launch < 3; launch++) {
      assert.equal((await inventory.discover("orchid"))?.executable, "C:\\Apps\\orchid.exe");
      await inventory.resolveWindowIdentity("C:\\Apps\\orchid.exe");
    }
    assert.deepEqual(calls, ["--installed-app-inventory", "powershell", "--describe-executable"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("does not fall back to PowerShell when native packaged apps exist but simply do not match this name", async () => {
  const root = await mkdtemp(join(tmpdir(), "m9r-installed-apps-"));
  let powerShellCalls = 0;
  try {
    const inventory = createWindowsInstalledAppInventory({
      root, nativeHostPath: "native-host.exe", env: {},
      runNative: async () => JSON.stringify({ version: 1, appPaths: [], packaged: [PACKAGED_NOTEPAD], shortcuts: [] }),
      runPowerShell: async () => { powerShellCalls += 1; return JSON.stringify([]); },
    });
    const app = await inventory.discover("some-unrelated-app");
    assert.equal(app, undefined);
    assert.equal(powerShellCalls, 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});
