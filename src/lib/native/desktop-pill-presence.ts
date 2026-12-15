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
export async function launchDesktopOverlayIfNeeded(root: string, canceled: () => boolean = () => false): Promise<"running" | "pending" | "launched" | "failed" | "unsupported"> {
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
    const host = join(root, "bin", "m9r-native-input-host.exe");
    const probe = readRuntimeBuildIdentity(host);
    if (probe.status !== "verified" || probe.buildId !== identity.buildId) throw new Error("Overlay probe integrity is not verified");
    const output = await new Promise<string>((resolveOutput, reject) => {
      execFile(host, ["--overlay-processes"],
      { encoding: "utf8", windowsHide: true, timeout: 5_000, maxBuffer: 64 * 1024 },
      (error, stdout) => error ? reject(error) : resolveOutput(stdout));
    });
    if (canceled()) return "pending";
    const state = classifyOverlayProcesses(output.trim(), exe);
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
    return "launched";
  } catch (error) {
    report("failed", error instanceof Error ? error.message : String(error));
    return "failed";
  }
}

/**
 * Start the pill and keep supervising its liveness. A clean user close removes
 * the heartbeat; a Windows AppHang close leaves a stale heartbeat behind, so
 * that case is eligible for a verified relaunch even after broker startup.
 */
export function startDesktopOverlay(root: string): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seenHeartbeat = false;
  let intentionalClose = false;
  let failureDelayMs = 10_000;
  let circuitLogged = false;
  const launchAttempts: number[] = [];
  const retryWindowMs = 10 * 60_000;
  const maxLaunchesPerWindow = 3;

  const schedule = (delayMs = 10_000) => {
    if (stopped) return;
    timer = setTimeout(() => { void attempt(); }, delayMs);
    timer.unref();
  };

  const attempt = async () => {
    if (stopped) return;
    let heartbeat: string | null = null;
    try { heartbeat = readFileSync(desktopPillHeartbeatPath(root), "utf8"); } catch { /* no live pulse file */ }
    if (heartbeat) {
      seenHeartbeat = true;
      intentionalClose = false;
      const readiness = desktopPillReadiness(heartbeat, Date.now());
      if (readiness.ready || readiness.heartbeat === "fresh") {
        if (readiness.ready) failureDelayMs = 10_000;
        schedule();
        return;
      }
    }
    // shutdown_pill removes this exact heartbeat before exiting. Keep watching
    // so a later user launch can be supervised, but never undo their close.
    if (!heartbeat && seenHeartbeat) intentionalClose = true;
    if (intentionalClose || stopped) { schedule(); return; }

    const now = Date.now();
    while (launchAttempts.length && now - launchAttempts[0]! >= retryWindowMs) launchAttempts.shift();
    if (launchAttempts.length >= maxLaunchesPerWindow) {
      if (!circuitLogged) {
        process.stderr.write(`[overlay-supervisor] ${JSON.stringify({ outcome: "launch-circuit-open", attempts: launchAttempts.length })}\n`);
        circuitLogged = true;
      }
      schedule(retryWindowMs - (now - launchAttempts[0]!));
      return;
    }

    const state = await launchDesktopOverlayIfNeeded(root, () => stopped);
    if (stopped) return;
    if (state === "launched") {
      launchAttempts.push(now);
      circuitLogged = false;
      failureDelayMs = 10_000;
    } else if (state === "failed") {
      failureDelayMs = Math.min(60_000, failureDelayMs * 2);
    } else if (state === "running") {
      seenHeartbeat = true;
      failureDelayMs = 10_000;
    }
    // A stale heartbeat plus an absent process is relaunched here. A process
    // still initializing or being recovered is left alone by the exact-path
    // process check in launchDesktopOverlayIfNeeded.
    schedule(failureDelayMs);
  };
  void attempt();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}
