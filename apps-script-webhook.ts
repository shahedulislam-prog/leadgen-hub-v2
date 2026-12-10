import { DestinationPlugin } from "@/core/types";
import { formatStrictField, normalizeDomain, UNVERIFIED_TAG } from "@/core/pipeline";

export const appsScriptDestination: DestinationPlugin = {
  id: "apps-script",
  label: "Google Apps Script Web App (Zero Cloud Console)",
  enabled: () => Boolean(process.env.GOOGLE_APPS_SCRIPT_URL),

  async writeLeads({ tabName, leads, outputMode, includeGeminiFormulas }) {
    const res = await fetch(process.env.GOOGLE_APPS_SCRIPT_URL!, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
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
      }),
    });

    if (!res.ok) throw new Error(`Apps Script webhook failed (${res.status}): ${await res.text()}`);
    const data = await res.json();
    return {
      destination: "apps-script",
      tabName,
      writtenCount: Number(data.writtenCount || 0),
      skippedDuplicates: Number(data.skippedDuplicates || 0),
      skippedSuppressed: Number(data.skippedSuppressed || 0),
    };
  },
};
