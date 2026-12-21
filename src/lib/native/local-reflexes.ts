import { z } from "zod";
import type { EyesHost } from "./eyes-host";

export const localCommand=z.enum([
  "play_pause","mute_toggle","nav_back","nav_forward","tab_close","tab_refresh","skip_ad","theater_mode"
]);
const direct=new Set(["skip ad","pause","play","volume up","volume down","mute","unmute","close tab","go back","scroll down","scroll up","open chrome","open file explorer","theater_mode","tab_refresh"]);
export function localIntent(text:string){
  let words=text.toLowerCase().trim().replace(/[.!]+$/,"").replace(/\s+/g," ");
  for(const prefix of ["all right, ","alright, ","okay, ","please "])if(words.startsWith(prefix)){words=words.slice(prefix.length);break;}
  switch(words){
    case "skip the ad":case "skip ads":return "skip ad";
    case "volume mute":return "mute";
    case "resume":return "play";
    case "refresh":return "tab_refresh";
    case "theater mode":case "theatre mode":return "theater_mode";
  }
  return direct.has(words)?words:undefined;
}

export async function ownerReflex(host:EyesHost,command:string){
  const window=host.foreground.snapshot().window;
  const name=command==="skip ad"?"skip_ad":command==="go back"?"nav_back":command==="close tab"?"tab_close":command;
  const parsed=localCommand.safeParse(name);
  if(!parsed.success)return host.local(command);
  return !!window && (await dispatchLocalReflex(host,window,parsed.data)).hit;
}
// Called under the same window lease and mutation transaction as an ordinary plan.
export async function dispatchLocalReflex(host:EyesHost,target:{pid:number;windowId:string},command:z.infer<typeof localCommand>,present?:import("./eyes").PresentPoint){
  const start=performance.now();
  const hit=await host.local(command,target,present);
  return {ok:true,hit,attempted:hit,sent:Number(hit),transport:"win32",dispatchMs:performance.now()-start};
}
