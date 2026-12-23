import { tauriInvoke } from "../shells/desktop";
import { callChannel } from "./call-dock";
import {State} from "../core/state";
import { voiceMotion, calling, startCall, disconnectVoice, muteCall, muteSpeaker, callSettings, voiceTelemetry } from "../core/live-call";
import { h, svg } from "./dom";

export type Presentation=NonNullable<ReturnType<typeof callSettings>> & {
  members:string[]; origin:number; motion:typeof voiceMotion; readyAt?:number; speaker?:string; retry?:boolean; listening?:boolean;
  tasks:{name:string;activeTaskId?:string;runState:string}[];
  receipts:{from?:string;completedTaskId?:string}[];
};
// Only the Notch owns audio and task state. No message text, credentials or PCM cross this channel.
export function shareCall(members:string[]){
  const {id}=callSettings()!;
  const channel=new BroadcastChannel(callChannel);
  const view:Presentation={...callSettings()!,members,origin:performance.timeOrigin,motion:voiceMotion,tasks:[],receipts:[]};
  const publish=()=>{
    const settings=callSettings();
    if(settings?.id===id)channel.postMessage(Object.assign(view,settings));
  };
  const activity=()=>{
    view.tasks=State.tasks.filter(t=>members.includes(t.name)).map(({name,activeTaskId,runState})=>({name,activeTaskId,runState}));
    const receipts=new Map<string,string>();
    for(const {from,completedTaskId} of State.chatHistory){
      if(from&&members.includes(from)&&completedTaskId)receipts.set(from,completedTaskId);
    }
    view.receipts=Array.from(receipts,([from,completedTaskId])=>({from,completedTaskId}));
  };
  const update=(e:Event)=>{
    const {readyAt,activeSpeaker,retry,speakingState}=(e as CustomEvent).detail;
    view.readyAt=readyAt;
    view.retry=retry;
    view.listening=speakingState==="listening";
    view.speaker=speakingState==="speaking"?activeSpeaker:undefined;
    publish();
  };
  channel.onmessage=({data})=>{
    if(data?.action==="ready")return publish();
    if(data?.id!==id||callSettings()?.id!==id)return;
    if(data.action==="end")return disconnectVoice();
    if(data.action==="mic")muteCall();
    if(data.action==="speaker")muteSpeaker();
    publish();
  };
  const unsubscribe=State.subscribe(activity);
  activity();publish();
  voiceTelemetry.addEventListener("motion",publish);
  voiceTelemetry.addEventListener("frame",update);
  return ()=>{
    unsubscribe();
    voiceTelemetry.removeEventListener("motion",publish);
    voiceTelemetry.removeEventListener("frame",update);
    channel.postMessage({id,ended:true});channel.close();
  };
}

export function callControls(selected:()=>string[],all:()=>string[],send:(text:string,to:string[],utteranceId:string)=>Promise<unknown>,notice:(text:string,bad:boolean)=>void){
 const host=tauriInvoke();
 if(!host || !location.pathname.endsWith("/") && !location.pathname.endsWith("index.html"))return null;
 const invoke=host;
 const row=h("div",{class:"voice-bar"});
 const button=(label:string,fn:()=>void)=>{
   const b=h("button",{type:"button",title:label,"aria-label":label,text:label});
   b.onclick=fn;
   return b;
 };
 const reset=()=>{
   const open=button("Start a call",()=>row.replaceChildren(button("Solo call",()=>begin(false)),
     button("Group huddle",()=>begin(true)),button("Cancel",reset)));
   const phone = svg("M6.5 3H4.8A1.8 1.8 0 0 0 3 5c.9 8.4 7.6 15.1 16 16a1.8 1.8 0 0 0 2-1.8v-2.1c0-.8-.5-1.5-1.3-1.7l-3.3-1a1.8 1.8 0 0 0-1.8.5l-1.2 1.2a15 15 0 0 1-5.5-5.5l1.2-1.2a1.8 1.8 0 0 0 .5-1.8l-1-3.3A1.8 1.8 0 0 0 6.5 3Z",16,{stroke:1.8});
   phone.style.display="block";
   open.replaceChildren(phone);
   row.replaceChildren(open);
 };
 function begin(group:boolean){
   if(calling())return;
   const members=group?(selected().length>1?selected():all()):selected().slice(0,1);
   if(members.length<(group?2:1)){notice("Choose "+(group?"two agents":"an agent")+" first.",true);return;}
   let started:number|undefined;
   const elapsed=()=>{
     const s=started===undefined?0:Math.floor((performance.now()-started)/1000);
     return Math.floor(s/60)+":"+String(s%60).padStart(2,"0");
   };
   const status=h("span",{class:"call-ended",role:"status",hidden:true});
   const update=(event:Event)=>{
     const frame=(event as CustomEvent).detail;
     started??=frame.readyAt;
     if(status.textContent!==(frame.status??"")){status.textContent=frame.status??"";status.hidden=!frame.status;}
   };
   const warn=(e:Event)=>notice("ElevenLabs unavailable for "+(e as CustomEvent).detail+" · Using local voice",true);
   voiceTelemetry.addEventListener("fallback",warn);
   voiceTelemetry.addEventListener("frame",update);
   const end=button("End call",disconnectVoice);
   end.replaceChildren(svg("M2 16c0-10 20-10 20 0h-6v-3c-2-1-6-1-8 0v3z",16,{fill:"#ff4657"}));
   row.replaceChildren(status,end);
   startCall(group?"huddle":"solo",members,invoke,send,error=>{
     voiceTelemetry.removeEventListener("fallback",warn);
     voiceTelemetry.removeEventListener("frame",update);
     stop();reset();
     if(error){notice(error,true);return;}
     const summary=h("span",{class:"call-ended",role:"status",text:elapsed()+" · Call ended"});
     row.append(summary);setTimeout(()=>summary.remove(),3500);
   });
   const stop=shareCall(members);
 }
 reset();
 window.addEventListener("pagehide",()=>{if(calling())disconnectVoice();});
 return row;
}
