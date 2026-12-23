import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Newspaper,
  ExternalLink,
  Search,
  Download,
  Loader2,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Radar,
  Square,
  Trash2,
  ArrowUpRight,
  X,
  TrendingUp,
  ShieldCheck,
  Copy,
  Check,
} from "lucide-react";
import {
  EventFormat,
  NewsProspectsOverview,
  NewsSponsorProspectItem,
  OpsProject,
  SponsorProspect,
} from "../types/platform";
import { postJson } from "../lib/api";
import { notifyCloudDataChanged } from "../lib/cloudSync";
import { copyCsvEndpointForGoogleSheets } from "../lib/copyForSheets";
import { InfoTip } from "./InfoTip";

interface NewsProspectsDashboardViewProps {
  activeProject: OpsProject;
  onSendSponsorToFront1: (items: SponsorProspect[]) => void;
  onDeleteNewsProspectFromCloud?: (prospectId: string) => void | Promise<void>;
}

interface ProspectsPageResponse {
  items: NewsSponsorProspectItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

const DEFAULT_CATEGORIES = [
  "Enterprise Technology",
  "Data Centre & Cloud",
  "Cybersecurity",
  "Customer Experience & MarTech",
  "Enterprise AI & Data",
  "FinTech & Digital Economy",
];

const CORE_GROUP_MARKETS = [
  "India",
  "Singapore",
  "Indonesia",
  "Malaysia",
  "Philippines",
];

const ALL_SCAN_MARKETS = [
  "India",
  "Singapore",
  "Indonesia",
  "Malaysia",
  "Philippines",
  "Vietnam",
  "Saudi Arabia",
  "UAE",
];

function formatDateShort(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso || "—";
  return new Date(ts).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatWebsiteLabel(url: string): string {
  return url
    .replace(/^https?:\/\/(www\.)?/i, "")
    .replace(/\/+$/, "");
}

function computeCutoffPreview(months: number): string {
  const safe = Math.max(1, Math.min(24, Math.round(months || 18)));
  const d = new Date();
  d.setMonth(d.getMonth() - safe);
  return d.toISOString().slice(0, 10);
}

function mapCategoryToFormat(category: string): EventFormat {
  if (category === "Cybersecurity" || category === "Enterprise AI & Data") {
    return "Round Table";
  }
  return "Executive Dinner";
}

export const NewsProspectsDashboardView: React.FC<
  NewsProspectsDashboardViewProps
> = ({ activeProject, onSendSponsorToFront1, onDeleteNewsProspectFromCloud }) => {
  const [overview, setOverview] = useState<NewsProspectsOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);

  // Default EXCLUDES Vietnam, Saudi Arabia, and UAE; toggle lets user include them
  const [includeExtendedMarkets, setIncludeExtendedMarkets] = useState(false);
  // Strict B2B Technology Solution Providers filter (vendors offering solutions to other enterprises)
  const [techProvidersOnly, setTechProvidersOnly] = useState(false);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedCountries, setSelectedCountries] = useState<string[]>([]);
  const [signalFilter, setSignalFilter] = useState<"all" | "funding" | "news">(
    "all"
  );
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(100);

