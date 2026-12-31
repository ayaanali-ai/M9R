// Read existing installed acceptance witnesses only. No browser or provider calls.
import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assessRound } from "./verify.mjs";

export function evaluate({agent,log,windows,calls,frames}) {
  const upfront=/^(\S+) Notch @(codex|claude) \/view chrome (\d+) "([^"]+)" /i.exec(log);
  const sent=upfront??/^(\S+) Notch @(codex|claude) In disposable Chrome window (\S+) /i.exec(log);
  const receipt=/^(\S+) (T\d+) (\w+)/m.exec(log);
  const task=receipt?.[2];
  const fail=reason=>({agent,task,pass:false,reason});
  const opened=windows.find(w=>w.kind==="opened");
  const end=windows.find(w=>w.kind==="last-chrome");
  if(!sent || sent[2].toLowerCase()!==agent || opened?.title?.split(" ")[0]!== (upfront?sent[4]:sent[3])
    || (upfront && String(opened?.h)!==sent[3])
    || !receipt || receipt[3]!=="completed" || end?.ledger!==true) return fail("incomplete journey");
  const sentAt=Date.parse(sent[1]), done=Date.parse(receipt[1]);
  const own=calls.filter(c=>c.taskId===task && Date.parse(c.receivedAt)>=sentAt && Date.parse(c.receivedAt)<=done);
  const [stage,program,result]=upfront?[null,...own]:own;
  if((upfront?own.length!==2:own.length!==3 || stage.tool!=="m9r_stage_app") || program.tool!=="m9r_computer_program"
    || result.tool!=="m9r_result" || own.some(c=>c.outcome!=="ok")
    || program.markerRequested!==31 || program.markerSent!==31) return fail("unexpected tool path or click count");
  const score=/^30 hits 0 misses (\d+)ms (\d+)$/.exec(end.score);
  if(!score)return fail("missing perfect Chrome score");
  const start=Number(score[2]), finish=start+Number(score[1]);
  const times=[opened.at,sentAt,...(stage?[Date.parse(stage.receivedAt),Date.parse(stage.respondedAt)]:[]),
    Date.parse(program.receivedAt),start,finish,Date.parse(program.respondedAt),
    Date.parse(result.receivedAt),Date.parse(result.respondedAt),done,end.at];
  if(times.some((t,i)=>!Number.isSafeInteger(t) || (i && t<times[i-1]))) return fail("inconsistent clock or task");
  const trace=frames.filter(e=>e.agentLabel?.toLowerCase()===agent && e.action==="click" &&
    e.at>=sentAt && e.at<=Math.max(end.at,finish+10000));
  if(trace.some(e=>!e.agentId || ![e.x,e.y,e.at].every(Number.isFinite)))return fail("invalid trace");
  const proof=assessRound(end.score,trace);
  const p=program.markerProfile;
  return {agent,task,...proof,firstMs:start-sentAt,receiptMs:done-sentAt,
    ...(upfront?{requestToProgramMs:times[2]-sentAt,programToFirstMs:start-times[2]}:
      {phasesMs:times.slice(2,6).map((t,i)=>t-times[i+1])}),
    ...(p && {capture:Object.fromEntries(["frames","staleFrames","readUs","mapUs","patchUs","ageSamples","ageTotalUs","maxAgeUs","detectUs","inputUs"]
      .filter(key=>Number.isSafeInteger(p[key])).map(key=>[key,p[key]]))})};
}

export function batchPass(rows) {
  return rows.every(r=>r.pass && r.task) && new Set(rows.map(r=>r.task)).size===rows.length
    && ["claude","codex"].every(agent=>rows.filter(r=>r.agent===agent).length>=3);
}

if(resolve(process.argv[1]??"")===fileURLToPath(import.meta.url)){
  const label=process.argv[2];
  if(process.argv.length!==3 || !/^[\w-]+$/.test(label))throw Error("Usage: node scripts/round-report.mjs <batch-label>");
  const root=process.env.M9R_HOME || join(homedir(),".m9r");
  const dir=".workcache/14a";
  const read=path=>readFileSync(path,"utf8");
  const lines=s=>s.split(/\r?\n/).filter(Boolean).map(l=>JSON.parse(l));
  const frames=lines(read(join(root,"cursor-overlay-debug.log")).split(/\r?\n/).filter(l=>l.startsWith('{"phase":')).join("\n"));
  const calls=lines(read(join(root,"mcp-calls.log")).split(/\r?\n/).filter(l=>l.startsWith("[mcp-call] ")).map(l=>l.slice(11)).join("\n"));
  const runs=new Map();
  for(const file of readdirSync(dir)){
    const match=/^(.+)-(codex|claude)-(\d+)\.(log|windows)$/.exec(file);
    if(match?.[1]===label)runs.set(file.slice(0,file.lastIndexOf(".")),match[2]);
  }
  const rows=Array.from(runs,([name,agent])=>{
    try{
      const path=join(dir,name);
      return evaluate({agent,log:read(path+".log"),windows:lines(read(path+".windows")),calls,frames});
    }catch{return {agent,pass:false,reason:"missing or malformed evidence"};}
  });
  const pass=batchPass(rows);
  console.log(JSON.stringify({label,pass,attempts:rows.length,phases:["beforeStage","stage","betweenTools","programToFirstHit"],rows},null,2));
  if(!pass)process.exitCode=1;
}
