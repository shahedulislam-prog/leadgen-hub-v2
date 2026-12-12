"use client";

import { useEffect, useRef, useState } from "react";

interface PluginMeta {
  id: string;
  label: string;
  description: string;
  costNote: string;
  enabled: boolean;
  defaultSelected?: boolean;
  supportsCustomActor?: boolean;
}

interface TeamProfile {
  id: string;
  name: string;
  vertical: string;
  sheetTab: string;
  dailyQuota: number;
  defaultScraperId: string;
  description: string;
  quickSearchChips: string[];
}

interface TokenStatus {
  index: number;
  masked: string;
  remainingUsd: number | null;
  healthy: boolean;
}

interface LeadRow {
  companyName: string;
  fullName: string;
  jobPosition: string;
  email: string;
  phone: string;
  websiteOrSubType: string;
}

interface JobItem {
  jobId: string;
  datasetId: string;
  scraperId: string;
  targetTab: string;
  query: string;
  location: string;
  provider: string;
  tokenIndex: number;
  maxResults: number;
  enricherIds: string[];
  outputMode: "clean-6-col" | "extended-gemini";
  includeGeminiFormulas: boolean;
  stage: "SCRAPING" | "ENRICHING_WRITING" | "DONE" | "FAILED";
  costUsd?: number | null;
  summary?: string;
  error?: string;
  leads?: LeadRow[];
}

