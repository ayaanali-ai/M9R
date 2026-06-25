import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

function safeDestination(value: string | null) {
  return value?.startsWith("/") && !value.startsWith("//")
    ? value
    : "/dashboard";
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const destination = safeDestination(url.searchParams.get("next"));
  const supabase = await createClient();

  if (!supabase) {
    const errorUrl = new URL("/auth", url.origin);
    errorUrl.searchParams.set("error", "configuration");
    return NextResponse.redirect(errorUrl);
  }

  const result = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash && type
      ? await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
      : { error: new Error("Missing authentication confirmation parameters.") };

  if (result.error) {
    const errorUrl = new URL("/auth", url.origin);
    errorUrl.searchParams.set("error", "confirmation");
    return NextResponse.redirect(errorUrl);
  }

  return NextResponse.redirect(new URL(destination, url.origin));
}
