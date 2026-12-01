import assert from "node:assert/strict";
import test from "node:test";
import { resolveUniversalIntent } from "../src/lib/native/universal-intent-resolver";

test("regex normalization does not choose an action or channel for the model", () => {
  for (const text of ["Minimize this window", "Open C:\\Documents\\report.txt", "Search for the app", "Go to youtube.com"]) {
    const intent = resolveUniversalIntent(text);
    assert.equal(intent.action, "unknown", text);
    assert.equal(intent.surface, "unknown", text);
    assert.deepEqual(intent.plan, [], text);
  }
});

test("only a supplied observed target hint affects the target hint fields", () => {
  const intent = resolveUniversalIntent("Search the web and play this video", {
    targetKind: "app-window", title: "Google Search", url: "https://www.google.com/",
  });
  assert.equal(intent.surface, "app");
  assert.equal(intent.action, "unknown");
  assert.equal(intent.preferredObservation, "app-window");
  assert.deepEqual(intent.plan, []);
});

test("safety normalization preserves no-submit and no-advance boundaries", () => {
  const intent = resolveUniversalIntent("Look at my screen, answer the question, but do not submit or advance.");
  assert.equal(intent.mode, "explain");
  assert.deepEqual(intent.constraints, { allowAdvance: false, allowSubmit: false, allowNavigationCommit: false });
});

test("explicit URL navigation grants only the narrow URL Enter exception", () => {
  const intent = resolveUniversalIntent("Go to blinn.edu");
  assert.equal(intent.constraints.allowNavigationCommit, true);
  assert.equal(intent.constraints.allowSubmit, false);
  assert.equal(intent.action, "unknown");
});

test("system controls remain entities, not route decisions", () => {
  const intent = resolveUniversalIntent("increase display brightness");
  assert.deepEqual(intent.entities.systemControl, "display_brightness");
  assert.deepEqual(intent.entities.systemAction, "increase");
  assert.equal(intent.action, "unknown");
});
