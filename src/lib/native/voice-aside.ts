import type { ManagedProviderConnection, ManagedProviderConnectionProfile as Profile } from "./managed-provider-contract";
import type { ManagedProviderOwnerConnectionContext as Context } from "./managed-provider-owner";
import { conversationPrompt, conversationReply } from "./conversation-reply";
import {speechTiming} from "./latency-telemetry";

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
  const active=new Map<string,{id:string;cancel:()=>void;done:Promise<void>}>();
  function cancel(handle:string,id?:string){
    const turn=active.get(handle);
    if(!turn||id&&turn.id!==id)return false;
    turn.cancel();return true;
  }
  function start(profile:Profile,id:string,requestId:string,peers:string[],prompt:()=>string|undefined,
    settle:(state:"completed"|"canceled"|"uncertain")=>Promise<unknown>,
    emit:(text:string,isError:boolean)=>void){
    const {handle}=profile;
    cancel(handle);
    const control=new AbortController();
    let connection:ManagedProviderConnection|undefined,stopping:Promise<void>|undefined;
    const stop=()=>connection&&(stopping??=connection.stop().catch(()=>undefined));
    const abort=()=>{control.abort();void stop();};
    const timeout=setTimeout(abort,30000);
    const current=()=>!control.signal.aborted&&prompt();
    const done=(async()=>{
      let state:"completed"|"canceled"|"uncertain"="uncertain";
      try{
        speechTiming(requestId,"queue_exit",id);
        connection=await open(profile,id);
        if(!current())return;
        const {generation}=await connection.start();
        const question=current();
        if(!question)return;
        const reply=conversationReply(handle,peers);
        let first=true;
        for await(const event of connection.send({taskId:id,connectionId:id,handle,provider:profile.provider,
          cwd:profile.cwd,generation,prompt:conversationPrompt(handle,question)})){
          if(!current())return;
          if(first&&(event.kind==="text"||event.kind==="result")){first=false;speechTiming(requestId,"first_provider_event",id);}
          if(event.kind==="text")reply.append(event);
          if(event.kind==="tool")throw Error("Unexpected tool in a conversation");
          if(event.kind!=="result")continue;
          const result=reply.finish(event);
          if(result.isError)break;
          state="completed";
          emit(result.text,false);
          return;
        }
      }finally{
        clearTimeout(timeout);
        if(active.get(handle)?.id===id)active.delete(handle);
        if(state!=="completed"){
          if(!current())state="canceled";
          else emit("I couldn't finish that answer. Your desktop work is still separate.",true);
        }
        await Promise.all([settle(state),stop()]);
      }
    })().catch(error=>console.warn("[voice-aside]",error instanceof Error?error.name:"failed"));
    active.set(handle,{id,cancel:abort,done});
  }
  return {start,cancel,async close(){
    await Promise.all([...active.values()].map(turn=>{turn.cancel();return turn.done;}));
  }};
}
