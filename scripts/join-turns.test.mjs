import test from "node:test";
import assert from "node:assert/strict";
import {joinTurns} from "./bench/join-turns.mjs";

test("T1271 completion and ack cannot claim first clause or peer audio",()=>{
 const mark=(ms,stage)=>({ms,stage,taskId:"T1271",runId:"r",utteranceId:"u"});
 const queue=(ms,id)=>({ms,event:"turn_queued",taskId:"T1271",id});
 const rows=joinTurns([mark(178545,"provider_send"),mark(181129,"first_provider_event"),mark(182317,"first_tool"),queue(182319,"T1271-ack"),queue(196764,"final")],[{kind:"level",id:"final",at:197000}]);
 assert.deepEqual(rows.map(r=>r.providerClause),[null,null]);
 assert.deepEqual(rows.map(r=>r.kind),["ack","completion"]);
});
test("reused dialogue task IDs separate attempts, releases and playback",()=>{
 const mark=(ms,stage,runId)=>({ms,stage,runId,taskId:"conversation-x",utteranceId:runId});
 const q=ms=>({ms,event:"turn_queued",id:"conversation-x",taskId:"conversation-x"});
 const rows=joinTurns([mark(0,"provider_send","a"),mark(10,"first_provider_event","a"),q(20),mark(40,"provider_send","b"),mark(60,"first_provider_event","b"),q(90)],[{kind:"level",id:"conversation-x",at:100}]);
 assert.deepEqual(rows.map(r=>[r.provider,r.providerClause,r.level]),[[10,10,null],[20,30,10]]);
});
