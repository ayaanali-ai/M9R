import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, open as openFile, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { desktopPillHeartbeatPath, desktopPillReadiness } from "./desktop-pill-presence";
import { calculateRuntimeBuildId, type RuntimeSourceProvenance } from "./runtime-build-identity";

const MAX_DUMP_BYTES = 16 * 1024 * 1024;
const MAX_DUMPS = 3;
const MAX_LOG_TAIL_BYTES = 256 * 1024;
const MAX_TIMING_EVENTS = 180;
const COOLDOWN_MS = 10 * 60_000;
const RECOVERY_STALE_MS = 15_000;
const RECOVERY_WINDOW_MS = 10 * 60_000;
const MAX_RECOVERIES_PER_WINDOW = 3;
const dumpName = /^overlay-\d{13}-[a-f0-9]{64}-\d{1,10}-[a-f0-9]{16}\.dmp$/;
const hashPattern = /^[a-f0-9]{64}$/;

async function fileHash(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const block of createReadStream(path)) hash.update(block);
  return hash.digest("hex");
}

function stalePulse(readiness: ReturnType<typeof desktopPillReadiness>): string | undefined {
  // A hard UI/process stall also stops the background heartbeat. Its stale
  // on-disk pulse still carries the last PID and generation, which lets the
  // external broker capture the live process before recovery. An exited
  // process simply yields a bounded capture failure and is relaunched by the
  // supervisor.
  if (readiness.heartbeat === "stale" && readiness.pid) return "heartbeat-stale";
  if (readiness.heartbeat !== "fresh") return undefined;
  if (readiness.uiPulse === "stale") return "main-thread-stale";
  if (readiness.window !== "visible") return undefined;
  if (readiness.rendererPulse === "stale") return "renderer-stale";
  return readiness.framePulse === "stale" ? "renderer-frame-stale" : undefined;
}

function selectedFields(value: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const item = value[field];
    if (typeof item === "string" || typeof item === "number" || typeof item === "boolean" || item === null) result[field] = item;
    else if (field === "eventLoopDelay" && item && typeof item === "object" && !Array.isArray(item)) {
      result[field] = selectedFields(item as Record<string, unknown>, ["sampleCount", "p95Ms", "maxMs"]);
    }
  }
  return result;
}

/** Keep only operational timings; never copy prompts, window titles, tool output, or screenshots. */
async function recentOperationalEvents(path: string): Promise<Array<{ kind: string; data: Record<string, unknown> }>> {
  let file;
  try { file = await openFile(path, "r"); } catch { return []; }
  try {
    const info = await file.stat();
    const length = Math.min(info.size, MAX_LOG_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    await file.read(buffer, 0, length, info.size - length);
    const lines = buffer.toString("utf8").split(/\r?\n/);
    const events: Array<{ kind: string; data: Record<string, unknown> }> = [];
    const shape: Record<string, readonly string[]> = {
      "stage-timing": ["phase", "startedAt", "endedAt", "durationMs", "status", "taskId", "operationId"],
      "broker-call": ["route", "receivedAt", "handledAt", "durationMs", "outcome", "operationStoreMs", "operationStoreCalls", "eventLoopWindowMs", "eventLoopDelay", "taskId"],
      "runtime-health": ["at", "brokerPid", "elapsedMs", "brokerCpuMs", "brokerRssBytes", "brokerHandleCount", "maxPollGapMs", "maxTimerDelayMs", "eventLoopDelayMs", "overlayPid", "overlayProcess", "heartbeat", "uiPulse", "rendererPulse", "framePulse", "overlayWindow", "pillVisible"],
      "native-stage-helper-timing": ["at", "pid", "operation", "queueMs", "startAckMs", "responseMs", "ok"],
      "overlay-hang": ["pid", "generation", "buildId", "reason", "outcome", "name", "size"],
      "overlay-recovery": ["pid", "generation", "reason", "outcome", "recoveryCount"],
    };
    for (const line of lines) {
      const match = /^\[([^\]]+)\] (\{.*\})$/.exec(line);
      const fields = match?.[1] ? shape[match[1]] : undefined;
      if (!match || !fields) continue;
      try {
        const value: unknown = JSON.parse(match[2]!);
        if (value && typeof value === "object" && !Array.isArray(value)) events.push({ kind: match[1]!, data: selectedFields(value as Record<string, unknown>, fields) });
      } catch { /* Ignore a partial line at the tail boundary. */ }
    }
    return events.slice(-MAX_TIMING_EVENTS);
  } finally { await file.close(); }
}

