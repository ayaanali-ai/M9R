import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { enforceRateLimit } from "@/lib/rate-limit";
import {
  createOrGetReferrer,
  getReferralStatus,
  isDisposableEmailDomain,
  REFERRAL_GOAL,
} from "@/lib/referral";

// ---------------------------------------------------------------------------
// /api/referral — referral-link issuance + progress lookup.
//   POST { email, name? }  -> create/get a referral code for this email
//   GET  ?code=ABC123      -> progress for a referral code
// Qualified referrals are recorded in /api/submit-trace, not here.
// ---------------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: NextRequest) {
  if (!supabase) {
    return NextResponse.json({ error: "Referrals are not enabled yet." }, { status: 503 });
  }
  const limited = await enforceRateLimit(req, {
    routeGroup: "referral:create",
    limit: 5,
    windowSeconds: 600,
  });
  if (limited) return limited;

  const contentType = req.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const email = typeof body.email === "string" ? body.email.trim().slice(0, 320) : "";
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : undefined;
  if (!email || !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: "A valid email is required." }, { status: 400 });
  }
  if (isDisposableEmailDomain(email)) {
    return NextResponse.json(
      { error: "Please use a real (non-disposable) email." },
      { status: 400 },
    );
  }

  const referrer = await createOrGetReferrer(email, name);
  if (!referrer) {
    return NextResponse.json({ error: "Could not create a referral link." }, { status: 500 });
  }

  const status = await getReferralStatus(referrer.code);
  return NextResponse.json(
    {
      code: referrer.code,
      goal: REFERRAL_GOAL,
      count: status?.count ?? 0,
      remaining: status?.remaining ?? REFERRAL_GOAL,
      rewardStatus: status?.rewardStatus ?? "locked",
    },
    { status: 201 },
  );
}

export async function GET(req: NextRequest) {
  if (!supabase) {
    return NextResponse.json({ error: "Referrals are not enabled yet." }, { status: 503 });
  }
  const limited = await enforceRateLimit(req, {
    routeGroup: "referral:lookup",
    limit: 60,
    windowSeconds: 60,
  });
  if (limited) return limited;

  const code = req.nextUrl.searchParams.get("code")?.trim().slice(0, 64) ?? "";
  if (!code) {
    return NextResponse.json({ error: "A referral code is required." }, { status: 400 });
  }

  const status = await getReferralStatus(code);
  if (!status) {
    return NextResponse.json({ error: "Referral code not found." }, { status: 404 });
  }

  return NextResponse.json({
    code: status.code,
    goal: status.goal,
    count: status.count,
    remaining: status.remaining,
    rewardStatus: status.rewardStatus,
  });
}
