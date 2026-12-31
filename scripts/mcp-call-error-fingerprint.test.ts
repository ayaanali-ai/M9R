import assert from "node:assert/strict";
import test from "node:test";
import { markMcpBrokerRequest, markMcpBrokerResponse, phaseSplit, traceMcpCall } from "../src/lib/native/computer-use-latency";

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("marker diagnostics distinguish requested clicks from native sends without coordinates",async()=>{
 const logs:string[]=[];
 await traceMcpCall("m9r_computer_program",{steps:[{followMarker:{count:18,area:[12345,0,900,400]}}]},
   async()=>({content:[{type:"text",text:JSON.stringify({timings:{marker:{sent:17,last:[12345,1],profile:{frames:64,waitUs:73219,readUs:231,mapUs:198,patchUs:10,ageSamples:3,ageTotalUs:60,maxAgeUs:35,staleFrames:4,detectUs:117,scaled:13,private:"omit",inputUs:-5}}}})}]}),line=>logs.push(line));
 assert.match(logs[0],/"markerRequested":18/);
 assert.match(logs[0],/"markerSent":17/);
 assert.deepEqual(JSON.parse(logs[0].slice(logs[0].indexOf("{"))).markerProfile,
   {frames:64,waitUs:73219,readUs:231,mapUs:198,patchUs:10,ageSamples:3,ageTotalUs:60,maxAgeUs:35,staleFrames:4,detectUs:117,scaled:13});
 assert.doesNotMatch(logs[0],/"area"|"last"|\[12345,/);
});
import { appendCappedLog } from "../src/lib/native/capped-log";

// Section 3B-2: the observe tool-error rate could not be root-caused from mcp-calls.log because a failing call recorded only its
// byte size. Two different messages of the same size are indistinguishable, and the size alone cannot name the throw site. The
// log keeps the fingerprint alongside a bounded and sanitized diagnostic.

async function logged(error: string): Promise<Record<string, unknown>> {
  const lines: string[] = [];
  const body = { error };
  await traceMcpCall("m9r_computer_observe", {}, async () => ({
    content: [{ type: "text", text: JSON.stringify(body) }], structuredContent: body, isError: true,
  }), (line) => lines.push(line));
  assert.equal(lines.length, 1);
  return JSON.parse(lines[0]!.slice(lines[0]!.indexOf("{"))) as Record<string, unknown>;
}

test("a tool-error call records a stable message fingerprint and a bounded diagnostic", async () => {
  const a = await logged("Attach or launch the exact app with m9r_stage_app and pass its current appWindowHandle.");
  const again = await logged("Attach or launch the exact app with m9r_stage_app and pass its current appWindowHandle.");
  const other = await logged("The desktop broker returned invalid capture dimensions.");
  assert.match(String(a.errorFingerprint), /^[0-9a-f]{8}$/);
  assert.equal(a.errorFingerprint, again.errorFingerprint, "the same message always yields the same fingerprint");
  assert.notEqual(a.errorFingerprint, other.errorFingerprint, "different messages are distinguishable");
  assert.match(String(a.errorMessage), /^Attach or launch/);
  assert.equal(a.errorCode,"tool-error");
});

test("ids and counts inside a message do not split one failure into many fingerprints", async () => {
  const one = await logged("Stage preview-agent-0123456789abcdef0123 has 3 popups.");
  const two = await logged("Stage preview-agent-fedcba9876543210fedc has 7 popups.");
  assert.match(String(one.errorFingerprint), /^[0-9a-f]{8}$/);
  assert.equal(one.errorFingerprint, two.errorFingerprint);
});

test("a successful call carries no fingerprint", async () => {
  const lines: string[] = [];
  await traceMcpCall("m9r_computer_observe", {}, async () => ({ content: [{ type: "text", text: "{}" }], structuredContent: {} }), (l) => lines.push(l));
  assert.equal("errorFingerprint" in JSON.parse(lines[0]!.slice(lines[0]!.indexOf("{"))), false);
});

test("Section 6-1: a call that reached the broker records its pre-broker, broker and post-broker split (numbers only)", async () => {
  const lines: string[] = [];
  await traceMcpCall("m9r_computer_observe", {}, async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
    markMcpBrokerRequest();
    await new Promise((resolve) => setTimeout(resolve, 15));
    markMcpBrokerResponse();
    await new Promise((resolve) => setTimeout(resolve, 15));
    return { content: [{ type: "text", text: "{}" }], structuredContent: {} };
  }, (line) => lines.push(line));
  const record = JSON.parse(lines[0]!.slice(lines[0]!.indexOf("{"))) as { preBrokerMs: number; brokerMs: number; postBrokerMs: number };
  assert.ok(record.preBrokerMs >= 10 && record.brokerMs >= 10 && record.postBrokerMs >= 10, JSON.stringify(record));
});

test("Section 6-1: a call that never reached the broker carries no split, and the split helper tolerates missing stamps", () => {
  assert.deepEqual(phaseSplit(new Date().toISOString(), undefined, undefined), {});
  const base = Date.parse("2026-12-12T00:00:00.000Z");
  const split = phaseSplit(new Date(base).toISOString(), new Date(base + 1_300).toISOString(), new Date(base + 2_000).toISOString());
  assert.equal(split.preBrokerMs, 1_300);
  assert.equal(split.brokerMs, 700);
});

test("mcp-calls.log retains coded handler and tool failures without credentials", async () => {
  const dir = mkdtempSync(join(tmpdir(),"m9r-errors-"));
  try {
    const path = join(dir,"mcp-calls.log");
    const log = (line:string) => appendCappedLog(path,line);
    const error = Object.assign(new Error("Access denied Bearer private123\nsecret=abcdef " + "x".repeat(800)),{code:"E_AUTH"});
    await assert.rejects(traceMcpCall("m9r_inbox",{},async()=>{throw error;},log),error);
    await traceMcpCall("m9r_result",{},async()=>({content:[],isError:true,
      structuredContent:{error:{code:409,message:"Already settled"}}}),log);
    const raw=readFileSync(path,"utf8");
    assert.doesNotMatch(raw,/private123|abcdef/);
    const [a,b]=raw.trim().split("\n").map(l=>JSON.parse(l.slice(l.indexOf("{"))));
    assert.equal(a.errorCode,"E_AUTH");
    assert.match(a.errorMessage,/^Access denied/);
    assert.ok(a.errorMessage.length<=512);
    assert.deepEqual([b.errorCode,b.errorMessage],[409,"Already settled"]);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test("benchmark distinguishes verified Chrome YouTube plans without logging URLs or text",async()=>{
  const lines:string[]=[];
  await traceMcpCall("m9r_computer_program",{appId:"chrome",steps:[{navigate:"https://www.youtube.com/"},{verify:{role:"edit",label:"private"}}]},async()=>({content:[]}),s=>lines.push(s));
  assert.match(lines[0]!,/"youtubePlan":true/);assert.doesNotMatch(lines[0]!,/private|https/);
});
