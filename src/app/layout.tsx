import type { Metadata } from "next";
import { Geist, Geist_Mono, Saira, Saira_Stencil_One } from "next/font/google";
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
 * Display face for headings. Saira is a technical, slightly-condensed grotesque
 * with an engineered, instrument-panel skeleton — the sibling of the stencil
 * face below, so headings and classification chrome read as one system. Used
 * for large headings (see globals.css); body copy stays on Geist for clarity.
 */
const saira = Saira({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

/**
 * Stencil face reserved for defense signal chrome only — classification
 * banners and the custody stamp. Never used for reading text.
 */
const sairaStencil = Saira_Stencil_One({
  variable: "--font-stencil",
  subsets: ["latin"],
  weight: ["400"],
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
      className={`${geistSans.variable} ${geistMono.variable} ${saira.variable} ${sairaStencil.variable} h-full antialiased`}
    >
      <body className="relative min-h-full flex flex-col bg-[#0a0b0d] text-[#e8edf2]">
        {/* Quiet, serious motion behind everything. */}
        <AmbientBackground />
        {children}
      </body>
    </html>
  );
}
