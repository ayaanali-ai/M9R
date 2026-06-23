import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/contact";

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-3xl px-6 pt-28 pb-20">
        <div className="mb-10">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Legal
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">Terms of Service</h1>
          <p className="text-xs text-muted">Last updated: June 2026</p>
        </div>

        <div className="space-y-6 text-sm text-muted leading-relaxed">
          <section>
            <h2 className="text-white font-semibold mb-2">1. Service Description</h2>
            <p>
              OathLock provides chain-of-custody analysis for autonomous AI actions. The current
              product is a local analyzer plus a client-side custody clinic. The live
              detector is repeated context. Reports use estimates and assumptions; they are not
              guarantees.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">2. Estimates, Not Guarantees</h2>
            <p>
              OathLock provides analysis and estimates, not guaranteed savings. Cost calculations
              may be estimated depending on available trace data and provider pricing. Actual
              savings depend on your workflow architecture, provider pricing, traffic patterns,
              and whether you apply the advisory prevention plan. OathLock does not guarantee specific
              cost reductions.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">3. User Responsibility</h2>
            <p>
              You are responsible for verifying any recommendations before making production
              changes. You must have the rights and permission to upload any trace, log, prompt,
              output, or customer data to OathLock. You must not upload regulated sensitive data
              unless a proper data processing agreement is in place.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">4. Prohibited Content</h2>
            <p>
              You must not upload PHI, payment card data, government IDs, passwords, private
              keys, secrets, or any highly sensitive personal data. OathLock may reject, delete,
              or refuse analysis of any content it determines to be unsafe or prohibited.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">5. Account Termination</h2>
            <p>
              We reserve the right to suspend or terminate accounts that misuse the service,
              violate these terms, or engage in abusive behavior. Prohibited activities
              include but are not limited to: uploading malware, attempting to bypass rate
              limits or security controls, using the service for illegal activity, and
              attacking or abusing third-party systems through OathLock.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">6. No Warranty</h2>
            <p>
              THE SERVICE IS PROVIDED &ldquo;AS IS&rdquo; WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
              INCLUDING BUT NOT LIMITED TO WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
              PURPOSE, AND NON-INFRINGEMENT. OathLock does not warrant that the service will be
              uninterrupted, error-free, or that analysis results are accurate or complete.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">7. Limitation of Liability</h2>
            <p>
              IN NO EVENT SHALL RUNLEAK BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL,
              CONSEQUENTIAL, OR EXEMPLARY DAMAGES, INCLUDING BUT NOT LIMITED TO DAMAGES FOR LOSS
              OF PROFITS, GOODWILL, USE, DATA, OR OTHER INTANGIBLE LOSSES, EVEN IF ADVISED OF THE
              POSSIBILITY OF SUCH DAMAGES. Our total liability for any claims arising from your
              use of the service shall not exceed the amount paid by you to OathLock in the
              twelve (12) months preceding the claim.
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">8. Governing Law</h2>
            <p>
              These terms are governed by the laws of [INSERT STATE/COUNTRY]. Any disputes
              shall be resolved in the courts of [INSERT STATE/COUNTRY].
            </p>
          </section>

          <section>
            <h2 className="text-white font-semibold mb-2">9. Contact</h2>
            <p>
              For questions about these terms, contact{" "}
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

