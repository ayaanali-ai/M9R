import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";

// Best-effort regex secret redaction. NOT a guarantee. Users must redact before
// submission. See /security and /privacy for what is and is not promised.
const SECRET_PATTERNS = [
  /sk-[a-zA-Z0-9]{20,}/g,
  /sk-ant-[a-zA-Z0-9]{20,}/g,
  /sk-[a-zA-Z0-9]{32,}/g,
  /(?:https?:\/\/)?[a-zA-Z0-9_-]+\.supabase\.(?:co|in)\b/g,
  /AKIA[0-9A-Z]{16}/g,
  /gh[pousr]_[a-zA-Z0-9]{36,}/g,
  /eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/g,
  /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/g,
  /stripe_(?:live|test)_[a-zA-Z0-9_]{20,}/g,
  /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
  /\+1\d{10}/g,
];

function redactSecrets(text: string): string {
  let redacted = text;
  for (const pattern of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, "[REDACTED]");
  }
  return redacted;
}

export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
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

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const company = typeof body.company === "string" ? body.company.trim() : "";
    const agentType = typeof body.agentType === "string" ? body.agentType.trim() : "";
    const spendRange = typeof body.spendRange === "string" ? body.spendRange.trim() : "";
    const traceText = typeof body.traceText === "string" ? body.traceText : "";

    const MAX_SIZE = 500 * 1024;
    if (!traceText || traceText.length > MAX_SIZE) {
      return NextResponse.json({ error: "Invalid or oversized trace text." }, { status: 413 });
    }

    if (/<script[\s>]/i.test(traceText) || /<iframe[\s>]/i.test(traceText) || /<embed[\s>]/i.test(traceText)) {
      return NextResponse.json({ error: "Prohibited content detected." }, { status: 400 });
    }

    const errors: string[] = [];
    if (!name) errors.push("name");
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push("email");
    if (!traceText) errors.push("trace_text");
    if (!body.confirmed) errors.push("redaction_confirmation");

    if (errors.length > 0) {
      return NextResponse.json(
        { error: `Missing required fields: ${errors.join(", ")}` },
        { status: 400 },
      );
    }

    const redactedTrace = redactSecrets(traceText);

    if (!supabase) {
      return NextResponse.json({ error: "Database is not configured yet." }, { status: 500 });
    }

    const { error: dbError } = await supabase.from("trace_submissions").insert({
      name,
      email,
      company: company || null,
      agent_type: agentType || null,
      spend_range: spendRange || null,
      trace_text: redactedTrace,
      status: "new",
    });

    if (dbError) {
      console.error("Supabase insert error:", dbError.message);
      return NextResponse.json({ error: "Failed to save submission." }, { status: 500 });
    }

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("Submit error:", message);
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
