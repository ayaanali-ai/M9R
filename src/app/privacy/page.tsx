import type { Metadata } from "next";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/contact";

export const metadata: Metadata = {
  title: "Privacy Policy — OathLock",
  description:
    "How OathLock handles your data: the custody clinic runs client-side by default, we don't train on submitted traces, and deletion is handled on request.",
};

export default function PrivacyPage() {
  return (
    <div className="lp lp-page">
      <div className="lp-atmos" aria-hidden />
      <Nav />
      <main className="lp-page-main lp-page-main--narrow">
        <header className="lp-page-head">
          <div className="lp-ph-eyebrow lp-ph-eyebrow--steel">
            <span className="lp-tick" aria-hidden />
            Legal record
          </div>
          <h1 className="lp-h-page">Privacy policy</h1>
          <p className="lp-updated">Last updated · June 2026</p>
        </header>

        <div className="lp-letter" style={{ paddingBottom: 72 }}>
          <section className="lp-clause">
            <div className="lp-clause-no">§ 01</div>
            <h2>What we collect</h2>
            <p>
              The custody clinic runs client-side by default and does not upload or store traces. If
              you use a separate hosted or manual intake path, we may collect:
            </p>
            <ul className="lp-list">
              <li>Contact information you submit (name, email, company)</li>
              <li>Redacted traces, run logs, and execution data you submit through hosted intake</li>
              <li>Manual review notes and analysis results</li>
              <li>Basic operational logs needed for security and abuse prevention</li>
              <li>Support messages and communications</li>
            </ul>
          </section>

          <section className="lp-clause">
            <div className="lp-clause-no">§ 02</div>
            <h2>Why we use it</h2>
            <p>We use collected data for:</p>
            <ul className="lp-list">
              <li>Providing client-side custody analysis</li>
              <li>Manually reviewing hosted intake submissions when you choose that path</li>
              <li>Product security and abuse prevention</li>
              <li>Customer support</li>
            </ul>
          </section>

          <section className="lp-clause">
            <div className="lp-clause-no">§ 03</div>
            <h2>What we do not do</h2>
            <p>
              We do not train models on submitted traces. Custody clinic analysis runs client-side for
              the session. Hosted and manual intake submissions are used only to review the submission,
              reply, and improve product security.
            </p>
          </section>

          <section className="lp-clause">
            <div className="lp-clause-no">§ 04</div>
            <h2>Data retention</h2>
            <p>
              Custody clinic traces are not uploaded or stored. Hosted and manual intake submissions
              are retained for manual review and follow-up. Signed-in workspace users can export their
              workspace data and request self-service purge of stored traces and rules from account
              settings. Retained run and audit records may require a separate deletion request because
              they are append-only accountability records.
            </p>
          </section>

          <section className="lp-clause">
            <div className="lp-clause-no">§ 05</div>
            <h2>Deletion</h2>
            <p>
              Self-service purge covers stored traces and rules for the signed-in workspace. To request
              deletion of hosted intake records, account metadata, or retained audit records, contact{" "}
              <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>. Requests are reviewed against security,
              fraud-prevention, legal-retention, and accountability requirements.
            </p>
          </section>

          <section className="lp-clause">
            <div className="lp-clause-no">§ 06</div>
            <h2>Third-party processors</h2>
            <p>We use the following third-party services as data processors:</p>
            <ul className="lp-list">
              <li>Hosting provider (Vercel)</li>
              <li>Database provider for hosted and manual intake only (Supabase)</li>
            </ul>
          </section>

          <section className="lp-clause">
            <div className="lp-clause-no">§ 07</div>
            <h2>Security</h2>
            <p>
              Connections use HTTPS. The custody clinic runs client-side for the session. If you use
              hosted or manual intake, redact before submitting; server-side checks are best-effort,
              not a guarantee. See our <a href="/security">Security page</a> for the current and
              planned controls.
            </p>
          </section>

          <section className="lp-clause">
            <div className="lp-clause-no">§ 08</div>
            <h2>Your rights</h2>
            <p>
              Depending on your jurisdiction, you may have rights to access, correct, delete, or export
              your data. To exercise these rights, contact{" "}
              <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.
            </p>
          </section>

          <section className="lp-clause">
            <div className="lp-clause-no">§ 09</div>
            <h2>Contact</h2>
            <p>
              For privacy questions: <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>
            </p>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
