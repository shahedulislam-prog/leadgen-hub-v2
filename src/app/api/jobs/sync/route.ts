export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { verifyTeamPin } from "@/core/auth";
import { getActiveDestination } from "@/registry";
import { LeadRecord, OutputMode } from "@/core/types";

interface SyncBody {
  targetTab: string;
  outputMode?: OutputMode;
  includeGeminiFormulas?: boolean;
  leads: Array<{
    companyName: string;
    fullName: string;
    jobPosition: string;
    email: string;
    phone: string;
    websiteOrSubType: string;
  }>;
}

export async function POST(req: NextRequest) {
  if (!verifyTeamPin(req)) {
    return NextResponse.json({ error: "Invalid Team PIN" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as SyncBody;
    const destination = getActiveDestination();
    if (!destination) {
      return NextResponse.json({ error: "No Google Sheets destination configured." }, { status: 400 });
    }

    const now = new Date().toISOString();
    const records: LeadRecord[] = (body.leads || []).map((l) => ({
      companyName: l.companyName,
      fullName: l.fullName,
      jobPosition: l.jobPosition,
      email: l.email,
      phone: l.phone,
      websiteOrSubType: l.websiteOrSubType,
      website: /^https?:\/\//i.test(l.websiteOrSubType) ? l.websiteOrSubType : "",
      verification: { fullName: "verified", jobPosition: "verified", email: "verified", phone: "verified" },
      source: "manual-retry-sync",
      scrapedAt: now,
    }));

    const writeResult = await destination.writeLeads({
      tabName: body.targetTab.trim(),
      leads: records,
      outputMode: body.outputMode || "clean-6-col",
      includeGeminiFormulas: Boolean(body.includeGeminiFormulas),
    });

    return NextResponse.json({ ok: true, writeResult });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Sync failed" }, { status: 500 });
  }
}
