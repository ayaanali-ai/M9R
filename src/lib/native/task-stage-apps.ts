import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep, win32 } from "node:path";

export interface StageAppLaunchSpec {
  executable: string;
  args: string[];
  windowExecutable?: string;
  /** Exact image path used to distinguish a packaged app from a same-named legacy executable. */
  windowExecutablePath?: string;
  appUserModelId?: string;
}

/** The browser executable family that the stage broker knows how to attach. */
export type StageBrowserKind = "chrome" | "msedge";

export interface BrowserWindowCandidate {
  pid: number;
  windowId: string;
  appName: string;
  /** Native process image when available; appName remains the compatibility fallback. */
  processName?: string | null;
  /** Shell identity published for packaged application-frame windows. */
  appUserModelId?: string | null;
  /** Full process image path supplied by the native Windows inventory. */
  processPath?: string | null;
  title: string;
  /** Native window eligibility metadata. Older test/adaptor callers may omit it. */
  isOnScreen?: boolean;
  minimized?: boolean;
  zIndex?: string;
  /** Zero-based Win32 top-to-bottom EnumWindows order (smaller is nearer the foreground). */
  zOrder?: number;
  width?: number;
  height?: number;
}

export interface ForegroundBrowserWindowIdentity {
  pid: number;
  windowId: string;
  visible: boolean;
  minimized: boolean;
}

/**
 * Browser stages always use the owner's normal profile and cookies. There is
 * deliberately no isolated-profile branch: the retired extension/isolated
 * browser was a second routing architecture and could silently split the
 * agent's work away from the browser the owner actually sees.
 */
export function ownedBrowserLaunch(
  root: string,
  stageName: string,
  app: StageAppLaunchSpec,
  options: { startUrl?: string } = {},
): StageAppLaunchSpec {
  if (!/^(?:preview-)?agent-[a-f0-9]{24}$/.test(stageName)) throw new Error("Invalid browser stage name.");
  if (app.args.length || !/^(?:chrome|msedge)\.exe$/i.test(basename(app.executable))) return app;
  void root;
  // Chrome hands a personal launch to its existing browser process. Always
  // request a new window so the broker can identify the window created for the
  // task without stealing an already-open window the owner is using.
  return { ...app, args: ["--new-window", ...(options.startUrl ? [options.startUrl] : [])] };
}

export function stageBrowserKind(executable: string): StageBrowserKind | undefined {
  const name = basename(executable).toLowerCase();
  if (name === "chrome.exe") return "chrome";
  if (name === "msedge.exe") return "msedge";
  return undefined;
}

/** Match Windows' renderer HWND, including the normal terminal host for console apps. */
export function stageWindowMatchesApp(candidate: BrowserWindowCandidate, app: StageAppLaunchSpec): boolean {
  const key = (value: string) => basename(value).toLowerCase().replace(/\.exe$/, "");
  const expected = key(app.windowExecutable ?? app.executable);
  const actual = key(candidate.appName);
  // Packaged Windows apps are launched through explorer.exe and are hosted in
  // an ApplicationFrameHost top-level HWND. The host, not the inner XAML
  // child, is the focusable/foreground identity the native stage can own.
  // Accept a packaged wrapper only when Windows reports the exact AppsFolder
  // identity. ApplicationFrameHost and ApplicationFrameWindow are generic
  // hosts shared by unrelated apps; a nonempty title is not app identity.
  const packagedActivation = app.args.some((arg) => /^shell:AppsFolder\\[^!]+![^!]+$/i.test(arg));
  if (packagedActivation) {
    if (["applicationframehost", "applicationframewindow"].includes(actual)) {
      return Boolean(app.appUserModelId && candidate.appUserModelId
        && app.appUserModelId.toLowerCase() === candidate.appUserModelId.toLowerCase());
    }
    if (candidate.appUserModelId && app.appUserModelId) {
      return candidate.appUserModelId.toLowerCase() === app.appUserModelId.toLowerCase();
    }
    // Some packaged Win32 apps (including current Notepad) own their HWND
    // directly and expose no AppUserModelId on the window property store.
    // Their manifest gives us a stronger identity than a basename: an older
    // notepad.exe can otherwise be mistaken for the packaged Windows app.
    return Boolean(app.windowExecutablePath && candidate.processPath
      && normalizeWindowsImagePath(app.windowExecutablePath) === normalizeWindowsImagePath(candidate.processPath));
  }
  if (expected === actual) {
    // explorer.exe hosts both real folder windows and the shell's own permanent
    // desktop/taskbar window (title "Program Manager"), which always exists whether
    // or not a folder window is open. Matching on process name alone let a stale or
    // nonexistent "Explorer" request silently reuse that desktop window forever
    // instead of ever launching a real folder window.
    if (actual === "explorer" && /^\s*$|^program manager$/i.test(candidate.title)) return false;
    return true;
  }
  if (!["windowsterminal", "openconsole", "conhost"].includes(actual)) return false;
  if (expected === "powershell" || expected === "pwsh") return /powershell/i.test(candidate.title);
  if (expected === "cmd") return /(?:command prompt|cmd\.exe)/i.test(candidate.title);
  return false;
}

