import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

export async function GET(req: NextRequest) {
  if (!supabase) {
    return NextResponse.json({ error: "Database not configured." }, { status: 500 });
  }

  const auth = req.headers.get("authorization");
  const password = process.env.ADMIN_PASSWORD;

  if (!password || !auth || auth !== `Bearer ${password}`) {
    return unauthorized();
  }

  const { data, error } = await supabase
    .from("trace_submissions")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ submissions: data ?? [] });
}

export async function PATCH(req: NextRequest) {
  if (!supabase) {
    return NextResponse.json({ error: "Database not configured." }, { status: 500 });
  }

  const auth = req.headers.get("authorization");
  const password = process.env.ADMIN_PASSWORD;

  if (!password || !auth || auth !== `Bearer ${password}`) {
    return unauthorized();
  }

  const body = await req.json();
  const { id, status } = body;

  if (!id || !status) {
    return NextResponse.json({ error: "id and status required" }, { status: 400 });
  }

  const { error } = await supabase
    .from("trace_submissions")
    .update({ status })
    .eq("id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
