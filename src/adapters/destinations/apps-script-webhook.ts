import { DestinationPlugin } from "@/core/types";
import { cleanWebsiteUrl, formatStrictField, normalizeDomain, UNVERIFIED_TAG } from "@/core/pipeline";

function cleanEnv(val?: string): string {
  return String(val || "")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
}

function maskUrlTail(url: string): string {
  const clean = url.replace(/\/exec.*$/i, "");
  return clean.length > 10 ? `...${clean.slice(-10)}/exec` : url;
}

async function postToAppsScript(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const url = cleanEnv(process.env.GOOGLE_APPS_SCRIPT_URL);
  if (!url) throw new Error("GOOGLE_APPS_SCRIPT_URL is not set in Vercel Environment Variables.");

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "follow",
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`Apps Script HTTP ${res.status} (${maskUrlTail(url)}): ${rawText.slice(0, 180)}`);
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error(
      `Apps Script (${maskUrlTail(url)}) returned HTML instead of JSON. Re-deploy with 'Who has access: Anyone' and confirm GOOGLE_APPS_SCRIPT_URL ends with /exec.`
    );
  }

  if (data.error) {
    throw new Error(`Apps Script (${maskUrlTail(url)}) rejected request: ${String(data.error)}`);
  }
  return data;
}

export const appsScriptDestination: DestinationPlugin = {
  id: "apps-script",
  label: "Google Apps Script Web App",
  enabled: () => Boolean(cleanEnv(process.env.GOOGLE_APPS_SCRIPT_URL)),

  async ping() {
    try {
      const secret = cleanEnv(process.env.GOOGLE_APPS_SCRIPT_SECRET);
      const data = await postToAppsScript({
        secret,
        tabName: "Enterprise_1",
        outputMode: "clean-6-col",
        includeGeminiFormulas: false,
        leads: [],
      });
      const ver = data.version ? ` (${String(data.version)})` : "";
      return { ok: true, detail: `Connected${ver}! Apps Script accepted secret & returned valid JSON.` };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : "Ping failed" };
    }
  },

  async writeLeads({ tabName, leads, outputMode, includeGeminiFormulas }) {
    if (leads.length === 0) {
      return { destination: "apps-script", tabName, writtenCount: 0, skippedDuplicates: 0, skippedSuppressed: 0 };
    }

    const secret = cleanEnv(process.env.GOOGLE_APPS_SCRIPT_SECRET);
    const data = await postToAppsScript({
      secret,
      tabName,
      outputMode,
      includeGeminiFormulas,
      leads: leads.map((l) => {
        const cleanSite = cleanWebsiteUrl(l.website || l.websiteOrSubType);
        const displaySite = cleanSite || l.websiteOrSubType || l.category || UNVERIFIED_TAG;
        return {
          companyName: l.companyName || UNVERIFIED_TAG,
          fullName: formatStrictField(l.fullName, l.verification.fullName),
          jobPosition: formatStrictField(l.jobPosition, l.verification.jobPosition),
          email: formatStrictField(l.email, l.verification.email),
          phone: formatStrictField(l.phone, l.verification.phone),
          websiteOrSubType: displaySite,
          domain: normalizeDomain(cleanSite || l.websiteOrSubType),
          address: l.address || "",
          websiteSnippet: (l.websiteSnippet || "").slice(0, 300),
          source: l.source,
        };
      }),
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
