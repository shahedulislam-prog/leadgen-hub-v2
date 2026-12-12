import { LeadRecord, ScraperPlugin } from "@/core/types";
import { UNVERIFIED_TAG } from "@/core/pipeline";

const US_STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA",
  colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA",
  kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO",
  montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH",
  oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC",
  "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT",
  virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
  dc: "DC",
};

function extractStateCode(location: string): string {
  const clean = location.trim();
  const twoLetter = clean.match(/\b([A-Z]{2})\b/);
  if (twoLetter && Object.values(US_STATES).includes(twoLetter[1])) return twoLetter[1];
  const lower = clean.toLowerCase();
  for (const [name, code] of Object.entries(US_STATES)) {
    if (lower.includes(name)) return code;
  }
  return "";
}

async function fetchOrgWebsite(ein: string): Promise<string> {
  if (!ein) return "";
  try {
    const res = await fetch(`https://projects.propublica.org/nonprofits/api/v2/organizations/${encodeURIComponent(ein)}.json`, {
      headers: { "User-Agent": "LeadGenHub/2.0" },
    });
    if (!res.ok) return "";
    const data = await res.json();
    const rawSite = String(data?.organization?.website || "").trim();
    if (!rawSite || rawSite.toLowerCase() === "n/a" || rawSite.toLowerCase() === "none") return "";
    return /^https?:\/\//i.test(rawSite) ? rawSite : `https://${rawSite}`;
  } catch {
    return "";
  }
}

/**
 * 100% Free, Zero-API-Key IRS 990 Nonprofit Explorer API by ProPublica.
 * Ideal for User 5 (501c3 EdTech): Community Foundations, Workforce Development & Grantmakers.
 * Enriches EINs with official websites so site-intel can find grants@ emails & Executive Directors.
 */
export const propublicaNonprofitScraper: ScraperPlugin = {
  id: "propublica-990",
  label: "Free IRS 990 API: ProPublica Nonprofits & Grantmakers ($0 Unlimited)",
  description:
    "Queries official IRS 501(c)(3) filings for Community Foundations, Workforce Development orgs, and Grantmakers. Zero Apify credits used.",
  mode: "sync",
  costNote: "$0 unlimited (public ProPublica Nonprofit Explorer API v2)",
  recommendedFor: ["nonprofit"],
  enabled: () => true,

  async startJob(input) {
    const stateCode = extractStateCode(input.location);
    const collected: Record<string, unknown>[] = [];
    const maxPages = Math.min(3, Math.ceil(input.maxResults / 25));

    for (let page = 0; page < maxPages; page++) {
      const params = new URLSearchParams({
        q: input.query,
        "c_code[id]": "3", // 501(c)(3) only
        page: String(page),
      });
      if (stateCode) params.set("state[id]", stateCode);

      const res = await fetch(
        `https://projects.propublica.org/nonprofits/api/v2/search.json?${params.toString()}`,
        { headers: { "User-Agent": "LeadGenHub/2.0" } }
      );
      if (!res.ok) break;
      const data = await res.json();
      const orgs = Array.isArray(data.organizations) ? (data.organizations as Record<string, unknown>[]) : [];
      collected.push(...orgs);
      if (orgs.length < 25 || collected.length >= input.maxResults) break;
    }

    const sliced = collected.slice(0, input.maxResults);

    // Resolve real websites in batches of 10 so site-intel can scrape emails & leadership
    const enrichedOrgs: Record<string, unknown>[] = [];
    for (let i = 0; i < sliced.length; i += 10) {
      const chunk = sliced.slice(i, i + 10);
      const resolved = await Promise.all(
        chunk.map(async (org) => {
          const ein = String(org.ein || "").trim();
          const resolvedWebsite = await fetchOrgWebsite(ein);
          return { ...org, resolvedWebsite };
        })
      );
      enrichedOrgs.push(...resolved);
    }

    return {
      jobId: `propublica-${Date.now()}`,
      provider: "propublica-990",
      mode: "sync",
      immediateLeads: this.normalize(enrichedOrgs),
    };
  },

  normalize(rawItems: unknown[]): LeadRecord[] {
    const now = new Date().toISOString();
    return (rawItems as Record<string, unknown>[]).map((org) => {
      const name = String(org.name || "").trim() || UNVERIFIED_TAG;
      const city = String(org.city || "").trim();
      const state = String(org.state || "").trim();
      const ntee = String(org.ntee_code || "501c3").trim();
      const ein = String(org.ein || "").trim();
      const website = String(org.resolvedWebsite || "").trim();
      const profileUrl = ein ? `https://projects.propublica.org/nonprofits/organizations/${ein}` : "";

      return {
        companyName: name,
        fullName: UNVERIFIED_TAG,
        jobPosition: UNVERIFIED_TAG,
        email: UNVERIFIED_TAG,
        phone: UNVERIFIED_TAG,
        websiteOrSubType: website || profileUrl || `IRS 501(c)(3) | NTEE: ${ntee}`,
        verification: {
          fullName: "unverified",
          jobPosition: "unverified",
          email: "unverified",
          phone: "unverified",
        },
        website,
        category: `501(c)(3) NTEE:${ntee}`,
        address: [city, state].filter(Boolean).join(", "),
        source: "propublica:irs-990",
        scrapedAt: now,
      };
    });
  },
};
