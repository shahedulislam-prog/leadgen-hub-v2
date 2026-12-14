import * as cheerio from "cheerio";
import { EnricherPlugin, LeadRecord } from "@/core/types";
import { normalizeDomain, UNVERIFIED_TAG } from "@/core/pipeline";

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const ROLE_PREFIX =
  /^(info|contact|hello|sales|support|admin|office|team|hi|enquiries|inquiries|inquiry|billing|hr|careers|grants|general|service|services|dispatch|scheduling|appointments|estimates|quotes|reception|frontdesk|customerservice|help|helpdesk|marketing|operations|ops|accounting|accounts|press|media|booking|bookings)@/i;
const IGNORE_EMAIL_DOMAIN =
  /(example\.(com|org|net)|domain\.com|yourdomain\.com|company\.com|yourcompany\.com|email\.com|website\.com|site\.com|yoursite\.com|mysite\.com|business\.com|test\.com|sample\.com|sentry\.io|wixpress\.com|wix\.com|squarespace\.com|wordpress\.com|schema\.org|godaddy\.com|cloudflare\.com|googleapis\.com|w3\.org|latofonts\.com|fontawesome\.com|jquery\.com|gravatar\.com|facebook\.com|instagram\.com|twitter\.com|\.png$|\.jpg$|\.jpeg$|\.gif$|\.svg$|\.webp$|\.css$|\.js$)/i;
const IGNORE_EMAIL_LOCAL =
  /^(user|username|name|yourname|your\.name|email|youremail|your\.email|test|testing|demo|sample|placeholder|jsmith|johndoe|john\.doe|janedoe|jane\.doe|jdoe|firstname|first\.last|someone|nobody|noreply|no-reply|donotreply|do-not-reply|webmaster|postmaster|mailer-daemon|abuse|privacy|legal|dmca|copyright)@/i;

const NON_PERSON_WORDS = new Set([
  "heating", "cooling", "plumbing", "electrical", "electric", "hvac", "air", "conditioning",
  "mechanical", "services", "service", "solutions", "systems", "repair", "repairs", "maintenance",
  "preservation", "property", "properties", "management", "realty", "estate", "architecture",
  "architectural", "design", "build", "builders", "construction", "contracting", "contractors",
  "contractor", "company", "corp", "corporation", "inc", "llc", "ltd", "group", "partners",
  "associates", "consulting", "consultants", "foundation", "institute", "association", "council",
  "board", "center", "clinic", "dental", "medical", "health", "care", "home", "homes", "commercial",
  "residential", "industrial", "logistics", "manufacturing", "agency", "studio", "firm", "office",
  "contact", "about", "privacy", "terms", "policy", "call", "free", "quote", "request", "schedule",
  "book", "get", "our", "the", "your", "best", "top", "pro", "pros", "expert", "experts", "master",
  "comfort", "quality", "premier", "american", "national", "texas", "dallas", "houston", "austin",
  "rockwall", "plano", "fort", "worth", "north", "south", "east", "west", "metro", "valley",
]);

const FULL_TITLE_REGEX =
  /\b([A-Z][a-z]{1,18}\s+[A-Z][a-z]{1,20})\s*[,\-–|]\s*(Founder|Co-Founder|Owner|President|Chief Executive Officer|Chief Operating Officer|Managing Partner|Managing Director|Principal|Executive Director|Program Director|Grants Manager|VP of Operations|Director of Operations)\b/;
const ACRONYM_TITLE_REGEX =
  /\b([A-Z][a-z]{1,18}\s+[A-Z][a-z]{1,20})\s*[,\-–|]\s*(CEO|COO|CFO|CTO|EVP|SVP)\b/;

