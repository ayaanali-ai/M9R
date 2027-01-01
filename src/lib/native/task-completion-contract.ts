import { z } from "zod";
import type {Task} from "./inbox-core";
import {speechId} from "./latency-telemetry";
import {address} from "./conversation-reply";

export async function completeEdit(complete:(token:string,id:string,summary:string)=>Promise<{ok:boolean}>,token:string,id:string){
  const result=await complete(token,id,"Verified the requested state in the selected window.").catch(()=>undefined);
  return result?.ok===true;
}
// Parse only owner-supplied requirements. Never infer proof from a provider's proposed steps.
export function plainEdit(goal:string,handle:string){
  const parts=goal.split(/(?<=")\. +(?=@?[\w-]+, )/);
  const assignments=parts.map(line=>/^@?([\w-]+), type "([^"\r\n]{1,4096})" into the ([\p{L}\p{N} _-]{1,160}) field in Chrome window "([^"\r\n]{1,120})"\.?$/iu.exec(line));
  if(parts.length<=2&&assignments.every(Boolean)){
    if(new Set(assignments.map(m=>m![1]!.toLowerCase())).size!==parts.length||
      new Set(assignments.map(m=>m![4]!.toLowerCase())).size!==parts.length)return;
    const mine=assignments.find(m=>m![1]!.toLowerCase()===handle?.toLowerCase());
    if(mine)return {label:mine[3]!.trim(),value:mine[2]!,title:mine[4]!+" - Google Chrome",instruction:mine[0]};
    return;
  }
  const named=/^@?([\w-]+),?\s+/.exec(goal);
  if(handle&&named?.[1]?.toLowerCase()===handle.toLowerCase())goal=goal.slice(named[0].length);
  const match=/^(?:please )?type (?:exactly )?["“]([^"“”\r\n]{1,4096})["”] (?:into|in) (?:the )?([\p{L}\p{N}][\p{L}\p{N} _-]{0,159}) field[.!]?$/iu.exec(goal);
  if(match)return {label:match[2]!.trim(),value:match[1]!};
}
const expectedControl=z.object({role:z.string().min(1).max(80),label:z.string().max(160),value:z.string().max(4096).optional()}).strict();
export function requestedControl(task:Task,field?:{role:string;label?:string}){
  if(task.origin!=="human_typed"||task.from!=="you"||task.ownerWorkflowId||task.broadcastId)return;
  const goal=task.goal.replace(/^@[^ ]+ +/,"");
  const instruction=/^\/view [\w-]+ (?:\d+ )?"[^"\r\n]+" +([\s\S]+)$/.exec(goal)?.[1];
  if(!instruction){
    const edit=plainEdit(task.goal,task.to);
    if(edit&&field?.role==="edit"&&field.label?.toLowerCase()===edit.label.toLowerCase())
      return {role:"edit",label:field.label,value:edit.value};
    return;
  }
  const literal=/^type exactly ("(?:[^"\\]|\\.)*")\.?$/i.exec(instruction)?.[1];
  try{
    if(literal&&field)return expectedControl.parse({role:field.role,label:field.label??"",value:JSON.parse(literal)});
    const spec=instruction.split(" /expect ");
    if(spec.length===2 && spec[0]?.trim()){
      const control=expectedControl.parse(JSON.parse(spec[1]!));
      if(control.label.trim()||control.value?.trim())return control;
    }
  }catch{return;}
}
export function missingEffect(task:Task,store:{
  mutationReceipts:readonly {status:string;handle:string;detail?:string}[];
  stageOperations:readonly {taskId:string;handle:string;state:string}[];
  computerOperations:readonly {taskId?:string;handle:string;state:string}[];
}){
  if(task.origin!=="human_typed")return;
  const committed=(kind:string)=>store.mutationReceipts.some(r=>r.handle===task.to&&r.status==="committed"&&r.detail===kind+":"+task.id);
  if(task.from==="you" && (/^(?:@[^ ]+ +)?\/view\s/.test(task.goal)||plainEdit(task.goal,task.to))){
    if(!committed("verified"))return "Missing independent window verification. Report incomplete until the requested state is verified.";
    return;
  }
  if(task.from==="you" && committed("program") && !committed("playback") && !committed("verified"))
    return "A program dispatch alone cannot establish completion. Report the unverified outcome as incomplete.";
  if(!speechId(task.ownerRequestId))return;
  const line=task.goal.split("\n",1)[0]!;
  const command=(address(line,[task.to]).instruction??line).toLowerCase().split(/[\s,.!?]+/);
  if(["can","could","would","will"].includes(command[0]!)&&command[1]==="you")command.splice(0,2);
  while(["please","now","uh","um"].includes(command[0]!))command.shift();
  const first=command[0];
  if(!first||!["open","navigate","go","play","launch"].includes(first))return;
  if(committed("playback"))return;
  if(command.includes("youtube")&&command.includes("play"))
    return "Playback is unverified. Use playFirstVideo with the requested search and verify main-video advancement, or report incomplete.";
  if(first==="open"||first==="launch"||first==="navigate"||first==="go"&&command[1]==="to"){
    const applied=(row:{taskId?:string;handle:string;state:string})=>row.taskId===task.id&&row.handle===task.to&&row.state==="applied";
    if(!committed("program")&&!store.stageOperations.some(applied)&&!store.computerOperations.some(applied))
      return "No desktop operation was confirmed for this request. Check the target or report incomplete.";
  }
}

export const taskCompletionReportSchema = z.object({
  status: z.enum(["completed", "incomplete"]),
  remainingWork: z.array(z.string().trim().min(1).max(1_000)).max(32).default([]),
}).strict().refine((report) => report.status !== "completed" || report.remainingWork.length === 0,
  "Completed work cannot have remaining requirements.");
export type TaskCompletionReport = z.infer<typeof taskCompletionReportSchema>;

/** A structured remaining-work report is the source of truth. Plain text may
 * contain stale or quoted failure language from an earlier attempt, so it
 * cannot downgrade a later structured completion report. */
export function taskCompletionReport(_summary: string, report?: TaskCompletionReport): TaskCompletionReport {
  const parsed = report ? taskCompletionReportSchema.parse(report) : undefined;
  if (parsed) return parsed;
  // Plain-text-only providers cannot identify which owner requirements remain.
  // Keep the result uncompleted rather than infer state from substring matches.
  return {
    status: "incomplete",
    remainingWork: ["No structured completion report was received. Verify the remaining requirements and report through m9r_result."],
  };
}
