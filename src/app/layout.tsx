import type { Metadata } from "next";
import type { CSSProperties } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "LeadGen Hub v3.1 — Strawberry Cream Studio",
  description:
    "Zero-webhook deterministic lead finder for Enterprise, Real Estate & 501(c)(3) EdTech teams",
};

const fontVars = {
  "--font-display": '"Bricolage Grotesque"',
  "--font-sans": '"Plus Jakarta Sans"',
  "--font-mono": '"JetBrains Mono"',
} as CSSProperties;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" style={fontVars} suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@500;600;700;800&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen font-sans antialiased">{children}</body>
    </html>
  );
}
