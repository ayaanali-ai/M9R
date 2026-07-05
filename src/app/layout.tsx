import type { Metadata } from "next";
import { Geist, Geist_Mono, Bricolage_Grotesque } from "next/font/google";
import "./globals.css";
import AmbientBackground from "@/components/AmbientBackground";

const siteUrl = "https://oathlock.vercel.app";
const title = "OathLock — Repo control for AI coding agents";
const description = "Rules before the run. Evidence after the run. Review record before trust.";
const ogImage = `${siteUrl}/og-v2.png`;

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/**
 * Display face for headings. Bricolage Grotesque is a contemporary, optically
 * sized grotesque with real character — it reads as deliberate and editorial
 * rather than the default-Inter look that signals "AI-generated". Used only
 * for large headings (see globals.css); body copy stays on Geist for clarity.
 */
const bricolage = Bricolage_Grotesque({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title,
  description,
  openGraph: {
    title,
    description,
    type: "website",
    url: siteUrl,
    siteName: "OathLock",
    images: [
      {
        url: ogImage,
        width: 1200,
        height: 630,
        alt: "OathLock — Repo control for AI coding agents",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: [ogImage],
    creator: "@oathlockdev",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${bricolage.variable} h-full antialiased`}
    >
      <body className="relative min-h-full flex flex-col bg-[#0a0a0a] text-[#ededed]">
        {/* Quiet, serious motion behind everything. */}
        <AmbientBackground />
        {children}
      </body>
    </html>
  );
}
