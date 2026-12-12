import { EnricherPlugin, LeadRecord } from "@/core/types";
import { normalizeDomain, UNVERIFIED_TAG } from "@/core/pipeline";

export const anymailFinderEnricher: EnricherPlugin = {
  id: "anymail-finder",
  label: "Anymail Finder (Optional API)",
  description: "Finds verified decision-maker emails by Full Name + domain.",
  costNote: "Paid API (auto-hidden when blank)",
  enabled: () => Boolean(process.env.ANYMAIL_FINDER_API_KEY),

  async enrich(leads: LeadRecord[], deadlineMs: number): Promise<LeadRecord[]> {
    const apiKey = process.env.ANYMAIL_FINDER_API_KEY!;
    const out: LeadRecord[] = [];
    for (const lead of leads) {
      if (Date.now() >= deadlineMs || lead.verification.email === "verified" || !lead.website || lead.fullName === UNVERIFIED_TAG) {
        out.push(lead);
        continue;
      }
      try {
        const res = await fetch("https://api.anymailfinder.com/v5.0/search/person.json", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ full_name: lead.fullName, domain: normalizeDomain(lead.website) }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.results?.email) {
            out.push({
              ...lead,
              email: data.results.email,
              verification: { ...lead.verification, email: data.results.validation === "valid" ? "verified" : "catch-all" },
            });
            continue;
          }
        }
      } catch {
        // skip
      }
      out.push(lead);
    }
    return out;
  },
};
