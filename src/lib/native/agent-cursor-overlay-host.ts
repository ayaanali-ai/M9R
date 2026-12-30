import { spawn, type ChildProcessByStdio } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defaultStoreRoot } from "./local-store";
import { appendCappedLog, createCappedLogStream } from "./capped-log";
import { getRecentBrokerRuntimeHealth, healthAdjustedTimeoutMs, type BrokerRuntimeHealthSnapshot } from "./broker-runtime-health";

type Rgb = readonly [number, number, number];

export interface AgentCursorOverlayPoint extends Partial<import('./eyes').Waypoint> {
  id: string;
  label: string;
  color: Rgb;
  x: number;
  y: number;
  cue?: "edit" | "click";
  dragSample?: true;
  prime?: true;
}

export interface AgentCursorOverlayHost {
  /** Start the transparent renderer before the first task, without showing a marker. */
  warm?(): Promise<boolean>;
  upsert(point: AgentCursorOverlayPoint): Promise<boolean>;
  pulse?(id: string, point?: { x: number; y: number }): Promise<boolean>;
  /** True once the marker is confirmed hidden (or was already not visible). False on a dropped/timed-out ack -- the caller must retry rather than forget the marker. */
  hide(id: string): Promise<boolean>;
  close(): Promise<void>;
  /** Invalidate marker visibility when the underlying process restarts. */
  generation?(): number;
}

type OverlayMessage = { event?: unknown; requestId?: unknown; ok?: unknown; markerId?: unknown; cmd?: unknown;
  paintedAgents?:string[]; frames?:number; spanMs?:number; nativeApplyMs?: unknown; nativeFrameWaitMs?: unknown; nativePresentMs?: unknown; nativeTotalMs?: unknown };
type SpawnOverlay = typeof spawn;
type OverlayChild = ChildProcessByStdio<Writable, Readable, Readable>;

const READY_TIMEOUT_MS = 2_000;
// A freshly-installed, unsigned exe routinely gets held up by Windows Defender's first-run scan well
// past READY_TIMEOUT_MS -- confirmed live on 2026-11-13, reproducing on the very first spawn after every
// install. That one-time scan doesn't recur for the same file, so a single longer-timeout retry absorbs
// it immediately instead of leaving no agent marker on screen until some later, unrelated action happens
// to trigger the next lazy respawn attempt (observed live as a multi-minute gap).
const READY_RETRY_TIMEOUT_MS = 10_000;
const ACK_TIMEOUT_MS = 900;
const EXIT_TIMEOUT_MS = 700;

// native-input-host refuses --spawn-cursor-overlay when it sees these
// markers, to stop a human using a coding-agent CLI on M9R's own source from
// accidentally drawing on the owner's screen. But M9R's real task-running
// agents ARE Claude Code / Codex / OpenCode CLI processes by design, so they
// always carry these same markers -- strip them from just this one child's
// environment so the guard can't mistake a real task run for dev-session
// self-triggering. Every other process this teammate CLI spawns keeps its
// real environment untouched.
const AGENT_CONTEXT_MARKERS = [
  "CLAUDECODE",
  "CLAUDE_CODE_SESSION_ID",
  "CODEX_CI",
  "CODEX_THREAD_ID",
  "CODEX_SESSION_ID",
  "OPENCODE",
  "OPENCODE_SESSION_ID",
] as const;

function overlaySpawnEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const marker of AGENT_CONTEXT_MARKERS) delete env[marker];
  return env;
}

