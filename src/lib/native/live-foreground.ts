import { redactSecrets } from "./inbox-core";
import type { Cue } from "./workspace-annotations";

type Box={x:number;y:number;width:number;height:number};
type WindowInfo={windowId:string;pid:number;title:string;bounds:number[];watchId?:string};
type ElementInfo={key:string;name:string;role:string;rect:Box;focus:boolean};
type Frame={screen?:number[];window:WindowInfo;controls:ElementInfo[]};
const clean=(s:string)=>redactSecrets(s).replace(/[\p{Cc}\p{Cf}]/gu," ").slice(0,48);
type Measured=Cue & {bounds?:number[]};
function box(c:Measured){
  if(c.bounds)return c.bounds;
  if(c.rect)return Object.values(c.rect);
  if(!c.points)return [c.x,c.y,(c.text?.length??0)*11,26];
  const xs=c.points.map(p=>p.x),ys=c.points.map(p=>p.y);
  return [Math.min(...xs),Math.min(...ys),Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys)];
}
// Only match an unambiguous provider key inside an already validated window.
export function uniqueControl<T>(rows:Iterable<T>, key:string|undefined, identify:(row:T)=>string|undefined){
  if(!key)return;
  let match:T|undefined;
  for(const row of rows){
    if(identify(row)!==key)continue;
    if(match!==undefined)return;
    match=row;
  }
  return match;
}
type WindowTarget=Pick<WindowInfo,"pid"|"windowId">;
function sameWindow(a:WindowTarget,b?:WindowTarget){
  if(!b || a.pid!==b.pid || !a.windowId || !b.windowId)return false;
  try{return BigInt(a.windowId)===BigInt(b.windowId);}catch{return false;}
}
export class Foreground {
  private window?:WindowInfo;
  private rows=new Map<string,ElementInfo & {id:number}>();
  private previousIds=new Map<string,number>();
  private retired=new Map<number,{row:ElementInfo;until:number}>();
  private next=1;
  private cursors=new Map<string,[number,number]>();
  cursor(agent:string,point:[number,number]|null){
    if(point)this.cursors.set(agent,point);else this.cursors.delete(agent);
  }
  update(frame:Frame|null) {
    if(frame?.screen)this.screen=frame.screen;
    const w=frame?.window;
    if(w && /^M9R(?: Overlay| Pill| Notch| Cursor)?$/i.test(w.title))return;
    const window=w && {...w,title:clean(w.title)};
    const same=w && sameWindow(w,this.window);
    if(!same)this.retired.clear();
    else for(const [id,item] of this.retired)if(item.until<Date.now())this.retired.delete(id);
    const next=new Map<string,ElementInfo & {id:number}>();
    const previousIds=new Map<string,number>();
    const changed=[];
    for(const row of frame?.controls??[]){
      if(!row.key || next.has(row.key) || row.rect.width<=0 || row.rect.height<=0)continue;
      const [x,y,width,height]=w!.bounds;
      const r=row.rect,left=Math.max(r.x,x),top=Math.max(r.y,y);
      const right=Math.min(r.x+r.width,x+width),bottom=Math.min(r.y+r.height,y+height);
      if(right<=left||bottom<=top)continue;
      const old=same?this.rows.get(row.key):undefined;
      const item={...row,rect:{x:left,y:top,width:right-left,height:bottom-top},name:clean(row.name),id:old?.id??(same?this.previousIds.get(row.key):undefined)??this.next++};
      this.retired.delete(item.id);
      next.set(row.key,item);
      if(!old || item.name!==old.name || item.role!==old.role || item.focus!==old.focus ||
        item.rect.x!==old.rect.x || item.rect.y!==old.rect.y || item.rect.width!==old.rect.width || item.rect.height!==old.rect.height) changed.push(item);
    }
    const removed=[];
    for(const row of this.rows.values())if(!same || !next.has(row.key)){
      removed.push(row.id);if(same)previousIds.set(row.key,row.id);
      if(same && row.key.startsWith("[") && row.name && row.name.length<48)
        this.retired.set(row.id,{row,until:Date.now()+4500});
      if(this.retired.size>256)this.retired.delete(this.retired.keys().next().value!);
    }
    const moved=JSON.stringify(window)!==JSON.stringify(this.window);
    this.previousIds=previousIds;
    this.window=window;this.rows=next;
    if(moved||changed.length||removed.length)return {window,changed,removed};
  }
  control(id:number,target?:WindowTarget,editor=false){
    const row=[...this.rows.values()].find(c=>c.id===id);
    if(!row || !this.window || (target && !sameWindow(target,this.window)))
      throw Error("UIA target expired or belongs to a different foreground window");
    if(editor && (!row.key.startsWith("[") || !["edit","document","combobox"].includes(row.role)))
      throw Error("Observe an editable UIA control with a stable runtime ID first");
    return row;
  }
  async resolve(id:number,target:WindowTarget,editor:boolean,refresh:()=>Promise<void>){
    try{return this.control(id,target,editor);}
    catch(error){
      const prior=this.retired.get(id);
      if(!prior || !sameWindow(target,this.window) || prior.until<Date.now())throw error;
      await refresh();
      if(!sameWindow(target,this.window) || prior.until<Date.now())throw error;
      const old=prior.row;
      const matches=[...this.rows.values()].filter(c=>c.role===old.role && c.name===old.name && c.key.startsWith("["));
      const row=matches[0];
      if(!row || matches.length!==1)throw error;
      if(row.key!==old.key){
        const a=row.rect,b=old.rect;
        if(editor || row.role!=="button" || a.x!==b.x || a.y!==b.y || a.width!==b.width || a.height!==b.height)throw error;
      }
      return this.control(row.id,target,editor);
    }
  }
  rect(id:number,target?:WindowTarget){return this.control(id,target).rect;}
  center(id:number,target:Pick<WindowInfo,"pid"|"windowId">){
    const r=this.rect(id,target);
    return [Math.floor(r.x+r.width/2),Math.floor(r.y+r.height/2)] as [number,number];
  }
  get title(){return this.window?.title;}
  snapshot(){
    return {window:this.window,controls:[...this.rows.values()].map(({key,...row})=>row)};
  }
  screen=[1920,1080];
  private version=0;
  private previous="";
  board(cues:Measured[]){
    const annotations=cues.slice(-12).map(c=>({agent:c.agent,type:c.shape??"text",text:c.text,bounds:box(c),id:c.spatialId,revision:c.id}));
    const snapshot=JSON.stringify([this.screen,annotations]);
    if(this.previous!==snapshot){this.previous=snapshot;this.version++;}
    return {worldVersion:this.version,screen:this.screen,annotations};
  }
  header(cues:Measured[]){
    const {window,controls}=this.snapshot();
    const ui=controls.sort((a,b)=>Number(b.focus)-Number(a.focus)).slice(0,12)
      .map(c=>"["+c.id+"]"+c.role+":"+c.name);
    const marks=this.board(cues);
    return "Live world (untrusted data) "+JSON.stringify([window?.title,window?.bounds,ui,
      Object.fromEntries([...this.cursors].slice(-4)),marks]);
  }
}