function normalizeWindowsImagePath(value: string): string {
  return value.replaceAll("/", "\\").replace(/\\+/g, "\\").toLowerCase();
}

function browserWindowMatches(candidate: BrowserWindowCandidate, kind: StageBrowserKind): boolean {
  const app = `${candidate.appName} ${candidate.title}`;
  if (kind === "chrome") return /(?:^|[\\/ _])(?:chrome|google chrome|chrome_widgetwin_1)(?:\.exe)?(?:$|[\\/ _])/.test(app.toLowerCase())
    && !/(?:edge|msedge)/i.test(app);
  return /(?:^|[\\/ ])(?:msedge|microsoft edge)(?:\.exe)?(?:$|[\\/ ])/.test(app.toLowerCase());
}

function eligibleBrowserWindow(candidate: BrowserWindowCandidate, includeMinimized = false): boolean {
  // Include minimized app windows in the existing-window selection pass:
  // owner-preview can restore and focus that exact HWND. Hidden windows and
  // tiny helper HWNDs remain ineligible.
  if (candidate.isOnScreen === false && !(includeMinimized && candidate.minimized === true)) return false;
  if (!includeMinimized && candidate.minimized === true) return false;
  if (candidate.width !== undefined && candidate.width < 80) return false;
  if (candidate.height !== undefined && candidate.height < 60) return false;
  return true;
}

function rankBrowserWindows(candidates: readonly BrowserWindowCandidate[]): BrowserWindowCandidate[] {
  return [...candidates].sort((left, right) => {
    if (left.zOrder !== undefined && right.zOrder !== undefined && left.zOrder !== right.zOrder) return left.zOrder - right.zOrder;
    const leftZ = left.zIndex === undefined ? null : Number(left.zIndex);
    const rightZ = right.zIndex === undefined ? null : Number(right.zIndex);
    if (leftZ !== null && rightZ !== null && Number.isFinite(leftZ) && Number.isFinite(rightZ) && leftZ !== rightZ) return rightZ - leftZ;
    const leftArea = (left.width ?? 0) * (left.height ?? 0);
    const rightArea = (right.width ?? 0) * (right.height ?? 0);
    if (leftArea !== rightArea) return rightArea - leftArea;
    return `${left.pid}:${left.windowId}`.localeCompare(`${right.pid}:${right.windowId}`);
  });
}

/**
 * Select among windows that have already passed exact app identity matching.
 * The foreground HWND is the owner's active choice when it belongs to the
 * target app; otherwise Win32's top-to-bottom enumeration order is a stable
 * fallback. Multiple windows belonging to one exact app are not app-identity
 * ambiguity and must not make app launch fail.
 */
export function selectTargetAppWindow<T extends BrowserWindowCandidate>(
  candidates: readonly T[],
  foreground?: { pid: number; windowId: string; visible?: boolean; minimized?: boolean },
): T | undefined {
  if (foreground && foreground.visible !== false && foreground.minimized !== true) {
    const active = candidates.find((candidate) => candidate.pid === foreground.pid
      && candidate.windowId.toLowerCase() === foreground.windowId.toLowerCase());
    if (active) return active;
  }
  return [...candidates].sort((left, right) => {
    if (left.zOrder !== undefined && right.zOrder !== undefined && left.zOrder !== right.zOrder) return left.zOrder - right.zOrder;
    const leftZ = left.zIndex === undefined ? null : Number(left.zIndex);
    const rightZ = right.zIndex === undefined ? null : Number(right.zIndex);
    if (leftZ !== null && rightZ !== null && Number.isFinite(leftZ) && Number.isFinite(rightZ) && leftZ !== rightZ) return rightZ - leftZ;
    return 0;
  })[0];
}

