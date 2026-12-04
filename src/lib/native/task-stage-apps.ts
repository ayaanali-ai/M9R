import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep, win32 } from "node:path";

export interface StageAppLaunchSpec {
  executable: string;
  args: string[];
  windowExecutable?: string;
  /** Exact image path used to distinguish a packaged app from a same-named legacy executable. */
  windowExecutablePath?: string;
  appUserModelId?: string;
  /** Display names reported by the Windows registration used to resolve this launch. */
  registeredNames?: string[];
  /** The launcher can delegate to an existing owner process, so a failed window search must not kill it. */
  launchMayDelegateToExistingProcess?: boolean;
}

/** Browser adapters with a verified personal-profile new-window launch contract. Windows has no generic browser CLI for requesting a new top-level window. */
export type StageBrowserKind = "chrome" | "msedge";

export interface StageAppWindowCandidate {
  pid: number;
  windowId: string;
  appName: string;
  /** Native process image when available; appName remains the compatibility fallback. */
  processName?: string | null;
  /** Shell identity published for packaged application-frame windows. */
  appUserModelId?: string | null;
  /** Full process image path supplied by the native Windows inventory. */
  processPath?: string | null;
  className?: string | null;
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
  if (app.args.length || !stageBrowserKind(app.windowExecutablePath ?? app.executable)) return app;
  void root;
  // These adapters may delegate a launch to a process that already owns the
  // profile. Their documented flag requests a new top-level window without
  // changing the identity-matching rules used for every app.
  return { ...app, args: ["--new-window", ...(options.startUrl ? [options.startUrl] : [])], launchMayDelegateToExistingProcess: true };
}

export function stageBrowserKind(executable: string): StageBrowserKind | undefined {
  // These are the browser adapters with a supported personal-profile launch flag.
  const name = win32.basename(executable).toLowerCase();
  if (name === "chrome.exe") return "chrome";
  if (name === "msedge.exe") return "msedge";
  return undefined;
}

/** Match the identity exposed by the actual top-level HWND. */
export function stageWindowMatchesApp(candidate: StageAppWindowCandidate, app: StageAppLaunchSpec): boolean {
  const imageName = (value: string) => win32.basename(value).toLowerCase().replace(/\.exe$/, "");
  const actual = imageName(candidate.processPath ?? candidate.processName ?? candidate.appName);
  const windowClass = candidate.className?.toLowerCase();
  // These Win32 classes identify the desktop and taskbar, which also have HWNDs.
  if (windowClass && /^(?:progman|workerw|shell_(?:secondary)?traywnd)$/.test(windowClass)) return false;
  const appUserModelId = app.appUserModelId ?? /^shell:AppsFolder\\([^!]+![^!]+)$/i.exec(app.args[0] ?? "")?.[1];
  if (appUserModelId && candidate.appUserModelId) {
    return appUserModelId.toLowerCase() === candidate.appUserModelId.toLowerCase();
  }
  // Windows shares these frame hosts across packages. Their process image
  // identifies the host only. The window must publish the requested AUMID.
  if (windowClass === "applicationframewindow" || /^(?:applicationframehost|applicationframewindow)$/.test(actual)) return false;
  const expectedPath = app.windowExecutablePath
    ?? (!appUserModelId && !app.windowExecutable && (isAbsolute(app.executable) || win32.isAbsolute(app.executable))
      ? app.executable : undefined);
  if (expectedPath && candidate.processPath) {
    return normalizeWindowsImagePath(expectedPath) === normalizeWindowsImagePath(candidate.processPath);
  }
  // A package that owns its HWND directly may omit its AUMID. In that case
  // use its manifest image (above), since a legacy executable can share its name.
  if (appUserModelId || app.windowExecutablePath) return false;
  // A console host can have several sessions and lets them set the window title.
  // Its own process image cannot identify the executable running in a session.
  return actual === imageName(app.windowExecutable ?? app.executable);
}

function normalizeWindowsImagePath(value: string): string {
  return win32.normalize(value).toLowerCase();
}

/**
 * Select among windows that have already passed exact app identity matching.
 * The foreground HWND is the owner's active choice when it belongs to the
 * target app; otherwise Win32's top-to-bottom enumeration order is a stable
 * fallback. Multiple windows belonging to one exact app are not app-identity
 * ambiguity and must not make app launch fail.
 */
