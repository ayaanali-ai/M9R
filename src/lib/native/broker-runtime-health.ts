import { monitorEventLoopDelay } from "node:perf_hooks";
import { desktopPillReadiness } from "./desktop-pill-presence";

/**
 * Piggyback on the 2 s presence poll. Keep one aggregate and emit on a state change or every 30 s.
 * `maxTimerDelayMs` (the caller's own setInterval lateness) is a crude single-timer proxy for event-loop
 * lag -- B4's exit gate ("event-loop lag p99 < 25 ms") needs a real percentile histogram, not one timer's
 * worst case, so this also runs a standing `monitorEventLoopDelay` histogram across the whole process
 * lifetime and reports+resets its percentiles on the same cadence as every other per-window stat here.
 */
export function createBrokerHealthSampler(emit: (sample: Record<string, unknown>) => void) {
  let previousTick = performance.now();
  let previousReport = previousTick;
  let previousCpu = process.cpuUsage();
  let maxPollGapMs = 0;
  let maxTimerDelayMs = 0;
  let previousState = "";
  let lastPid: number | undefined;
  const eventLoopDelay = monitorEventLoopDelay({ resolution: 10 });
  eventLoopDelay.enable();
  return (text: string | null, timerDelayMs = 0): void => {
    try {
      const now = Date.now();
      const tick = performance.now();
      maxPollGapMs = Math.max(maxPollGapMs, tick - previousTick);
      previousTick = tick;
      maxTimerDelayMs = Math.max(maxTimerDelayMs, timerDelayMs);
      const { pid, heartbeat, uiPulse, rendererPulse, framePulse, window, visible } = desktopPillReadiness(text, now);
      if (pid !== undefined) lastPid = pid;
      let processState: "unknown" | "present" | "absent" = "unknown";
      if (lastPid !== undefined) {
        try { process.kill(lastPid, 0); processState = "present"; }
        catch (error) { if (["ESRCH", "ENOENT"].includes((error as NodeJS.ErrnoException).code ?? "")) processState = "absent"; }
      }
      const state = `${lastPid}:${processState}:${heartbeat}:${uiPulse}:${rendererPulse}:${framePulse}:${window}:${visible}`;
      const elapsedMs = tick - previousReport;
      if (state === previousState && elapsedMs < 30_000 && maxPollGapMs < 3_000 && maxTimerDelayMs < 1_000) return;
      const cpu = process.cpuUsage();
      // NaN when the histogram has zero samples in this window (process just started); never emit NaN.
      const percentile = (p: number) => { const value = eventLoopDelay.percentile(p) / 1e6; return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0; };
      let handleCount: number | undefined;
      try { handleCount = process.getActiveResourcesInfo().length; } catch { handleCount = undefined; }
      emit({ at: new Date(now).toISOString(), brokerPid: process.pid, elapsedMs: Math.round(elapsedMs),
        brokerCpuMs: Math.round((cpu.user - previousCpu.user + cpu.system - previousCpu.system) / 1000),
        brokerRssBytes: process.memoryUsage.rss(), brokerHandleCount: handleCount,
        maxPollGapMs: Math.round(maxPollGapMs), maxTimerDelayMs: Math.round(maxTimerDelayMs),
        eventLoopDelayMs: { p50: percentile(50), p95: percentile(95), p99: percentile(99), max: percentile(100) },
        overlayPid: lastPid, overlayProcess: processState,
        heartbeat, uiPulse, rendererPulse, framePulse, overlayWindow: window, pillVisible: visible });
      previousState = state;
      previousReport = tick;
      previousCpu = cpu;
      maxPollGapMs = 0;
      maxTimerDelayMs = 0;
      eventLoopDelay.reset();
    } catch { /* Health diagnostics cannot affect the runtime. */ }
  };
}
