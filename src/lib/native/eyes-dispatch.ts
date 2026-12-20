import { classifyWebActionRisk } from "./risk-core";
import { desktopWindowMutationTarget, type MultiplayerDispatchFence } from "./multiplayer-dispatch-fence";
import type { MultiplayerRuntime } from "./multiplayer-runtime";
import type { StageApprovalRequest } from "./web-broker-core";
import type { EyesHost } from "./eyes-host";
import { worldSchema,reflexSchema,type Reflex } from "./eyes";
import type { Task } from "./inbox-core";

type Identity={handle:string;provider:string;sessionId:string};
type Window={pid:number;windowId:string;processGeneration:string;stageName:string};
export function eyesDispatch(deps:{
 host:EyesHost; fence:MultiplayerDispatchFence; beginWrite:MultiplayerRuntime["beginWindowWrite"];
 authorize:(token:string,id:string)=>{identity:Identity;task:Task};
 chrome?:(window:Window,v:Reflex,check:()=>void,native:(steps:Reflex["steps"])=>Promise<{ok:boolean;error?:unknown}>)=>Promise<({ok:boolean;error?:string})|undefined>;
 prepare?:(token:string,id:string,v:Reflex)=>Promise<string>;
 cursor?:(identity:Identity,x:number,y:number)=>Promise<unknown>;
 attachment:(app:string,identity:Identity)=>Window|undefined;
 revision:(window:Window,surface:string)=>[number|undefined,number|undefined];
 approve:(approval:StageApprovalRequest)=>Promise<boolean>;
 queue:<T>(key:string,work:()=>Promise<T>)=>Promise<T>;
}){
 return async (token:string,id:string,raw:unknown)=>{
  const v=worldSchema.or(reflexSchema).parse(raw);
  const {identity,task}=deps.authorize(token,id);
  const {host,fence}=deps;
  if("action" in v && v.action==="foreground")return {ok:true,...host.foreground.snapshot()};
  if("action" in v && v.action!=="start"){
    const session=host.session(task);
    if(v.action==="stop"){
      if(id!==session.owner)throw Error("Only the capture owner can stop this session");
      session.stop();return {ok:true};
    }
    const result=await session.world.read(v.after,v.action==="wait"?v.waitMs??5000:0);
    deps.authorize(token,id);
    return {ok:true,...result};
  }
  const start="action" in v;
  const once=!start && !!(v.appId || v.appWindowHandle);
  const session=start||once?undefined:host.session(task);
  if(session && session.owner!==id)throw Error("Only the originating task may send window input");
  const app=start?v.appWindowHandle:once?await deps.prepare?.(token,id,v):session!.app;
  deps.authorize(token,id);
  const window=app ? deps.attachment(app,identity) : undefined;
  if(!window || (session && session.target!==window))throw Error("Attach and observe the exact application first");
  if(!app)throw Error('Missing app handle');
  const target=desktopWindowMutationTarget(window);
  const [revision,epoch]=once ? [fence.surfaceRevision(target.surfaceId),fence.surfaceMutationRevision(target.surfaceId)] : deps.revision(window,target.surfaceId);
  if(revision===undefined || epoch===undefined)throw Error("Observe this app window before capture or input");
  const step=start?"Share live window changes and UI controls with this task’s agents":(once?"Observe and send targeted input ":"Send targeted input ")+JSON.stringify(v,(k,x)=>k==="text" ? "[text length "+x.length+"]" : x);
  const {controls,window:front}=host.foreground.snapshot();
  const visible=front?.pid===window.pid && BigInt(front.windowId)===BigInt(window.windowId) ? controls : [];
  const risk=start ? "desktop" : v.steps.flatMap(s=>{
    if("elementId" in s)return visible.filter(c=>c.id===s.elementId).map(c=>c.name);
    if("key" in s && ["Enter","Space"].includes(s.key))return visible.filter(c=>c.focus).map(c=>c.name);
    if(!("click" in s))return [];
    if(!Array.isArray(s.click))return [s.click.label];
    const [x,y]=s.click;
    return visible.filter(({rect:r})=>x>=r.x && x<r.x+r.width && y>=r.y && y<r.y+r.height).map(c=>c.name);
  }).map(targetLabel=>classifyWebActionRisk({action:"click",targetLabel}).category)
    .find(category=>category==="money" || category==="destroy" || category==="outside");
  if(risk && !await deps.approve({taskId:id,agent:identity.handle,provider:identity.provider,sessionId:identity.sessionId,
    action:start?"capture":"input",risk,targetLabel:"Window "+window.windowId+" PID "+window.pid,step,timeoutMs:40000}))
    throw Error("Owner did not approve");
  const recheck=()=>{
    deps.authorize(token,id);
    if(deps.attachment(app,identity)!==window)throw Error("Window binding changed");
  };
  recheck();
  if(start){
    const live=host.start(task,window,app);
    const ready=await live.started;
    if(!ready.ok)return ready;
    return {ok:true,...await live.world.read()};
  }
  return deps.queue(window.stageName,async()=>{
    recheck();
    if(!once && host.session(task)!==session)throw Error("Observation ended");
    const writer=deps.beginWrite(identity,id,target.surfaceId);
    if(!writer.ok)throw Error(writer.error);
    try{
      const begun=await fence.begin({agent:identity.handle,provider:identity.provider,sessionId:identity.sessionId,
        operationId:v.operationId,target,expectedMutationRevision:revision,expectedSurfaceMutationRevision:epoch});
      if(!begun.ok)throw Error(begun.error);
      if(begun.duplicate)throw Error("Operation already claimed. Inspect before retrying.");
      const tx=begun.transaction;
      try{
        recheck();
        let live=session, attempted=false;
        const end=Date.now()+v.timeoutMs;
        const native=async (input:Reflex["steps"])=>{
          live??=host.start(task,window,app,!v.pixel && !v.control);
          const ready=await live.started;
          if(!ready.ok)return ready;
          let sent=0;
          const parts=input.some(s=>"elementId" in s)?input.map(s=>[s]):[input];
          for(let steps of parts){
            recheck();
            const s=steps[0]!;
            if("elementId" in s){
              try{
                const {key,name}=host.foreground.control(s.elementId,window,!!s.text);
                if(name!==visible.find(c=>c.id===s.elementId)?.name && classifyWebActionRisk({action:"click",targetLabel:name}).risky)
                  throw Error("Approval target changed");
                const click=host.foreground.center(s.elementId,window);
                const bound=s.text?{click,text:s.text,runtime:key}:key.startsWith("[")?{click,runtime:key}:{click};
                steps=[bound];
              }catch(error){return {ok:false,error:String(error),attempted,sent};}
            }
            const part=await live.submit({...v,steps,pixel:sent?undefined:v.pixel,control:sent?undefined:v.control,timeoutMs:Math.max(0,end-Date.now())},id,
              (x,y)=>{void deps.cursor?.(identity,x,y).catch(()=>undefined);});
            attempted ||= part.attempted!==false;
            if(parts.length===1)return part;
            if(!part.ok)return {...part,sent,attempted};
            sent++;
          }
          return {ok:true,sent,attempted};
        };
        let reply:Record<string,unknown>&{ok:boolean};
        try {reply=await deps.chrome?.(window,v,recheck,native)??await native(v.steps);}
        finally {if(once)live?.stop();}
        if(reply.ok){
          const receipt=await tx.commit({status:"applied"});
          if(receipt.status!=="committed")return {ok:false,error:"Input outcome unresolved. Observe the target before another action.",dispatchState:"uncertain"};
          return reply;
        }
        const refused=reply.attempted===false;
        await tx.abort(String(reply.error),{status:refused?"refused":"uncertain"});
        return {...reply,dispatchState:refused?"not-dispatched":"uncertain"};
      }catch(e){await tx.abort(String(e),{status:"uncertain"});throw e;}
    }finally{writer.finish?.();}
  });
 };
}
