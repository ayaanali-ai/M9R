import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { LiveWorld, type Reflex } from "./eyes";
import { isTaskLifecycleActive, type Task } from "./inbox-core";
import type { LocalStore } from "./local-store";

type Reply=Record<string,unknown> & {ok:boolean};
export function roomOf(task:Task){return task.ownerRequestId ?? task.broadcastId ?? task.id;}

export function createEyesHost(executable:string,store:LocalStore,
  launch:(args:string[])=>ChildProcessWithoutNullStreams=args=>spawn(executable,args,{windowsHide:true})){
  let current:ReturnType<typeof connect>|undefined;
  const active=new Map<string,Task>();
  function update(){
    if(!current)return;
    const {room,world}=current;
    world.publish({tasks:[...active.values()].filter(t=>roomOf(t)===room)
      .map(t=>({id:t.id,agent:t.to}))});
  }
  const unsubscribe=store.lifecycleEvents.subscribe({
    initialize({activeTaskIds}){for(const id of activeTaskIds){const task=store.getTask(id);if(task)active.set(id,task);}},
    committed({events}){
      for(const event of events){
        const t=store.getTask(event.taskId);
        if(event.kind==="task-ended"||event.kind==="authorization-revoked"||!t||!isTaskLifecycleActive(t)){
          active.delete(event.taskId);
          if(current?.owner===event.taskId || current?.pendingTask()===event.taskId)current?.stop();
        }else active.set(event.taskId,t);
      }
      update();
    }
  });
  function connect(task:Task,target:{pid:number;windowId:string;processGeneration:string},app:string){
    const world=new LiveWorld();
    const child=launch(["--eyes",String(target.pid),target.windowId]);
    const lines=createInterface({input:child.stdout});
    const room=roomOf(task);
    let pending:{id:string;task:string;finish:(reply:Reply)=>void}|undefined;
    let ended=false;
    let ready!:(result:Reply)=>void;
    const started=new Promise<Reply>(resolve=>{ready=resolve;});
    const startup=setTimeout(()=>stop(),4500);
    function stop(){
      if(ended)return;
      ended=true;clearTimeout(startup);
      if(current?.world===world)current=undefined;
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
        if(event.id){if(event.id===pending?.id)pending?.finish(event);return;}
        if(event.window){clearTimeout(startup);ready({ok:true});}
        world.publish(event);
      }catch{stop();}
    });
    function submit(v:Reflex,taskId:string){
      if(ended||pending)throw Error("Capture inactive or reflex already armed");
      const pixel=v.pixel && [...v.pixel.slice(0,4),parseInt(v.pixel[4].slice(1),16)];
      const id=randomUUID();
      return new Promise<Reply>(resolve=>{
        const timer=setTimeout(stop,v.timeoutMs+1000);
        pending={id,task:taskId,finish(reply){clearTimeout(timer);pending=undefined;resolve(reply);}};
        child.stdin.write(JSON.stringify({...v,id,pixel})+"\n");
      });
    }
    return {world,owner:task.id,room,app,target,started,stop,submit,pendingTask:()=>pending?.task};
  }
  return {
    start(task:Task,target:Parameters<typeof connect>[1],app:string){
      if(current)throw Error("A live window is already being observed");
      current=connect(task,target,app);update();return current;
    },
    session(task:Task){
      if(!current||roomOf(task)!==current.room)throw Error("Start an authorized world for this owner request first");
      return current;
    },
    cursor(agent:string,session:string,xy:[number,number]|null){
      if(current && [...active.values()].some(t=>t.to===agent && roomOf(t)===current?.room &&
        (store.getTask(t.id)?.deliveredSession===session))) current.world.cursor(agent,xy);
    },
    close(){unsubscribe();current?.stop();}
  };
}
export type EyesHost=ReturnType<typeof createEyesHost>;
