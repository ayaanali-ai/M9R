import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/contact";

export default function AcceptableUsePage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-3xl px-6 pt-28 pb-20">
        <div className="mb-10">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Legal
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">Acceptable Use Policy</h1>
          <p className="text-xs text-muted">Last updated: June 2026</p>
        </div>

        <div className="space-y-6 text-sm text-muted leading-relaxed">
          <section>
            <h2 className="text-white font-semibold mb-2">Prohibited Content</h2>
            <p>You must not upload or submit to OathLock:</p>
            <ul className="list-disc list-inside mt-2 space-y-1">
              <li>Data you do not have the legal right to process</li>
              <li>Secrets, private keys, passwords, or authentication tokens</li>
              <li>Payment card data or financial account numbers</li>
              <li>Protected health information (PHI)</li>
              <li>Government IDs, passports, driver&apos;s licenses</li>
              <li>Highly sensitive personal data as defined under applicable law</li>
              <li>Malware, executable payloads, or scripts intended to harm systems</li>
            </ul>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Prohibited Activities</h2>
            <p>You must not use OathLock to:</p>
            <ul className="list-disc list-inside mt-2 space-y-1">
              <li>Attack, reverse engineer, exfiltrate, or abuse third-party systems</li>
              <li>Attempt to bypass rate limits, security controls, or access restrictions</li>
              <li>Upload malware or executable payloads</li>
              <li>Engage in any illegal activity</li>
              <li>Violate the rights of others</li>
            </ul>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Enforcement</h2>
            <p>
              We reserve the right to review, reject, delete, or refuse analysis of any content
              that violates this policy. Repeated or severe violations may result in account
              suspension or termination without notice.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">Reporting Violations</h2>
            <p>
              If you believe someone is violating this policy, contact{" "}
              <a href={CONTACT_MAILTO} className="text-lime hover:underline">
                {CONTACT_EMAIL}
              </a>
              .
            </p>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}

