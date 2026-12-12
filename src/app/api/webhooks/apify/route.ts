export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { getActiveDestination, getEnabledEnrichers, getScraperById } from "@/registry";
import { runEnrichmentPipeline } from "@/core/pipeline";
import { getTokenByIndex } from "@/core/apify-pool";
import { OutputMode } from "@/core/types";

interface ApifyWebhookPayload {
  scraperId: string;
  targetTab: string;
  enricherIds?: string[];
  outputMode?: OutputMode;
  maxResults?: number;
  datasetId: string;
  runId?: string;
}

export async function POST(req: NextRequest) {
  const expectedSecret = process.env.APIFY_WEBHOOK_SECRET || "dev-secret";
  if ((req.headers.get("x-webhook-secret") || "") !== expectedSecret) {
    return NextResponse.json({ error: "Unauthorized webhook" }, { status: 401 });
  }

  try {
    const payload = (await req.json()) as ApifyWebhookPayload;
    const tokenIndex = Number(req.nextUrl.searchParams.get("t") || "0");
    const includeGeminiFormulas = req.nextUrl.searchParams.get("gemini") === "1";
    const token = getTokenByIndex(tokenIndex);

    const scraper = getScraperById(payload.scraperId);
    const destination = getActiveDestination();

    if (!token || !scraper || !destination) {
      return NextResponse.json({ error: "Missing token, scraper, or destination" }, { status: 400 });
    }

    const datasetRes = await fetch(
      `https://api.apify.com/v2/datasets/${encodeURIComponent(payload.datasetId)}/items?token=${encodeURIComponent(token)}&clean=true`
    );
    if (!datasetRes.ok) throw new Error(`Dataset download failed (${datasetRes.status})`);

    const rawItems = (await datasetRes.json()) as unknown[];
    const normalized = scraper.normalize(rawItems);
    const enrichers = getEnabledEnrichers(payload.enricherIds || []);

    const finalLeads = await runEnrichmentPipeline({
      rawLeads: normalized,
      enrichers,
      maxResults: Number(payload.maxResults) || 50,
    });

    const writeRes = await destination.writeLeads({
      tabName: payload.targetTab,
      leads: finalLeads,
      outputMode: payload.outputMode || "clean-6-col",
      includeGeminiFormulas,
    });

    return NextResponse.json({ ok: true, runId: payload.runId, scrapedRaw: rawItems.length, ...writeRes });
  } catch (err) {
    console.error("[Webhook Apify] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Webhook failed" },
      { status: 500 }
    );
  }
}
