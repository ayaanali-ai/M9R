import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";

export async function POST(req: NextRequest) {
  try {
    if (!supabase) {
      return NextResponse.json({ error: "Database is not configured yet." }, { status: 500 });
    }

    const body = await req.json();
    const { name, email, company, agentType, spendRange, traceText, confirmed } = body;

    const errors: string[] = [];
    if (!name || !name.trim()) errors.push("name");
    if (!email || !email.trim()) errors.push("email");
    if (!agentType || !agentType.trim()) errors.push("agent_type");
    if (!traceText || !traceText.trim()) errors.push("trace_text");
    if (!confirmed) errors.push("redaction_confirmation");

    if (errors.length > 0) {
      return NextResponse.json(
        { error: `Missing required fields: ${errors.join(", ")}` },
        { status: 400 }
      );
    }

    const { error: dbError } = await supabase.from("trace_submissions").insert({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      company: company?.trim() || null,
      agent_type: agentType.trim(),
      spend_range: spendRange || null,
      trace_text: traceText,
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
