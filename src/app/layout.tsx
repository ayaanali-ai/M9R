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
  title: "RunLeak — Trace-Level Cost Debugging for Agentic Software",
  description:
    "RunLeak detects repeated-context waste inside agentic software traces with step-level evidence, token math, cost assumptions, and advisory prevention plans.",
  openGraph: {
    title: "RunLeak — Trace-Level Cost Debugging for Agentic Software",
    description:
      "RunLeak detects repeated-context waste inside agentic software traces with step-level evidence, token math, cost assumptions, and advisory prevention plans.",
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