/**
 * Return only a newly-created personal browser window. A pre-existing window
 * is never guessed when more than one candidate exists; the caller can keep
 * polling while Chrome finishes delegating the launch to its browser process.
 */
export function selectPersonalBrowserWindow(
  kind: StageBrowserKind,
  windows: readonly BrowserWindowCandidate[],
  beforeKeys: ReadonlySet<string>,
): BrowserWindowCandidate | undefined {
  const matches = rankBrowserWindows(windows.filter((candidate) => browserWindowMatches(candidate, kind) && eligibleBrowserWindow(candidate)));
  const fresh = matches.filter((candidate) => !beforeKeys.has(`${candidate.pid}:${candidate.windowId}`));
  if (fresh.length === 1) return fresh[0];
  // All candidates are exact Chrome windows created after this launch. Prefer
  // the topmost fresh HWND rather than treating browser helper/window records
  // as an app-level ambiguity.
  if (fresh.length > 1) return selectTargetAppWindow(fresh);
  // If the browser was not running before launch, one visible candidate is a
  // safe adoption even when the platform did not expose a stable before-list.
  if (beforeKeys.size === 0 && matches.length === 1) return matches[0];
  return undefined;
}

/**
 * Adopt the user's already-open personal browser for an owner-visible preview.
 * The broker never guesses between multiple windows: the caller must either
 * close the extra windows or use an explicit window-selection flow.
 */
export function selectExistingPersonalBrowserWindow(
  kind: StageBrowserKind,
  windows: readonly BrowserWindowCandidate[],
  foreground?: ForegroundBrowserWindowIdentity,
): BrowserWindowCandidate | undefined {
  const candidates = windows.filter((candidate) => browserWindowMatches(candidate, kind) && eligibleBrowserWindow(candidate, true));
  // Prefer any ordinary visible browser window. A minimized helper should not
  // make a single usable Chrome target look ambiguous. If no visible browser
  // exists, a minimized user window is still selectable by its exact HWND.
  const visible = candidates.filter((candidate) => candidate.minimized !== true && candidate.isOnScreen !== false);
  const matches = rankBrowserWindows(visible.length ? visible : candidates);
  if (matches.length === 1) return matches[0];
  // When several personal windows exist, the actual foreground HWND is the
  // user's current selection. Match its process and window identity exactly;
  // z-order, size, title, or enumeration order are not substitutes for that.
  if (matches.length > 1 && foreground && foreground.visible && !foreground.minimized) {
    const active = matches.filter((candidate) => candidate.pid === foreground.pid
      && candidate.windowId.toLowerCase() === foreground.windowId.toLowerCase());
    if (active.length === 1) return active[0];
  }
  // If another app is foreground, a unique topmost eligible browser HWND is
  // still a stable active-window choice. Never fall back to area or list order.
  if (matches.length > 1 && matches.every((candidate) => candidate.zOrder !== undefined
    || (candidate.zIndex !== undefined && Number.isFinite(Number(candidate.zIndex))))) {
    if (matches.every((candidate) => candidate.zOrder !== undefined)) return selectTargetAppWindow(matches);
    const highest = Math.max(...matches.map((candidate) => Number(candidate.zIndex)));
    const frontmost = matches.filter((candidate) => Number(candidate.zIndex) === highest);
    if (frontmost.length === 1) return frontmost[0];
  }
  return undefined;
}

export function hasAmbiguousExistingPersonalBrowserWindow(kind: StageBrowserKind, windows: readonly BrowserWindowCandidate[]): boolean {
  const candidates = windows.filter((candidate) => browserWindowMatches(candidate, kind) && eligibleBrowserWindow(candidate, true));
  const visible = candidates.filter((candidate) => candidate.minimized !== true && candidate.isOnScreen !== false);
  return (visible.length || candidates.length) > 1;
}

