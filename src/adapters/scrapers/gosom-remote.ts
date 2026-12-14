import zlib from "node:zlib";
import { LeadRecord, ScraperPlugin } from "@/core/types";
import { cleanWebsiteUrl, UNVERIFIED_TAG } from "@/core/pipeline";

const WORKFLOW_FILE = "gosom-scraper.yml";

function cleanEnv(val?: string): string {
  return String(val || "")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
}

function getGithubConfig(): { token: string; repo: string; ref: string } {
  const token = cleanEnv(process.env.GITHUB_ACTIONS_TOKEN || process.env.GITHUB_TOKEN);
  const explicitRepo = cleanEnv(process.env.GITHUB_REPO);
  const vercelOwner = cleanEnv(process.env.VERCEL_GIT_REPO_OWNER);
  const vercelSlug = cleanEnv(process.env.VERCEL_GIT_REPO_SLUG);
  const repo = explicitRepo || (vercelOwner && vercelSlug ? `${vercelOwner}/${vercelSlug}` : "");
  const ref = cleanEnv(process.env.GITHUB_BRANCH) || "main";
  return { token, repo, ref };
}

function ghHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
    "User-Agent": "Lid-LeadGen-Hub/3.1",
  };
}

/**
 * Zero-dependency ZIP extractor using the Central Directory (handles actions/upload-artifact@v4 data descriptors).
 */
function extractJsonFromZip(buf: Buffer): unknown[] {
  let eocdPos = -1;
  const minPos = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos === -1) throw new Error("Invalid ZIP artifact returned by GitHub Actions.");

  const cdSize = buf.readUInt32LE(eocdPos + 12);
  const cdOffset = buf.readUInt32LE(eocdPos + 16);

  let pos = cdOffset;
  const end = cdOffset + cdSize;
  while (pos + 46 <= end) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");

    if (name.endsWith(".json")) {
      if (buf.readUInt32LE(localOffset) !== 0x04034b50) {
        throw new Error("Corrupt local header inside GitHub Actions artifact.");
      }
      const lfhNameLen = buf.readUInt16LE(localOffset + 26);
      const lfhExtraLen = buf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + lfhNameLen + lfhExtraLen;
      const chunk = buf.subarray(dataStart, dataStart + compSize);

      const text =
        method === 0
          ? chunk.toString("utf8")
          : method === 8
          ? zlib.inflateRawSync(chunk).toString("utf8")
          : "";

      if (!text) throw new Error(`Unsupported ZIP compression method (${method}).`);
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : [];
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return [];
}

export async function getGosomJobStatus(jobId: string): Promise<{
  status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED";
  datasetId: string;
  rawStatus: string;
}> {
  const { token, repo } = getGithubConfig();
  if (!token || !repo) {
    throw new Error("Set GITHUB_ACTIONS_TOKEN and GITHUB_REPO in Vercel Environment Variables.");
  }

  const res = await fetch(
    `https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/runs?event=workflow_dispatch&per_page=20`,
    { headers: ghHeaders(token), cache: "no-store" }
  );

  if (!res.ok) {
    throw new Error(`GitHub Actions status check failed (${res.status}): ${(await res.text()).slice(0, 160)}`);
  }

  const data = (await res.json()) as {
    workflow_runs?: Array<{
      id: number;
      name?: string;
      display_title?: string;
      status?: string;
      conclusion?: string | null;
    }>;
  };

  const targetName = `gosom:${jobId}`;
  const run = (data.workflow_runs || []).find(
    (r) => r.name === targetName || r.display_title === targetName
  );

  if (!run) {
    return { status: "QUEUED", datasetId: jobId, rawStatus: "starting runner" };
  }

  const ghStatus = String(run.status || "queued").toLowerCase();
  if (ghStatus !== "completed") {
    return {
      status: ghStatus === "queued" ? "QUEUED" : "RUNNING",
      datasetId: String(run.id),
      rawStatus: ghStatus,
    };
  }

  const conclusion = String(run.conclusion || "failure").toLowerCase();
  return {
    status: conclusion === "success" ? "SUCCEEDED" : "FAILED",
    datasetId: String(run.id),
    rawStatus: conclusion,
  };
}

