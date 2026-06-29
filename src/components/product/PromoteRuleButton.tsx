"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * PromoteRuleButton — human action that promotes a recommended (needs_review)
 * rule to active. Calls POST /api/agent/rules/promote. OathLock never
 * auto-promotes; this button is the only path. On success the active rule will
 * appear in `npx oathlock rules` on the next run.
 */
export default function PromoteRuleButton({ ruleId }: { ruleId: string }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");

  async function promote() {
    setState("loading");
    try {
      const res = await fetch("/api/agent/rules/promote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rule_id: ruleId }),
      });
      if (!res.ok) {
        setState("error");
        return;
      }
      setState("done");
      router.refresh();
    } catch {
      setState("error");
    }
  }

  if (state === "done") {
    return <span className="text-[11px] text-emerald-300/80">Promoted → active</span>;
  }

  return (
    <button
      type="button"
      onClick={promote}
      disabled={state === "loading"}
      className="shrink-0 rounded-md bg-white/[0.055] px-2.5 py-1 text-[11px] font-medium text-zinc-200 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.07)] transition-colors hover:bg-white/[0.1] hover:text-white disabled:opacity-50"
    >
      {state === "loading" ? "Promoting…" : state === "error" ? "Retry promote" : "Promote to active"}
    </button>
  );
}
