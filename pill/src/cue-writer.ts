import { cursorInterval } from "../../src/lib/typing-speed";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function createCueWriter(text: string, speed: unknown, start: number, expiresAt: number) {
  const ends = Array.from(graphemes.segment(text), g => g.index + g.segment.length);
  // Leave a reading pause even for a long clarification at slow speed.
  const pace = speed === "slow" || speed === "fast" ? cursorInterval(speed) : 30;
  const interval = Math.min(pace, Math.max(1, (expiresAt - start - 1800) / ends.length));
  const write = (now: number) => now < start ? "" : text.slice(0, ends[Math.floor((now - start) / interval)] ?? text.length);
  return Object.assign(write, { start, end: start + (ends.length - 1) * interval });
}
