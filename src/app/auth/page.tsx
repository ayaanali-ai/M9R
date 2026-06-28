import { redirect } from "next/navigation";
import AuthForm from "@/components/product/AuthForm";
import BackLink from "@/components/product/BackLink";
import Logo from "@/components/Logo";
import { createClient } from "@/lib/supabase/server";
import { safeRelativePath } from "@/lib/safe-redirect";
import AuthDebugBadge from "@/components/AuthDebugBadge";

export const dynamic = "force-dynamic";

const workspaceFeatures = [
  "Inspect complete AI execution traces",
  "Turn failures into durable prevention rules",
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
          <Logo size={28} />
          <span>Execution integrity</span>
        </div>

        <div className="auth-story-content">
          <p className="auth-story-kicker">OathLock workspace</p>
          <h2>Know what happened. Prevent it from happening again.</h2>
          <p className="auth-story-description">
            A focused evidence system for teams running consequential AI workflows.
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
          <Logo size={28} />
        </div>
        {/* Always-visible way back to the marketing site (top-right). */}
        <BackLink href="/" label="Back to home" className="auth-back" />
        <AuthForm configured={Boolean(supabase)} next={destination} />
      </section>
    </main>
  );
}
