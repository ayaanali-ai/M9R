type Target={pid:number;windowId:string;processGeneration:string;handle:string};
type Action={kind:string;view?:string;preferStructureOnly?:boolean;preservePopupEvidence?:boolean};
type Surface={key:string;proof?:unknown;at:number;controls:ReturnType<typeof summary>};
function summary(result:unknown){
 const data=result as {capture?:{structure?:unknown};structure?:unknown};
 const tree=(data?.capture?.structure??data?.structure??result) as {elements?:{role?:string;label?:string;enabled?:boolean;ref?:string}[]};
 return (tree?.elements??[]).slice(0,64).map(c=>({role:c.role?.slice(0,48),label:c.label?.slice(0,100),enabled:c.enabled}));
}
type State = Record<string,unknown>;
/** One current value per field. Only revisions, never images, accumulate. */
export class LiveWorld {
  private version=0;
  private state:State={};
  private changed=new Map<string,number>();
  private waiting=new Set<()=>void>();
  publish(delta:State) {
    const keys=Object.keys(delta).filter(k=>k==="dirty" || JSON.stringify(delta[k])!==JSON.stringify(this.state[k]));
    if (!keys.length) return;
    this.version++;
    for(const key of keys){this.state[key]=delta[key];this.changed.set(key,this.version);}
    for(const notify of this.waiting) notify();
  }
  private cache=new Map<string,Surface>();
  private front="";
  private visualPid=0;
  private rectangles:number[][]=[];
  private inventory=new Map<string,unknown>();
  private surfaces(){
    this.publish({attachedSurfaces:Object.fromEntries([...this.cache].map(([k,v])=>[k,{revision:v.at,controls:v.controls}]))});
  }
  event(event:Record<string,unknown>){
    const size=this.cache.size;
    if("inventory" in event && Array.isArray(event.inventory)){
      const windows=new Map<string,unknown>();
      for(const row of event.inventory.slice(0,256)){
        const hwnd=String(row.windowId);
        const entry={hwnd,pid:row.pid,processName:row.processName,title:row.title,bounds:[row.x,row.y,row.width,row.height],minimized:row.minimized,focused:event.foregroundHwnd===hwnd};
        const old=this.inventory.get(hwnd) as {lastChangedVersion?:number}|undefined;
        const current={...entry,lastChangedVersion:old?.lastChangedVersion};
        if(JSON.stringify(old)!==JSON.stringify(current)){current.lastChangedVersion=this.version+1;this.cache.delete(hwnd);}
        windows.set(hwnd,current);
      }
      for(const key of this.inventory.keys())if(!windows.has(key))this.cache.delete(key);
      this.inventory=windows;
      this.publish({windows:Object.fromEntries(windows),foregroundHwnd:event.foregroundHwnd});
    }
    if("visual" in event){
      const v=event.visual as {dirtyRects?:number[][];lastChangeAtMs?:number}|null;
      const id=v?String(event.windowId):"";
      if(id!==this.front||!id)this.cache.clear();
      this.front=id;this.visualPid=Number(event.pid);
      this.rectangles=v?.dirtyRects?.slice(0,64)??[];
      this.cache.delete(id);
      this.publish({visual:v,lastVisualChangeAt:v?.lastChangeAtMs});
    }
    if(event.invalidate){
      this.cache.delete(String(event.invalidate));
      this.publish({invalidated:{hwnd:event.invalidate,revision:this.version+1}});
    }
    if(this.cache.size!==size)this.surfaces();
  }
  async stage(target:Target,action:Action,run:()=>Promise<unknown>){
    const id=BigInt(target.windowId).toString();
    const key=JSON.stringify([target.pid,target.processGeneration,target.handle]);
    const read=action.kind==="read_structure"&&action.preferStructureOnly&&!action.preservePopupEvidence;
    const prior=this.cache.get(id);
    const same=prior?.key===key;
    const eligible=id===this.front && target.pid===this.visualPid;
    if(read&&same&&eligible&&prior.proof&&performance.now()-prior.at<1000)return structuredClone(prior.proof) as Record<string,unknown>;
    const version=this.version;
    this.cache.delete(id);
    const proof=await run() as Record<string,unknown>;
    if(!proof||typeof proof!=="object")return proof;
    const controls=summary(proof);
    const closed=(proof.postcondition as {kind?:string})?.kind==="window-closed";
    const safe=read&&eligible&&version===this.version&&proof.status==="complete"&&!proof.capture&&!proof.fallbackCapture&&!proof.dataUrl&&JSON.stringify(proof).length<256000;
    if(!closed&&id===this.front){
      this.cache.set(id,{key,at:performance.now(),controls,proof:safe?structuredClone(proof):undefined});
      if(this.cache.size>32)this.cache.delete(this.cache.keys().next().value!);
    }
    this.surfaces();
    if(read||action.kind==="capture"||action.kind==="read_structure")return proof;
    const changedControls=controls.filter((c,i)=>!same||JSON.stringify(prior.controls[i])!==JSON.stringify(c));
    return {...proof,inlineDelta:{worldVersion:this.version,windowAlive:!closed,dirtyRects:this.version>version+1&&eligible?this.rectangles:[],changedControls}};
  }
  delta(target:{pid:number;windowId:string}){
    const id=BigInt(target.windowId).toString();
    const foreground=id===this.front&&target.pid===this.visualPid;
    return {worldVersion:this.version,dirtyRects:foreground?this.rectangles:[],windowAlive:foreground||this.inventory.has(id)||undefined};
  }
  cursor(agent:string,point:[number,number]|null) {
    const cursors={...this.state.cursors as Record<string,unknown>};
    if(point)cursors[agent]=point;else delete cursors[agent];
    this.publish({cursors});
  }
  async read(after=0,waitMs=0):Promise<State & {version:number}> {
    if(waitMs && after===this.version){
      if(this.waiting.size>=64) throw Error("Too many pending world reads");
      await new Promise<void>(resolve=>{
        const finish=()=>{clearTimeout(timer);this.waiting.delete(finish);resolve();};
        const timer=setTimeout(finish,waitMs);
        this.waiting.add(finish);
      });
    }
    const result:State & {version:number}={version:this.version};
    for(const [key,version] of this.changed) if(after>this.version || version>after) result[key]=this.state[key];
    return result;
  }
}
