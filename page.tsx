"use client";

import { useEffect, useState } from "react";

interface PluginMeta {
  id: string;
  label: string;
  description: string;
  costNote: string;
  enabled: boolean;
  defaultSelected?: boolean;
  supportsCustomActor?: boolean;
  recommendedFor?: string[];
}

interface TeamProfile {
  id: string;
  name: string;
  vertical: string;
  sheetTab: string;
  dailyQuota: number;
  description: string;
  quickSearchChips: string[];
}

interface TokenStatus {
  index: number;
  masked: string;
  remainingUsd: number | null;
  healthy: boolean;
}

interface JobItem {
  jobId: string;
  targetTab: string;
  query: string;
  location: string;
  provider: string;
  tokenIndex: number;
  status: string;
  costUsd?: number | null;
  summary?: string;
}

export default function LeadSearchApp() {
  const [pin, setPin] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [authError, setAuthError] = useState("");

  const [scrapers, setScrapers] = useState<PluginMeta[]>([]);
  const [enrichers, setEnrichers] = useState<PluginMeta[]>([]);
  const [destinations, setDestinations] = useState<{ id: string; label: string; enabled: boolean }[]>([]);
  const [profiles, setProfiles] = useState<TeamProfile[]>([]);
  const [tokenPool, setTokenPool] = useState<TokenStatus[]>([]);

  // Active search bar state
  const [selectedProfileId, setSelectedProfileId] = useState("enterprise-1");
  const [query, setQuery] = useState("");
  const [location, setLocation] = useState("Dallas, TX");
  const [maxResults, setMaxResults] = useState(50);
  const [scraperId, setScraperId] = useState("apify-gmaps");
  const [customActorId, setCustomActorId] = useState("");
  const [selectedEnrichers, setSelectedEnrichers] = useState<string[]>(["site-intel", "dns-mx-verify"]);
  const [outputMode, setOutputMode] = useState<"clean-6-col" | "extended-gemini">("clean-6-col");
  const [includeGeminiFormulas, setIncludeGeminiFormulas] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [jobs, setJobs] = useState<JobItem[]>([]);

  async function loadWorkspace(enteredPin: string) {
    setAuthError("");
    const res = await fetch("/api/plugins", { headers: { "x-team-pin": enteredPin } });
    if (!res.ok) {
      setAuthError("Invalid Team PIN.");
      return;
    }
    const data = await res.json();
    setScrapers(data.scrapers || []);
    setEnrichers(data.enrichers || []);
    setDestinations(data.destinations || []);
    setProfiles(data.teamProfiles || []);
    setTokenPool(data.tokenPool || []);

    const firstEnabled = (data.scrapers || []).find((s: PluginMeta) => s.enabled);
    if (firstEnabled) setScraperId(firstEnabled.id);

    const defaults = (data.enrichers || [])
      .filter((e: PluginMeta) => e.enabled && e.defaultSelected)
      .map((e: PluginMeta) => e.id);
    setSelectedEnrichers(defaults);

    sessionStorage.setItem("team_pin", enteredPin);
    setUnlocked(true);
  }

  useEffect(() => {
    const saved = sessionStorage.getItem("team_pin");
    if (saved) {
      setPin(saved);
      loadWorkspace(saved);
    }
  }, []);

  // Poll Apify runs every 6 seconds
  useEffect(() => {
    const active = jobs.filter((j) => j.status === "RUNNING" || j.status === "READY");
    if (active.length === 0 || !unlocked) return;

    const timer = setInterval(async () => {
      const updated = await Promise.all(
        jobs.map(async (job) => {
          if (!job.provider.startsWith("apify") || job.status === "SUCCEEDED" || job.status === "FAILED") {
            return job;
          }
          try {
            const res = await fetch(
              `/api/jobs/status?runId=${encodeURIComponent(job.jobId)}&t=${job.tokenIndex}`,
              { headers: { "x-team-pin": pin } }
            );
            if (!res.ok) return job;
            const info = await res.json();
            return { ...job, status: info.status, costUsd: info.usageTotalUsd };
          } catch {
            return job;
          }
        })
      );
      setJobs(updated);
    }, 6000);

    return () => clearInterval(timer);
  }, [jobs, pin, unlocked]);

  const activeProfile = profiles.find((p) => p.id === selectedProfileId) || profiles[0];
  const activeScraper = scrapers.find((s) => s.id === scraperId);
  const activeDest = destinations.find((d) => d.enabled);
  const totalRemainingUsd = tokenPool.reduce((sum, t) => sum + (t.remainingUsd ?? 0), 0);

  function toggleEnricher(id: string) {
    setSelectedEnrichers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProfile || !query.trim()) return;

    setSubmitting(true);
    setFeedback("");
    try {
      const res = await fetch("/api/jobs/start", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-team-pin": pin },
        body: JSON.stringify({
          scraperId,
          customActorId,
          query: query.trim(),
          location: location.trim(),
          maxResults,
          targetTab: activeProfile.sheetTab,
          enricherIds: selectedEnrichers,
          outputMode,
          includeGeminiFormulas: outputMode === "extended-gemini" && includeGeminiFormulas,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Search failed");

      const completed = data.status === "completed";
      const summary = completed
        ? `Wrote ${data.result?.writtenCount ?? 0} leads (skipped ${data.result?.skippedDuplicates ?? 0} dupes)`
        : "Scraping -> Enriching -> Auto-writing to Google Sheets...";

      setJobs((prev) => [
        {
          jobId: data.jobId,
          targetTab: activeProfile.sheetTab,
          query: query.trim(),
          location: location.trim(),
          provider: data.provider,
          tokenIndex: data.tokenIndex ?? 0,
          status: completed ? "SUCCEEDED" : "RUNNING",
          summary,
        },
        ...prev,
      ]);
      setFeedback(completed ? `${summary} in tab "${activeProfile.sheetTab}".` : data.message);
    } catch (err) {
      setFeedback(`Error: ${err instanceof Error ? err.message : "Request failed"}`);
    } finally {
      setSubmitting(false);
    }
  }

  if (!unlocked) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-2xl">
          <h1 className="text-2xl font-bold text-white">LeadGen Hub</h1>
          <p className="mt-2 text-sm text-slate-400">Enter your team PIN to search and send leads to Google Sheets.</p>
          <form
            className="mt-6 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              loadWorkspace(pin);
            }}
          >
            <input
              type="password"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="Team PIN"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-white outline-none focus:border-blue-500"
              required
            />
            {authError && <p className="text-sm text-red-400">{authError}</p>}
            <button
              type="submit"
              className="w-full rounded-xl bg-blue-600 py-3 font-semibold text-white hover:bg-blue-500"
            >
              Unlock Team Search
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      {/* Top Status Bar */}
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-white">LeadGen Hub</h1>
          <p className="text-xs text-slate-400">
            Sheets:{" "}
            <span className={activeDest ? "text-emerald-400" : "text-amber-400"}>
              {activeDest ? activeDest.label : "Not configured"}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-slate-300">
            Apify Pool: <strong className="text-emerald-400">${totalRemainingUsd.toFixed(2)}</strong> across{" "}
            {tokenPool.length} slot{tokenPool.length === 1 ? "" : "s"}
          </span>
          <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-slate-300">
            Cross-Rep Dedup: <strong className="text-blue-400">ON</strong>
          </span>
        </div>
      </header>

      {/* Step 1: Select Team Member Pill */}
      <section className="mb-6">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
          Who is this search for? (Writes to their Sheet tab, auto-deduped across all 5 reps)
        </div>
        <div className="flex flex-wrap gap-2">
          {profiles.map((p) => {
            const active = p.id === selectedProfileId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelectedProfileId(p.id);
                  setMaxResults(p.dailyQuota);
                  // Auto-suggest ProPublica for Nonprofit if desired, keep Maps as option
                }}
                className={`rounded-xl border px-4 py-2 text-sm font-medium transition ${
                  active
                    ? "border-blue-500 bg-blue-600 text-white shadow"
                    : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700"
                }`}
              >
                {p.name}
                <span className="ml-1.5 text-xs opacity-75">→ {p.sheetTab}</span>
              </button>
            );
          })}
        </div>
        {activeProfile && <p className="mt-2 text-xs text-slate-400">{activeProfile.description}</p>}
      </section>

      {/* Step 2: Google Maps-Style Search Bar */}
      <form
        onSubmit={handleSearch}
        className="mb-6 rounded-2xl border border-slate-700 bg-slate-900/90 p-5 shadow-xl"
      >
        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-5">
            <label className="mb-1 block text-xs font-medium text-slate-400">
              What type of business or org?
            </label>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Property preservation company, HVAC, Community foundation..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder-slate-500 outline-none focus:border-blue-500"
              required
            />
          </div>

          <div className="md:col-span-3">
            <label className="mb-1 block text-xs font-medium text-slate-400">Location (City, State or USA)</label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="e.g. Dallas, TX"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder-slate-500 outline-none focus:border-blue-500"
            />
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-400">Leads</label>
            <select
              value={maxResults}
              onChange={(e) => setMaxResults(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-3 text-sm text-white outline-none focus:border-blue-500"
            >
              <option value={10}>10 (Pilot)</option>
              <option value={25}>25</option>
              <option value={50}>50 (Daily)</option>
              <option value={75}>75</option>
              <option value={100}>100 (Cap)</option>
            </select>
          </div>

          <div className="flex items-end md:col-span-2">
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {submitting ? "Searching..." : "Find Leads"}
            </button>
          </div>
        </div>

        {/* Quick-fill chips for the selected rep's vertical */}
        {activeProfile && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500">Quick searches:</span>
            {activeProfile.quickSearchChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setQuery(chip)}
                className="rounded-full border border-slate-700 bg-slate-950 px-3 py-1 text-xs text-slate-300 hover:border-blue-500 hover:text-white"
              >
                {chip}
              </button>
            ))}
          </div>
        )}

        {/* Toggleable Plugin / Filter Drawer */}
        <div className="mt-4 border-t border-slate-800 pt-3">
          <button
            type="button"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="text-xs font-medium text-blue-400 hover:text-blue-300"
          >
            {showAdvanced ? "Hide" : "Show"} Scraper, Enrichment &amp; Gemini Options ({selectedEnrichers.length} enrichers active)
          </button>

          {showAdvanced && (
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Data Source / Scraper</label>
                  <select
                    value={scraperId}
                    onChange={(e) => setScraperId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    {scrapers.map((s) => (
                      <option key={s.id} value={s.id} disabled={!s.enabled}>
                        {s.label} {s.enabled ? "" : "(Set ENV key)"}
                      </option>
                    ))}
                  </select>
                  {activeScraper && <p className="mt-1 text-xs text-slate-400">{activeScraper.costNote}</p>}
                </div>

                {activeScraper?.supportsCustomActor && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">Custom Apify Actor ID</label>
                    <input
                      type="text"
                      value={customActorId}
                      onChange={(e) => setCustomActorId(e.target.value)}
                      placeholder="username~actor-name"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Sheet Columns Format</label>
                  <select
                    value={outputMode}
                    onChange={(e) => setOutputMode(e.target.value as "clean-6-col" | "extended-gemini")}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="clean-6-col">6 Clean Columns (Company, Name, Position, Email, Phone, Website)</option>
                    <option value="extended-gemini">Extended (+ Address, Snippet, Date &amp; Optional Gemini)</option>
                  </select>
                </div>

                {outputMode === "extended-gemini" && (
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={includeGeminiFormulas}
                      onChange={(e) => setIncludeGeminiFormulas(e.target.checked)}
                    />
                    Auto-insert Office Gemini =AI() formulas (Category, ICP Fit, First Line)
                  </label>
                )}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Clay-Style Enrichment Stack (Plug-and-Play)
                </label>
                <div className="space-y-2">
                  {enrichers.map((enr) => (
                    <label
                      key={enr.id}
                      className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs ${
                        enr.enabled
                          ? "cursor-pointer border-slate-700 bg-slate-950/60"
                          : "cursor-not-allowed border-slate-800 opacity-45"
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={!enr.enabled}
                        checked={selectedEnrichers.includes(enr.id)}
                        onChange={() => toggleEnricher(enr.id)}
                        className="mt-0.5"
                      />
                      <div>
                        <div className="font-semibold text-slate-200">{enr.label}</div>
                        <div className="text-slate-400">{enr.costNote}</div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </form>

      {feedback && (
        <div className="mb-6 rounded-xl border border-slate-700 bg-slate-900 p-4 text-sm text-slate-200">
          {feedback}
        </div>
      )}

      {/* Live Run History */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">
          Recent Searches This Session
        </h2>
        {jobs.length === 0 ? (
          <p className="text-xs text-slate-500">
            No searches yet. Pick a team member above, type any business type + city (or click a Quick Search chip),
            and run a 10-lead pilot first.
          </p>
        ) : (
          <div className="space-y-2.5">
            {jobs.map((job) => (
              <div
                key={job.jobId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs"
              >
                <div>
                  <span className="font-semibold text-white">{job.query}</span>{" "}
                  <span className="text-slate-400">{job.location ? `in ${job.location}` : ""}</span>
                  <div className="text-slate-500">
                    Tab: <strong className="text-slate-300">{job.targetTab}</strong> · {job.provider}
                    {job.summary ? ` · ${job.summary}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {job.costUsd !== undefined && job.costUsd !== null && (
                    <span className="text-emerald-400">${job.costUsd.toFixed(4)}</span>
                  )}
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-medium ${
                      job.status === "SUCCEEDED"
                        ? "bg-emerald-950 text-emerald-400"
                        : job.status === "FAILED"
                        ? "bg-red-950 text-red-400"
                        : "bg-blue-950 text-blue-400"
                    }`}
                  >
                    {job.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
