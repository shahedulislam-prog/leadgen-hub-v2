import { NextRequest, NextResponse } from "next/server";
import { DESTINATIONS, ENRICHERS, SCRAPERS } from "@/registry";
import { TEAM_PROFILES } from "@/core/team-config";
import { verifyTeamPin } from "@/core/auth";
import { inspectTokenPool } from "@/core/apify-pool";

export async function GET(req: NextRequest) {
  if (!verifyTeamPin(req)) {
    return NextResponse.json({ error: "Invalid Team PIN" }, { status: 401 });
  }

  const tokenPool = await inspectTokenPool();

  return NextResponse.json({
    scrapers: SCRAPERS.map((s) => ({
      id: s.id,
      label: s.label,
      description: s.description,
      mode: s.mode,
      costNote: s.costNote,
      supportsCustomActor: Boolean(s.supportsCustomActor),
      recommendedFor: s.recommendedFor || [],
      enabled: s.enabled(),
    })),
    enrichers: ENRICHERS.map((e) => ({
      id: e.id,
      label: e.label,
      description: e.description,
      costNote: e.costNote,
      defaultSelected: Boolean(e.defaultSelected),
      enabled: e.enabled(),
    })),
    destinations: DESTINATIONS.map((d) => ({
      id: d.id,
      label: d.label,
      enabled: d.enabled(),
    })),
    teamProfiles: TEAM_PROFILES,
    tokenPool,
  });
}
