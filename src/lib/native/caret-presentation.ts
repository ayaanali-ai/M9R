import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cursorInterval } from "../typing-speed";

export async function caretInterval(env: Record<string, string | undefined>): Promise<number> {
  try {
    if (env.APPDATA) {
      const { cursor_speed } = JSON.parse(await readFile(join(env.APPDATA, "ai.m9r.overlay", "window.json"), "utf8"));
      return cursorInterval(cursor_speed);
    }
  } catch { /* First run or settings currently being saved. */ }
  return cursorInterval("normal");
}

// A slow accessibility provider must never accumulate probes behind a burst of keys.
export async function followCaret<T>(input: Promise<T>, read: () => Promise<{ x: number; y: number } | undefined>,
  present: (point: { x: number; y: number }) => Promise<unknown>, active: () => boolean,
  env: Record<string,string|undefined> = process.env): Promise<T> {
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let interval = cursorInterval("normal");
  const sample = async (final: boolean) => {
    if (!active()) return;
    const point = await read().catch(() => undefined);
    if (active() && (final || !done) && point) await present(point);
    if (!final && !done && active()) timer = setTimeout(tick, interval);
  };
  const tick = () => { void sample(false).catch(() => undefined); };
  void caretInterval(env).then(ms => {
    interval = ms;
    if (!done && active()) timer = setTimeout(tick, interval);
  }).catch(() => undefined);
  try {
    const result = await input;
    void sample(true).catch(() => undefined);
    return result;
  } finally { done = true; clearTimeout(timer); }
}
