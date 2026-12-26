import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const source = readFileSync(resolve("native-input-host/src/shell_accessibility.rs"), "utf8");

function rustFunction(name: string): string {
  const start = source.indexOf(`fn ${name}(`);
  assert.notEqual(start, -1, `missing Rust function ${name}`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < source.length; index++) {
    if (source[index] === "{") depth++;
    if (source[index] === "}" && --depth === 0) return source.slice(start, index + 1);
  }
  assert.fail(`unterminated Rust function ${name}`);
}

test("bulk UIA tree extraction uses one cache request and Cached* getters", () => {
  for (const name of ["build_structure_cache_request", "desktop_structure", "window_structure", "window_structure_from", "walk_window_element", "walk_desktop_elements", "cached_scroll_state"]) {
    const body = rustFunction(name);
    assert.doesNotMatch(body, /\bCurrent[A-Z][A-Za-z0-9_]*\s*\(/, `${name} must not make a live per-property COM read`);
    if (name === "build_structure_cache_request") assert.match(body, /CreateCacheRequest\s*\(/);
    if (name === "window_structure") assert.match(body, /window_structure_from\(value, false\)/);
    if (["desktop_structure", "window_structure_from"].includes(name)) assert.match(body, /cache_request|BuildCache/);
    if (name === "window_structure_from") assert.match(body, /visible_document\(&automation, &root, &cache_request,/);
    if (["walk_window_element", "walk_desktop_elements", "cached_scroll_state"].includes(name)) {
      assert.match(body, /Cached[A-Z][A-Za-z0-9_]*\s*\(/);
    }
  }
});

test("window reads share a deadline and fetch each selection pattern once", () => {
  const walk = rustFunction("walk_window_element");
  for (const name of ["IUIAutomationSelectionItemPattern", "IUIAutomationTogglePattern"])
    assert.equal(walk.split("GetCachedPatternAs::<" + name + ">").length - 1, 1, name);
  assert.doesNotMatch(walk, /elements\.iter\(\)\.filter/);
  assert.equal(rustFunction("window_structure_from").split("std::time::Instant::now()").length - 1, 1);
});

test("live Current* calls are confined to point targeting and fresh action verification", () => {
  assert.match(rustFunction("text_range_point"), /range_edge\(element, range, false\)/);
  assert.match(rustFunction("range_edge"), /CurrentBoundingRectangle\(/);
  for (const name of ["editor_caret_point", "appended_text_point", "range_edge", "control_at_point", "invoke_window_element", "scroll_pattern_state"]) {
    const body = rustFunction(name);
    assert.match(body, /Current[A-Z][A-Za-z0-9_]*\s*\(|ElementFromPoint\s*\(/,
      `${name} is an action-time/live target read and must remain distinct from bulk tree observation`);
  }
});
