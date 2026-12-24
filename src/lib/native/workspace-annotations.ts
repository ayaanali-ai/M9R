import { z } from "zod";

const pixel = z.number().int().min(-65536).max(65536);
const rect = z.object({ x: pixel, y: pixel, width: pixel.positive(), height: pixel.positive() }).strict();
export const annotationSchema = z.union([
  z.object({ clear: z.literal(true) }).strict(),
  z.object({ text: z.string().trim().min(1).max(120).optional(), rect: rect.optional() })
    .strict().refine(a => a.text || a.rect),
]);
export type Annotation = z.infer<typeof annotationSchema>;
const point = z.object({ x: pixel, y: pixel }).strict();
function place(v:Spatial,[w,h]:number[]){
  if(v.elementId || v.action==="clear" || (!v.text && !v.shape && !v.path))return v;
  const normalized=v.units==="percent" || (!!v.zone && v.units!=="pixels");
  const left=w*(v.zone==="right" ? .5 : v.zone==="center" ? .31 : .12), top=h*.12;
  const width=w*(v.zone ? .38 : .76),height=h*.74;
  const axis=(x:number,min:number,length:number,extent=0)=>Math.round(Math.max(min,Math.min(min+length-extent,normalized?min+x*length/100:x)));
  const point=({x,y}:{x:number;y:number})=>({x:axis(x,left,width),y:axis(y,top,height)});
  if(v.points)return {...v,points:v.points.map(point)};
  const size=typeof v.size==="number"?Math.floor(Math.min(v.size,width,height)):v.size;
  const dim=(n:number|undefined,max:number)=>n && Math.max(1,Math.floor(Math.min(max,normalized?n*max/100:n)));
  const dx=dim(v.width,width),dy=dim(v.height,height);
  const edge=typeof size==="number"?size:undefined;
  return {...v,size,width:dx,height:dy,
    x:axis(v.x??(normalized?50:left+width/2),left,width,edge??dx),
    y:axis(v.y??(normalized?10:top),top,height,edge??dy)};
}
const styles = {
  size: z.enum(["small","normal","large"]).optional(),
  style: z.enum(["pen","pencil","marker"]).optional(),
  color: z.string().regex(/^(?:#[a-f\d]{3,4}|#[a-f\d]{6}(?:[a-f\d]{2})?|[a-z]{1,32})$/i).optional(),
  fontSize: z.number().min(6).max(320).optional(),
  fontFamily: z.string().trim().min(1).max(80).regex(/^[\p{L}\p{N} _.-]+$/u).optional(),
  strokeWidth: z.number().positive().max(80).optional(),
};
const styleSchema = z.object(styles);
// Explicit absolute commands only. Keep parsing bounded and never interpolate markup.
export function validSketch(d:string){
  const tokens=d.match(/[MLQC]|\d+(?:\.\d+)?/g);
  if(!tokens || tokens.length>768 || tokens[0]!=="M" || tokens.join("")!==d.replace(/[\s,]/g,""))return false;
  let drawn=false;
  for(let i=0;i<tokens.length;){
    const cmd=tokens[i++];
    if(cmd==="M"){if(i>1&&!drawn)return false;drawn=false;}
    else if(["L","Q","C"].includes(cmd))drawn=true;
    else return false;
    const count=cmd==="C"?6:cmd==="Q"?4:2;
    for(let n=0;n<count;n++)if(!(Number(tokens[i++])<=100))return false;
  }
  return drawn;
}
export const spatialFields = {
  ...styles,
  barrierId:z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/).optional(),
  expectedParticipants:z.array(z.string().regex(/^[a-z][a-z0-9_.-]{0,39}$/)).min(1).max(12).optional(),
  units:z.enum(["percent","pixels"]).optional(), zone:z.enum(["left","center","right"]).optional(),
  size:z.union([styles.size.unwrap(),z.number().int().min(1).max(4096)]).optional(),
  path:z.string().min(1).max(4096).refine(validSketch).optional(),
  elementId: z.number().int().positive().optional(),
  action: z.enum(["type", "text", "write", "draw", "clear"]),
  id: z.string().regex(/^[\w.:-]{1,64}$/).default("main").describe("Agent-local key. Reuse to replace or clear an item."),
  text: z.string().trim().min(1).max(240).optional(),
  x: pixel.optional(), y: pixel.optional(), width: pixel.positive().optional(), height: pixel.positive().optional(),
  shape: z.enum(["circle", "rect", "highlight", "arrow", "freehand", "path", "underline"]).optional(),
  points: z.array(point).min(2).max(256).optional(),
};
export const spatialSchema = z.object(spatialFields).strict().refine(v => {
  if (!!v.barrierId !== !!v.expectedParticipants || (v.expectedParticipants &&
    (new Set(v.expectedParticipants).size!==v.expectedParticipants.length || v.action==="clear" || (!v.text && !v.shape && !v.path)))) return false;
  if(v.path || v.shape==="path" || typeof v.size==="number")
    return v.action==="draw" && !!v.path && (!v.shape || v.shape==="path") && typeof v.size==="number"
      && v.x!==undefined && v.y!==undefined && !v.points && !v.elementId && !v.text;
  if (v.elementId !== undefined) return v.x===undefined && v.y===undefined && !v.points && (v.action==="draw" ? ["circle","highlight","rect","underline"].includes(v.shape??"") : !!v.text && v.action!=="clear");
  if (v.action === "clear") return true;
  if (!v.text && !v.shape && Object.values(styleSchema.parse(v)).some(x => x !== undefined)) return true;
  if (v.action !== "draw") return !!v.text && (v.x === undefined) === (v.y === undefined);
  if (v.shape === "arrow") return v.points?.length === 2;
  if (v.shape === "freehand") return !!v.points;
  return !!v.shape && !!v.width && !!v.height && v.x !== undefined && v.y !== undefined;
}, "Supply text, a bounding rectangle, or points appropriate to the action.");
export type Spatial = z.infer<typeof spatialSchema>;
export type Cue = z.infer<typeof styleSchema> & Partial<Pick<Spatial, "shape" | "path" | "points" | "x" | "y">> & { cursorColor?:readonly [number,number,number]; spatialId?: string; id: string; agent: string; startedAt?: number; text?: string; rect?: z.infer<typeof rect>; expiresAt: number };

export function workspaceAnnotations(now: () => number, changed: (immediate?: boolean) => void, redact: (s: string) => string, elementRect?: (id:number)=>NonNullable<Cue["rect"]>, screen=()=>[1920,1080]) {
  let items: Cue[] = [];
  // Keep verified session IDs out of UI snapshots. Replacing a cue retires its binding.
  const owners = new WeakMap<Cue, string>();
  const measured = new WeakMap<Cue,[number,number,number,number]>();
  const current = () => items.filter(item => item.expiresAt > now());
  const clean = (s:string) => redact(s.replace(/^(?:@(?:claude|codex|opencode|gemini|hermes):\s*)+/i,"")).replace(/[\p{Cc}]/gu," ");
  const roles=new Map<string,string>();
  type Entry={agent:string,v:Spatial,sessionId:string,color?:Cue["cursorColor"]};
  const rounds=new Map<string,{members:string[],until:number,entries:Map<string,Entry>,done:boolean}>();
  function apply(agent:string,v:Spatial,sessionId:string|undefined,cursorColor:Cue["cursorColor"],time:number,publish:boolean){
      v=place(v,screen());
      const ink={strokeWidth:v.strokeWidth, color:v.color??(cursorColor && "rgb("+cursorColor.join(",")+")"),fontSize:19,fontFamily:"sans"};
      if(typeof v.size==="number"){
        const {size,...rest}=v;
        v={...rest,width:size,height:size,shape:"path"};
      }
      if(v.elementId){
        const target=elementRect?.(v.elementId);
        if(!target)return false;
        v={...v,...target};
      }
      const active = current();
      const prior = active.find(c => c.agent === agent && c.spatialId === v.id);
      if (v.action !== "clear" && !v.text && !v.shape) {
        if (!prior || !!prior.text !== (v.action !== "draw")) return false;
        Object.assign(prior, ink, { expiresAt: now() + 120000 });
        if(publish)changed(true);
        return true;
      }
      const next = active.filter(c => c !== prior);
      if (v.action !== "clear") {
        if (next.filter(c => c.agent === agent && c.spatialId).length >= 16) return false;
        // Stable replacement key is (agent, spatialId). Each revision gets its own animation lifetime.
        const cue: Cue = { ...ink, agent, cursorColor, spatialId: v.id, id: crypto.randomUUID(), expiresAt: now() + 120000 };
        if (v.action !== "draw") Object.assign(cue, { x:v.x, y:v.y, text:clean(v.text!), startedAt:time,
          fontSize:19 });
        else {
          cue.startedAt = time;
          cue.shape = v.shape;
          cue.path = v.path;
          if (v.shape === "arrow" || v.shape === "freehand") cue.points = v.points;
          else cue.rect = { x: v.x!, y: v.y!, width: v.width!, height: v.height! };
        }
        if (sessionId) owners.set(cue, sessionId);
        next.push(cue);
      }
      items = next;
      if(publish)changed(true);
      return true;
  }
  function submit(agent:string,v:Spatial,sessionId?:string,color?:Cue["cursorColor"],room="local"){
    const time=now();
    for(const [id,r] of rounds) if(r.until<=time || (v.action==="clear" && r.members.includes(agent)))rounds.delete(id);
    if(!v.barrierId || !v.expectedParticipants)return apply(agent,v,sessionId,color,time,true);
    const members=[...v.expectedParticipants].sort();
    if(!sessionId || !members.includes(agent))return false;
    const key=JSON.stringify([room,v.barrierId]);
    const round=rounds.get(key)??{members,entries:new Map<string,Entry>(),until:time+120000,done:false};
    if(round.done || members.join()!==round.members.join() || (!rounds.has(key) && rounds.size>=64))return false;
    const prior=round.entries.get(agent);
    if(prior)return prior.sessionId===sessionId && JSON.stringify(prior.v)===JSON.stringify(v);
    rounds.set(key,round);
    round.entries.set(agent,{agent,v,sessionId,color});
    if(round.entries.size<members.length)return true;
    const previous=items;
    try {
      for(const e of round.entries.values()){
        if(!apply(e.agent,e.v,e.sessionId,e.color,time,false))return false;
      }
      round.done=true;
      round.entries.clear();
    } finally {
      if(!round.done){items=previous;rounds.delete(key);}
    }
    changed(true);
    return true;
  }
  return {
    current, spatial:submit,
    roles:()=>Object.fromEntries(roles),
    swap(a:string,b:string){
      const old=roles.get(a)??a;
      roles.set(a,roles.get(b)??b);
      roles.set(b,old);
      rounds.clear();
      changed(true);
    },
    clear(handles?:string[]){
      for(const [key,r] of rounds)if(!handles || handles.some(h=>r.members.includes(h)))rounds.delete(key);
      items=handles?items.filter(c=>!handles.includes(c.agent)):[];changed(true);},
    measured: () => current().map(c=>({...c, bounds:measured.get(c)})),
    measure(id:string, bounds:[number,number,number,number]){
      const cue=items.find(c=>c.id===id);
      if(cue)measured.set(cue,bounds);
    },
    spatialOwner(id: string) {
      const cue = items.find(c => c.id === id && c.expiresAt > now());
      const sessionId = cue && owners.get(cue);
      return cue && sessionId ? {handle:cue.agent, sessionId} : undefined;
    },
    annotate(agent: string, annotation: Annotation, cursorColor?: Cue["cursorColor"]) {
      items = current().filter(item => item.spatialId || item.agent !== agent);
      if (!("clear" in annotation)) {
        const text = annotation.text && clean(annotation.text).replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 120);
        items.push({ id: crypto.randomUUID(), agent, cursorColor, text, fontSize: 19, rect: annotation.rect, expiresAt: now() + 9000 });
      }
      changed();
    },
  };
}
