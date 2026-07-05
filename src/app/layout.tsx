import type { Metadata } from "next";
import { Geist, Geist_Mono, Bricolage_Grotesque } from "next/font/google";
import "./globals.css";
import AmbientBackground from "@/components/AmbientBackground";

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
  metadataBase: new URL("https://oathlock.vercel.app"),
  title: "OathLock — Know exactly what your AI agents did",
  description:
    "Turn any agent run into a forensic Blackbox Report. Find cost waste, catch retry spirals, and capture fixes as persistent prevention rules.",
  openGraph: {
    title: "OathLock — Know exactly what your AI agents did",
    description:
      "Turn any agent run into a forensic Blackbox Report. Find cost waste, catch retry spirals, and capture fixes as persistent prevention rules.",
    type: "website",
    url: "https://oathlock.vercel.app",
    siteName: "OathLock",
  },
  twitter: {
    card: "summary_large_image",
    title: "OathLock — Know exactly what your AI agents did",
    description:
      "Turn any agent run into a forensic Blackbox Report. Find cost waste, catch retry spirals, and capture fixes as persistent prevention rules.",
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
