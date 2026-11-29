import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readFile, readdir, rename, stat, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { desktopPillHeartbeatPath, desktopPillReadiness } from "./desktop-pill-presence";
import { calculateRuntimeBuildId, type RuntimeSourceProvenance } from "./runtime-build-identity";

const MAX_DUMP_BYTES = 16 * 1024 * 1024;
const MAX_DUMPS = 3;
const COOLDOWN_MS = 10 * 60_000;
const dumpName = /^overlay-\d{13}-[a-f0-9]{64}-\d{1,10}-[a-f0-9]{16}\.dmp$/;
const hashPattern = /^[a-f0-9]{64}$/;

async function fileHash(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const block of createReadStream(path)) hash.update(block);
  return hash.digest("hex");
}

function stalePulse(readiness: ReturnType<typeof desktopPillReadiness>): string | undefined {
  if (readiness.heartbeat !== "fresh") return undefined;
  if (readiness.uiPulse === "stale") return "main-thread-stale";
  if (readiness.window !== "visible") return undefined;
  if (readiness.rendererPulse === "stale") return "renderer-stale";
  return readiness.framePulse === "stale" ? "renderer-frame-stale" : undefined;
}

/** Capture diagnostics only. The broker and overlay remain responsible for their own lifecycles. */
export function createOverlayHangCapture(root: string, verifiedBuildId?: string) {
  let previous = "";
  let processAttempted = "";
  let lastAttempt = -Infinity;
  let capturing = false;
  if (process.platform !== "win32" || !verifiedBuildId || !hashPattern.test(verifiedBuildId)) return () => {};
  const bin = resolve(root, "bin");
  const image = join(bin, "m9r-overlay.exe");
  const helper = join(bin, "m9r-native-input-host.exe");
  const directory = resolve(root, "overlay-dumps");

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
      if (dumps.some(name => name.endsWith(`-${verifiedBuildId}-${pid}-${generation}.dmp`))) return;
      for (const name of dumps.slice(0, Math.max(0, dumps.length - MAX_DUMPS + 1))) await unlink(join(directory, name));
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
    if (!text || !reason || !pid || pid > 0xffff_ffff) { previous = ""; return; }
    let beat: { buildId?: string; processGeneration?: string };
    try { beat = JSON.parse(text); } catch { previous = ""; return; }
    const generation = beat.processGeneration;
    if (beat.buildId !== verifiedBuildId || typeof generation !== "string" || !/^[a-f0-9]{16}$/.test(generation)
      || /^0+$/.test(generation)) { previous = ""; return; }
    const processKey = `${pid}:${generation}`;
    const sample = `${processKey}:${reason}`;
    const confirmed = sample === previous;
    previous = sample;
    if (!confirmed || capturing || processAttempted === processKey || performance.now() - lastAttempt < COOLDOWN_MS) return;
    processAttempted = processKey;
    lastAttempt = performance.now();
    capturing = true;
    void capture(pid, generation, reason).finally(() => { capturing = false; });
  };
}
