import { desktopPillReadiness } from "./desktop-pill-presence";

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
      emit({ at: new Date(now).toISOString(), brokerPid: process.pid, elapsedMs: Math.round(elapsedMs),
        brokerCpuMs: Math.round((cpu.user - previousCpu.user + cpu.system - previousCpu.system) / 1000),
        brokerRssBytes: process.memoryUsage.rss(), maxPollGapMs: Math.round(maxPollGapMs),
        maxTimerDelayMs: Math.round(maxTimerDelayMs), overlayPid: lastPid, overlayProcess: processState,
        heartbeat, uiPulse, rendererPulse, framePulse, overlayWindow: window, pillVisible: visible });
      previousState = state;
      previousReport = tick;
      previousCpu = cpu;
      maxPollGapMs = 0;
      maxTimerDelayMs = 0;
    } catch { /* Health diagnostics cannot affect the runtime. */ }
  };
}