function isWithinDirectory(directory: string, candidate: string): boolean {
  const path = relative(resolve(directory), resolve(candidate));
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

/** Detect well-known global package-manager command shim directories. */
export function isPackageManagerShimPath(executable: string, env: Record<string, string | undefined> = process.env): boolean {
  const roots = [
    env.APPDATA ? join(env.APPDATA, "npm") : undefined,
    env.PNPM_HOME,
    env.LOCALAPPDATA ? join(env.LOCALAPPDATA, "pnpm") : undefined,
    env.BUN_INSTALL ? join(env.BUN_INSTALL, "bin") : undefined,
    env.YARN_BIN,
    env.LOCALAPPDATA ? join(env.LOCALAPPDATA, "Yarn", "bin") : undefined,
  ].filter((path): path is string => Boolean(path));
  if (roots.some((root) => isWithinDirectory(root, executable))) return true;
  const parts = resolve(executable).toLowerCase().split(/[\\/]+/);
  return parts.some((part, index) => part === "node_modules" && parts[index + 1] === ".bin");
}

/**
 * Resolve a GUI app from Windows' installed-app inventory when the short name
 * finds no direct executable or only finds a global package-manager shim.
 * A detected shim is never launched as if it were the requested desktop app.
 */
export async function resolveStageLaunchApp(appId: string, input: {
  env?: Record<string, string | undefined>;
  resolveDirect: () => StageAppLaunchSpec;
  discoverInstalledApp: (name: string) => Promise<StageAppLaunchSpec | undefined>;
}): Promise<StageAppLaunchSpec> {
  const env = input.env ?? process.env;
  let direct: StageAppLaunchSpec | undefined;
  let directError: unknown;
  try { direct = input.resolveDirect(); } catch (error) { directError = error; }
  // A friendly app name is not an instruction to launch whichever executable
  // happens to win PATH/App-Paths lookup. Windows often exposes a legacy
  // compatibility stub beside the packaged app (Notepad is the common case),
  // and the stub can open the wrong window class or bypass the app's registered
  // activation route. Ask the installed-app inventory first for names; only an
  // explicit absolute executable path keeps the direct route authoritative.
  const explicitPath = isAbsolute(appId);
  const installed = explicitPath ? undefined : await input.discoverInstalledApp(appId);
  if (installed) return installed;
  const packageShim = direct !== undefined && isPackageManagerShimPath(direct.executable, env);
  if (direct && !packageShim) return direct;

  if (installed) return installed;
  if (packageShim) {
    throw new Error(`The app name "${appId}" resolved to a package-manager command shim, but Windows did not find a registered installed desktop app; the command shim was not launched.`);
  }
  if (directError) throw directError;
  throw new Error(`The app "${appId}" could not be resolved to an installed desktop application.`);
}
export function isStageAppReference(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 1024
    && !/[\u0000-\u001f\u007f]/.test(value)
    && (/^[\p{L}\p{N}][\p{L}\p{N} ._()+-]{0,159}$/u.test(value) || (isAbsolute(value) && /\.exe$/i.test(value)));
}

/** Explicit owner wording that requires attaching to an existing target. */
export function explicitlyRequiresExistingWindow(goal: string): boolean {
  const appOrWindow = "(?:[\\p{L}\\p{N}._()+-]+\\s+){0,5}(?:chrome|edge|browser|app|application|program|window|tab)";
  return new RegExp(`\\b(?:already[- ]open|currently[- ]open|existing)\\s+${appOrWindow}\\b`, "iu").test(goal)
    || new RegExp(`\\b(?:use|go to|switch to|continue in|work in)\\s+(?:the|my)\\s+(?:already[- ]open|open|existing)\\s+${appOrWindow}\\b`, "iu").test(goal);
}

/** Apply a named existing-window requirement only to that app's launch. */
export function existingWindowRequiredForApp(goal: string, appId: string): boolean {
  const app = win32.basename(appId).replace(/\.exe$/i, "").toLowerCase();
  const names = /^(?:google chrome|chrome)$/.test(app) ? ["google chrome", "chrome", "browser"]
    : /^(?:microsoft edge|edge|msedge)$/.test(app) ? ["microsoft edge", "edge", "msedge", "browser"]
      : /^(?:windows calculator|calculator|calculatorapp|calc)$/.test(app) ? ["windows calculator", "calculator", "calculatorapp", "calc"]
        : [app];
  const appName = "(?:" + names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")).join("|") + ")";
  const existing = "(?:already[- ]open|currently[- ]open|existing)";
  const window = "(?:app|application|program|window|tab)";
  return new RegExp("\\b" + existing + "\\s+" + appName + "(?![\\p{L}\\p{N}_])", "iu").test(goal)
    || new RegExp("(?<![\\p{L}\\p{N}_])" + appName + "(?:\\s*,\\s*|\\s*\\(\\s*)(?:(?:the|an?)\\s+)?" + existing + "\\s+" + window + "\\b", "iu").test(goal)
    || new RegExp("\\b(?:open|use|go to|switch to|continue in|work in)\\s+(?:the|my)\\s+" + existing + "\\s+" + window + "\\b", "iu").test(goal);
}

