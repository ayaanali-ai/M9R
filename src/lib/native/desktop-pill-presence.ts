/**
 * The desktop pill publishes its background heartbeat, native window state,
 * and renderer progress. Only a freshly rendered visible surface suppresses
 * another pill.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFile, spawn } from "node:child_process";
import { readRuntimeBuildIdentity } from "./runtime-build-identity";

export const DESKTOP_PILL_FILE = "pill-desktop.json";
/** The desktop pill beats every 2 s; three missed beats means it is gone (quit, crashed, or the machine slept). */
export const DESKTOP_PILL_MAX_AGE_MS = 6_000;

export function desktopPillHeartbeatPath(root: string): string {
  return join(root, DESKTOP_PILL_FILE);
}

type PulseStatus = "missing" | "fresh" | "stale";

export function desktopPillReadiness(text: string | null | undefined, nowMs: number, maxAgeMs = DESKTOP_PILL_MAX_AGE_MS) {
  let beat: Record<string, unknown> = {};
  try {
    const value: unknown = text ? JSON.parse(text) : null;
    if (value && typeof value === "object" && !Array.isArray(value)) beat = value as Record<string, unknown>;
  } catch { /* A missing or malformed heartbeat carries no readiness evidence. */ }
  const pulse = (value: unknown): PulseStatus => {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "missing";
    const age = nowMs - value;
    return age >= -2_000 && age <= maxAgeMs ? "fresh" : "stale";
  };
  const pid = typeof beat.pid === "number" && Number.isSafeInteger(beat.pid) && beat.pid > 0 ? beat.pid : undefined;
  const heartbeat = pulse(beat.at);
  const uiPulse = pulse(beat.uiAt);
  const rendererPulse = pulse(beat.rendererAt);
  const framePulse = pulse(beat.frameAt);
  const window = uiPulse !== "fresh" ? "unknown" : beat.windowVisible === true ? "visible" : beat.windowVisible === false ? "hidden" : "unknown";
  const visible = heartbeat === "fresh" && window === "visible" && rendererPulse === "fresh" && framePulse === "fresh";
  const ready = heartbeat === "fresh" && (window === "hidden" || visible);
  return { pid, heartbeat, uiPulse, rendererPulse, framePulse, window, ready, visible };
}

export function desktopPillRunning(text: string | null | undefined, nowMs: number, maxAgeMs = DESKTOP_PILL_MAX_AGE_MS): boolean {
  return desktopPillReadiness(text, nowMs, maxAgeMs).visible;
}

export function readDesktopPillRunning(root: string, nowMs = Date.now()): boolean {
  try {
    return desktopPillRunning(readFileSync(desktopPillHeartbeatPath(root), "utf8"), nowMs);
  } catch {
    return false;
  }
}

export function classifyOverlayProcesses(text: string, canonicalPath: string): "running" | "absent" | "conflict" {
  const parsed: unknown = JSON.parse(text);
  const rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  if (rows.some((row) => !row || typeof row.ExecutablePath !== "string" || !row.ExecutablePath)) {
    throw new Error("An overlay process has an unreadable executable path");
  }
  const canonical = resolve(canonicalPath).toLowerCase();
  if (rows.some((row) => resolve(row.ExecutablePath).toLowerCase() !== canonical)) return "conflict";
  return rows.length ? "running" : "absent";
}

/**
 * Launch only the installed canonical overlay. Unknown process identity and other
 * generations fail closed and are recorded instead of silently looking successful.
 */
export async function launchDesktopOverlayIfNeeded(root: string, canceled: () => boolean = () => false): Promise<"running" | "pending" | "failed" | "unsupported"> {
  if (process.platform !== "win32") return "unsupported";
  const exe = join(root, "bin", "m9r-overlay.exe");
  const report = (state: string, detail?: string) => {
    const record = JSON.stringify({ at: new Date().toISOString(), executable: exe, state, detail });
    try { appendFileSync(join(root, "pill-startup.jsonl"), record + "\n"); } catch { /* stderr remains available */ }
    if (state !== "running") process.stderr.write(`M9R pill startup: ${record}\n`);
  };
  try {
    if (!existsSync(exe)) throw new Error("Canonical overlay is missing");
    const identity = readRuntimeBuildIdentity(exe);
    if (identity.status !== "verified") throw new Error(`Canonical overlay integrity is not verified: ${identity.status}`);
    const output = await new Promise<string>((resolveOutput, reject) => {
      execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        "@(Get-CimInstance Win32_Process -Filter \"Name='m9r-overlay.exe'\" -ErrorAction Stop | Select-Object ExecutablePath) | ConvertTo-Json -Compress"],
      { encoding: "utf8", windowsHide: true, timeout: 2_000, maxBuffer: 64 * 1024 },
      (error, stdout) => error ? reject(error) : resolveOutput(stdout));
    });
    if (canceled()) return "pending";
    const state = classifyOverlayProcesses(output.trim() || "[]", exe);
    if (state === "conflict") throw new Error("Another overlay generation is running; canonical startup was not attempted");
    if (state === "running") {
      let text: string | null = null;
      try { text = readFileSync(desktopPillHeartbeatPath(root), "utf8"); } catch { /* startup may not have published a heartbeat yet */ }
      const readiness = desktopPillReadiness(text, Date.now());
      if (readiness.ready) { report(state); return "running"; }
      report("pending", `Canonical overlay is awaiting readiness (heartbeat ${readiness.heartbeat}, UI ${readiness.uiPulse}, renderer ${readiness.rendererPulse}, frame ${readiness.framePulse}, window ${readiness.window})`);
      return "pending";
    }
    const child = spawn(exe, [], { detached: true, stdio: "ignore", windowsHide: false, cwd: join(root, "bin") });
    child.once("error", (error) => report("failed", error.message));
    child.unref();
    report("pending");
    return "pending";
  } catch (error) {
    report("failed", error instanceof Error ? error.message : String(error));
    return "failed";
  }
}

/** Retry only during startup, so intentionally quitting the pill stays respected. */
export function startDesktopOverlay(root: string): () => void {
  let attempts = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = async () => {
    if (stopped) return;
    attempts += 1;
    const state = await launchDesktopOverlayIfNeeded(root, () => stopped);
    if (stopped) return;
    // Give the native window and renderer time to finish initialization.
    if ((state === "failed" || state === "pending") && attempts < 12) {
      timer = setTimeout(() => { void attempt(); }, 10_000);
      timer.unref();
    }
  };
  void attempt();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}
