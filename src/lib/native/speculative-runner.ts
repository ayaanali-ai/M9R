import {z} from "zod";
import type {LiveWorld} from "./world-state";
const target=z.object({role:z.string().min(1).max(80),name:z.string().max(160).optional(),label:z.string().max(160).optional(),
  automationId:z.string().min(1).max(200).optional(),value:z.string().max(4096).optional()}).strict()
  .refine(v=>!!v.automationId || v.name!==undefined || v.label!==undefined)
  .refine(v=>v.name===undefined||v.label===undefined||v.name===v.label);
const text=z.string().min(1).max(4096).refine(s=>!s.includes("\0"));
const key=z.string().regex(/^(?:[A-Z0-9]|ctrl|shift|alt|win|enter|tab|space|escape|backspace|delete|up|down|left|right|home|end|pageup|pagedown|F(?:[1-9]|1[0-9]|2[0-4]))$/i);
export const deadline={timeoutMs:z.number().int().min(1).max(30000).optional()};
const offset=z.number().int().min(0).max(16384),span=z.number().int().min(24).max(8192);
const marker={area:z.tuple([offset,offset,span,span]),color:z.string().regex(/^#[0-9a-fA-F]{6}$/),diameter:z.number().int().min(24).max(320)};
export const extended=z.union([
 z.object({startAndFollowMarker:z.object({...marker,targets:z.number().int().min(1).max(63)}).strict(),...deadline}).strict()
   .transform(({startAndFollowMarker:{targets,...appearance},...rest})=>({...rest,followMarker:{...appearance,count:targets+1}})),
 z.object({followMarker:z.object({...marker,count:z.number().int().min(1).max(64)}).strict(),...deadline}).strict(),
 z.object({uiaFocus:target,...deadline}).strict(),z.object({uiaInvoke:target,...deadline}).strict(),
 z.object({uiaSetValue:target,text,...deadline}).strict(),z.object({typeText:text,...deadline}).strict(),
 z.object({doubleClick:z.tuple([z.number().int().min(-32768).max(32767),z.number().int().min(-32768).max(32767)]),...deadline}).strict(),
 z.object({hotkey:z.array(key).min(1).max(5),...deadline}).strict(),
 z.object({waitForWindow:z.union([z.literal(true),z.string().min(1).max(256)]),...deadline}).strict(),
 z.object({waitForControl:target,...deadline}).strict(),
 z.object({waitForUrlMatch:z.string().max(2048).url().refine(url=>/^https?:\/\//.test(url)),...deadline}).strict(),
 z.object({waitForVisualChange:z.literal(true),...deadline}).strict(),
 z.object({waitForVisualSettle:z.number().int().min(16).max(3000),...deadline}).strict()
]);
export function generic(s:object){return extended.safeParse(s).success;}
type Reply=Record<string,unknown>&{ok:boolean};
export async function receipt(r:Reply,world:LiveWorld|undefined,window:{pid:number;windowId:string},count:number){
 const completedSteps=Number(r.sent??(r.ok?count:0));
 const proof=(r.timings??{}) as Record<string,unknown>;
 const delta=world?.delta(window);
 return {...r,completedSteps,...(!r.ok?{failedStepIndex:completedSteps,failureReason:String(r.error??"Effect unresolved")} : {}),
   inlineDelta:{...delta,...(proof.inlineDelta as object)}};
}
