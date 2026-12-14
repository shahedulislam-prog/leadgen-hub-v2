import { LeadRecord, ScraperPlugin } from "@/core/types";
import { cleanWebsiteUrl, UNVERIFIED_TAG } from "@/core/pipeline";

function cleanEnv(val?: string): string {
  return String(val || "")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
}

function getGosomConfig() {
  const baseUrl = cleanEnv(process.env.GOSOM_API_URL).replace(/\/+$/, "");
  const token = cleanEnv(process.env.GOSOM_API_TOKEN);
  const mode = cleanEnv(process.env.GOSOM_API_MODE).toLowerCase(); // optional: "saas" | "web"
  return { baseUrl, token, mode };
}

function buildGosomHeaders(token: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) {
    // Supports Private Hugging Face Spaces (Bearer hf_...) AND gosom SaaS Edition (X-API-Key)
    headers["Authorization"] = `Bearer ${token}`;
    headers["X-API-Key"] = token;
  }
  return headers;
}

function parseCsvToObjects(csvText: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      // skip CR
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.replace(/^\uFEFF/, "").trim().toLowerCase());
  const out: Record<string, string>[] = [];

  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    if (cols.every((c) => !c.trim())) continue;
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = (cols[idx] || "").trim();
    });
    out.push(obj);
  }
  return out;
}

export async function getGosomJobStatus(jobId: string): Promise<{
  status: "RUNNING" | "SUCCEEDED" | "FAILED";
  rawStatus: string;
}> {
  const { baseUrl, token } = getGosomConfig();
  if (!baseUrl) throw new Error("GOSOM_API_URL is not configured in Vercel.");

  const res = await fetch(`${baseUrl}/api/v1/jobs/${encodeURIComponent(jobId)}`, {
    headers: buildGosomHeaders(token),
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`gosom status check failed (${res.status}): ${(await res.text()).slice(0, 160)}`);
  }

  const data = (await res.json()) as Record<string, unknown>;
  const raw = String(data.Status ?? data.status ?? "working").toLowerCase();

  if (raw === "ok" || raw === "completed" || raw === "done" || raw === "succeeded") {
    return { status: "SUCCEEDED", rawStatus: raw };
  }
  if (raw === "failed" || raw === "error" || raw === "cancelled" || raw === "discarded") {
    return { status: "FAILED", rawStatus: raw };
  }
  return { status: "RUNNING", rawStatus: raw };
}

export async function fetchGosomJobResults(jobId: string): Promise<unknown[]> {
  const { baseUrl, token } = getGosomConfig();
  if (!baseUrl) throw new Error("GOSOM_API_URL is not configured in Vercel.");

  const headers = buildGosomHeaders(token);

  // 1. Standard Docker -web mode CSV download
  const dlRes = await fetch(`${baseUrl}/api/v1/jobs/${encodeURIComponent(jobId)}/download`, {
    headers,
    cache: "no-store",
  });

  if (dlRes.ok) {
    const contentType = (dlRes.headers.get("content-type") || "").toLowerCase();
    const text = await dlRes.text();
    if (contentType.includes("application/json")) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) return parsed;
        if (Array.isArray(parsed?.results)) return parsed.results;
        if (Array.isArray(parsed?.data)) return parsed.data;
      } catch {
        // fall through to CSV parser
      }
    }
    return parseCsvToObjects(text);
  }

  // 2. Fallback for gosom SaaS Edition (results inside GET /api/v1/jobs/{id})
  const jobRes = await fetch(`${baseUrl}/api/v1/jobs/${encodeURIComponent(jobId)}`, {
    headers,
    cache: "no-store",
  });
  if (!jobRes.ok) {
    throw new Error(`Could not download gosom results (${dlRes.status} / ${jobRes.status})`);
  }

  const jobData = (await jobRes.json()) as Record<string, unknown>;
  if (Array.isArray(jobData.results)) return jobData.results;
  if (Array.isArray(jobData.data)) return jobData.data;
  return [];
}

