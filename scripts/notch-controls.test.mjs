import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { typingDelay } from "../src/lib/native/caret-presentation.ts";

const source = p => readFileSync(p, "utf8");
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
test("saved cursor speed controls native pacing with a normal first-run default", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-speed-"));
  try {
    const dir = join(root,"ai.m9r.overlay");
    mkdirSync(dir);
    for (const [cursor_speed, delay] of [["slow",95],["normal",48],["fast",15],["unknown",48]]) {
      writeFileSync(join(dir,"window.json"),JSON.stringify({cursor_speed}));
      assert.equal(await typingDelay({APPDATA:root}),delay);
    }
    assert.equal(await typingDelay({}),48);
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test("overlay types graphemes at the saved speed and keeps progress across redraws", async () => {
  const { createCueWriter } = await import("../pill/src/cue-writer.ts");
  const text = "A👩‍💻é!";
  for (const [speed, interval] of [["slow",95],["normal",30],["fast",15]]) {
    const write = createCueWriter(text, speed, 1000, 9000);
    assert.equal(write(999), "");
    assert.equal(write(1000), "A");
    assert.equal(write(1000 + interval), "A👩‍💻");
    assert.equal(write(1000 + interval), "A👩‍💻");
    assert.equal(write(1000 + interval * 2), "A👩‍💻é");
    assert.equal(write(1000 + interval * 3), text);
  }
  assert.equal(createCueWriter("x".repeat(120), "slow", 0, 9000)(8300).length, 120);
});

test("cursor arrival, hold and fade are shared by text and strokes", async () => {
  const { cursorPhase } = await import("../pill/src/handwriting.ts");
  assert.ok(cursorPhase(-200).offset > cursorPhase(-100).offset);
  assert.deepEqual(cursorPhase(0), {offset:0, opacity:1});
  assert.equal(cursorPhase(1500).opacity,1);
  assert.ok(cursorPhase(1600).opacity>0 && cursorPhase(1600).opacity<1);
  assert.equal(cursorPhase(1800).opacity,0);
});
