import { z } from "zod";
import type { A2AMessage } from "./multiplayer-contract";

const pixel = z.number().int().min(-65536).max(65536);
const rect = z.object({ x: pixel, y: pixel, width: pixel.positive(), height: pixel.positive() }).strict();
export const annotationSchema = z.union([
  z.object({ clear: z.literal(true) }).strict(),
  z.object({ text: z.string().trim().min(1).max(120).optional(), rect: rect.optional() })
    .strict().refine(a => a.text || a.rect),
]);
export type Annotation = z.infer<typeof annotationSchema>;
const point = z.object({ x: pixel, y: pixel }).strict();
export const spatialFields = {
  action: z.enum(["type", "draw", "clear"]),
  id: z.string().regex(/^[\w.:-]{1,64}$/).default("main").describe("Agent-local key. Reuse to replace or clear an item."),
  text: z.string().trim().min(1).max(240).optional(),
  x: pixel.optional(), y: pixel.optional(), width: pixel.positive().optional(), height: pixel.positive().optional(),
  shape: z.enum(["circle", "rect", "highlight", "arrow", "freehand"]).optional(),
  points: z.array(point).min(2).max(256).optional(),
};
export const spatialSchema = z.object(spatialFields).strict().refine(v => {
  if (v.action === "clear") return true;
  if (v.action === "type") return !!v.text && (v.x === undefined) === (v.y === undefined);
  if (v.shape === "arrow") return v.points?.length === 2;
  if (v.shape === "freehand") return !!v.points;
  return !!v.shape && !!v.width && !!v.height && v.x !== undefined && v.y !== undefined;
}, "Supply text, a bounding rectangle, or points appropriate to the action.");
export type Spatial = z.infer<typeof spatialSchema>;
export type Cue = Partial<Pick<Spatial, "shape" | "points" | "x" | "y">> & { spatialId?: string; id: string; agent: string; to?: string; text?: string; rect?: z.infer<typeof rect>; expiresAt: number };

export function workspaceAnnotations(now: () => number, changed: (immediate?: boolean) => void, redact: (s: string) => string) {
  let items: Cue[] = [];
  const current = () => items.filter(item => item.expiresAt > now());
  const handle = (id: string) => id.replace(/^agent-/, "");
  return {
    current,
    spatial(agent: string, v: Spatial) {
      const next = current().filter(c => c.agent !== agent || c.spatialId !== v.id);
      if (v.action !== "clear") {
        if (next.filter(c => c.agent === agent && c.spatialId).length >= 16) return false;
        // Stable replacement key is (agent, spatialId). Each revision gets its own animation lifetime.
        const cue: Cue = { agent, spatialId: v.id, id: crypto.randomUUID(), expiresAt: now() + 30000 };
        if (v.action === "type") Object.assign(cue, { x: v.x, y: v.y, text: redact(v.text!).replace(/[\p{Cc}]/gu, " ") });
        else {
          cue.shape = v.shape;
          if (v.shape === "arrow" || v.shape === "freehand") cue.points = v.points;
          else cue.rect = { x: v.x!, y: v.y!, width: v.width!, height: v.height! };
        }
        next.push(cue);
      }
      items = next;
      changed(true);
      return true;
    },
    annotate(agent: string, annotation: Annotation) {
      items = current().filter(item => item.spatialId || item.to || item.agent !== agent);
      if (!("clear" in annotation)) {
        const text = annotation.text && redact(annotation.text).replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 120);
        items.push({ id: crypto.randomUUID(), agent, text, rect: annotation.rect, expiresAt: now() + 9000 });
      }
      changed();
    },
    whisper(message: A2AMessage) {
      if (message.recipient.kind !== "agent") return;
      const agent = handle(message.agentId), to = handle(message.recipient.agentId);
      items = current().filter(item => item.agent !== agent || !item.to);
      items.push({ id: crypto.randomUUID(), agent, to, text: message.kind, expiresAt: now() + 3000 });
      changed();
    },
  };
}
