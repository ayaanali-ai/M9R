import { z } from "zod";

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
