import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";

// Admin-only view of the referral program. Gated by the same ADMIN_PASSWORD
// Bearer token as /api/admin/submissions.

function authed(req: NextRequest): boolean {
  const password = process.env.ADMIN_PASSWORD;
  const auth = req.headers.get("authorization");
  return !!password && auth === `Bearer ${password}`;
}

export async function GET(req: NextRequest) {
  if (!supabase) {
    return NextResponse.json({ error: "Database not configured." }, { status: 500 });
  }
  if (!authed(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: referrers, error } = await supabase
    .from("referrers")
    .select("id, email, name, code, reward_status, created_at")
    .order("created_at", { ascending: false });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const { data: referrals } = await supabase
    .from("referrals")
    .select("referrer_id, status");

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
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
