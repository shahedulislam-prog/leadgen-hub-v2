import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LeadGen Hub v3 — Modular B2B Lead Pipeline",
  description: "Zero-webhook deterministic lead finder for Enterprise, Real Estate & 501(c)(3) EdTech teams",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
