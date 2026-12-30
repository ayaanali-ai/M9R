import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ESLint } from "eslint";

const scripts = JSON.parse(readFileSync("package.json","utf8")).scripts;

test("startup handoff links to preserved history without loading it", () => {
  const head = readFileSync("HANDOFF.md","utf8");
  assert.match(head,/docs\/handoff-history\.md/);
  assert.ok(readFileSync("docs/handoff-history.md","utf8").includes("T1314"));
});

test("one push lint pass rejects floating promises in actual product and broker files", async () => {
  const lint = new ESLint();
  for (const path of ["src/lib/native/managed-provider-owner.ts","scripts/m9r-web-broker.ts"]) {
    const [result] = await lint.lintText("async function work() {}\nwork();", {filePath:path});
    assert.ok(result.messages.some(m=>m.ruleId==="@typescript-eslint/no-floating-promises" && m.severity===2),path);
  }
  assert.equal(scripts["verify:push"].split(" && ").filter(s=>s.startsWith("npm run lint")).length,1);
  assert.equal(scripts.lint, "eslint");
});

test("feedback selects dependent tests, widens uncertain changes, and cannot replace push", async () => {
  const { plan } = await import("./verify.mjs");
  assert.equal(scripts.verify,"node scripts/verify.mjs");
  assert.deepEqual(plan(["scripts/voice.test.ts"]),["scripts/voice.test.ts"]);
  assert.ok(plan(["src/lib/native/logical-task-context.ts"]).includes("scripts/managed-provider-owner-queue.test.ts"));
  for(const paths of [[],["package.json"],["src/no-longer-present.ts"],["scripts/voice.test.ts","tsconfig.json"]])
    assert.equal(plan(paths),null);
  assert.equal(scripts["verify:release"],"npm run verify:push && npm run check:full");
});
