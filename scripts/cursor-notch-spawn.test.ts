import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createCuaStageDriver } from "../src/lib/native/cua-stage-driver";
import { createWebUiBridge } from "../src/lib/native/web-ui-bridge";
import type { AgentCursorOverlayPoint } from "../src/lib/native/agent-cursor-overlay-host";
import { fromUiState } from "../pill/src/shells/convert";

type Emergence = { agent: string; color: readonly [number, number, number]; offset: number };

function driverFor(root: string, shown: AgentCursorOverlayPoint[], emerged: Emergence[]) {
  return createCuaStageDriver({
    stage: { root, platform: "win32", env: {} } as never,
    cursorOverlayHost: { upsert: async (point) => { shown.push(point); return true; }, hide: async () => true, close: async () => undefined },
    onCursorEmerged: (event: Emergence) => { emerged.push(event); },
  } as Parameters<typeof createCuaStageDriver>[0]);
}
const beat = (root: string, cursorOrigin: object) =>
  writeFileSync(join(root, "pill-desktop.json"), JSON.stringify({ visible: true, at: Date.now(), cursorOrigin }));

test("agent cursors that appear together leave the notch at separate spots along its edge, and each lights its own spot once", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-spawn-"));
  const shown: AgentCursorOverlayPoint[] = [], emerged: Emergence[] = [];
  const driver = driverFor(root, shown, emerged);
  const agent = (handle: string) => ({ handle, sessionId: `${handle}-session` });
  try {
    beat(root, { x: 960, y: 48, width: 276, scale: 1.5 });
    await Promise.all(["claude", "codex", "opencode"].map((handle) => driver.showAgentCursor("stage", agent(handle))));
    const xs = shown.map((point) => point.x).sort((a, b) => a - b);
    assert.equal(new Set(xs).size, 3);
    assert.ok(xs[1]! - xs[0]! >= 100 && xs[2]! - xs[1]! >= 100, `cursors and their name tags need room: ${xs}`);
    assert.ok(xs[0]! >= 960 - 138 && xs[2]! <= 960 + 138, `every cursor starts on the notch: ${xs}`);
    assert.ok(shown.every((point) => point.y === 48 && point.prime === true && !("slot" in point)));
    assert.deepEqual(emerged.map((event) => event.agent).sort(), ["claude", "codex", "opencode"]);
    assert.deepEqual(emerged.map((event) => 960 + event.offset * 1.5).sort((a, b) => a - b), xs, "the glow is at the cursor's own spot");
    assert.deepEqual(emerged.map((event) => event.color), shown.map((point) => point.color));

    await driver.showAgentCursor("stage", agent("codex"));
    assert.equal(emerged.length, 3, "a cursor already on screen does not emerge again");
    const freed = shown.find((point) => point.label.toLowerCase().includes("codex"))!.x;
    await driver.closeAgentCursor(agent("codex"));
    await driver.showAgentCursor("stage", agent("codex"));
    assert.equal(shown.at(-1)!.x, freed, "a retracted cursor's spot is free again");
    assert.equal(emerged.length, 4);
  } finally { await driver.shutdown(); rmSync(root, { recursive: true, force: true }); }
});

test("a cursor leaving the notch reaches the pill as one short-lived event with its colour and spot", () => {
  let now = 1_000_000;
  const ui = createWebUiBridge({ now: () => now });
  try {
    ui.cursorEmerged({ agent: "codex", color: [60, 170, 230], offset: -92 });
    ui.cursorEmerged({ agent: "claude", color: [230, 60, 60], offset: 0 });
    const pill = () => fromUiState(ui.snapshot() as Parameters<typeof fromUiState>[0]).emergences ?? [];
    assert.deepEqual(pill().map(({ color, offset }) => ({ color, offset })), [{ color: "rgb(60, 170, 230)", offset: -92 }, { color: "rgb(230, 60, 60)", offset: 0 }]);
    assert.equal(new Set(pill().map((event) => event.id)).size, 2);
    now += 5_000;
    assert.deepEqual(pill(), [], "a pill that reconnects later does not replay old glows");
  } finally { ui.close(); }
});
