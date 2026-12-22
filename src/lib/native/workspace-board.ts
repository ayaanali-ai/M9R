import { createHash } from "node:crypto";
import { isTaskLifecycleActive,normalizeHandle,type Task } from "./inbox-core";
import type { LocalStore } from "./local-store";
import type { VerifiedIdentity } from "./identity-core";
import type { WebBrokerClient } from "./web-broker-client";

type Rect={x:number;y:number;width:number;height:number};
type WindowInfo={app:string;hwnd:string;bounds:Rect|null};
type Store=Pick<LocalStore,"verifyIdentity">&Partial<Pick<LocalStore,"tasksFrom"|"tasksForSession"|"lifecycleEvents">>;
export type Windows=(ids:string[])=>Promise<Map<string,WindowInfo>>;
function eligible(t:Task){
  return t.origin!=="agent_initiated" && !t.retiredAt && !t.dismissedAt && (t.approval==="not_needed" || t.approval==="approved");
}
export function group(t:Task){
  return t.ownerRequestId?"owner:"+t.ownerRequestId:t.broadcastId?"broadcast:"+t.broadcastId:undefined;
}
function row(t:Task){
  const done=t.completion?.status!=="incomplete" && (t.resultSummary || t.lifecycle?.state==="completed" || t.receipt?.state==="completed");
  const blocked=t.completion?.status==="incomplete" || t.delivery?.state==="failed" || !isTaskLifecycleActive(t);
  return {agentId:t.to,taskId:t.id,status:done?"done":blocked?"blocked":"working",
    summary:(t.resultSummary??t.completion?.summary??t.delivery?.error??t.receipt?.error??"").slice(0,320)};
}

function groupRows(store:Pick<Store,"tasksFrom">,key:string){
  return (store.tasksFrom?.("you")??[]).filter(t=>eligible(t)&&group(t)===key).map(row);
}

export function conversationBoard(store:Partial<Pick<LocalStore,"getTask"|"tasksFrom">>,id:string,participants:string[]){
  const t=store.getTask?.(id);
  if(!t||t.from!=="you"||!eligible(t)||!participants.includes(t.to))return [];
  const key=group(t);
  return (key?groupRows(store,key):[row(t)]).filter(item=>participants.includes(item.agentId)).slice(-8);
}

export async function workspace(store:Store,identity:VerifiedIdentity,token:string,request:Record<string,unknown>,windows?:Windows){
  const {handle,sessionId}=identity;
  function snapshot(){
    const mine=store.tasksForSession?.(handle,sessionId)??[];
    const current=mine.filter(t=>eligible(t) && isTaskLifecycleActive(t) && (t.deliveredSession??t.lifecycle?.sessionId)===sessionId)
      .sort((a,b)=>b.seq-a.seq)[0];
    const key=current && group(current);
    const rows=key?groupRows(store,key):[];
    const version=createHash("sha256").update(JSON.stringify([rows,mine.at(-1)?.id])).digest("hex");
    return {rows,version};
  }
  let state=snapshot();
  const wait=typeof request.waitMs==="number"?Math.min(30000,request.waitMs):0;
  const bus=store.lifecycleEvents;
  if(bus && wait>0 && request.after===state.version && state.rows.some(t=>normalizeHandle(t.agentId)!==normalizeHandle(handle) && t.status==="working")){
    await new Promise<void>(resolve=>{
      const finish=()=>{clearTimeout(timer);unsubscribe();resolve();};
      const timer=setTimeout(finish,wait);
      const unsubscribe=bus.subscribe({committed(){if(!store.verifyIdentity(token) || snapshot().version!==state.version)finish();}});
    });
    state=snapshot();
  }
  const locations=state.rows.length>1?await windows?.(state.rows.map(t=>t.taskId)):undefined;
  if(store.verifyIdentity(token)?.sessionId!==sessionId)throw Error("Workspace session expired");
  return {version:state.version,workspace:state.rows.map(t=>({...t,...(locations?.get(t.taskId)??{app:null,hwnd:null,bounds:null})}))};
}

export async function workspaceFields(web:WebBrokerClient|undefined,token:string){
  const board=await web?.board?.(token).catch(()=>undefined) as {workspace?:unknown[]}|undefined;
  return board?.workspace && board.workspace.length>1?{workspace:board.workspace}:{};
}

