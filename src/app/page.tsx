"use client";

import { useEffect, useMemo, useRef, useState } from "react";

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
  writtenCount?: number;
  rawCount?: number;
  summary?: string;
  error?: string;
  leads?: LeadRow[];
  createdAt?: string;
}

const VERTICAL_DOT: Record<string, { bg: string; ring: string; placeholder: string }> = {
  enterprise: {
    bg: "#D93855",
    ring: "rgba(217, 56, 85, 0.22)",
    placeholder: "e.g. HVAC contractor, Dental clinic, Accounting firm...",
  },
  "real-estate": {
    bg: "#F27D65",
    ring: "rgba(242, 125, 101, 0.24)",
    placeholder: "e.g. Property preservation, HOA management, Architecture...",
  },
  nonprofit: {
    bg: "#15996F",
    ring: "rgba(21, 153, 111, 0.22)",
    placeholder: "e.g. Community Foundation, Workforce Development, STEM...",
  },
};

function cleanDisplayValue(val: string): { main: string; tag: string | null } {
  const m = val.match(/^(.*?)\s*(\[(?:Role Email|HQ|UNVERIFIED[^\]]*)\])$/);
  if (m) return { main: m[1].trim(), tag: m[2] };
  return { main: val, tag: null };
}

export default function LeadGenHubStudio() {
  const [theme, setTheme] = useState<"cream" | "cherry">("cream");
  const [pin, setPin] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [authError, setAuthError] = useState("");
  const [unlocking, setUnlocking] = useState(false);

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

  const [tableFilter, setTableFilter] = useState<"all" | "email" | "leader">("all");
  const [tableSearch, setTableSearch] = useState("");
  const [copiedCell, setCopiedCell] = useState<string | null>(null);

  const finalizingIds = useRef<Set<string>>(new Set());
  const queryInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const savedTheme = localStorage.getItem("leadgen_theme");
    if (savedTheme === "cherry" || savedTheme === "cream") {
      setTheme(savedTheme);
      document.documentElement.setAttribute("data-theme", savedTheme);
    } else {
      document.documentElement.setAttribute("data-theme", "cream");
    }
  }, []);

  function toggleTheme() {
    const next = theme === "cream" ? "cherry" : "cream";
    setTheme(next);
    localStorage.setItem("leadgen_theme", next);
    document.documentElement.setAttribute("data-theme", next);
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!unlocked) return;
      const target = e.target as HTMLElement | null;
      const isTyping =
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        queryInputRef.current?.focus();
        queryInputRef.current?.select();
      } else if (e.key === "/" && !isTyping) {
        e.preventDefault();
        queryInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [unlocked]);

  async function loadWorkspace(enteredPin: string) {
    setAuthError("");
    setUnlocking(true);
    try {
      const res = await fetch("/api/plugins", { headers: { "x-team-pin": enteredPin } });
      if (!res.ok) {
        setAuthError("Invalid Team PIN. Double-check with your workspace admin.");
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
    } finally {
      setUnlocking(false);
    }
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
          ? `${data.sheets.detail} · Apify Pool: $${Number(data.apify.totalRemainingUsd).toFixed(3)}`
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
          ? { ...j, datasetId, costUsd, stage: "ENRICHING_WRITING", summary: "Enriching websites & syncing to Google Sheets..." }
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
      const summary = `Scraped ${data.rawCount} → Wrote ${written} new leads to ${job.targetTab} (${dupes} dupes skipped)`;

      setJobs((prev) =>
        prev.map((j) =>
          j.jobId === job.jobId
            ? {
                ...j,
                stage: data.sheetError && written === 0 ? "FAILED" : "DONE",
                writtenCount: written,
                rawCount: data.rawCount ?? 0,
                summary,
                error: data.sheetError || undefined,
                leads: data.leads || [],
              }
            : j
        )
      );
      setPreviewJobId(job.jobId);
      setTableFilter("all");
      setTableSearch("");
      setBanner({
        type: data.sheetError ? "error" : "success",
        text: data.sheetError ? `${summary} · ${data.sheetError}` : summary,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Finalize error";
      setJobs((prev) =>
        prev.map((j) => (j.jobId === job.jobId ? { ...j, stage: "FAILED", error: msg } : j))
      );
      setBanner({ type: "error", text: msg });
    }
  }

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
                  ? { ...j, costUsd: info.usageTotalUsd, summary: `Scraping listings on Apify (${info.status})...` }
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

  async function retrySyncToSheet(job: JobItem) {
    if (!job.leads || job.leads.length === 0) return;
    setBanner({ type: "info", text: `Syncing ${job.leads.length} leads to "${job.targetTab}"...` });
    try {
      const res = await fetch("/api/jobs/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-team-pin": pin },
        body: JSON.stringify({
          targetTab: job.targetTab,
          outputMode: job.outputMode,
          includeGeminiFormulas: job.includeGeminiFormulas,
          leads: job.leads,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Sync failed");
      const written = data.writeResult?.writtenCount ?? 0;
      const dupes = data.writeResult?.skippedDuplicates ?? 0;
      const msg = `Synced ${written} new leads to ${job.targetTab} (${dupes} dupes skipped)`;
      setJobs((prev) =>
        prev.map((j) =>
          j.jobId === job.jobId ? { ...j, stage: "DONE", writtenCount: written, error: undefined, summary: msg } : j
        )
      );
      setBanner({ type: "success", text: msg });
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "Sync failed" });
    }
  }

  function downloadCsv(job: JobItem) {
    if (!job.leads || job.leads.length === 0) return;
    const headers = [
      "Company / Org Name",
      "Full Name",
      "Job Position",
      "Email Address",
      "Phone Number",
      "Website / Sub-Type",
    ];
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

  async function copyValue(cellKey: string, rawVal: string) {
    const clean = cleanDisplayValue(rawVal).main;
    if (!clean || clean === "[UNVERIFIED]") return;
    try {
      await navigator.clipboard.writeText(clean);
      setCopiedCell(cellKey);
      setTimeout(() => setCopiedCell((cur) => (cur === cellKey ? null : cur)), 1400);
    } catch {
      // clipboard unavailable
    }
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
        ? `Scraped ${data.rawCount ?? 0} → Wrote ${written} new leads to ${activeProfile.sheetTab} (${dupes} dupes skipped)`
        : "Scraping on Apify — auto-enriching & syncing to Sheets once complete.";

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
        writtenCount: isSyncDone ? written : undefined,
        rawCount: data.rawCount ?? undefined,
        summary,
        error: data.sheetError || undefined,
        leads: data.leads || [],
        createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };

      setJobs((prev) => [newJob, ...prev]);
      if (isSyncDone) {
        setPreviewJobId(newJob.jobId);
        setTableFilter("all");
        setTableSearch("");
      }
      setBanner({
        type: data.sheetError ? "error" : isSyncDone ? "success" : "info",
        text: data.sheetError ? `${summary} · ${data.sheetError}` : summary,
      });
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "Request failed" });
    } finally {
      setSubmitting(false);
    }
  }

  const activeProfile = profiles.find((p) => p.id === selectedProfileId) || profiles[0];
  const activeScraper = scrapers.find((s) => s.id === scraperId);
  const activeDest = destinations.find((d) => d.enabled);
  const totalRemainingUsd = tokenPool.reduce((sum, t) => sum + (t.remainingUsd ?? 0), 0);
  const previewJob = jobs.find((j) => j.jobId === previewJobId) || jobs.find((j) => (j.leads?.length || 0) > 0);

  const sessionStats = useMemo(() => {
    const found = jobs.reduce((s, j) => s + (j.leads?.length || 0), 0);
    const synced = jobs.reduce((s, j) => s + (j.writtenCount || 0), 0);
    return { found, synced };
  }, [jobs]);

  const filteredLeads = useMemo(() => {
    const list = previewJob?.leads || [];
    const term = tableSearch.trim().toLowerCase();
    return list.filter((l) => {
      if (tableFilter === "email" && (!l.email || l.email.includes("[UNVERIFIED]"))) return false;
      if (tableFilter === "leader" && (!l.fullName || l.fullName.includes("[UNVERIFIED]"))) return false;
      if (!term) return true;
      return [l.companyName, l.fullName, l.jobPosition, l.email, l.phone, l.websiteOrSubType]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [previewJob, tableFilter, tableSearch]);

  const activeVerticalMeta = VERTICAL_DOT[activeProfile?.vertical || "enterprise"] || VERTICAL_DOT.enterprise;

  if (!unlocked) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-12">
        <div
          className="relative overflow-hidden rounded-[26px] border p-8 shadow-gelato-lg transition-all"
          style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" }}
        >
          <div
            className="absolute inset-x-0 top-0 h-1.5"
            style={{ background: "linear-gradient(90deg, #D93855 0%, #FF8FA3 55%, #FFD6A5 100%)" }}
          />

          <div className="mb-6 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div
                className="flex h-11 w-11 items-center justify-center rounded-2xl text-white shadow-berry-cta"
                style={{ backgroundColor: "var(--accent-primary)" }}
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z" />
                </svg>
              </div>
              <div>
                <h1 className="font-display text-2xl font-bold tracking-tight" style={{ color: "var(--ink-primary)" }}>
                  LeadGen Hub
                </h1>
                <p className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  v3.1 · STUDIO PIPELINE
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              title="Toggle Cream / Dark Cherry theme"
              className="flex h-9 w-9 items-center justify-center rounded-full border transition hover:scale-105 active:scale-95"
              style={{
                backgroundColor: "var(--bg-subtle)",
                borderColor: "var(--border-hairline)",
                color: "var(--ink-secondary)",
              }}
            >
              {theme === "cream" ? (
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
                </svg>
              ) : (
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="4" />
                  <path strokeLinecap="round" d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                </svg>
              )}
            </button>
          </div>

          <p className="text-sm leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
            Enter your team access PIN to scrape, verify, and sync clean B2B leads straight into your master Google Sheet.
          </p>

          <form
            className="mt-6 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              loadWorkspace(pin);
            }}
          >
            <div>
              <label className="mb-1.5 block text-xs font-semibold" style={{ color: "var(--ink-secondary)" }}>
                Team PIN
              </label>
              <input
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="••••••••"
                autoFocus
                className="h-[46px] w-full rounded-xl border px-4 text-sm outline-none transition"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--ink-primary)",
                }}
                onFocus={(e) => {
                  e.currentTarget.style.borderColor = "var(--accent-primary)";
                  e.currentTarget.style.boxShadow = "0 0 0 4px var(--accent-ring)";
                }}
                onBlur={(e) => {
                  e.currentTarget.style.borderColor = "var(--border-hairline)";
                  e.currentTarget.style.boxShadow = "none";
                }}
                required
              />
            </div>

            {authError && (
              <div
                className="rounded-xl border px-3.5 py-2.5 text-xs font-medium"
                style={{
                  backgroundColor: "var(--cherry-bg)",
                  borderColor: "var(--cherry-border)",
                  color: "var(--cherry-ink)",
                }}
              >
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={unlocking}
              className="flex h-[46px] w-full items-center justify-center gap-2 rounded-xl font-display text-sm font-semibold text-white shadow-berry-cta transition hover:brightness-105 active:scale-[0.985] disabled:opacity-60"
              style={{ backgroundColor: "var(--accent-primary)" }}
            >
              {unlocking ? "Unlocking workspace..." : "Unlock Team Workspace"}
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14m-6-6l6 6-6 6" />
              </svg>
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen pb-16">
      <header
        className="sticky top-0 z-30 border-b backdrop-blur-md"
        style={{ backgroundColor: "var(--header-bg)", borderColor: "var(--border-hairline)" }}
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-pill-active"
              style={{ backgroundColor: "var(--accent-primary)" }}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-display text-lg font-bold tracking-tight sm:text-xl" style={{ color: "var(--ink-primary)" }}>
                  LeadGen Hub
                </h1>
                <span
                  className="rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold"
                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-soft-ink)" }}
                >
                  v3.1
                </span>
              </div>
              <p className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                Zero-Webhook Pipeline ·{" "}
                <span className="font-medium" style={{ color: activeDest ? "var(--mint-ink)" : "var(--peach-ink)" }}>
                  {activeDest ? activeDest.label : "Sheet not configured"}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="flex h-9 items-center gap-2 rounded-full border px-3.5 text-xs"
              style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" }}
            >
              <span
                className="h-2 w-2 rounded-full animate-soft-pulse"
                style={{ backgroundColor: totalRemainingUsd >= 0.05 ? "#15996F" : "#D93855" }}
              />
              <span style={{ color: "var(--ink-secondary)" }}>Apify Pool</span>
              <span className="font-mono font-semibold tabular-nums" style={{ color: "var(--mint-ink)" }}>
                ${totalRemainingUsd.toFixed(2)}
              </span>
              <span className="hidden font-mono text-[10px] sm:inline" style={{ color: "var(--ink-muted)" }}>
                ({tokenPool.length} {tokenPool.length === 1 ? "slot" : "slots"})
              </span>
            </div>

            <button
              type="button"
              onClick={runHealthCheck}
              disabled={checkingHealth}
              className="flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition hover:brightness-95 active:scale-[0.98] disabled:opacity-60"
              style={{
                backgroundColor: "var(--accent-soft)",
                borderColor: "var(--border-strong)",
                color: "var(--accent-soft-ink)",
              }}
            >
              <svg
                className={`h-3.5 w-3.5 ${checkingHealth ? "animate-spin" : ""}`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 12a8 8 0 0114.93-4M20 12a8 8 0 01-14.93 4" />
              </svg>
              {checkingHealth ? "Checking..." : "Test Sheet"}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              title={theme === "cream" ? "Switch to Dark Cherry mode" : "Switch to Strawberry Cream mode"}
              className="flex h-9 w-9 items-center justify-center rounded-full border transition hover:scale-105 active:scale-95"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-hairline)",
                color: "var(--ink-secondary)",
              }}
            >
              {theme === "cream" ? (
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
                </svg>
              ) : (
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="4" />
                  <path strokeLinecap="round" d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:px-6">
        {healthStatus && (
          <div
            className="flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium shadow-gelato"
            style={{
              backgroundColor: healthStatus.ok ? "var(--mint-bg)" : "var(--cherry-bg)",
              borderColor: healthStatus.ok ? "var(--mint-border)" : "var(--cherry-border)",
              color: healthStatus.ok ? "var(--mint-ink)" : "var(--cherry-ink)",
            }}
          >
            <div className="flex items-center gap-2.5">
              <span
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
                style={{
                  backgroundColor: healthStatus.ok ? "rgba(14,107,79,0.14)" : "rgba(176,30,58,0.14)",
                }}
              >
                {healthStatus.ok ? "✓" : "!"}
              </span>
              <span className="tabular-nums">{healthStatus.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setHealthStatus(null)}
              className="rounded-lg px-2 py-0.5 text-[11px] opacity-70 transition hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        )}

        <section className="grid grid-cols-3 gap-3">
          {[
            {
              label: "Active Sheet Tab",
              value: activeProfile?.sheetTab || "Enterprise_1",
              sub: `${activeProfile?.dailyQuota || 50} daily target`,
              mono: true,
            },
            {
              label: "Session Synced",
              value: `${sessionStats.synced}`,
              sub: `${sessionStats.found} previewed in session`,
              mono: true,
            },
            {
              label: "Enrichment Guard",
              value: `${selectedEnrichers.length} Active`,
              sub: "Anti-placeholder + MX verified",
              mono: false,
            },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-2xl border px-4 py-3 shadow-gelato transition"
              style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" }}
            >
              <div className="text-[11px] font-medium" style={{ color: "var(--ink-muted)" }}>
                {kpi.label}
              </div>
              <div
                className={`mt-1 truncate text-base font-bold sm:text-lg tabular-nums ${
                  kpi.mono ? "font-mono" : "font-display"
                }`}
                style={{ color: "var(--ink-primary)" }}
              >
                {kpi.value}
              </div>
              <div className="mt-0.5 hidden truncate text-[11px] sm:block" style={{ color: "var(--ink-secondary)" }}>
                {kpi.sub}
              </div>
            </div>
          ))}
        </section>

        <section>
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className="flex h-5 w-5 items-center justify-center rounded-full font-mono text-[10px] font-bold"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-soft-ink)" }}
              >
                1
              </span>
              <h2 className="font-display text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
                Select Team Member
              </h2>
            </div>
            <span className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
              Cross-rep deduped via Master_Seen_Log
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            {profiles.map((p) => {
              const active = p.id === selectedProfileId;
              const dot = VERTICAL_DOT[p.vertical] || VERTICAL_DOT.enterprise;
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
                  className={`group relative flex flex-col items-start rounded-2xl border p-3.5 text-left transition-all duration-150 active:scale-[0.985] ${
                    active ? "shadow-pill-active" : "shadow-gelato hover:-translate-y-0.5"
                  }`}
                  style={{
                    backgroundColor: active ? "var(--accent-primary)" : "var(--bg-surface)",
                    borderColor: active ? "var(--accent-primary)" : "var(--border-hairline)",
                    color: active ? "#ffffff" : "var(--ink-primary)",
                  }}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{
                        backgroundColor: active ? "#FFF4F7" : dot.bg,
                        boxShadow: active ? "0 0 0 3px rgba(255,255,255,0.22)" : `0 0 0 3px ${dot.ring}`,
                      }}
                    />
                    <span
                      className="rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium"
                      style={{
                        backgroundColor: active ? "rgba(255,255,255,0.18)" : "var(--bg-subtle)",
                        color: active ? "#ffffff" : "var(--ink-muted)",
                      }}
                    >
                      {p.dailyQuota}/d
                    </span>
                  </div>
                  <div className="mt-2.5 font-display text-sm font-semibold leading-snug">{p.name}</div>
                  <div
                    className="mt-0.5 truncate font-mono text-[11px]"
                    style={{ color: active ? "rgba(255,255,255,0.85)" : "var(--ink-muted)" }}
                  >
                    → {p.sheetTab}
                  </div>
                </button>
              );
            })}
          </div>
          {activeProfile && (
            <p className="mt-2.5 text-xs" style={{ color: "var(--ink-secondary)" }}>
              {activeProfile.description}
            </p>
          )}
        </section>

        <form
          onSubmit={handleSearch}
          className="rounded-[22px] border p-5 shadow-gelato-lg sm:p-6"
          style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" }}
        >
          <div className="grid gap-3.5 md:grid-cols-12">
            <div className="md:col-span-5">
              <label className="mb-1.5 flex items-center justify-between text-xs font-semibold" style={{ color: "var(--ink-secondary)" }}>
                <span>Business Type or Organization</span>
                <kbd
                  className="hidden rounded border px-1.5 py-0.5 font-mono text-[10px] sm:inline-block"
                  style={{
                    backgroundColor: "var(--bg-subtle)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--ink-muted)",
                  }}
                >
                  ⌘K
                </kbd>
              </label>
              <div className="relative">
                <svg
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
                  style={{ color: "var(--ink-muted)" }}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path strokeLinecap="round" d="M20 20l-3.5-3.5" />
                </svg>
                <input
                  ref={queryInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={activeVerticalMeta.placeholder}
                  className="h-[46px] w-full rounded-xl border pl-10 pr-4 text-sm outline-none transition"
                  style={{
                    backgroundColor: "var(--bg-input)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--ink-primary)",
                  }}
                  onFocus={(e) => {
                    e.currentTarget.style.borderColor = "var(--accent-primary)";
                    e.currentTarget.style.boxShadow = "0 0 0 4px var(--accent-ring)";
                  }}
                  onBlur={(e) => {
                    e.currentTarget.style.borderColor = "var(--border-hairline)";
                    e.currentTarget.style.boxShadow = "none";
                  }}
                  required
                />
              </div>
            </div>

            <div className="md:col-span-3">
              <label className="mb-1.5 block text-xs font-semibold" style={{ color: "var(--ink-secondary)" }}>
                Location (City, State or USA)
              </label>
              <div className="relative">
                <svg
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
                  style={{ color: "var(--ink-muted)" }}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 21s7-5.686 7-11a7 7 0 10-14 0c0 5.314 7 11 7 11z" />
                  <circle cx="12" cy="10" r="2.5" />
                </svg>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Dallas, TX"
                  className="h-[46px] w-full rounded-xl border pl-10 pr-3.5 text-sm outline-none transition"
                  style={{
                    backgroundColor: "var(--bg-input)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--ink-primary)",
                  }}
                  onFocus={(e) => {
                    e.currentTarget.style.borderColor = "var(--accent-primary)";
                    e.currentTarget.style.boxShadow = "0 0 0 4px var(--accent-ring)";
                  }}
                  onBlur={(e) => {
                    e.currentTarget.style.borderColor = "var(--border-hairline)";
                    e.currentTarget.style.boxShadow = "none";
                  }}
                />
              </div>
            </div>

            <div className="md:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold" style={{ color: "var(--ink-secondary)" }}>
                Lead Volume
              </label>
              <div className="relative">
                <select
                  value={maxResults}
                  onChange={(e) => setMaxResults(Number(e.target.value))}
                  className="h-[46px] w-full appearance-none rounded-xl border pl-3.5 pr-9 font-mono text-xs font-medium tabular-nums outline-none transition"
                  style={{
                    backgroundColor: "var(--bg-input)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--ink-primary)",
                  }}
                >
                  <option value={10}>10 (Pilot)</option>
                  <option value={25}>25 Leads</option>
                  <option value={50}>50 (Daily)</option>
                  <option value={75}>75 Leads</option>
                  <option value={100}>100 (Cap)</option>
                </select>
                <svg
                  className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2"
                  style={{ color: "var(--ink-muted)" }}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
                </svg>
              </div>
            </div>

            <div className="flex items-end md:col-span-2">
              <button
                type="submit"
                disabled={submitting}
                className="flex h-[46px] w-full items-center justify-center gap-2 rounded-xl font-display text-sm font-semibold text-white shadow-berry-cta transition hover:brightness-105 active:scale-[0.985] disabled:opacity-55"
                style={{ backgroundColor: "var(--accent-primary)" }}
              >
                {submitting ? (
                  <>
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                    Running
                  </>
                ) : (
                  <>
                    Find Leads
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14m-6-6l6 6-6 6" />
                    </svg>
                  </>
                )}
              </button>
            </div>
          </div>

          {activeProfile && (
            <div className="mt-4 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-medium" style={{ color: "var(--ink-muted)" }}>
                Quick picks:
              </span>
              {activeProfile.quickSearchChips.map((chip) => {
                const isSelected = query.trim().toLowerCase() === chip.toLowerCase();
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setQuery(chip)}
                    className="rounded-full border px-3 py-1 text-xs font-medium transition active:scale-[0.97]"
                    style={{
                      backgroundColor: isSelected ? "var(--accent-soft)" : "var(--bg-subtle)",
                      borderColor: isSelected ? "var(--accent-primary)" : "var(--border-hairline)",
                      color: isSelected ? "var(--accent-soft-ink)" : "var(--ink-secondary)",
                    }}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>
          )}

          <div
            className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3.5 text-xs"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div className="flex items-center gap-2" style={{ color: "var(--ink-secondary)" }}>
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--accent-primary)" }} />
              <span>Source:</span>
              <strong className="font-semibold" style={{ color: "var(--ink-primary)" }}>
                {activeScraper?.label}
              </strong>
            </div>
            <button
              type="button"
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition"
              style={{
                backgroundColor: showAdvanced ? "var(--accent-soft)" : "transparent",
                color: "var(--accent-soft-ink)",
              }}
            >
              <span>
                {showAdvanced ? "Hide" : "Configure"} Pipeline ({selectedEnrichers.length} enrichers)
              </span>
              <svg
                className={`h-3.5 w-3.5 transition-transform duration-200 ${showAdvanced ? "rotate-180" : ""}`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.3"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
              </svg>
            </button>
          </div>

          {showAdvanced && (
            <div
              className="mt-4 grid gap-5 rounded-2xl border p-4 md:grid-cols-2"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-hairline)" }}
            >
              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold" style={{ color: "var(--ink-primary)" }}>
                    Data Source / Scraper
                  </label>
                  <div className="relative">
                    <select
                      value={scraperId}
                      onChange={(e) => setScraperId(e.target.value)}
                      className="h-10 w-full appearance-none rounded-xl border pl-3 pr-9 text-xs font-medium outline-none"
                      style={{
                        backgroundColor: "var(--bg-surface)",
                        borderColor: "var(--border-hairline)",
                        color: "var(--ink-primary)",
                      }}
                    >
                      {scrapers.map((s) => (
                        <option key={s.id} value={s.id} disabled={!s.enabled}>
                          {s.label} {s.enabled ? "" : "(Set ENV key)"}
                        </option>
                      ))}
                    </select>
                    <svg
                      className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                      style={{ color: "var(--ink-muted)" }}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
                    </svg>
                  </div>
                  {activeScraper && (
                    <p className="mt-1.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
                      {activeScraper.costNote}
                    </p>
                  )}
                </div>

                {activeScraper?.supportsCustomActor && (
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold" style={{ color: "var(--ink-primary)" }}>
                      Custom Apify Actor ID
                    </label>
                    <input
                      type="text"
                      value={customActorId}
                      onChange={(e) => setCustomActorId(e.target.value)}
                      placeholder="username~actor-name"
                      className="h-10 w-full rounded-xl border px-3 font-mono text-xs outline-none"
                      style={{
                        backgroundColor: "var(--bg-surface)",
                        borderColor: "var(--border-hairline)",
                        color: "var(--ink-primary)",
                      }}
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1.5 block text-xs font-semibold" style={{ color: "var(--ink-primary)" }}>
                    Google Sheet Column Schema
                  </label>
                  <div className="relative">
                    <select
                      value={outputMode}
                      onChange={(e) => setOutputMode(e.target.value as "clean-6-col" | "extended-gemini")}
                      className="h-10 w-full appearance-none rounded-xl border pl-3 pr-9 text-xs font-medium outline-none"
                      style={{
                        backgroundColor: "var(--bg-surface)",
                        borderColor: "var(--border-hairline)",
                        color: "var(--ink-primary)",
                      }}
                    >
                      <option value="clean-6-col">6 Clean Columns (Company, Name, Position, Email, Phone, Website)</option>
                      <option value="extended-gemini">Extended (+ Address, Snippet, Date &amp; Optional Gemini)</option>
                    </select>
                    <svg
                      className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                      style={{ color: "var(--ink-muted)" }}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
                    </svg>
                  </div>
                </div>

                {outputMode === "extended-gemini" && (
                  <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium" style={{ color: "var(--ink-primary)" }}>
                    <input
                      type="checkbox"
                      checked={includeGeminiFormulas}
                      onChange={(e) => setIncludeGeminiFormulas(e.target.checked)}
                      className="h-4 w-4 rounded accent-[#D93855]"
                    />
                    Auto-insert Google Sheets Gemini =AI() formulas
                  </label>
                )}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold" style={{ color: "var(--ink-primary)" }}>
                  Clay-Style Enrichment Stack
                </label>
                <div className="space-y-2">
                  {enrichers.map((enr) => {
                    const checked = selectedEnrichers.includes(enr.id);
                    return (
                      <button
                        key={enr.id}
                        type="button"
                        disabled={!enr.enabled}
                        onClick={() =>
                          setSelectedEnrichers((prev) =>
                            prev.includes(enr.id) ? prev.filter((x) => x !== enr.id) : [...prev, enr.id]
                          )
                        }
                        className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition ${
                          enr.enabled ? "cursor-pointer active:scale-[0.99]" : "cursor-not-allowed opacity-45"
                        }`}
                        style={{
                          backgroundColor: "var(--bg-surface)",
                          borderColor: checked ? "var(--accent-primary)" : "var(--border-hairline)",
                        }}
                      >
                        <span
                          className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border text-[10px] font-bold transition"
                          style={{
                            backgroundColor: checked ? "var(--accent-primary)" : "transparent",
                            borderColor: checked ? "var(--accent-primary)" : "var(--border-strong)",
                            color: "#ffffff",
                          }}
                        >
                          {checked ? "✓" : ""}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold" style={{ color: "var(--ink-primary)" }}>
                            {enr.label}
                          </div>
                          <div className="mt-0.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
                            {enr.costNote}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </form>

        {banner && (
          <div
            className="flex items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 text-xs font-medium shadow-gelato sm:text-sm"
            style={{
              backgroundColor:
                banner.type === "error"
                  ? "var(--cherry-bg)"
                  : banner.type === "success"
                  ? "var(--mint-bg)"
                  : "var(--accent-soft)",
              borderColor:
                banner.type === "error"
                  ? "var(--cherry-border)"
                  : banner.type === "success"
                  ? "var(--mint-border)"
                  : "var(--border-strong)",
              color:
                banner.type === "error"
                  ? "var(--cherry-ink)"
                  : banner.type === "success"
                  ? "var(--mint-ink)"
                  : "var(--accent-soft-ink)",
            }}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="shrink-0 rounded-lg px-2 py-0.5 text-xs opacity-70 hover:opacity-100"
            >
              ✕
            </button>
          </div>
        )}

        <section
          className="rounded-[22px] border p-5 shadow-gelato"
          style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" }}
        >
          <div className="mb-3.5 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold" style={{ color: "var(--ink-primary)" }}>
              Pipeline Activity
            </h2>
            <span className="font-mono text-[11px] tabular-nums" style={{ color: "var(--ink-muted)" }}>
              {jobs.length} {jobs.length === 1 ? "run" : "runs"} this session
            </span>
          </div>

          {jobs.length === 0 ? (
            <div
              className="flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-8 text-center"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-strong)" }}
            >
              <div
                className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-2xl"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-soft-ink)" }}
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z" />
                </svg>
              </div>
              <p className="font-display text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
                Ready for your first lead pull
              </p>
              <p className="mt-1 max-w-md text-xs" style={{ color: "var(--ink-secondary)" }}>
                Pick a team member above, click a quick search chip, and hit <strong>Find Leads</strong>. Results will appear live here and sync automatically to Google Sheets.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => {
                const isRunning = job.stage === "SCRAPING" || job.stage === "ENRICHING_WRITING";
                const stepNum =
                  job.stage === "SCRAPING" ? 1 : job.stage === "ENRICHING_WRITING" ? 2 : job.stage === "DONE" ? 3 : 2;
                return (
                  <div
                    key={job.jobId}
                    className="relative overflow-hidden rounded-2xl border p-4 transition"
                    style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-hairline)" }}
                  >
                    {isRunning && (
                      <div className="absolute inset-x-0 top-0 h-1 overflow-hidden" style={{ backgroundColor: "var(--accent-soft)" }}>
                        <div
                          className="h-full w-1/2 animate-shimmer rounded-full"
                          style={{ background: "linear-gradient(90deg, transparent, var(--accent-primary), transparent)" }}
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-sm font-bold" style={{ color: "var(--ink-primary)" }}>
                            {job.query}
                          </span>
                          {job.location && (
                            <span className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                              in {job.location}
                            </span>
                          )}
                          {job.createdAt && (
                            <span className="font-mono text-[10px] tabular-nums" style={{ color: "var(--ink-muted)" }}>
                              · {job.createdAt}
                            </span>
                          )}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                          <span
                            className="rounded-md px-1.5 py-0.5 font-mono font-medium"
                            style={{ backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }}
                          >
                            {job.targetTab}
                          </span>
                          <span>{job.provider}</span>
                        </div>

                        <div className="mt-2.5 flex items-center gap-2 font-mono text-[10px]">
                          {["1. Scrape", "2. Enrich", "3. Sheet Sync"].map((label, i) => {
                            const idx = i + 1;
                            const done = job.stage === "DONE" || idx < stepNum;
                            const current = isRunning && idx === stepNum;
                            return (
                              <span
                                key={label}
                                className="rounded-full px-2 py-0.5 font-medium"
                                style={{
                                  backgroundColor: done
                                    ? "var(--mint-bg)"
                                    : current
                                    ? "var(--accent-soft)"
                                    : "var(--bg-surface)",
                                  color: done
                                    ? "var(--mint-ink)"
                                    : current
                                    ? "var(--accent-soft-ink)"
                                    : "var(--ink-muted)",
                                }}
                              >
                                {done ? "✓ " : current ? "● " : ""}
                                {label}
                              </span>
                            );
                          })}
                        </div>

                        {job.summary && (
                          <div className="mt-2 text-xs tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                            {job.summary}
                          </div>
                        )}
                        {job.error && (
                          <div className="mt-1 text-xs font-medium" style={{ color: "var(--cherry-ink)" }}>
                            {job.error}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {job.costUsd !== undefined && job.costUsd !== null && (
                          <span
                            className="rounded-lg border px-2 py-1 font-mono text-[11px] font-semibold tabular-nums"
                            style={{
                              backgroundColor: "var(--bg-surface)",
                              borderColor: "var(--border-hairline)",
                              color: "var(--mint-ink)",
                            }}
                          >
                            ${job.costUsd.toFixed(4)}
                          </span>
                        )}
                        {(job.leads?.length || 0) > 0 && (
                          <>
                            <button
                              type="button"
                              onClick={() => setPreviewJobId(job.jobId)}
                              className="rounded-lg border px-2.5 py-1 text-xs font-semibold transition hover:brightness-95 active:scale-95"
                              style={{
                                backgroundColor: "var(--bg-surface)",
                                borderColor: "var(--border-hairline)",
                                color: "var(--ink-primary)",
                              }}
                            >
                              View ({job.leads!.length})
                            </button>
                            {job.error && (
                              <button
                                type="button"
                                onClick={() => retrySyncToSheet(job)}
                                className="rounded-lg px-2.5 py-1 text-xs font-semibold text-white transition hover:brightness-105 active:scale-95"
                                style={{ backgroundColor: "var(--accent-primary)" }}
                              >
                                Sync to Sheet
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => downloadCsv(job)}
                              className="rounded-lg border px-2.5 py-1 text-xs font-semibold transition hover:brightness-95 active:scale-95"
                              style={{
                                backgroundColor: "var(--mint-bg)",
                                borderColor: "var(--mint-border)",
                                color: "var(--mint-ink)",
                              }}
                            >
                              CSV
                            </button>
                          </>
                        )}
                        <span
                          className="rounded-full px-2.5 py-1 font-mono text-[10px] font-bold tracking-wide"
                          style={{
                            backgroundColor:
                              job.stage === "DONE"
                                ? "var(--mint-bg)"
                                : job.stage === "FAILED"
                                ? "var(--cherry-bg)"
                                : "var(--accent-soft)",
                            color:
                              job.stage === "DONE"
                                ? "var(--mint-ink)"
                                : job.stage === "FAILED"
                                ? "var(--cherry-ink)"
                                : "var(--accent-soft-ink)",
                          }}
                        >
                          {job.stage}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {previewJob && previewJob.leads && previewJob.leads.length > 0 && (
          <section
            className="overflow-hidden rounded-[22px] border shadow-gelato-lg"
            style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)" }}
          >
            <div
              className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4"
              style={{ borderColor: "var(--border-hairline)" }}
            >
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-sm font-bold" style={{ color: "var(--ink-primary)" }}>
                    Live Preview
                  </h2>
                  <span
                    className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums"
                    style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-soft-ink)" }}
                  >
                    {previewJob.targetTab} · {filteredLeads.length}/{previewJob.leads.length}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  Click any email or phone cell to copy cleanly without tags.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  className="flex items-center rounded-xl border p-0.5 text-[11px]"
                  style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-hairline)" }}
                >
                  {(
                    [
                      { id: "all", label: "All" },
                      { id: "email", label: "Has Email" },
                      { id: "leader", label: "Decision Maker" },
                    ] as const
                  ).map((f) => {
                    const on = tableFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setTableFilter(f.id)}
                        className="rounded-lg px-2.5 py-1 font-semibold transition"
                        style={{
                          backgroundColor: on ? "var(--bg-surface)" : "transparent",
                          color: on ? "var(--ink-primary)" : "var(--ink-muted)",
                        }}
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>

                <input
                  type="text"
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  placeholder="Filter rows..."
                  className="h-8 w-36 rounded-xl border px-3 text-xs outline-none sm:w-44"
                  style={{
                    backgroundColor: "var(--bg-input)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--ink-primary)",
                  }}
                />

                <button
                  type="button"
                  onClick={() => downloadCsv(previewJob)}
                  className="flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-white shadow-pill-active transition hover:brightness-105 active:scale-95"
                  style={{ backgroundColor: "var(--accent-primary)" }}
                >
                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v12m0 0l-4-4m4 4l4-4M4 19h16" />
                  </svg>
                  CSV Backup
                </button>
              </div>
            </div>

            <div className="max-h-[540px] overflow-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead
                  className="sticky top-0 z-10 border-b backdrop-blur-md"
                  style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-hairline)" }}
                >
                  <tr className="font-mono text-[10px] uppercase tracking-wider" style={{ color: "var(--ink-muted)" }}>
                    <th className="w-10 py-3 pl-5 pr-2">#</th>
                    <th className="py-3 pr-4">Company / Org Name</th>
                    <th className="py-3 pr-4">Full Name</th>
                    <th className="py-3 pr-4">Job Position</th>
                    <th className="py-3 pr-4">Email Address</th>
                    <th className="py-3 pr-4">Phone Number</th>
                    <th className="py-3 pr-5">Website / Sub-Type</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
                  {filteredLeads.map((l, idx) => {
                    const em = cleanDisplayValue(l.email);
                    const ph = cleanDisplayValue(l.phone);
                    const emKey = `em-${idx}`;
                    const phKey = `ph-${idx}`;
                    const isUrl = /^https?:\/\//i.test(l.websiteOrSubType);

                    return (
                      <tr
                        key={idx}
                        className="group transition-colors"
                        style={{ borderColor: "var(--border-hairline)" }}
                        onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = "var(--bg-subtle)")}
                        onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = "transparent")}
                      >
                        <td className="py-3 pl-5 pr-2 font-mono text-[11px] tabular-nums" style={{ color: "var(--ink-muted)" }}>
                          {String(idx + 1).padStart(2, "0")}
                        </td>
                        <td className="py-3 pr-4 font-semibold" style={{ color: "var(--ink-primary)" }}>
                          {l.companyName}
                        </td>
                        <td className="py-3 pr-4">
                          {l.fullName === "[UNVERIFIED]" ? (
                            <span
                              className="rounded-md px-1.5 py-0.5 font-mono text-[10px]"
                              style={{ backgroundColor: "var(--bg-subtle)", color: "var(--ink-muted)" }}
                            >
                              unverified
                            </span>
                          ) : (
                            <span className="font-medium" style={{ color: "var(--ink-primary)" }}>
                              {l.fullName}
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-4">
                          {l.jobPosition === "[UNVERIFIED]" ? (
                            <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                              —
                            </span>
                          ) : (
                            <span
                              className="rounded-md px-2 py-0.5 text-[11px] font-medium"
                              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-soft-ink)" }}
                            >
                              {l.jobPosition}
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-4">
                          {em.main === "[UNVERIFIED]" ? (
                            <span
                              className="rounded-md px-1.5 py-0.5 font-mono text-[10px]"
                              style={{ backgroundColor: "var(--bg-subtle)", color: "var(--ink-muted)" }}
                            >
                              unverified
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => copyValue(emKey, l.email)}
                              className="inline-flex items-center gap-1.5 text-left transition hover:underline"
                            >
                              <span className="font-mono text-[11px] font-medium" style={{ color: "var(--mint-ink)" }}>
                                {em.main}
                              </span>
                              {copiedCell === emKey ? (
                                <span
                                  className="rounded px-1.5 py-0.5 font-mono text-[9px] font-bold"
                                  style={{ backgroundColor: "var(--mint-bg)", color: "var(--mint-ink)" }}
                                >
                                  Copied!
                                </span>
                              ) : (
                                em.tag && (
                                  <span
                                    className="rounded px-1.5 py-0.5 font-mono text-[9px] font-medium"
                                    style={{ backgroundColor: "var(--peach-bg)", color: "var(--peach-ink)" }}
                                  >
                                    {em.tag.replace(/^\[|\]$/g, "")}
                                  </span>
                                )
                              )}
                            </button>
                          )}
                        </td>
                        <td className="py-3 pr-4">
                          {ph.main === "[UNVERIFIED]" ? (
                            <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                              —
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => copyValue(phKey, l.phone)}
                              className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums transition hover:underline"
                              style={{ color: "var(--ink-primary)" }}
                            >
                              <span>{ph.main}</span>
                              {copiedCell === phKey ? (
                                <span
                                  className="rounded px-1.5 py-0.5 font-mono text-[9px] font-bold"
                                  style={{ backgroundColor: "var(--mint-bg)", color: "var(--mint-ink)" }}
                                >
                                  Copied!
                                </span>
                              ) : (
                                ph.tag && (
                                  <span
                                    className="rounded px-1.5 py-0.5 font-mono text-[9px]"
                                    style={{ backgroundColor: "var(--bg-subtle)", color: "var(--ink-muted)" }}
                                  >
                                    {ph.tag.replace(/^\[|\]$/g, "")}
                                  </span>
                                )
                              )}
                            </button>
                          )}
                        </td>
                        <td className="max-w-[230px] truncate py-3 pr-5">
                          {isUrl ? (
                            <a
                              href={l.websiteOrSubType}
                              target="_blank"
                              rel="noreferrer"
                              className="font-mono text-[11px] underline-offset-2 hover:underline"
                              style={{ color: "var(--accent-soft-ink)" }}
                            >
                              {l.websiteOrSubType.replace(/^https?:\/\/(www\.)?/, "")}
                            </a>
                          ) : (
                            <span style={{ color: "var(--ink-secondary)" }}>{l.websiteOrSubType}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
