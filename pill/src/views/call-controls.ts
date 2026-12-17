import { tauriInvoke } from "../shells/desktop";
import { calling, startCall, disconnectVoice, muteCall } from "../core/live-call";
import { h } from "./dom";

export function callControls(selected:()=>string[],all:()=>string[],send:(text:string,to:string[])=>Promise<unknown>,notice:(text:string,bad:boolean)=>void){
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
   const open=button("Call",()=>row.replaceChildren(button("Solo call",()=>begin(false)),
     button("Group huddle",()=>begin(true)),button("Cancel",reset)));
   row.replaceChildren(open);
 };
 function begin(group:boolean){
   const members=group?(selected().length>1?selected():all()):selected().slice(0,1);
   if(members.length<(group?2:1)){notice("Choose "+(group?"two agents":"an agent")+" first.",true);return;}
   const started=Date.now();
   const mute=button("Mute",()=>{mute.textContent=muteCall()?"Unmute":"Mute";mute.setAttribute("aria-label",mute.textContent);});
   row.replaceChildren(mute,button("End",disconnectVoice));
   startCall(group?"huddle":"solo",members,invoke,send,error=>{
     reset();
     if(error){notice(error,true);return;}
     const s=Math.floor((Date.now()-started)/1000);
     const summary=h("span",{class:"call-ended",role:"status",text:Math.floor(s/60)+":"+String(s%60).padStart(2,"0")+" · Call ended"});
     row.append(summary);setTimeout(()=>summary.remove(),3500);
   });
 }
 reset();
 window.addEventListener("pagehide",()=>{if(calling())disconnectVoice();});
 return row;
}