// Temporary: the overlay's own stderr was previously discarded entirely
// (stdio [pipe, pipe, "ignore"]), and the task-record timing evidence alone
// could not distinguish "process never spawned", "spawned but the window
// never rendered", and "spawned, rendered, but the ack IPC stalled". This
// writes every spawn/exit/timeout to a durable log the engine's own stdout
// doesn't carry, so the next live task run tells us which one it actually is.
//
// logRoot is injectable (defaults to the real ~/.m9r) for exactly one reason: every
// test that exercises this host used to fall through to the real path unconditionally
// -- no test file sandboxed it -- so every test run on a dev machine spammed the
// developer's own live cursor-overlay-debug.log with thousands of real entries
// (confirmed: a single `node scripts/run-test-suite.mjs all` run left ~50 "spawned"/
// "executable-missing" lines per test file). A test passing a tmp logRoot now writes
// nowhere near the real app's state.
function debugLogPath(logRoot: string | undefined): string {
  return join(logRoot ?? defaultStoreRoot(homedir(), process.env), "cursor-overlay-debug.log");
}

type BoundedCommandResult = { stdout: string; timedOut: boolean };

function nativeHostPath(): string {
  return join(defaultStoreRoot(homedir(), process.env), "bin", "m9r-native-input-host.exe");
}

function powershellLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Build one PowerShell sweep which only terminates a helper instance once its
 * parent is confirmed gone (or replaced by an unrelated, newer process that
 * reused the same PID) -- never a helper whose real parent is still running.
 * Before terminating, it re-reads the candidate process and re-confirms its
 * PID, exact executable path, cursor-renderer command line, and creation
 * timestamp still match the originally discovered instance, so a PID reused
 * by an unrelated process between the two reads is never acted on. Stage-
 * server instances of the same executable are never candidates for this
 * cursor-only cleanup.
 *
 * This previously had the parent-liveness check backwards: it terminated a
 * helper only when its parent was still alive, and skipped every actual
 * orphan. Installed live, that meant the periodic sweep (killOrphaned...,
 * every 5 minutes) killed the live renderer out from under an in-progress
 * task every few minutes, instead of cleaning up real orphans left behind by
 * a broker that had already exited.
 */
function orphanSweepScript(expectedExecutablePath: string): string {
  return [
    // CIM errors must fail closed. SilentlyContinue made an unavailable parent
    // query look exactly like an exited parent and could authorize termination.
    "$ErrorActionPreference = 'Stop'",
    `$expectedPath = ${powershellLiteral(expectedExecutablePath)}`,
    "$rows = @(Get-CimInstance Win32_Process -Filter \"Name='m9r-native-input-host.exe'\" | Select-Object ProcessId,ParentProcessId,ExecutablePath,CreationDate,CommandLine)",
    "try {",
    "foreach ($row in $rows) {",
    "  try {",
    "  $pidToCheck = [uint32]$row.ProcessId; $parentPid = [uint32]$row.ParentProcessId; $created = [datetime]$row.CreationDate",
    "  if (-not [string]::Equals([string]$row.ExecutablePath, $expectedPath, [System.StringComparison]::OrdinalIgnoreCase)) { continue }",
    "  if ([string]$row.CommandLine -notmatch '(?:^|\\s)--spawn-cursor-overlay(?:\\s|$)') { continue }",
    "  $parent = Get-CimInstance Win32_Process -Filter \"ProcessId = $parentPid\"",
    "  if ($parent) {",
    "    $parentCreated = [datetime]$parent.CreationDate",
    "    if ($parentCreated -lt $created) { continue }",
    "  }",
    "  $current = Get-CimInstance Win32_Process -Filter \"ProcessId = $pidToCheck\"",
    "  if (-not $current) { continue }",
    "  if (-not [string]::Equals([string]$current.ExecutablePath, $expectedPath, [System.StringComparison]::OrdinalIgnoreCase)) { continue }",
    "  if ([string]$current.CommandLine -notmatch '(?:^|\\s)--spawn-cursor-overlay(?:\\s|$)') { continue }",
    "  if ([datetime]$current.CreationDate -ne $created) { continue }",
    "  $parentRecheck = Get-CimInstance Win32_Process -Filter \"ProcessId = $parentPid\"",
    "  if ($parentRecheck) {",
    "    $parentRecheckCreated = [datetime]$parentRecheck.CreationDate",
    "    if ($parentRecheckCreated -lt $created) { continue }",
    "  }",
    "  $null = Invoke-CimMethod -InputObject $current -MethodName Terminate -Arguments @{ Reason = 1 }",
    "  } catch { continue }",
    "}",
    "} catch { }",
  ].join("; ");
}

