import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createLocalStore } from "@/lib/native/local-store";
import { createM9rMcpServer } from "@/lib/native/mcp-server";
import { parseTaskStageAction } from "@/lib/native/task-stage-actions";
import type { NetworkCoreClient } from "@/lib/native/network-core-client";

// Section 3B-2: m9r_stage_action's public schema capped replace_element and clipboard_write text at 500 characters while the
// downstream parser (and the sibling append_element/type actions) accept 5,000, so a 501-4,999 character whole-field
// replacement or clipboard write was rejected at the front door for no safety reason. The two must agree.
const require = createRequire(import.meta.url);
const Ajv2020 = createRequire(require.resolve("ajv-formats"))("ajv/dist/2020").default;

test("the public stage-action schema accepts exactly what the downstream parser accepts for replace_element and clipboard_write text", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-text-cap-"));
  const store = createLocalStore(root);
  const server = createM9rMcpServer({ store, networkCore: {} as NetworkCoreClient });
  const client = new Client({ name: "text-cap-parity", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const tool = (await client.listTools()).tools.find((candidate) => candidate.name === "m9r_stage_action");
    assert.ok(tool);
    const validate = new Ajv2020({ strict: false, validateFormats: false }).compile(tool.inputSchema);
    const wire = (action: Record<string, unknown>) => ({ taskId: "T1", token: "x", action });
    for (const length of [500, 501, 4_999, 5_000, 5_001]) {
      const text = "a".repeat(length);
      for (const action of [
        { view: "app", kind: "replace_element", ref: "e1", text },
        { view: "app", kind: "clipboard_write", text, confirmSharedClipboard: true },
      ]) {
        let downstream = true;
        try { parseTaskStageAction(action); } catch { downstream = false; }
        assert.equal(downstream, length <= 5_000, `precondition: downstream parser verdict for ${action.kind} at ${length}`);
        assert.equal(validate(wire(action)), downstream, `${action.kind} at ${length} characters: schema and parser disagree`);
      }
    }
  } finally {
    await client.close(); await server.close(); store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
