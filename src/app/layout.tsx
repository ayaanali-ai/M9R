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
  title: "RunLeak — Find where your AI agent leaked tokens",
  description:
    "RunLeak analyzes agent traces and shows repeated-context waste with step-level evidence, token math, cost assumptions, and recommended fixes. Repeated-context detector live. Synthetic proof only. Real traces next.",
  openGraph: {
    title: "RunLeak — Find where your AI agent leaked tokens",
    description:
      "Cost dashboards show the bill. RunLeak shows the leak. Repeated-context detector live. Synthetic proof only.",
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
