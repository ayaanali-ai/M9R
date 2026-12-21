import type { PillSnapshot } from "../core/state";

/** One pass of light, matching `emerge` in style.css. */
export const EMERGE_MS = 600;

/** Lights the spot on the notch's bottom edge where an agent's cursor just came out, in that cursor's colour. */
export class EmergenceGlow {
  readonly el = document.createElement("div");
  private seen = new Set<string>();
  private halfWidth = 0;

  constructor() {
    this.el.id = "emergence-glow";
    this.el.setAttribute("aria-hidden", "true");
  }

  /** Follows the notch's bottom edge as it opens and closes. */
  place(width: number, height: number) {
    this.halfWidth = width / 2;
    this.el.style.top = `${height}px`;
  }

  /** The same event can arrive in several snapshots; each lights once. */
  show(events: PillSnapshot["emergences"], enabled: boolean) {
    const current = events ?? [];
    for (const event of current) {
      if (this.seen.has(event.id) || !enabled) continue;
      const spot = document.createElement("i");
      const reach = Math.max(0, this.halfWidth - 8);
      spot.style.left = `${Math.max(-reach, Math.min(reach, event.offset))}px`;
      spot.style.setProperty("--emerge", event.color);
      this.el.append(spot);
      setTimeout(() => spot.remove(), EMERGE_MS + 50);
      if (event.tag) {
        this.el.querySelector("span")?.remove();
        const tag = document.createElement("span");
        tag.textContent = event.tag;
        tag.style.setProperty("--emerge", event.color);
        this.el.append(tag);
        tag.addEventListener("animationend", () => tag.remove(), { once: true });
      }
    }
    this.seen = new Set(current.map((event) => event.id));
  }
}
