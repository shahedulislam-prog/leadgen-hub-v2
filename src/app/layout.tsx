import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LeadGen Hub — Google Maps-Style B2B Lead Finder",
  description: "Vercel-hosted modular lead pipeline for Enterprise, Real Estate & 501(c)(3) EdTech teams",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
