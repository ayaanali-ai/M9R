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
export type Cue = { id: string; agent: string; to?: string; text?: string; rect?: z.infer<typeof rect>; expiresAt: number };

export function workspaceAnnotations(now: () => number, changed: () => void, redact: (s: string) => string) {
  let items: Cue[] = [];
  const current = () => items.filter(item => item.expiresAt > now());
  const handle = (id: string) => id.replace(/^agent-/, "");
  return {
    current,
    annotate(agent: string, annotation: Annotation) {
      items = current().filter(item => item.to || item.agent !== agent);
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
