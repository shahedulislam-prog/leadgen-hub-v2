import dns from "node:dns/promises";
import { EnricherPlugin, LeadRecord } from "@/core/types";
import { UNVERIFIED_TAG } from "@/core/pipeline";

const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "tempmail.com", "10minutemail.com", "yopmail.com",
  "domain.com", "yourdomain.com", "example.com", "example.org", "example.net", "company.com",
  "yourcompany.com", "email.com", "sentry.io", "wixpress.com",
]);
const PLACEHOLDER_LOCAL = new Set([
  "jsmith", "johndoe", "john.doe", "janedoe", "jane.doe", "noreply", "no-reply", "user",
  "username", "yourname", "your.name", "email", "test", "sample", "placeholder",
]);
const ROLE_PREFIX =
  /^(info|contact|hello|sales|support|admin|office|team|hi|enquiries|inquiries|inquiry|billing|hr|careers|grants|general|service|services|dispatch|scheduling|appointments|estimates|quotes|reception|frontdesk|customerservice|help|helpdesk|marketing|operations|ops|accounting|accounts|press|media|booking|bookings)@/i;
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

export const dnsMxEmailVerifier: EnricherPlugin = {
  id: "dns-mx-verify",
  label: "Built-In: DNS / MX Email Verifier ($0)",
  description: "Validates syntax, blocks disposable & dummy domains, verifies live DNS MX servers, and flags role emails.",
  costNote: "$0 (runs natively on Vercel)",
  defaultSelected: true,
  enabled: () => true,

  async enrich(leads: LeadRecord[]): Promise<LeadRecord[]> {
    return Promise.all(
      leads.map(async (lead) => {
        if (!lead.email || lead.email === UNVERIFIED_TAG) return lead;
        const email = lead.email.trim().toLowerCase();
        const parts = email.split("@");
        if (
          parts.length !== 2 ||
          !parts[1].includes(".") ||
          DISPOSABLE.has(parts[1]) ||
          PLACEHOLDER_LOCAL.has(parts[0])
        ) {
          return { ...lead, email: UNVERIFIED_TAG, verification: { ...lead.verification, email: "unverified" } };
        }
        const mxOk = await hasValidMx(parts[1]);
        if (!mxOk) {
          return { ...lead, email: UNVERIFIED_TAG, verification: { ...lead.verification, email: "unverified" } };
        }
        return {
          ...lead,
          verification: { ...lead.verification, email: ROLE_PREFIX.test(email) ? "role-only" : "verified" },
        };
      })
    );
  },
};
