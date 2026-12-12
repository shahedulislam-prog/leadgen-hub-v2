export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { verifyTeamPin } from "@/core/auth";
import { getActiveDestination, getEnabledEnrichers, getScraperById } from "@/registry";
import { runEnrichmentPipeline } from "@/core/pipeline";
import { OutputMode } from "@/core/types";

interface StartJobBody {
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
    const body = (await req.json()) as StartJobBody;
    const scraper = getScraperById(body.scraperId);

    if (!scraper || !scraper.enabled()) {
      return NextResponse.json({ error: `Scraper "${body.scraperId}" is not enabled.` }, { status: 400 });
    }

    const destination = getActiveDestination();
    if (!destination) {
      return NextResponse.json(
        { error: "No Google Sheets destination configured. Set GOOGLE_APPS_SCRIPT_URL or GOOGLE_SHEET_ID." },
        { status: 400 }
      );
    }

    const safeMax = Math.max(1, Math.min(Number(body.maxResults) || 50, 100));
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, "");
    const webhookSecret = process.env.APIFY_WEBHOOK_SECRET || "dev-secret";
    const outputMode: OutputMode = body.outputMode || "clean-6-col";
    const enricherIds = Array.isArray(body.enricherIds) ? body.enricherIds : [];

    const started = await scraper.startJob({
      query: body.query.trim(),
      location: (body.location || "").trim(),
      maxResults: safeMax,
      targetTab: body.targetTab.trim(),
      enricherIds,
      outputMode,
      includeGeminiFormulas: Boolean(body.includeGeminiFormulas),
      customActorId: body.customActorId,
      webhookBaseUrl: `${appUrl}/api/webhooks/apify`,
      webhookSecret,
    });

    if (started.mode === "sync" && started.immediateLeads) {
      const enrichers = getEnabledEnrichers(enricherIds);
      const processed = await runEnrichmentPipeline({
        rawLeads: started.immediateLeads,
        enrichers,
        maxResults: safeMax,
      });

      const writeRes = await destination.writeLeads({
        tabName: body.targetTab.trim(),
        leads: processed,
        outputMode,
        includeGeminiFormulas: Boolean(body.includeGeminiFormulas),
      });

      return NextResponse.json({
        status: "completed",
        jobId: started.jobId,
        provider: started.provider,
        result: writeRes,
      });
    }

    return NextResponse.json({
      status: "running",
      jobId: started.jobId,
      provider: started.provider,
      tokenIndex: started.tokenIndex ?? 0,
      targetTab: body.targetTab.trim(),
      message: `Search dispatched via ${started.provider}. Leads will enrich, dedupe across all 5 reps, and write to "${body.targetTab.trim()}".`,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to start search" },
      { status: 500 }
    );
  }
}
