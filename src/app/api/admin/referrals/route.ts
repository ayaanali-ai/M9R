import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { authorizedStaticBearer } from "@/lib/request-security";
import { enforceRateLimit } from "@/lib/rate-limit";

// Admin-only view of the referral program. Gated by the same ADMIN_PASSWORD
// Bearer token as /api/admin/submissions.

function authed(req: NextRequest): boolean {
  return authorizedStaticBearer(req, process.env.ADMIN_PASSWORD);
}

export async function GET(req: NextRequest) {
  if (!supabase) {
    return NextResponse.json({ error: "Database not configured." }, { status: 500 });
  }
  const limited = await enforceRateLimit(req, { routeGroup: "admin:referrals", limit: 30, windowSeconds: 60 });
  if (limited) return limited;
  if (!authed(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: referrers, error } = await supabase
    .from("referrers")
    .select("id, email, name, code, reward_status, created_at")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) {
    console.error("Admin referrals query failed:", error.message);
    return NextResponse.json({ error: "Could not load referrals." }, { status: 500 });
  }

  const { data: referrals } = await supabase
    .from("referrals")
    .select("referrer_id, status")
    .limit(5000);

  // Aggregate qualified counts per referrer in JS (admin scale is small).
  const counts = new Map<string, number>();
  for (const r of referrals ?? []) {
    if (r.status === "qualified") {
      counts.set(r.referrer_id, (counts.get(r.referrer_id) ?? 0) + 1);
    }
  }

  const rows = (referrers ?? []).map((r) => ({
    ...r,
    qualified: counts.get(r.id) ?? 0,
  }));

  return NextResponse.json({ referrers: rows });
}

// Mark a referrer's reward as fulfilled (free Blackbox Report delivered).
export async function PATCH(req: NextRequest) {
  if (!supabase) {
    return NextResponse.json({ error: "Database not configured." }, { status: 500 });
  }
  const limited = await enforceRateLimit(req, { routeGroup: "admin:referrals", limit: 30, windowSeconds: 60 });
  if (limited) return limited;
  if (!authed(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const id = typeof body.id === "string" ? body.id : "";
  const rewardStatus = typeof body.reward_status === "string" ? body.reward_status : "";
  if (!id || !["locked", "earned", "fulfilled"].includes(rewardStatus)) {
    return NextResponse.json({ error: "Invalid id or reward_status." }, { status: 400 });
  }

  const { error } = await supabase
    .from("referrers")
    .update({ reward_status: rewardStatus })
    .eq("id", id);
  if (error) {
    console.error("Admin referral update failed:", error.message);
    return NextResponse.json({ error: "Could not update referral." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
