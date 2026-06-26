import { NextRequest, NextResponse } from "next/server";
import { listProjects, createProject, ProjectsServiceError } from "@/lib/projects-service";

// ---------------------------------------------------------------------------
// GET  /api/projects — list the signed-in user's workspaces.
// POST /api/projects — create a workspace. Body: { name, description? }
// ---------------------------------------------------------------------------

export async function GET() {
  try {
    const projects = await listProjects();
    return NextResponse.json({ ok: true, projects });
  } catch (err) {
    if (err instanceof ProjectsServiceError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    console.error("List projects error:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    let body: { name?: string; description?: string };
    try {
      body = (await req.json()) as { name?: string; description?: string };
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }
    const project = await createProject(String(body.name ?? ""), body.description);
    return NextResponse.json({ ok: true, project }, { status: 201 });
  } catch (err) {
    if (err instanceof ProjectsServiceError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    console.error("Create project error:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