export function zones(area:Rect,frames:Rect[],manual=false):Rect[]{
  if(manual || frames.length<2 || frames.length>4 || !frames.some((a,i)=>frames.slice(i+1).some(b=>
    a.x<b.x+b.width && b.x<a.x+a.width && a.y<b.y+b.height && b.y<a.y+a.height)))return [];
  const w=Math.floor(area.width/2),h=Math.floor(area.height/2);
  return frames.map((_,i)=>{
    const right=frames.length===3?i>0:i%2===1, bottom=i>=2;
    const full=frames.length===2 || (frames.length===3 && i===0);
    return {x:area.x+(right?w:0),y:area.y+(bottom?h:0),width:right?area.width-w:w,height:full?area.height:bottom?area.height-h:h};
  });
}

export function editorFields(controls:{role?:string;enabled?:boolean;canReplaceValue?:boolean;ref:string;value?:string;valueRedacted?:boolean}[],snapshotId:string,numbers?:Map<string,string>){
  const fields=controls.filter(c=>c.role?.toLowerCase()==="document" && c.canReplaceValue && c.enabled!==false && !c.valueRedacted);
  const field=fields[0];
  if(!field || fields.length!==1)return {};
  const ref=numbers?[...numbers].find(([,id])=>id===field.ref)?.[0]:field.ref;
  return ref?{editor:{kind:"text",mode:"replace",locator:{kind:"element",ref,snapshotId},empty:field.value===undefined?null:!field.value.replace(/[\r\n]/g,"")}}:{};
}

type Binding={sessionId:string;provider?:string;stageName:string;mode:string;handle:string;pid:number;windowId:string;manual?:boolean};
type Owner={appId:string;taskId:string;pid:number;windowId:string};
export function workspaceLayout(store:LocalStore,bindings:Map<string,Binding>,owners:Map<string,Owner>,
 manager:{windowRect:(pid:number,id:string)=>Promise<Rect>;workArea:(pid:number,id:string)=>Promise<Rect>},
 act:(token:string,id:string,action:unknown,mode:"owner-preview",op:string|undefined,rev:undefined,deadline:undefined,handle:string)=>Promise<unknown>){
  const entries=()=>Array.from(bindings.values()).flatMap(b=>{
    const o=owners.get(b.stageName);
    return o && o.pid===b.pid && o.windowId===b.windowId?[{b,o}]:[];
  });
  const workspaceWindows:Windows=async ids=>{
    const map=new Map<string,WindowInfo>();
    await Promise.all(entries().filter(({o})=>ids.includes(o.taskId)).map(async({o})=>{
      const bounds=await manager.windowRect(o.pid,o.windowId).catch(()=>null);
      map.set(o.taskId,{app:o.appId,hwnd:o.windowId,bounds});
    }));
    return map;
  };
  async function tile(id:string,op:string){
    const current=store.getTask(id);
    const room=current && group(current);
    if(!room)return;
    const active=entries().flatMap(({b,o})=>{
      const t=store.getTask(o.taskId);
      if(!t || !eligible(t) || !isTaskLifecycleActive(t) || group(t)!==room || b.mode!=="owner-preview")return [];
      return [{b,o,t}];
    }).sort((a,b)=>a.t.seq-b.t.seq);
    const first=active[0];
    if(!first || active.length<2 || active.length>4 || !active.some(a=>a.t.id===id) ||
       new Set(active.map(a=>a.t.to)).size!==active.length || new Set(active.map(a=>a.b.windowId)).size!==active.length)return;
    const area=await manager.workArea(first.b.pid,first.b.windowId);
    const frames=await Promise.all(active.map(({b})=>manager.windowRect(b.pid,b.windowId)));
    if(frames.some(f=>f.x>=area.x+area.width || f.y>=area.y+area.height || f.x+f.width<=area.x || f.y+f.height<=area.y))return;
    const targets=zones(area,frames,active.some(a=>a.b.manual));
    await Promise.all(targets.map(async(rect,i)=>{
      const {b,o,t}=active[i]!;
      const credential=store.identityCredentialForSession(b.provider??t.to,b.sessionId);
      if(!credential || normalizeHandle(credential.identity.handle)!==normalizeHandle(t.to))return;
      const send=(action:object,operation?:string)=>act(credential.token,t.id,{...action,view:"app"},"owner-preview",operation,undefined,undefined,b.handle);
      await send({kind:"capture"});
      if(b.manual || bindings.get(b.handle)!==b || owners.get(b.stageName)!==o)return;
      const operation="tile."+createHash("sha256").update(JSON.stringify([id,op,b.handle,rect])).digest("hex");
      await send({kind:"window_frame",...rect},operation);
    }));
  }
  return {workspaceWindows,tile};
}
