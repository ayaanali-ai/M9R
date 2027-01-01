import test from "node:test";
import assert from "node:assert/strict";
import {channel} from "node:diagnostics_channel";
import {spawnSync} from "node:child_process";
import {traceDispatch,traceTurn} from "../src/lib/native/latency-telemetry.ts";
import {parseStreamLine} from "../src/lib/native/live-session-core.ts";

test("dev trace correlates concurrent commands without disclosing prompts, images or request ids",()=>{
  const events=[],capture=row=>events.push(row),bus=channel("m9r.turn");
  bus.subscribe(capture);
  try{
    traceTurn("command-received",undefined,"private-id");
    traceTurn("command-received",undefined,"other");
    const image="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
    traceDispatch({taskId:"T72",provider:"codex",prompt:"private🌱",image},"private-id","warm");
    parseStreamLine(JSON.stringify({type:"system",subtype:"init",session_id:"secret",tools:["foo","bar"]}));
    assert.equal(events[0].request,events[2].request);
    assert.notEqual(events[1].request,events[2].request);
    assert.deepEqual(events[2].image,{width:1,height:1,bytes:24});
    assert.equal(events[2].promptBytes,11);
    assert.equal(events[3].schemas,2);
    assert.doesNotMatch(JSON.stringify(events),/private|secret|iVBOR|foo/);
  }finally{bus.unsubscribe(capture);}
});
test("fast verification rejects missing selections and non-test inputs",()=>{
  for(const args of [[],["package.json"]]){
    const result=spawnSync(process.execPath,["scripts/verify-fast.mjs",...args],{encoding:"utf8",windowsHide:true});
    assert.equal(result.status,1);
    assert.match(result.stderr,/Usage: npm run verify:fast|Specify repository test files/);
  }
});
