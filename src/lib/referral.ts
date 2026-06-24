// Referral program — "refer 3, get a free Blackbox Report".
//
// A referral QUALIFIES only when the referred person submits the audit-request
// form via the referrer's link. All DB writes here run server-side through the
// service-role Supabase client. Every operation degrades gracefully when
// Supabase is not configured (returns null / no-op) so the funnel never breaks.
//
// Abuse resistance (best-effort, not bulletproof without email verification):
//   - one qualified referral per (referrer, referred_email) via a UNIQUE index
//   - self-referrals (referred email == referrer email) are ignored
//   - reward only flips to "earned" once distinct qualified referrals >= goal

import { supabase } from "@/lib/supabase";
import { sendEmail } from "@/lib/email";
import { notifyLead } from "@/lib/notify";
import { CONTACT_EMAIL } from "@/lib/contact";

export const REFERRAL_GOAL = 3;
export const REFERRAL_REWARD_LABEL = "one free written Blackbox Report on a real trace";

export type RewardStatus = "locked" | "earned" | "fulfilled";

export type ReferralStatus = {
  code: string;
  email: string;
  count: number;
  goal: number;
  remaining: number;
  rewardStatus: RewardStatus;
};

// Unambiguous alphabet (no 0/O/1/I) for human-shareable codes.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

// Pure, dependency-free code generator (works in node + browser).
export function generateReferralCode(): string {
  const bytes = new Uint8Array(CODE_LENGTH);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}

// Pure reward-state transition. Exposed for unit testing.
export function nextRewardStatus(
  current: RewardStatus,
  count: number,
  goal: number = REFERRAL_GOAL,
): RewardStatus {
  // Never downgrade an already-fulfilled reward; flip locked -> earned at goal.
  if (current === "fulfilled") return "fulfilled";
  if (count >= goal) return current === "locked" ? "earned" : current;
  return current;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

// Lightweight disposable-domain guard. Not exhaustive — real email
// verification (a confirmation link) needs an email provider and is the next
// hardening step. This blocks the most common throwaway domains so a referrer
// cannot trivially self-credit with mailinator-style addresses.
const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com",
  "temp-mail.org", "throwawaymail.com", "yopmail.com", "getnada.com",
  "trashmail.com", "sharklasers.com", "dispostable.com", "maildrop.cc",
  "fakeinbox.com", "mintemail.com", "mohmal.com", "spam4.me", "tmpmail.org",
]);

export function isDisposableEmailDomain(email: string): boolean {
  const domain = normalizeEmail(email).split("@")[1] ?? "";
  return DISPOSABLE_DOMAINS.has(domain);
}

// Notify the referrer + the OathLock inbox when a reward is earned. Sends via
// Resend when configured; otherwise the email lib no-ops and logs. Best-effort:
// any failure is swallowed so it never affects referral crediting.
async function notifyReferralEarned(email: string, code: string): Promise<void> {
  console.info(`[referral] reward earned by ${email} (code ${code}).`);
  const notifyInbox = process.env.REFERRAL_NOTIFY_EMAIL || CONTACT_EMAIL;

  // Instant webhook ping (Discord/Slack) — best-effort, never blocks.
  await notifyLead(`Referral reward earned — ${email} (code ${code}) hit 3 referrals.`);

  // 1) Congratulate the referrer.
  await sendEmail({
    to: email,
    replyTo: CONTACT_EMAIL,
    subject: "You earned a free OathLock Blackbox Report",
    text:
      "Three people you referred each submitted an audit request, so you've earned " +
      `${REFERRAL_REWARD_LABEL}.\n\n` +
      "OathLock will reach out to arrange your free forensic review. " +
      `Reply to this email (${CONTACT_EMAIL}) with the trace you'd like audited.\n\n` +
      "— OathLock",
  });

  // 2) Alert the OathLock inbox to fulfill it.
  await sendEmail({
    to: notifyInbox,
    subject: `Referral reward earned — fulfill a Blackbox Report (code ${code})`,
    text:
      `Referrer ${email} (code ${code}) hit 3 qualified referrals and earned ` +
      `${REFERRAL_REWARD_LABEL}.\n\n` +
      "Action: deliver the free report, then mark the reward 'fulfilled' in /admin/submissions → Referrals.",
  });
}

