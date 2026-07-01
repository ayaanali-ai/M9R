import Link from "next/link";
import type { Metadata } from "next";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import SwornSeal from "@/components/SwornSeal";

export const metadata: Metadata = {
  title: "Page not found — OathLock",
  description: "This record isn't in the ledger. Return to the homepage or read a sworn report.",
};

/**
 * Branded 404 — the sworn seal as the hero mark, ledger voice. Reuses the
 * shared .lp-* language so it reads as part of the same instrument of record.
 */
export default function NotFound() {
  return (
    <div className="lp lp-page">
      <div className="lp-atmos" aria-hidden />
      <Nav />
      <main className="lp-404">
        <div className="lp-404-in">
          <SwornSeal />
          <div className="lp-404-code">Error 404 · no record on file</div>
          <h1>This page isn&apos;t in the ledger.</h1>
          <p>
            The record you asked for doesn&apos;t exist, or it moved. Nothing was lost — you can pick
            the trail back up below.
          </p>
          <div className="lp-404-row">
            <Link href="/" className="lp-btn lp-btn-primary">
              Back to homepage
            </Link>
            <Link href="/report/sample" className="lp-btn lp-btn-ghost">
              Read a sworn report
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
