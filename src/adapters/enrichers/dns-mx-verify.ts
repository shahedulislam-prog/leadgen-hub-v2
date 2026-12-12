import dns from "node:dns/promises";
import { EnricherPlugin, LeadRecord } from "@/core/types";
import { UNVERIFIED_TAG } from "@/core/pipeline";

const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "tempmail.com", "10minutemail.com", "yopmail.com", "trashmail.com",
]);
const ROLE_PREFIX = /^(info|contact|hello|sales|support|admin|office|team|hi|enquiries|billing|hr|careers|grants)@/i;
const mxCache = new Map<string, boolean>();

async function hasValidMx(domain: string): Promise<boolean> {
  if (mxCache.has(domain)) return mxCache.get(domain)!;
  try {
    const records = await dns.resolveMx(domain);
    const valid = Array.isArray(records) && records.length > 0;
    mxCache.set(domain, valid);
    return valid;
  } catch {
    mxCache.set(domain, false);
    return false;
  }
}

/**
 * $0 Vercel-native DNS/MX verifier: checks syntax, disposable domains, live MX records,
 * and role-account status without needing TCP port 25.
 */
export const dnsMxEmailVerifier: EnricherPlugin = {
  id: "dns-mx-verify",
  label: "Built-In: DNS / MX Email Verifier ($0)",
  description:
    "Validates email syntax, blocks disposable domains, checks live DNS MX mail servers, and flags role emails. Runs natively on Vercel.",
  costNote: "$0 (runs inside Vercel Node.js runtime)",
  defaultSelected: true,
  enabled: () => true,

  async enrich(leads: LeadRecord[]): Promise<LeadRecord[]> {
    return Promise.all(
      leads.map(async (lead) => {
        if (!lead.email || lead.email === UNVERIFIED_TAG) return lead;
        const email = lead.email.trim().toLowerCase();
        const parts = email.split("@");
        if (parts.length !== 2 || !parts[1].includes(".")) {
          return {
            ...lead,
            email: UNVERIFIED_TAG,
            verification: { ...lead.verification, email: "unverified" },
          };
        }

        const domain = parts[1];
        if (DISPOSABLE_DOMAINS.has(domain)) {
          return {
            ...lead,
            email: UNVERIFIED_TAG,
            verification: { ...lead.verification, email: "unverified" },
          };
        }

        const mxOk = await hasValidMx(domain);
        if (!mxOk) {
          return {
            ...lead,
            email: UNVERIFIED_TAG,
            verification: { ...lead.verification, email: "unverified" },
          };
        }

        return {
          ...lead,
          verification: {
            ...lead.verification,
            email: ROLE_PREFIX.test(email) ? "role-only" : "verified",
          },
        };
      })
    );
  },
};
