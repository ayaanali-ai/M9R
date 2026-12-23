import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { caretInterval } from "../src/lib/native/caret-presentation.ts";
import { buildSync } from "esbuild";

const source = p => readFileSync(p, "utf8");
test("expanded Notch sends its actual clip to Windows and ignores transparent shoulders and the old hover margin", async () => {
  const {outputFiles} = buildSync({
    stdin: {contents: 'export {Island} from "./pill/src/island/island";export {createDesktopTransport} from "./pill/src/shells/desktop"', resolveDir: process.cwd()},
    bundle:true, format:"esm", write:false, loader:{".css":"empty",".svg":"text"},
  });
  const {Island, createDesktopTransport} = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
  const fixture = JSON.parse(source("scripts/fixtures/notch-expanded.json"));
  const element = {style:{},classList:{toggle(){}},setAttribute(){}};
  const sent = [];
  const island = Object.assign(Object.create(Island.prototype), {
    width:{value:704}, height:{value:432}, radius:{value:28}, panelWidth:()=>1440,
    islandEl:element, edgeGlow:element, glowShape:element, glowIsland:element, miniGrid:element,
    emergence:{place(){}}, applyContentBox(){}, applyArches(){}, ensureRunning(){},
    fsm:{mouseEntered(){},mouseLeft(){}}, pushedRect:{x:-1},
    transport:createDesktopTransport(async (command,payload)=>{sent.push([command,payload]);}),
  });
  island.applyGeometry();
  assert.match(element.style.clipPath, /M 193 0 Q 208 0 208 15/);
  for(const [x,y,over] of [[366,60,false],[400,12,false],[720,12,true],[370,60,true],[1075,60,false]]){
    island.onCursor(x,y,over ? [{}, element] : [{}]);
    assert.equal(island.wasInIsland,over,`hover at ${x},${y}`);
  }
  const {x,y,w:width,h:height,edge} = fixture;
  assert.deepEqual(sent,[["pill_set_rect",{x,y,width,height,edge}]]);
});

test("spatial text has no panel, cursor labels have no brand prefix and the pointer stays passive", () => {
  const css = source("pill/src/screen-glow.css");
  assert.doesNotMatch(css.match(/\.cue \{\s*display:[^}]+/)[0], /background|border|box-shadow/);
  assert.match(css, /text-shadow/);
  assert.doesNotMatch(source("native-input-host/src/cursor_overlay.rs"), /\{badge\}/);
  assert.match(source("overlay/src-tauri/src/main.rs"), /WS_EX_TRANSPARENT\.0 \| WS_EX_NOACTIVATE/);
});
test("notch undo opens a preview via the message menu, with explicit apply", () => {
  const chat = source("pill/src/views/composer.ts");
  assert.doesNotMatch(chat, /Review undo/);
  assert.match(chat, /menu.append\(undo/);
  assert.match(chat, /Undo actions/);
  assert.match(chat, /Apply undo/);
});
test("notch exposes provider marks, effort tiers, speed and accessible message targets", () => {
  const chip = source("pill/src/views/model-chip.ts");
  const css = source("pill/src/style.css");
  assert.equal(chip.match(/providerLogo\(/g)?.length, 2);
  assert.doesNotMatch(chip, /sliderTrack/);
  assert.match(chip, /Cursor Speed/);
  assert.match(css, /\.msg-act \{\s*width: 28px; height: 28px/);
  assert.match(css, /\.mc-list.*::-webkit-scrollbar \{ width: 4px/);
});
test("saved cursor speed controls caret presentation with a normal first-run default", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-speed-"));
  try {
    const dir = join(root,"ai.m9r.overlay");
    mkdirSync(dir);
    for (const [cursor_speed, delay] of [["slow",95],["normal",48],["fast",15],["unknown",48]]) {
      writeFileSync(join(dir,"window.json"),JSON.stringify({cursor_speed}));
      assert.equal(await caretInterval({APPDATA:root}),delay);
    }
    assert.equal(await caretInterval({}),48);
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test("overlay types graphemes at the saved speed and keeps progress across redraws", async () => {
  const { createCueWriter } = await import("../pill/src/cue-writer.ts");
  const text = "A👩‍💻é!";
  for (const speed of ["slow","normal","fast"]) {
    const write=createCueWriter(text,speed,1000,9000);
    assert.equal(write(999),"");
    const frames=Array.from({length:500},(_,i)=>write(1000+i));
    assert.deepEqual([...new Set(frames)],["A","A👩‍💻","A👩‍💻é",text]);
    assert.equal(write(1050),frames[50]);
  }
  const run=createCueWriter("abcde. f","normal",0,9000);
  const first=Array.from({length:8},(_,i)=>Array.from({length:700},(_,ms)=>ms).find(ms=>run(ms).length===i+1));
  const gaps=first.slice(1).map((t,i)=>t-first[i]);
  assert.ok(new Set(gaps.slice(0,5)).size>1);
  assert.ok(gaps.slice(0,5).every(n=>n>=22 && n<=45));
  assert.ok(gaps[5]>45 && gaps[6]>45);
  assert.equal(createCueWriter("x".repeat(120), "slow", 0, 9000)(8300).length, 120);
});

test("spatial annotations never mount an SVG agent cursor", () => {
  assert.doesNotMatch(source("pill/src/handwriting.ts")+source("pill/src/workspace-annotations.ts"), /trackNib|cueCursor|dataset\.nib|createElementNS\(ns, "circle"\)/);
});
