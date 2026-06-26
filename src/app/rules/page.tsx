/**
 * Rules — standalone editor.
 *
 * The same management surface as /dashboard/rules, but as a full-page route
 * outside the product shell. Both render <RulesManager/> so the list, editing,
 * and link-back behavior never diverge.
 */

import BackLink from "@/components/product/BackLink";
import RulesManager from "@/components/product/RulesManager";

export default function RulesPage() {
  return (
    <main className="min-h-screen bg-[#0a0a0a] text-[#ededed]">
      <div className="mx-auto max-w-5xl px-6 py-12">
        <BackLink href="/dashboard" label="Back to dashboard" className="mb-7" />
        <h1 className="text-2xl font-semibold tracking-tight">Rules</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-400">
          Persistent rules you&apos;ve created from Blackbox Reports. Each one is evaluated against
          future traces — the more a rule is applied, the more waste and risk it has caught.
        </p>
        <div className="mt-7">
          <RulesManager />
        </div>
      </div>
    </main>
  );
}