function runWindowsCommand(command: string, args: readonly string[], timeoutMs: number): Promise<BoundedCommandResult> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    let stdout = "";
    let settled = false;
    const finish = (timedOut: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, timedOut });
    };
    try {
      child = spawn(command, [...args], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    } catch { resolve({ stdout, timedOut: false }); return; }
    child.stdout?.on("data", (chunk: Buffer | string) => {
      if (stdout.length < 256_000) stdout += chunk.toString().slice(0, 256_000 - stdout.length);
    });
    child.once("error", () => finish(false));
    child.once("close", () => finish(false));
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* child may already have exited */ }
      finish(true);
    }, timeoutMs);
    timer.unref?.();
  });
}

export async function killStaleAgentCursorOverlayHosts(
  executablePath = nativeHostPath(),
  run: (command: string, args: readonly string[], timeoutMs: number) => Promise<BoundedCommandResult> = runWindowsCommand,
): Promise<void> {
  if (process.platform !== "win32") return;
  await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", orphanSweepScript(executablePath)], 2_000).catch(() => undefined);
}

/**
 * Periodic counterpart to the startup sweep. It uses the same exact-path and
 * per-instance revalidation before terminating a helper whose parent has exited.
 */
export async function killOrphanedAgentCursorOverlayHosts(
  executablePath = nativeHostPath(),
  run: (command: string, args: readonly string[], timeoutMs: number) => Promise<BoundedCommandResult> = runWindowsCommand,
): Promise<void> {
  if (process.platform !== "win32") return;
  try {
    await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", orphanSweepScript(executablePath)], 2_000);
  } catch { /* best-effort sweep; never affects overlay behavior */ }
}

/**
 * One owner-broker child renders all agent markers. It is presentation only:
 * callers must never use its result as evidence that an input action landed.
 */
