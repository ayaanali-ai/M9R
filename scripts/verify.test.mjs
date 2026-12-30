import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ESLint } from "eslint";

const scripts = JSON.parse(readFileSync("package.json","utf8")).scripts;

test("local selection never auto-runs opt-in owner desktop probes",async()=>{
  const { plan } = await import("./verify.mjs");
  const approved=new Set(JSON.parse(readFileSync("scripts/test-files.json","utf8")));
  assert.equal(plan(["scripts/falsifying-test-gmail.test.ts"]),null);
  const affected=plan(["src/lib/native/agent-cursor-overlay-host.ts"]);
  assert.ok(affected.includes("scripts/agent-cursor-overlay-host.test.ts"));
  for(const path of affected) assert.ok(approved.has(path.slice(8)),path);
});

test("round proof rejects late rendering, missing clicks, missed targets and slow rounds",async()=>{
  const { assessRound } = await import("./verify.mjs");
  const clicks=Array.from({length:31},(_,x)=>({at:10000+x*60,x,y:4,agentId:"a",action:"click",phase:"waypoint"}));
  const end={...clicks.at(-1),phase:"rendered",at:11900};
  const check=(score="30 hits 0 misses 1800ms 10000",events=[...clicks,end])=>assessRound(score,events).pass;
  assert.equal(check(),false);
  const fast={...end,at:11870};
  assert.equal(check(undefined,[...clicks,fast]),true);
  assert.equal(check(undefined,[...clicks.slice(1),fast]),false);
  assert.equal(check("30 hits 1 misses 1800ms 10000",[...clicks,fast]),false);
  assert.equal(check("30 hits 0 misses 2000ms 10000",[...clicks,{...fast,at:12010}]),false);
});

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
