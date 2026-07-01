import type { Metadata } from "next";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/contact";

export const metadata: Metadata = {
  title: "Terms of Service — OathLock",
  description:
    "The terms that govern your use of OathLock: what the service does, the limits on its estimates, and your responsibilities.",
};

const CLAUSES: { title: string; body: React.ReactNode; legalese?: boolean }[] = [
  {
    title: "Service description",
    body: (
      <p>
        OathLock provides chain-of-custody analysis for autonomous AI actions. The current product is
        a local analyzer plus a client-side custody clinic. The live detector is repeated context.
        Reports use estimates and assumptions; they are not guarantees.
      </p>
    ),
  },
  {
    title: "Estimates, not guarantees",
    body: (
      <p>
        OathLock provides analysis and estimates, not guaranteed savings. Cost calculations may be
        estimated depending on available trace data and provider pricing. Actual savings depend on
        your workflow architecture, provider pricing, traffic patterns, and whether you apply the
        advisory prevention plan. OathLock does not guarantee specific cost reductions.
      </p>
    ),
  },
  {
    title: "User responsibility",
    body: (
      <p>
        You are responsible for verifying any recommendations before making production changes. You
        must have the rights and permission to upload any trace, log, prompt, output, or customer data
        to OathLock. You must not upload regulated sensitive data unless a proper data processing
        agreement is in place.
      </p>
    ),
  },
  {
    title: "Prohibited content",
    body: (
      <p>
        You must not upload PHI, payment card data, government IDs, passwords, private keys, secrets,
        or any highly sensitive personal data. OathLock may reject, delete, or refuse analysis of any
        content it determines to be unsafe or prohibited.
      </p>
    ),
  },
  {
    title: "Account termination",
    body: (
      <p>
        We reserve the right to suspend or terminate accounts that misuse the service, violate these
        terms, or engage in abusive behavior. Prohibited activities include but are not limited to:
        uploading malware, attempting to bypass rate limits or security controls, using the service
        for illegal activity, and attacking or abusing third-party systems through OathLock.
      </p>
    ),
  },
  {
    title: "No warranty",
    legalese: true,
    body: (
      <p className="lp-legalese">
        THE SERVICE IS PROVIDED &ldquo;AS IS&rdquo; WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
        INCLUDING BUT NOT LIMITED TO WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE,
        AND NON-INFRINGEMENT. OathLock does not warrant that the service will be uninterrupted,
        error-free, or that analysis results are accurate or complete.
      </p>
    ),
  },
  {
    title: "Limitation of liability",
    legalese: true,
    body: (
      <p className="lp-legalese">
        IN NO EVENT SHALL RUNLEAK BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR
        EXEMPLARY DAMAGES, INCLUDING BUT NOT LIMITED TO DAMAGES FOR LOSS OF PROFITS, GOODWILL, USE,
        DATA, OR OTHER INTANGIBLE LOSSES, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES. Our total
        liability for any claims arising from your use of the service shall not exceed the amount paid
        by you to OathLock in the twelve (12) months preceding the claim.
      </p>
    ),
  },
  {
    title: "Governing law",
    body: (
      <p>
        These terms are governed by the laws of [INSERT STATE/COUNTRY]. Any disputes shall be resolved
        in the courts of [INSERT STATE/COUNTRY].
      </p>
    ),
  },
  {
    title: "Contact",
    body: (
      <p>
        For questions about these terms, contact{" "}
        <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.
      </p>
    ),
  },
];

export default function TermsPage() {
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
          <h1 className="lp-h-page">Terms of service</h1>
          <p className="lp-updated">Last updated · June 2026</p>
        </header>

        <div className="lp-letter" style={{ paddingBottom: 72 }}>
          {CLAUSES.map((c, i) => (
            <section key={c.title} className="lp-clause">
              <div className="lp-clause-no">§ {String(i + 1).padStart(2, "0")}</div>
              <h2>{c.title}</h2>
              {c.body}
            </section>
          ))}
        </div>
      </main>
      <Footer />
    </div>
  );
}
