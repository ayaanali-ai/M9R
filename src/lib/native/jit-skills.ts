import {readFile,rename,unlink,writeFile} from "node:fs/promises";
import {createHash,randomUUID} from "node:crypto";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {reflexSchema,type Reflex} from "./eyes";

type Target={pid:number;windowId:string;processGeneration:string};
type Owner={root:string;sessionId:string;handle:string;goal:string};
type Context=Owner&{target:Target;appWindowHandle:string;taskId?:string};
type Stats={hits:number;successes:number;consecutiveFailures:number;medianLatencyMs:number;lastUsedAt:number;createdAt:number};
type Routine={id:string;signature:{appId:string;urlHostPattern?:string;intentPattern:string};params:string[];
 program:object[];stats:Stats;samples:number[]};
type Database={version:3;skills:Record<string,{generation:string;steps:Reflex["steps"]}>;routines:Record<string,Routine>};
const writers=new Map<string,Promise<void>>();
async function database(file:string):Promise<Database>{
 const empty:Database={version:3,skills:{},routines:{}};
 try{
   const data=JSON.parse(await readFile(file,"utf8"));
   if([2,3].includes(data?.version)&&data.skills&&typeof data.skills==="object"&&!Array.isArray(data.skills)){
     return {version:3,skills:data.skills,routines:data.version===3&&data.routines&&typeof data.routines==="object"&&!Array.isArray(data.routines)?data.routines:{}};
   }
 }catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT"&&!(e instanceof SyntaxError))throw e;}
 return empty;
}
export function change(file:string,action:(db:Database)=>boolean){
 const done=(writers.get(file)??Promise.resolve()).catch(()=>undefined).then(async()=>{
    const db=await database(file);
    if(!action(db))return;
    const rows=Object.values(db.routines).sort((a,b)=>b.stats.lastUsedAt-a.stats.lastUsedAt);
    for(const row of rows.slice(Math.max(0,200-Object.keys(db.skills).length)))delete db.routines[row.id];
    const tmp=file+"."+randomUUID()+".tmp";
    try{
      await writeFile(tmp,JSON.stringify(db),{flag:"wx",mode:0o600});
      for(let i=0;;i++){
        try{await rename(tmp,file);break;}
        catch(e){
          if(i>=4||!["EPERM","EBUSY","EACCES"].includes((e as NodeJS.ErrnoException).code??""))throw e;
          await delay(10*2**i);
        }
      }
    }finally{await unlink(tmp).catch(()=>undefined);}
 }).finally(()=>{if(writers.get(file)===done)writers.delete(file);});
 writers.set(file,done);
 return done;
}
// Persist templates, never handles, input strings or authority. Only a live verified
// binding can authorize a lookup. Reconstruct exclusively from the in-memory trace.
type Binding={file:string;session:string;target:Target;attachment:string;taskId?:string;before:string;after:string;routine:Routine};
const live=new Map<string,Binding>();
const session=(o:Omit<Owner,"goal">)=>JSON.stringify([o.root,o.handle,o.sessionId]);
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0,32);
const normalized=(s:string)=>s.trim().replace(/\s+/g," ");
const privatePart=/(?:auth|token|passwd|password|login|checkout|payment|secret|credential|sign-in|api[_-]?key)/i;
export function forgetRoutines(root:string,handle:string){
 for(const [key,b] of live)if(b.file===join(root,"skills.json")&&JSON.parse(b.session)[1]===handle)live.delete(key);
}
export async function compileTrace(c:Context,plan:Reflex,reply:Record<string,unknown>){
 if(!reply.ok||reply.completedSteps!==plan.steps.length||plan.steps.length<2||plan.pixel||plan.control||plan.windowTitle)return;
 const evidence=(reply.timings as {steps?:{effect:string}[]}|undefined)?.steps;
 if(evidence?.length!==plan.steps.length||evidence.at(-1)?.effect!=="verified")return;
 const goal=normalized(c.goal.split("\nRoom (")[0]!);
 if(!goal||goal.length>512||privatePart.test(goal))return;
 let param="",slot="",host="";
 const program:object[]=[];
 for(const s of plan.steps){
   if("navigate" in s||"waitForUrlMatch" in s){
     const field="navigate" in s?"navigate":"waitForUrlMatch";
     const value="navigate" in s?s.navigate:s.waitForUrlMatch;
     const url=new URL(value);
     if(url.protocol!=="https:"||url.hash||url.username||url.password||url.searchParams.size>1||privatePart.test(value))return;
     if(host&&host!==url.host)return;
     host=url.host;
     const [pair]=url.searchParams;
     const q=pair?.[1];
     const literal=goal.includes(value);
     const dynamic=literal?value:q;
     if(!dynamic||!goal.includes(dynamic)||(param&&param!==dynamic))return;
     param=dynamic;slot=literal?"url":"query";
     if(!literal&&pair)url.searchParams.set(pair[0],"{{query}}");
     program.push({[field]:literal?"{{url}}":url.href.replace("%7B%7Bquery%7D%7D","{{query}}")});
   }else if("reflex" in s&&s.reflex==="find_in_page"){
     if(param&&param!==s.args.text)return;
     param=s.args.text;slot="text";
     program.push({reflex:s.reflex,args:{text:"{{text}}"}});
   }else if("reflex" in s&&["focus_window","scroll","zoom_reset","dismiss_escape"].includes(s.reflex)){
     program.push(s);
   }else if("verify" in s||"waitFor" in s||"waitForControl" in s||"uiaFocus" in s){
     const q="verify" in s?s.verify:"waitFor" in s?s.waitFor:"waitForControl" in s?s.waitForControl:s.uiaFocus;
     if(q.value!==undefined||privatePart.test(JSON.stringify(q)))return;
     const name=q.label??("name" in q?q.name:undefined);
     if(name&&goal.includes(name)&&name!==param){
       if(param||"uiaFocus" in s)return;
       param=name;slot="target";
     }
     program.push(JSON.parse(JSON.stringify(s,(_,v)=>param&&v===param?"{{"+slot+"}}":v)));
   }else return;
 }
 const last=plan.steps.at(-1)!;
 if(!("verify" in last||"waitForUrlMatch" in last))return;
 if("waitForUrlMatch" in last&&!program.some(s=>"navigate" in s&&s.navigate===(program.at(-1) as {waitForUrlMatch:string}).waitForUrlMatch))return;
 if(!param||param.length<2||param.includes("{{")||goal.split(param).length!==2||JSON.stringify(program).includes(param))return;
 const [before,after]=goal.split(param) as [string,string];
 if(!before.trim())return;
 const signature={appId:plan.appId??hash([c.handle,c.target.processGeneration]),urlHostPattern:host||undefined,
    intentPattern:hash([before,after])+":"+slot};
 const id=hash([signature,program]);
 const now=Date.now(),file=join(c.root,"skills.json");
 const routine:Routine={id,signature,program,params:[slot],samples:[],stats:{hits:0,successes:1,consecutiveFailures:0,medianLatencyMs:0,lastUsedAt:now,createdAt:now}};
 const key=session(c)+id;
 const binding={file,session:session(c),target:c.target,attachment:c.appWindowHandle,taskId:c.taskId,before,after,routine};
 live.set(key,binding);
 while(live.size>200)live.delete(live.keys().next().value!);
 try{
   await change(file,db=>{
     if(live.get(key)!==binding)return false;
     const prior=db.routines[id];
     if(prior){routine.stats={...prior.stats,consecutiveFailures:0,lastUsedAt:now,successes:prior.stats.successes+1};routine.samples=prior.samples.slice(-15);}
     db.routines[id]=routine;return true;
   });
 }catch(e){live.delete(key);throw e;}
 return id;
}
export async function matchRoutine(c:Owner,front?:Pick<Target,"pid"|"windowId">&{processGeneration?:string}){
 if(!front)return;
 const goal=normalized(c.goal.split("\nRoom (")[0]!);
 if(privatePart.test(goal)||goal.length>512)return;
 const matches=[...live.entries()].filter(([,b])=>b.session===session(c)&&b.target.pid===front.pid&&b.target.windowId===front.windowId&&
    (!front.processGeneration||front.processGeneration===b.target.processGeneration)&&goal.startsWith(b.before)&&goal.endsWith(b.after));
 if(matches.length!==1)return;
 const [key,b]=matches[0]!;
 const value=goal.slice(b.before.length,goal.length-b.after.length);
 if(!value||value.includes("{{")||value.length>256)return;
 const {id,params,program,signature}=b.routine;
 const db=await database(b.file);
 const saved=db.routines[id];
 if(live.get(key)!==b||!saved||saved.stats.consecutiveFailures>=2||hash([saved.signature,saved.program])!==id)return;
 if(params[0]==="url"){
   const url=URL.parse(value);
   if(!url||url.protocol!=="https:"||url.host!==signature.urlHostPattern||url.username||url.password||url.hash)return;
 }
 const steps=JSON.parse(JSON.stringify(program),(_,v)=>typeof v!=="string"?v:
    v==="{{"+params[0]+"}}"?value:v.replace("{{query}}",()=>encodeURIComponent(value)));
 const parsed=reflexSchema.safeParse({steps,operationId:"jit-"+randomUUID(),appWindowHandle:b.attachment});
 if(!parsed.success)return;
 return {skillHit:true,skillId:id,plan:parsed.data,binding:b,key};
}
export type Match=NonNullable<Awaited<ReturnType<typeof matchRoutine>>>;
type LocalDispatch={handle:string;sessionId:string;taskId:string;goal:string;token:string;begin:()=>Promise<void>;current:()=>boolean};
type Front=Pick<Target,"pid"|"windowId">;
export function routineDispatch(root:string,foreground:()=>Front|undefined,complete:(id:string)=>boolean,
  dispatch:((token:string,id:string,plan:Reflex)=>Promise<unknown>)|undefined){
 return async(input:LocalDispatch)=>{
   if(!dispatch||!live.size)return;
   const start=performance.now();
   const hit=await matchRoutine({...input,root},foreground()).catch(()=>undefined);
   if(!hit||!input.current()||!hit.binding.taskId||!complete(hit.binding.taskId))return;
   await input.begin();
   const front=foreground(),target=hit.binding.target;
   if(!input.current()||live.get(hit.key)!==hit.binding||front?.pid!==target.pid||front.windowId!==target.windowId)return;
   let result:Record<string,unknown>;
   try{result=await dispatch(input.token,input.taskId,hit.plan) as Record<string,unknown>;}
   catch{result={ok:false,error:"Unresolved local operation. Inspect the target before proceeding."};}
   const steps=(result.timings as {steps?:{effect:string}[]}|undefined)?.steps;
   const verified=result.ok===true&&result.completedSteps===hit.plan.steps.length&&steps?.at(-1)?.effect==="verified";
   const elapsed=performance.now()-start;
   await settleRoutine(hit,verified,elapsed).catch(()=>live.delete(hit.key));
   console.info("[jit]",JSON.stringify({taskId:input.taskId,skillHit:true,skillId:hit.skillId,verified,elapsedMs:Math.round(elapsed)}));
   return {verified,skillHit:true,skillId:hit.skillId,inlineDelta:result.inlineDelta,completedSteps:result.completedSteps};
 };
}
export async function settleRoutine(hit:Match,ok:boolean,elapsed:number){
 const {binding:b,skillId:id,key}=hit;
 await change(b.file,db=>{
   const row=db.routines[id];if(!row)return false;
   const stats=row.stats;
   stats.hits++;stats.lastUsedAt=Date.now();
   stats.consecutiveFailures=ok?0:stats.consecutiveFailures+1;
   if(ok)stats.successes++;
   row.samples=[...row.samples,Math.round(elapsed)].slice(-15);
   stats.medianLatencyMs=[...row.samples].sort((a,b)=>a-b)[Math.floor(row.samples.length/2)]!;
   if(stats.consecutiveFailures>=2){delete db.routines[id];live.delete(key);}
   return true;
 });
}