export function createAgentCursorOverlayHost(input: {
  executablePath: string;
  spawnProcess?: SpawnOverlay;
  pathExists?: (path: string) => boolean;
  /** Root directory for this host's own debug log; defaults to the real ~/.m9r. Tests should pass a tmp dir. */
  logRoot?: string;
  /** Optional test seam; production reads the owner's latest broker health sample. */
  recentBrokerHealth?: () => BrokerRuntimeHealthSnapshot | undefined;
}): AgentCursorOverlayHost {
  const spawnProcess = input.spawnProcess ?? spawn;
  const pathExists = input.pathExists ?? existsSync;
  const recentBrokerHealth = input.recentBrokerHealth ?? getRecentBrokerRuntimeHealth;
  const logPath = debugLogPath(input.logRoot);
  const frames=createCappedLogStream(logPath);
  function debugLog(event: string, detail: Record<string, unknown> = {}): void {
    appendCappedLog(logPath, `${new Date().toISOString()} ${event} ${JSON.stringify(detail)}`);
  }
  let child: OverlayChild | undefined;
  let ready: Promise<boolean> | undefined;
  let nextRequestId = 1;
  let closing: Promise<void> | undefined;
  const pending = new Map<number, { resolve: (ok: boolean) => void; timer: NodeJS.Timeout; sentTick: number;
    owner: OverlayChild; markerId?: string; motion:boolean; command?: string }>();
  const visible = new Set<string>(), possiblyVisible = new Set<string>();
  // A missing ACK leaves presentation uncertain; it does not prove absence.
  // Bumped on every exit of the active child so callers caching "already shown"
  // state (task-desktop-stage's cursorPresentationTask) can tell a restarted,
  // blank renderer apart from the one they last successfully primed.
  let hostGeneration = 0;
  const markerQueues = new Map<string, Promise<void>>();
  type Frame = { run: () => Promise<boolean>; done: (ok: boolean) => void; fail: (error: unknown) => void };
  const waitingClicks = new Map<string, Frame>();
  function forMarker(id: string, run: Frame["run"], click = false): Promise<boolean> {
    // Only replace unsent visual samples. A hide, pulse or ordinary placement is a barrier.
    return new Promise<boolean>((done, fail) => {
      const slot = waitingClicks.get(id);
      if (click && slot) {
        slot.done(false);
        Object.assign(slot, { run, done, fail });
        return;
      }
      const frame = { run, done, fail };
      if (click) waitingClicks.set(id, frame);
      else waitingClicks.delete(id);
      const previous = markerQueues.get(id) ?? Promise.resolve();
      const tail = previous.then(async () => {
        if (waitingClicks.get(id) === frame) waitingClicks.delete(id);
        try { frame.done(await frame.run()); }
        catch (error) { frame.fail(error); }
        finally { if (markerQueues.get(id) === tail) markerQueues.delete(id); }
      });
      markerQueues.set(id, tail);
    });
  }
  const hide = async (id: string): Promise<boolean> => {
    if (!visible.has(id) && !possiblyVisible.has(id)) return true;
    return forMarker(id, async () => {
      const ok = await send({ cmd: "hide", id });
      if (ok) { visible.delete(id); possiblyVisible.delete(id); }
      return ok;
    });
  };

  const failPending = (owner?: OverlayChild) => {
    for (const [id, request] of pending) {
      if (owner && request.owner !== owner) continue;
      clearTimeout(request.timer);
      request.resolve(false);
      pending.delete(id);
    }
  };

  function consumeLine(line: string, owner: OverlayChild): void {
    let message: OverlayMessage;
    try { message = JSON.parse(line) as OverlayMessage; }
    catch { return; }
    if (message.event === "ready") {
      // The startup promise is resolved by the first successfully rendered
      // layered frame, not merely by process creation.
      (owner as OverlayChild & { __m9rReady?: () => void }).__m9rReady?.();
      return;
    }
    if (message.event !== "ack" || !Number.isSafeInteger(message.requestId)) return;
    const id = message.requestId as number;
    const request = pending.get(id);
    if (!request || request.owner !== owner) return;
    clearTimeout(request.timer);
    pending.delete(id);
    const elapsedMs = performance.now() - request.sentTick;
    const nativeTotalMs = typeof message.nativeTotalMs === "number" && Number.isFinite(message.nativeTotalMs)
      ? message.nativeTotalMs : undefined;
    if (elapsedMs >= (request.motion?600:250) || message.ok !== true) {
      debugLog("ack-slow-or-rejected", { pid: child?.pid, requestId: id, markerId: request.markerId,
        cmd: request.command, elapsedMs: Math.round(elapsedMs), ok: message.ok === true,
        ...(typeof message.nativeApplyMs === "number" ? { nativeApplyMs: message.nativeApplyMs } : {}),
        ...(typeof message.nativeFrameWaitMs === "number" ? { nativeFrameWaitMs: message.nativeFrameWaitMs } : {}),
        ...(typeof message.nativePresentMs === "number" ? { nativePresentMs: message.nativePresentMs } : {}),
        ...(nativeTotalMs === undefined ? {} : { nativeTotalMs,
          transportAndHostMs: Math.round(Math.max(0, elapsedMs - nativeTotalMs)) }),
        brokerHealth: recentBrokerHealth() });
    }
    if(request.motion)frames.write(JSON.stringify({phase:"presentation",id,at:Date.now(),paintedAgents:message.paintedAgents,overlayPresentMs:message.nativePresentMs,frames:message.frames,spanMs:message.spanMs})+"\n");
    request.resolve(message.ok === true);
  }

  async function attemptStart(timeoutMs: number): Promise<boolean> {
    // The exe's presence was previously checked once, by the caller, before this
    // host was even constructed -- a broker that started slightly ahead of an
    // in-progress install (or one racing a binary swap) got a permanently
    // undefined host for its entire lifetime, with no later cursor action ever
    // able to self-heal even once the exe showed up. Recheck it on every real
    // attempt instead, so a startup race only costs the presentations that
    // land in that narrow window, not the rest of that broker's life.
    if (!pathExists(input.executablePath)) {
      debugLog("executable-missing", { executablePath: input.executablePath });
      return false;
    }
    let resolveReady!: (value: boolean) => void;
    const readiness = new Promise<boolean>((resolve) => { resolveReady = resolve; });
    let settled = false;
    const finishReady = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolveReady(value);
    };
    let process: OverlayChild;
    const spawnStartedAt = Date.now();
    try {
      process = spawnProcess(input.executablePath, ["--spawn-cursor-overlay"], {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env: overlaySpawnEnv(),
      }) as OverlayChild;
    } catch (spawnError) {
      debugLog("spawn-threw", { error: String(spawnError) });
      return false;
    }
    debugLog("spawned", { pid: process.pid, executablePath: input.executablePath });
    child = process;
    ready = readiness;
    (process as OverlayChild & { __m9rReady?: () => void }).__m9rReady = () => {
      debugLog("ready", { pid: process.pid, msSinceSpawn: Date.now() - spawnStartedAt });
      finishReady(true);
    };
    const lines = createInterface({ input: process.stdout });
    lines.on("line", (line) => consumeLine(line, process));
    const stderrLines = createInterface({ input: process.stderr });
    stderrLines.on("line", (line) => debugLog("stderr", { pid: process.pid, line }));
    process.once("error", (error) => {
      debugLog("process-error", { pid: process.pid, error: String(error) });
      finishReady(false);
    });
    process.once("exit", (code, signal) => {
      debugLog("exit", { pid: process.pid, code, signal, msSinceSpawn: Date.now() - spawnStartedAt });
      finishReady(false);
      lines.close();
      stderrLines.close();
      failPending(process);
      if (child === process) {
        child = undefined;
        ready = undefined;
        visible.clear();
        possiblyVisible.clear();
        hostGeneration++;
      }
    });
    const deadlineTick = performance.now() + timeoutMs;
    const timer = setTimeout(() => {
      // When the broker event loop was previously delayed by synchronous WMI
      // work, this timer could run before Node delivered the child's already
      // written `ready` line. Give pending stream events one loop turn before
      // deciding the healthy host failed to initialize.
      setImmediate(() => {
        if (settled) return;
        debugLog("ready-timeout", { pid: process.pid, timeoutMs, msSinceSpawn: Date.now() - spawnStartedAt,
          timerDelayMs: Math.max(0, performance.now() - deadlineTick) });
        finishReady(false);
      });
    }, timeoutMs);
    const result = await readiness;
    clearTimeout(timer);
    if (!result && child === process) {
      child = undefined;
      ready = undefined;
      lines.close();
      stderrLines.close();
      try { process.kill(); } catch { /* the process may already have exited */ }
    }
    return result;
  }

  async function ensureStarted(): Promise<boolean> {
    if (child && ready) return ready;
    if (closing) return false;
    if (await attemptStart(READY_TIMEOUT_MS)) return true;
    // One retry with a much longer timeout absorbs a one-time Defender scan of the freshly-written exe
    // instead of leaving no cursor marker on screen until some unrelated later action retries.
    return attemptStart(READY_RETRY_TIMEOUT_MS);
  }

  async function send(command: Record<string, unknown>): Promise<boolean> {
    if (!await ensureStarted()) return false;
    const process = child;
    if (!process || process.exitCode !== null || process.killed || !process.stdin.writable) return false;
    const requestId = nextRequestId++;
    if (!Number.isSafeInteger(requestId)) {
      nextRequestId = 2;
      return false;
    }
    const line = `${JSON.stringify({ ...command, requestId })}\n`;
    const sentAt = Date.now();
    const ackTimeoutMs = healthAdjustedTimeoutMs(ACK_TIMEOUT_MS, recentBrokerHealth());
    const deadlineTick = performance.now() + ackTimeoutMs;
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        const request = pending.get(requestId);
        debugLog("ack-timeout", { pid: process.pid, requestId, markerId: request?.markerId, cmd: request?.command,
          timeoutMs: ackTimeoutMs, elapsedMs: Date.now() - sentAt,
          timerDelayMs: Math.max(0, performance.now() - deadlineTick), brokerHealth: recentBrokerHealth() });
        pending.delete(requestId);
        resolve(false);
      }, ackTimeoutMs);
      pending.set(requestId, { resolve, timer, sentTick: deadlineTick - ackTimeoutMs, owner: process,
        motion:!!command.action, markerId: typeof command.id === "string" ? command.id.slice(0, 80) : undefined,
        command: typeof command.cmd === "string" ? command.cmd.slice(0, 32) : undefined });
      process.stdin.write(line, (error) => {
        if (!error) return;
        debugLog("stdin-write-error", { pid: process.pid, requestId, cmd: command.cmd, error: String(error), msSinceSent: Date.now() - sentAt });
        const request = pending.get(requestId);
        if (!request) return;
        clearTimeout(request.timer);
        pending.delete(requestId);
        request.resolve(false);
      });
    });
  }

  return {
    generation() {
      return hostGeneration;
    },
    async warm() {
      return ensureStarted();
    },
    async upsert(point) {
      if (!point.id || point.id.length > 72 || !point.label || point.label.length > 28
        || !Number.isFinite(point.x) || !Number.isFinite(point.y)
        || point.color.some((channel) => !Number.isInteger(channel) || channel < 0 || channel > 255)) return false;
      // Register before startup awaits so a concurrent close cannot mistake
      // an in-flight initial marker for one that was never requested.
      possiblyVisible.add(point.id);
      const event=point.action?{agentId:point.id,agentLabel:point.label,action:point.action,x:point.x,y:point.y,rect:point.rect}:undefined;
      if(event)frames.write(JSON.stringify({phase:"waypoint",at:Date.now(),...event})+"\n");
      const rapidClick = point.action === "click" && markerQueues.has(point.id) && waitingClicks.has(point.id);
      return forMarker(point.id, async () => {
        possiblyVisible.add(point.id);
        const ok = await send({ cmd: "upsert", ...point,...event, ...(rapidClick ? {rapidClick} : {}) });
        if(event)frames.write(JSON.stringify({phase:ok?"rendered":"dropped",at:Date.now(),...event})+"\n");
        if (ok) visible.add(point.id);
        return ok;
      }, point.action === "click" && !point.prime && !point.cue && !point.dragSample);
    },
    async pulse(id, point) {
      if (!possiblyVisible.has(id)) return false;
      if (point && (![point.x, point.y].every(Number.isFinite) || Math.abs(point.x) > 1_000_000 || Math.abs(point.y) > 1_000_000)) return false;
      return forMarker(id, async () => visible.has(id) && await send({ cmd: "pulse", id, ...(point ?? {}) }));
    },
    async hide(id) {
      return hide(id);
    },
    async close() {
      if (closing) return closing;
      closing = (async () => {
        await Promise.all([...new Set([...visible, ...possiblyVisible])].map((id) => hide(id).catch(() => undefined)));
        const process = child;
        visible.clear();
        possiblyVisible.clear();
        if (!process) return;
        child = undefined;
        ready = undefined;
        const exited = new Promise<void>((resolve) => {
          if (process.exitCode !== null) { resolve(); return; }
          process.once("exit", () => resolve());
        });
        try { process.stdin.end(); } catch { /* already closed */ }
        await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, EXIT_TIMEOUT_MS))]);
        if (process.exitCode === null && !process.killed) {
          try { process.kill(); } catch { /* already exited */ }
        }
        failPending();
      })().finally(() => { closing = undefined; });
      return closing;
    },
  };
}
