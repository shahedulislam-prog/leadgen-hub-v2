import { LeadRecord, ScraperPlugin } from "@/core/types";
import { cleanWebsiteUrl, UNVERIFIED_TAG } from "@/core/pipeline";
import { getApifyTokens, getOrderedTokenCandidates } from "@/core/apify-pool";

const ACTOR_ID = "compass~crawler-google-places";

export const apifyGoogleMapsScraper: ScraperPlugin = {
  id: "apify-gmaps",
  label: "Apify: Google Maps Scraper (Free-Tier Safe)",
  description:
    "Uses official compass/crawler-google-places schema (searchStringsArray + locationQuery) with paid add-ons disabled ($0.004/place).",
  mode: "async-poll",
  costNote: "$0 on Apify Free $5 credit (~1,250 places/account) with auto token failover",
  recommendedFor: ["enterprise", "real-estate", "nonprofit"],
  enabled: () => getApifyTokens().length > 0,

  async startJob(input) {
    const safeCrawlCap = Math.min(Math.ceil(input.maxResults * 1.2), 120);
    const estCost = safeCrawlCap * 0.004;
    const candidates = await getOrderedTokenCandidates(estCost);

    // Official compass/crawler-google-places schema: separate searchStringsArray & locationQuery
    const actorInput: Record<string, unknown> = {
      searchStringsArray: [input.query],
      maxCrawledPlacesPerSearch: safeCrawlCap,
      language: "en",
      skipClosedPlaces: true,
      maxReviews: 0,
      maxImages: 0,
      scrapePlaceDetailPage: false,
      scrapeContacts: false,
      scrapeDirectories: false,
      includeWebResults: false,
    };

    if (input.location) {
      actorInput.locationQuery = input.location;
    }

    let lastError = "All Apify tokens failed";
    for (const { token, index } of candidates) {
      const res = await fetch(
        `https://api.apify.com/v2/acts/${ACTOR_ID}/runs?token=${encodeURIComponent(token)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(actorInput),
        }
      );

      if (res.ok) {
        const json = await res.json();
        return {
          jobId: json.data.id,
          datasetId: json.data.defaultDatasetId,
          provider: `apify:gmaps (slot #${index + 1})`,
          mode: "async-poll",
          tokenIndex: index,
        };
      }

      lastError = `Apify slot #${index + 1} failed (${res.status}): ${await res.text()}`;
      if (res.status !== 402 && res.status !== 403 && res.status !== 401) break;
    }

    throw new Error(lastError);
  },

  normalize(rawItems: unknown[]): LeadRecord[] {
    const now = new Date().toISOString();
    return (rawItems as Record<string, unknown>[]).map((item) => {
      const companyName = String(item.title || item.name || "").trim() || UNVERIFIED_TAG;
      const phone = String(item.phone || item.phoneUnformatted || "").trim();
      const website = cleanWebsiteUrl(String(item.website || ""));
      const category = String(item.categoryName || "").trim();

      return {
        companyName,
        fullName: UNVERIFIED_TAG,
        jobPosition: UNVERIFIED_TAG,
        email: UNVERIFIED_TAG,
        phone: phone || UNVERIFIED_TAG,
        websiteOrSubType: website || category || UNVERIFIED_TAG,
        verification: {
          fullName: "unverified",
          jobPosition: "unverified",
          email: "unverified",
          phone: phone ? "hq-only" : "unverified",
        },
        website,
        category,
        address: String(item.address || ""),
        source: "apify:gmaps",
        scrapedAt: now,
      };
    });
  },
};
