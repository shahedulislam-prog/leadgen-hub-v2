import * as cheerio from "cheerio";
import { EnricherPlugin, LeadRecord } from "@/core/types";
import { UNVERIFIED_TAG } from "@/core/pipeline";

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const ROLE_PREFIX = /^(info|contact|hello|sales|support|admin|office|team|hi|enquiries|billing|hr|careers|grants|general)@/i;
const IGNORE_EMAIL = /(example\.com|sentry\.io|wixpress\.com|squarespace\.com|wordpress\.com|schema\.org|\.png$|\.jpg$|\.svg$|\.webp$)/i;
const DECISION_TITLES = /(Founder|Co-Founder|Owner|President|Chief Executive Officer|CEO|COO|Managing Partner|Managing Director|Principal|Executive Director|Program Director|Grants Manager|VP of Operations|Director of Operations)/i;

async function fetchHtml(url: string, timeoutMs = 3500): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "LeadGenHubBot/2.0 (+internal-b2b-research)",
        Accept: "text/html,application/xhtml+xml",
      },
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

function extractEmails(html: string): string[] {
  const $ = cheerio.load(html);
  const found = new Set<string>();

  $('a[href^="mailto:"]').each((_, el) => {
    const raw = ($(el).attr("href") || "").replace(/^mailto:/i, "").split("?")[0].trim().toLowerCase();
    if (raw && !IGNORE_EMAIL.test(raw)) found.add(raw);
  });

  for (const m of html.match(EMAIL_REGEX) || []) {
    const clean = m.trim().toLowerCase();
    if (!IGNORE_EMAIL.test(clean)) found.add(clean);
  }
  return Array.from(found);
}

/**
 * Extracts verified decision-maker Name & Title from structured JSON-LD (schema.org)
 * or explicit leadership blocks without guessing.
 */
function extractDecisionMaker(html: string): { fullName?: string; jobPosition?: string } {
  const $ = cheerio.load(html);

  // 1. High-confidence JSON-LD schema.org Person / Founder metadata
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
          foundName = String(node.name).trim();
          foundTitle = String(node.jobTitle || "").trim();
          break;
        }
        if (node.founder) {
          const f = Array.isArray(node.founder) ? node.founder[0] : node.founder;
          if (typeof f === "string") {
            foundName = f.trim();
            foundTitle = "Founder";
            break;
          } else if (f?.name) {
            foundName = String(f.name).trim();
            foundTitle = String(f.jobTitle || "Founder").trim();
            break;
          }
        }
      }
    } catch {
      // ignore malformed JSON-LD
    }
  });

  if (foundName && foundName.split(" ").length >= 2 && foundName.length <= 45) {
    return { fullName: foundName, jobPosition: foundTitle || undefined };
  }

  // 2. Clean text pattern check ("Jane Doe, Founder" or "Jane Doe - Principal")
  $("script, style, noscript, nav, footer").remove();
  const text = $("body").text().replace(/\s+/g, " ");
  const match = text.match(
    new RegExp(`\\b([A-Z][a-z]{1,18}\\s+[A-Z][a-z]{1,20})\\s*[,\\-–|]\\s*(${DECISION_TITLES.source})`, "i")
  );
  if (match) {
    return { fullName: match[1].trim(), jobPosition: match[2].trim() };
  }

  return {};
}

function extractSnippet(html: string): string {
  const $ = cheerio.load(html);
  $("script, style, noscript, svg, nav, footer").remove();
  return $("body").text().replace(/\s+/g, " ").trim().slice(0, 400);
}

/**
 * $0 Vercel-native enricher: visits homepage + /contact + /about to pull public emails,
 * leadership names/titles (when explicitly listed), and website copy for Gemini.
 */
export const siteIntelEnricher: EnricherPlugin = {
  id: "site-intel",
  label: "Built-In: Website Email + Leadership Scraper ($0)",
  description:
    "Scans homepage, /contact, and /about pages on Vercel to extract public emails, decision-maker names/titles, and site context.",
  costNote: "$0 (runs inside Vercel serverless)",
  defaultSelected: true,
  enabled: () => true,

  async enrich(leads: LeadRecord[]): Promise<LeadRecord[]> {
    const CONCURRENCY = 8;
    const out: LeadRecord[] = [];

    for (let i = 0; i < leads.length; i += CONCURRENCY) {
      const batch = leads.slice(i, i + CONCURRENCY);
      const processed = await Promise.all(
        batch.map(async (lead) => {
          if (!lead.website) return lead;
          let base = lead.website.trim();
          if (!/^https?:\/\//i.test(base)) base = `https://${base}`;

          const homeHtml = await fetchHtml(base);
          if (!homeHtml) return lead;

          const snippet = extractSnippet(homeHtml);
          let emails = extractEmails(homeHtml);
          let person = extractDecisionMaker(homeHtml);

          // Check /contact or /about only if still missing email or decision-maker
          if (emails.length === 0 || !person.fullName) {
            const subPaths = emails.length === 0 ? ["/contact", "/about"] : ["/about", "/team"];
            for (const p of subPaths) {
              try {
                const subUrl = new URL(p, base).toString();
                const subHtml = await fetchHtml(subUrl, 3000);
                if (!subHtml) continue;
                if (emails.length === 0) emails = extractEmails(subHtml);
                if (!person.fullName) person = extractDecisionMaker(subHtml);
                if (emails.length > 0 && person.fullName) break;
              } catch {
                // skip invalid URL
              }
            }
          }

          const personalEmail = emails.find((e) => !ROLE_PREFIX.test(e));
          const chosenEmail = personalEmail || emails[0] || "";

          const updated: LeadRecord = {
            ...lead,
            websiteSnippet: lead.websiteSnippet || snippet,
          };

          if (chosenEmail && (lead.email === UNVERIFIED_TAG || !lead.email)) {
            updated.email = chosenEmail;
            updated.verification = {
              ...updated.verification,
              email: ROLE_PREFIX.test(chosenEmail) ? "role-only" : "unverified",
            };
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
