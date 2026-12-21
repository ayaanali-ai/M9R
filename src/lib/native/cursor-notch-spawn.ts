import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Where agent cursors come out of the notch, in physical screen pixels, from the pill's own heartbeat. */
export interface NotchEdge { x: number; y: number; width: number; scale: number }

/** A marker and its name tag are under 100 logical pixels wide, so this spacing keeps neighbours apart on a compact notch. */
const SLOT_SPACING = 100;
/** First the centre, then one either side, then halfway between; later agents reuse the pattern. */
const SLOT_ORDER = [0, 1, -1, 0.5, -0.5] as const;

/** A cursor leaving the notch, for the pill's matching glow. `offset` is logical pixels right of the notch's centre. */
export interface CursorEmergence { agent: string; color: readonly [number, number, number]; offset: number; tag?: string }

export function notchPulse(command:string,ok:boolean,emit?:(e:CursorEmergence)=>void) {
  const label:Record<string,string>={
    "skip ad":"SKIP AD",skip_ad:"SKIP AD",theater_mode:"THEATER",play_pause:"PLAY / PAUSE",mute_toggle:"MUTE",
    play:"PLAY",pause:"PAUSE",mute:"MUTED",unmute:"UNMUTED",nav_back:"BACK","go back":"BACK",nav_forward:"FORWARD",
    tab_close:"TAB CLOSE","close tab":"TAB CLOSE",tab_refresh:"REFRESH",steer:"STEER",
  };
  const tag=label[command];
  if(!tag || !emit)return;
  try{emit({agent:"you",offset:0,color:ok?[121,234,199]:[255,186,112],
    tag:ok?tag:tag==="SKIP AD"?"NO SKIP":"UNAVAILABLE"});}catch{/* Feedback cannot change delivery. */}
}

/** The bottom edge of a visible, recently reporting pill; undefined means the first real action places the cursor instead. */
export function readNotchEdge(root: string, now = Date.now()): NotchEdge | undefined {
  try {
    const beat = JSON.parse(readFileSync(join(root, "pill-desktop.json"), "utf8"));
    const point = beat.cursorOrigin;
    if (beat.visible !== true || !Number.isFinite(beat.at) || Math.abs(now - beat.at) > 6000
      || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return undefined;
    const positive = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
    const scale = positive(point.scale, 1);
    return { x: point.x, y: point.y, scale, width: positive(point.width, 184 * scale) };
  } catch { return undefined; }
}

/** The lowest slot no visible agent holds, so a cursor that retracts frees its place. */
export function freeSpawnSlot(taken: Iterable<number>): number {
  const used = new Set(taken);
  let slot = 0;
  while (used.has(slot)) slot += 1;
  return slot;
}

export function spawnPoint(edge: NotchEdge, slot: number): { x: number; y: number; offset: number } {
  const lane = SLOT_ORDER[slot % SLOT_ORDER.length]!;
  // Stay inside the rounded bottom corners, however narrow the notch is.
  const reach = Math.min(SLOT_SPACING, Math.max(0, edge.width / edge.scale / 2 - 8));
  const offset = Math.round(lane * reach);
  return { x: Math.round(edge.x + offset * edge.scale), y: edge.y, offset };
}