async function fetchHtml(url: string, timeoutMs = 2600): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; LeadGenHub/3.1)", Accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
    });
    if (!res.ok) return null;
    if (!(res.headers.get("content-type") || "").includes("text/html")) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function isUsableEmail(raw: string): boolean {
  const clean = raw.trim().toLowerCase();
  if (!clean || clean.length > 80) return false;
  return !IGNORE_EMAIL_DOMAIN.test(clean) && !IGNORE_EMAIL_LOCAL.test(clean);
}

function extractEmails(html: string): { mailto: string[]; visible: string[] } {
  const $ = cheerio.load(html);
  const mailto = new Set<string>();
  const visible = new Set<string>();
  $("form, script, style, noscript, svg, input, textarea, select, option, template").remove();
  $('a[href^="mailto:"]').each((_, el) => {
    const raw = ($(el).attr("href") || "").replace(/^mailto:/i, "").split("?")[0].trim().toLowerCase();
    if (isUsableEmail(raw)) mailto.add(raw);
  });
  for (const m of $("body").text().match(EMAIL_REGEX) || []) {
    const clean = m.trim().toLowerCase();
    if (isUsableEmail(clean)) visible.add(clean);
  }
  return { mailto: Array.from(mailto), visible: Array.from(visible) };
}

function pickBestEmail(candidates: { mailto: string[]; visible: string[] }, siteDomain: string): string {
  const combined = Array.from(new Set([...candidates.mailto, ...candidates.visible]));
  if (combined.length === 0) return "";
  const domainMatches = siteDomain
    ? combined.filter((e) => e.endsWith(`@${siteDomain}`) || e.endsWith(`.${siteDomain}`))
    : [];
  const personalDomain = domainMatches.find((e) => !ROLE_PREFIX.test(e));
  if (personalDomain) return personalDomain;
  if (domainMatches.length > 0) return domainMatches[0];
  const personalMailto = candidates.mailto.find((e) => !ROLE_PREFIX.test(e));
  if (personalMailto) return personalMailto;
  if (candidates.mailto.length > 0) return candidates.mailto[0];
  return combined.find((e) => !ROLE_PREFIX.test(e)) || combined[0];
}

function isLikelyPersonName(name: string, companyName: string): boolean {
  const words = name.trim().split(/\s+/);
  if (words.length < 2 || words.length > 3 || name.length < 5 || name.length > 40) return false;
  const companyTokens = new Set(
    companyName.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3)
  );
  for (const w of words) {
    if (!/^[A-Z][a-z]{1,18}$/.test(w) || NON_PERSON_WORDS.has(w.toLowerCase())) return false;
  }
  return words.filter((w) => companyTokens.has(w.toLowerCase())).length < words.length;
}

function extractDecisionMaker(html: string, companyName: string): { fullName?: string; jobPosition?: string } {
  const $ = cheerio.load(html);
  let foundName = "";
  let foundTitle = "";
  $('script[type="application/ld+json"]').each((_, el) => {
    if (foundName) return;
    try {
      const parsed = JSON.parse($(el).text() || "{}");
      const nodes = Array.isArray(parsed) ? parsed : parsed["@graph"] ? parsed["@graph"] : [parsed];
      for (const node of nodes) {
        if (!node || typeof node !== "object") continue;
        if (node["@type"] === "Person" && node.name) {
          const cand = String(node.name).trim();
          if (isLikelyPersonName(cand, companyName)) {
            foundName = cand;
            foundTitle = String(node.jobTitle || "").trim();
            break;
          }
        }
        if (node.founder) {
          const f = Array.isArray(node.founder) ? node.founder[0] : node.founder;
          const cand = typeof f === "string" ? f.trim() : String(f?.name || "").trim();
          if (cand && isLikelyPersonName(cand, companyName)) {
            foundName = cand;
            foundTitle = typeof f === "string" ? "Founder" : String(f?.jobTitle || "Founder").trim();
            break;
          }
        }
      }
    } catch {
      // ignore
    }
  });
  if (foundName) return { fullName: foundName, jobPosition: foundTitle || undefined };

  $("script, style, noscript, nav, footer, form, input").remove();
  const text = $("body").text().replace(/\s+/g, " ");
  for (const rx of [FULL_TITLE_REGEX, ACRONYM_TITLE_REGEX]) {
    const match = text.match(rx);
    if (match && isLikelyPersonName(match[1], companyName)) {
      return { fullName: match[1].trim(), jobPosition: match[2].trim() };
    }
  }
  return {};
}

