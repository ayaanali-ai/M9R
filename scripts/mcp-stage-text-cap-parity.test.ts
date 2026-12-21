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

const require = createRequire(import.meta.url);
const Ajv2020 = createRequire(require.resolve("ajv-formats"))("ajv/dist/2020").default;

test("computer actions and the stage parser enforce their respective text limits",async()=>{
  const root = mkdtempSync(join(tmpdir(), "m9r-text-cap-"));
  const store = createLocalStore(root);
  const server = createM9rMcpServer({ store, networkCore: {} as NetworkCoreClient });
  const client = new Client({ name: "text-cap-parity", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const tool = (await client.listTools()).tools.find((candidate) => candidate.name === "m9r_computer_action");
    assert.ok(tool);
    const validate = new Ajv2020({ strict: false, validateFormats: false }).compile(tool.inputSchema);
    const wire = (action: Record<string, unknown>) => ({action:{targetId:"app",targetRevision:"revision",operationId:"op",...action}});
    for (const length of [500, 501, 4_999, 5_000, 5_001]) {
      const text = "a".repeat(length);
      for (const action of [
        { view: "app", kind: "replace_element", ref: "e1", text },
        { view: "app", kind: "clipboard_write", text, confirmSharedClipboard: true },
      ]) {
        let downstream = true;
        try { parseTaskStageAction(action); } catch { downstream = false; }
        assert.equal(downstream, length <= 5_000, `precondition: downstream parser verdict for ${action.kind} at ${length}`);
        const active = action.kind==="replace_element" ? {kind:"text",mode:"replace",text,locator:{kind:"element",ref:"e1",snapshotId:"revision"}} :
          {kind:"clipboard",mode:"write",text,confirmSharedClipboard:true};
        assert.equal(validate(wire(active)),action.kind==="clipboard_write" ? length<=500 : downstream,action.kind+" "+length);
      }
    }
  } finally {
    await client.close(); await server.close(); store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