export default function LeadGenHubV3() {
  const [pin, setPin] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [authError, setAuthError] = useState("");

  const [scrapers, setScrapers] = useState<PluginMeta[]>([]);
  const [enrichers, setEnrichers] = useState<PluginMeta[]>([]);
  const [destinations, setDestinations] = useState<{ id: string; label: string; enabled: boolean }[]>([]);
  const [profiles, setProfiles] = useState<TeamProfile[]>([]);
  const [tokenPool, setTokenPool] = useState<TokenStatus[]>([]);

  const [healthStatus, setHealthStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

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
  const [banner, setBanner] = useState<{ type: "info" | "error" | "success"; text: string } | null>(null);
  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [previewJobId, setPreviewJobId] = useState<string | null>(null);
  const finalizingIds = useRef<Set<string>>(new Set());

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

  async function runHealthCheck() {
    setCheckingHealth(true);
    try {
      const res = await fetch("/api/health", { headers: { "x-team-pin": pin } });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Health check failed");
      if (data.apify?.details) setTokenPool(data.apify.details);
      setHealthStatus({
        ok: Boolean(data.sheets?.ok),
        text: data.sheets?.ok
          ? `Google Sheets OK (${data.sheets.provider}) · Apify Pool: $${data.apify.totalRemainingUsd}`
          : `Google Sheets Error: ${data.sheets?.detail}`,
      });
    } catch (err) {
      setHealthStatus({ ok: false, text: err instanceof Error ? err.message : "Health check error" });
    } finally {
      setCheckingHealth(false);
    }
  }

  async function finalizeApifyJob(job: JobItem, datasetId: string, costUsd?: number | null) {
    if (finalizingIds.current.has(job.jobId)) return;
    finalizingIds.current.add(job.jobId);

    setJobs((prev) =>
      prev.map((j) =>
        j.jobId === job.jobId
          ? { ...j, datasetId, costUsd, stage: "ENRICHING_WRITING", summary: "Enriching websites & writing to Google Sheets..." }
          : j
      )
    );

    try {
      const res = await fetch("/api/jobs/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-team-pin": pin },
        body: JSON.stringify({
          scraperId: job.scraperId,
          datasetId,
          tokenIndex: job.tokenIndex,
          targetTab: job.targetTab,
          enricherIds: job.enricherIds,
          outputMode: job.outputMode,
          includeGeminiFormulas: job.includeGeminiFormulas,
          maxResults: job.maxResults,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Finalize failed");

      const written = data.writeResult?.writtenCount ?? 0;
      const dupes = data.writeResult?.skippedDuplicates ?? 0;
      const summary = `Scraped ${data.rawCount} -> Wrote ${written} new leads to ${job.targetTab} (${dupes} dupes skipped)`;

      setJobs((prev) =>
        prev.map((j) =>
          j.jobId === job.jobId
            ? {
                ...j,
                stage: data.sheetError && written === 0 ? "FAILED" : "DONE",
                summary,
                error: data.sheetError || undefined,
                leads: data.leads || [],
              }
            : j
        )
      );
      setPreviewJobId(job.jobId);
      setBanner({
        type: data.sheetError ? "error" : "success",
        text: data.sheetError ? `${summary} | Sheet Notice: ${data.sheetError}` : summary,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Finalize error";
      setJobs((prev) =>
        prev.map((j) => (j.jobId === job.jobId ? { ...j, stage: "FAILED", error: msg } : j))
      );
      setBanner({ type: "error", text: msg });
    }
  }

  // Poll SCRAPING jobs every 4 seconds, then deterministically call /api/jobs/finalize
  useEffect(() => {
    const scraping = jobs.filter((j) => j.stage === "SCRAPING");
    if (scraping.length === 0 || !unlocked) return;

    const timer = setInterval(async () => {
      for (const job of scraping) {
        try {
          const res = await fetch(
            `/api/jobs/status?runId=${encodeURIComponent(job.jobId)}&t=${job.tokenIndex}`,
            { headers: { "x-team-pin": pin } }
          );
          if (!res.ok) continue;
          const info = await res.json();

          if (info.status === "SUCCEEDED") {
            finalizeApifyJob(job, info.datasetId || job.datasetId, info.usageTotalUsd);
          } else if (info.status === "FAILED" || info.status === "ABORTED" || info.status === "TIMED-OUT") {
            setJobs((prev) =>
              prev.map((j) =>
                j.jobId === job.jobId
                  ? { ...j, stage: "FAILED", costUsd: info.usageTotalUsd, error: `Apify run ${info.status}` }
                  : j
              )
            );
          } else {
            setJobs((prev) =>
              prev.map((j) =>
                j.jobId === job.jobId
                  ? { ...j, costUsd: info.usageTotalUsd, summary: `Apify status: ${info.status}...` }
                  : j
              )
            );
          }
        } catch {
          // retry next tick
        }
      }
    }, 4000);

    return () => clearInterval(timer);
  }, [jobs, pin, unlocked]);

  const activeProfile = profiles.find((p) => p.id === selectedProfileId) || profiles[0];
  const activeScraper = scrapers.find((s) => s.id === scraperId);
  const activeDest = destinations.find((d) => d.enabled);
  const totalRemainingUsd = tokenPool.reduce((sum, t) => sum + (t.remainingUsd ?? 0), 0);
  const previewJob = jobs.find((j) => j.jobId === previewJobId) || jobs.find((j) => (j.leads?.length || 0) > 0);

  function downloadCsv(job: JobItem) {
    if (!job.leads || job.leads.length === 0) return;
    const headers = ["Company / Org Name", "Full Name", "Job Position", "Email Address", "Phone Number", "Website / Sub-Type"];
    const escape = (v: string) => `"${String(v || "").replace(/"/g, '""')}"`;
    const rows = [
      headers.join(","),
      ...job.leads.map((l) =>
        [l.companyName, l.fullName, l.jobPosition, l.email, l.phone, l.websiteOrSubType].map(escape).join(",")
      ),
    ];
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${job.targetTab}-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProfile || !query.trim()) return;

    setSubmitting(true);
    setBanner(null);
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

      const isSyncDone = data.status === "completed";
      const written = data.writeResult?.writtenCount ?? 0;
      const dupes = data.writeResult?.skippedDuplicates ?? 0;
      const summary = isSyncDone
        ? `Scraped ${data.rawCount ?? 0} -> Wrote ${written} new leads to ${activeProfile.sheetTab} (${dupes} dupes skipped)`
        : "Scraping on Apify... will auto-enrich & write to Google Sheets on completion.";

      const newJob: JobItem = {
        jobId: data.jobId,
        datasetId: data.datasetId || "",
        scraperId,
        targetTab: activeProfile.sheetTab,
        query: query.trim(),
        location: location.trim(),
        provider: data.provider,
        tokenIndex: data.tokenIndex ?? 0,
        maxResults,
        enricherIds: [...selectedEnrichers],
        outputMode,
        includeGeminiFormulas: outputMode === "extended-gemini" && includeGeminiFormulas,
        stage: isSyncDone ? (data.sheetError && written === 0 ? "FAILED" : "DONE") : "SCRAPING",
        summary,
        error: data.sheetError || undefined,
        leads: data.leads || [],
      };

      setJobs((prev) => [newJob, ...prev]);
      if (isSyncDone) setPreviewJobId(newJob.jobId);
      setBanner({
        type: data.sheetError ? "error" : isSyncDone ? "success" : "info",
        text: data.sheetError ? `${summary} | Sheet Error: ${data.sheetError}` : summary,
      });
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "Request failed" });
    } finally {
      setSubmitting(false);
    }
  }

  if (!unlocked) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-2xl">
          <h1 className="text-2xl font-bold text-white">LeadGen Hub v3</h1>
          <p className="mt-2 text-sm text-slate-400">Enter your team PIN to search, preview &amp; sync leads to Google Sheets.</p>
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
            <button type="submit" className="w-full rounded-xl bg-blue-600 py-3 font-semibold text-white hover:bg-blue-500">
              Unlock Team Search
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      {/* Header + 1-Click Diagnostics */}
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-white">LeadGen Hub v3</h1>
          <p className="text-xs text-slate-400">
            Zero-Webhook Deterministic Pipeline · Sheets:{" "}
            <span className={activeDest ? "text-emerald-400" : "text-amber-400"}>
              {activeDest ? activeDest.label : "Not configured"}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-300">
            Apify Pool: <strong className="text-emerald-400">${totalRemainingUsd.toFixed(2)}</strong> ({tokenPool.length} slot{tokenPool.length === 1 ? "" : "s"})
          </span>
          <button
            type="button"
            onClick={runHealthCheck}
            disabled={checkingHealth}
            className="rounded-full border border-blue-500/50 bg-blue-950/60 px-3 py-1.5 font-medium text-blue-300 hover:bg-blue-900/60"
          >
            {checkingHealth ? "Testing..." : "Test Google Sheet Connection"}
          </button>
        </div>
      </header>

      {healthStatus && (
        <div
          className={`mb-5 rounded-xl border p-3.5 text-xs ${
            healthStatus.ok
              ? "border-emerald-700 bg-emerald-950/40 text-emerald-300"
              : "border-red-700 bg-red-950/50 text-red-300"
          }`}
        >
          {healthStatus.text}
        </div>
      )}

      {/* 5 Rep Selector */}
      <section className="mb-5">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
          1. Pick Team Member (auto-deduped across all 5 tabs via Master_Seen_Log)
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
                  const preferred = scrapers.find((s) => s.id === p.defaultScraperId && s.enabled);
                  if (preferred) setScraperId(preferred.id);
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

      {/* Google Maps-Style Search Bar */}
      <form onSubmit={handleSearch} className="mb-6 rounded-2xl border border-slate-700 bg-slate-900/90 p-5 shadow-xl">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-5">
            <label className="mb-1 block text-xs font-medium text-slate-400">What type of business or org?</label>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. HVAC contractor, Property preservation, Community Foundation..."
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
              {submitting ? "Working..." : "Find Leads"}
            </button>
          </div>
        </div>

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

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 text-xs">
          <div className="text-slate-400">
            Active Source: <strong className="text-white">{activeScraper?.label}</strong>
          </div>
          <button
            type="button"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="font-medium text-blue-400 hover:text-blue-300"
          >
            {showAdvanced ? "Hide" : "Change"} Scraper, Enrichment &amp; Gemini Options ({selectedEnrichers.length} active)
          </button>
        </div>

        {showAdvanced && (
          <div className="mt-4 grid gap-4 border-t border-slate-800/70 pt-4 md:grid-cols-2">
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
                  Auto-insert Office Gemini =AI() formulas
                </label>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">Clay-Style Enrichment Stack</label>
              <div className="space-y-2">
                {enrichers.map((enr) => (
                  <label
                    key={enr.id}
                    className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs ${
                      enr.enabled ? "cursor-pointer border-slate-700 bg-slate-950/60" : "cursor-not-allowed border-slate-800 opacity-45"
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={!enr.enabled}
                      checked={selectedEnrichers.includes(enr.id)}
                      onChange={() =>
                        setSelectedEnrichers((prev) =>
                          prev.includes(enr.id) ? prev.filter((x) => x !== enr.id) : [...prev, enr.id]
                        )
                      }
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
      </form>

      {banner && (
        <div
          className={`mb-6 rounded-xl border p-4 text-sm ${
            banner.type === "error"
              ? "border-red-700 bg-red-950/50 text-red-200"
              : banner.type === "success"
              ? "border-emerald-700 bg-emerald-950/40 text-emerald-200"
              : "border-blue-700 bg-blue-950/40 text-blue-200"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Live Run History */}
      <section className="mb-6 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">Recent Searches</h2>
        {jobs.length === 0 ? (
          <p className="text-xs text-slate-500">
            Click <strong>Test Google Sheet Connection</strong> above first, then run a 10-lead pilot search.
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
                  <div className="text-slate-400">
                    Tab: <strong className="text-slate-200">{job.targetTab}</strong> · {job.provider}
                  </div>
                  {job.summary && <div className="mt-0.5 text-slate-300">{job.summary}</div>}
                  {job.error && <div className="mt-0.5 text-red-400">{job.error}</div>}
                </div>
                <div className="flex items-center gap-2">
                  {job.costUsd !== undefined && job.costUsd !== null && (
                    <span className="text-emerald-400">${job.costUsd.toFixed(4)}</span>
                  )}
                  {(job.leads?.length || 0) > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => setPreviewJobId(job.jobId)}
                        className="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
                      >
                        View ({job.leads!.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadCsv(job)}
                        className="rounded-lg border border-emerald-700 bg-emerald-950/50 px-2.5 py-1 text-emerald-300 hover:bg-emerald-900/50"
                      >
                        CSV
                      </button>
                    </>
                  )}
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-medium ${
                      job.stage === "DONE"
                        ? "bg-emerald-950 text-emerald-400"
                        : job.stage === "FAILED"
                        ? "bg-red-950 text-red-400"
                        : "bg-blue-950 text-blue-400"
                    }`}
                  >
                    {job.stage}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Instant 6-Column Live Leads Preview Table */}
      {previewJob && previewJob.leads && previewJob.leads.length > 0 && (
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Live Preview — {previewJob.targetTab} ({previewJob.leads.length} leads)
            </h2>
            <button
              type="button"
              onClick={() => downloadCsv(previewJob)}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              Download CSV Backup
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">Company / Org Name</th>
                  <th className="py-2 pr-3">Full Name</th>
                  <th className="py-2 pr-3">Job Position</th>
                  <th className="py-2 pr-3">Email Address</th>
                  <th className="py-2 pr-3">Phone Number</th>
                  <th className="py-2">Website / Sub-Type</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {previewJob.leads.map((l, idx) => (
                  <tr key={idx} className="hover:bg-slate-800/30">
                    <td className="py-2 pr-3 font-medium text-white">{l.companyName}</td>
                    <td className="py-2 pr-3 text-slate-300">{l.fullName}</td>
                    <td className="py-2 pr-3 text-slate-300">{l.jobPosition}</td>
                    <td className="py-2 pr-3 text-emerald-300">{l.email}</td>
                    <td className="py-2 pr-3 text-slate-300">{l.phone}</td>
                    <td className="max-w-[220px] truncate py-2 text-blue-300">{l.websiteOrSubType}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}
