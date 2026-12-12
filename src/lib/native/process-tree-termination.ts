import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";

const DEFAULT_TIMEOUT_MS = 2_000;

/** taskkill by absolute path: a PATH lookup would let a writable earlier PATH entry substitute its own taskkill.exe. */
function taskkillPath(platform: NodeJS.Platform, env: Record<string, string | undefined>): string {
  if (platform !== "win32") return "taskkill.exe";
  return join(env.SystemRoot || env.windir || "C:\\Windows", "System32", "taskkill.exe");
}

/**
 * Terminate an owned Windows process tree without blocking the broker thread.
 * If taskkill cannot finish promptly (or cannot be launched), fall back to the
 * owned child's native kill method so shutdown still makes progress.
 *
 * The returned promise settles when taskkill has finished or the fallback has run; callers that do not need to wait
 * may ignore it (it never rejects).
 */
export function terminateProcessTree(
  pid: number,
  fallbackKill: () => unknown,
  options: { timeoutMs?: number; spawnProcess?: typeof spawn; platform?: NodeJS.Platform; env?: Record<string, string | undefined> } = {},
): Promise<void> {
  const safeFallback = (): void => { try { fallbackKill(); } catch { /* the child may have exited concurrently */ } };
  // A non-pid, or our own pid, must never reach `taskkill /T /F`: that would tear down the broker itself.
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) {
    safeFallback();
    return Promise.resolve();
  }
  const spawnProcess = options.spawnProcess ?? spawn;
  const timeoutMs = Math.max(1, Math.floor(options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  let taskkill: ChildProcess;
  try {
    taskkill = spawnProcess(taskkillPath(options.platform ?? process.platform, options.env ?? process.env), ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
  } catch {
    safeFallback();
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = (treeStopped: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!treeStopped) {
        try { taskkill.kill(); } catch { /* taskkill may already have exited */ }
        safeFallback();
      }
      resolve();
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    // A pending shutdown timeout must not keep the process alive on its own.
    timer.unref?.();
    taskkill.once("error", () => finish(false));
    taskkill.once("close", (code) => finish(code === 0));
  });
}
