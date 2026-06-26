import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// ---------------------------------------------------------------------------
// GET /api/account/export — download everything in the signed-in user's
// workspace (projects, traces, rules) as a single JSON file.
//
// Real, useful, and honest: it returns exactly what's stored, nothing more.
// ---------------------------------------------------------------------------

export async function GET() {
  const db = await createClient();
  if (!db) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });

  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to export your data." }, { status: 401 });

  // Pull the user-owned rows. RLS scopes these, and we filter explicitly too.
  const [projects, traces, rules] = await Promise.all([
    db.from("projects").select("*").eq("owner_id", user.id).is("deleted_at", null),
    db.from("traces").select("*").eq("user_id", user.id).is("deleted_at", null),
    db.from("rules").select("*").eq("created_by", user.id).is("deleted_at", null),
  ]);

  const payload = {
    exportedAt: new Date().toISOString(),
    account: { id: user.id, email: user.email },
    projects: projects.data ?? [],
    traces: traces.data ?? [],
    rules: rules.data ?? [],
  };

  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="oathlock-export-${new Date().toISOString().slice(0, 10)}.json"`,
    },
  });
}
