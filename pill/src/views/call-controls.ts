import { tauriInvoke } from "../shells/desktop";
import { callCharacters } from "./call-characters";
import { voiceMotion, calling, startCall, disconnectVoice, muteCall, voiceTelemetry } from "../core/live-call";
import { h, svg } from "./dom";

export function callControls(bar:HTMLElement,onHeightChange:()=>void,selected:()=>string[],all:()=>string[],send:(text:string,to:string[])=>Promise<unknown>,notice:(text:string,bad:boolean)=>void){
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
   const members=group?(selected().length>1?selected():all()):selected().slice(0,1);
   if(members.length<(group?2:1)){notice("Choose "+(group?"two agents":"an agent")+" first.",true);return;}
   let started:number|undefined;
   const elapsed=()=>{
     const s=started===undefined?0:Math.floor((performance.now()-started)/1000);
     return Math.floor(s/60)+":"+String(s%60).padStart(2,"0");
   };
   const mute=button("Mute",()=>{mute.textContent=muteCall()?"Unmute":"Mute";mute.setAttribute("aria-label",mute.textContent);});
   const status=h("span",{class:"call-state",role:"status",text:"Calling…"});
   const update=(event:Event)=>{
     const {speakingState:state,activeSpeaker,retry,readyAt}=(event as CustomEvent).detail;
     started??=readyAt;
     const label=state==="speaking"?`Speaking · ${activeSpeaker??"agent"}`:state==="transcribing"?"Transcribing":
       state==="thinking"?"Thinking":retry?"Please repeat":mute.textContent==="Unmute"?"Muted":"Listening";
     const line=elapsed()+" · "+label;
     if(status.textContent!==line)status.textContent=line;
   };
   const warn=(e:Event)=>notice("ElevenLabs unavailable for "+(e as CustomEvent).detail+" · Using local voice",true);
   voiceTelemetry.addEventListener("fallback",warn);
   voiceTelemetry.addEventListener("frame",update);
   const cast=callCharacters(members,voiceMotion);
   const panel=h("div",{class:"voice-bar call-panel"},cast.canvas,status,mute,button("End",disconnectVoice));
   row.replaceChildren();
   bar.before(panel);
   onHeightChange();
   startCall(group?"huddle":"solo",members,invoke,send,error=>{
     voiceTelemetry.removeEventListener("fallback",warn);
     voiceTelemetry.removeEventListener("frame",update);
     cast.stop();panel.remove();reset();onHeightChange();
     if(error){notice(error,true);return;}
     const summary=h("span",{class:"call-ended",role:"status",text:elapsed()+" · Call ended"});
     row.append(summary);setTimeout(()=>summary.remove(),3500);
   });
 }
 reset();
 window.addEventListener("pagehide",()=>{if(calling())disconnectVoice();});
 return row;
}
