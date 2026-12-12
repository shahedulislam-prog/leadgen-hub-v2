/**
 * ZERO-CLOUD-CONSOLE GOOGLE SHEETS WRITER (6 Clean Columns + Cross-Rep Dedup)
 * 1. Open your master Google Sheet -> Extensions -> Apps Script
 * 2. Paste this file, set SECRET_TOKEN, click Deploy -> New deployment -> Web app
 *    - Execute as: Me | Who has access: Anyone
 * 3. Put URL in GOOGLE_APPS_SCRIPT_URL and secret in GOOGLE_APPS_SCRIPT_SECRET on Vercel.
 */
const SECRET_TOKEN = "change-me-apps-script-secret";

function doPost(e) {
  try {
    const payload = JSON.parse(e.postData.contents);
    if (SECRET_TOKEN && payload.secret !== SECRET_TOKEN) {
      return jsonResponse({ error: "Unauthorized" });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const tabName = payload.tabName || "Enterprise_1";
    let sheet = ss.getSheetByName(tabName) || ss.insertSheet(tabName);
    let master = ss.getSheetByName("Master_Seen_Log") || ss.insertSheet("Master_Seen_Log");

    // 1. Load Do_Not_Contact suppression list
    const suppressed = new Set();
    const dnc = ss.getSheetByName("Do_Not_Contact");
    if (dnc && dnc.getLastRow() > 0) {
      dnc.getRange(1, 1, dnc.getLastRow(), 3).getValues().forEach((row) =>
        row.forEach((cell) => {
          if (cell) suppressed.add(String(cell).toLowerCase().trim());
        })
      );
    }

    // 2. Load global Master_Seen_Log so Enterprise 1 & 2 (and RealEstate 1 & 2) never get duplicates
    const seen = new Set();
    if (master.getLastRow() > 0) {
      master.getRange(1, 1, master.getLastRow(), 1).getValues().forEach((r) => {
        if (r[0]) seen.add(String(r[0]).toLowerCase().trim());
      });
    }

    const clean6 = payload.outputMode !== "extended-gemini";
    const useGemini = Boolean(payload.includeGeminiFormulas) && !clean6;

    if (sheet.getLastRow() === 0) {
      const headers = clean6
        ? ["Company / Org Name", "Full Name", "Job Position", "Email Address", "Phone Number", "Website / Sub-Type"]
        : [
            "Company / Org Name",
            "Full Name",
            "Job Position",
            "Email Address",
            "Phone Number",
            "Website / Sub-Type",
            "Address",
            "Website Snippet",
            "Source",
            "Date",
            ...(useGemini ? ["Gemini: Category", "Gemini: ICP Fit", "Gemini: First Line"] : []),
          ];
      sheet.appendRow(headers);
    }

    const today = Utilities.formatDate(new Date(), "GMT", "yyyy-MM-dd");
    const rowsToWrite = [];
    const newMasterRows = [];
    let skippedDuplicates = 0;
    let skippedSuppressed = 0;
    let nextRow = sheet.getLastRow() + 1;

    (payload.leads || []).forEach((l) => {
      const domain = String(l.domain || "").toLowerCase().trim();
      const em = String(l.email || "").split(" ")[0].toLowerCase().trim();
      const ph = String(l.phone || "").replace(/\D/g, "");
      const comp = String(l.companyName || "").toLowerCase().trim();

      if ((em && suppressed.has(em)) || (domain && suppressed.has(domain))) {
        skippedSuppressed++;
        return;
      }

      const key = domain ? "d:" + domain : em && em !== "[unverified]" ? "e:" + em : ph ? "p:" + ph : "c:" + comp;
      if (seen.has(key)) {
        skippedDuplicates++;
        return;
      }
      seen.add(key);
      newMasterRows.push([key, tabName, today]);

      const base6 = [l.companyName, l.fullName, l.jobPosition, l.email, l.phone, l.websiteOrSubType];
      if (clean6) {
        rowsToWrite.push(base6);
      } else {
        const ext = [...base6, l.address || "", l.websiteSnippet || "", l.source || "", today];
        if (useGemini) {
          ext.push(
            `=AI("Classify this organization into a crisp 2-word industry or service type.", A${nextRow}:H${nextRow})`,
            `=AI("Rate 1-5 for B2B outreach fit with a 5-word reason.", A${nextRow}:H${nextRow})`,
            `=AI("Write one short, natural cold outreach opener referencing their business. Max 18 words.", A${nextRow}:H${nextRow})`
          );
        }
        rowsToWrite.push(ext);
      }
      nextRow++;
    });

    if (rowsToWrite.length > 0) {
      sheet.getRange(sheet.getLastRow() + 1, 1, rowsToWrite.length, rowsToWrite[0].length).setValues(rowsToWrite);
    }
    if (newMasterRows.length > 0) {
      master.getRange(master.getLastRow() + 1, 1, newMasterRows.length, 3).setValues(newMasterRows);
    }

    return jsonResponse({
      ok: true,
      writtenCount: rowsToWrite.length,
      skippedDuplicates,
      skippedSuppressed,
    });
  } catch (err) {
    return jsonResponse({ error: String(err) });
  }
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
