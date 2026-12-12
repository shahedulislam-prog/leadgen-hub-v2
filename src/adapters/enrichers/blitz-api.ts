import { EnricherPlugin, LeadRecord } from "@/core/types";
import { normalizeDomain, UNVERIFIED_TAG } from "@/core/pipeline";

export const blitzApiEnricher: EnricherPlugin = {
  id: "blitz-api",
  label: "Blitz API Waterfall (Optional API)",
  description: "Enriches decision-maker work emails & direct phone numbers via Blitz API.",
  costNote: "Paid API (auto-hidden when BLITZ_API_KEY is blank)",
  enabled: () => Boolean(process.env.BLITZ_API_KEY),

  async enrich(leads: LeadRecord[]): Promise<LeadRecord[]> {
    const apiKey = process.env.BLITZ_API_KEY!;
    const out: LeadRecord[] = [];

    for (const lead of leads) {
      if (!lead.website) {
        out.push(lead);
        continue;
      }
      try {
        const domain = normalizeDomain(lead.website);
        const res = await fetch("https://api.blitz-api.ai/api/enrichment/email-finder", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-api-key": apiKey },
          body: JSON.stringify({ domain, full_name: lead.fullName === UNVERIFIED_TAG ? undefined : lead.fullName }),
        });
        if (res.ok) {
          const data = await res.json();
          const email = data?.email || data?.data?.email;
          const phone = data?.phone || data?.data?.phone;
          out.push({
            ...lead,
            email: email || lead.email,
            phone: phone || lead.phone,
            verification: {
              ...lead.verification,
              email: email ? "verified" : lead.verification.email,
              phone: phone ? "verified" : lead.verification.phone,
            },
          });
          continue;
        }
      } catch {
        // continue
      }
      out.push(lead);
    }
    return out;
  },
};
