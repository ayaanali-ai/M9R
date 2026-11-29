import { DESKTOP_PILL_MAX_AGE_MS } from "./desktop-pill-presence";

function overlayBeat(text: string | null): { pid?: number; at?: number; uiAt?: number } {
  if (!text) return {};
  try {
    const beat = JSON.parse(text) as { pid?: unknown; at?: unknown; uiAt?: unknown };
    return {
      pid: typeof beat.pid === "number" && Number.isSafeInteger(beat.pid) && beat.pid > 0 ? beat.pid : undefined,
      at: typeof beat.at === "number" && Number.isFinite(beat.at) ? beat.at : undefined,
      uiAt: typeof beat.uiAt === "number" && Number.isFinite(beat.uiAt) ? beat.uiAt : undefined,
    };
  } catch { return {}; }
}

function isFresh(timestamp: number | undefined, now: number): boolean {
  return timestamp !== undefined && now - timestamp >= -2_000 && now - timestamp <= DESKTOP_PILL_MAX_AGE_MS;
}

/** Piggyback on the 2 s presence poll. Keep one aggregate and emit on a state change or every 30 s. */
export function createBrokerHealthSampler(emit: (sample: Record<string, unknown>) => void) {
  let previousTick = performance.now();
  let previousReport = previousTick;
  let previousCpu = process.cpuUsage();
  let maxPollGapMs = 0;
  let maxTimerDelayMs = 0;
  let previousState = "";
  let lastPid: number | undefined;
  return (text: string | null, timerDelayMs = 0): void => {
    try {
      const now = Date.now();
      const tick = performance.now();
      maxPollGapMs = Math.max(maxPollGapMs, tick - previousTick);
      previousTick = tick;
      maxTimerDelayMs = Math.max(maxTimerDelayMs, timerDelayMs);
      const beat = overlayBeat(text);
      if (beat.pid !== undefined) lastPid = beat.pid;
      let processState: "unknown" | "present" | "absent" = "unknown";
      if (lastPid !== undefined) {
        try { process.kill(lastPid, 0); processState = "present"; }
        catch (error) { if (["ESRCH", "ENOENT"].includes((error as NodeJS.ErrnoException).code ?? "")) processState = "absent"; }
      }
      const heartbeat = beat.at === undefined ? "missing" : isFresh(beat.at, now) ? "fresh" : "stale";
      const uiPulse = beat.uiAt === undefined ? "missing" : isFresh(beat.uiAt, now) ? "fresh" : "stale";
      const state = `${lastPid}:${processState}:${heartbeat}:${uiPulse}`;
      const elapsedMs = tick - previousReport;
      if (state === previousState && elapsedMs < 30_000 && maxPollGapMs < 3_000 && maxTimerDelayMs < 1_000) return;
      const cpu = process.cpuUsage();
      emit({ at: new Date(now).toISOString(), brokerPid: process.pid, elapsedMs: Math.round(elapsedMs),
        brokerCpuMs: Math.round((cpu.user - previousCpu.user + cpu.system - previousCpu.system) / 1000),
        brokerRssBytes: process.memoryUsage.rss(), maxPollGapMs: Math.round(maxPollGapMs),
        maxTimerDelayMs: Math.round(maxTimerDelayMs), overlayPid: lastPid, overlayProcess: processState, heartbeat, uiPulse });
      previousState = state;
      previousReport = tick;
      previousCpu = cpu;
      maxPollGapMs = 0;
      maxTimerDelayMs = 0;
    } catch { /* Health diagnostics cannot affect the runtime. */ }
  };
}
