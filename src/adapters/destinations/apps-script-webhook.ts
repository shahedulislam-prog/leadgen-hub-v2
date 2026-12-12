import { DestinationPlugin } from "@/core/types";
import { formatStrictField, normalizeDomain, UNVERIFIED_TAG } from "@/core/pipeline";

export const appsScriptDestination: DestinationPlugin = {
  id: "apps-script",
  label: "Google Apps Script Web App (Zero Cloud Console)",
  enabled: () => Boolean(process.env.GOOGLE_APPS_SCRIPT_URL),

  async writeLeads({ tabName, leads, outputMode, includeGeminiFormulas }) {
    if (leads.length === 0) {
      return {
        destination: "apps-script",
        tabName,
        writtenCount: 0,
        skippedDuplicates: 0,
        skippedSuppressed: 0,
      };
    }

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

    const rawText = await res.text();
    if (!res.ok) throw new Error(`Apps Script HTTP ${res.status}: ${rawText.slice(0, 200)}`);

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(rawText);
    } catch {
      throw new Error(
        "Apps Script returned HTML instead of JSON. Re-deploy your Apps Script Web App with 'Who has access: Anyone' and verify GOOGLE_APPS_SCRIPT_URL ends with /exec."
      );
    }

    if (data.error) {
      throw new Error(`Apps Script rejected write: ${String(data.error)} (check GOOGLE_APPS_SCRIPT_SECRET matches SECRET_TOKEN in Code.gs)`);
    }

    return {
      destination: "apps-script",
      tabName,
      writtenCount: Number(data.writtenCount || 0),
      skippedDuplicates: Number(data.skippedDuplicates || 0),
      skippedSuppressed: Number(data.skippedSuppressed || 0),
    };
  },
};
