import assert from "node:assert/strict";
import test from "node:test";
import { formatA2aThreadText } from "../src/lib/native/a2a-thread-format";

test("a plain, specific hand-off passes through unchanged", () => {
  assert.equal(
    formatA2aThreadText("Found the stale-lock bug, can you double-check the fix?"),
    "Found the stale-lock bug, can you double-check the fix?",
  );
});

test("a concrete result sentence passes through unchanged", () => {
  assert.equal(formatA2aThreadText("Tests pass, 3083/3083."), "Tests pass, 3083/3083.");
});

test("only the first sentence of a longer message is kept", () => {
  assert.equal(
    formatA2aThreadText("On it. Two match. Flagging the third for @alex."),
    "On it.",
  );
});

test("intent-narration prefixes are stripped, not displayed", () => {
  assert.equal(formatA2aThreadText("I will now proceed to fix the lock bug."), "I will now proceed to fix the lock bug.".replace(/^I will now /, ""));
  assert.equal(formatA2aThreadText("Let me check the installer script."), "check the installer script.");
});

test("a bare file path is suppressed entirely, never shown raw", () => {
  assert.equal(formatA2aThreadText("C:\\RunLeak\\runleak\\src\\lib\\native\\page-notes-store.ts"), undefined);
  assert.equal(formatA2aThreadText("See /home/user/.m9r/bin/engine.exe for details"), undefined);
});

test("a stack-trace frame is suppressed entirely", () => {
  assert.equal(formatA2aThreadText("Error at handleTeamMessage (mcp-server.ts:1161:9)"), undefined);
});

test("a bare JSON blob is suppressed entirely", () => {
  assert.equal(formatA2aThreadText('{"ok":true,"messageId":"m1"}'), undefined);
});

test("tool-call vocabulary is suppressed entirely", () => {
  assert.equal(formatA2aThreadText("Called m9r_team_message and got exit code 1"), undefined);
});

test("empty or whitespace-only text has nothing worth displaying", () => {
  assert.equal(formatA2aThreadText("   "), undefined);
});

test("a very long sentence with no terminal punctuation is hard-clipped, never dropped", () => {
  const long = "a".repeat(250);
  const result = formatA2aThreadText(long);
  assert.ok(result && result.length <= 201, "clipped result must respect the 200-char cap plus ellipsis");
  assert.ok(result?.endsWith("…"));
});