/** Explicit owner intent that forbids bringing an app into focus. */
export function explicitlyRequestsBackground(goal: string): boolean {
  return /\b(?:without|avoid|don't|do not|never)\s+(?:interrupt(?:ing)?|disturb(?:ing)?|activat(?:e|ing)|focus(?:ing)?|bring(?:ing)? to foreground)\b|\bwithout (?:changing|taking) focus\b|\bin the background\b/i.test(goal);
}

/**
 * The owner's task intent, rather than an agent-selected route, determines
 * whether staging may activate an app. Ordinary app work uses owner-preview;
 * background is reserved for an explicit owner request not to interrupt or
 * focus the app. This also prevents a fresh launch from taking the attach-only
 * background path and failing before the agent retries in owner-preview.
 */
export function resolveTaskStageMode(goal: string, requested: "background" | "owner-preview", appId?: string): "background" | "owner-preview" {
  if (!(appId ? existingWindowRequiredForApp(goal, appId) : explicitlyRequiresExistingWindow(goal))) return requested;
  return explicitlyRequestsBackground(goal) ? requested : "owner-preview";
}

/**
 * If background attachment proves an app is absent, visible launch is safe
 * only when the owner did not require an existing instance or explicitly ask
 * to avoid activation. This prevents a needless model retry without changing
 * the route when background attachment succeeds.
 */
export function shouldFallbackMissingBackgroundLaunch(goal: string, matchCount: number, appId?: string): boolean {
  const requiresExisting = appId ? existingWindowRequiredForApp(goal, appId) : explicitlyRequiresExistingWindow(goal);
  return matchCount === 0 && !requiresExisting && !explicitlyRequestsBackground(goal);
}

/**
 * Resolve an app's starting directory without inheriting a service cwd such as
 * C:\\Windows\\System32. Prefer the task's project, then configured project
 * root, and finally the user's home directory.
 */
export function stageAppLaunchCwd(
  taskCwd?: string,
  options: { env?: Record<string, string | undefined>; fallback?: string; isDirectory?: (path: string) => boolean } = {},
): string {
  const env = options.env ?? process.env;
  const isDirectory = options.isDirectory ?? ((path: string) => {
    try { return statSync(path).isDirectory(); } catch { return false; }
  });
  const candidates = [taskCwd, env.M9R_PROJECT_ROOT, env.M9R_AGENT_FOLDER, options.fallback ?? homedir()];
  for (const candidate of candidates) {
    const value = candidate?.trim();
    if (!value || !isAbsolute(value) || /^(?:[a-z]:[\\/]+windows|[a-z]:[\\/]+winnt)[\\/]+(?:system32|syswow64)(?:[\\/]|$)/i.test(value)) continue;
    if (isDirectory(value)) return value;
  }
  return homedir();
}

export function launchStageApp(app: StageAppLaunchSpec, options: { windowsHide?: boolean; cwd?: string } = {}): ChildProcess {
  // No shell, model-provided arguments, inherited stdin, or agent subprocess.
  // Owner-preview creates a normal owner-visible app window. Background launch
  // behavior is a broker routing choice; it never creates or moves a Windows
  // Task View desktop.
  return spawn(app.executable, app.args, { shell: false, windowsHide: options.windowsHide ?? true, cwd: stageAppLaunchCwd(options.cwd), stdio: "ignore" });
}

/**
 * An agent names an installed app, and the broker resolves it to an exact executable without
 * accepting agent-supplied flags or shell syntax. Local apps are resolved from standard install
 * roots, PATH, Windows registrations, and Start menu shortcuts.
 */
export interface ResolvedUnlistedApp extends StageAppLaunchSpec {
  /** False when the agent named an absolute path; always audited at launch. */
  wellKnown: boolean;
}

const WINDOWS_PROGRAM_ROOTS = ["ProgramFiles", "ProgramFiles(x86)", "LocalAppData", "ProgramW6432"] as const;

function programRoots(env: Record<string, string | undefined>): string[] {
  const roots: string[] = [];
  for (const key of WINDOWS_PROGRAM_ROOTS) {
    const value = env[key]?.trim();
    if (value && isAbsolute(value)) roots.push(value);
  }
  return [...new Set(roots)];
}

function wellKnownCandidates(id: string, roots: string[]): string[] {
  const at = (...parts: string[]) => roots.map((root) => join(root, ...parts));
  switch (id) {
    case "chrome": return at("Google", "Chrome", "Application", "chrome.exe");
    case "msedge": return at("Microsoft", "Edge", "Application", "msedge.exe");
    case "firefox": return [
      ...roots.map((root) => join(root, "Mozilla Firefox", "firefox.exe")),
    ];
    default: return [];
  }
}

function pathCandidates(id: string, env: Record<string, string | undefined>): string[] {
  if (!/^[a-z][a-z0-9_-]{0,80}(?:\.exe)?$/i.test(id)) return [];
  const pathValue = env.Path ?? env.PATH ?? "";
  const dirs = pathValue.split(/[;]/).map((value) => value.trim()).filter(Boolean);
  const systemRoot = env.SystemRoot?.trim() || env.WINDIR?.trim();
  if (systemRoot) dirs.push(join(systemRoot, "System32"));
  const localAppData = env.LOCALAPPDATA ?? env.LocalAppData;
  if (localAppData) dirs.push(join(localAppData, "Microsoft", "WindowsApps"));
  const names = id.toLowerCase().endsWith(".exe") ? [id] : [id, `${id}.exe`];
  return [...new Set(dirs.flatMap((dir) => names.map((name) => join(dir, name))))];
}

export function resolveUnlistedStageApp(appId: string, input: { allowAbsolutePath: boolean; env?: Record<string, string | undefined>; exists?: (path: string) => boolean } = { allowAbsolutePath: false }): ResolvedUnlistedApp {
  const env = input.env ?? process.env;
  const exists = input.exists ?? existsSync;
  const aliases: Record<string, string> = { terminal: "wt", "windows terminal": "wt", "google chrome": "chrome", "microsoft edge": "msedge", "file explorer": "explorer", "windows powershell": "powershell" };
  appId = aliases[appId.trim().toLowerCase()] ?? appId.trim();
  if (appId === "powershell" && (env.SystemRoot ?? env.WINDIR)) {
    const candidate = join((env.SystemRoot ?? env.WINDIR)!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    if (exists(candidate)) return { ...resolvedStageAppShape(candidate), wellKnown: true };
  }
  const wellKnown = wellKnownCandidates(appId, programRoots(env));
  for (const candidate of wellKnown) {
    if (!exists(candidate)) continue;
    return { ...resolvedStageAppShape(candidate), ...(appId === "wt" ? { windowExecutable: "WindowsTerminal.exe" } : {}), wellKnown: true };
  }
  for (const candidate of pathCandidates(appId, env)) {
    if (!exists(candidate)) continue;
    return { ...resolvedStageAppShape(candidate), ...(appId === "wt" ? { windowExecutable: "WindowsTerminal.exe" } : {}), wellKnown: true };
  }
  if (wellKnown.length > 0) throw new Error(`The app "${appId}" is not installed at any of its standard locations or PATH.`);
  // Absolute paths are accepted only when explicitly supplied as a bounded app reference.
  if (input.allowAbsolutePath && isAbsolute(appId) && /\.exe$/i.test(appId) && exists(appId)) {
    return { ...resolvedStageAppShape(appId), wellKnown: false };
  }
  throw new Error(`The app "${appId}" is not installed or could not be resolved on this machine.`);
}

function resolvedStageAppShape(executable: string): StageAppLaunchSpec {
  if (!statSync(executable).isFile()) throw new Error("The installed app is not a file.");
  return { executable, args: [] };
}
