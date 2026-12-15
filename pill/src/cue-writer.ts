import { cursorInterval } from "../../src/lib/typing-speed";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function createCueWriter(text: string, speed: unknown, start: number, expiresAt: number) {
  const ends = Array.from(graphemes.segment(text), g => g.index + g.segment.length);
  // Leave a reading pause even for a long clarification at slow speed.
  const interval = Math.min(cursorInterval(speed), Math.max(1, (expiresAt - start - 700) / ends.length));
  return (now: number) => text.slice(0, ends[Math.max(0, Math.floor((now - start) / interval))] ?? text.length);
}
