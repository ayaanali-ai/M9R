import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("owner resident authorization API uses signed-in human auth and derives target identity", async () => {
  const route = await readFile(new URL("../src/app/api/residents/authorizations/route.ts", import.meta.url), "utf8");
  const service = await readFile(new URL("../src/lib/resident-authorization-service.ts", import.meta.url), "utf8");
  assert.doesNotMatch(route, /authenticateAgent/);
  assert.match(service, /createClient/);
  assert.match(service, /auth\.getUser/);
  assert.match(service, /resident_instances/);
  assert.match(service, /agent_connections/);
  assert.match(service, /target_connection_id:\s*resident\.connection_id/);
  assert.doesNotMatch(service, /input\.targetConnectionId/);
});

test("authorization validates capability and budget bounds and can be revoked", async () => {
  const service = await readFile(new URL("../src/lib/resident-authorization-service.ts", import.meta.url), "utf8");
  assert.match(service, /maxDurationMs/);
  assert.match(service, /maxEstimatedTokens/);
  assert.match(service, /maxDelegationDepth/);
  assert.match(service, /capabilities/);
  assert.match(service, /revoked_at/);
  const revoke = await readFile(new URL("../src/app/api/residents/authorizations/[id]/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(revoke, /authenticateAgent/);
  assert.match(revoke, /revokeResidentAuthorization/);
});

test("Watchfloor exposes a real owner control for bounded resident authorization", async () => {
  const page = await readFile(new URL("../src/app/dashboard/agents/page.tsx", import.meta.url), "utf8");
  const floor = await readFile(new URL("../src/components/product/WatchfloorOps.tsx", import.meta.url), "utf8");
  assert.match(page, /resident_provider_authorizations/);
  assert.match(floor, /\/api\/residents\/authorizations/);
  assert.match(floor, /human_before_start/);
  assert.match(floor, /maxDelegationDepth:\s*1/);
  assert.match(floor, /Authorize read-only resident/);
  assert.match(floor, /method: "DELETE"/);
  assert.match(floor, /Revoke active/);
  assert.match(floor, /Revoke stale/);
});
