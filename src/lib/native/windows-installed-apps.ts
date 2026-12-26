import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, win32 } from "node:path";

export interface InstalledWindowsApp {
  executable: string;
  args: string[];
  windowExecutable?: string;
  /** Exact process image path for packaged apps that own their HWND directly. */
  windowExecutablePath?: string;
  /** Exact AppsFolder identity used to distinguish generic frame-host HWNDs. */
  appUserModelId?: string;
  registeredNames?: string[];
  launchRoute?: "packaged" | "shortcut";
}

/** Describe executable identity using Windows' installed-app metadata. */
export const WINDOWS_RENDERER_DISCOVERY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$launcher = Get-Item -LiteralPath $env:M9R_APP_LAUNCHER
$description = [string] $launcher.VersionInfo.FileDescription
$shell = New-Object -ComObject Shell.Application
$item = $shell.Namespace($launcher.DirectoryName).ParseName($launcher.Name)
$aumid = [string] $item.ExtendedProperty('System.AppUserModel.ID')
ConvertTo-Json -InputObject @{ fileDescription = $description; productName = [string] $launcher.VersionInfo.ProductName; appUserModelId = $aumid } -Compress
`;

export const WINDOWS_RENDERER_IDENTITY_FALLBACK_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$launcher = Get-Item -LiteralPath $env:M9R_APP_LAUNCHER
function Key([string] $value) { ($value.ToLowerInvariant() -replace '\.exe$', '' -replace '[^\p{L}\p{N}]', '') }
$description = [string] $launcher.VersionInfo.FileDescription
$productName = [string] $launcher.VersionInfo.ProductName
$shell = New-Object -ComObject Shell.Application
$item = $shell.Namespace($launcher.DirectoryName).ParseName($launcher.Name)
$aumid = [string] $item.ExtendedProperty('System.AppUserModel.ID')
$names = @($launcher.BaseName, $description, ($description -replace '^Windows\s+', '')) | Where-Object { $_ }
$keys = @($names | ForEach-Object { Key $_ })
$apps = @(Get-StartApps | Where-Object { ($aumid -and $_.AppID -eq $aumid) -or ($keys -contains (Key $_.Name)) })
$resolved = @()
foreach ($app in $apps) {
  if ($app.AppID -notmatch '^([^!]+)!([^!]+)$') { continue }
  $family = $Matches[1]; $id = $Matches[2]
  $packageName = $family.Substring(0, $family.LastIndexOf('_'))
  foreach ($package in @(Get-AppxPackage -Name $packageName | Where-Object PackageFamilyName -eq $family)) {
    $manifest = $package | Get-AppxPackageManifest
    foreach ($entry in @($manifest.Package.Applications.Application | Where-Object Id -eq $id)) {
      if ($entry.Executable) { $resolved += @{ appUserModelId = [string] $app.AppID; windowExecutablePath = [IO.Path]::GetFullPath((Join-Path $package.InstallLocation ([string] $entry.Executable))) } }
    }
  }
}
$resolved = @($resolved | Sort-Object appUserModelId, windowExecutablePath -Unique)
if ($resolved.Count -eq 1) { ConvertTo-Json -InputObject $resolved[0] -Compress }
else { ConvertTo-Json -InputObject @{} -Compress }
`;

export interface ResolvedWindowIdentity {
  windowExecutablePath?: string;
  appUserModelId?: string;
}

interface ExecutableDescription {
  fileDescription?: string;
  productName?: string;
  appUserModelId?: string;
  windowExecutablePath?: string;
}

function appNameKey(value: string): string {
  return value.toLowerCase().replace(/\.exe$/, "").replace(/[^\p{L}\p{N}]/gu, "");
}