export function selectTargetAppWindow<T extends StageAppWindowCandidate>(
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
  const explicitPath = isAbsolute(appId) || win32.isAbsolute(appId);
  const installed = explicitPath ? undefined : await input.discoverInstalledApp(appId);
  if (installed) return installed;
  const packageShim = direct !== undefined && isPackageManagerShimPath(direct.executable, env);
  if (direct && !packageShim) return direct;

  if (packageShim) {
    throw new Error(`The app name "${appId}" resolved to a package-manager command shim, but Windows did not find a registered installed desktop app; the command shim was not launched.`);
  }
  if (directError) throw directError;
  throw new Error(`The app "${appId}" could not be resolved to an installed desktop application.`);
}
export function isStageAppReference(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 1024
    && !/[\u0000-\u001f\u007f]/.test(value)
    && (/^[\p{L}\p{N}][\p{L}\p{N} ._()+-]{0,159}$/u.test(value) || ((isAbsolute(value) || win32.isAbsolute(value)) && /\.exe$/i.test(value)));
}

const existingWindowMarker = "(?:already[- ]open|currently[- ]open|existing)";
const stageWindowNoun = "(?:browser|app|application|program|window|tab)";
const existingWindowAction = "(?:open|use|go to|switch to|continue in|work in)";
const targetStart = "(?<![\\p{L}\\p{N}_])";
const targetEnd = "(?![\\p{L}\\p{N}_]|[.\\-+][\\p{L}\\p{N}])";

/** Explicit owner wording that requires attaching to an existing target. */
export function explicitlyRequiresExistingWindow(goal: string): boolean {
  const appOrWindow = "(?:[\\p{L}\\p{N}._()+-]+\\s+){0,5}" + stageWindowNoun;
  return new RegExp("\\b" + existingWindowMarker + "\\s+" + appOrWindow + "\\b", "iu").test(goal)
    || new RegExp("\\b" + existingWindowAction + "\\s+(?:the|my)\\s+(?:" + existingWindowMarker + "|open)\\s+" + appOrWindow + "\\b", "iu").test(goal);
}

/** Apply a named existing-window requirement only to that app's launch. */
export function existingWindowRequiredForApp(goal: string, appId: string, app?: StageAppLaunchSpec): boolean {
  const reference = (value: string) => win32.basename(value.trim()).replace(/\.exe$/i, "");
  const requested = reference(appId);
  const names = new Set([requested, appId.trim(), ...(app?.registeredNames ?? [])]);
  if (app?.windowExecutablePath || app?.windowExecutable || (app && !app.appUserModelId)) {
    names.add(reference(app.windowExecutablePath ?? app.windowExecutable ?? app.executable));
  }
  const patterns = [...names].map((name) => name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")).filter(Boolean);
  if (patterns.length === 0) return false;
  const appName = "(?:" + patterns.join("|") + ")(?:\\.exe)?" + targetEnd;
  const noun = stageWindowNoun + targetEnd;
  const qualifiesTarget = "\\s+(?:for|of|in)\\s+";
  const action = "\\b" + existingWindowAction + "\\s+(?:the|my)\\s+";
  const open = "(?:" + existingWindowMarker + "|open)\\s+";
  const namedExisting = new RegExp("\\b" + existingWindowMarker + "\\s+" + appName, "iu").test(goal)
    || new RegExp(action + open + appName, "iu").test(goal)
    || new RegExp(targetStart + appName + "(?:\\s*,\\s*|\\s*\\(\\s*)(?:(?:the|an?)\\s+)?" + open + noun, "iu").test(goal)
    || new RegExp(action + open + noun + qualifiesTarget + appName, "iu").test(goal);
  if (namedExisting) return true;
  const unnamedExisting = new RegExp(action + open + noun + "(?!(?:\\s+(?:window|tab))?" + qualifiesTarget + ")", "iu").test(goal);
  const separatelyNamed = new RegExp("\\b(?:launch|open|start)\\s+(?:(?:the|my)\\s+)?" + appName, "iu").test(goal);
  return unnamedExisting && !separatelyNamed;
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
 * accepting agent-supplied flags or shell syntax. Local apps are resolved from
 * PATH, Windows registrations, Start menu shortcuts, and explicit paths.
 */
export interface ResolvedUnlistedApp extends StageAppLaunchSpec {
  /** False when the agent named an absolute path; always audited at launch. */
  wellKnown: boolean;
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
  appId = appId.trim();
  for (const candidate of pathCandidates(appId, env)) {
    if (!exists(candidate)) continue;
    return { ...resolvedStageAppShape(candidate), wellKnown: true };
  }
  // Absolute paths are accepted only when explicitly supplied as a bounded app reference.
  if (input.allowAbsolutePath && (isAbsolute(appId) || win32.isAbsolute(appId)) && /\.exe$/i.test(appId) && exists(appId)) {
    return { ...resolvedStageAppShape(appId), wellKnown: false };
  }
  throw new Error(`The app "${appId}" is not installed or could not be resolved on this machine.`);
}

function resolvedStageAppShape(executable: string): StageAppLaunchSpec {
  if (!statSync(executable).isFile()) throw new Error("The installed app is not a file.");
  return { executable, args: [] };
}
