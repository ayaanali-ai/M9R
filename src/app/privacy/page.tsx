import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-3xl px-6 pt-28 pb-20">
        <div className="mb-10">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Legal
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">Privacy Policy</h1>
          <p className="text-xs text-muted">Last updated: June 2026</p>
        </div>

        <div className="space-y-6 text-sm text-muted leading-relaxed">
          <section>
            <h2 className="text-white font-semibold mb-2">What We Collect</h2>
            <p>We may collect the following data:</p>
            <ul className="list-disc list-inside mt-2 space-y-1">
              <li>Account information (name, email, company)</li>
              <li>Uploaded traces, run logs, and execution data</li>
              <li>Generated leak reports and analysis results</li>
              <li>Usage analytics (page views, feature usage, errors)</li>
              <li>Billing information if you have a paid plan</li>
              <li>Support messages and communications</li>
            </ul>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Why We Use It</h2>
            <p>We use collected data for:</p>
            <ul className="list-disc list-inside mt-2 space-y-1">
              <li>Operating your account and providing the service</li>
              <li>Generating leak reports and analysis</li>
              <li>Product security and abuse prevention</li>
              <li>Billing and account management</li>
              <li>Customer support</li>
            </ul>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">What We Do Not Do</h2>
            <p>
              We do not train models on uploaded traces unless you explicitly opt in. Your trace
              data is used only to generate the requested report and improve product security.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Data Retention</h2>
            <p>
              Uploaded traces are retained for manual review and to follow up on the
              submission. There is no user-facing deletion UI yet — to delete a submission,
              email{" "}
              <a href="mailto:security@runleak.dev" className="text-lime hover:underline">
                security@runleak.dev
              </a>{" "}
              with the email address you submitted under, and we will delete the record.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Deletion</h2>
            <p>
              Deletion is handled manually on request today. Self-service deletion is planned
              but not yet implemented.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Third-Party Processors</h2>
            <p>We use the following third-party services as data processors:</p>
            <ul className="list-disc list-inside mt-2 space-y-1">
              <li>Hosting provider (Vercel)</li>
              <li>Database provider (Supabase)</li>
              <li>Analytics provider</li>
              <li>Payment provider (if applicable)</li>
              <li>LLM provider (if used for report generation)</li>
            </ul>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Security</h2>
            <p>
              Connections use HTTPS. The hosted intake runs basic regex-based secret redaction on
              submitted trace text before storage; this is best-effort, not a guarantee. Users
              should redact before submitting. See our{" "}
              <a href="/security" className="text-lime hover:underline">Security page</a> for the
              current and planned controls.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Your Rights</h2>
            <p>
              Depending on your jurisdiction, you may have rights to access, correct, delete, or
              export your data. To exercise these rights, contact{" "}
              <a href="mailto:security@runleak.dev" className="text-lime hover:underline">
                security@runleak.dev
              </a>
              .
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Contact</h2>
            <p>
              For privacy questions:{" "}
              <a href="mailto:security@runleak.dev" className="text-lime hover:underline">
                security@runleak.dev
              </a>
            </p>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