// Create a referrer (or return the existing one for this email) and hand back
// their code. Returns null when Supabase is not configured.
export async function createOrGetReferrer(
  emailRaw: string,
  name?: string,
): Promise<{ code: string; email: string } | null> {
  if (!supabase) return null;
  const email = normalizeEmail(emailRaw);

  const { data: existing } = await supabase
    .from("referrers")
    .select("code, email")
    .eq("email", email)
    .maybeSingle();
  if (existing) return { code: existing.code, email: existing.email };

  // Try a few times in the unlikely event of a code collision.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateReferralCode();
    const { data, error } = await supabase
      .from("referrers")
      .insert({ email, name: name?.trim() || null, code })
      .select("code, email")
      .single();
    if (!error && data) return { code: data.code, email: data.email };
    // Unique violation on email means a concurrent insert won — re-read it.
    if (error?.code === "23505") {
      const { data: row } = await supabase
        .from("referrers")
        .select("code, email")
        .eq("email", email)
        .maybeSingle();
      if (row) return { code: row.code, email: row.email };
    }
  }
  return null;
}

export async function getReferralStatus(code: string): Promise<ReferralStatus | null> {
  if (!supabase) return null;
  const { data: referrer } = await supabase
    .from("referrers")
    .select("id, code, email, reward_status")
    .eq("code", code.trim().toUpperCase())
    .maybeSingle();
  if (!referrer) return null;

  const { count } = await supabase
    .from("referrals")
    .select("id", { count: "exact", head: true })
    .eq("referrer_id", referrer.id)
    .eq("status", "qualified");

  const qualified = count ?? 0;
  return {
    code: referrer.code,
    email: referrer.email,
    count: qualified,
    goal: REFERRAL_GOAL,
    remaining: Math.max(0, REFERRAL_GOAL - qualified),
    rewardStatus: referrer.reward_status as RewardStatus,
  };
}

// Record a qualified referral when a referred person submits an audit request.
// Best-effort and fully swallowed: it must NEVER block or fail the submission.
export async function recordQualifiedReferral(args: {
  code: string;
  referredEmail: string;
  submissionId?: number | null;
}): Promise<void> {
  if (!supabase) return;
  try {
    const code = args.code.trim().toUpperCase();
    if (!code) return;
    const referredEmail = normalizeEmail(args.referredEmail);

    const { data: referrer } = await supabase
      .from("referrers")
      .select("id, email, code, reward_status")
      .eq("code", code)
      .maybeSingle();
    if (!referrer) return;

    // No self-referrals, and no throwaway-domain credit.
    if (normalizeEmail(referrer.email) === referredEmail) return;
    if (isDisposableEmailDomain(referredEmail)) return;

    // Insert; the UNIQUE (referrer_id, referred_email) constraint dedupes. A
    // 23505 conflict just means this email already counted — that's fine.
    const { error: insertError } = await supabase.from("referrals").insert({
      referrer_id: referrer.id,
      referred_email: referredEmail,
      submission_id: args.submissionId ?? null,
      status: "qualified",
    });
    if (insertError && insertError.code !== "23505") return;

    const { count } = await supabase
      .from("referrals")
      .select("id", { count: "exact", head: true })
      .eq("referrer_id", referrer.id)
      .eq("status", "qualified");

    const next = nextRewardStatus(referrer.reward_status as RewardStatus, count ?? 0);
    if (next !== referrer.reward_status) {
      await supabase.from("referrers").update({ reward_status: next }).eq("id", referrer.id);
      if (next === "earned") await notifyReferralEarned(referrer.email, referrer.code);
    }
  } catch {
    // Swallow — referral tracking is never allowed to break intake.
  }
}
