import { google } from "googleapis";
import { DestinationPlugin, LeadRecord, OutputMode } from "@/core/types";
import { formatStrictField, normalizeDomain, UNVERIFIED_TAG } from "@/core/pipeline";

function getSheetsClient() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL!;
  const key = process.env.GOOGLE_PRIVATE_KEY!.replace(/\\n/g, "\n");
  const auth = new google.auth.JWT({
    email,
    key,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  return google.sheets({ version: "v4", auth });
}

function getHeaders(outputMode: OutputMode, includeGeminiFormulas: boolean): string[] {
  const clean6 = [
    "Company / Org Name",
    "Full Name",
    "Job Position",
    "Email Address",
    "Phone Number",
    "Website / Sub-Type",
  ];
  if (outputMode === "clean-6-col") return clean6;

  const ext = [...clean6, "Address", "Website Snippet", "Source", "Date"];
  if (includeGeminiFormulas) {
    ext.push("Gemini: Category", "Gemini: ICP Fit", "Gemini: First Line");
  }
  return ext;
}

function buildRows(leads: LeadRecord[], outputMode: OutputMode, includeGeminiFormulas: boolean, startRow: number): string[][] {
  const today = new Date().toISOString().slice(0, 10);
  return leads.map((lead, idx) => {
    const r = startRow + idx;
    const base6 = [
      lead.companyName || UNVERIFIED_TAG,
      formatStrictField(lead.fullName, lead.verification.fullName),
      formatStrictField(lead.jobPosition, lead.verification.jobPosition),
      formatStrictField(lead.email, lead.verification.email),
      formatStrictField(lead.phone, lead.verification.phone),
      lead.websiteOrSubType || lead.website || lead.category || UNVERIFIED_TAG,
    ];

    if (outputMode === "clean-6-col") return base6;

    const ext = [
      ...base6,
      lead.address || "",
      (lead.websiteSnippet || "").slice(0, 300),
      lead.source,
      today,
    ];

    if (includeGeminiFormulas) {
      ext.push(
        `=AI("Classify this organization into a crisp 2-word industry or service type.", A${r}:H${r})`,
        `=AI("Rate 1-5 for B2B outreach fit with a 5-word reason.", A${r}:H${r})`,
        `=AI("Write one short, natural cold outreach opener referencing their business. Max 18 words.", A${r}:H${r})`
      );
    }
    return ext;
  });
}

export const googleSheetsApiDestination: DestinationPlugin = {
  id: "google-sheets-api",
  label: "Google Sheets API (Service Account)",
  enabled: () =>
    Boolean(
      process.env.GOOGLE_SHEET_ID &&
        process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
        process.env.GOOGLE_PRIVATE_KEY
    ),

  async writeLeads({ tabName, leads, outputMode, includeGeminiFormulas }) {
    const sheets = getSheetsClient();
    const spreadsheetId = process.env.GOOGLE_SHEET_ID!;

    // 1. Ensure target tab & Master_Seen_Log exist
    const meta = await sheets.spreadsheets.get({ spreadsheetId });
    const existingTabs = (meta.data.sheets || []).map((s) => s.properties?.title || "");

    const toCreate: string[] = [];
    if (!existingTabs.includes(tabName)) toCreate.push(tabName);
    if (!existingTabs.includes("Master_Seen_Log")) toCreate.push("Master_Seen_Log");

    if (toCreate.length > 0) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: toCreate.map((title) => ({ addSheet: { properties: { title } } })),
        },
      });
    }

    // 2. Load Do_Not_Contact suppression tab if present
    const suppressed = new Set<string>();
    if (existingTabs.includes("Do_Not_Contact")) {
      const dnc = await sheets.spreadsheets.values.get({ spreadsheetId, range: "'Do_Not_Contact'!A:C" });
      for (const row of dnc.data.values || []) {
        for (const cell of row) {
          if (cell) suppressed.add(String(cell).toLowerCase().trim());
        }
      }
    }

    // 3. Load Master_Seen_Log for cross-rep deduplication (so Enterprise 1 & 2 / RealEstate 1 & 2 never collide!)
    const seenKeys = new Set<string>();
    const masterRes = await sheets.spreadsheets.values.get({ spreadsheetId, range: "'Master_Seen_Log'!A:C" });
    for (const row of masterRes.data.values || []) {
      const k = String(row[0] || "").trim().toLowerCase();
      if (k) seenKeys.add(k);
    }

    // 4. Filter suppressed & cross-rep duplicates
    let skippedDuplicates = 0;
    let skippedSuppressed = 0;
    const freshLeads: LeadRecord[] = [];
    const newMasterRows: string[][] = [];
    const today = new Date().toISOString().slice(0, 10);

    for (const lead of leads) {
      const domain = normalizeDomain(lead.website || lead.websiteOrSubType);
      const email = (lead.email || "").toLowerCase().trim();
      const phone = (lead.phone || "").replace(/\D/g, "");
      const comp = (lead.companyName || "").toLowerCase().trim();

      if ((email && suppressed.has(email)) || (domain && suppressed.has(domain))) {
        skippedSuppressed++;
        continue;
      }

      const key = domain ? `d:${domain}` : email && email !== UNVERIFIED_TAG.toLowerCase() ? `e:${email}` : phone ? `p:${phone}` : `c:${comp}`;
      if (seenKeys.has(key)) {
        skippedDuplicates++;
        continue;
      }

      seenKeys.add(key);
      freshLeads.push(lead);
      newMasterRows.push([key, tabName, today]);
    }

    // 5. Append to target rep tab
    const existingTabRes = await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${tabName}'!A:A` });
    const existingRowCount = (existingTabRes.data.values || []).length;
    const rowsToAppend: string[][] = [];
    let startRow = existingRowCount + 1;

    if (existingRowCount === 0) {
      rowsToAppend.push(getHeaders(outputMode, includeGeminiFormulas));
      startRow = 2;
    }
    rowsToAppend.push(...buildRows(freshLeads, outputMode, includeGeminiFormulas, startRow));

    if (rowsToAppend.length > 0) {
      await sheets.spreadsheets.values.append({
        spreadsheetId,
        range: `'${tabName}'!A1`,
        valueInputOption: "USER_ENTERED",
        requestBody: { values: rowsToAppend },
      });
    }

    // 6. Log keys to Master_Seen_Log
    if (newMasterRows.length > 0) {
      await sheets.spreadsheets.values.append({
        spreadsheetId,
        range: "'Master_Seen_Log'!A1",
        valueInputOption: "RAW",
        requestBody: { values: newMasterRows },
      });
    }

    return {
      destination: "google-sheets-api",
      tabName,
      writtenCount: freshLeads.length,
      skippedDuplicates,
      skippedSuppressed,
    };
  },
};
