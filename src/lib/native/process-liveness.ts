import { execFile, execFileSync } from "node:child_process";

const PROCESS_LIST_TIMEOUT_MS = 5_000;

/** `process.kill(pid, 0)` treats 0 as "my own process group" and throws a non-ESRCH error for NaN/fractions, so a
 * non-pid must be rejected before it is ever probed. */
function isUsablePid(pid: number): boolean {
  return Number.isSafeInteger(pid) && pid > 0;
}

function powershellProcessQuery(pid: number): string[] {
  return ["-NoProfile", "-NonInteractive", "-Command", `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue) -ne $null`];
}

/**
 * Whether a process is still alive, checked by signal probe. Windows can report EPERM for a PID
 * that has already exited; fall back to the OS process list rather than guessing either way.
 *
 * This is the SYNCHRONOUS form and its Windows fallback blocks the thread for up to 5 s. Use it only from code that is
 * already synchronous (the store's lease checks); anything on the broker/worker event loop uses isProcessAliveAsync.
 */
export function isProcessAlive(pid: number): boolean {
  if (!isUsablePid(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform !== "win32" || (code !== "EPERM" && code !== "EACCES")) return code !== "ESRCH";
    try {
      const output = execFileSync("powershell.exe", powershellProcessQuery(pid),
        { encoding: "utf8", windowsHide: true, timeout: PROCESS_LIST_TIMEOUT_MS });
      return output.trim() === "True";
    } catch {
      // An unreadable process list is not proof the parent is gone; fail closed (treat as alive).
      return true;
    }
  }
}

export interface ProcessLivenessDependencies {
  platform?: NodeJS.Platform;
  kill?: (pid: number, signal: 0) => unknown;
  execFile?: (file: string, args: string[], options: { encoding: "utf8"; windowsHide: true; timeout: number },
    callback: (error: Error | null, stdout: string) => void) => unknown;
}

/** Same answer as isProcessAlive, but the Windows process-list fallback is an asynchronous, bounded child process,
 * so a slow or hung PowerShell can never freeze the event loop. */
export async function isProcessAliveAsync(pid: number, dependencies: ProcessLivenessDependencies = {}): Promise<boolean> {
  if (!isUsablePid(pid)) return false;
  const platform = dependencies.platform ?? process.platform;
  const kill = dependencies.kill ?? ((target: number, signal: 0) => process.kill(target, signal));
  const run = dependencies.execFile ?? ((file, args, options, callback) => execFile(file, args, options, (error, stdout) => callback(error, String(stdout))));
  try {
    kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (platform !== "win32" || (code !== "EPERM" && code !== "EACCES")) return code !== "ESRCH";
    return new Promise<boolean>((resolve) => {
      try {
        run("powershell.exe", powershellProcessQuery(pid), { encoding: "utf8", windowsHide: true, timeout: PROCESS_LIST_TIMEOUT_MS },
          (failure, stdout) => resolve(failure ? true : stdout.trim() === "True"));
      } catch {
        resolve(true);
      }
    });
  }
}

export interface ParentWatchdogOptions {
  parentPid: number;
  intervalMs?: number;
  onParentGone: () => void;
  isAlive?: (pid: number) => boolean | Promise<boolean>;
}

/**
 * Periodically checks whether `parentPid` is still alive and calls `onParentGone` the first time
 * it is not. Returns a stop function. Guards against a crashed or forcibly-killed parent leaving
 * this process (an MCP worker spawned as a plain child, with no OS-level job/process-group tie on
 * Windows) running forever.
 *
 * The check is asynchronous and never overlaps itself: a tick that finds the previous check still pending does
 * nothing, so a slow process-list query cannot stack up or block the event loop.
 */
export function startParentLivenessWatchdog(options: ParentWatchdogOptions): () => void {
  const alive = options.isAlive ?? isProcessAliveAsync;
  let stopped = false;
  let checking = false;
  const timer = setInterval(() => {
    if (stopped || checking) return;
    checking = true;
    void (async () => {
      let parentAlive = true;
      try { parentAlive = await alive(options.parentPid); } catch { /* an unreadable answer is not proof the parent is gone */ }
      checking = false;
      if (stopped || parentAlive) return;
      stopped = true;
      clearInterval(timer);
      options.onParentGone();
    })();
  }, options.intervalMs ?? 5000);
  timer.unref?.();
  return () => { stopped = true; clearInterval(timer); };
}
