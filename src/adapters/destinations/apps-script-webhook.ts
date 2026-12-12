import { DestinationPlugin } from "@/core/types";
import { formatStrictField, normalizeDomain, UNVERIFIED_TAG } from "@/core/pipeline";

async function postToAppsScript(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const url = (process.env.GOOGLE_APPS_SCRIPT_URL || "").trim();
  if (!url) throw new Error("GOOGLE_APPS_SCRIPT_URL is not set in Vercel Environment Variables.");

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "follow",
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`Apps Script HTTP ${res.status}: ${rawText.slice(0, 180)}`);
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error(
      "Apps Script returned HTML instead of JSON. Fix: in Apps Script click Deploy -> Manage deployments -> Edit -> set 'Who has access: Anyone' and ensure Vercel GOOGLE_APPS_SCRIPT_URL ends with /exec."
    );
  }

  if (data.error) {
    throw new Error(
      `Apps Script error: "${String(data.error)}". Ensure GOOGLE_APPS_SCRIPT_SECRET in Vercel matches SECRET_TOKEN in Code.gs.`
    );
  }
  return data;
}

export const appsScriptDestination: DestinationPlugin = {
  id: "apps-script",
  label: "Google Apps Script Web App",
  enabled: () => Boolean(process.env.GOOGLE_APPS_SCRIPT_URL),

  async ping() {
    try {
      await postToAppsScript({
        secret: process.env.GOOGLE_APPS_SCRIPT_SECRET || "",
        tabName: "Enterprise_1",
        outputMode: "clean-6-col",
        includeGeminiFormulas: false,
        leads: [],
      });
      return { ok: true, detail: "Connected! Google Apps Script accepted secret & returned valid JSON." };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : "Ping failed" };
    }
  },

  async writeLeads({ tabName, leads, outputMode, includeGeminiFormulas }) {
    if (leads.length === 0) {
      return { destination: "apps-script", tabName, writtenCount: 0, skippedDuplicates: 0, skippedSuppressed: 0 };
    }

    const data = await postToAppsScript({
      secret: process.env.GOOGLE_APPS_SCRIPT_SECRET || "",
      tabName,
      outputMode,
      includeGeminiFormulas,
      leads: leads.map((l) => ({
        companyName: l.companyName || UNVERIFIED_TAG,
        fullName: formatStrictField(l.fullName, l.verification.fullName),
        jobPosition: formatStrictField(l.jobPosition, l.verification.jobPosition),
        email: formatStrictField(l.email, l.verification.email),
        phone: formatStrictField(l.phone, l.verification.phone),
        websiteOrSubType: l.websiteOrSubType || l.website || l.category || UNVERIFIED_TAG,
        domain: normalizeDomain(l.website || l.websiteOrSubType),
        address: l.address || "",
        websiteSnippet: (l.websiteSnippet || "").slice(0, 300),
        source: l.source,
      })),
    });

    return {
      destination: "apps-script",
      tabName,
      writtenCount: Number(data.writtenCount || 0),
      skippedDuplicates: Number(data.skippedDuplicates || 0),
      skippedSuppressed: Number(data.skippedSuppressed || 0),
    };
  },
};