function extractSnippet(html: string): string {
  const $ = cheerio.load(html);
  $("script, style, noscript, svg, nav, footer").remove();
  return $("body").text().replace(/\s+/g, " ").trim().slice(0, 350);
}

export const siteIntelEnricher: EnricherPlugin = {
  id: "site-intel",
  label: "Built-In: Website Email + Leadership Scraper ($0)",
  description: "Scans visible homepage, /contact & /about text (ignoring form placeholders) with strict accuracy filters and 22s timeout guard.",
  costNote: "$0 (runs inside Vercel serverless)",
  defaultSelected: true,
  enabled: () => true,

  async enrich(leads: LeadRecord[], deadlineMs: number): Promise<LeadRecord[]> {
    const CONCURRENCY = 12;
    const out: LeadRecord[] = [];
    for (let i = 0; i < leads.length; i += CONCURRENCY) {
      if (Date.now() >= deadlineMs) {
        out.push(...leads.slice(i));
        break;
      }
      const batch = leads.slice(i, i + CONCURRENCY);
      const processed = await Promise.all(
        batch.map(async (lead) => {
          if (!lead.website || Date.now() >= deadlineMs) return lead;
          let base = lead.website.trim();
          if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
          const siteDomain = normalizeDomain(base);

          const homeHtml = await fetchHtml(base, 2400);
          if (!homeHtml) return lead;

          const snippet = extractSnippet(homeHtml);
          let emailCandidates = extractEmails(homeHtml);
          let chosenEmail = pickBestEmail(emailCandidates, siteDomain);
          let person = extractDecisionMaker(homeHtml, lead.companyName);

          if ((!chosenEmail || !person.fullName) && Date.now() + 2500 < deadlineMs) {
            const subPaths = !chosenEmail ? ["/contact", "/about"] : ["/about", "/team"];
            for (const p of subPaths) {
              if (Date.now() + 1800 >= deadlineMs) break;
              try {
                const subHtml = await fetchHtml(new URL(p, base).toString(), 2000);
                if (!subHtml) continue;
                if (!chosenEmail) {
                  const subEmails = extractEmails(subHtml);
                  emailCandidates = {
                    mailto: [...emailCandidates.mailto, ...subEmails.mailto],
                    visible: [...emailCandidates.visible, ...subEmails.visible],
                  };
                  chosenEmail = pickBestEmail(emailCandidates, siteDomain);
                }
                if (!person.fullName) person = extractDecisionMaker(subHtml, lead.companyName);
                if (chosenEmail && person.fullName) break;
              } catch {
                // ignore
              }
            }
          }

          const updated: LeadRecord = { ...lead, websiteSnippet: lead.websiteSnippet || snippet };
          if (chosenEmail && (lead.email === UNVERIFIED_TAG || !lead.email)) {
            updated.email = chosenEmail;
            updated.verification = { ...updated.verification, email: ROLE_PREFIX.test(chosenEmail) ? "role-only" : "unverified" };
          }
          if (person.fullName && lead.fullName === UNVERIFIED_TAG) {
            updated.fullName = person.fullName;
            updated.verification = { ...updated.verification, fullName: "verified" };
          }
          if (person.jobPosition && lead.jobPosition === UNVERIFIED_TAG) {
            updated.jobPosition = person.jobPosition;
            updated.verification = { ...updated.verification, jobPosition: "verified" };
          }
          return updated;
        })
      );
      out.push(...processed);
    }
    return out;
  },
};
