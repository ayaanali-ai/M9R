import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ESLint } from "eslint";

const scripts = JSON.parse(readFileSync("package.json","utf8")).scripts;

test("tracking changes select only named offline Rust cases for early feedback",async()=>{
  const { trackingCases, plan }=await import("./verify.mjs");
  const files=["native-input-host/src/eyes_capture.rs","native-input-host/src/marker_scale.rs"];
  const names=trackingCases(files);
  assert.ok(names.includes("eyes::capture::readback_age_uses_microseconds_and_ignores_unavailable_clocks"));
  assert.ok(names.some(n=>n.endsWith("::transition_frames_never_dispatch_or_replace_the_original_marker")));
  assert.ok(!names.some(n=>n.includes("live_marker_round")));
  assert.deepEqual(trackingCases(["scripts/verify.mjs"]),[]);
  assert.equal(plan(files),null);
});

test("installed round joins independent score, dispatch and cursor evidence and keeps failed attempts",async()=>{
  const { evaluate, batchPass }=await import("./round-report.mjs");
  const iso=t=>new Date(t).toISOString();
  const log=iso(1000)+" Notch @codex In disposable Chrome window M9R8G1-123 - \n"+iso(5200)+" T77 completed 30/30";
  const windows=[{kind:"opened",title:"M9R8G1-123 - Google Chrome",at:900},
    {kind:"last-chrome",ledger:true,score:"30 hits 0 misses 1800ms 3000",at:5300}];
  const calls=[["m9r_stage_app",1100,1500],["m9r_computer_program",2700,4900],["m9r_result",5000,5100]]
    .map(([tool,a,b])=>({taskId:"T77",tool,receivedAt:iso(a),respondedAt:iso(b),outcome:"ok"}));
  Object.assign(calls[1],{markerRequested:31,markerSent:31});
  const frames=Array.from({length:31},(_,x)=>({phase:"waypoint",agentId:"a",agentLabel:"Codex",action:"click",x,y:2,at:3000+60*x}));
  frames.push({...frames.at(-1),phase:"rendered",at:4830});
  const input={agent:"codex",log,windows,calls,frames};
  const upfront={...input,log:log.replace("In disposable Chrome window M9R8G1-123",'/view chrome 42 "M9R8G1-123"'),
    windows:[{...windows[0],h:42},windows[1]],calls:calls.slice(1)};
  assert.equal(evaluate(upfront).pass,true);
  assert.equal(evaluate(upfront).requestToProgramMs,1700);
  for(const change of [{windows},{calls},{calls:calls.slice(2)},{log},{frames:frames.slice(0,-1)}])
    assert.equal(evaluate({...upfront,...change}).pass,false);
  const result=evaluate(input);
  assert.equal(result.pass,true);
  assert.deepEqual(result.phasesMs,[100,400,1200,300]);
  assert.equal(result.firstMs,2000);
  for(const override of [{agent:"claude"},{log:""},{windows:windows.slice(0,1)},{calls:calls.slice(1)},
    {calls:[...calls,calls[1]]},{frames:frames.slice(0,-1)},{log:log.replace("123","124")},
    {calls:calls.map(c=>({...c,markerSent:30}))}])assert.equal(evaluate({...input,...override}).pass,false);
  const rows=Array.from({length:6},(_,i)=>({...result,task:"T"+i,agent:i%2?"claude":"codex"}));
  assert.equal(batchPass(rows),true);
  assert.equal(batchPass(rows.slice(1)),false);
  assert.equal(batchPass([...rows,{pass:false}]),false);
  assert.equal(batchPass([...rows,rows[0]]),false);
});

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
