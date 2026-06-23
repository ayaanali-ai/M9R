import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/contact";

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
            <p>The custody clinic runs client-side by default and does not upload or store traces. If you use a separate hosted/manual intake path, we may collect:</p>
            <ul className="list-disc list-inside mt-2 space-y-1">
              <li>Contact information you submit (name, email, company)</li>
              <li>Redacted traces, run logs, and execution data you submit through hosted intake</li>
              <li>Manual review notes and analysis results</li>
              <li>Basic operational logs needed for security and abuse prevention</li>
              <li>Support messages and communications</li>
            </ul>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Why We Use It</h2>
            <p>We use collected data for:</p>
            <ul className="list-disc list-inside mt-2 space-y-1">
              <li>Providing client-side custody analysis</li>
              <li>Manually reviewing hosted intake submissions when you choose that path</li>
              <li>Product security and abuse prevention</li>
              <li>Customer support</li>
            </ul>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">What We Do Not Do</h2>
            <p>
              We do not train models on submitted traces. Custody clinic analysis runs client-side
              for the session. Hosted/manual intake submissions are used only to review the
              submission, reply, and improve product security.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Data Retention</h2>
            <p>
              Custody clinic traces are not uploaded or stored. Hosted/manual intake submissions
              are retained for manual review and follow-up. There is no user-facing deletion UI yet — to delete a submission,
              email{" "}
              <a href={CONTACT_MAILTO} className="text-lime hover:underline">
                {CONTACT_EMAIL}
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
              <li>Database provider for hosted/manual intake only (Supabase)</li>
            </ul>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Security</h2>
            <p>
              Connections use HTTPS. The custody clinic runs client-side for the session. If you use
              hosted/manual intake, redact before submitting; server-side checks are best-effort,
              not a guarantee. See our{" "}
              <a href="/security" className="text-lime hover:underline">Security page</a> for the
              current and planned controls.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Your Rights</h2>
            <p>
              Depending on your jurisdiction, you may have rights to access, correct, delete, or
              export your data. To exercise these rights, contact{" "}
              <a href={CONTACT_MAILTO} className="text-lime hover:underline">
                {CONTACT_EMAIL}
              </a>
              .
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Contact</h2>
            <p>
              For privacy questions:{" "}
              <a href={CONTACT_MAILTO} className="text-lime hover:underline">
                {CONTACT_EMAIL}
              </a>
            </p>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}