async function writeIncidentSidecar(input: {
  root: string; dumpPath: string; pid: number; generation: string; reason: string;
  buildId: string; manifest: { source?: RuntimeSourceProvenance; artifacts?: Record<string, string> };
  heartbeatText: string; readiness: ReturnType<typeof desktopPillReadiness>; lastSuspendGap?: { observedAt: number; durationMs: number };
}) {
  const dumpInfo = await stat(input.dumpPath);
  const [dumpSha256, events] = await Promise.all([
    fileHash(input.dumpPath), recentOperationalEvents(join(input.root, "broker.log")),
  ]);
  const symbolRoot = join(input.root, "overlay-diagnostics", "symbols", input.buildId);
  let matchingSymbols: { pdbPath: string; pdbSha256: string } | undefined;
  try {
    const receipt = JSON.parse(await readFile(join(symbolRoot, "overlay-symbols.json"), "utf8")) as {
      runtimeBuildId?: string; pillSha256?: string; pdbSha256?: string; file?: string;
    };
    const pdbPath = join(symbolRoot, "m9r_overlay.pdb");
    if (receipt.runtimeBuildId === input.buildId && receipt.pillSha256 === input.manifest.artifacts?.["m9r-overlay.exe"]
      && receipt.file === "m9r_overlay.pdb" && typeof receipt.pdbSha256 === "string" && hashPattern.test(receipt.pdbSha256)
      && await fileHash(pdbPath) === receipt.pdbSha256) {
      matchingSymbols = { pdbPath, pdbSha256: receipt.pdbSha256 };
    }
  } catch { /* The dump remains useful without private PDB installation. */ }
  const beat = JSON.parse(input.heartbeatText) as Record<string, unknown>;
  const incident = {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    reason: input.reason,
    process: { pid: input.pid, generation: input.generation, image: "m9r-overlay.exe", sha256: input.manifest.artifacts?.["m9r-overlay.exe"] },
    runtime: { buildId: input.buildId, sourceCommit: input.manifest.source?.sourceCommit, sourceDirty: input.manifest.source?.sourceDirty, platform: process.platform, arch: process.arch },
    dump: { file: basename(input.dumpPath), sizeBytes: dumpInfo.size, sha256: dumpSha256, minidumpType: "bounded thread/context/stack minidump; private process memory excluded" },
    pulses: selectedFields(beat, ["at", "uiAt", "rendererAt", "frameAt", "visible", "windowVisible", "processGeneration", "buildId"]),
    readiness: input.readiness,
    ...(input.lastSuspendGap ? { lastSuspendGap: input.lastSuspendGap } : {}),
    operationalEvents: events,
    symbols: matchingSymbols ?? { note: "No verified matching PDB is installed; native symbols are required to resolve Rust frames." },
    privacy: "This sidecar omits prompts, task text, screen images, window titles, and tool output. The minidump includes thread stacks and module/thread metadata but excludes private process memory.",
  };
  const sidecarPath = input.dumpPath.replace(/\.dmp$/i, ".incident.json");
  await writeFile(sidecarPath, `${JSON.stringify(incident, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

/** Capture bounded hang evidence, then recover only the verified stalled overlay generation. */
export function createOverlayHangCapture(root: string, verifiedBuildId?: string) {
  let previous = "";
  let processAttempted = "";
  let capturing = false;
  const recoveryAttempts: number[] = [];
  if (process.platform !== "win32" || !verifiedBuildId || !hashPattern.test(verifiedBuildId)) return () => {};
  const bin = resolve(root, "bin");
  const image = join(bin, "m9r-overlay.exe");
  const helper = join(bin, "m9r-native-input-host.exe");
  const directory = resolve(root, "overlay-dumps");

  async function recoverIfStillStalled(pid: number, generation: string, reason: string, overlayHash: string) {
    const pulseKey = reason === "heartbeat-stale" ? "at" : reason === "main-thread-stale" ? "uiAt"
      : reason === "renderer-stale" ? "rendererAt" : "frameAt";
    const readCurrent = async () => {
      const text = await readFile(desktopPillHeartbeatPath(root), "utf8");
      const readiness = desktopPillReadiness(text, Date.now());
      const beat = JSON.parse(text) as Record<string, unknown> & { pid?: number; buildId?: string; processGeneration?: string };
      const pulseAt = beat[pulseKey];
      const stalledMs = typeof pulseAt === "number" && Number.isSafeInteger(pulseAt)
        ? Date.now() - pulseAt : 0;
      return { readiness, beat, stalledMs };
    };
    try {
      let current = await readCurrent();
      if (current.beat.pid !== pid || current.beat.processGeneration !== generation
        || current.beat.buildId !== verifiedBuildId || stalePulse(current.readiness) !== reason) {
        process.stderr.write(`[overlay-recovery] ${JSON.stringify({ pid, generation, reason, outcome: "stale-pulse-cleared" })}\n`);
        return;
      }
      if (current.stalledMs < RECOVERY_STALE_MS) {
        await new Promise<void>(resolveDelay => { setTimeout(resolveDelay, RECOVERY_STALE_MS - current.stalledMs); });
        current = await readCurrent();
      }
      if (current.beat.pid !== pid || current.beat.processGeneration !== generation
        || current.beat.buildId !== verifiedBuildId || stalePulse(current.readiness) !== reason
        || current.stalledMs < RECOVERY_STALE_MS) {
        process.stderr.write(`[overlay-recovery] ${JSON.stringify({ pid, generation, reason, outcome: "stale-pulse-cleared-before-recovery" })}\n`);
        return;
      }

      const now = Date.now();
      while (recoveryAttempts.length && now - recoveryAttempts[0]! >= RECOVERY_WINDOW_MS) recoveryAttempts.shift();
      if (recoveryAttempts.length >= MAX_RECOVERIES_PER_WINDOW) {
        process.stderr.write(`[overlay-recovery] ${JSON.stringify({ pid, generation, reason, outcome: "recovery-circuit-open", attempts: recoveryAttempts.length })}\n`);
        return;
      }

      const actualHash = await fileHash(image);
      if (actualHash !== overlayHash) throw new Error("overlay-artifact-changed");
      const result = await new Promise<string>((resolveResult, reject) => {
        execFile(helper, ["--terminate-stalled-overlay", String(pid), generation, image], {
          windowsHide: true, timeout: 8_000, maxBuffer: 1024,
        }, (error, stdout) => error ? reject(new Error("verified-termination-failed")) : resolveResult(stdout.trim()));
      });
      if (result !== "terminated" && result !== "already-exited") throw new Error("unexpected-termination-result");
      recoveryAttempts.push(now);

      // A concurrent legitimate relaunch can beat this recovery attempt. Honor its
      // fresh heartbeat instead of creating a second UI process.
      const afterTerminationText = await readFile(desktopPillHeartbeatPath(root), "utf8").catch(() => null);
      const afterTermination = desktopPillReadiness(afterTerminationText, Date.now());
      if (afterTerminationText) {
        try {
          const beat = JSON.parse(afterTerminationText) as { pid?: number; processGeneration?: string; buildId?: string };
          if (beat.pid !== pid || beat.processGeneration !== generation || beat.buildId !== verifiedBuildId) {
            const outcome = afterTermination.ready ? "relaunch-already-healthy" : "relaunch-already-started";
            process.stderr.write(`[overlay-recovery] ${JSON.stringify({ pid, generation, reason, outcome })}\n`);
            return;
          }
        } catch { /* A missing or malformed post-termination pulse permits one verified launch. */ }
      }

      const child = spawn(image, [], { detached: true, stdio: "ignore", windowsHide: false, cwd: bin });
      await new Promise<void>((resolveSpawn, rejectSpawn) => {
        child.once("spawn", () => resolveSpawn());
        child.once("error", () => rejectSpawn(new Error("overlay-relaunch-failed")));
      });
      child.unref();
      process.stderr.write(`[overlay-recovery] ${JSON.stringify({ pid, generation, reason, outcome: "relaunch-started", recoveryCount: recoveryAttempts.length })}\n`);
    } catch (error) {
      const outcome = error instanceof Error && /^[a-z-]{1,48}$/.test(error.message) ? error.message : "recovery-unavailable";
      process.stderr.write(`[overlay-recovery] ${JSON.stringify({ pid, generation, reason, outcome })}\n`);
    }
  }

  async function capture(pid: number, generation: string, reason: string) {
    let partial: string | undefined;
    let lastSuspendGap: { observedAt: number; durationMs: number } | undefined;
    try {
      const manifest = JSON.parse(await readFile(join(bin, "m9r-build-info.json"), "utf8")) as {
        buildId?: string; artifacts?: Record<string, string>; source?: RuntimeSourceProvenance;
      };
      const overlayHash = manifest.artifacts?.["m9r-overlay.exe"];
      const helperHash = manifest.artifacts?.["m9r-native-input-host.exe"];
      if (manifest.buildId !== verifiedBuildId || !manifest.artifacts || !manifest.source
        || calculateRuntimeBuildId(manifest.artifacts, manifest.source) !== verifiedBuildId || !overlayHash || !helperHash
        || !hashPattern.test(overlayHash) || !hashPattern.test(helperHash)) throw new Error("runtime-manifest-mismatch");
      const [overlayActual, helperActual] = await Promise.all([fileHash(image), fileHash(helper)]);
      if (overlayActual !== overlayHash || helperActual !== helperHash) throw new Error("runtime-artifact-mismatch");
      const latestText = await readFile(desktopPillHeartbeatPath(root), "utf8");
      const sampledAt = Date.now();
      const latest = desktopPillReadiness(latestText, sampledAt);
      const latestIdentity = JSON.parse(latestText) as {
        buildId?: string; processGeneration?: string; lastSuspendGap?: { observedAt?: unknown; durationMs?: unknown };
      } | null;
      if (latest.pid !== pid || stalePulse(latest) !== reason
        || latestIdentity?.processGeneration !== generation || latestIdentity?.buildId !== verifiedBuildId) {
        // Do not leave a generation permanently ineligible if it recovered
        // while the artifact check was in flight.
        processAttempted = "";
        throw new Error("pulse-recovered-or-replaced");
      }
      const gap = latestIdentity.lastSuspendGap;
      if (gap && typeof gap.observedAt === "number" && Number.isSafeInteger(gap.observedAt)
        && gap.observedAt > 0 && gap.observedAt <= sampledAt + 2_000
        && typeof gap.durationMs === "number" && Number.isSafeInteger(gap.durationMs) && gap.durationMs >= 1_000) {
        lastSuspendGap = { observedAt: gap.observedAt, durationMs: gap.durationMs };
      }
      await mkdir(directory, { recursive: true, mode: 0o700 });
      if (!(await lstat(directory)).isDirectory()) throw new Error("dump-directory-unavailable");
      const records = (await readdir(directory, { withFileTypes: true })).filter(entry => entry.isFile()).map(entry => entry.name);
      for (const name of records) {
        if (!name.endsWith(".partial") || !dumpName.test(name.slice(0, -8))) continue;
        const path = join(directory, name);
        if (Date.now() - (await stat(path)).mtimeMs >= COOLDOWN_MS) await unlink(path);
      }
      const dumps = records.filter(name => dumpName.test(name)).sort();
      if (dumps.some(name => name.endsWith(`-${verifiedBuildId}-${pid}-${generation}.dmp`))) {
        await recoverIfStillStalled(pid, generation, reason, overlayHash);
        return;
      }
      for (const name of dumps.slice(0, Math.max(0, dumps.length - MAX_DUMPS + 1))) {
        await unlink(join(directory, name));
        await unlink(join(directory, name.replace(/\.dmp$/i, ".incident.json"))).catch(() => {});
      }
      const name = `overlay-${Date.now()}-${verifiedBuildId}-${pid}-${generation}.dmp`;
      partial = join(directory, `${name}.partial`);
      await new Promise<void>((done, reject) => {
        execFile(helper, ["--capture-overlay-dump", String(pid), generation, image, partial!], {
          windowsHide: true, timeout: 12_000, maxBuffer: 1024,
        }, (error) => error ? reject(new Error("external-capture-failed")) : done());
      });
      const { size } = await stat(partial);
      if (size < 32 || size > MAX_DUMP_BYTES) throw new Error("invalid-dump-size");
      await rename(partial, join(directory, name));
      partial = undefined;
      process.stderr.write(`[overlay-hang] ${JSON.stringify({ pid, generation, buildId: verifiedBuildId, reason, lastSuspendGap, outcome: "captured", name, size })}\n`);
      await writeIncidentSidecar({ root, dumpPath: join(directory, name), pid, generation, reason, buildId: verifiedBuildId, manifest, heartbeatText: latestText, readiness: latest, lastSuspendGap })
        .catch(() => process.stderr.write(`[overlay-hang] ${JSON.stringify({ pid, generation, buildId: verifiedBuildId, reason, outcome: "incident-sidecar-unavailable" })}\n`));
      await recoverIfStillStalled(pid, generation, reason, overlayHash);
    } catch (error) {
      if (partial) await unlink(partial).catch(() => {});
      const outcome = error instanceof Error && /^[a-z-]{1,40}$/.test(error.message) ? error.message : "capture-unavailable";
      process.stderr.write(`[overlay-hang] ${JSON.stringify({ pid, generation, buildId: verifiedBuildId, reason, lastSuspendGap, outcome })}\n`);
    }
  }

  return (text: string | null, now = Date.now()): void => {
    const readiness = desktopPillReadiness(text, now);
    const reason = stalePulse(readiness);
    const pid = readiness.pid;
    if (!text || !reason || !pid || pid > 0xffff_ffff) { previous = ""; processAttempted = ""; return; }
    let beat: { buildId?: string; processGeneration?: string };
    try { beat = JSON.parse(text); } catch { previous = ""; processAttempted = ""; return; }
    const generation = beat.processGeneration;
    if (beat.buildId !== verifiedBuildId || typeof generation !== "string" || !/^[a-f0-9]{16}$/.test(generation)
      || /^0+$/.test(generation)) { previous = ""; processAttempted = ""; return; }
    const processKey = `${pid}:${generation}`;
    const sample = `${processKey}:${reason}`;
    const confirmed = sample === previous;
    previous = sample;
    if (!confirmed || capturing || processAttempted === sample) return;
    processAttempted = sample;
    capturing = true;
    void capture(pid, generation, reason).finally(() => { capturing = false; });
  };
}
