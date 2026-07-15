import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { recordQualifiedReferral } from "@/lib/referral";
import { sendEmail } from "@/lib/email";
import { notifyLead } from "@/lib/notify";
import { CONTACT_EMAIL } from "@/lib/contact";
import { enforceRateLimit } from "@/lib/rate-limit";

// ---------------------------------------------------------------------------
// /api/submit-trace — audit-request intake for the /trace-audit funnel.
//
// This endpoint receives a serious audit request (contact + context), NOT a
// full trace upload. The optional `excerpt` is a short, user-redacted snippet.
// We never log raw trace/excerpt content, and we best-effort redact secrets
// before any persistence. Real redaction is the submitter's responsibility
// (see the consent checkbox, /security, and /privacy).
// ---------------------------------------------------------------------------

// Best-effort regex secret redaction. NOT a guarantee.
const SECRET_PATTERNS = [
  /sk-ant-[a-zA-Z0-9]{20,}/g,
  /sk-[a-zA-Z0-9]{20,}/g,
  /(?:https?:\/\/)?[a-zA-Z0-9_-]+\.supabase\.(?:co|in)\b/g,
  /AKIA[0-9A-Z]{16}/g,
  /gh[pousr]_[a-zA-Z0-9]{36,}/g,
  /eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/g,
  /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/g,
  /stripe_(?:live|test)_[a-zA-Z0-9_]{20,}/g,
];

function redactSecrets(text: string): string {
  let redacted = text;
  for (const pattern of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, "[REDACTED]");
  }
  return redacted;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EXCERPT = 8000;
const MAX_MESSAGE = 4000;

