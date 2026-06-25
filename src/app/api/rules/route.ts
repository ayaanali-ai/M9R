import { NextRequest, NextResponse } from "next/server";
import { listRules, RulesServiceError } from "@/lib/rules-service";

// ---------------------------------------------------------------------------
// GET /api/rules — list rules for the dashboard.
//
// Query params:
//   q=<text>           free-text filter over title/description/leakType
//   status=active|inactive|all   (default: active)
//
// Owner scope (Phase 1, no auth wired): an optional `x-user-id` header narrows
// to a user's own rules; without it, all rules are returned.
// ---------------------------------------------------------------------------
export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const query = url.searchParams.get("q") ?? undefined;
    const statusParam = url.searchParams.get("status");
    const status =
      statusParam === "inactive" || statusParam === "all" ? statusParam : "active";
    const createdBy = req.headers.get("x-user-id") ?? undefined;

    const rules = await listRules({ query, status, createdBy: createdBy || undefined });
    return NextResponse.json({ ok: true, rules });
  } catch (err) {
    if (err instanceof RulesServiceError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    console.error("List rules error:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
