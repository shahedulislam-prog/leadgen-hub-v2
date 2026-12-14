import { LeadRecord, ScraperPlugin } from "@/core/types";
import { cleanWebsiteUrl, UNVERIFIED_TAG } from "@/core/pipeline";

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

async function queryProPublica(query: string, stateCode: string, page: number): Promise<Record<string, unknown>[]> {
  const statePart = stateCode ? `&state%5Bid%5D=${encodeURIComponent(stateCode)}` : "";
  const url = `https://projects.propublica.org/nonprofits/api/v2/search.json?q=${encodeURIComponent(query)}&c_code%5Bid%5D=3${statePart}&page=${page}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; LeadGenHub/3.1)", Accept: "application/json" },
    cache: "no-store",
  });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`ProPublica API returned HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data.organizations) ? (data.organizations as Record<string, unknown>[]) : [];
}

async function fetchOrgWebsite(ein: string): Promise<string> {
  if (!ein) return "";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);
  try {
    const res = await fetch(
      `https://projects.propublica.org/nonprofits/api/v2/organizations/${encodeURIComponent(ein)}.json`,
      { signal: controller.signal, headers: { "User-Agent": "Mozilla/5.0 (compatible; LeadGenHub/3.1)" } }
    );
    if (!res.ok) return "";
    const data = await res.json();
    const raw = String(data?.organization?.website || "").trim();
    if (!raw || /^(n\/?a|none|null)$/i.test(raw)) return "";
    return cleanWebsiteUrl(raw);
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

export const propublicaNonprofitScraper: ScraperPlugin = {
  id: "propublica-990",
  label: "Free IRS 990 API: ProPublica Nonprofits & Grantmakers ($0 Unlimited)",
  description: "Queries official IRS 501(c)(3) filings, resolves official websites from EINs, and enables $0 email/leadership enrichment.",
  mode: "sync",
  costNote: "$0 unlimited (public ProPublica Nonprofit Explorer API v2)",
  recommendedFor: ["nonprofit"],
  enabled: () => true,

  async startJob(input) {
    const stateCode = extractStateCode(input.location);
    let collected: Record<string, unknown>[] = [];
    const maxPages = Math.min(3, Math.ceil(input.maxResults / 25));

    for (let page = 0; page < maxPages; page++) {
      const orgs = await queryProPublica(input.query, stateCode, page);
      collected.push(...orgs);
      if (orgs.length < 25 || collected.length >= input.maxResults) break;
    }

    if (collected.length === 0 && stateCode) {
      collected = await queryProPublica(input.query, "", 0);
    }
    if (collected.length === 0 && input.query.trim().split(/\s+/).length > 2) {
      const shorter = input.query.trim().split(/\s+/).slice(0, 2).join(" ");
      collected = await queryProPublica(shorter, stateCode, 0);
      if (collected.length === 0 && stateCode) collected = await queryProPublica(shorter, "", 0);
    }

    if (collected.length === 0) {
      throw new Error(`ProPublica found 0 IRS 501(c)(3) orgs for "${input.query}". Try broader terms like "Community Foundation" or "Workforce".`);
    }

    const sliced = collected.slice(0, input.maxResults);
    const deadline = Date.now() + 5500;
    const enrichedOrgs: Record<string, unknown>[] = [];
    for (let i = 0; i < sliced.length; i += 10) {
      if (Date.now() >= deadline) {
        enrichedOrgs.push(...sliced.slice(i));
        break;
      }
      const chunk = sliced.slice(i, i + 10);
      const resolved = await Promise.all(
        chunk.map(async (org) => ({ ...org, resolvedWebsite: await fetchOrgWebsite(String(org.ein || "").trim()) }))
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
        verification: { fullName: "unverified", jobPosition: "unverified", email: "unverified", phone: "unverified" },
        website,
        category: `501(c)(3) NTEE:${ntee}`,
        address: [city, state].filter(Boolean).join(", "),
        source: "propublica:irs-990",
        scrapedAt: now,
      };
    });
  },
};
