import { redirect } from "next/navigation";
import AuthForm from "@/components/product/AuthForm";
import BackLink from "@/components/product/BackLink";
import SwornSeal from "@/components/SwornSeal";
import { createClient } from "@/lib/supabase/server";
import { safeRelativePath } from "@/lib/safe-redirect";
import AuthDebugBadge from "@/components/AuthDebugBadge";

export const dynamic = "force-dynamic";

const workspaceFeatures = [
  "Inspect AI coding-agent traces from this repo",
  "Bind approved findings into workspace rules",
  "Keep evidence scoped to your workspace",
];

export default async function AuthPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  const nextParam = Array.isArray(next) ? next[0] : next;
  // Where to land after auth — a safe, same-origin relative path (e.g. a claim
  // URL the human opened while signed out), falling back to /dashboard.
  const destination = safeRelativePath(nextParam);

  const supabase = await createClient();
  const { data } = supabase ? await supabase.auth.getUser() : { data: { user: null } };
  if (data.user) redirect(destination);

  return (
    <main className="auth-shell">
      <AuthDebugBadge />
      <section className="auth-story" aria-label="About OathLock">
        <div className="auth-story-top">
          <div className="auth-story-brand">
            <SwornSeal animated={false} className="lp-brand-mark" />
            <span>OathLock</span>
          </div>
          <span>Repo control plane</span>
        </div>

        <div className="auth-story-content">
          <div className="auth-story-seal-wrap" aria-hidden="true">
            <SwornSeal className="lp-seal auth-story-seal" />
          </div>
          <p className="auth-story-kicker">Secure workspace entry</p>
          <h2>Enter the control plane for your AI coding agents.</h2>
          <p className="auth-story-description">
            OathLock keeps repo records, workspace rules, and agent access under human approval.
          </p>
          <ul className="auth-feature-list">
            {workspaceFeatures.map((feature) => (
              <li key={feature}>
                <span aria-hidden="true">✓</span>
                {feature}
              </li>
            ))}
          </ul>
        </div>

        <div className="auth-story-foot">
          <span className="auth-status-dot" aria-hidden="true" />
          Secure workspace access
        </div>
      </section>

      <section className="auth-form-side" aria-label="Account access">
        <div className="auth-mobile-brand">
          <SwornSeal animated={false} className="lp-brand-mark" />
          <span>OathLock</span>
        </div>
        {/* Always-visible way back to the marketing site (top-right). */}
        <BackLink href="/" label="Back to home" className="auth-back" />
        <AuthForm configured={Boolean(supabase)} next={destination} />
      </section>
    </main>
  );
}
