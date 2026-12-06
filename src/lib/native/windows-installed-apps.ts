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

/** Resolve compatibility launchers through Windows' installed app metadata.
 * No per-app renderer aliases, title substring guesses, or unrelated fresh HWNDs.
 * Data crosses the PowerShell boundary only through an environment variable.
 */
export const WINDOWS_RENDERER_DISCOVERY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$launcher = Get-Item -LiteralPath $env:M9R_APP_LAUNCHER
function Key([string] $value) { ($value.ToLowerInvariant() -replace '\.exe$', '' -replace '[^\p{L}\p{N}]', '') }
$description = [string] $launcher.VersionInfo.FileDescription
$names = @($launcher.BaseName, $description)
# Windows compatibility stubs commonly retain the OS brand in FileDescription
# while StartApps exposes the same registered product without that brand.
if ($description -match '^Windows\s+(.+)$') { $names += $Matches[1] }
$keys = @($names | Where-Object { $_ } | ForEach-Object { Key $_ })
$shell = New-Object -ComObject Shell.Application
$item = $shell.Namespace($launcher.DirectoryName).ParseName($launcher.Name)
$aumid = if ($env:M9R_APP_AUMID) { $env:M9R_APP_AUMID } else { [string] $item.ExtendedProperty('System.AppUserModel.ID') }
$found = @()
foreach ($app in @(Get-StartApps | Where-Object { if ($env:M9R_APP_AUMID) { $_.AppID -eq $aumid } else { ($keys -contains (Key $_.Name)) -or ($aumid -and $_.AppID -eq $aumid) } })) {
  if ($app.AppID -notmatch '^([^!]+)!([^!]+)$') { continue }
  $family = $Matches[1]; $id = $Matches[2]
  $packageName = $family.Substring(0, $family.LastIndexOf('_'))
  foreach ($package in @(Get-AppxPackage -Name $packageName | Where-Object PackageFamilyName -eq $family)) {
    $manifest = $package | Get-AppxPackageManifest
    foreach ($entry in @($manifest.Package.Applications.Application | Where-Object Id -eq $id)) {
      if ($entry.Executable) { $found += [IO.Path]::GetFullPath((Join-Path $package.InstallLocation ([string] $entry.Executable))) }
    }
  }
}
ConvertTo-Json -InputObject @($found | Sort-Object -Unique) -Compress
`;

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
# packaged match. Everything else gets the AUMID for free and skips it; the
# rare window that truly has no AUMID (for example, current Notepad's own
# HWND) still gets resolved later by the lazy renderer lookup in
# task-desktop-stage.ts, which calls discoverInstalledWindowExecutable only
# when the cheap AUMID match actually fails.
$packagedMatches = @(Get-StartApps | Where-Object { (Matches $_.Name) -or ($_.Name -match '^Windows\s+(.+)$' -and (Matches $Matches[1])) })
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

function uniqueImage(paths: string[]): string | undefined {
  const unique = [...new Map(paths.map((path) => [path.toLowerCase(), path])).values()];
  return unique.length === 1 ? unique[0] : undefined;
}

function selectInstalledApp(name: string, apps: InstalledWindowsApp[]): InstalledWindowsApp | undefined {
  const unique = [...new Map(apps.map((app) => [
    JSON.stringify([app.executable, ...app.args].map((value) => value.toLowerCase())), app,
  ])).values()];
  const packaged = unique.filter((app) => app.appUserModelId);
  if (packaged.length === 1 && unique.every((app) => app === packaged[0]
    || (packaged[0].windowExecutablePath && win32.basename(app.executable).toLowerCase() === win32.basename(packaged[0].windowExecutablePath).toLowerCase())
    || (packaged[0].windowExecutable && win32.basename(app.executable).toLowerCase() === packaged[0].windowExecutable.toLowerCase()))) {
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

export async function discoverInstalledWindowExecutable(executable: string, query: PowerShellQuery,
  appUserModelId?: string): Promise<string | undefined> {
  const paths: unknown = JSON.parse((await query(WINDOWS_RENDERER_DISCOVERY_SCRIPT, {
    M9R_APP_LAUNCHER: executable, M9R_APP_AUMID: appUserModelId ?? "",
  })).replace(/^\uFEFF/, ""));
  if (!Array.isArray(paths) || paths.some((path) => typeof path !== "string" || !win32.isAbsolute(path) || !/\.exe$/i.test(path))) return undefined;
  return uniqueImage(paths);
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
  const restored = supported ? readFile(file, "utf8").then((disk) => {
    if (Buffer.byteLength(disk) <= INVENTORY_LIMIT_BYTES) snapshot = parseSnapshot(disk);
  }).catch(() => {}) : Promise.resolve();

  function refreshInBackground(): Promise<void> {
    if (refresh) return refresh;
    if (!supported || Date.now() < refreshAfter) return Promise.resolve();
    refresh = (async () => {
      try {
        await restored;
        snapshot = parseSnapshot(await runNative(["--installed-app-inventory"], 25_000));
        refreshFailure = undefined;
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

  const runPowerShell: PowerShellQuery = (script, env) => {
    const merged = { ...environment, ...env };
    const values = Object.fromEntries(Object.entries(merged)
      .filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    return powerShell(script, values);
  };

  return {
    warm,
    async discover(name: string) {
      let inventory: InstalledAppSnapshot | undefined;
      try {
        inventory = await getSnapshot();
      } catch (error) {
        if (!fallback) throw error;
      }
      if (!inventory) return fallback && supported ? discoverInstalledWindowsApp(name, runPowerShell) : undefined;
      const key = appNameKey(name);
      const registered = [...inventory.appPaths.filter((app) => hasName(app, key)),
        ...inventory.packaged.filter((app) => hasPackagedName(app, key))];
      return selectInstalledApp(name, registered.length ? registered : inventory.shortcuts.filter((app) => hasName(app, key)));
    },
    async resolveWindowExecutable(executable: string, appUserModelId?: string) {
      let inventory: InstalledAppSnapshot | undefined;
      try {
        inventory = await getSnapshot();
      } catch (error) {
        if (!fallback) throw error;
      }
      if (!inventory) return fallback && supported ? discoverInstalledWindowExecutable(executable, runPowerShell, appUserModelId) : undefined;
      const key = appNameKey(win32.basename(executable));
      return uniqueImage(inventory.packaged.filter((app) => appUserModelId
        ? appUserModelId.toLowerCase() === app.appUserModelId?.toLowerCase()
        : hasPackagedName(app, key) || appNameKey(app.windowExecutable ?? "") === key)
        .flatMap((app) => app.windowExecutablePath ? [app.windowExecutablePath] : []));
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
