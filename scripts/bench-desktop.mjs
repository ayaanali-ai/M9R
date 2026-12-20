// Run after live pill trials: node scripts/bench-desktop.mjs <ISO-start> <Chrome-task-id> ...
// Say "skip ad" during a skippable YouTube ad, "volume up", or ask for Chrome -> YouTube -> search -> verify.
// Pass every attempted workflow ID, including failures. No provider calls or synthesized input.
import {DatabaseSync} from "node:sqlite";
import {homedir} from "node:os";
import {join} from "node:path";
import {readFileSync} from "node:fs";
const [start,...ids]=process.argv.slice(2),live=start==="--live",since=live?Date.now():Date.parse(start);
const root=process.env.M9R_HOME||join(homedir(),".m9r");
if(live){
  const seconds=Number(ids.shift());
  if(!Number.isInteger(seconds)||seconds<1||seconds>3600)throw Error("Use --live <seconds 1-3600>");
  console.error("Collecting real pill trials for "+seconds+"s. Say 'volume up' or 'skip ad' on a skippable ad. For each workflow say 'In Chrome, open YouTube and verify the search field.' Allow completion before the next trial.");
  await new Promise(resolve=>setTimeout(resolve,seconds*1000));
}
if(!Number.isFinite(since)||ids.some(id=>!/^T\d+$/.test(id)))throw Error("Expected ISO-start and optional Chrome task IDs");
function log(file,prefix){
  return readFileSync(join(root,file),"utf8").split(/\r?\n/).filter(s=>s.startsWith(prefix)).map(s=>JSON.parse(s.slice(prefix.length)));
}
function report(name,runs){
  const stats=key=>{
    const v=runs.map(r=>r[key]).filter(Number.isFinite).sort((a,b)=>a-b);
    return v.length?{n:v.length,p50:v[Math.ceil(v.length*.5)-1],p95:v[Math.ceil(v.length*.95)-1]}:null;
  };
  console.log(JSON.stringify({name,n:runs.length,successRate:runs.length?runs.filter(r=>r.ok).length/runs.length:null,
    endToEndMs:stats("endToEndMs"),dispatchMs:stats("elapsedMs"),planningCalls:stats("turns"),providerTurns:stats("providerTurns")}));
}
const events=log("broker.log","[voice-director] ").filter(e=>Date.parse(e.at)>=since && e.event==="local_command");
for(const name of ["skip ad","volume up"])report(name,events.filter(e=>e.command===name).map(e=>({...e,providerTurns:0})));
const calls=log("mcp-calls.log","[mcp-call] ");
const db=new DatabaseSync(join(root,"state.db"),{readOnly:true});
try{
  const {tasks}=JSON.parse(db.prepare("SELECT value FROM kv WHERE id=1").get().value);
  if(live)for(const task of tasks){
    if(Date.parse(task.createdAt)>=since && task.from==="you" && task.goal?.toLowerCase().includes("in chrome, open youtube"))ids.push(task.id);
  }
  report("Chrome/YouTube", [...new Set(ids)].map(id=>{
    const task=tasks.find(t=>t.id===id && Date.parse(t.createdAt)>=since);
    if(!task)throw Error("No recorded task in range for "+id);
    const tools=calls.filter(c=>c.taskId===id && c.tool!=="m9r_result"),plan=tools[0];
    const providerTurns=task.providerUsage?.samples.length+task.providerUsage?.droppedSamples;
    return {turns:tools.length,providerTurns,endToEndMs:Date.parse(task.receipt?.updatedAt)-Date.parse(task.createdAt),
      elapsedMs:tools.length===1 && plan.youtubePlan?plan.durationMs:null,
      ok:tools.length===1 && plan.youtubePlan && plan.outcome==="ok" && providerTurns===1 && task.completion?.status==="completed" && task.receipt?.state==="completed"};
  }));
}finally{db.close();}
