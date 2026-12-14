import { EnricherPlugin, LeadRecord } from "./types";

export const UNVERIFIED_TAG = "[UNVERIFIED]";

export function cleanWebsiteUrl(raw?: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed || trimmed === UNVERIFIED_TAG) return "";
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(withProto);
    const trackingKeys = new Set(["gclid", "fbclid", "msclkid", "mc_cid", "mc_eid", "ref"]);
    for (const key of Array.from(u.searchParams.keys())) {
      if (key.toLowerCase().startsWith("utm_") || trackingKeys.has(key.toLowerCase())) {
        u.searchParams.delete(key);
      }
    }
    const cleaned = u.toString();
    return cleaned.endsWith("?") ? cleaned.slice(0, -1) : cleaned;
  } catch {
    return trimmed;
  }
}

export function formatStrictField(
  value: string | undefined,
  state: LeadRecord["verification"][keyof LeadRecord["verification"]]
): string {
  const clean = (value || "").trim();
  if (!clean || clean === UNVERIFIED_TAG) return UNVERIFIED_TAG;
  if (state === "verified") return clean;
  if (state === "catch-all") return `${clean} [UNVERIFIED - catch-all]`;
  if (state === "role-only") return `${clean} [Role Email]`;
  if (state === "hq-only") return `${clean} [HQ]`;
  return `${clean} ${UNVERIFIED_TAG}`;
}

export function leadQualityScore(lead: LeadRecord): number {
  let score = 0;
  if (lead.companyName && lead.companyName !== UNVERIFIED_TAG) score += 1;
  if (lead.verification.fullName === "verified") score += 3;
  if (lead.verification.jobPosition === "verified") score += 2;
  if (lead.verification.email === "verified") score += 4;
  else if (lead.verification.email === "role-only" || lead.verification.email === "catch-all") score += 2;
  if (lead.verification.phone === "verified" || lead.verification.phone === "hq-only") score += 2;
  return score;
}

const SHARED_PROFILE_HOSTS = new Set([
  "projects.propublica.org",
  "propublica.org",
  "facebook.com",
  "m.facebook.com",
  "instagram.com",
  "linkedin.com",
  "twitter.com",
  "x.com",
  "yelp.com",
  "linktr.ee",
  "sites.google.com",
  "google.com",
  "business.site",
  "wixsite.com",
  "wordpress.com",
  "blogspot.com",
  "squarespace.com",
  "godaddysites.com",
]);

export function normalizeDomain(url?: string): string {
  if (!url) return "";
  let host: string;
  try {
    const candidate = url.trim();
    const withProto = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
    host = new URL(withProto).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return "";
  }

  if (!host || SHARED_PROFILE_HOSTS.has(host)) return "";
  for (const shared of SHARED_PROFILE_HOSTS) {
    if (host.endsWith(`.${shared}`)) return "";
  }
  return host;
}

export function deduplicateBatch(leads: LeadRecord[]): LeadRecord[] {
  const seen = new Set<string>();
  const out: LeadRecord[] = [];
  for (const lead of leads) {
    const domain = normalizeDomain(lead.website);
    const email = lead.email && lead.email !== UNVERIFIED_TAG ? lead.email.toLowerCase().trim() : "";
    const phone = lead.phone && lead.phone !== UNVERIFIED_TAG ? lead.phone.replace(/\D/g, "") : "";
    const comp = lead.companyName.toLowerCase().trim();
    const key = domain ? `d:${domain}` : email ? `e:${email}` : phone ? `p:${phone}` : `c:${comp}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(lead);
  }
  return out;
}

export async function runEnrichmentPipeline(params: {
  rawLeads: LeadRecord[];
  enrichers: EnricherPlugin[];
  maxResults: number;
  timeBudgetMs?: number;
}): Promise<LeadRecord[]> {
  let current = deduplicateBatch(params.rawLeads);
  const deadlineMs = Date.now() + (params.timeBudgetMs ?? 22_000);
  for (const enricher of params.enrichers) {
    if (Date.now() >= deadlineMs) break;
    try {
      current = await enricher.enrich(current, deadlineMs);
    } catch (err) {
      console.error(`[Pipeline] Enricher "${enricher.id}" failed (non-fatal):`, err);
    }
  }
  current.sort((a, b) => leadQualityScore(b) - leadQualityScore(a));
  return current.slice(0, params.maxResults);
}
