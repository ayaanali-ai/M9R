import { z } from "zod";

const sessionId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/).describe("Shared lowercase render name. Collaborators use the same sessionId and different slots.");
export const renderFields = {
  sessionId, slot: z.enum(["scene","shader","timeline"]),
  code: z.string().max(40000).describe("Replace only this slot. Empty restores its default."),
  prompt: z.string().max(500).optional(), mode: z.enum(["reel","interactive"]).optional(),
  duration: z.number().min(1).max(60).optional(), bpm: z.number().min(1).max(400).optional(),
  seed: z.number().int().optional(), assets: z.array(z.string().regex(/^[\w-]{1,80}\.(png|jpe?g|webp|mp3|wav)$/i)).max(8).optional(),
};
export const snapshotFields = { sessionId, times: z.array(z.number().min(0).max(60)).min(4).max(6) };
export const update = z.object(renderFields).strict();
export const shot = z.object(snapshotFields).strict();
export type RenderInput = z.infer<typeof update> | z.infer<typeof shot>;
export type Session = Omit<z.infer<typeof update>, "code"|"slot"> & {
  scene: string; shader: string; timeline: string; thumbnail: string; updated: number;
  authors: Record<string,string>;
};
export type Job = { session: Session; times?: number[]; export?: boolean };
