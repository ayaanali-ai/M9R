import { supabase } from "@/lib/supabase";
import { AgentJoinError, type AuthedAgent } from "@/lib/agent-join-service";
import { validateResultAdoption } from "@/lib/result-adoption";
import type { LaunchEventUsage } from "@/lib/resident-service-contract";
import type { RunBehavior } from "@/lib/agent-run-service";

function db() {
  if (!supabase) throw new AgentJoinError("OathLock agent backend is not configured.", "DB_NOT_CONFIGURED", 503);
  return supabase;
}

/**
 * Adoption is the first point where a resident launch's provider result is
 * tied to a real run id — so it's also the natural point to carry over the
 * usage/cost the provider CLI reported on its own `return_result` event
 * (see resident-provider-adapters.ts's extractProviderUsage). A failure here
 * must never block the adoption decision itself; usage is a bonus, not the
 * point of this record.
 */
async function mergeAdoptedUsageIntoRunBehavior(
  client: NonNullable<typeof supabase>,
  runId: string,
  launchGrantId: string,
): Promise<void> {
  try {
    const { data: event } = await client.from("launch_events").select("payload")
      .eq("launch_grant_id", launchGrantId).eq("event_type", "return_result")
      .order("sequence", { ascending: false }).limit(1).maybeSingle();
    const usage = (event?.payload as { usage?: LaunchEventUsage } | null)?.usage;
    if (!usage) return;

    const { data: run } = await client.from("agent_runs").select("behavior").eq("id", runId).maybeSingle();
    const existing = (run?.behavior as RunBehavior | null) ?? {};
    const merged: RunBehavior = {
      ...existing,
      totalTokens: usage.totalTokens ?? existing.totalTokens ?? null,
      inputTokens: usage.inputTokens ?? existing.inputTokens ?? null,
      outputTokens: usage.outputTokens ?? existing.outputTokens ?? null,
      costUsd: usage.costUsd ?? existing.costUsd ?? null,
    };
    await client.from("agent_runs").update({ behavior: merged }).eq("id", runId);
  } catch {
    // Usage carryover is best-effort — never let it block or fail an adoption decision.
  }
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
  await mergeAdoptedUsageIntoRunBehavior(client, run.id, grant.id);
  return data;
}
