import { NextRequest, NextResponse } from "next/server";
import { verifyTeamPin } from "@/core/auth";
import { getTokenByIndex } from "@/core/apify-pool";

export async function GET(req: NextRequest) {
  if (!verifyTeamPin(req)) {
    return NextResponse.json({ error: "Invalid Team PIN" }, { status: 401 });
  }

  const runId = req.nextUrl.searchParams.get("runId");
  const tokenIndex = Number(req.nextUrl.searchParams.get("t") || "0");
  const token = getTokenByIndex(tokenIndex);

  if (!runId || !token) {
    return NextResponse.json({ error: "Missing runId or Apify token" }, { status: 400 });
  }

  const res = await fetch(
    `https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}?token=${encodeURIComponent(token)}`,
    { cache: "no-store" }
  );
  if (!res.ok) return NextResponse.json({ error: "Failed to check Apify status" }, { status: res.status });

  const data = await res.json();
  return NextResponse.json({
    runId,
    status: data?.data?.status || "UNKNOWN",
    datasetId: data?.data?.defaultDatasetId || "",
    usageTotalUsd: data?.data?.usageTotalUsd ?? null,
    statusMessage: data?.data?.statusMessage || "",
  });
}
