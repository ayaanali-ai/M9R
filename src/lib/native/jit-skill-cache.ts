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

export async function prepareSkill(root:string,plan:Reflex){
  const query=videoQuery(plan.steps);
  if(!query || plan.control || plan.pixel)return;
  const file=join(root,"skills.json");
  const suffix=plan.steps.slice(-2);
  const compiled={version:1,youtube:[{navigate:results+"{query}"},suffix[1]!]};
  const source=JSON.stringify(compiled);
  const previous=await readFile(file,"utf8").catch(e=>(e as NodeJS.ErrnoException).code==="ENOENT"?undefined:null);
  const hit=previous===source;
  const steps=hit ? (JSON.parse(previous).youtube as Reflex["steps"]) : plan.steps.slice();
  const url="https://www.youtube.com/results?"+new URLSearchParams({search_query:query});
  steps[steps.length-2]={navigate:url};
  return {hit,steps,async settle(verified:boolean){
    if(hit && !verified)await unlink(file);
    if(!verified || previous!==undefined)return;
    const temp=file+"."+randomUUID()+".tmp";
    try{
      await writeFile(temp,source,{mode:0o600,flag:"wx"});
      await rename(temp,file);
    }finally{await unlink(temp).catch(()=>undefined);}
  }};
}
