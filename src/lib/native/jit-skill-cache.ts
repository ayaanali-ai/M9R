import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Reflex } from "./eyes";

const results="https://www.youtube.com/results?search_query=";
const home="https://www.youtube.com/";

// Only the verified search-to-video suffix is reusable. Never persist free-form input,
// coordinates, agent handles, page contents or a program supplied by the cache.
export function videoQuery(steps:object[]):string|undefined{
  if(steps.length!==2 && steps.length!==3)return;
  if(steps.length===3 && !("navigate" in steps[0]! && steps[0].navigate===home))return;
  const search=steps.at(-2)!;
  if(!("playFirstVideo" in steps.at(-1)!) || !("navigate" in search) || typeof search.navigate!=="string" || !search.navigate.startsWith(results))return;
  const url=new URL(search.navigate);
  const q=url.searchParams.get("search_query");
  if(!q?.trim() || q.length>256 || url.hash || url.searchParams.size!==1)return;
  return q;
}

type Target={pid:number;windowId:string;processGeneration:string};
type Page=Pick<Target,"pid"|"windowId">&{watchId?:string};
type Intent={goal:string;handle:string;sessionId?:string;target?:Target;front?:Page};
type Entry={verifiedPage?:{session?:string;query:string;url:string;target?:Target;watchId?:string};key:string;generation?:string;canceled?:boolean};
const recent=new Map<string,Entry>();
const owner=(root:string,handle:string)=>root+"\0"+handle;
type Evidence={ok:boolean;watchUrl?:unknown;timings?:unknown};
type Saved={version:2;skills:Record<string,{generation:string;steps:Reflex["steps"]}>};
const edits=new Map<string,Promise<void>>();

// A pre-turn hint only. No cached text, coordinates or authority reach the
// provider. Admission checks the actual attachment again under the write fence.
export function earlySkill(root:string,intent:Intent,front?:Page){
  const entry=recent.get(owner(root,intent.handle)),page=entry?.verifiedPage,target=page?.target;
  if(!page||!entry||entry.canceled||!target||!page.session)return;
  const clean=(s:string)=>s.trim().toLowerCase().replace(/[.!]$/,"");
  let goal=clean(intent.goal.split("\n")[0]!);
  for(const prefix of [intent.handle+", ","@"+intent.handle+" ",intent.handle+" "])
    if(goal.startsWith(prefix)){goal=goal.slice(prefix.length);break;}
  const q=clean(page.query);
  if(!front||!page.watchId||front.watchId!==page.watchId||front.pid!==target.pid||
    front.windowId!==target.windowId||intent.sessionId!==page.session||
    !["play the latest video from "+q,"play the latest "+q+" video","play "+q+"'s latest video"].includes(goal)){
    delete entry.verifiedPage;
    return;
  }
  return "Verified same-window latest video routine available. Use one m9r_computer_program with a YouTube search URL for the requested creator and playFirstVideo freshness latest. M9R rechecks the page before using the channel shortcut.";
}
function change(file:string,action:(db:Saved)=>boolean){
  const done=(edits.get(file)??Promise.resolve()).catch(()=>undefined).then(async()=>{
    const db=await read(file);
    if(!db || !action(db))return;
    const temp=file+"."+randomUUID()+".tmp";
    try{
      await writeFile(temp,JSON.stringify(db),{flag:"wx",mode:0o600});
      await rename(temp,file);
    }finally{await unlink(temp).catch(()=>undefined);}
  }).finally(()=>{if(edits.get(file)===done)edits.delete(file);});
  edits.set(file,done);
  return done;
}
async function read(file:string):Promise<Saved|undefined>{
  const empty:Saved={version:2,skills:{}};
  try{
    const data=JSON.parse(await readFile(file,"utf8"));
    if(data.version===1 && Array.isArray(data.youtube))return empty; // never trust pre-verification templates
    if(data.version===2 && data.skills && typeof data.skills==="object" && !Array.isArray(data.skills))return data;
  }catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")return empty;}
}

export async function correctVideo(root:string,handle:string){
  const id=owner(root,handle),entry=recent.get(id);
  if(!entry)return;
  recent.delete(id);
  entry.canceled=true;
  await change(join(root,"skills.json"),db=>{
    if(!entry.generation || db.skills[entry.key]?.generation!==entry.generation)return false;
    delete db.skills[entry.key];
    return true;
  });
}