export const gosomRemoteScraper: ScraperPlugin = {
  id: "gosom-remote",
  label: "Open-Source: gosom/google-maps-scraper ($0 Self-Hosted)",
  description:
    "Async integration for self-hosted gosom/google-maps-scraper (Docker -web mode or SaaS Edition). Zero Apify credits used.",
  mode: "async-poll",
  costNote: "$0 unlimited (external Docker / Hugging Face Space / VPS)",
  recommendedFor: ["enterprise", "real-estate", "nonprofit"],
  enabled: () => Boolean(cleanEnv(process.env.GOSOM_API_URL)),

  async startJob(input) {
    const { baseUrl, token, mode } = getGosomConfig();
    if (!baseUrl) throw new Error("GOSOM_API_URL is not set in Vercel Environment Variables.");

    const headers = buildGosomHeaders(token);
    const keyword = input.location ? `${input.query} in ${input.location}` : input.query;
    const depth = Math.max(1, Math.min(8, Math.ceil(input.maxResults / 15)));

    if (mode === "saas") {
      const res = await fetch(`${baseUrl}/api/v1/scrape`, {
        method: "POST",
        headers,
        body: JSON.stringify({ keyword, lang: "en", max_depth: depth }),
      });
      if (!res.ok) throw new Error(`gosom SaaS failed (${res.status}): ${(await res.text()).slice(0, 180)}`);
      const data = (await res.json()) as Record<string, unknown>;
      const jobId = String(data.job_id || data.id || "");
      if (!jobId) throw new Error("gosom SaaS did not return a job_id.");
      return { jobId, datasetId: jobId, provider: "gosom:saas", mode: "async-poll", tokenIndex: 0 };
    }

    const res = await fetch(`${baseUrl}/api/v1/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: `lid-${Date.now()}`,
        keywords: [keyword],
        lang: "en",
        depth,
        email: false, // Lid runs its own anti-placeholder website enricher in Stage 3
        max_time: 180,
      }),
    });

    if (!res.ok) {
      throw new Error(`gosom failed (${res.status}): ${(await res.text()).slice(0, 180)}`);
    }

    const data = (await res.json()) as Record<string, unknown>;
    const jobId = String(data.id || data.ID || data.job_id || "");
    if (!jobId) throw new Error("gosom did not return a job ID.");

    return { jobId, datasetId: jobId, provider: "gosom:web", mode: "async-poll", tokenIndex: 0 };
  },

  normalize(rawItems: unknown[]): LeadRecord[] {
    const now = new Date().toISOString();
    return (rawItems as Record<string, unknown>[]).map((item) => {
      let firstEmail = "";
      if (Array.isArray(item.emails) && item.emails.length > 0) {
        firstEmail = String(item.emails[0] || "").trim();
      } else if (typeof item.emails === "string" && item.emails.trim()) {
        firstEmail = item.emails.split(/[,;\s]+/)[0].trim();
      }

      const phone = String(item.phone || item.phone_number || "").trim();
      const website = cleanWebsiteUrl(String(item.website || item.web_site || ""));
      const category = String(item.category || item.category_name || "").trim();

      return {
        companyName: String(item.title || item.name || "").trim() || UNVERIFIED_TAG,
        fullName: UNVERIFIED_TAG,
        jobPosition: UNVERIFIED_TAG,
        email: firstEmail || UNVERIFIED_TAG,
        phone: phone || UNVERIFIED_TAG,
        websiteOrSubType: website || category || UNVERIFIED_TAG,
        verification: {
          fullName: "unverified",
          jobPosition: "unverified",
          email: "unverified",
          phone: phone ? "hq-only" : "unverified",
        },
        website,
        category,
        address: String(item.address || item.complete_address || ""),
        source: "opensource:gosom",
        scrapedAt: now,
      };
    });
  },
};
