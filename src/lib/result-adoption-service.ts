import { supabase } from "@/lib/supabase";
import { AgentJoinError, type AuthedAgent } from "@/lib/agent-join-service";
import { validateResultAdoption } from "@/lib/result-adoption";

function db() {
  if (!supabase) throw new AgentJoinError("OathLock agent backend is not configured.", "DB_NOT_CONFIGURED", 503);
  return supabase;
}

export async function recordResultAdoption(agent: AuthedAgent, runId: string, launchGrantId: string, payload: unknown) {
  const validated = validateResultAdoption(payload);
  if (!validated.ok || !validated.adoption) throw new AgentJoinError("Result adoption is invalid.", "INVALID_ADOPTION", 400);
  const client = db();
  const { data: run } = await client.from("agent_runs").select("id, workspace_id, connection_id")
    .eq("id", runId).eq("workspace_id", agent.workspaceId).eq("connection_id", agent.connectionId).maybeSingle();
  if (!run) throw new AgentJoinError("Run was not found.", "RUN_NOT_FOUND", 404);
  const { data: grant } = await client.from("launch_grants")
    .select("id, workspace_id, assignment_id, requesting_connection_id, state")
    .eq("id", launchGrantId).eq("workspace_id", agent.workspaceId).eq("requesting_connection_id", agent.connectionId).maybeSingle();
  if (!grant) throw new AgentJoinError("Returned launch grant was not found.", "GRANT_NOT_FOUND", 404);
  if (grant.state !== "returning") throw new AgentJoinError("Only a returned provider result can be adopted.", "RESULT_NOT_RETURNED", 409);
  const { data, error } = await client.from("result_adoptions").insert({
    workspace_id: agent.workspaceId,
    run_id: run.id,
    launch_grant_id: grant.id,
    assignment_id: grant.assignment_id,
    requesting_connection_id: agent.connectionId,
    decision: validated.adoption.decision,
    rationale: validated.adoption.rationale,
    plan_effect: validated.adoption.planEffect,
  }).select("id, decision, created_at").single();
  if (error?.code === "23505") throw new AgentJoinError("This provider result already has an adoption decision.", "ADOPTION_ALREADY_RECORDED", 409);
  if (error || !data) throw new AgentJoinError("Could not record result adoption.", "ADOPTION_RECORD_FAILED", 500);
  return data;
}
