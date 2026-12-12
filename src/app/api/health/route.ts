import { NextRequest, NextResponse } from "next/server";
import { verifyTeamPin } from "@/core/auth";
import { getActiveDestination } from "@/registry";
import { inspectTokenPool } from "@/core/apify-pool";

export async function GET(req: NextRequest) {
  if (!verifyTeamPin(req)) {
    return NextResponse.json({ error: "Invalid Team PIN" }, { status: 401 });
  }

  const dest = getActiveDestination();
  const [sheetsCheck, tokenPool] = await Promise.all([
    dest ? dest.ping() : Promise.resolve({ ok: false, detail: "No Google Sheets destination configured in Vercel Env Vars." }),
    inspectTokenPool(),
  ]);

  return NextResponse.json({
    sheets: {
      provider: dest?.label || "None",
      ...sheetsCheck,
    },
    apify: {
      slots: tokenPool.length,
      totalRemainingUsd: Number(tokenPool.reduce((s, t) => s + (t.remainingUsd ?? 0), 0).toFixed(4)),
      healthySlots: tokenPool.filter((t) => t.healthy).length,
      details: tokenPool,
    },
  });
}
