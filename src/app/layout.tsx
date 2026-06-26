import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://oathlock.dev"),
  title: "OathLock — Know exactly what your AI agents did",
  description:
    "Turn any agent run into a forensic Blackbox Report. Find cost waste, catch retry spirals, and capture fixes as persistent prevention rules.",
  openGraph: {
    title: "OathLock — Know exactly what your AI agents did",
    description:
      "Turn any agent run into a forensic Blackbox Report. Find cost waste, catch retry spirals, and capture fixes as persistent prevention rules.",
    type: "website",
    url: "https://oathlock.dev",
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
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[#0a0a0a] text-[#ededed]">{children}</body>
    </html>
  );
}
