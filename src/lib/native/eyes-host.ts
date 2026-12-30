import { Foreground } from "./live-foreground";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { LiveWorld,presentPoint,type PresentPoint, type Reflex } from "./eyes";
import { isTaskLifecycleActive, type Task } from "./inbox-core";
import type { LocalStore } from "./local-store";

type Reply=Record<string,unknown> & {ok:boolean};
export function roomOf(task:Task){return task.ownerRequestId ?? task.broadcastId ?? task.id;}

export function createEyesHost(executable:string,store:LocalStore,
  launch:(args:string[])=>ChildProcessWithoutNullStreams=args=>spawn(executable,args,{windowsHide:true})){
  const windows=new Map<bigint,ReturnType<typeof connect>>();
  const pendingTask=()=>[...windows.values()].find(w=>w.pendingTask())?.pendingTask();
  const foreground=new Foreground();
  const desktop=new LiveWorld();
  let monitor:ChildProcessWithoutNullStreams|undefined, retry:NodeJS.Timeout|undefined;
  let closed=false, request:{id:string;finish:(ok?:boolean,motion?:unknown)=>void}|undefined;
  const refreshed=new Set<()=>void>();
  function resolveControl(id:number,target:{pid:number;windowId:string},editor:boolean,budget:number){
    return foreground.resolve(id,target,editor,()=>refresh(budget));
  }
  function refresh(budget:number){
    return new Promise<void>((resolve,reject)=>{
      if(!monitor?.stdin.writable || budget<=0){reject(Error("Foreground refresh unavailable"));return;}
      const done=()=>{clearTimeout(timer);refreshed.delete(done);resolve();};
      const timer=setTimeout(()=>{refreshed.delete(done);reject(Error("Foreground refresh timed out"));},Math.min(budget,900));
      refreshed.add(done);
      monitor.stdin.write('{"prep":true,"refresh":true}\n');
    });
  }
  async function observeCanvas(target:{pid:number;windowId:string}){
    const matches=(w?:{pid:number;windowId:string})=>w?.pid===target.pid && BigInt(w.windowId)===BigInt(target.windowId);
    let current=foreground.snapshot();
    if(!matches(current.window)){
      await refresh(900);
      current=foreground.snapshot();
    }
    if(!matches(current.window))throw Error("Observe the foreground canvas first");
    return current;
  }
  function follow(){
    if(closed || monitor)return;
    const child=monitor=launch(["--eyes-foreground"]);
    child.stderr.resume();
    const lines=createInterface({input:child.stdout});
    lines.on("line",line=>{
      if(child!==monitor)return;
      try{
        const event=JSON.parse(line);
        if(event && ("visual" in event||"inventory" in event||"invalidate" in event)){
          desktop.event(event);
          if(!("visual" in event))return;
          for(const current of windows.values())if(!event.visual || (current.target.pid===event.pid && BigInt(current.target.windowId)===BigInt(event.windowId)))
            current.world.publish({visual:event.visual});
          return;
        }
        if(event?.id){if(request?.id===event.id)request?.finish(event.uncertain?undefined:event.ok===true,event.waypoint);return;}
        const delta=foreground.update(event);
        if(delta && event?.window)desktop.event({invalidate:event.window.windowId});
      if(event?.refreshed)for(const notify of refreshed)notify();
        if(delta)for(const current of windows.values())current.world.publish({foreground:foreground.snapshot()});
      }catch{child.kill();}
    });
    function lost(){
      if(child!==monitor)return;
      lines.close();monitor=undefined;request?.finish();foreground.update(null);
      desktop.event({visual:null,inventory:[],foregroundHwnd:null});
      for(const current of windows.values())current.world.publish({foreground:null});
      if(!closed)retry=setTimeout(follow,5000).unref();
    }
    child.stdin.on("error",()=>child.kill());
    child.once("error",lost).once("exit",lost);
    sampling=false;
    demand();
  }
  const active=new Map<string,Task>();
  const tracking=new Set<string>();
  let sampling=false;
  function demand(){
    const visualDemand=active.size>0 && !(active.size===1 && tracking.size===1 && active.has([...tracking][0]!));
    if(closed || !monitor?.stdin.writable || sampling===visualDemand)return;
    sampling=visualDemand;
    monitor.stdin.write(JSON.stringify({visualDemand})+"\n");
    if(!visualDemand)desktop.event({visual:null});
  }
  function update(){
    for(const current of windows.values()){
    const {room,world}=current;
    world.publish({tasks:[...active.values()].filter(t=>roomOf(t)===room)
      .map(t=>({id:t.id,agent:t.to}))});
    }
  }
  const unsubscribe=store.lifecycleEvents.subscribe({
    initialize({activeTaskIds}){for(const id of activeTaskIds){const task=store.getTask(id);if(task)active.set(id,task);}},
    committed({events}){
      for(const event of events){
        const t=store.getTask(event.taskId);
        if(event.kind==="task-ended"||event.kind==="authorization-revoked"||!t||!isTaskLifecycleActive(t)){
          active.delete(event.taskId);
          for(const w of windows.values())if(w.owner===event.taskId || w.pendingTask()===event.taskId)w.stop();
        }else active.set(event.taskId,t);
      }
      demand();
      update();
    }
  });
  function connect(task:Task,target:{pid:number;windowId:string;processGeneration:string},app:string,once:boolean){
    const world=new LiveWorld();
    const child=launch(["--eyes",String(target.pid),target.windowId,...(once?["--plan"]:[])]);
    const lines=createInterface({input:child.stdout});
    const room=roomOf(task);
    let pending:{id:string;task:string;point?:PresentPoint;finish:(reply:Reply)=>void}|undefined;
    let ended=false;
    let ready!:(result:Reply)=>void;
    const started=new Promise<Reply>(resolve=>{ready=resolve;});
    const startup=setTimeout(()=>stop(),4500);
    function stop(){
      if(ended)return;
      ended=true;clearTimeout(startup);
      windows.delete(BigInt(target.windowId));
      lines.close();child.kill();
      const failure={ok:false,error:"Capture stopped or window lost. A submitted batch may have partially executed. Reobserve before retrying."};
      ready(failure);pending?.finish(failure);
      world.publish({stopped:true});
    }
    child.stderr.resume();
    child.on("error",stop).on("exit",stop);
    child.stdin.on("error",stop);
    lines.on("line",line=>{
      if(ended)return;
      try{
        const event=JSON.parse(line);
        if(event.point){presentPoint(event,pending?.point);return;}
        if(event.id){if(event.id===pending?.id)pending?.finish(event);return;}
        if(event.window){clearTimeout(startup);ready({ok:true});}
        world.publish(event);
      }catch{stop();}
    });
    function submit(v:Reflex,taskId:string,point?:PresentPoint){
      if(ended||pending)throw Error("Capture inactive or reflex already armed");
      const pixel=v.pixel && [...v.pixel.slice(0,4),parseInt(v.pixel[4].slice(1),16)];
      const id=randomUUID();
      return new Promise<Reply>(resolve=>{
        const timer=setTimeout(stop,v.timeoutMs+1000);
        // A one-shot visual tracker already owns a fresh window stream.
        const dedicated=once && v.steps.some(s=>"followMarker" in s) && !tracking.has(taskId);
        if(dedicated){tracking.add(taskId);demand();}
        pending={id,task:taskId,point,finish(reply){
          clearTimeout(timer);pending=undefined;
          if(dedicated){tracking.delete(taskId);demand();}
          resolve(reply);
        }};
        child.stdin.write(JSON.stringify({...v,id,pixel})+"\n");
      });
    }
    return {world,once,owner:task.id,room,app,target,started,stop,submit,present:()=>pending?.point,pendingTask:()=>pending?.task};
  }
  return {
    desktop,foreground,resolveControl,observeCanvas,follow,root:store.root,pendingTask,
    async local(command:string,target?:{pid:number;windowId:string},present?:PresentPoint){
      const child=monitor;
      if(closed || !child || request || !child.stdin.writable)return false;
      if(command==="prep")return child.stdin.write('{"prep":true}\n');
      if(pendingTask() && !target && !["mute","unmute","pause","play","skip ad","theater_mode","tab_refresh"].includes(command))return false;
      const id=randomUUID(),{window}=foreground.snapshot();
      if(target && (!window || window.pid!==target.pid || BigInt(window.windowId)!==BigInt(target.windowId)))return false;
      const current=window && windows.get(BigInt(window.windowId));
      const show=present??(current && current.target.pid===window?.pid?current.present():undefined);
      return new Promise<boolean>((resolve,reject)=>{
        const timer=setTimeout(()=>{child.kill();request?.finish();},target?500:1500);
        request={id,finish(ok,motion){
          clearTimeout(timer);request=undefined;
          if(ok===undefined && target)reject(Error("Local input outcome unknown"));
          else {resolve(!!ok);if(ok && motion)queueMicrotask(()=>presentPoint(motion,show));}
        }};
        child.stdin.write(JSON.stringify({command,id,windowId:window?.windowId,pid:window?.pid,until:Date.now()+(target?95:500)})+"\n");
      });
    },
    stopTask(id:string){for(const w of windows.values())if(w.owner===id)w.stop();},
    start(task:Task,target:Parameters<typeof connect>[1],app:string,once=false){
      const key=BigInt(target.windowId);
      if(!once && [...windows.values()].some(w=>!w.once && w.owner===task.id))throw Error("Task already owns a capture");
      if(closed || windows.has(key))throw Error("Window already owned or host closed");
      const current=connect(task,target,app,once);
      windows.set(key,current);
      if(monitor)current.world.publish({foreground:foreground.snapshot()});update();return current;
    },
    session(task:Task){
      const peers=[...windows.values()].filter(w=>w.room===roomOf(task));
      const shared=peers.filter(w=>!w.once);
      const current=peers.find(w=>w.owner===task.id && !w.once)??peers.find(w=>w.owner===task.id)??(shared.length===1?shared[0]:undefined);
      if(!current)throw Error("Start an authorized world for this owner request first");
      return current;
    },
    cursor(agent:string,session:string,xy:[number,number]|null){
      foreground.cursor(agent,xy);
      for(const current of windows.values())if([...active.values()].some(t=>t.to===agent && roomOf(t)===current.room &&
        (store.getTask(t.id)?.deliveredSession===session))) current.world.cursor(agent,xy);
    },
    close(){closed=true;clearTimeout(retry);monitor?.kill();unsubscribe();for(const w of windows.values())w.stop();}
  };
}
export type EyesHost=ReturnType<typeof createEyesHost>;
