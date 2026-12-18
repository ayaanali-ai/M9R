import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cappedDraftHeight } from "../pill/src/views/composer";
import { botPosition, chatPromptHeight, islandSize } from "../pill/src/core/layout";

test("owner messages reserve the hover gutter once outside the shrink-wrapped bubble", () => {
  const css = readFileSync("pill/src/style.css", "utf8");
  const rule = (name: string) => css.split(".prompt-view .chat-row.user ." + name + " {")[1]?.split("}")[0] ?? "";
  assert.match(rule("bubble"), /max-width:\s*100%/);
  assert.match(rule("sent-message"), /max-width:\s*calc\(100% - \d+px\)/);
});

test("long drafts stay inside a 120px typing area and a 300px island", () => {
  assert.equal(cappedDraftHeight(0), 21, "a short draft retains one readable line");
  assert.equal(cappedDraftHeight(88), 88);
  assert.equal(cappedDraftHeight(12_000), 120, "a pasted document scrolls inside its draft area");
  assert.equal(cappedDraftHeight(Number.NaN), 21);
  assert.equal(chatPromptHeight(0, 48), 136);
  assert.equal(chatPromptHeight(0, 88), 176, "the island grows with the draft before reaching the cap");
  assert.deepEqual(islandSize("expanded", "prompt", 0, 120), { w: 640, h: 208 });
  assert.equal(chatPromptHeight(100, 120), 300, "history cannot grow the island beyond its render window");
});

test("the full-width composer has no decorative mark over its input", () => {
  assert.equal(botPosition("expanded", "prompt", 300).opacity, 0);
  assert.equal(botPosition("expanded", "overview", 160).opacity, 0, "home draws its own idle mark in its main pane");
  assert.equal(botPosition("expanded", "note", 160).opacity, 1, "other views keep their mark");
});
