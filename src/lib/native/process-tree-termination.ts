import { spawn, type ChildProcess } from "node:child_process";

const DEFAULT_TIMEOUT_MS = 2_000;

/**
 * Terminate an owned Windows process tree without blocking the broker thread.
 * If taskkill cannot finish promptly (or cannot be launched), fall back to the
 * owned child's native kill method so shutdown still makes progress.
 */
export function terminateProcessTree(
  pid: number,
  fallbackKill: () => unknown,
  options: { timeoutMs?: number; spawnProcess?: typeof spawn } = {},
): void {
  const spawnProcess = options.spawnProcess ?? spawn;
  const timeoutMs = Math.max(1, Math.floor(options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  let taskkill: ChildProcess;
  try {
    taskkill = spawnProcess("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
  } catch {
    fallbackKill();
    return;
  }

  let settled = false;
  const finish = (treeStopped: boolean) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (treeStopped) return;
    try { taskkill.kill(); } catch { /* taskkill may already have exited */ }
    try { fallbackKill(); } catch { /* preserve shutdown even if the child exited concurrently */ }
  };
  const timer = setTimeout(() => finish(false), timeoutMs);
  taskkill.once("error", () => finish(false));
  taskkill.once("close", (code) => finish(code === 0));
}
