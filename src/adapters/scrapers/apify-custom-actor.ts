import { LeadRecord, ScraperPlugin } from "@/core/types";
import { UNVERIFIED_TAG } from "@/core/pipeline";
import { getApifyTokens, getOrderedTokenCandidates } from "@/core/apify-pool";

export const apifyCustomActorScraper: ScraperPlugin = {
  id: "apify-custom",
  label: "Apify: Any Custom Actor (LinkedIn / X / IG / People)",
  description:
    "Plug in any Apify Store actor ID (e.g. LinkedIn decision-makers, X/Instagram outreach, or niche directories) using your Token Pool.",
  mode: "async-webhook",
  costNote: "Uses Apify Token Pool balance with automatic failover",
  supportsCustomActor: true,
  recommendedFor: ["enterprise", "real-estate", "nonprofit"],
  enabled: () => getApifyTokens().length > 0,

  async startJob(input) {
    const actorId = (input.customActorId || "").trim().replace("/", "~");
    if (!actorId) throw new Error("Enter an Apify Actor ID (e.g. compass~google-maps-extractor).");

    const candidates = await getOrderedTokenCandidates(0.05);
    const actorInput = {
      query: input.query,
      searchQuery: `${input.query} ${input.location}`.trim(),
      location: input.location,
      maxItems: input.maxResults,
      maxResults: input.maxResults,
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
            scraperId: "apify-custom",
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
        `https://api.apify.com/v2/acts/${encodeURIComponent(actorId)}/runs?token=${encodeURIComponent(token)}&webhooks=${encodeURIComponent(webhooksBase64)}`,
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
          provider: `apify:${actorId} (slot #${index + 1})`,
          mode: "async-webhook",
          tokenIndex: index,
        };
      }

      lastError = `Apify slot #${index + 1} failed (${res.status}): ${await res.text()}`;
      if (res.status !== 402 && res.status !== 403 && res.status !== 401) {
        break;
      }
    }

    throw new Error(lastError);
  },

  normalize(rawItems: unknown[]): LeadRecord[] {
    const now = new Date().toISOString();
    return (rawItems as Record<string, unknown>[]).map((item) => {
      const companyName =
        String(item.companyName || item.company || item.organization || item.title || "").trim() || UNVERIFIED_TAG;
      const fullName = String(
        item.fullName ||
          item.full_name ||
          [item.firstName || item.first_name, item.lastName || item.last_name].filter(Boolean).join(" ") ||
          ""
      ).trim();
      const email = String(item.email || item.workEmail || item.work_email || "").trim();
      const phone = String(item.phone || item.mobileNumber || item.phoneNumber || "").trim();
      const jobPosition = String(item.jobTitle || item.job_title || item.headline || item.position || "").trim();
      const website = String(item.website || item.companyWebsite || item.linkedinUrl || item.url || "").trim();

      return {
        companyName,
        fullName: fullName || UNVERIFIED_TAG,
        jobPosition: jobPosition || UNVERIFIED_TAG,
        email: email || UNVERIFIED_TAG,
        phone: phone || UNVERIFIED_TAG,
        websiteOrSubType: website || UNVERIFIED_TAG,
        verification: {
          fullName: fullName ? "verified" : "unverified",
          jobPosition: jobPosition ? "verified" : "unverified",
          email: email ? "unverified" : "unverified",
          phone: phone ? "verified" : "unverified",
        },
        website,
        source: "apify:custom-actor",
        scrapedAt: now,
      };
    });
  },
};
