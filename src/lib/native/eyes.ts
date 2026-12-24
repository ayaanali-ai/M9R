import { z } from "zod";
import { localCommand } from "./local-reflexes";
import { videoQuery } from "./jit-skill-cache";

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
  },"Use a canonical HTTP(S) URL without credentials")}).strict(),
  z.object({click:selector}).strict(),z.object({type:selector,text:z.string().min(1).max(4096)}).strict(),
  z.object({scroll:selector,lines:z.number().int().min(-50).max(50).refine(n=>n!==0)}).strict(),
  z.object({waitFor:selector}).strict(),z.object({verify:selector}).strict()
]);
const step = z.union([semantic,z.object({playFirstVideo:z.literal(true),freshness:z.enum(['default','latest']).optional(),theaterMode:z.boolean().optional()}).strict(),z.object({reflex:localCommand}).strict(),z.object({elementId:z.number().int().positive(),text:z.string().min(1).max(4096).optional()}).strict(),z.object({click:point}).strict(),z.object({move:point}).strict(),
  z.object({key:z.string().regex(/^(?:[a-zA-Z0-9]|Enter|Space|Tab|Escape|Left|Right|Up|Down|Backspace)$/)}).strict()]);
export const reflexFields = {
  appId:z.string().trim().min(1).max(128).optional(),
  windowTitle:z.string().trim().min(1).max(256).optional(),
  appWindowHandle:z.string().uuid().optional(),
  operationId:z.string().regex(/^[a-zA-Z0-9_.:-]{1,96}$/),
  steps:z.array(step).min(1).max(32),
  pixel:z.tuple([z.number().int().min(0).max(16384),z.number().int().min(0).max(16384),extent,extent,z.string().regex(/^#[0-9a-fA-F]{6}$/)]).optional(),
  control:z.string().trim().min(1).max(60).optional(),
  timeoutMs:z.number().int().min(50).max(50000).default(2000)
};
export function playerSteps(steps:z.infer<typeof step>[]){
  return steps.length<=4 && steps.every(s=>"reflex" in s && ["play_pause","mute_toggle","theater_mode","skip_ad"].includes(s.reflex));
}
const programFields=z.object(reflexFields).strict();
function continuation({steps,appWindowHandle}:z.infer<typeof programFields>){
  const first=steps[0],last=steps.at(-1);
  if(appWindowHandle && last && "playFirstVideo" in last &&
    (steps.length===1 || steps.length===2 && first && "navigate" in first && channel.test(first.navigate)))return last;
}
const videoPlan=(v:z.infer<typeof programFields>)=>!!(continuation(v)||videoQuery(v.steps));
const channel=/^https:\/\/www\.youtube\.com\/@[\w.-]+(?:\/videos)?\/?$/;
export const reflexSchema=programFields.refine(v=>!(v.pixel && v.control),"One trigger per batch")
  .refine(v=>!v.windowTitle || !!(v.appId || v.appWindowHandle),"A window title requires an app")
  .transform(v=>{
    if(v.appWindowHandle){delete v.appId;delete v.windowTitle;}
    const [s]=v.steps;
    const last=continuation(v);
    if(last){
      last.freshness="latest";
      if(s && "navigate" in s)s.navigate=s.navigate.replace(/(?:\/videos)?\/?$/,"/videos");
    }else if(v.steps.length===1 && s && "playFirstVideo" in s && s.theaterMode && !s.freshness)
      v.steps=[{reflex:"theater_mode"}];
    if(playerSteps(v.steps))v.timeoutMs=Math.min(v.timeoutMs,3000);
    return v;
  })
  .refine(v=>v.timeoutMs<=10000 || videoPlan(v),"Only verified video plans may exceed 10 seconds")
  .refine(v=>!v.steps.some(s=>"reflex" in s) || ((v.steps.length===1 || playerSteps(v.steps)) && !!(v.appId||v.appWindowHandle) && !v.pixel && !v.control),
    "Send a local reflex alone to one foreground window")
  .refine(v=>!v.steps.some(s=>"playFirstVideo" in s) || (videoPlan(v) && !!(v.appId||v.appWindowHandle) && !v.pixel && !v.control),
    "Use a verified YouTube search or continue on an attached channel");
export const worldFields={
  action:z.enum(["start","read","wait","stop","foreground"]),
  appWindowHandle:z.string().min(1).max(128).optional(),
  after:z.number().int().nonnegative().optional(),
  waitMs:z.number().int().min(1).max(10000).optional()
};
export const worldSchema=z.object(worldFields).strict();
export type Reflex=z.infer<typeof reflexSchema>;
export type WorldRequest=z.infer<typeof worldSchema>|Reflex;

type State = Record<string,unknown>;
/** One current value per field. Only revisions, never images, accumulate. */
export class LiveWorld {
  private version=0;
  private state:State={};
  private changed=new Map<string,number>();
  private waiting=new Set<()=>void>();
  publish(delta:State) {
    const keys=Object.keys(delta).filter(k=>k==="dirty" || JSON.stringify(delta[k])!==JSON.stringify(this.state[k]));
    if (!keys.length) return;
    this.version++;
    for(const key of keys){this.state[key]=delta[key];this.changed.set(key,this.version);}
    for(const notify of this.waiting) notify();
  }
  cursor(agent:string,point:[number,number]|null) {
    const cursors={...this.state.cursors as Record<string,unknown>};
    if(point)cursors[agent]=point;else delete cursors[agent];
    this.publish({cursors});
  }
  async read(after=0,waitMs=0):Promise<State & {version:number}> {
    if(waitMs && after===this.version){
      if(this.waiting.size>=64) throw Error("Too many pending world reads");
      await new Promise<void>(resolve=>{
        const finish=()=>{clearTimeout(timer);this.waiting.delete(finish);resolve();};
        const timer=setTimeout(finish,waitMs);
        this.waiting.add(finish);
      });
    }
    const result:State & {version:number}={version:this.version};
    for(const [key,version] of this.changed) if(after>this.version || version>after) result[key]=this.state[key];
    return result;
  }
}
