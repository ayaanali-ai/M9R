import {deadline} from "./speculative-runner";
import { z } from "zod";
import type { EyesHost } from "./eyes-host";

export const localCommand=z.enum([
  "focus_window","minimize_window","maximize_window","restore_window","close_window","snap_left","snap_right","switch_window","new_tab","close_tab","next_tab","prev_tab","reopen_tab","navigate_url","back","forward","reload","find_in_page","scroll","zoom_in","zoom_out","zoom_reset","play_pause","mute_toggle","volume_up","volume_down","theater_mode","fullscreen_toggle","skip_ad","seek_forward","seek_backward","select_all","copy","cut","paste_text","replace_text","undo","redo","save","submit_enter","dismiss_escape",
  "nav_back","nav_forward","tab_close","tab_refresh"
]);
const text=z.string().min(1).max(4096).refine(s=>!s.includes("\0"));
export const reflexStep=z.union([
  z.object({...deadline,reflex:z.literal("navigate_url"),args:z.object({url:z.string().max(2048).url().refine(s=>{
    const u=URL.parse(s);return !!u && ["https:","http:"].includes(u.protocol)&&!u.username&&!u.password&&!/\s/.test(s);
  })}).strict()}).strict(),
  z.object({...deadline,reflex:z.enum(["paste_text","replace_text","find_in_page"]),args:z.object({text,restoreClipboard:z.boolean().optional()}).strict()}).strict(),
  z.object({...deadline,reflex:z.literal("scroll"),args:z.object({direction:z.enum(["up","down","left","right","top","bottom","page_up","page_down"]),amount:z.number().int().min(1).max(50).optional()}).strict()}).strict(),
  z.object({...deadline,reflex:localCommand.exclude(["navigate_url","paste_text","replace_text","find_in_page","scroll"])}).strict()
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
