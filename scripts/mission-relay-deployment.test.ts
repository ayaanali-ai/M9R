import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";

// Render is retired; the Relay is a Durable Object Worker. These pin the deployment facts that cost money or break
// clients if they drift.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("desktop root cannot build or deploy the m9r-web Worker", () => {
  const { scripts } = JSON.parse(read("package.json"));
  assert.equal(scripts.build, "next build --turbopack");
  assert.doesNotMatch(JSON.stringify(scripts), /opennextjs-cloudflare|wrangler deploy|build-cloudflare/);
  for (const file of ["wrangler.jsonc", "wrangler.toml", "wrangler.json", "open-next.config.ts"]) {
    assert.equal(existsSync(new URL(`../${file}`, import.meta.url)), false, file);
  }
});

test("the live Relay config is the Durable Object Worker under the original name, with the web app reached over a service binding", () => {
  const config = read("services/relay-do/wrangler.cutover.jsonc");
  assert.match(config, /"name": "m9r-relay"/, "the same Worker name keeps every client URL unchanged");
  assert.match(config, /"class_name": "WorkspaceHub"/);
  assert.match(config, /"new_sqlite_classes": \["WorkspaceHub"\]/);
  assert.match(config, /"binding": "WEB"/);
  assert.doesNotMatch(config, /containers|"image"/i, "no container is defined: containers are not covered by the startup credits");
});

test("the Relay config holds no committed secrets", () => {
  const config = read("services/relay-do/wrangler.cutover.jsonc");
  assert.doesNotMatch(config, /SECRET|SERVICE_ROLE|TOKEN\s*"\s*:/);
});

test("every retired container config is marked DO NOT DEPLOY, so a stray wrangler deploy cannot start billable containers", () => {
  for (const service of ["mission-relay", "mission-worker", "mission-bridge"]) {
    assert.match(read(`services/${service}/wrangler.jsonc`).split("\n")[0], /DO NOT DEPLOY/, service);
  }
});
