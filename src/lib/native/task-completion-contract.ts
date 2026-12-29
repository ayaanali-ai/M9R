import { z } from "zod";
import type {Task} from "./inbox-core";
import {speechId} from "./latency-telemetry";
import {address} from "./conversation-reply";

// Only an explicit voice command carries an effect requirement. Never inspect
// provider prose, page context or the room transcript to infer success.
export function missingEffect(task:Task,store:{
  mutationReceipts:readonly {status:string;handle:string;detail?:string}[];
  stageOperations:readonly {taskId:string;handle:string;state:string}[];
  computerOperations:readonly {taskId?:string;handle:string;state:string}[];
}){
  if(task.origin!=="human_typed"||!speechId(task.ownerRequestId))return;
  const line=task.goal.split("\n",1)[0]!;
  const command=(address(line,[task.to]).instruction??line).toLowerCase().split(/[\s,.!?]+/);
  if(["can","could","would","will"].includes(command[0]!)&&command[1]==="you")command.splice(0,2);
  while(["please","now","uh","um"].includes(command[0]!))command.shift();
  const first=command[0];
  if(!first||!["open","navigate","go","play","launch"].includes(first))return;
  const committed=(kind:string)=>store.mutationReceipts.some(r=>r.handle===task.to&&r.status==="committed"&&r.detail===kind+":"+task.id);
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
