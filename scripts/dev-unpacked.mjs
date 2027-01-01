import {execFileSync,execFile} from "node:child_process";
import {promisify} from "node:util";
import {devReady} from "./dev-readiness.mjs";
import {copyFileSync,createWriteStream,existsSync,mkdirSync,readFileSync,realpathSync} from "node:fs";
import {createHash,randomUUID} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import {homedir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {channel} from "node:diagnostics_channel";
import {encodePreview} from "./dev-preview.mjs";

const smoke=process.argv[2]==="--smoke";
if(process.platform!=="win32" || process.argv.length!==(smoke?3:2))
  throw Error("Windows: npm run dev:unpacked [-- --smoke]");
const started=performance.now();
const source=join(homedir(),".m9r","bin");
const home=join(process.env.LOCALAPPDATA,"M9R-Unpacked",smoke?"smoke":"dev");
const bin=join(home,"bin"),cli=resolve(".workcache","unpacked-cli");
mkdirSync(bin,{recursive:true});
for(const dir of [home,bin])if(realpathSync(dir).toLowerCase()!==dir.toLowerCase())throw Error("Unexpected dev profile junction");
const manifest="m9r-build-info.json";
const info=JSON.parse(readFileSync(join(source,manifest),"utf8"));
const hash=file=>createHash("sha256").update(readFileSync(file)).digest("hex");
const host="m9r-native-input-host.exe";
for(const file of [host,"m9r-overlay.exe",manifest]){
  const src=join(source,file),dest=join(bin,file);
  const expected=file===manifest?hash(src):info.artifacts[file];
  if(hash(src)!==expected)throw Error("Installed artifact mismatch: "+file);
  if(existsSync(dest)){
    if(realpathSync(dest).toLowerCase()!==dest.toLowerCase())throw Error("Unexpected file link");
    if(hash(dest)===expected)continue;
  }
  copyFileSync(src,dest);
  if(hash(dest)!==expected)throw Error("Dev artifact mismatch: "+file);
}
function checkOverlay(){
  if(smoke)return;
  const running=JSON.parse(execFileSync(join(bin,host),["--overlay-processes"],{encoding:"utf8",windowsHide:true,timeout:5000}));
  if(Array.isArray(running)?running.length:running)throw Error("Quit the active Notch before launching the isolated one, or use --smoke.");
}
const options={encoding:"utf8",windowsHide:true,timeout:10000};
const powershell=join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
const inventory=["-NoProfile","-NonInteractive","-Command",
  "Get-Process -Name m9r-overlay,m9r-web-broker -ErrorAction SilentlyContinue | Select-Object Id,Path,ProcessName | ConvertTo-Json -Compress; exit 0"];
const rows=text=>text.trim()?[JSON.parse(text)].flat():[];
function stopInstalled(){
  const processes=rows(execFileSync(powershell,inventory,options));
  for(const p of processes){
    const file=p.ProcessName.toLowerCase()+".exe",exe=p.Path;
    if(!exe||![join(source,file),...(file==="m9r-overlay.exe"?[join(bin,file)]:[])].some(path=>path.toLowerCase()===exe.toLowerCase())||hash(exe)!==info.artifacts[file])
      throw Error("Unverified or already running dev instance. Close its owning terminal before retrying.");
  }
  const engine=join(source,"m9r-engine.exe");
  if(processes.some(p=>p.ProcessName.toLowerCase()==="m9r-web-broker")){
    if(hash(engine)!==info.artifacts["m9r-engine.exe"])throw Error("Installed engine integrity mismatch");
    execFileSync(engine,["web","broker-update","stop"],{...options,timeout:60000});
  }
  for(const p of processes)if(p.ProcessName.toLowerCase()==="m9r-overlay")
    execFileSync(p.Path,["--m9r-update-shutdown"],options);
  execFileSync(powershell,["-NoProfile","-NonInteractive","-Command",
    "Get-Process -Name m9r-overlay,m9r-web-broker -ErrorAction SilentlyContinue | Wait-Process -Timeout 8 -ErrorAction Stop; exit 0"],options);
  if(rows(execFileSync(powershell,inventory,options)).length)throw Error("Installed broker or overlay still running. Do not submit.");
  checkOverlay();
}
const base="http://127.0.0.1:47822";
const health=async()=>fetch(base+"/health",{redirect:"error",signal:AbortSignal.timeout(2500)})
  .then(r=>r.json()).catch(error=>{if(error.cause?.code==="ECONNREFUSED")return null;throw error;});
if(!smoke){
  if(process.env.M9R_HOME||process.env.M9R_WEB_BROKER_PORT)throw Error("Use a normal PowerShell without M9R profile overrides.");
  const old=await health();
  if(old){
    const owner=JSON.parse(execFileSync(powershell,["-NoProfile","-NonInteractive","-Command",
      "$ErrorActionPreference='Stop'; $p=(Get-NetTCPConnection -LocalPort 47822 -State Listen -LocalAddress 127.0.0.1).OwningProcess; Get-CimInstance Win32_Process -Filter ('ProcessId='+$p) | Select-Object ExecutablePath,CommandLine,ProcessId | ConvertTo-Json -Compress"],options));
    if(old.broker!=="alive"||owner.ExecutablePath?.toLowerCase()!==process.execPath.toLowerCase()||
      !/^(?:"[^"]*\\node.exe"|node(?:\.exe)?)\s+scripts[\\/]dev-unpacked\.mjs$/i.test(owner.CommandLine))
      throw Error("Unrecognized listener on 47822. Refusing shutdown.");
    const stop=await fetch(base+"/web/shutdown",{method:"POST",redirect:"error",signal:AbortSignal.timeout(5000),
      headers:{"x-m9r-key":readFileSync(join(home,"web-owner.key"),"utf8").trim(),"content-type":"application/json"},body:"{}"});
    if(!stop.ok)throw Error("Previous dev broker refused shutdown.");
    for(let i=0;i<100;i++){
      try{process.kill(owner.ProcessId,0);}catch(e){if(e.code==="ESRCH")break;throw e;}
      await sleep(200);
    }
    if(await health()||rows(execFileSync(powershell,["-NoProfile","-NonInteractive","-Command",
      "Get-Process -Id "+Number(owner.ProcessId)+" -ErrorAction SilentlyContinue | Select-Object Id | ConvertTo-Json; exit 0"],options)).length)
      throw Error("Previous dev broker did not exit.");
  }
  stopInstalled();
}
const expected=Date.now()+"-"+randomUUID();
process.env.M9R_DEV_BUILD_ID=expected;
Object.assign(process.env,{M9R_HOME:home,M9R_WEB_BROKER_PORT:smoke?"47823":"47822",
  M9R_NO_BROKER_WATCHDOG:"1",M9R_PROJECT_ROOT:process.cwd(),M9R_CLI_OUTPUT_DIR:cli});
delete process.env.M9R_FEED;
execFileSync(process.execPath,["scripts/build-cli.mjs"],{stdio:"inherit",windowsHide:true});
checkOverlay();
console.log("Unpacked CLI built. Await Notch startup.",Math.round(performance.now()-started),"ms",home);
Object.defineProperty(globalThis,"m9rDevEncoder",{value:encodePreview});
const trace=createWriteStream(join(home,"turn-trace.ndjson"),{flags:"a"});
trace.on("error",error=>console.error("Turn trace unavailable",error.message));
const starts=new Map(), sends=new Map();
const signals=new Map();
let boot;
channel("m9r.dev.boot").subscribe(check=>{boot=check;});
channel("m9r.turn").subscribe(row=>{
  const {taskId,phase,at,request}=row;
  if(phase==="claude-mcp-warm"||phase==="codex-mcp-warm"){
    if(row.ready&&row.schemas>0)signals.set(phase,row);else signals.delete(phase);
  }
  if(starts.size>512)starts.clear();
  if(sends.size>512)sends.clear();
  if(request&&phase==="command-received")starts.set(request,at);
  if(taskId&&phase==="dispatch")sends.set(taskId,{received:starts.get(request),seen:new Set()});
  const turn=sends.get(taskId);
  if(turn&&/stdin|turn-start/.test(phase))turn.sent=at;
  if(turn&&/delta|tool/.test(phase)){
    if(turn.seen.has(phase))return;
    turn.seen.add(phase);
  }
  const line=JSON.stringify({...row,fromCommandMs:turn?.received?at-turn.received:null,
    fromCliMs:turn?.sent?at-turn.sent:null,providerTTFT:null});
  console.log("turn-trace",line);
  trace.write(line+"\n");
});
await import(pathToFileURL(join(cli,"m9r-web-broker.cjs")).href);
if(!smoke){
  const deadline=Date.now()+90000;
  for(;;){
    if(Date.now()>deadline)throw Error("NOT READY: check overlay heartbeat and provider connections. Do not submit.");
    await new Promise(resolve=>setTimeout(resolve,300));
    if(!boot||signals.size!==2)continue;
    let state;
    try{state=boot();}catch(error){if(error.code==="ENOENT")continue;throw error;}
    if(!state.sessions||!state.overlay)continue;
    const running=rows((await promisify(execFile)(powershell,inventory,options)).stdout);
    const identity=running.length===1&&running[0].Id===state.pid&&
      running[0].Path?.toLowerCase()===join(bin,"m9r-overlay.exe").toLowerCase();
    if(!identity)throw Error("NOT READY: unexpected broker or Notch process. Do not submit.");
    const live=await health();
    if(!live?.ok||live.buildId!==expected||live.brokerPid!==process.pid)throw Error("Stale or unverified dev broker.");
    const fresh={...boot(),expected,buildId:live.buildId,claude:signals.get("claude-mcp-warm")?.model,codex:signals.get("codex-mcp-warm")?.model};
    if(!devReady(signals,fresh,identity)||fresh.pid!==state.pid)continue;
    console.log("Build",expected,"Claude",fresh.claude,signals.get("claude-mcp-warm").effort??"provider default","Codex",fresh.codex,signals.get("codex-mcp-warm").effort??"provider default");
    console.log("UNPACKED DEV BUILD READY (pre-warm complete)");
    break;
  }
}
