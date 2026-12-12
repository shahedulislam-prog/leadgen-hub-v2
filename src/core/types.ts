export type VerificationState = "verified" | "unverified" | "catch-all" | "role-only" | "hq-only";

export type OutputMode = "clean-6-col" | "extended-gemini";

export type VerticalKey = "enterprise" | "real-estate" | "nonprofit";

export interface LeadRecord {
  // 6 Clean Output Columns
  companyName: string;
  fullName: string;
  jobPosition: string;
  email: string;
  phone: string;
  websiteOrSubType: string;

  // Verification metadata (never guess; flag honestly)
  verification: {
    fullName: VerificationState;
    jobPosition: VerificationState;
    email: VerificationState;
    phone: VerificationState;
  };

  // Extra context for deduplication, filtering, and optional Gemini Sheets columns
  website?: string;
  category?: string;
  address?: string;
  websiteSnippet?: string;
  source: string;
  scrapedAt: string;
}

export interface ScrapeJobInput {
  query: string;
  location: string;
  maxResults: number;
  targetTab: string;
  enricherIds: string[];
  outputMode: OutputMode;
  includeGeminiFormulas: boolean;
  customActorId?: string;
  webhookBaseUrl: string;
  webhookSecret: string;
}

export interface ScrapeJobStartResult {
  jobId: string;
  provider: string;
  mode: "async-webhook" | "sync";
  tokenIndex?: number;
  immediateLeads?: LeadRecord[];
}

export interface ScraperPlugin {
  id: string;
  label: string;
  description: string;
  mode: "async-webhook" | "sync";
  costNote: string;
  supportsCustomActor?: boolean;
  recommendedFor?: VerticalKey[];
  enabled: () => boolean;
  startJob: (input: ScrapeJobInput) => Promise<ScrapeJobStartResult>;
  normalize: (rawItems: unknown[]) => LeadRecord[];
}

export interface EnricherPlugin {
  id: string;
  label: string;
  description: string;
  costNote: string;
  defaultSelected?: boolean;
  enabled: () => boolean;
  enrich: (leads: LeadRecord[]) => Promise<LeadRecord[]>;
}

export interface DestinationWriteResult {
  destination: string;
  tabName: string;
  writtenCount: number;
  skippedDuplicates: number;
  skippedSuppressed: number;
}

export interface DestinationPlugin {
  id: string;
  label: string;
  enabled: () => boolean;
  writeLeads: (params: {
    tabName: string;
    leads: LeadRecord[];
    outputMode: OutputMode;
    includeGeminiFormulas: boolean;
  }) => Promise<DestinationWriteResult>;
}

export interface TeamMemberProfile {
  id: string;
  name: string;
  vertical: VerticalKey;
  sheetTab: string;
  dailyQuota: number;
  description: string;
  quickSearchChips: string[];
}
