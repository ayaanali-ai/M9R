import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Cue } from "../../src/lib/native/workspace-annotations";
import { arrivalMs, followStroke, handwriting, sketch, type StrokePoint } from "./handwriting";
import { createCueWriter } from "./cue-writer";
import { agentMark } from "./agent-mark";



// One outstanding owner-pipe call per animation. Collapse intermediate samples under backpressure.
function nativeTrack(id:string) {
  let busy = false, first = true, done = false;
  let last: {x:number;y:number;lift:boolean} | undefined;
  let pending: typeof last;
  async function flush() {
    busy = true;
    try {
      while (pending) {
        const point = pending;
        pending = undefined;
        try {
          const box = first ? document.querySelector<HTMLElement>('[data-item="'+CSS.escape(id)+'"]')?.getBoundingClientRect() : undefined;
          const bounds = box && [box.x,box.y,box.width,box.height].map(n=>Math.round(n*devicePixelRatio));
          await invoke("spatial_cursor", {id, x:point.x,y:point.y, start:first || point.lift, bounds});
          first = false;
        } catch { /* A retired cue or disconnected broker must not interrupt the drawing. */ }
      }
    } finally { busy = false; }
  }
  return (left:number, top:number, finished:boolean,lift=false) => {
    if (done) return;
    done = finished;
    const x = Math.round(left * devicePixelRatio), y = Math.round(top * devicePixelRatio);
    if (last?.x === x && last.y === y) return;
    last = pending = {x,y,lift:lift || !!pending?.lift};
    if (!busy) void flush().catch(()=>undefined);
  };
}

function reveal(svg: SVGSVGElement, path: SVGGeometryElement, c: Cue, report?: StrokePoint) {
  path.setAttribute("pathLength","1");
  path.setAttribute("stroke-dasharray","1 1");
  path.animate([{strokeDashoffset:"1"},{strokeDashoffset:"0"}], {
    duration:650, delay: (c.startedAt ?? Date.now())-Date.now(), fill:"both", easing:"ease-in-out"
  });
  svg.append(path);
  if (report) followStroke(svg,report);
}

export function stroke(c: Cue, scale: number, report?: StrokePoint) {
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
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  let d = "M" + points.map(([a,b]) => [a-x,b-y].join(" ")).join(" L");
  if (c.shape === "arrow") {
    const [[a,b],[u,v]] = points;
    const angle = Math.atan2(b-v,a-u);
    // One continuous subpath keeps the dash reveal and measured tip together.
    for (const t of [angle-.48, angle+.48]) d += ` l${14*Math.cos(t)} ${14*Math.sin(t)} L${u-x} ${v-y}`;
  }
  path.setAttribute("d", d);
  reveal(svg,path,c,report);
  box.append(svg);
  return box;
}

