import type { ManagedProviderConnection, ManagedProviderConnectionProfile as Profile } from "./managed-provider-contract";
import type { ManagedProviderOwnerConnectionContext as Context } from "./managed-provider-owner";
import { conversationPrompt, conversationReply } from "./conversation-reply";
import {speechTiming} from "./latency-telemetry";
import {createHash,randomUUID} from "node:crypto";
import {redactSecrets} from "./inbox-core";

// Never copy the desktop session, its MCP configuration or its launch credentials.
export function asideContext(original:Context,id:string):Context {
  const environment={...original.environment};
  for(const key of Object.keys({...process.env,...environment}))if(key.toUpperCase().startsWith("M9R_"))environment[key]=undefined;
  const profile={...original.profile,connectionId:id};
  return {profile,sessionId:id,token:"",mcpConfigPath:'{"mcpServers":{}}',launcher:original.launcher,
    environment,prompt:"Answer the current conversation in text only. No tools or actions."};
}

// An overlapping voice answer owns only this transport. It never enters the
// desktop dispatcher, changes its generation or settles its work receipt.
export function voiceAsides(open:(profile:Profile,id:string)=>Promise<ManagedProviderConnection>){
  type Slot={connection?:ManagedProviderConnection; ready:Promise<number>; board?:string; model:Profile["model"]; effort:Profile["effort"]};
  const slots=new Map<string,Slot>();
  const active=new Map<string,{id:string;cancel:()=>void;done:Promise<void>}>();
  function retire(handle:string){
    const slot=slots.get(handle);
    slots.delete(handle);
    return slot?.connection?.stop().catch(()=>undefined);
  }
  function prepare(profile:Profile){
    const {handle,model,effort}=profile;
    const existing=slots.get(handle);
    if(existing)return existing;
    const slot:Slot={model,effort,ready:Promise.resolve().then(async()=>{
      const connection=await open(profile,"aside-"+randomUUID());
      if(slots.get(handle)!==slot){await connection.stop();throw Error("Dialogue closed");}
      slot.connection=connection;
      return (await connection.start()).generation;
    })};
    slots.set(handle,slot);
    void slot.ready.catch(()=>{if(slots.get(handle)===slot)return retire(handle);});
    return slot;
  }
  function cancel(handle:string,id?:string){
    const turn=active.get(handle);
    if(!turn||id&&turn.id!==id)return false;
    turn.cancel();return true;
  }
  function start(profile:Profile,id:string,requestId:string,peers:string[],prompt:()=>string|undefined,
    settle:(state:"completed"|"canceled"|"uncertain")=>Promise<unknown>,
    emit:(text:string,isError:boolean)=>void,board:()=>string,onClause?:(id:string,text:string)=>void,workId?:string){
    const {handle}=profile;
    cancel(handle);
    const control=new AbortController();
    let stopping:Promise<void>|undefined;
    const abort=()=>{if(!control.signal.aborted){control.abort();stopping=retire(handle);}};
    const timeout=setTimeout(abort,30000);
    const current=()=>!control.signal.aborted&&prompt();
    const done=Promise.resolve().then(async()=>{
      let state:"completed"|"canceled"|"uncertain"="uncertain";
      let failure="";
      let reply:ReturnType<typeof conversationReply>|undefined;
      try{
        speechTiming(requestId,"queue_exit",id);
        let slot=slots.get(handle);
        if(slot && (slot.model!==profile.model || slot.effort!==profile.effort)){
          await retire(handle);
          slot=undefined;
        }
        if(!current())return;
        let temperature:"warm"|"cold"=slot?.connection?.readiness().healthy?"warm":"cold";
        slot??=prepare(profile);
        let generation=await slot.ready;
        if(!current()||slots.get(handle)!==slot)return;
        if(!slot.connection?.readiness().healthy||slot.connection.status().generation!==generation){
          await retire(handle);
          if(!current())return;
          temperature="cold";
          slot=prepare(profile);
          generation=await slot.ready;
        }
        const connection=slot.connection!;
        const question=current();
        if(!question||slots.get(handle)!==slot||connection.status().generation!==generation)return;
        speechTiming(requestId,"aside_ready",id,Date.now(),undefined,{temperature,workId,osPid:connection.osPid,
          redactedConnId:createHash("sha256").update(connection.profile.connectionId).digest("hex").slice(0,12)});
        const rows=board();
        const delta=rows===slot.board?"unchanged":rows;
        reply=conversationReply(handle,peers,onClause&&(text=>{
          if(current()&&slots.get(handle)===slot&&connection.status().generation===generation)onClause(id,text);
        }),()=>speechTiming(requestId,"first_safe_text",id));
        let first=true;
        speechTiming(requestId,"provider_send",id);
        for await(const event of connection.send({taskId:id,connectionId:connection.profile.connectionId,handle,provider:profile.provider,
          cwd:profile.cwd,generation,prompt:conversationPrompt(handle,question+"\nWorkspace delta (status only): "+delta)})){
          if(!current()||slots.get(handle)!==slot||connection.status().generation!==generation)return;
          if(first&&(event.kind==="text"||event.kind==="result")){first=false;speechTiming(requestId,"first_provider_event",id);}
          if(event.kind==="text")reply.append(event);
          if(event.kind==="error")throw Error(event.error);
          if(event.kind==="tool")throw Error("Unexpected tool in a conversation");
          if(event.kind!=="result")continue;
          const result=reply.finish(event);
          if(result.isError)break;
          state="completed";
          slot.board=rows;
          emit(result.text,false);
          return;
        }
      }catch(error){
        failure=redactSecrets(error instanceof Error?error.message:String(error)).slice(0,1200);
      }finally{
        reply?.close();
        clearTimeout(timeout);
        if(active.get(handle)?.id===id){
          active.delete(handle);
          if(state!=="completed")stopping??=retire(handle);
        }
        if(state!=="completed"){
          if(!current())state="canceled";
          else {
            const reason=failure||"I couldn't finish that answer. Your desktop work is still separate.";
            console.warn("[voice-aside]",handle,reason);
            emit(reason,true);
          }
        }
        await Promise.all([settle(state),stopping]);
      }
    }).catch(error=>console.warn("[voice-aside]",error instanceof Error?error.name:"failed"));
    active.set(handle,{id,cancel:abort,done});
  }
  return {start,cancel,prepare,async close(){
    const pending=[...active.values()].map(turn=>{turn.cancel();return turn.done;});
    await Promise.all([...pending,...[...slots.keys()].map(retire)]);
  }};
}
