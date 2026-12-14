// 1. Keep this exact password matched with GOOGLE_APPS_SCRIPT_SECRET in Vercel.
const SECRET_TOKEN = "Upskill@123";
const SCRIPT_VERSION = "v3.1";

function normalizeSecret_(val) {
  return String(val || "")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
}

function doGet() {
  return jsonResponse({
    ok: true,
    version: SCRIPT_VERSION,
    message: "LeadGen Hub Apps Script Web App is live. Send POST requests from Vercel.",
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ error: "Empty POST body" });
    }

    const payload = JSON.parse(e.postData.contents);
    const expected = normalizeSecret_(SECRET_TOKEN);
    const received = normalizeSecret_(payload.secret);

    if (expected && received !== expected) {
      return jsonResponse({
        error:
          "Unauthorized (" +
          SCRIPT_VERSION +
          ") — Apps Script expects " +
          expected.length +
          ' chars (starts "' +
          expected.charAt(0) +
          '"), Vercel sent ' +
          received.length +
          ' chars (starts "' +
          (received.charAt(0) || "empty") +
          '")',
      });
    }

    const leads = Array.isArray(payload.leads) ? payload.leads : [];
    if (leads.length === 0) {
      return jsonResponse({
        ok: true,
        version: SCRIPT_VERSION,
        writtenCount: 0,
        skippedDuplicates: 0,
        skippedSuppressed: 0,
      });
    }

    lock.waitLock(15000);

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const tabName = payload.tabName || "Enterprise_1";
    let sheet = ss.getSheetByName(tabName) || ss.insertSheet(tabName);
    let master = ss.getSheetByName("Master_Seen_Log") || ss.insertSheet("Master_Seen_Log");

    const suppressed = new Set();
    const dnc = ss.getSheetByName("Do_Not_Contact");
    if (dnc && dnc.getLastRow() > 0) {
      dnc
        .getRange(1, 1, dnc.getLastRow(), 3)
        .getValues()
        .forEach((row) =>
          row.forEach((cell) => {
            if (cell) suppressed.add(String(cell).toLowerCase().trim());
          })
        );
    }

    const seen = new Set();
    if (master.getLastRow() > 0) {
      master
        .getRange(1, 1, master.getLastRow(), 1)
        .getValues()
        .forEach((r) => {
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

    leads.forEach((l) => {
      const domain = String(l.domain || "").toLowerCase().trim();
      const em = String(l.email || "").split(" ")[0].toLowerCase().trim();
      const ph = String(l.phone || "").replace(/\D/g, "");
      const comp = String(l.companyName || "").toLowerCase().trim();

      if ((em && suppressed.has(em)) || (domain && suppressed.has(domain))) {
        skippedSuppressed++;
        return;
      }

      const key = domain
        ? "d:" + domain
        : em && em !== "[unverified]"
        ? "e:" + em
        : ph
        ? "p:" + ph
        : "c:" + comp;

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
      version: SCRIPT_VERSION,
      writtenCount: rowsToWrite.length,
      skippedDuplicates,
      skippedSuppressed,
    });
  } catch (err) {
    return jsonResponse({ error: String(err) });
  } finally {
    try {
      lock.releaseLock();
    } catch (_) {}
  }
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function setupAllMasterTabs() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const repTabs = [
    "Enterprise_1",
    "Enterprise_2",
    "RealEstate_1",
    "RealEstate_2",
    "Nonprofit_EdTech",
  ];
  const repHeaders = [
    "Company / Org Name",
    "Full Name",
    "Job Position",
    "Email Address",
    "Phone Number",
    "Website / Sub-Type",
  ];

  repTabs.forEach((name) => {
    let sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) sh.appendRow(repHeaders);
    sh.getRange(1, 1, 1, 6).setFontWeight("bold").setBackground("#1e3a8a").setFontColor("#ffffff");
    sh.setFrozenRows(1);
  });

  let master = ss.getSheetByName("Master_Seen_Log") || ss.insertSheet("Master_Seen_Log");
  if (master.getLastRow() === 0) master.appendRow(["Dedup Key", "Assigned Tab", "Date Added"]);
  master.getRange(1, 1, 1, 3).setFontWeight("bold").setBackground("#334155").setFontColor("#ffffff");
  master.setFrozenRows(1);

  let dnc = ss.getSheetByName("Do_Not_Contact") || ss.insertSheet("Do_Not_Contact");
  if (dnc.getLastRow() === 0) dnc.appendRow(["Email or Domain", "Reason", "Date Opted Out"]);
  dnc.getRange(1, 1, 1, 3).setFontWeight("bold").setBackground("#991b1b").setFontColor("#ffffff");
  dnc.setFrozenRows(1);

  let crm = ss.getSheetByName("Booked_Calls_CRM_Export") || ss.insertSheet("Booked_Calls_CRM_Export");
  if (crm.getLastRow() === 0) crm.appendRow([...repHeaders, "Rep", "Call Booked Date", "CRM Synced"]);
  crm.getRange(1, 1, 1, 9).setFontWeight("bold").setBackground("#065f46").setFontColor("#ffffff");
  crm.setFrozenRows(1);

  ["Sheet1", "LeadGen Hub v2 — Master Lead Pipeline"].forEach((oldName) => {
    const sh = ss.getSheetByName(oldName);
    if (sh && ss.getSheets().length > 1 && sh.getLastRow() <= 1) {
      ss.deleteSheet(sh);
    }
  });
}
