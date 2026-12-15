// Launched by the opt-in Rust desktop test. The fixture accepts only its own Notepad HWND.
import { createInterface } from "node:readline";

import { setTimeout as sleep } from "node:timers/promises";
import { createWindowsDesktopStageManager } from "../src/lib/native/windows-desktop-stage.ts";
import { followCaret } from "../src/lib/native/caret-presentation.ts";

const [pid, frame, edit] = process.argv.slice(2);
const input = createInterface({ input: process.stdin });
let sequence = 0;
const pending = new Map();
input.on("line", line => {
  const { sequence, result } = JSON.parse(line);
  pending.get(sequence)?.(result);
  pending.delete(sequence);
});
function rpc(request) {
  return new Promise(resolve => {
    pending.set(++sequence, resolve);
    console.log(JSON.stringify({ sequence, ...request }));
  });
}
const manager = createWindowsDesktopStageManager({
  root: process.cwd(), platform: "win32", terminal: true, env: {},
  invokeNative: rpc,
});
try {
  await followCaret(manager.sendTextToWindow(+pid, edit, "abcdefghijklmnop", 95),
    () => manager.caretPoint(+pid, frame), p => rpc({ cmd: "pulse", ...p }), () => true);
  await sleep(250);
} finally { manager.close(); input.close(); }
