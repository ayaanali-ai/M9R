import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createLocalStore } from "@/lib/native/local-store";
import { createM9rMcpServer } from "@/lib/native/mcp-server";
import { parseTaskStageAction } from "@/lib/native/task-stage-actions";
import type { NetworkCoreClient } from "@/lib/native/network-core-client";

// Use the installed validator that backs ajv-formats, without adding a dependency.
const require = createRequire(import.meta.url);
const formatsRequire = createRequire(require.resolve("ajv-formats"));
const Ajv2020 = formatsRequire("ajv/dist/2020").default;
const DIALECT = "https://json-schema.org/draft/2020-12/schema";

test("M9R tools/list emits valid 2020-12 schemas and preserves live tool registration", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-schema-"));
  const store = createLocalStore(root);
  const server = createM9rMcpServer({ store, networkCore: {} as NetworkCoreClient });
  const client = new Client({ name: "schema-contract-test", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const ajv = new Ajv2020({ strict: false, validateFormats: false });
    const list = await client.listTools();
    const computerAction = list.tools.find(tool => tool.name === "m9r_computer_action");
    assert.ok(computerAction);
    const validateComputerAction = ajv.compile(computerAction.inputSchema);
    const target = { targetId: "target", targetRevision: "revision", operationId: "operation" };
    assert.equal(validateComputerAction({ action: { ...target, kind: "navigate", url: "https://example.com/" } }), false);
    assert.equal(validateComputerAction({ action: { ...target, kind: "browser_tab", operation: "close" } }), false);
    assert.ok(list.tools.some(tool => tool.name === "m9r_network_join"));
    assert.ok(list.tools.length > 10);
    const stageAction = list.tools.find(tool => tool.name === "m9r_stage_action");
    assert.ok(stageAction, "the registered stage action contract is present");
    const validateStageAction = ajv.compile(stageAction.inputSchema);
    const maxTextAction = { kind: "type", text: "x".repeat(5_000) };
    assert.equal(validateStageAction({ action: maxTextAction }), true,
      "the MCP schema must match the 5,000-character bound accepted by parseTaskStageAction and CuaStageDriver.typeText");
    assert.equal(validateStageAction({ action: { kind: "type", text: "x".repeat(5_001) } }), false,
      "the action must still enforce the shared 5,000-character limit");
    assert.equal((parseTaskStageAction(maxTextAction) as { text: string }).text.length, 5_000,
      "the independently validated action parser must accept the exact public schema maximum");
    assert.throws(() => parseTaskStageAction({ kind: "type", text: "x".repeat(5_001) }), /Invalid stage input text/,
      "the action parser must reject text beyond the public schema maximum");

    const appTarget = {
      taskId: "T42",
      mode: "owner-preview",
      appWindowHandle: "550e8400-e29b-41d4-a716-446655440000",
      operationId: "T42:stage:1",
    };
    const observedLocator = { view: "app", ref: "control_123abc", snapshotId: "snap-9f3c" };
    const accepted = [
      { kind: "click", view: "popup", x: 45, y: 20 },
      { kind: "window_frame", view: "app", x: -720, y: 0, width: 640, height: 480 },
      { kind: "click_element", ...observedLocator, expectedRole: "Button", expectedLabel: "Save" },
      { kind: "scroll_element", ...observedLocator, direction: "down", granularity: "small" },
      { kind: "read_value", ...observedLocator, maxChars: 4096 },
      { kind: "replace_element", ...observedLocator, text: "New value" },
      { kind: "append_element", ...observedLocator, text: "New line", separator: "newline" },
    ];
    for (const action of accepted) {
      assert.equal(validateStageAction({ ...appTarget, action }), true, `${action.kind} public schema`);
      assert.deepEqual(parseTaskStageAction(action), action, `${action.kind} native parser`);
    }

    const rejected = [
      { kind: "click", view: "popup", x: -1, y: 20 },
      { kind: "read_structure", view: "popup" },
      { kind: "click_element", ...observedLocator, view: "desktop" },
      { kind: "read_value", ...observedLocator, maxChars: 4097 },
      { kind: "append_element", ...observedLocator, text: "New line", separator: "paragraph" },
    ];
    for (const action of rejected) {
      assert.equal(validateStageAction({ ...appTarget, action }), false, `${action.kind} public schema`);
      assert.throws(() => parseTaskStageAction(action), Error, `${action.kind} native parser`);
    }
    assert.equal(validateStageAction(appTarget), false, "the envelope requires an action");
    assert.equal(validateStageAction({ ...appTarget, taskId: "42", action: accepted[0] }), false, "the envelope requires a canonical task ID when supplied");
    assert.equal(validateStageAction({ ...appTarget, mode: "foreground", action: accepted[0] }), false, "the envelope only accepts documented delivery modes");

    for (const tool of list.tools) {
      for (const [kind, schema] of Object.entries({ inputSchema: tool.inputSchema, ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}) })) {
        assert.equal(schema.$schema, DIALECT, `${tool.name}.${kind}`);
        assert.equal(schema.type, "object", `${tool.name}.${kind}`);
        assert.equal(ajv.validateSchema(schema), true, `${tool.name}.${kind}: ${ajv.errorsText()}`);
        ajv.compile(schema);
      }
    }
    const tool = server.registerTool("contract_tuple", {
      title: "Schema probe", description: "Local-only schema regression probe",
      inputSchema: { pair: z.tuple([z.string(), z.number()]) },
      annotations: { readOnlyHint: true }, _meta: { probe: true },
    }, async ({ pair }) => ({ content: [{ type: "text", text: JSON.stringify(pair) }] }));
    tool.update({ name: "contract_renamed" });
    const probe = (await client.listTools()).tools.find(tool => tool.name === "contract_renamed");
    assert.ok(probe);
    assert.equal(probe.title, "Schema probe");
    assert.equal(probe.annotations?.readOnlyHint, true);
    assert.deepEqual(probe._meta, { probe: true });
    const validate = ajv.compile(probe.inputSchema);
    assert.equal(validate({ pair: ["x", 2] }), true);
    assert.equal(validate({ pair: [2, "x"] }), false);
    assert.deepEqual((probe.inputSchema.properties?.pair as { prefixItems?: unknown[] }).prefixItems, [{ type: "string" }, { type: "number" }]);
    assert.equal((await client.callTool({ name: "contract_renamed", arguments: { pair: ["x", 2] } })).isError, undefined);
    assert.equal((await client.callTool({ name: "contract_renamed", arguments: { pair: [2, "x"] } })).isError, true);
    tool.disable();
    assert.equal((await client.listTools()).tools.some(tool => tool.name === "contract_renamed"), false);
    tool.enable();
    assert.equal((await client.listTools()).tools.some(tool => tool.name === "contract_renamed"), true);
    tool.remove();
    assert.equal((await client.listTools()).tools.some(tool => tool.name === "contract_renamed"), false);
  } finally {
    await client.close();
    await server.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
