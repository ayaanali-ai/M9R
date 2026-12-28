import {extended,deadline} from "./speculative-runner";
import { z } from "zod";
import { reflexStep } from "./local-reflexes";


const point = z.tuple([z.number().int().min(-32768).max(32767),z.number().int().min(-32768).max(32767)]);
const waypoint=z.object({
  action:z.enum(["move","hover","click","type","scroll","reflex","idle"]),
  rect:z.object({x:z.number().int(),y:z.number().int(),width:z.number().int().positive().max(32768),height:z.number().int().positive().max(32768)}).optional(),
  direction:z.union([z.literal(-1),z.literal(1)]).optional()
});
export type Waypoint=z.infer<typeof waypoint>;
export type PresentPoint=(x:number,y:number,motion:Waypoint)=>void;
export function presentPoint(raw:unknown,send?:PresentPoint){
  if(!send || !raw || typeof raw!=="object" || !("point" in raw))return;
  const xy=point.safeParse(raw.point),event=waypoint.safeParse(raw);
  if(!xy.success)return;
  const [x,y]=xy.data;
  const motion=event.success?event.data:{action:"move" as const};
  const r=motion.rect;
  if(r && (x!==r.x+Math.floor(r.width/2) || y!==r.y+Math.floor(r.height/2)))return;
  try{send(x,y,motion);}catch{/* Presentation cannot interrupt input. */}
}
const extent = z.number().int().positive().max(4096);
const selector=z.object({role:z.string().min(1).max(80),label:z.string().max(160),value:z.string().max(4096).optional()}).strict();
const semantic=z.union([
  z.object({navigate:z.string().max(2048).url().refine(raw=>{
    const url=URL.parse(raw);
    return !!url && ["https:","http:"].includes(url.protocol) && !url.username && !url.password && url.href===raw;
  },"Use a canonical HTTP(S) URL without credentials") ,...deadline}).strict(),
  z.object({click:selector ,...deadline}).strict(),z.object({type:selector,text:z.string().min(1).max(4096) ,...deadline}).strict(),
  z.object({scroll:selector,lines:z.number().int().min(-50).max(50).refine(n=>n!==0) ,...deadline}).strict(),
  z.object({waitFor:selector ,...deadline}).strict(),z.object({verify:selector ,...deadline}).strict()
]);
const step = z.union([extended,semantic,z.object({playFirstVideo:z.literal(true),freshness:z.enum(['default','latest']).optional(),theaterMode:z.boolean().optional() ,...deadline}).strict(),reflexStep,z.object({elementId:z.number().int().positive(),text:z.string().min(1).max(4096).optional() ,...deadline}).strict(),z.object({click:point ,...deadline}).strict(),z.object({move:point ,...deadline}).strict(),
  z.object({key:z.string().regex(/^(?:[a-zA-Z0-9]|Enter|Space|Tab|Escape|Left|Right|Up|Down|Backspace)$/) ,...deadline}).strict()]);
export const reflexFields = {
  appId:z.string().trim().min(1).max(128).optional(),
  windowTitle:z.string().trim().min(1).max(256).optional(),
  appWindowHandle:z.string().max(128).optional(),
  operationId:z.string().regex(/^[a-zA-Z0-9_.:-]{1,96}$/),
  steps:z.array(step).min(1).max(20),
  pixel:z.tuple([z.number().int().min(0).max(16384),z.number().int().min(0).max(16384),extent,extent,z.string().regex(/^#[0-9a-fA-F]{6}$/)]).optional(),
  control:z.string().trim().min(1).max(60).optional(),
  timeoutMs:z.number().int().min(50).max(30000).default(15000)
};
export function playerSteps(steps:z.infer<typeof step>[]){
  return steps.length<=4 && steps.every(s=>"reflex" in s && ["play_pause","mute_toggle","theater_mode","skip_ad"].includes(s.reflex));
}
const programFields=z.object(reflexFields).strict();
export const reflexSchema=programFields.refine(v=>!(v.pixel && v.control),"One trigger per batch")
  .refine(v=>!v.steps.some(s=>"followMarker" in s)||(!!v.appWindowHandle&&v.steps.length===1&&!v.pixel&&!v.control),
    "Use one followMarker step on an attached window")
  .refine(v=>!v.windowTitle || !!(v.appId || v.appWindowHandle),"A window title requires an app")
  .refine(v=>v.appWindowHandle===undefined || !!v.appId || z.string().uuid().safeParse(v.appWindowHandle).success,"Invalid window handle")
  .transform(v=>{
    if(v.appWindowHandle!==undefined && !z.string().uuid().safeParse(v.appWindowHandle).success)delete v.appWindowHandle;
    if(v.appWindowHandle){delete v.appId;delete v.windowTitle;}
    const [s]=v.steps;
    const end=v.steps.at(-1),prior=v.steps.at(-2);
    if(end&&"waitForVisualSettle" in end&&prior&&"navigate" in prior){
      v.steps[v.steps.length-1]={waitForUrlMatch:prior.navigate,...(end.timeoutMs?{timeoutMs:end.timeoutMs}:{})};
    }
    if(!v.appWindowHandle && v.steps.length===1 && s && "playFirstVideo" in s && s.theaterMode && !s.freshness)
      v.steps=[{reflex:"theater_mode"}];
    if(playerSteps(v.steps))v.timeoutMs=Math.min(v.timeoutMs,3000);
    return v;
  })
  .refine(v=>!v.steps.some(s=>"playFirstVideo" in s) || !!(v.appId||v.appWindowHandle),"Select the playback window");
export const worldFields={
  action:z.enum(["start","read","wait","stop","foreground"]),
  appWindowHandle:z.string().min(1).max(128).optional(),
  after:z.number().int().nonnegative().optional(),
  waitMs:z.number().int().min(1).max(10000).optional()
};
export const worldSchema=z.object(worldFields).strict();
export type Reflex=z.infer<typeof reflexSchema>;
export type WorldRequest=z.infer<typeof worldSchema>|Reflex;

export { LiveWorld } from "./world-state";