export async function fetchGosomJobResults(runIdOrJobId: string): Promise<unknown[]> {
  const { token, repo } = getGithubConfig();
  if (!token || !repo) {
    throw new Error("Set GITHUB_ACTIONS_TOKEN and GITHUB_REPO in Vercel Environment Variables.");
  }

  let numericRunId = runIdOrJobId;
  if (!/^\d+$/.test(numericRunId)) {
    const info = await getGosomJobStatus(runIdOrJobId);
    numericRunId = info.datasetId;
  }

  let artifact: { id: number; name: string; archive_download_url: string } | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    const listRes = await fetch(
      `https://api.github.com/repos/${repo}/actions/runs/${encodeURIComponent(numericRunId)}/artifacts`,
      { headers: ghHeaders(token), cache: "no-store" }
    );
    if (!listRes.ok) {
      throw new Error(`Could not list GitHub artifacts (${listRes.status})`);
    }
    const listData = (await listRes.json()) as {
      artifacts?: Array<{ id: number; name: string; archive_download_url: string }>;
    };
    artifact = (listData.artifacts || [])[0];
    if (artifact) break;
    await new Promise((r) => setTimeout(r, 1500));
  }

  if (!artifact) return [];

  // Handle 302 redirect manually so GitHub Bearer token is NOT forwarded to Azure Blob Storage
  const redirectRes = await fetch(artifact.archive_download_url, {
    headers: ghHeaders(token),
    redirect: "manual",
    cache: "no-store",
  });

  let zipBuf: Buffer;
  if (redirectRes.status >= 300 && redirectRes.status < 400) {
    const downloadUrl = redirectRes.headers.get("location");
    if (!downloadUrl) throw new Error("GitHub artifact redirect missing Location header.");
    const blobRes = await fetch(downloadUrl, { cache: "no-store" });
    if (!blobRes.ok) throw new Error(`Artifact blob download failed (${blobRes.status})`);
    zipBuf = Buffer.from(await blobRes.arrayBuffer());
  } else if (redirectRes.ok) {
    zipBuf = Buffer.from(await redirectRes.arrayBuffer());
  } else {
    throw new Error(`GitHub artifact download failed (${redirectRes.status})`);
  }

  return extractJsonFromZip(zipBuf);
}

export const gosomRemoteScraper: ScraperPlugin = {
  id: "gosom-remote",
  label: "Open-Source: gosom Google Maps ($0 GitHub Cloud)",
  description:
    "Runs open-source gosom/google-maps-scraper on a free 7 GB RAM GitHub Actions runner — 100% cloud, zero Apify credits.",
  mode: "async-poll",
  costNote: "$0 cloud (GitHub Actions runner · ~2–3 min per search)",
  recommendedFor: ["enterprise", "real-estate", "nonprofit"],
  enabled: () => {
    const { token, repo } = getGithubConfig();
    return Boolean(token && repo);
  },

  async startJob(input) {
    const { token, repo, ref } = getGithubConfig();
    if (!token || !repo) {
      throw new Error("Set GITHUB_ACTIONS_TOKEN and GITHUB_REPO in Vercel Environment Variables.");
    }

    const jobId = `gh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const keyword = input.location ? `${input.query} in ${input.location}` : input.query;
    const depth = Math.max(1, Math.min(8, Math.ceil(input.maxResults / 15)));

    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/dispatches`,
      {
        method: "POST",
        headers: ghHeaders(token),
        body: JSON.stringify({
          ref,
          inputs: {
            job_id: jobId,
            query: keyword,
            depth: String(depth),
            max_results: String(input.maxResults),
          },
        }),
      }
    );

    if (!res.ok) {
      const detail = await res.text();
      throw new Error(
        `GitHub Actions trigger failed (${res.status}). Confirm .github/workflows/${WORKFLOW_FILE} exists on "${ref}" and GITHUB_ACTIONS_TOKEN has Actions: Read and write. Details: ${detail.slice(0, 140)}`
      );
    }

    return {
      jobId,
      datasetId: jobId,
      provider: "github:gosom ($0)",
      mode: "async-poll",
      tokenIndex: 0,
    };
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

      const phone = String(item.phone || "").trim();
      const website = cleanWebsiteUrl(String(item.website || ""));
      const category = String(item.category || "").trim();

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
        address: String(item.address || ""),
        source: "opensource:gosom-gh",
        scrapedAt: now,
      };
    });
  },
};
