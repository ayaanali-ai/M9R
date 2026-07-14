import { createClient } from "@/lib/supabase/server";
import { AgentJoinError } from "@/lib/agent-join-service";

export async function decideResidentDiffReview(id: string, payload: unknown) {
  const decision = payload && typeof payload === "object" ? (payload as Record<string, unknown>).decision : null;
  if (decision !== "approved" && decision !== "rejected") throw new AgentJoinError("Decision must be approved or rejected.", "BAD_DIFF_DECISION", 400);
  const db = await createClient();
  if (!db) throw new AgentJoinError("OathLock is not configured.", "DB_NOT_CONFIGURED", 503);
  const { data: { user } } = await db.auth.getUser();
  if (!user) throw new AgentJoinError("Authentication required.", "AUTH_REQUIRED", 401);
  const { data, error } = await db.from("launch_diff_reviews").update({ decision, decided_by: user.id, decided_at: new Date().toISOString() })
    .eq("id", id).eq("decision", "pending").select("id, launch_grant_id, manifest_digest, decision, decided_at").maybeSingle();
  if (error || !data) throw new AgentJoinError("Pending diff review was not found.", "DIFF_REVIEW_NOT_FOUND", 404);
  return data;
}