export async function startAnnotations() {
  const layer = document.createElement("div");
  document.body.append(layer);
  let cues: Cue[] = [], signature = "", timer = 0;
  const dismissed = new Set<string>();
  const starts = new Map<string, { at:number; report?:StrokePoint }>();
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
    for (const id of starts.keys()) if (!visible.some(c => c.id === id)) starts.delete(id);
    const lines: { id: string; node: Text; caret: HTMLElement; report?: StrokePoint; text: string; expiresAt: number }[] = [];
    clearTimeout(timer);
    layer.replaceChildren();
    void invoke("set_annotation_layer", { active: !!visible.length }).catch(() => { signature = ""; });
    if (!visible.length) return;
    timer = window.setTimeout(draw, Math.min(...visible.map(c => c.expiresAt)) - now + 1);
    const scale = devicePixelRatio;
    const placed: DOMRect[] = [];
    for (const original of visible) {
      // Start at first presentation, not broker dispatch. Peer updates must not restart the glide.
      const playback = starts.get(original.id) ?? {at:now+arrivalMs, report:original.spatialId ? nativeTrack(original.id) : undefined};
      starts.set(original.id, playback);
      const c = { ...original, startedAt: playback.at };
      const report = playback.report;
      const r = c.rect;
      if (c.points) { mount(stroke(c, scale, report), c.id); continue; }
      const x = r ? r.x / scale : c.x === undefined ? innerWidth / 2 : c.x / scale;
      const y = r ? r.y / scale : c.y === undefined ? Math.max(110,innerHeight * .32) : c.y / scale;
      const bottom = r ? y + r.height / scale : y;
      if (r) {
        const ring = document.createElement("div");
        if (c.color) ring.style.setProperty("--ink", c.color);
        if (c.strokeWidth) ring.style.outlineWidth = c.strokeWidth / scale + "px";
        ring.className = "target-ring " + (c.shape ?? "");
        Object.assign(ring.style, { left: x + "px", top: y + "px", width: r.width / scale + "px", height: r.height / scale + "px" });
        if (c.shape) {
          const ns="http://www.w3.org/2000/svg";
          const svg=document.createElementNS(ns,"svg");
          svg.style.cssText="width:100%;height:100%;fill:none";
          ring.style.outline=ring.style.boxShadow="none";
          ring.append(svg);
          const ink=c.color??"#6ce3d9";
          const path=c.path ?? (c.shape==="circle" ? "M51 2 C16 0 0 22 2 53 C4 88 28 99 52 98 C87 97 99 78 98 47 C97 13 73 1 45 2" :
            c.shape==="underline" ? "M0 92 Q47 82 100 94" : undefined);
          if(path) sketch(svg,path,(c.strokeWidth??3)*100/Math.max(1,r.width),ink,now-c.startedAt,report);
          else {
          const outline=document.createElementNS(ns,"rect");
          for(const attr of ["width","height"]) outline.setAttribute(attr,"100%");
          outline.setAttribute("rx","6");
          outline.style.stroke=c.color??"#6ce3d9";
          outline.style.strokeWidth=String((c.strokeWidth??2)/scale);
          reveal(svg,outline,c,report);
          }
        }
        if (c.text) layer.append(ring); else mount(ring, c.id);
      }
      if (!c.text) continue;
      const bubble = document.createElement("div");
      bubble.className = "cue";
      if (c.color) bubble.style.color = c.color;
      bubble.style.fontSize = (c.fontSize ?? 28) / scale + "px";
      const fonts = new Map(Object.entries({ sans: "Segoe UI", mono: "Consolas, monospace", monospace: "Consolas, monospace", serif: "Georgia, serif", display: "Bahnschrift, sans-serif" }));
      if (c.fontFamily) bubble.style.fontFamily = fonts.get(c.fontFamily) ?? JSON.stringify(c.fontFamily);
      const logo = agentMark(c.agent);
      const el = document.createElement("span");
      el.className = "cue-line";
      const text = c.text;
      // Reserve the final size before the first paint so typing never moves the anchor.
      if (c.style) el.append(handwriting(text,c.style,(c.fontSize??28)/scale,now-c.startedAt,report));
      else el.textContent = text;
      bubble.append(logo, el);
      {
        const badge = document.createElement("span");
        badge.textContent = "Hover ×";
        badge.dataset.dismiss = c.id;
        bubble.append(badge);
      }
      layer.append(bubble);
      const w = bubble.offsetWidth, h = bubble.offsetHeight;
      bubble.style.width = w + "px";
      bubble.style.minHeight = h + "px";
      if (!c.style) {
        const node = document.createTextNode("");
        const caret = document.createElement("span");
        caret.className = "cue-caret";
        el.replaceChildren(node, caret);
        if(c.cursorColor)caret.style.background = "rgb("+c.cursorColor.join(",")+")";
        else caret.hidden=true;
        lines.push({ id: c.id, node, caret, report, text, expiresAt: c.expiresAt });
      }
      const left = clamp(r || c.x !== undefined ? x : x - w / 2, innerWidth - w);
      const preferred = clamp(r ? (y > h + 22 ? y - h - 12 : bottom + 12) : y, innerHeight - h);
      const top = [preferred, ...placed.flatMap(p => [p.bottom + 7, p.top - h - 7])]
        .find(t => t >= (!r && c.y === undefined ? 110 : 10) && t+h <= innerHeight-10 && placed.every(p =>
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
        if (line.node.data !== next) line.node.data = next;
        line.caret.style.visibility = next && next !== line.text ? "visible" : "hidden";
        if (line.report) {
          const rect = line.caret.getBoundingClientRect();
          line.report(rect.left, rect.top + rect.height/2, next === line.text);
        }
        pending ||= next !== line.text;
      }
      if (pending) frame = requestAnimationFrame(type);
    }
    type();
    if (lines.some(line => !writers.has(line.id))) {
      void invoke<{ cursorSpeed?: string }>("load_settings").catch(() => ({ cursorSpeed: "normal" })).then(settings => {
        if (signature !== key || !lines[0]?.node.isConnected) return;
        for (const line of lines) if (!writers.has(line.id))
          writers.set(line.id, createCueWriter(line.text, settings.cursorSpeed, Date.now() + arrivalMs, line.expiresAt));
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
