import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { codexWorkerArgs, webMcpServerCommand, loadAgentsConfig, opencodeExePath, parseCodexLine, webAgentPrompt, writeWebMcpConfig } from "@/lib/native/web-live-sessions";
const fixtureRoot = join(process.cwd(), ".workcache", "web-live-session-tests");
mkdirSync(fixtureRoot, { recursive: true });
const makeFixture = (prefix: string) => mkdtempSync(join(fixtureRoot, prefix));

test("OpenCode resolver finds the executable behind an npm PATH entry without APPDATA", () => {
  const root = makeFixture("m9r-opencode-path-");
  try {
    const npmPrefix = join(root, "npm");
    const executable = join(npmPrefix, "node_modules", "opencode-ai", "bin", "opencode.exe");
    mkdirSync(join(npmPrefix, "node_modules", "opencode-ai", "bin"), { recursive: true });
    writeFileSync(executable, "fixture");
    assert.equal(opencodeExePath({ PATH: npmPrefix }), executable);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("agents.json: valid entries load, bad ones are skipped with a reason; defaults when absent", () => {
  const root = makeFixture("m9r-agents-");
  try {
    const d = loadAgentsConfig(root, { env: {}, cwd: root, detect: { codex: () => true, opencode: () => false } });
    assert.deepEqual(d.agents.map((a) => [a.handle, a.provider, a.folder]), [["claude", "claude-code", root], ["codex", "codex", root]]);
    const projectRoot = join(root, "project");
    mkdirSync(projectRoot);
    assert.equal(loadAgentsConfig(root, { env: { M9R_PROJECT_ROOT: projectRoot }, cwd: root, detect: { codex: () => false, opencode: () => false } }).agents[0].folder, projectRoot,
      "the scheduled broker must use the saved project root, not its M9R home working directory");
    assert.equal(loadAgentsConfig(root, { env: { M9R_AGENT_FOLDER: "C:/proj" }, cwd: root, detect: { codex: () => false, opencode: () => false } }).agents[0].folder, "C:/proj");
    mkdirSync(join(root, "proj"));
    writeFileSync(join(root, "agents.json"), JSON.stringify({ agents: [
      { handle: "@Claude", provider: "claude-code", folder: "proj", profile: "hands" },
      { handle: "all", provider: "codex" },
      { handle: "gem", provider: "gemini" },
      { handle: "codex", provider: "codex", folder: join(root, "missing") },
    ] }));
    const c = loadAgentsConfig(root, { env: {}, cwd: root });
    assert.deepEqual(c.agents.map((a) => [a.handle, a.folder, a.profile]), [["claude", join(root, "proj"), "hands"]]);
    assert.equal(c.problems.length, 3);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("web MCP config carries the broker-room start time used to suppress stale inbox replay", () => {
  const root = makeFixture("m9r-web-mcp-config-");
  const roomStartedAt = 1_790_769_600_000;
  try {
    const { configPath } = writeWebMcpConfig(root, { repoRoot: root, storeRoot: root, brokerPort: 47821, roomStartedAt });
    const config = JSON.parse(readFileSync(configPath, "utf8")) as { mcpServers: { m9r: { env: Record<string, string> } } };
    assert.equal(config.mcpServers.m9r.env.M9R_ROOM_STARTED_AT, String(roomStartedAt));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a packaged broker starts agents' M9R tools through the engine beside it, never by re-running itself", () => {
  const always = () => true;
  const packaged = webMcpServerCommand("C:/m9r/launch.cjs", "C:/Users/k/.m9r/bin/m9r-web-broker.exe", always);
  assert.match(packaged.command.replaceAll("\\", "/"), /\/m9r-engine\.exe$/);
  assert.deepEqual(packaged.args, ["mcp"]);
  assert.deepEqual(webMcpServerCommand("L.cjs", "/usr/bin/node", always), { command: "/usr/bin/node", args: ["L.cjs"] });
  assert.deepEqual(webMcpServerCommand("L.cjs", "C:/Program Files/nodejs/node.exe", always), { command: "C:/Program Files/nodejs/node.exe", args: ["L.cjs"] });
  assert.throws(() => webMcpServerCommand("L.cjs", "C:/x/m9r-web-broker.exe", () => false), /engine is missing/);
});

test("helpers: codex JSONL parsing, cold-start args, and the agent prompt", () => {
  assert.deepEqual(parseCodexLine(JSON.stringify({ type: "thread.started", thread_id: "a" })), [{ kind: "thread", id: "a" }]);
  assert.deepEqual(parseCodexLine("nope"), []);
  const fresh = codexWorkerArgs({ prompt: "p", folder: "C:/f", launcher: "L", storeRoot: "R", brokerPort: 1, roomStartedAt: 1, sessionId: "m9r-session-1" });
  assert.deepEqual(fresh.slice(0, 4), ["exec", "p", "--cd", "C:/f"]);
  assert.match(fresh.join(" "), /M9R_ROOM_STARTED_AT="1"/);
  assert.match(fresh.join(" "), /M9R_SESSION_ID="m9r-session-1"/);
  assert.ok(fresh.includes('--ephemeral'));
  assert.ok(fresh.some(arg => arg.startsWith('developer_instructions="M9R tools')));
  assert.ok(fresh.includes('sandbox_mode="read-only"'));
  assert.match(webAgentPrompt("claude", ["codex"]), /@codex/);
  const prompt = webAgentPrompt("claude", ["codex"], "project-test");
  assert.match(prompt, /m9r_note list[\s\S]*project-test/);
  assert.match(prompt, /M9R owns your provider connection/i);
  assert.match(prompt, /shared task state and durable room memory for authoritative continuity/i);
  assert.match(prompt, /both you and the recipient must be active room members/i);
  assert.doesNotMatch(prompt, /fresh paid run each turn/i);
});

test("owner-managed agent prompt never exposes an M9R credential or asks the owner for one", () => {
  const prompt = webAgentPrompt("claude", ["codex"]);
  assert.match(prompt, /M9R has authenticated this owner-managed agent session/);
  assert.match(prompt, /Call M9R tools directly/);
  assert.match(prompt, /do not ask the owner for credentials or a session token/);
  assert.doesNotMatch(prompt, /Your M9R session token is [A-Za-z0-9_-]{32}/);
});

test("web agent prompt uses phase updates while browser activity remains visible", () => {
  const prompt = webAgentPrompt("claude", ["codex"]);

  assert.doesNotMatch(prompt, /before each step, say/i, "visible browser actions do not need a narrated preface each time");
  assert.match(prompt, /give a brief update only when work reaches a meaningful new phase/i);
  assert.match(prompt, /meaningful (?:new )?phase/i);
  assert.match(prompt, /M9R already shows each browser action/i);
  assert.match(prompt, /do not narrate every click/i);
  assert.match(prompt, /real, verified answer, stop checking/i);
  assert.match(prompt, /might have changed[\s\S]*teammate asked you to verify/i);
});

test("web agent prompt closes the loop on announced checks instead of leaving them unresolved", () => {
  const prompt = webAgentPrompt("claude", ["codex"]);

  assert.match(prompt, /start the first useful action immediately/i);
  assert.match(prompt, /do not send a standalone update that only announces a planned action/i);
  assert.match(prompt, /if you mention a check, complete it in the same turn or explain the blocker/i);
});

test("joint artifact guidance uses one observed window and explicit editor handoffs across apps", () => {
  const prompt = webAgentPrompt("claude", ["codex"]);
  assert.match(prompt, /one shared plan and separate contributions/);
  assert.match(prompt, /one active editor until an explicit handoff/);
  assert.match(prompt, /observe the shared window and send specific corrections/);
  assert.match(prompt, /without clicking, changing tools, or taking focus/);
  assert.match(prompt, /After a handoff, refresh the target/);
  assert.match(prompt, /not a named app/);
  assert.doesNotMatch(prompt, /starts it cold every time/);
});
