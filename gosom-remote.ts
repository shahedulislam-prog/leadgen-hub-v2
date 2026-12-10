import { LeadRecord, ScraperPlugin } from "@/core/types";
import { UNVERIFIED_TAG } from "@/core/pipeline";

/**
 * Optional plug-in adapter for self-hosted gosom/google-maps-scraper.
 * Auto-hidden on Vercel until GOSOM_API_URL is set.
 */
export const gosomRemoteScraper: ScraperPlugin = {
  id: "gosom-remote",
  label: "Open-Source: gosom/google-maps-scraper (External Endpoint)",
  description: "Connect a self-hosted gosom Docker instance anytime by setting GOSOM_API_URL.",
  mode: "sync",
  costNote: "$0 if self-hosted externally",
  enabled: () => Boolean(process.env.GOSOM_API_URL),

  async startJob(input) {
    const baseUrl = process.env.GOSOM_API_URL!.replace(/\/$/, "");
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (process.env.GOSOM_API_TOKEN) headers["Authorization"] = `Bearer ${process.env.GOSOM_API_TOKEN}`;

    const res = await fetch(`${baseUrl}/api/v1/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: `${input.targetTab}-${Date.now()}`,
        keywords: [`${input.query} in ${input.location}`.trim()],
        lang: "en",
        depth: Math.max(1, Math.min(8, Math.ceil(input.maxResults / 20))),
        email: true,
        max_time: 50,
      }),
    });

    if (!res.ok) throw new Error(`gosom failed (${res.status}): ${await res.text()}`);
    const data = await res.json();
    return {
      jobId: String(data.id || Date.now()),
      provider: "gosom-remote",
      mode: "sync",
      immediateLeads: Array.isArray(data.results) ? this.normalize(data.results) : [],
    };
  },

  normalize(rawItems: unknown[]): LeadRecord[] {
    const now = new Date().toISOString();
    return (rawItems as Record<string, unknown>[]).map((item) => {
      const emails = Array.isArray(item.emails) ? (item.emails as string[]) : [];
      const firstEmail = emails[0]?.trim() || "";
      const phone = String(item.phone || "").trim();
      const website = String(item.website || "").trim();
      const category = String(item.category || "").trim();

      return {
        companyName: String(item.title || "").trim() || UNVERIFIED_TAG,
        fullName: UNVERIFIED_TAG,
        jobPosition: UNVERIFIED_TAG,
        email: firstEmail || UNVERIFIED_TAG,
        phone: phone || UNVERIFIED_TAG,
        websiteOrSubType: website || category || UNVERIFIED_TAG,
        verification: {
          fullName: "unverified",
          jobPosition: "unverified",
          email: firstEmail ? "unverified" : "unverified",
          phone: phone ? "hq-only" : "unverified",
        },
        website,
        category,
        address: String(item.address || ""),
        source: "opensource:gosom",
        scrapedAt: now,
      };
    });
  },
};
