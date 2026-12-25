import assert from "node:assert/strict";
import test from "node:test";
import { extractOpenCodeAdditionalContext, planOpenCodeIdentityPluginInstall, planOpenCodeIdentityPluginRemoval, resolveOpenCodeGlobalPaths, resolveOpenCodeHookInvocation } from "../src/lib/native/web-setup-core.ts";

test("OpenCode identity invocation runs the installed engine SessionStart hook", () => {
  assert.deepEqual(resolveOpenCodeHookInvocation({
    nodeCommand: "node.exe",
    engineExecutable: "C:/Users/Ada/.m9r/bin/m9r-engine.exe",
  }), {
    command: "C:/Users/Ada/.m9r/bin/m9r-engine.exe",
    args: ["m9r-hook", "SessionStart", "opencode"],
  });
});

test("OpenCode identity invocation supports the packaged hook script when no engine is available", () => {
  assert.deepEqual(resolveOpenCodeHookInvocation({
    nodeCommand: "node.exe",
    compiledHookPath: "C:/m9r/cli/dist/m9r-hook.js",
  }), {
    command: "node.exe",
    args: ["C:/m9r/cli/dist/m9r-hook.js", "SessionStart", "opencode"],
  });
});

test("OpenCode setup follows the legacy ~/.opencode config when that is the active layout", () => {
  const paths = resolveOpenCodeGlobalPaths({
    home: "C:/Users/Ada",
    exists: (path) => /[\\/]\.opencode[\\/]opencode\.json$/.test(path),
  });
  assert.deepEqual(paths, {
    configPath: "C:\\Users\\Ada\\.opencode\\opencode.json",
    configPaths: ["C:\\Users\\Ada\\.opencode\\opencode.json"],
    pluginDirectory: "C:\\Users\\Ada\\.opencode\\plugins",
  });
});

test("session and prompt-time additionalContext are eligible for system injection", () => {
  assert.equal(extractOpenCodeAdditionalContext(JSON.stringify({
    hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "trusted M9R identity" },
    other: "ignored",
  })), "trusted M9R identity");
  assert.equal(extractOpenCodeAdditionalContext(JSON.stringify({
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "M9R inbox (1 new)" },
  })), "M9R inbox (1 new)");
  assert.equal(extractOpenCodeAdditionalContext(JSON.stringify({
    hookSpecificOutput: { hookEventName: "OpenCodePoll", additionalContext: JSON.stringify({ task_id: "T3", prompt: "task" }) },
  })), JSON.stringify({ task_id: "T3", prompt: "task" }));
  assert.equal(extractOpenCodeAdditionalContext(JSON.stringify({
    hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "wrong event" },
  })), null);
  assert.equal(extractOpenCodeAdditionalContext(JSON.stringify({
    hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: 42 },
  })), null);
  assert.equal(extractOpenCodeAdditionalContext("not-json"), null);
});

test("plugin install and upgrade require path and content ownership; user changes are preserved", () => {
  const targetPath = "C:/Users/Ada/.config/opencode/plugins/m9r-identity.js";
  assert.equal(planOpenCodeIdentityPluginInstall({ targetPath, currentHash: null, desiredHash: "new" }), "install");
  assert.equal(planOpenCodeIdentityPluginInstall({
    targetPath, ownedPath: targetPath, ownedHash: "old", currentHash: "old", desiredHash: "new",
  }), "upgrade");
  assert.equal(planOpenCodeIdentityPluginInstall({
    targetPath, ownedPath: targetPath, ownedHash: "new", currentHash: "new", desiredHash: "new",
  }), "unchanged");
  assert.equal(planOpenCodeIdentityPluginInstall({ targetPath, currentHash: "user", desiredHash: "new" }), "preserve");
  assert.equal(planOpenCodeIdentityPluginInstall({
    targetPath, ownedPath: "C:/old/opencode/plugins/m9r-identity.js", ownedHash: "old", currentHash: "old", desiredHash: "new",
  }), "path-changed");
});

test("plugin uninstall removes only the file still matching the owned path and hash", () => {
  const targetPath = "C:/Users/Ada/.config/opencode/plugins/m9r-identity.js";
  assert.equal(planOpenCodeIdentityPluginRemoval({ targetPath, ownedPath: targetPath, ownedHash: "ours", currentHash: "ours" }), "remove");
  assert.equal(planOpenCodeIdentityPluginRemoval({ targetPath, ownedPath: targetPath, ownedHash: "ours", currentHash: "user" }), "preserve");
  assert.equal(planOpenCodeIdentityPluginRemoval({ targetPath, currentHash: "user" }), "not-owned");
});
