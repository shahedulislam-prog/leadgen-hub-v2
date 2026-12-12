export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { verifyTeamPin } from "@/core/auth";
import { getActiveDestination, getEnabledEnrichers, getScraperById } from "@/registry";
import { formatStrictField, runEnrichmentPipeline } from "@/core/pipeline";
import { OutputMode } from "@/core/types";

interface StartBody {
  scraperId: string;
  query: string;
  location: string;
  maxResults: number;
  targetTab: string;
  enricherIds?: string[];
  outputMode?: OutputMode;
  includeGeminiFormulas?: boolean;
  customActorId?: string;
}

export async function POST(req: NextRequest) {
  if (!verifyTeamPin(req)) {
    return NextResponse.json({ error: "Invalid Team PIN" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as StartBody;
    const scraper = getScraperById(body.scraperId);

    if (!scraper || !scraper.enabled()) {
      return NextResponse.json({ error: `Scraper "${body.scraperId}" is not enabled.` }, { status: 400 });
    }

    const safeMax = Math.max(1, Math.min(Number(body.maxResults) || 50, 100));
    const started = await scraper.startJob({
      query: body.query.trim(),
      location: (body.location || "").trim(),
      maxResults: safeMax,
      customActorId: body.customActorId,
    });

    // Sync scrapers (ProPublica, gosom): enrich, write to Sheets, and return leads immediately
    if (started.mode === "sync" && started.immediateLeads) {
      const enrichers = getEnabledEnrichers(body.enricherIds || []);
      const processed = await runEnrichmentPipeline({
        rawLeads: started.immediateLeads,
        enrichers,
        maxResults: safeMax,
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
        status: "completed",
        jobId: started.jobId,
        provider: started.provider,
        rawCount: started.immediateLeads.length,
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
    }

    // Async Apify scrapers: return runId & datasetId so browser polls & calls /api/jobs/finalize
    return NextResponse.json({
      status: "running",
      jobId: started.jobId,
      datasetId: started.datasetId || "",
      provider: started.provider,
      tokenIndex: started.tokenIndex ?? 0,
      targetTab: body.targetTab.trim(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to start search" },
      { status: 500 }
    );
  }
}
