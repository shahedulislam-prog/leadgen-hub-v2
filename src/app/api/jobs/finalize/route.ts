export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { verifyTeamPin } from "@/core/auth";
import { getActiveDestination, getEnabledEnrichers, getScraperById } from "@/registry";
import { formatStrictField, runEnrichmentPipeline } from "@/core/pipeline";
import { getTokenByIndex } from "@/core/apify-pool";
import { fetchGosomJobResults } from "@/adapters/scrapers/gosom-remote";
import { OutputMode } from "@/core/types";

interface FinalizeBody {
  scraperId: string;
  datasetId: string;
  tokenIndex: number;
  targetTab: string;
  enricherIds?: string[];
  outputMode?: OutputMode;
  includeGeminiFormulas?: boolean;
  maxResults?: number;
}

export async function POST(req: NextRequest) {
  if (!verifyTeamPin(req)) {
    return NextResponse.json({ error: "Invalid Team PIN" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as FinalizeBody;
    const scraper = getScraperById(body.scraperId);

    if (!scraper || !body.datasetId) {
      return NextResponse.json({ error: "Missing scraperId or datasetId" }, { status: 400 });
    }

    let rawItems: unknown[] = [];

    if (body.scraperId === "gosom-remote") {
      rawItems = await fetchGosomJobResults(body.datasetId);
    } else {
      const token = getTokenByIndex(Number(body.tokenIndex || 0));
      if (!token) {
        return NextResponse.json({ error: "Missing Apify token" }, { status: 400 });
      }
      const dsRes = await fetch(
        `https://api.apify.com/v2/datasets/${encodeURIComponent(body.datasetId)}/items?token=${encodeURIComponent(token)}&clean=true`,
        { cache: "no-store" }
      );
      if (!dsRes.ok) {
        throw new Error(`Could not download Apify dataset (${dsRes.status})`);
      }
      rawItems = (await dsRes.json()) as unknown[];
    }

    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      return NextResponse.json({
        ok: true,
        rawCount: 0,
        leads: [],
        writeResult: { destination: "none", tabName: body.targetTab, writtenCount: 0, skippedDuplicates: 0, skippedSuppressed: 0 },
        sheetError: "Scraper returned 0 listings for this search term & location. Try a broader category or major city.",
      });
    }

    const normalized = scraper.normalize(rawItems);
    const enrichers = getEnabledEnrichers(body.enricherIds || []);
    const processed = await runEnrichmentPipeline({
      rawLeads: normalized,
      enrichers,
      maxResults: Math.max(1, Math.min(Number(body.maxResults) || 50, 100)),
      timeBudgetMs: 22_000,
    });

    const destination = getActiveDestination();
    let writeResult = null;
    let sheetError: string | null = null;

    if (!destination) {
      sheetError = "No Google Sheets destination configured in Vercel Env Vars.";
    } else {
      try {
        writeResult = await destination.writeLeads({
          tabName: body.targetTab.trim(),
          leads: processed,
          outputMode: body.outputMode || "clean-6-col",
          includeGeminiFormulas: Boolean(body.includeGeminiFormulas),
        });
      } catch (err) {
        sheetError = err instanceof Error ? err.message : "Failed writing to Google Sheets";
      }
    }

    return NextResponse.json({
      ok: true,
      rawCount: rawItems.length,
      leads: processed.map((l) => ({
        companyName: l.companyName,
        fullName: formatStrictField(l.fullName, l.verification.fullName),
        jobPosition: formatStrictField(l.jobPosition, l.verification.jobPosition),
        email: formatStrictField(l.email, l.verification.email),
        phone: formatStrictField(l.phone, l.verification.phone),
        websiteOrSubType: l.websiteOrSubType,
      })),
      writeResult,
      sheetError,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Finalize failed" },
      { status: 500 }
    );
  }
}