// Read Windows' own registrations and user shortcuts. The requested name is
// data in an environment variable, never interpolated into PowerShell code.
export const WINDOWS_APP_DISCOVERY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
function Key([string] $value) { ($value.ToLowerInvariant() -replace '\.exe$', '' -replace '[^\p{L}\p{N}]', '') }
$queryKey = Key $env:M9R_APP_QUERY_NAME
function Matches([string] $value) { $queryKey -eq (Key $value) }
# A caller (an agent's own free-text tool argument, not an M9R-chosen alias)
# may ask for an app by a short/common name that is an exact key match for a
# legacy App Paths registry stub but not for Get-StartApps' own longer
# display name -- e.g. "calc" exactly matches the App Paths subkey calc.exe,
# but never equals Get-StartApps' own name "Calculator". That silently
# skipped the packaged lookup entirely and let the identity-less legacy stub
# win by default (confirmed live: Calculator could never bind as a result).
# Tolerate the query being a whole-word-boundary prefix of the packaged
# app's own name for this lookup only; the App Paths loop above stays exact,
# since registry subkey names are already canonical short exe names and
# broadening there risks matching an unrelated app instead.
function PrefixMatches([string] $value) { $queryKey.Length -ge 3 -and (Key $value).StartsWith($queryKey) }
$found = @()
foreach ($root in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths')) {
  foreach ($key in @(Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue)) {
    if (Matches $key.PSChildName) {
      $target = $key.GetValue('')
      if ($target -and (Test-Path -LiteralPath $target -PathType Leaf)) {
        $version = (Get-Item -LiteralPath $target -ErrorAction SilentlyContinue).VersionInfo
        $found += @{ executable = $target; args = @(); registeredNames = @(@([string] $version.FileDescription, [string] $version.ProductName) | Where-Object { $_ } | Sort-Object -Unique) }
      }
    }
  }
}
# Packaged apps have exact registered names and stable activation IDs; the
# AppUserModelId alone is enough for window matching in the common case (see
# stageWindowMatchesApp). Resolving the exact executable via Get-AppxPackage |
# Get-AppxPackageManifest is a real cost (COM calls, manifest XML parsing) that
# only earns its keep when there's an actual ambiguity to resolve: a legacy App
# Paths compatibility stub also registered for this name, or more than one
# packaged match. Everything else gets the AUMID for free and skips it. The
# launch path resolves executable identity against this cached inventory
# before making any existing-window or launch decision.
$packagedMatches = @(Get-StartApps | Where-Object { (Matches $_.Name) -or (PrefixMatches $_.Name) -or ($_.Name -match '^Windows\s+(.+)$' -and (Matches $Matches[1] -or (PrefixMatches $Matches[1]))) })
$needsExactIdentity = ($found.Count -gt 0) -or ($packagedMatches.Count -gt 1)
foreach ($app in $packagedMatches) {
  if ($app.AppID -notmatch '^([^!]+)!([^!]+)$') { continue }
  $family = $Matches[1]; $id = $Matches[2]
  if (-not $needsExactIdentity) {
    $found += @{ executable = (Join-Path $env:SystemRoot 'explorer.exe'); args = @('shell:AppsFolder\' + $app.AppID); appUserModelId = [string] $app.AppID; registeredNames = @([string] $app.Name) }
    continue
  }
  $packageName = $family.Substring(0, $family.LastIndexOf('_'))
  $package = Get-AppxPackage -Name $packageName | Where-Object PackageFamilyName -eq $family | Select-Object -First 1
  if (-not $package) { continue }
  $manifest = $package | Get-AppxPackageManifest
  $entry = $manifest.Package.Applications.Application | Where-Object Id -eq $id | Select-Object -First 1
  if (-not $entry.Executable) { continue }
  $found += @{ executable = (Join-Path $env:SystemRoot 'explorer.exe'); args = @('shell:AppsFolder\' + $app.AppID); windowExecutable = [IO.Path]::GetFileName($entry.Executable); windowExecutablePath = [IO.Path]::GetFullPath((Join-Path $package.InstallLocation ([string] $entry.Executable))); appUserModelId = [string] $app.AppID; registeredNames = @([string] $app.Name) }
}
if ($found.Count -gt 0) {
  ConvertTo-Json -InputObject @($found) -Compress -Depth 3
  exit 0
}
$shell = New-Object -ComObject WScript.Shell
$roots = @()
if ($env:APPDATA) { $roots += Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar' }
$roots += @([Environment]::GetFolderPath('StartMenu'), [Environment]::GetFolderPath('CommonStartMenu'), [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'))
foreach ($root in $roots) {
  if (-not $root) { continue }
  foreach ($file in @(Get-ChildItem -LiteralPath $root -Filter *.lnk -Recurse -ErrorAction SilentlyContinue)) {
    $link = $shell.CreateShortcut($file.FullName)
    if (-not (Matches $file.BaseName) -and -not (Matches ([IO.Path]::GetFileName($link.TargetPath)))) { continue }
    if ($link.TargetPath -match '\.exe$' -and (Test-Path -LiteralPath $link.TargetPath)) {
      if ($link.Arguments) {
        $found += @{ executable = (Join-Path $env:SystemRoot 'explorer.exe'); args = @($file.FullName); windowExecutable = [IO.Path]::GetFileName($link.TargetPath); windowExecutablePath = $link.TargetPath; registeredNames = @($file.BaseName) }
      } else { $found += @{ executable = $link.TargetPath; args = @(); registeredNames = @($file.BaseName) } }
    }
  }
}
ConvertTo-Json -InputObject @($found) -Compress -Depth 3
`;


type PowerShellQuery = (script: string, env: Record<string, string>) => Promise<string>;
type NativeInstalledAppCommand = (args: string[], timeout: number) => Promise<string>;

function isInstalledApp(app: InstalledWindowsApp): boolean {
  const absoluteExe = (path: unknown): path is string =>
    typeof path === "string" && win32.isAbsolute(path) && /\.exe$/i.test(path) && !/[\u0000-\u001f]/.test(path);
  const shortcut = typeof app?.args?.[0] === "string" && win32.isAbsolute(app.args[0])
    && /\.lnk$/i.test(app.args[0]) && !/[\u0000-\u001f]/.test(app.args[0]);
  const packaged = typeof app?.appUserModelId === "string" && /^[A-Za-z0-9_.-]+![A-Za-z0-9_.-]+$/.test(app.appUserModelId)
    && app?.args?.[0] === "shell:AppsFolder\\" + app.appUserModelId;
  return Boolean(app && absoluteExe(app.executable) && Array.isArray(app.args)
    && (app.args.length === 0 || (app.args.length === 1 && (packaged || shortcut)))
    && (app.windowExecutable === undefined || (typeof app.windowExecutable === "string" && /^[^\\/]+\.exe$/i.test(app.windowExecutable)))
    && (app.windowExecutablePath === undefined || absoluteExe(app.windowExecutablePath))
    && (app.appUserModelId === undefined || packaged)
    && (app.launchRoute === undefined || (app.launchRoute === "packaged" && packaged) || (app.launchRoute === "shortcut" && shortcut))
    && (app.registeredNames === undefined || (Array.isArray(app.registeredNames) && app.registeredNames.length <= 16
      && app.registeredNames.every((value: unknown) => typeof value === "string" && value.length <= 300 && !/[\u0000-\u001f]/.test(value)))));
}

function normalizeInstalledApp(value: unknown): InstalledWindowsApp | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const candidate = value as InstalledWindowsApp;
  const shortcutTarget = typeof candidate.args?.[0] === "string"
    ? /^shell:AppsFolder\\([A-Za-z0-9_.-]+![A-Za-z0-9_.-]+)$/i.exec(candidate.args[0])?.[1]
    : undefined;
  const normalized = {
    ...candidate,
    ...(candidate.appUserModelId || !shortcutTarget ? {} : { appUserModelId: shortcutTarget }),
    ...(candidate.launchRoute || !shortcutTarget ? {} : { launchRoute: "packaged" as const }),
  };
  return isInstalledApp(normalized) ? normalized : undefined;
}

function selectInstalledApp(name: string, apps: InstalledWindowsApp[]): InstalledWindowsApp | undefined {
  const unique = [...new Map(apps.map((app) => [
    JSON.stringify([app.executable, ...app.args].map((value) => value.toLowerCase())), app,
  ])).values()];
  const packaged = unique.filter((app) => app.appUserModelId);
  // Every candidate here already passed the same name-matching query (the
  // legacy App Paths/shortcut lookups and the packaged Get-StartApps lookup
  // each independently filter on the identical query key) -- a lone packaged
  // match with a resolved renderer (windowExecutable/windowExecutablePath,
  // proven via the native host's own package-image lookup) is the modern,
  // exact identity for that name regardless of whether a legacy
  // compatibility stub's own executable basename happens to differ from the
  // packaged app's real binary name. Requiring basename equality for this
  // case silently preferred an identity-less legacy stub over the correct
  // packaged app whenever the two names genuinely differ (confirmed live:
  // Calculator's App Paths stub is calc.exe, but its packaged binary is
  // CalculatorApp.exe, so this never matched and Calculator could never
  // bind). But a packaged match with NO resolved renderer at all is not yet
  // proven to be the right app for a generic query name, so that case still
  // falls through to the ambiguity error below rather than guessing.
  if (packaged.length === 1 && (packaged[0].windowExecutablePath || packaged[0].windowExecutable)) {
    return packaged[0];
  }
  if (unique.length > 1) {
    const candidates = unique.slice(0, 10).map((app) => app.appUserModelId ?? app.executable).join(", ");
    throw new Error('Windows found multiple installed apps named "' + name + '" (' + candidates + '); select the intended app.');
  }
  return unique[0];
}

function powerShell(script: string, env: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 15_000, maxBuffer: 256 * 1024, env: { ...process.env, ...env } },
      (error, stdout) => error ? reject(new Error("Emergency Windows app discovery failed.", { cause: error })) : resolve(stdout));
  });
}

export async function discoverInstalledWindowsApp(name: string, query: PowerShellQuery): Promise<InstalledWindowsApp | undefined> {
  const parsed: unknown = JSON.parse((await query(WINDOWS_APP_DISCOVERY_SCRIPT, { M9R_APP_QUERY_NAME: name.trim() })).replace(/^\uFEFF/, ""));
  if (!Array.isArray(parsed)) throw new Error("Windows app discovery returned an invalid inventory.");
  return selectInstalledApp(name, parsed.map(normalizeInstalledApp)
    .filter((app): app is InstalledWindowsApp => app !== undefined));
}

function parseExecutableDescription(output: string): ExecutableDescription | undefined {
  let value: unknown;
  try { value = JSON.parse(output.replace(/^\uFEFF/, "")); } catch { return undefined; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  return {
    ...(typeof item.fileDescription === "string" ? { fileDescription: item.fileDescription } : {}),
    ...(typeof item.productName === "string" ? { productName: item.productName } : {}),
    ...(typeof item.appUserModelId === "string" && item.appUserModelId ? { appUserModelId: item.appUserModelId } : {}),
    ...(typeof item.windowExecutablePath === "string" ? { windowExecutablePath: item.windowExecutablePath } : {}),
  };
}

function identityFromDescription(executable: string, description: ExecutableDescription,
  packaged: InstalledWindowsApp[]): ResolvedWindowIdentity | undefined {
  const rawNames = [win32.basename(executable), description.fileDescription ?? "",
    (description.fileDescription ?? "").replace(/^Windows\s+/i, "")];
  const keys = rawNames.filter(Boolean).map(appNameKey);
  const matches = packaged.filter((app) => (description.appUserModelId
    && description.appUserModelId.toLowerCase() === app.appUserModelId?.toLowerCase())
    || keys.some((key) => hasPackagedName(app, key)));
  const unique = [...new Map(matches.map((app) => [JSON.stringify([
    app.appUserModelId?.toLowerCase() ?? "", app.windowExecutablePath?.toLowerCase() ?? "",
  ]), app])).values()];
  if (unique.length !== 1) return undefined;
  const match = unique[0]!;
  return {
    ...(match.appUserModelId ? { appUserModelId: match.appUserModelId } : {}),
    ...(match.windowExecutablePath ? { windowExecutablePath: match.windowExecutablePath } : {}),
  };
}

interface InstalledAppSnapshot {
  version: 1;
  appPaths: InstalledWindowsApp[];
  packaged: InstalledWindowsApp[];
  shortcuts: InstalledWindowsApp[];
}

const INVENTORY_REFRESH_MS = 10 * 60_000;
const INVENTORY_RETRY_MS = 60_000;
const INVENTORY_LIMIT_BYTES = 4 * 1024 * 1024;

function parseSnapshot(output: string): InstalledAppSnapshot {
  const snapshot = JSON.parse(output) as Partial<InstalledAppSnapshot> | null;
  if (snapshot?.version !== 1 || !Array.isArray(snapshot.appPaths)
    || !Array.isArray(snapshot.packaged) || !Array.isArray(snapshot.shortcuts)) {
    throw new Error("The native Windows app inventory is invalid.");
  }
  return {
    version: 1,
    appPaths: snapshot.appPaths.filter((app) => isInstalledApp(app) && app.args.length === 0 && !app.launchRoute),
    packaged: snapshot.packaged.filter((app) => isInstalledApp(app) && app.launchRoute === "packaged"),
    shortcuts: snapshot.shortcuts.filter((app) => isInstalledApp(app) && (app.args.length === 0 || app.launchRoute === "shortcut")),
  };
}

function hasName(app: InstalledWindowsApp, key: string): boolean {
  return app.registeredNames?.some((name) => appNameKey(name) === key) ?? false;
}

function hasPackagedName(app: InstalledWindowsApp, key: string): boolean {
  return app.registeredNames?.some((name) => appNameKey(name) === key || (
    /^Windows\s+/i.test(name) && appNameKey(name.replace(/^Windows\s+/i, "")) === key)) ?? false;
}

export function createWindowsInstalledAppInventory(options: {
  root: string;
  nativeHostPath: string;
  env?: Record<string, string | undefined>;
  runNative?: NativeInstalledAppCommand;
  runPowerShell?: PowerShellQuery;
}) {
  const file = join(options.root, "windows-installed-apps-v1.json");
  const environment = { ...process.env, ...(options.env ?? {}) };
  const fallback = environment.M9R_WINDOWS_APP_DISCOVERY_POWERSHELL === "1";
  const supported = Boolean(options.runNative) || process.platform === "win32";
  const runNative = options.runNative ?? ((args: string[], timeout: number) => new Promise<string>((resolve, reject) => {
    execFile(options.nativeHostPath, args, { windowsHide: true, timeout, maxBuffer: INVENTORY_LIMIT_BYTES, env: environment },
      (error, stdout, stderr) => error
        ? reject(new Error(stderr.trim() || error.message.split("\n")[0], { cause: error }))
        : resolve(stdout));
  }));
  let snapshot: InstalledAppSnapshot | undefined;
  let refreshFailure: unknown;
  let refreshAfter = 0;
  let refresh: Promise<void> | undefined;
  // Answers that each cost a child process, kept until the next inventory refresh. A failure is not kept.
  const answers = new Map<string, Promise<unknown>>();
  function once<T>(key: string, ask: () => Promise<T>): Promise<T> {
    const known = answers.get(key) as Promise<T> | undefined;
    if (known) return known;
    const answer = ask();
    answers.set(key, answer);
    answer.catch(() => { if (answers.get(key) === answer) answers.delete(key); });
    return answer;
  }
  const restored = supported ? readFile(file, "utf8").then((disk) => {
    if (Buffer.byteLength(disk) <= INVENTORY_LIMIT_BYTES) snapshot = parseSnapshot(disk);
  }).catch(() => {}) : Promise.resolve();

  function refreshInBackground(): Promise<void> {
    if (refresh) return refresh;
    if (!supported || Date.now() < refreshAfter) return Promise.resolve();
    refresh = (async () => {
      const startedAt = performance.now();
      try {
        await restored;
        snapshot = parseSnapshot(await runNative(["--installed-app-inventory"], 25_000));
        refreshFailure = undefined;
        answers.clear();
        refreshAfter = Date.now() + INVENTORY_REFRESH_MS;
        const temporary = file + "." + randomUUID() + ".tmp";
        try {
          await mkdir(options.root, { recursive: true });
          await writeFile(temporary, JSON.stringify(snapshot), { flag: "wx", mode: 0o600 });
          await rename(temporary, file);
        } finally {
          await rm(temporary, { force: true }).catch(() => {});
        }
      } catch (error) {
        if (refreshAfter <= Date.now()) refreshAfter = Date.now() + INVENTORY_RETRY_MS;
        if (!snapshot) refreshFailure = error;
        // An older list hides this failure from every caller, and a list without packaged apps costs about 7 s per app launch.
        console.error(`[app-inventory] ${JSON.stringify({ status: "error", durationMs: Math.round(performance.now() - startedAt), olderListInUse: snapshot !== undefined,
          reason: (error instanceof Error ? error.message : String(error)).split("\n")[0]!.slice(0, 200) })}`);
      }
    })().finally(() => { refresh = undefined; });
    return refresh;
  }

  function warm(): void {
    void refreshInBackground();
  }

  async function getSnapshot(): Promise<InstalledAppSnapshot | undefined> {
    if (!supported) return undefined;
    if (!snapshot) {
      await restored;
      if (!snapshot) await refreshInBackground();
      if (!snapshot && refreshFailure) throw refreshFailure;
    }
    warm();
    return snapshot;
  }

  const runPowerShell: PowerShellQuery = options.runPowerShell ?? ((script, env) => {
    const merged = { ...environment, ...env };
    const values = Object.fromEntries(Object.entries(merged)
      .filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    return powerShell(script, values);
  });

  return {
    warm,
    async discover(name: string) {
      const nameKey=appNameKey(name);
      const key=nameKey==="googlechrome"?"chrome":nameKey==="windowsnotepad"?"notepad":nameKey;
      if(supported && (key==="chrome" || key==="notepad")){
        await restored;
        // Do not wait behind the complete Start Menu crawl for an exact registered image.
        const lookup=(data:InstalledAppSnapshot)=>{
          if(key==="notepad")return selectInstalledApp(name,data.packaged.filter(app=>
            hasPackagedName(app,key) && !!app.windowExecutablePath && app.windowExecutable?.toLowerCase()==="notepad.exe"));
          const app=selectInstalledApp(name,data.appPaths.filter(a=>hasName(a,key) && win32.basename(a.executable).toLowerCase()==="chrome.exe"));
          if(app)return {...app,windowExecutablePath:app.executable};
        };
        const direct=(snapshot && lookup(snapshot)) ?? await once("registered:"+key,async()=>
          lookup(parseSnapshot(await runNative(["--installed-app-inventory",key],1500)))).catch(()=>undefined);
        if(direct)return direct;
      }
      let inventory: InstalledAppSnapshot | undefined;
      try {
        inventory = await getSnapshot();
      } catch (error) {
        if (!fallback) throw error;
      }
      if (!inventory) return fallback && supported ? once(`discovery:${nameKey}`, () => discoverInstalledWindowsApp(name, runPowerShell)) : undefined;
      const fallbackKey=nameKey;
      let packagedMatches = inventory.packaged.filter((app) => hasPackagedName(app, fallbackKey));
      // An empty packaged list was the rule, not a rare native failure: the
      // host wrote windowExecutable as an object and parseSnapshot dropped
      // every packaged app (fixed in installed_apps.rs). The fallback added by
      // d8b7fd5b stays for a scan that really is empty, or a snapshot saved by
      // an older host. It costs seconds, so it runs once per app. When the
      // native scan's own packaged list is empty, ask that proven path for
      // this one name's packaged identity rather than silently losing it.
      if (packagedMatches.length === 0 && inventory.packaged.length === 0 && supported) {
        try {
          const viaPowerShell = await once(`packaged:${fallbackKey}`, () => discoverInstalledWindowsApp(name, runPowerShell));
          if (viaPowerShell?.appUserModelId) packagedMatches = [viaPowerShell];
        } catch { /* best effort -- appPaths/shortcuts below still apply */ }
      }
      const registered = [...inventory.appPaths.filter((app) => hasName(app, fallbackKey)), ...packagedMatches];
      return selectInstalledApp(name, registered.length ? registered : inventory.shortcuts.filter((app) => hasName(app, fallbackKey)));
    },
    async resolveWindowIdentity(executable: string, appUserModelId?: string): Promise<ResolvedWindowIdentity | undefined> {
      let inventory: InstalledAppSnapshot | undefined;
      try {
        inventory = await getSnapshot();
      } catch (error) {
        if (!fallback) throw error;
      }
      if (inventory) {
        if (appUserModelId) {
          return identityFromDescription(executable, { appUserModelId }, inventory.packaged);
        }
        const description = await once(`describe:${executable.toLowerCase()}`, async () => {
          try {
            const native = parseExecutableDescription(await runNative(["--describe-executable", executable], 5_000));
            if (native || !fallback) return native;
          } catch (error) {
            if (!fallback) throw error;
          }
          return parseExecutableDescription(await runPowerShell(WINDOWS_RENDERER_DISCOVERY_SCRIPT,
            { M9R_APP_LAUNCHER: executable }));
        });
        if (!description) return undefined;
        return identityFromDescription(executable, description, inventory.packaged);
      }
      if (!fallback || !supported) return undefined;
      const described = await once(`renderer:${executable.toLowerCase()}`, () =>
        runPowerShell(WINDOWS_RENDERER_IDENTITY_FALLBACK_SCRIPT, { M9R_APP_LAUNCHER: executable }));
      const resolved = parseExecutableDescription(described);
      if (!resolved || !resolved.windowExecutablePath || !win32.isAbsolute(resolved.windowExecutablePath)
        || !/\.exe$/i.test(resolved.windowExecutablePath)) return undefined;
      return { windowExecutablePath: resolved.windowExecutablePath,
        ...(resolved.appUserModelId ? { appUserModelId: resolved.appUserModelId } : {}) };
    },
    async activate(app: InstalledWindowsApp): Promise<number | undefined> {
      const args = app.launchRoute === "packaged" && app.appUserModelId
        ? ["--activate-installed-app", app.appUserModelId]
        : app.launchRoute === "shortcut" && app.args[0] ? ["--launch-installed-shortcut", app.args[0]] : undefined;
      if (!args || !isInstalledApp(app)) throw new Error("Invalid native installed-app launch identity.");
      const response: unknown = JSON.parse(await runNative(args, 5_000));
      if (!response || typeof response !== "object" || !("activated" in response) || response.activated !== true) {
        throw new Error("The native Windows host did not acknowledge app activation.");
      }
      const processId = "processId" in response ? response.processId : undefined;
      return typeof processId === "number" && Number.isSafeInteger(processId) && processId > 0 ? processId : undefined;
    },
  };
}
