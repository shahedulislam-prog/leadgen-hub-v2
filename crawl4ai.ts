import { EnricherPlugin, LeadRecord } from "@/core/types";

export const crawl4aiEnricher: EnricherPlugin = {
  id: "crawl4ai",
  label: "Open-Source: Crawl4AI Cloud / Endpoint",
  description: "Turns JS-heavy websites into clean Markdown for Gemini outreach lines (1,000 free Cloud credits/mo).",
  costNote: "1,000 free Cloud credits/mo (auto-hidden when CRAWL4AI_API_URL is blank)",
  enabled: () => Boolean(process.env.CRAWL4AI_API_URL),

  async enrich(leads: LeadRecord[]): Promise<LeadRecord[]> {
    const apiUrl = process.env.CRAWL4AI_API_URL!.replace(/\/$/, "");
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (process.env.CRAWL4AI_API_KEY) headers["Authorization"] = `Bearer ${process.env.CRAWL4AI_API_KEY}`;

    const out: LeadRecord[] = [];
    for (const lead of leads) {
      if (!lead.website) {
        out.push(lead);
        continue;
      }
      try {
        const res = await fetch(`${apiUrl}/crawl`, {
          method: "POST",
          headers,
          body: JSON.stringify({ urls: [lead.website] }),
        });
        if (res.ok) {
          const data = await res.json();
          const md = String(data?.results?.[0]?.markdown || data?.markdown || "").trim();
          out.push({ ...lead, websiteSnippet: md ? md.slice(0, 500) : lead.websiteSnippet });
          continue;
        }
      } catch {
        // fallback silently
      }
      out.push(lead);
    }
    return out;
  },
};
