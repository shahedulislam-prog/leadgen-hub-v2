import { DestinationPlugin, EnricherPlugin, ScraperPlugin } from "./core/types";

import { apifyGoogleMapsScraper } from "./adapters/scrapers/apify-gmaps";
import { propublicaNonprofitScraper } from "./adapters/scrapers/propublica-nonprofit";
import { apifyCustomActorScraper } from "./adapters/scrapers/apify-custom-actor";
import { gosomRemoteScraper } from "./adapters/scrapers/gosom-remote";

import { siteIntelEnricher } from "./adapters/enrichers/site-intel";
import { dnsMxEmailVerifier } from "./adapters/enrichers/dns-mx-verify";
import { crawl4aiEnricher } from "./adapters/enrichers/crawl4ai";
import { anymailFinderEnricher } from "./adapters/enrichers/anymail-finder";
import { neverBounceEnricher } from "./adapters/enrichers/neverbounce";
import { blitzApiEnricher } from "./adapters/enrichers/blitz-api";

import { googleSheetsApiDestination } from "./adapters/destinations/google-sheets-api";
import { appsScriptDestination } from "./adapters/destinations/apps-script-webhook";

/**
 * PLUG-AND-PLAY REGISTRY
 * Add or remove any open-source repo, Apify actor, or API here anytime.
 */
export const SCRAPERS: ScraperPlugin[] = [
  apifyGoogleMapsScraper,
  propublicaNonprofitScraper,
  apifyCustomActorScraper,
  gosomRemoteScraper,
];

export const ENRICHERS: EnricherPlugin[] = [
  siteIntelEnricher,
  dnsMxEmailVerifier,
  crawl4aiEnricher,
  anymailFinderEnricher,
  neverBounceEnricher,
  blitzApiEnricher,
];

export const DESTINATIONS: DestinationPlugin[] = [
  appsScriptDestination,
  googleSheetsApiDestination,
];

export function getScraperById(id: string): ScraperPlugin | undefined {
  return SCRAPERS.find((s) => s.id === id);
}

export function getEnabledEnrichers(ids: string[]): EnricherPlugin[] {
  return ENRICHERS.filter((e) => ids.includes(e.id) && e.enabled());
}

export function getActiveDestination(): DestinationPlugin | undefined {
  return DESTINATIONS.find((d) => d.enabled());
}