function s(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, {
      routeGroup: "trace-intake:create",
      limit: 3,
      windowSeconds: 3600,
    });
    if (limited) return limited;

    const contentType = req.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      return NextResponse.json(
        { error: "Content-Type must be application/json" },
        { status: 415 },
      );
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    // --- Parse fields -------------------------------------------------------
    const name = s(body.name);
    const email = s(body.email).toLowerCase();
    const company = s(body.company);
    const role = s(body.role);
    const systemType = s(body.systemType);
    const traceFormat = s(body.traceFormat);
    const pain = s(body.pain);
    const spend = s(body.spend);
    const tier = s(body.tier);
    const message = s(body.message);
    const excerpt = typeof body.excerpt === "string" ? body.excerpt : "";
    const consent = body.consent === true;
    // Optional referral code: set when this person arrived via a referral link.
    const ref = s(body.ref).toUpperCase().slice(0, 16);

    // --- Size guards (reject oversized payloads) ----------------------------
    if (excerpt.length > MAX_EXCERPT) {
      return NextResponse.json({ error: "Trace excerpt is too large." }, { status: 413 });
    }
    if (message.length > MAX_MESSAGE) {
      return NextResponse.json({ error: "Message is too long." }, { status: 413 });
    }

    // --- Reject obviously prohibited active content in the excerpt ----------
    if (/<script[\s>]/i.test(excerpt) || /<iframe[\s>]/i.test(excerpt) || /<embed[\s>]/i.test(excerpt)) {
      return NextResponse.json({ error: "Prohibited content detected." }, { status: 400 });
    }

    // --- Server-side validation of required fields --------------------------
    const missing: string[] = [];
    if (!name) missing.push("name");
    if (!email || !EMAIL_RE.test(email)) missing.push("email");
    if (!company) missing.push("company");
    if (!role) missing.push("role");
    if (!systemType) missing.push("systemType");
    if (!traceFormat) missing.push("traceFormat");
    if (!pain) missing.push("pain");
    if (!spend) missing.push("spend");
    if (!tier) missing.push("tier");
    if (!consent) missing.push("consent");

    if (missing.length > 0) {
      return NextResponse.json(
        { error: `Missing or invalid fields: ${missing.join(", ")}` },
        { status: 400 },
      );
    }

    // --- Build a redacted, admin-readable context block ---------------------
    // We pack the structured intake into trace_text so the existing admin UI
    // and trace_submissions schema keep working without a migration. Raw
    // excerpt/message content is redacted and NEVER logged.
    const contextBlock = [
      `Role: ${role}`,
      `AI system: ${systemType}`,
      `Trace format: ${traceFormat}`,
      `Main pain: ${pain}`,
      `Desired tier: ${tier}`,
      message ? `\nMessage:\n${redactSecrets(message)}` : "",
      excerpt ? `\nSanitized excerpt:\n${redactSecrets(excerpt)}` : "\n(No excerpt provided.)",
    ]
      .filter(Boolean)
      .join("\n");

    // --- Persist ------------------------------------------------------------
    if (supabase) {
      const { data: inserted, error: dbError } = await supabase
        .from("trace_submissions")
        .insert({
          name,
          email,
          company: company || null,
          agent_type: systemType || null,
          spend_range: spend || null,
          trace_text: contextBlock,
          status: "new",
        })
        .select("id")
        .single();

      if (dbError) {
        // Log the DB error message only — never the submission content.
        console.error("Supabase insert error:", dbError.message);
        return NextResponse.json({ error: "Failed to save submission." }, { status: 500 });
      }

      // If this submission came through a referral link, credit the referrer.
      // Best-effort: recordQualifiedReferral never throws and never blocks.
      if (ref) {
        await recordQualifiedReferral({
          code: ref,
          referredEmail: email,
          submissionId: inserted?.id ?? null,
        });
      }
    } else {
      // No database configured (e.g. local dev without env vars). We still
      // accept the request so the funnel works end-to-end. Log only
      // non-sensitive routing fields — never the message or excerpt.
      console.warn(
        `[submit-trace] No persistence configured. Audit request from ${email} (${company}), tier "${tier}".`,
      );
      // FUTURE PERSISTENCE / NOTIFICATION wiring goes here, e.g.:
      //   - Insert into Supabase / Airtable
      //   - Send a notification email (Resend / SendGrid) to the OathLock inbox
      //   - Create a Stripe Checkout session or payment link for the chosen tier
      //     (only once Stripe is configured — no checkout is wired yet)
    }

    // Notify OathLock + confirm to the submitter. Best-effort: sendEmail never
    // throws and no-ops when Resend is unconfigured, so this never blocks the
    // 201. The user confirmation will start delivering once a domain is
    // verified in Resend (until then it is limited to the account owner).
    const notifyInbox = process.env.AUDIT_NOTIFY_EMAIL || CONTACT_EMAIL;
    await sendEmail({
      to: notifyInbox,
      replyTo: email,
      subject: `New audit request — ${company} (${tier})`,
      text:
        `New audit request received.\n\n` +
        `Name: ${name}\nEmail: ${email}\nCompany: ${company}\nRole: ${role}\n` +
        `AI system: ${systemType}\nTrace format: ${traceFormat}\nMain pain: ${pain}\n` +
        `Monthly spend: ${spend}\nDesired tier: ${tier}\n` +
        `${ref ? `Referred by code: ${ref}\n` : ""}` +
        `\nFull context (incl. any excerpt) is in /admin/submissions.`,
    });
    // Instant webhook ping (Discord/Slack) — best-effort, never blocks.
    await notifyLead(
      `New audit request — ${company} · ${tier} · ${systemType} · pain: ${pain}` +
        ` · ${email}${ref ? ` · ref ${ref}` : ""}`,
    );
    await sendEmail({
      to: email,
      replyTo: CONTACT_EMAIL,
      subject: "We received your OathLock audit request",
      text:
        `Thanks${name ? `, ${name}` : ""} — your audit request was received.\n\n` +
        "Next step: send a redacted trace or sanitized export. OathLock will review whether the " +
        "run is suitable for a Blackbox Report.\n\n" +
        `Reply to this email (${CONTACT_EMAIL}) with your redacted trace — no secrets, keys, PHI, ` +
        "or customer-sensitive data.\n\n— OathLock",
    });

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    // Log only the error message, never request content.
    const messageText = err instanceof Error ? err.message : "Unknown error";
    console.error("Submit error:", messageText);
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
