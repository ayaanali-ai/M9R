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

function stroke(c: Cue, scale: number) {
  const points = c.points!.map(p => [p.x / scale, p.y / scale]);
  const x = Math.min(...points.map(p => p[0])), y = Math.min(...points.map(p => p[1]));
  const box = document.createElement("div");
  box.className = "stroke";
  box.style.stroke = c.color ?? "";
  if (c.strokeWidth) box.style.strokeWidth = String(c.strokeWidth / scale);
  Object.assign(box.style, { left: x + "px", top: y + "px",
    width: Math.max(1, ...points.map(p => p[0] - x)) + "px",
    height: Math.max(1, ...points.map(p => p[1] - y)) + "px" });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.style.cssText = "width:100%;height:100%;overflow:visible";
  const path = document.createElementNS(svg.namespaceURI, "path");
  let d = "M" + points.map(([a,b]) => [a-x,b-y].join(" ")).join(" L");
  if (c.shape === "arrow") {
    const [[a,b],[u,v]] = points;
    const angle = Math.atan2(b-v,a-u);
    for (const t of [angle-.48, angle+.48]) d += ` M${u-x} ${v-y} l${14*Math.cos(t)} ${14*Math.sin(t)}`;
  }
  path.setAttribute("d", d);
  svg.append(path);
  box.append(svg);
  return box;
}

export async function startAnnotations() {
  const layer = document.createElement("div");
  document.body.append(layer);
  let cues: Cue[] = [], signature = "", timer = 0;
  const dismissed = new Set<string>();
  const writers = new Map<string, ReturnType<typeof createCueWriter>>();
  let frame = 0;
  const clamp = (n: number, max: number) => Math.max(10, Math.min(n, max - 10));
  const moved = new Map<string, [number, number]>();
  let dragging: { id: string; dx: number; dy: number } | undefined;
  function mount(box: HTMLElement, id: string) {
    if (!box.isConnected) layer.append(box);
    box.dataset.item = id;
    const pos = moved.get(id);
    if (pos) Object.assign(box.style, { left: clamp(pos[0], innerWidth-box.offsetWidth)+"px", top: clamp(pos[1], innerHeight-box.offsetHeight)+"px" });
    const grip = document.createElement("span");
    grip.className = "grip";
    grip.textContent = "⠿ Hold Shift to move";
    if (box.offsetTop < 22) grip.style.top = "0";
    box.append(grip);
  }
  function draw() {
    const now = Date.now();
    cues = cues.filter(c => c.expiresAt > now);
    for (const id of dismissed) if (!cues.some(c => c.id === id)) dismissed.delete(id);
    const visible = cues.filter(c => !dismissed.has(c.id));
    if (dragging && !visible.some(c => c.id === dragging?.id)) dragging = undefined;
    for (const id of moved.keys()) if (!visible.some(c => c.id === id)) moved.delete(id);
    const key = JSON.stringify(visible) + "/" + [innerWidth, innerHeight, devicePixelRatio];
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
      if (c.points) { mount(stroke(c, scale), c.id); continue; }
      const x = r ? r.x / scale : c.x === undefined ? innerWidth / 2 : c.x / scale;
      const y = r ? r.y / scale : c.y === undefined ? innerHeight * .32 : c.y / scale;
      const bottom = r ? y + r.height / scale : y;
      if (r) {
        const ring = document.createElement("div");
        if (c.color) ring.style.setProperty("--ink", c.color);
        if (c.strokeWidth) ring.style.outlineWidth = c.strokeWidth / scale + "px";
        ring.className = "target-ring " + (c.shape ?? "");
        Object.assign(ring.style, { left: x + "px", top: y + "px", width: r.width / scale + "px", height: r.height / scale + "px" });
        if (c.text) layer.append(ring); else mount(ring, c.id);
      }
      if (!c.text) continue;
      const bubble = document.createElement("div");
      bubble.className = c.to ? "cue whisper" : "cue";
      if (c.color) bubble.style.color = c.color;
      if (c.fontSize) bubble.style.fontSize = c.fontSize / scale + "px";
      const fonts = new Map(Object.entries({ sans: "Segoe UI", mono: "Consolas, monospace", monospace: "Consolas, monospace", serif: "Georgia, serif", display: "Bahnschrift, sans-serif" }));
      if (c.fontFamily) bubble.style.fontFamily = fonts.get(c.fontFamily) ?? JSON.stringify(c.fontFamily);
      const logo = document.createElement("img");
      const name = c.agent.toLowerCase().replace(/^agent-/, "").replace("open-code", "opencode").replace(/-code$/, "");
      logo.src = logos.get(name) ?? agent;
      logo.alt = c.agent;
      logo.className = name === "gemini" ? "color" : "mono";
      const el = document.createElement("span");
      el.className = "cue-line";
      const text = c.to ? c.agent + " → " + c.to + " · " + c.text : c.text;
      // Reserve the final size before the first paint so typing never moves the anchor.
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
      el.textContent = createCueWriter(text, "normal", now, c.expiresAt)(now);
      el.classList.add("typing");
      const left = clamp(r || c.x !== undefined ? x : x - w / 2, innerWidth - w);
      const preferred = clamp(r ? (y > h + 22 ? y - h - 12 : bottom + 12) : y, innerHeight - h);
      const top = [preferred, ...placed.flatMap(p => [p.bottom + 7, p.top - h - 7])]
        .find(t => t >= 10 && t+h <= innerHeight-10 && placed.every(p =>
          left >= p.right || left+w <= p.left || t >= p.bottom+6 || t+h+6 <= p.top)) ?? preferred;
      Object.assign(bubble.style, { left: left + "px", top: top + "px" });
      mount(bubble, c.id);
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
  await listen<[number, number, boolean]>("annotation-pointer", ({ payload: [px, py, shift] }) => {
    const x = px / devicePixelRatio, y = py / devicePixelRatio;
    if (!shift) dragging = undefined;
    for (const box of layer.querySelectorAll<HTMLElement>("[data-item]")) {
      const id = box.dataset.item!, b = box.getBoundingClientRect();
      const near = x >= b.left-8 && x <= Math.max(b.right,b.left+118) && y >= b.top-24 && y <= b.bottom+22;
      box.classList.toggle("near", near);
      const g = box.querySelector(".grip")!.getBoundingClientRect();
      if (!dragging && shift && x >= g.left && x <= g.right && y >= g.top && y <= g.bottom)
        dragging = { id, dx: x-b.left, dy: y-b.top };
      if (dragging?.id === id) {
        const a = clamp(x-dragging.dx,innerWidth-b.width), t = clamp(y-dragging.dy,innerHeight-b.height);
        moved.set(id,[a,t]);
        Object.assign(box.style, { left: a+"px", top: t+"px" });
      }
    }
    if (shift) return;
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