  const [data, setData] = useState<ProspectsPageResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 100,
    totalPages: 1,
  });
  const [loadingList, setLoadingList] = useState(false);

  const [expandedCompanyIds, setExpandedCompanyIds] = useState<
    Record<string, boolean>
  >({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [sentIds, setSentIds] = useState<Record<string, boolean>>({});
  const [copyingSheets, setCopyingSheets] = useState(false);
  const [copiedSheets, setCopiedSheets] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Scan Modal
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [scanMode, setScanMode] = useState<"both" | "funding" | "news">("both");
  const [scanRangePreset, setScanRangePreset] = useState<
    "1" | "3" | "6" | "12" | "18" | "custom"
  >("18");
  const [scanLookbackMonths, setScanLookbackMonths] = useState(18);
  const [scanMarketScope, setScanMarketScope] = useState<
    "group" | "individual"
  >("group");
  const [scanIndividualMarket, setScanIndividualMarket] =
    useState<string>("India");
  const [scanCategories, setScanCategories] = useState<string[]>(
    DEFAULT_CATEGORIES
  );
  const [startingScan, setStartingScan] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wasRunningRef = useRef(false);
  const lastBackedUpArticlesRef = useRef(0);

  const fetchOverview = useCallback(async () => {
    try {
      const qs = new URLSearchParams({
        includeExtendedMarkets: String(includeExtendedMarkets),
        techProvidersOnly: String(techProvidersOnly),
      });
      const res = await fetch(`/api/news-prospects/overview?${qs.toString()}`);
      if (!res.ok) return;
      const json = (await res.json()) as NewsProspectsOverview;
      setOverview(json);
    } finally {
      setLoadingOverview(false);
    }
  }, [includeExtendedMarkets, techProvidersOnly]);

  const fetchProspects = useCallback(async () => {
    setLoadingList(true);
    try {
      const qs = new URLSearchParams({
        includeExtendedMarkets: String(includeExtendedMarkets),
        techProvidersOnly: String(techProvidersOnly),
        categories:
          selectedCategories.length > 0 ? selectedCategories.join(",") : "All",
        countries:
          selectedCountries.length > 0 ? selectedCountries.join(",") : "All",
        signal: signalFilter,
        search,
        page: String(page),
        limit: String(limit),
      });
      const res = await fetch(`/api/news-prospects/prospects?${qs.toString()}`);
      if (!res.ok) return;
      const json = (await res.json()) as ProspectsPageResponse;
      setData(json);
    } finally {
      setLoadingList(false);
    }
  }, [
    includeExtendedMarkets,
    techProvidersOnly,
    selectedCategories,
    selectedCountries,
    signalFilter,
    search,
    page,
    limit,
  ]);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  useEffect(() => {
    void fetchProspects();
  }, [fetchProspects]);

  // Clear excluded markets from country pill selection if toggle is turned OFF
  useEffect(() => {
    if (!includeExtendedMarkets) {
      const excluded = new Set(["Vietnam", "Saudi Arabia", "UAE"]);
      setSelectedCountries((prev) => prev.filter((c) => !excluded.has(c)));
    }
  }, [includeExtendedMarkets]);

  // Poll overview & refresh list while a live scan job is running, and auto-sync new records to Firestore
  useEffect(() => {
    const running = Boolean(overview?.job.running);
    const articlesAddedNow = overview?.job.articlesAdded ?? 0;
    if (running) {
      wasRunningRef.current = true;
      if (articlesAddedNow > lastBackedUpArticlesRef.current) {
        lastBackedUpArticlesRef.current = articlesAddedNow;
        notifyCloudDataChanged();
      }
      if (!pollRef.current) {
        pollRef.current = setInterval(() => {
          void fetchOverview();
          void fetchProspects();
        }, 2000);
      }
    } else {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
      if (wasRunningRef.current) {
        wasRunningRef.current = false;
        lastBackedUpArticlesRef.current = 0;
        notifyCloudDataChanged();
        void fetchProspects();
        if (overview?.job.lastError) {
          setStatusNotice({
            type: "error",
            text: overview.job.lastError,
          });
        } else if (overview?.job.currentStep) {
          setStatusNotice({
            type: "success",
            text: overview.job.currentStep,
          });
        }
      }
    }
    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [overview?.job.running, overview?.job.articlesAdded, overview?.job.lastError, overview?.job.currentStep, fetchOverview, fetchProspects]);

  const handleStartScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (scanCategories.length === 0) return;
    setStartingScan(true);
    setStatusNotice(null);
    try {
      const safeLookback = Math.max(
        1,
        Math.min(24, Math.round(Number(scanLookbackMonths) || 18))
      );
      const targetMarkets =
        scanMarketScope === "individual"
          ? [scanIndividualMarket]
          : CORE_GROUP_MARKETS;
      const res = await postJson<{
        started: boolean;
        alreadyRunning?: boolean;
      }>("/api/news-prospects/scan", {
        mode: scanMode,
        markets: targetMarkets,
        includeExtendedMarkets: scanMarketScope === "individual",
        categories: scanCategories,
        lookbackMonths: safeLookback,
      });
      setScanModalOpen(false);
      if (res.alreadyRunning) {
        setStatusNotice({
          type: "success",
          text: "A live news & funding scan is already running.",
        });
      }
      await fetchOverview();
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Could not start live news & funding scan.",
      });
    } finally {
      setStartingScan(false);
    }
  };

  const handleCancelScan = async () => {
    try {
      await postJson("/api/news-prospects/scan/cancel", {});
      await fetchOverview();
    } catch {
      // Ignore cancel failure
    }
  };

  const handleDeleteRow = async (item: NewsSponsorProspectItem) => {
    if (confirmDeleteId !== item.id) {
      setConfirmDeleteId(item.id);
      return;
    }
    setDeletingId(item.id);
    setConfirmDeleteId(null);
    try {
      const res = await fetch(
        `/api/news-prospects/prospects/${encodeURIComponent(item.id)}`,
        { method: "DELETE" }
      );
      if (!res.ok) throw new Error("Failed to delete prospect.");
      if (onDeleteNewsProspectFromCloud) {
        void onDeleteNewsProspectFromCloud(item.id);
      }
      setStatusNotice({
        type: "success",
        text: `Removed "${item.companyName}" from News & PR Prospects.`,
      });
      await Promise.all([fetchOverview(), fetchProspects()]);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to delete prospect.",
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleSendToFront1 = (item: NewsSponsorProspectItem) => {
    const latest = item.articles[0];
    const domain =
      item.companyWebsite || latest?.publisherUrl || latest?.url || "";
    const prospect: SponsorProspect = {
      id: `nwp-f1-${item.id}-${Date.now()}`,
      projectId: activeProject.id,
      company: item.companyName,
      vertical: item.category,
      region: item.country,
      decisionMaker: "VP Marketing / Head of Demand Gen",
      role: item.isStartupFunding ? "Recently Funded Startup" : "Enterprise Tech Vendor",
      emailPattern: domain ? `firstname@${domain.replace(/^https?:\/\/(www\.)?/i, "").split("/")[0]}` : "Verified via web research",
      buyingSignal: latest
        ? `${item.latestSignalType}${item.latestFundingAmount ? ` (${item.latestFundingAmount})` : ""}: ${latest.title}`
        : item.latestSignalType,
      recommendedBrand: activeProject.brand,
      recommendedFormat: mapCategoryToFormat(item.category),
      fitTier: item.isStartupFunding ? "High" : "Medium",
      stage: "Discovered",
      sourceUrl: latest?.url || item.companyWebsite,
      notes: `Source: ${latest?.publisher || "Verified News"} (${formatDateShort(item.latestArticleDate)})${item.companyWebsite ? ` · Website: ${item.companyWebsite}` : ""}`,
    };
    onSendSponsorToFront1([prospect]);
    setSentIds((prev) => ({ ...prev, [item.id]: true }));
    setStatusNotice({
      type: "success",
      text: `Sent "${item.companyName}" to Front 1 Sponsor Prospects with its verified article link.`,
    });
  };

  const buildExportQueryString = () => {
    const qs = new URLSearchParams({
      includeExtendedMarkets: String(includeExtendedMarkets),
      techProvidersOnly: String(techProvidersOnly),
      categories:
        selectedCategories.length > 0 ? selectedCategories.join(",") : "All",
      countries:
        selectedCountries.length > 0 ? selectedCountries.join(",") : "All",
      signal: signalFilter,
      search,
    });
    return qs.toString();
  };

  const handleExportCsv = () => {
    window.location.href = `/api/news-prospects/export?${buildExportQueryString()}`;
  };

  const handleCopyForSheets = async () => {
    setCopyingSheets(true);
    try {
      const { rowCount } = await copyCsvEndpointForGoogleSheets(
        `/api/news-prospects/export?${buildExportQueryString()}`
      );
      setCopiedSheets(true);
      setStatusNotice({
        type: "success",
        text: `Copied ${rowCount.toLocaleString()} row${rowCount === 1 ? "" : "s"} for Google Sheets — press Ctrl+V (Cmd+V) in a sheet to paste.`,
      });
      setTimeout(() => setCopiedSheets(false), 2500);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Could not copy table for Google Sheets.",
      });
    } finally {
      setCopyingSheets(false);
    }
  };

  const categories = overview?.categories || DEFAULT_CATEGORIES;
  const activeMarkets = includeExtendedMarkets
    ? overview?.allMarkets || [
        "India",
        "Singapore",
        "Indonesia",
        "Malaysia",
        "Philippines",
        "Vietnam",
        "Saudi Arabia",
        "UAE",
      ]
    : overview?.defaultMarkets || [
        "India",
        "Singapore",
        "Indonesia",
        "Malaysia",
        "Philippines",
      ];

  const job = overview?.job;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-950 font-display">
              News &amp; PR Sponsor Prospects
            </h1>
            <InfoTip
              title="18-Month Verified News & Funding Intelligence"
              text="Scrapes live published news articles, press releases, and startup funding announcements from the last 18 months via Google News RSS. Keeps strictly 1 deduplicated row per company with expandable exclusive articles. Default view excludes Vietnam, Saudi Arabia, and UAE until toggled on."
            />
          </div>
          <p className="text-[15px] text-slate-600">
            Verified press releases, B2B solution vendors, and funded startups
            from the last {overview?.retentionMonths ?? 18} months
            {overview?.cutoffDate ? ` (since ${formatDateShort(overview.cutoffDate)})` : ""}
            . Media companies and giant enterprises are automatically excluded.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleCopyForSheets()}
            disabled={data.total === 0 || copyingSheets}
            className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-[14px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
              copiedSheets
                ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
            }`}
          >
            {copyingSheets ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : copiedSheets ? (
              <Check className="h-4 w-4 text-emerald-700" />
            ) : (
              <Copy className="h-4 w-4" />
            )}
            {copiedSheets ? "Copied!" : "Copy for Google Sheets"}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={data.total === 0}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-[14px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => setScanModalOpen(true)}
            disabled={Boolean(job?.running)}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-950 px-4 py-2.5 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            {job?.running ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Radar className="h-4 w-4" />
            )}
            {job?.running
              ? `Scanning Last ${job.lookbackMonths ?? 18}m...`
              : "Scan News & Funding"}
          </button>
        </div>
      </div>

      {/* Live Notice Banner */}
      {statusNotice && (
        <div
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[14px] font-medium ${
            statusNotice.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-950"
              : "border-rose-200 bg-rose-50 text-rose-950"
          }`}
        >
          <span>{statusNotice.text}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="rounded p-1 hover:bg-black/5 cursor-pointer"
            aria-label="Dismiss notice"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Live Background Scan Progress */}
      {job?.running && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-[14px] font-semibold text-indigo-950">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-700" />
              <span>{job.currentStep}</span>
            </div>
            <button
              type="button"
              onClick={() => void handleCancelScan()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1 text-[13px] font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
            >
              <Square className="h-3.5 w-3.5" />
              Stop Scan
            </button>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-indigo-200/70">
            <div
              className="h-full bg-indigo-700 transition-all duration-300"
              style={{ width: `${Math.max(3, job.progressPct)}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[13px] text-indigo-900">
            <span>
              Feeds: <strong className="font-mono">{job.feedsChecked}/{job.totalFeeds}</strong>
            </span>
            <span>
              Articles Fetched: <strong className="font-mono">{job.articlesFetched}</strong>
            </span>
            <span>
              New Companies: <strong className="font-mono">{job.companiesAdded}</strong>
            </span>
            <span>
              Exclusive Articles Saved: <strong className="font-mono">{job.articlesAdded}</strong>
            </span>
            <span>
              Duplicates Removed: <strong className="font-mono">{job.duplicatesSkipped}</strong>
            </span>
          </div>
        </div>
      )}

      {/* Compact KPI Summary */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[13px] font-semibold text-slate-600">
            Unique Potential Sponsors
          </p>
          <p className="mt-1 font-mono text-2xl font-extrabold text-slate-950 tabular-nums">
            {loadingOverview ? "—" : (overview?.totalCompanies ?? 0).toLocaleString()}
          </p>
          <p className="mt-0.5 text-[12.5px] text-slate-500">
            1 deduplicated row per company ({activeMarkets.length} active markets)
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[13px] font-semibold text-slate-600">
            Exclusive Verified Articles
          </p>
          <p className="mt-1 font-mono text-2xl font-extrabold text-slate-950 tabular-nums">
            {loadingOverview
              ? "—"
              : (overview?.totalUniqueArticles ?? 0).toLocaleString()}
          </p>
          <p className="mt-0.5 text-[12.5px] text-slate-500">
            Live Google News RSS links within last {overview?.retentionMonths ?? 18} months
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[13px] font-semibold text-slate-600 flex items-center gap-1.5">
            <TrendingUp className="h-4 w-4 text-emerald-700" />
            Recently Funded Startups
          </p>
          <p className="mt-1 font-mono text-2xl font-extrabold text-emerald-800 tabular-nums">
            {loadingOverview
              ? "—"
              : (overview?.startupFundingCompanies ?? 0).toLocaleString()}
          </p>
          <p className="mt-0.5 text-[12.5px] text-slate-500">
            Seed, Series A–C &amp; growth rounds across 6 buckets
          </p>
        </div>
      </div>

      {/* Category Buckets Grid (matches reference screenshot layout) */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2">
          <h2 className="text-[15px] font-bold text-slate-900">
            Category Buckets
          </h2>
          <InfoTip
            title="Category Buckets"
            text="Select one or more category buckets to filter news articles, press releases, and recently funded startups."
          />
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => {
              setSelectedCategories([]);
              setPage(1);
            }}
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors cursor-pointer ${
              selectedCategories.length === 0
                ? "border-slate-950 bg-slate-950 text-white"
                : "border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50"
            }`}
          >
            <span className="text-[14px] font-semibold truncate">
              All Categories
            </span>
            <span className="font-mono text-[15px] font-bold shrink-0 tabular-nums">
              {(overview?.totalCompanies ?? 0).toLocaleString()}
            </span>
          </button>

          {categories.map((cat) => {
            const count = overview?.categoryCounts?.[cat] ?? 0;
            const active = selectedCategories.includes(cat);
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setSelectedCategories((prev) =>
                    prev.includes(cat)
                      ? prev.filter((item) => item !== cat)
                      : [...prev, cat]
                  );
                  setPage(1);
                }}
                className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors cursor-pointer ${
                  active
                    ? "border-indigo-700 bg-indigo-700 text-white"
                    : "border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                <span className="text-[14px] font-semibold truncate">
                  {cat}
                </span>
                <span className="font-mono text-[15px] font-bold shrink-0 tabular-nums">
                  {count.toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Markets Filter + Extended Markets Toggle + Search & Signal Filter */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedCountries([]);
                setPage(1);
              }}
              className={`rounded-lg px-3 py-1.5 text-[14px] font-semibold transition-colors cursor-pointer ${
                selectedCountries.length === 0
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              All {activeMarkets.length} Markets
            </button>
            {activeMarkets.map((c) => {
              const count = overview?.countryCounts?.[c] ?? 0;
              const active = selectedCountries.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setSelectedCountries((prev) =>
                      prev.includes(c)
                        ? prev.filter((item) => item !== c)
                        : [...prev, c]
                    );
                    setPage(1);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-[14px] font-semibold transition-colors cursor-pointer ${
                    active
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {c}{" "}
                  <span
                    className={`font-mono text-[13px] ${
                      active ? "text-slate-300" : "text-slate-500"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Toggle filters */}
          <div className="flex flex-wrap items-center gap-2">
            <label
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[13.5px] font-semibold cursor-pointer select-none transition-colors ${
                techProvidersOnly
                  ? "border-emerald-400 bg-emerald-50 text-emerald-950"
                  : "border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100"
              }`}
            >
              <input
                type="checkbox"
                checked={techProvidersOnly}
                onChange={(e) => {
                  setTechProvidersOnly(e.target.checked);
                  setPage(1);
                }}
                className="h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-700 cursor-pointer"
              />
              <span>Tech Solution Providers Only</span>
              {typeof overview?.techSolutionProvidersCount === "number" && (
                <span
                  className={`font-mono text-[12.5px] tabular-nums ${
                    techProvidersOnly ? "text-emerald-800" : "text-slate-500"
                  }`}
                >
                  {overview.techSolutionProvidersCount}
                </span>
              )}
              <InfoTip
                title="Tech Solution Providers Only"
                text="Strictly shows B2B technology solution providers offering software, SaaS, cloud, data centre, cybersecurity, AI, MarTech, or enterprise FinTech infrastructure to other enterprises. Excludes VC funds, consumer lenders, banks, telcos, BPOs, institutes, event organizers, conglomerates, and consumer brands."
              />
            </label>

            <label className="inline-flex items-center gap-2.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-[13.5px] font-semibold text-slate-800 cursor-pointer select-none hover:bg-slate-100">
              <input
                type="checkbox"
                checked={includeExtendedMarkets}
                onChange={(e) => {
                  setIncludeExtendedMarkets(e.target.checked);
                  setPage(1);
                }}
                className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
              />
              <span>Include Vietnam, Saudi Arabia &amp; UAE</span>
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="relative md:col-span-7">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search company, funding round, article headline, or publisher..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-[15px] text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="md:col-span-5 flex flex-wrap gap-2">
            {(
              [
                { id: "all" as const, label: "All Signals" },
                { id: "funding" as const, label: "Startup Funding" },
                { id: "news" as const, label: "News & PR" },
              ]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setSignalFilter(opt.id);
                  setPage(1);
                }}
                className={`flex-1 rounded-lg border px-3 py-2 text-[14px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  signalFilter === opt.id
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Deduplicated Sponsor Prospects Table (1 row per company + expandable exclusive articles) */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[13px] font-bold uppercase tracking-wider text-slate-600">
                <th className="px-4 py-3.5">Company (Potential Sponsor)</th>
                <th className="px-4 py-3.5">Category &amp; Market</th>
                <th className="px-4 py-3.5">Verified Article / Press Release</th>
                <th className="px-4 py-3.5 whitespace-nowrap">Date</th>
                <th className="px-4 py-3.5 text-right whitespace-nowrap">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-[15px]">
              {loadingList ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-12 text-center text-slate-500"
                  >
                    <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />
                    Loading verified news &amp; funding prospects...
                  </td>
                </tr>
              ) : data.items.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-14 text-center text-slate-600 space-y-2"
                  >
                    <Newspaper className="mx-auto h-7 w-7 text-slate-400" />
                    <p className="font-semibold text-slate-900">
                      No verified news or funding prospects match the current view.
                    </p>
                    <p className="text-[14px] text-slate-500">
                      Click <strong className="text-slate-900">Scan News &amp; Funding</strong> to
                      scrape real published press releases and startup funding rounds for your chosen date range.
                    </p>
                  </td>
                </tr>
              ) : (
                data.items.map((item) => {
                  const latest = item.articles[0];
                  const extraCount = Math.max(0, item.articles.length - 1);
                  const isExpanded = Boolean(expandedCompanyIds[item.id]);

                  return (
                    <React.Fragment key={item.id}>
                      <tr className="hover:bg-slate-50/80 transition-colors align-top">
                        <td className="px-4 py-3.5 max-w-[260px]">
                          <p className="font-bold text-slate-950 leading-snug">
                            {item.companyName}
                          </p>
                          {item.companyWebsite && (
                            <a
                              href={item.companyWebsite}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-0.5 inline-flex items-center gap-1 text-[13px] font-medium text-indigo-700 hover:underline break-all"
                            >
                              <span>{formatWebsiteLabel(item.companyWebsite)}</span>
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          )}
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12.5px]">
                            {item.isStartupFunding && (
                              <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-800">
                                <TrendingUp className="h-3 w-3" />
                                Funding
                                {item.latestFundingAmount
                                  ? ` · ${item.latestFundingAmount}`
                                  : ""}
                              </span>
                            )}
                            {!item.isStartupFunding && (
                              <span className="text-slate-500 font-medium">
                                {item.latestSignalType}
                              </span>
                            )}
                            {!techProvidersOnly &&
                              item.isTechSolutionProvider === false &&
                              item.vendorTypeLabel && (
                                <span className="inline-flex items-center rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[11.5px] font-medium text-slate-600">
                                  {item.vendorTypeLabel}
                                </span>
                              )}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <p className="font-semibold text-slate-900">
                            {item.category}
                          </p>
                          <p className="mt-0.5 text-[13px] text-slate-600">
                            {item.country}
                          </p>
                        </td>

                        <td className="px-4 py-3.5 max-w-[460px]">
                          {latest ? (
                            <div className="space-y-1.5">
                              <a
                                href={latest.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-start gap-1.5 font-semibold text-indigo-800 hover:underline leading-snug"
                              >
                                <span>{latest.title}</span>
                                <ExternalLink className="mt-1 h-3.5 w-3.5 shrink-0" />
                              </a>
                              <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-slate-500">
                                <span className="inline-flex items-center gap-1 font-medium text-emerald-800">
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                  {latest.publisher}
                                </span>
                                {extraCount > 0 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedCompanyIds((prev) => ({
                                        ...prev,
                                        [item.id]: !prev[item.id],
                                      }))
                                    }
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2 py-0.5 text-[12px] font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                                  >
                                    {item.articles.length} Exclusive Articles
                                    {isExpanded ? (
                                      <ChevronUp className="h-3.5 w-3.5" />
                                    ) : (
                                      <ChevronDown className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                )}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        <td className="px-4 py-3.5 whitespace-nowrap text-[14px] font-medium text-slate-800">
                          {latest ? formatDateShort(latest.publishedAt) : "—"}
                        </td>

                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleSendToFront1(item)}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[13px] font-semibold cursor-pointer ${
                                sentIds[item.id]
                                  ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                                  : "border-slate-300 bg-white text-slate-800 hover:bg-slate-100"
                              }`}
                            >
                              {sentIds[item.id] ? "Sent" : "Send to Front 1"}
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              disabled={deletingId === item.id}
                              onClick={() => void handleDeleteRow(item)}
                              onMouseLeave={() => {
                                if (confirmDeleteId === item.id) {
                                  setConfirmDeleteId(null);
                                }
                              }}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[12.5px] font-semibold cursor-pointer ${
                                confirmDeleteId === item.id
                                  ? "border-rose-600 bg-rose-600 text-white"
                                  : "border-rose-200 bg-white text-rose-700 hover:bg-rose-50"
                              }`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              {confirmDeleteId === item.id
                                ? "Confirm"
                                : "Delete"}
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Expandable Dropdown for Additional Exclusive Articles */}
                      {isExpanded && item.articles.length > 1 && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={5} className="px-6 py-3.5">
                            <p className="text-[12px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                              All Exclusive Verified Articles for {item.companyName} ({item.articles.length})
                            </p>
                            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                              {item.articles.map((art) => (
                                <div
                                  key={art.id}
                                  className="flex flex-wrap items-start justify-between gap-3 px-3.5 py-2.5 text-[13.5px]"
                                >
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <a
                                      href={art.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-start gap-1.5 font-semibold text-indigo-800 hover:underline leading-snug"
                                    >
                                      <span>{art.title}</span>
                                      <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                    </a>
                                    <p className="text-[12.5px] text-slate-600">
                                      <span className="font-semibold text-slate-800">
                                        {art.publisher}
                                      </span>{" "}
                                      · {art.signalType}
                                      {art.fundingAmount
                                        ? ` (${art.fundingAmount})`
                                        : ""}
                                    </p>
                                  </div>
                                  <span className="font-mono text-[12.5px] font-semibold text-slate-600 shrink-0">
                                    {formatDateShort(art.publishedAt)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3 text-[14px] text-slate-700">
          <div className="flex items-center gap-3">
            <span>
              Showing{" "}
              <strong className="font-mono text-slate-950 tabular-nums">
                {data.total === 0 ? 0 : (data.page - 1) * data.limit + 1}–
                {Math.min(data.page * data.limit, data.total)}
              </strong>{" "}
              of{" "}
              <strong className="font-mono text-slate-950 tabular-nums">
                {data.total.toLocaleString()}
              </strong>{" "}
              companies
            </span>
            <select
              value={limit}
              onChange={(e) => {
                setLimit(Number(e.target.value));
                setPage(1);
              }}
              aria-label="Rows per page"
              className="rounded border border-slate-300 bg-white px-2 py-1 text-[13px] font-medium"
            >
              <option value={100}>100 / page</option>
              <option value={200}>200 / page</option>
              <option value={500}>500 / page</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={data.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
              Prev
            </button>
            <span className="font-mono text-[14px] font-semibold tabular-nums">
              Page {data.page} / {data.totalPages}
            </span>
            <button
              type="button"
              disabled={data.page >= data.totalPages}
              onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Scan Configuration Modal */}
      {scanModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleStartScan}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-950 font-display">
                  Scan Live News, Press Releases &amp; Startup Funding
                </h2>
                <p className="mt-0.5 text-[13.5px] text-slate-600">
                  Pulls real published articles via live Google News RSS feeds.
                  Automatically excludes media outlets, giant enterprises,
                  duplicates, and syndicated headlines.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setScanModalOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-[13px] font-bold uppercase tracking-wider text-slate-600">
                Signal Coverage
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: "both" as const, label: "News + Funding" },
                    { id: "funding" as const, label: "Funding Only" },
                    { id: "news" as const, label: "News & PR Only" },
                  ]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setScanMode(m.id)}
                    className={`rounded-lg border px-3 py-2 text-[13.5px] font-semibold cursor-pointer ${
                      scanMode === m.id
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[13px] font-bold uppercase tracking-wider text-slate-600">
                  Scan Date Range
                </label>
                <span className="text-[12px] font-medium text-slate-500">
                  After{" "}
                  <span className="font-mono font-semibold text-slate-800">
                    {computeCutoffPreview(scanLookbackMonths)}
                  </span>
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {(
                  [
                    { id: "1" as const, label: "Last 1m", months: 1 },
                    { id: "3" as const, label: "Last 3m", months: 3 },
                    { id: "6" as const, label: "Last 6m", months: 6 },
                    { id: "12" as const, label: "Last 12m", months: 12 },
                    { id: "18" as const, label: "Last 18m", months: 18 },
                    { id: "custom" as const, label: "Custom", months: scanLookbackMonths },
                  ]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setScanRangePreset(opt.id);
                      if (opt.id !== "custom") {
                        setScanLookbackMonths(opt.months);
                      }
                    }}
                    className={`rounded-lg border px-2 py-2 text-[13px] font-semibold cursor-pointer whitespace-nowrap ${
                      scanRangePreset === opt.id
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {scanRangePreset === "custom" && (
                <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                  <label
                    htmlFor="custom-lookback-months"
                    className="text-[13.5px] font-medium text-slate-800"
                  >
                    Scan last
                  </label>
                  <input
                    id="custom-lookback-months"
                    type="number"
                    min={1}
                    max={24}
                    value={scanLookbackMonths}
                    onChange={(e) => {
                      const raw = Number(e.target.value);
                      if (Number.isNaN(raw)) return;
                      setScanLookbackMonths(Math.max(1, Math.min(24, Math.round(raw))));
                    }}
                    className="w-20 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-center font-mono text-[14px] font-bold text-slate-950 focus:border-slate-900 focus:outline-none"
                  />
                  <span className="text-[13.5px] text-slate-600">
                    month{scanLookbackMonths === 1 ? "" : "s"} (1–24)
                  </span>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <label className="text-[13px] font-bold uppercase tracking-wider text-slate-600">
                Categories to Scan
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {categories.map((cat) => {
                  const checked = scanCategories.includes(cat);
                  return (
                    <label
                      key={cat}
                      className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-[13.5px] font-medium cursor-pointer ${
                        checked
                          ? "border-indigo-300 bg-indigo-50 text-indigo-950"
                          : "border-slate-200 bg-white text-slate-700"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setScanCategories((prev) =>
                            prev.includes(cat)
                              ? prev.filter((c) => c !== cat)
                              : [...prev, cat]
                          )
                        }
                        className="h-4 w-4 rounded border-slate-300 text-indigo-700"
                      />
                      <span className="truncate">{cat}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-[13px] font-bold uppercase tracking-wider text-slate-600">
                Markets to Scan
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setScanMarketScope("group")}
                  className={`rounded-lg border px-3 py-2 text-[13.5px] font-semibold cursor-pointer ${
                    scanMarketScope === "group"
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  Group Scan (5 Core)
                </button>
                <button
                  type="button"
                  onClick={() => setScanMarketScope("individual")}
                  className={`rounded-lg border px-3 py-2 text-[13.5px] font-semibold cursor-pointer ${
                    scanMarketScope === "individual"
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  Individual Country (8)
                </button>
              </div>

              {scanMarketScope === "group" ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[13px] text-slate-700">
                  <p className="font-semibold text-slate-900">
                    {CORE_GROUP_MARKETS.join(" · ")}
                  </p>
                  <p className="mt-0.5 text-[12px] text-slate-500">
                    Vietnam, Saudi Arabia, and UAE are excluded from the group
                    scan. Switch to Individual Country to scan any of those
                    markets.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {ALL_SCAN_MARKETS.map((country) => {
                      const active = scanIndividualMarket === country;
                      return (
                        <button
                          key={country}
                          type="button"
                          onClick={() => setScanIndividualMarket(country)}
                          className={`rounded-lg border px-2.5 py-2 text-[13px] font-semibold cursor-pointer truncate ${
                            active
                              ? "border-indigo-700 bg-indigo-700 text-white"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          {country}
                        </button>
                      );
                    })}
                  </div>
                  {(scanIndividualMarket === "Vietnam" ||
                    scanIndividualMarket === "Saudi Arabia" ||
                    scanIndividualMarket === "UAE") && (
                    <p className="text-[12px] text-slate-500">
                      Turn on <strong className="text-slate-700">Include Vietnam, Saudi Arabia &amp; UAE</strong> on the page to view results for {scanIndividualMarket}.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setScanModalOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-[14px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={startingScan || scanCategories.length === 0}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-950 px-5 py-2 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                {startingScan ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Starting...
                  </>
                ) : (
                  <>
                    <Radar className="h-4 w-4" />
                    {scanMarketScope === "individual"
                      ? `Scan ${scanIndividualMarket}`
                      : "Start Group Scan (5)"}
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
