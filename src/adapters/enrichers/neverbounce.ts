import { EnricherPlugin, LeadRecord } from "@/core/types";
import { UNVERIFIED_TAG } from "@/core/pipeline";

export const neverBounceEnricher: EnricherPlugin = {
  id: "neverbounce",
  label: "NeverBounce Verification (Optional API)",
  description: "Deep SMTP email verification via NeverBounce.",
  costNote: "Paid API (auto-hidden when NEVERBOUNCE_API_KEY is blank)",
  enabled: () => Boolean(process.env.NEVERBOUNCE_API_KEY),

  async enrich(leads: LeadRecord[]): Promise<LeadRecord[]> {
    const apiKey = process.env.NEVERBOUNCE_API_KEY!;
    const out: LeadRecord[] = [];

    for (const lead of leads) {
      if (!lead.email || lead.email === UNVERIFIED_TAG) {
        out.push(lead);
        continue;
      }
      try {
        const res = await fetch(
          `https://api.neverbounce.com/v4/single/check?key=${encodeURIComponent(apiKey)}&email=${encodeURIComponent(lead.email)}`
        );
        if (res.ok) {
          const data = await res.json();
          const r = String(data.result || "unknown");
          if (r === "valid") {
            out.push({ ...lead, verification: { ...lead.verification, email: "verified" } });
            continue;
          }
          if (r === "catchall") {
            out.push({ ...lead, verification: { ...lead.verification, email: "catch-all" } });
            continue;
          }
          if (r === "invalid" || r === "disposable") {
            out.push({ ...lead, email: UNVERIFIED_TAG, verification: { ...lead.verification, email: "unverified" } });
            continue;
          }
        }
      } catch {
        // continue
      }
      out.push(lead);
    }
    return out;
  },
};
