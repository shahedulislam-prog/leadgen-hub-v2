import { LeadRecord, ScraperPlugin } from "@/core/types";
import { UNVERIFIED_TAG } from "@/core/pipeline";
import { getApifyTokens, getOrderedTokenCandidates } from "@/core/apify-pool";

const ACTOR_ID = "compass~crawler-google-places";

export const apifyGoogleMapsScraper: ScraperPlugin = {
  id: "apify-gmaps",
  label: "Apify: Google Maps Scraper (Free-Tier Safe)",
  description:
    "Searches Google Maps for any business type & location with all paid add-ons disabled ($0.004/place). Takes all available company, phone & website fields.",
  mode: "async-webhook",
  costNote: "$0 on Apify Free $5 credit (~1,250 places/account) with auto token failover",
  recommendedFor: ["enterprise", "real-estate", "nonprofit"],
  enabled: () => getApifyTokens().length > 0,

  async startJob(input) {
    // Over-scrape slightly (1.2x) to absorb cross-rep duplicates without wasting credits
    const safeCrawlCap = Math.min(Math.ceil(input.maxResults * 1.2), 120);
    const estCost = safeCrawlCap * 0.004;
    const candidates = await getOrderedTokenCandidates(estCost);
    const searchPhrase = input.location ? `${input.query} in ${input.location}` : input.query;

    const actorInput = {
      searchStringsArray: [searchPhrase],
      maxCrawledPlacesPerSearch: safeCrawlCap,
      language: "en",
      maxReviews: 0,
      maxImages: 0,
      scrapePlaceDetailPage: false,
      scrapeContacts: false,
      scrapeDirectories: false,
      includeWebResults: false,
    };

    let lastError = "All Apify tokens failed";
    for (const { token, index } of candidates) {
      const webhookUrl = `${input.webhookBaseUrl}?t=${index}&gemini=${input.includeGeminiFormulas ? "1" : "0"}`;
      const webhooksPayload = [
        {
          eventTypes: ["ACTOR.RUN.SUCCEEDED"],
          requestUrl: webhookUrl,
          headersTemplate: JSON.stringify({
            "x-webhook-secret": input.webhookSecret,
            "Content-Type": "application/json",
          }),
          payloadTemplate: JSON.stringify({
            scraperId: "apify-gmaps",
            targetTab: input.targetTab,
            enricherIds: input.enricherIds,
            outputMode: input.outputMode,
            maxResults: input.maxResults,
            datasetId: "{{resource.defaultDatasetId}}",
            runId: "{{resource.id}}",
          }),
        },
      ];
      const webhooksBase64 = Buffer.from(JSON.stringify(webhooksPayload)).toString("base64");

      const res = await fetch(
        `https://api.apify.com/v2/acts/${ACTOR_ID}/runs?token=${encodeURIComponent(token)}&webhooks=${encodeURIComponent(webhooksBase64)}`,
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
          provider: `apify:gmaps (slot #${index + 1})`,
          mode: "async-webhook",
          tokenIndex: index,
        };
      }

      lastError = `Apify slot #${index + 1} failed (${res.status}): ${await res.text()}`;
      // Fail over to next token on quota/billing/auth errors
      if (res.status !== 402 && res.status !== 403 && res.status !== 401) {
        break;
      }
    }

    throw new Error(lastError);
  },

  normalize(rawItems: unknown[]): LeadRecord[] {
    const now = new Date().toISOString();
    return (rawItems as Record<string, unknown>[]).map((item) => {
      const companyName = String(item.title || item.name || "").trim() || UNVERIFIED_TAG;
      const phone = String(item.phone || item.phoneUnformatted || "").trim();
      const website = String(item.website || "").trim();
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
