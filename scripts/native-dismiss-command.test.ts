import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { nativePaths, runNativeCommand, type NativeIo } from "@/lib/native/native-commands";
import { createLocalStore, rmSync } from "./test-store-cleanup";

// Section 3B-3: `m9r dismiss` called the async LocalStore.dismiss without awaiting it, so its result was always a truthy Promise:
// it printed "Cleared [object Promise]" even when nothing matched, and it never closed the store it opened (EPERM on Windows).

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), "m9r-dismiss-"));
  const out: string[] = [];
  const io = { homeDir: home, env: { M9R_HOME: join(home, ".m9r") }, out: (line: string) => out.push(line), err: (line: string) => out.push(line) } as unknown as NativeIo;
  return { home, io, out, root: nativePaths(io).m9r };
}

test("dismiss reports the real count and releases the store it opened", async () => {
  const { home, io, out, root } = sandbox();
  try {
    const seed = createLocalStore(root);
    await seed.issueIdentity("codex", "codex", "session-dismiss");
    const { task } = await seed.addTask({ from: "you", to: "codex", goal: "dismiss me", origin: "human_typed", idempotencyKey: "dismiss-1", targetSession: "session-dismiss" });
    seed.close();

    assert.equal(await runNativeCommand("dismiss", ["T99999"], io), 0);
    assert.deepEqual(out.splice(0), ["Nothing to clear."], "an unknown id clears nothing and says so (a Promise is always truthy)");

    assert.equal(await runNativeCommand("dismiss", [task.id.toLowerCase()], io), 0);
    assert.deepEqual(out.splice(0), ["Cleared 1 from the overlay list."]);

    // No tracked store is open here: only the command's own store could still hold the directory.
    rmSync(home, { recursive: true, force: true });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
