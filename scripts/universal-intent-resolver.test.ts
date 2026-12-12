import assert from "node:assert/strict";
import test from "node:test";
import { resolveUniversalIntent } from "../src/lib/native/universal-intent-resolver";

test("navigationCommit recognizes 'Open <domain>' and short/unlisted-TLD domains (P0-11)", () => {
  assert.equal(resolveUniversalIntent("Open example.com").constraints.allowNavigationCommit, true);
  assert.equal(resolveUniversalIntent("Go to x.com").constraints.allowNavigationCommit, true);
  assert.equal(resolveUniversalIntent("Go to localhost:3000").constraints.allowNavigationCommit, true);
  assert.equal(resolveUniversalIntent("Visit my.unlisted.xyz").constraints.allowNavigationCommit, true);
  assert.equal(resolveUniversalIntent("Go to 127.0.0.1:8080").constraints.allowNavigationCommit, true);
});

test("inferSystem does not misclassify 'social media' or 'Scroll up' (P0-11)", () => {
  const scrollUp = resolveUniversalIntent("Scroll up and mute speaker");
  assert.equal(scrollUp.entities.systemControl, "output_audio");
  assert.equal(scrollUp.entities.systemAction, "mute", "mute must win over a bare 'up' token from 'Scroll up'");

  const socialMedia = resolveUniversalIntent("Check my social media notifications");
  assert.equal(socialMedia.entities.systemControl, undefined, "'social media' must not be treated as a media-player control");

  const realMedia = resolveUniversalIntent("Play media and skip to the next track");
  assert.equal(realMedia.entities.systemControl, "media");
});

test("entities.control requires a real word-boundary match and a minimum label length (P0-11)", () => {
  const withShortLabel = resolveUniversalIntent("Add a new item to the list", {
    controls: [{ label: "X", enabled: true }],
  });
  assert.equal(withShortLabel.entities.control, undefined, "a 1-character label must not match via raw substring inclusion");

  const withRealLabel = resolveUniversalIntent("Click the Submit button", {
    controls: [{ label: "Submit", enabled: true }],
  });
  assert.equal(withRealLabel.entities.control, "Submit");
});

test("entities.app is populated when launching from the desktop (P0-11)", () => {
  const fromDesktop = resolveUniversalIntent("Open Calculator", { targetKind: "desktop" });
  assert.equal(fromDesktop.entities.app, "Calculator");

  const noHint = resolveUniversalIntent("Launch Notepad");
  assert.equal(noHint.entities.app, "Notepad");
});

test("noSubmit negation scans the whole clause and does not leak across sentences (P0-11)", () => {
  const negatedFar = resolveUniversalIntent("Do not, under any circumstances or for any reason at all, submit this form.");
  assert.equal(negatedFar.constraints.allowSubmit, false);

  const unrelatedLaterClause = resolveUniversalIntent("Read the terms of service. I need to finish reading before deciding.");
  assert.equal(unrelatedLaterClause.constraints.allowSubmit, false, "'finish' in an unrelated clause must not flip allowSubmit globally");

  const realSubmit = resolveUniversalIntent("Fill out the form and submit it.");
  assert.equal(realSubmit.constraints.allowSubmit, true);
});

test("navigation commits, system actions and app names stay accurate for the spec's edge phrases (Section 3B-1)", () => {
  for (const text of ["Open example.com", "Go to x.com", "Go to localhost:3000", "Open example.xyz", "Go to 127.0.0.1:8080"]) {
    assert.equal(resolveUniversalIntent(text).constraints.allowNavigationCommit, true, text);
  }
  const scrolled = resolveUniversalIntent("Scroll up and mute speaker").entities;
  assert.deepEqual([scrolled.systemControl, scrolled.systemAction], ["output_audio", "mute"]);
  assert.equal(resolveUniversalIntent("Look at social media").entities.systemControl, undefined);
  assert.equal(resolveUniversalIntent("Turn the volume up").entities.systemAction, "increase");
  assert.equal(resolveUniversalIntent("Turn the volume down").entities.systemAction, "decrease");
  assert.equal(resolveUniversalIntent("Open example.com").entities.app, undefined, "a web address is not an application name");
});
