import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { authorizedStaticBearer } from "@/lib/request-security";
import { enforceRateLimit } from "@/lib/rate-limit";

const ALLOWED_STATUSES = new Set(["new", "reviewing", "report_sent", "rejected"]);

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

export async function GET(req: NextRequest) {
  if (!supabase) {
    return NextResponse.json({ error: "Database not configured." }, { status: 500 });
  }

  if (!authorizedStaticBearer(req, process.env.ADMIN_PASSWORD)) {
    return unauthorized();
  }
  const limited = await enforceRateLimit(req, { routeGroup: "admin:submissions", limit: 30, windowSeconds: 60 });
  if (limited) return limited;

  const requestedLimit = Number(req.nextUrl.searchParams.get("limit") ?? "50");
  const requestedOffset = Number(req.nextUrl.searchParams.get("offset") ?? "0");
  const limit = Number.isSafeInteger(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 100) : 50;
  const offset = Number.isSafeInteger(requestedOffset) ? Math.min(Math.max(requestedOffset, 0), 10_000) : 0;

  const { data, error } = await supabase
    .from("trace_submissions")
    .select("id, name, email, company, agent_type, spend_range, trace_text, status, created_at")
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    console.error("Admin submissions query failed:", error.message);
    return NextResponse.json({ error: "Could not load submissions." }, { status: 500 });
  }

  return NextResponse.json({ submissions: data ?? [] });
}

export async function PATCH(req: NextRequest) {
  if (!supabase) {
    return NextResponse.json({ error: "Database not configured." }, { status: 500 });
  }

  if (!authorizedStaticBearer(req, process.env.ADMIN_PASSWORD)) {
    return unauthorized();
  }
  const limited = await enforceRateLimit(req, { routeGroup: "admin:submissions", limit: 30, windowSeconds: 60 });
  if (limited) return limited;

  const body = await req.json().catch(() => null) as { id?: unknown; status?: unknown } | null;
  if (!body) return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  const { id, status } = body;

  if (!Number.isSafeInteger(id) || typeof status !== "string" || !ALLOWED_STATUSES.has(status)) {
    return NextResponse.json({ error: "A valid id and status are required." }, { status: 400 });
  }

  const { error } = await supabase
    .from("trace_submissions")
    .update({ status })
    .eq("id", id);

  if (error) {
    console.error("Admin submission update failed:", error.message);
    return NextResponse.json({ error: "Could not update submission." }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
