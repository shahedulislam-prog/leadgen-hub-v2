import { EnricherPlugin, LeadRecord } from "./types";

export const UNVERIFIED_TAG = "[UNVERIFIED]";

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

export function normalizeDomain(url?: string): string {
  if (!url) return "";
  return url
    .toLowerCase()
    .trim()
    .replace(/^https?:\/\/(www\.)?/, "")
    .split("/")[0]
    .split("?")[0];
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
    if (Date.now() >= deadlineMs) {
      console.warn(`[Pipeline] Time budget reached before "${enricher.id}", preserving partial enrichment.`);
      break;
    }
    try {
      current = await enricher.enrich(current, deadlineMs);
    } catch (err) {
      console.error(`[Pipeline] Enricher "${enricher.id}" failed (non-fatal):`, err);
    }
  }

  current.sort((a, b) => leadQualityScore(b) - leadQualityScore(a));
  return current.slice(0, params.maxResults);
}
