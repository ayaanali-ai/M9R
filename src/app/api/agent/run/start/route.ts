import { NextRequest, NextResponse } from "next/server";
import { authenticateAgent, bearerFrom } from "@/lib/agent-join-service";
import { startAgentRun } from "@/lib/agent-run-service";
import { handleAgentError } from "../../_shared";

// ---------------------------------------------------------------------------
// POST /api/agent/run/start — begin a run for the authenticated agent.
//
// Bearer-token only (session:submit scope). Accepts task_title, repo_hint,
// agent_kind. The run is bound to the token's OWN connection/workspace — a
// client-supplied workspace id is never trusted. Telemetry only: no content.
// ---------------------------------------------------------------------------

export async function POST(req: NextRequest) {
  try {
    const agent = await authenticateAgent(bearerFrom(req.headers.get("authorization")));
    if (!agent) {
      return NextResponse.json({ error: "Invalid or missing agent token." }, { status: 401 });
    }
    if (!agent.scopes.includes("session:submit")) {
      return NextResponse.json({ error: "Token lacks session:submit scope." }, { status: 403 });
    }

    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      // An empty/invalid body is fine — all fields are optional.
    }

    const result = await startAgentRun(agent, {
      taskTitle: typeof body.task_title === "string" ? body.task_title : null,
      repoHint: typeof body.repo_hint === "string" ? body.repo_hint : null,
      agentKind: typeof body.agent_kind === "string" ? body.agent_kind : null,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleAgentError(err);
  }
}