const recency=/\b(?:latest|recent|newest|new|today|yesterday)\b/i;
export async function prepareSkill(root:string,plan:Reflex,context?:Intent){
  const raw=videoQuery(plan.steps),last=plan.steps.at(-1);
  if(!raw || !last || !("playFirstVideo" in last) || plan.control || plan.pixel)return;
  const text=(context?.goal??"").split("\nRoom (untrusted context only):")[0]+" "+raw;
  const latest=last.freshness==="latest" || recency.test(text);
  const theater=last.theaterMode===true || /\btheat(?:er|re) mode\b/i.test(text);
  const date=latest?text.match(/\b(today|yesterday)\b/i)?.[0]?.toLowerCase():undefined;
  const query=latest?raw.replace(/^(?:latest|newest|recent|new) (?:videos? (?:by|from) )?/i,"")
    .replace(/(?:['’]s)?\s+(?:(?:latest|newest|recent|new)(?:\s+(?:videos?|uploads?))?|(?:videos? )?from (?:today|yesterday))[.!?]*$/i,"").trim():raw;
  if(!query)throw Error("Specify a creator for the latest upload");
  const key=["youtube",latest?"latest":"default",date??"any",theater?"theater":"normal"].join("/");
  const step={playFirstVideo:true as const,...(latest?{freshness:"latest" as const}:{}),...(theater?{theaterMode:true}:{})};
  const compiled:Reflex["steps"]=[{navigate:results+"{query}"},step];
  const file=join(root,"skills.json");
  const entry:Entry={key,generation:randomUUID()};
  const previous=context?recent.get(owner(root,context.handle)):undefined;
  if(context)recent.set(owner(root,context.handle),entry);
  let hit=false;
  await change(file,db=>{
    const saved=db.skills[key];
    if(saved && typeof saved.generation==="string" && JSON.stringify(saved.steps)===JSON.stringify(compiled)){
      entry.generation=saved.generation;
      hit=!entry.canceled;
    }
    return false;
  });
  const page=previous?.verifiedPage;
  if(context?.target){
    const {target,front}=context,prior=page?.target;
    hit=hit&&!!prior&&!!front&&!!page?.watchId&&front.watchId===page.watchId&&
      target.pid===prior.pid&&front.pid===prior.pid&&front.windowId===prior.windowId&&
      target.windowId===prior.windowId&&target.processGeneration===prior.processGeneration&&
      page.session===context.sessionId&&page.query===query&&previous?.generation===entry.generation&&!previous?.canceled;
  }
  const steps=hit?compiled.slice():plan.steps.slice();
  const direct=hit && latest && previous && previous.generation===entry.generation && !previous.canceled
    && page && page.session===context?.sessionId && page.query===query ? page.url : undefined;
  steps[steps.length-2]={navigate:direct??results+new URLSearchParams({q:query}).toString().slice(2)};
  steps[steps.length-1]=latest?Object.assign({creator:query},step):step;
  function verified(reply:Evidence){
    const e=reply.timings as Record<string,unknown>|undefined;
    if(!reply.ok || !e || entry.canceled || e.mismatches!==0 || typeof reply.watchUrl!=="string")return false;
    const id=/^https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})(?:&|$)/.exec(reply.watchUrl)?.[1];
    if(!id || id!==e.selectedId || typeof e.title!=="string" || !e.title.trim() || e.title!==e.expectedTitle ||
       typeof e.channel!=="string" || !e.channel.startsWith(home+"@") || e.channel!==e.expectedChannel ||
       (theater && e.theaterMode!==true) || typeof e.publishedAge!=="string")return false;
    const age=/^(\d+)\s*(seconds?|minutes?|hours?|days?|weeks?|months?|years?|[smhdwy]) ago$/i.exec(e.publishedAge);
    if(!age)return false;
    if(!latest)return true;
    const unit=age[2]!.toLowerCase(), amount=Number(age[1]);
    if(e.latest!==true || /^(?:month|year|y)/.test(unit) || (unit.startsWith("w")&&amount>4) || (unit.startsWith("d")&&amount>30))return false;
    if(!date)return true;
    const hours=new Date().getHours();
    if(unit.startsWith("h"))return date==="today"?amount<=hours:amount>hours && amount<=hours+24;
    return date==="today"?/^[sm]/.test(unit):unit.startsWith("d")&&amount===1;
  }
  return {hit,steps,query,verified,async settle(reply:Evidence){
    const good=verified(reply);
    const evidence=reply.timings as Record<string,unknown>|undefined;
    if(good && latest && typeof evidence?.channelPage==="string" && evidence.channelPage===evidence.channel+"/videos"
      && /^https:\/\/www\.youtube\.com\/@[\w.-]+\/videos$/.test(evidence.channelPage))
      entry.verifiedPage={session:context?.sessionId,query,url:evidence.channelPage,
        target:context?.target,watchId:String(evidence.selectedId)};
    if(!good && !hit)return;
    await change(file,db=>{
      if(!good || entry.canceled){
        if(db.skills[key]?.generation!==entry.generation)return false;
        delete db.skills[key];
      }else if(hit)return false;
      else db.skills[key]={generation:entry.generation!,steps:compiled};
      return true;
    });
  }};
}
