import { TeamMemberProfile } from "./types";

/**
 * 5 Team Members — 50 leads/person/day, 5 days/week (250/day).
 * - Enterprise 1 & Enterprise 2: Same US SMB software outbound (auto-deduped across tabs via Master_Seen_Log).
 * - Real Estate 1 & Real Estate 2: Same 3 Real Estate tracks (Preservation, Maintenance, Architectural Outsourcing), auto-deduped.
 * - Nonprofit: 501(c)(3) EdTech targeting Community Foundations, Workforce Development, and Grantmakers.
 */
export const TEAM_PROFILES: TeamMemberProfile[] = [
  {
    id: "enterprise-1",
    name: "Enterprise 1",
    vertical: "enterprise",
    sheetTab: "Enterprise_1",
    dailyQuota: 50,
    description: "US SMB Software Service (Decision-Makers across all US SMB categories)",
    quickSearchChips: [
      "HVAC contractor",
      "Dental clinic",
      "Accounting firm",
      "Logistics company",
      "Manufacturing company",
      "Digital marketing agency",
    ],
  },
  {
    id: "enterprise-2",
    name: "Enterprise 2",
    vertical: "enterprise",
    sheetTab: "Enterprise_2",
    dailyQuota: 50,
    description: "US SMB Software Service (Same pool as Enterprise 1 — auto-deduped)",
    quickSearchChips: [
      "Plumbing & electrical contractor",
      "Law firm",
      "Medical clinic",
      "Commercial cleaning company",
      "Auto repair shop",
      "IT managed service provider",
    ],
  },
  {
    id: "realestate-1",
    name: "Real Estate 1",
    vertical: "real-estate",
    sheetTab: "RealEstate_1",
    dailyQuota: 50,
    description: "Property Preservation, Property Maintenance & Architectural Drawing Outsourcing",
    quickSearchChips: [
      "Property preservation company",
      "REO asset management",
      "Property management company",
      "HOA management company",
      "Architectural firm",
      "Design-build homebuilder",
    ],
  },
  {
    id: "realestate-2",
    name: "Real Estate 2",
    vertical: "real-estate",
    sheetTab: "RealEstate_2",
    dailyQuota: 50,
    description: "Property Preservation, Property Maintenance & Architectural Drawing Outsourcing (auto-deduped)",
    quickSearchChips: [
      "Mortgage field services",
      "Commercial property maintenance",
      "Single family rental property manager",
      "Residential architecture studio",
      "Structural engineering firm",
      "Custom home builder",
    ],
  },
  {
    id: "nonprofit-edtech",
    name: "Nonprofit (501c3 EdTech)",
    vertical: "nonprofit",
    sheetTab: "Nonprofit_EdTech",
    dailyQuota: 50,
    description: "Community Foundations, Workforce Development Boards & Grantmakers",
    quickSearchChips: [
      "Community foundation",
      "Workforce development board",
      "Education grantmaking foundation",
      "STEM education foundation",
      "Youth workforce training nonprofit",
      "Family foundation grants",
    ],
  },
];
