import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Cue } from "../../src/lib/native/workspace-annotations";
import { createCueWriter } from "./cue-writer";
import claude from "./assets/providers/claude.svg";
import codex from "./assets/providers/codex.svg";
import opencode from "./assets/providers/opencode.svg";
import agent from "./assets/providers/agent.svg";
// LobeHub icons-static-svg, Gemini Color and Hermes Agent.
import gemini from "./assets/providers/gemini-color.svg";
import hermes from "./assets/providers/hermesagent.svg";

const logos = new Map(Object.entries({ claude, codex, opencode, gemini, hermes }));

export async function startAnnotations() {
  const layer = document.createElement("div");
  document.body.append(layer);
  let cues: Cue[] = [], signature = "", timer = 0;
  const dismissed = new Set<string>();
  const writers = new Map<string, ReturnType<typeof createCueWriter>>();
  let frame = 0;
  const clamp = (n: number, max: number) => Math.max(10, Math.min(n, max - 10));
  function draw() {
    const now = Date.now();
    cues = cues.filter(c => c.expiresAt > now);
    for (const id of dismissed) if (!cues.some(c => c.id === id)) dismissed.delete(id);
    const visible = cues.filter(c => !dismissed.has(c.id));
    const key = visible.map(c => c.id).join(",") + "/" + [innerWidth, innerHeight, devicePixelRatio];
    if (signature === key) return;
    signature = key;
    cancelAnimationFrame(frame);
    for (const id of writers.keys()) if (!visible.some(c => c.id === id)) writers.delete(id);
    const lines: { id: string; el: HTMLElement; text: string; expiresAt: number }[] = [];
    clearTimeout(timer);
    layer.replaceChildren();
    void invoke("set_annotation_layer", { active: !!visible.length }).catch(() => { signature = ""; });
    if (!visible.length) return;
    timer = window.setTimeout(draw, Math.min(...visible.map(c => c.expiresAt)) - now + 1);
    const scale = devicePixelRatio;
    const placed: DOMRect[] = [];
    for (const c of visible) {
      const r = c.rect;
      const x = r ? r.x / scale : innerWidth / 2;
      const y = r ? r.y / scale : innerHeight - 60;
      const bottom = r ? y + r.height / scale : y;
      if (r) {
        const ring = document.createElement("div");
        ring.className = "target-ring";
        Object.assign(ring.style, { left: x + "px", top: y + "px", width: r.width / scale + "px", height: r.height / scale + "px" });
        layer.append(ring);
      }
      if (!c.text) continue;
      const bubble = document.createElement("div");
      bubble.className = c.to ? "cue whisper" : "cue";
      const logo = document.createElement("img");
      const name = c.agent.toLowerCase().replace(/^agent-/, "").replace("open-code", "opencode").replace(/-code$/, "");
      logo.src = logos.get(name) ?? agent;
      logo.alt = c.agent;
      logo.className = name === "gemini" ? "color" : "mono";
      const el = document.createElement("span");
      el.className = "cue-line";
      const text = c.to ? c.agent + " → " + c.to + " · " + c.text : c.text;
      // Measure once, hidden, so new characters never move the anchor or dismiss target.
      el.style.visibility = "hidden";
      el.textContent = text;
      lines.push({ id: c.id, el, text, expiresAt: c.expiresAt });
      bubble.append(logo, el);
      if (!c.to) {
        const badge = document.createElement("span");
        badge.textContent = "Hover ×";
        badge.dataset.dismiss = c.id;
        bubble.append(badge);
      }
      layer.append(bubble);
      const w = bubble.offsetWidth, h = bubble.offsetHeight;
      bubble.style.width = w + "px";
      bubble.style.minHeight = h + "px";
      el.textContent = "";
      const left = clamp(r ? x : x - w / 2, innerWidth - w);
      let top = y - h - 12;
      if (top < 10) top = bottom + h + 20 < innerHeight ? bottom + 12 : y + 14;
      top = clamp(top, innerHeight - h);
      for (const p of placed.slice().sort((a,b) => b.top - a.top)) {
        if (left < p.right && left + w > p.left && top < p.bottom + 6 && top + h + 6 > p.top)
          top = p.top > h + 16 ? p.top - h - 6 : p.bottom + 6;
      }
      Object.assign(bubble.style, { left: left + "px", top: top + "px" });
      placed.push(bubble.getBoundingClientRect());
    }
    function type() {
      let pending = false;
      const at = Date.now();
      for (const line of lines) {
        const write = writers.get(line.id);
        if (!write) continue;
        const next = write(at);
        if (line.el.textContent !== next) line.el.textContent = next;
        line.el.style.visibility = "visible";
        line.el.classList.toggle("typing", next !== line.text);
        pending ||= next !== line.text;
      }
      if (pending) frame = requestAnimationFrame(type);
    }
    type();
    if (lines.some(line => !writers.has(line.id))) {
      void invoke<{ cursorSpeed?: string }>("load_settings").catch(() => ({ cursorSpeed: "normal" })).then(settings => {
        if (signature !== key || !lines[0]?.el.isConnected) return;
        for (const line of lines) if (!writers.has(line.id))
          writers.set(line.id, createCueWriter(line.text, settings.cursorSpeed, Date.now(), line.expiresAt));
        cancelAnimationFrame(frame);
        type();
      });
    }
  }
  await listen<[number, number]>("annotation-pointer", ({ payload }) => {
    const [x, y] = payload.map(n => n / devicePixelRatio);
    for (const badge of layer.querySelectorAll<HTMLElement>("[data-dismiss]")) {
      const b = badge.getBoundingClientRect();
      const over = x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
      if (!over) delete badge.dataset.since;
      else {
        badge.dataset.since ??= String(performance.now());
        if (performance.now() - Number(badge.dataset.since) >= 450) {
          dismissed.add(badge.dataset.dismiss!);
          draw();
          break;
        }
      }
    }
  });
  await listen<string>("pill-state", ({ payload }) => {
    cues = JSON.parse(payload).annotations ?? [];
    draw();
  });
  await listen("pill-state-disconnected", () => { cues = []; draw(); });
  window.addEventListener("resize", draw);
}
