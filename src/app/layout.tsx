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
  title: "OathLock — Black box layer for autonomous AI",
  description:
    "Reconstruct the chain of custody behind AI actions across agents, models, tools, data, cost, policy, and proof.",
  openGraph: {
    title: "OathLock — Black box layer for autonomous AI",
    description:
      "Reconstruct the chain of custody behind AI actions across agents, models, tools, data, cost, policy, and proof.",
    type: "website",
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
