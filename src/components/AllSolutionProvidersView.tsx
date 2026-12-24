import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Layers,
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
  RefreshCw,
  Calendar,
  Newspaper,
  Globe,
  Cpu,
  ClipboardPaste,
  Plus,
} from "lucide-react";
import {
  BudgetFitTier,
  EventFormat,
  LlmProviderId,
  LlmStatusResponse,
  LlmTestResponse,
  OpsProject,
  ProviderSourceLabel,
  SolutionProviderItem,
  SolutionProvidersOverview,
  SponsorProspect,
} from "../types/platform";
import { postJson } from "../lib/api";
import { notifyCloudDataChanged } from "../lib/cloudSync";
import { copyCsvEndpointForGoogleSheets } from "../lib/copyForSheets";
import { InfoTip } from "./InfoTip";

interface AllSolutionProvidersViewProps {
  activeProject: OpsProject;
  onSendSponsorToFront1: (items: SponsorProspect[]) => void;
  onDeleteSolutionProviderFromCloud?: (providerId: string) => void | Promise<void>;
}

interface ProvidersPageResponse {
  items: SolutionProviderItem[];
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

const ALL_MARKETS = [
  "India",
  "Singapore",
  "Indonesia",
  "Malaysia",
  "Philippines",
  "Vietnam",
  "Saudi Arabia",
  "UAE",
];

const SOURCE_FILTER_OPTIONS = [
  "all",
  "Events & Sponsors",
  "News & PR",
  "Web Discovery",
  "Multi-Source",
] as const;

const BUDGET_FILTER_OPTIONS = [
  "all",
  "Enterprise / High Budget",
  "Growth / Funded",
  "Mid-Market Qualified",
] as const;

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
  return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "");
}

function mapRecommendedFormatToEventFormat(raw: string): EventFormat {
  const lower = (raw || "").toLowerCase();
  if (lower.includes("summit") || lower.includes("conference")) {
    return "Flagship Summit";
  }
  if (lower.includes("dinner")) return "Executive Dinner";
  if (lower.includes("webinar")) return "Webinar";
  if (lower.includes("masterclass")) return "Masterclass";
  if (lower.includes("boardroom")) return "Digital Boardroom";
  return "Round Table";
}

function getBudgetBadgeClass(tier: BudgetFitTier): string {
  if (tier === "Enterprise / High Budget") {
    return "border-indigo-200 bg-indigo-50 text-indigo-800";
  }
  if (tier === "Growth / Funded") {
    return "border-emerald-200 bg-emerald-50 text-emerald-800";
  }
  return "border-slate-200 bg-slate-100 text-slate-700";
}

function getSourceBadgeClass(src: ProviderSourceLabel): string {
  if (src === "Events & Sponsors") {
    return "border-indigo-200 bg-indigo-50 text-indigo-800";
  }
  if (src === "News & PR") {
    return "border-amber-200 bg-amber-50 text-amber-900";
  }
  return "border-emerald-200 bg-emerald-50 text-emerald-800";
}

function shortenModelName(model: string | null | undefined): string {
  if (!model) return "";
  return model.includes("/") ? model.split("/").pop() || model : model;
}

function formatEngineLabel(
  provider: LlmProviderId | null | undefined,
  model?: string | null
): string {
  const shortModel = shortenModelName(model);
  if (provider === "gemini") {
    return shortModel ? `Gemini · ${shortModel}` : "Gemini";
  }
  if (provider === "nvidia-lightning") {
    return shortModel
      ? `NVIDIA Fallback 1 · ${shortModel}`
      : "NVIDIA Fallback 1";
  }
  if (provider === "nvidia-ultra") {
    return shortModel
      ? `NVIDIA Fallback 2 · ${shortModel}`
      : "NVIDIA Fallback 2";
  }
  return "No AI Key Active";
}

function getEngineBadgeClass(
  provider: LlmProviderId | null | undefined
): string {
  if (provider === "gemini") {
    return "border-indigo-200 bg-indigo-50 text-indigo-900";
  }
  if (provider === "nvidia-lightning" || provider === "nvidia-ultra") {
    return "border-emerald-200 bg-emerald-50 text-emerald-900";
  }
  return "border-amber-200 bg-amber-50 text-amber-900";
}

export const AllSolutionProvidersView: React.FC<
  AllSolutionProvidersViewProps
> = ({
  activeProject,
  onSendSponsorToFront1,
  onDeleteSolutionProviderFromCloud,
}) => {
  const [overview, setOverview] = useState<SolutionProvidersOverview | null>(
    null
  );
  const [loadingOverview, setLoadingOverview] = useState(true);

  const [includeExtendedMarkets, setIncludeExtendedMarkets] = useState(false);
  const [techOnly, setTechOnly] = useState(false);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedCountries, setSelectedCountries] = useState<string[]>([]);
  const [sourceFilter, setSourceFilter] =
    useState<(typeof SOURCE_FILTER_OPTIONS)[number]>("all");
  const [budgetTierFilter, setBudgetTierFilter] =
    useState<(typeof BUDGET_FILTER_OPTIONS)[number]>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(100);

  const [data, setData] = useState<ProvidersPageResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 100,
    totalPages: 1,
  });
  const [loadingList, setLoadingList] = useState(false);

  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [sentIds, setSentIds] = useState<Record<string, boolean>>({});
  const [merging, setMerging] = useState(false);
  const [copyingSheets, setCopyingSheets] = useState(false);
  const [copiedSheets, setCopiedSheets] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Discover Modal
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [scanCategories, setScanCategories] = useState<string[]>(
    DEFAULT_CATEGORIES
  );
  const [scanMarketScope, setScanMarketScope] = useState<
    "group" | "individual"
  >("group");
  const [scanIndividualMarket, setScanIndividualMarket] =
    useState<string>("Singapore");
  const [scanTargetPerPair, setScanTargetPerPair] = useState<6 | 8 | 12>(8);
  const [preferNvidia, setPreferNvidia] = useState(false);
  const [startingScan, setStartingScan] = useState(false);
  const [testingLlm, setTestingLlm] = useState(false);
  const [llmStatus, setLlmStatus] = useState<LlmStatusResponse | null>(null);
  const [discoverModalTab, setDiscoverModalTab] = useState<"scan" | "paste">(
    "scan"
  );
  const [pasteContent, setPasteContent] = useState("");
  const [pasteEventUrl, setPasteEventUrl] = useState("");
  const [pasteCategory, setPasteCategory] = useState<string>(
    "Enterprise Technology"
  );
  const [pasteMarket, setPasteMarket] = useState<string>("India");
  const [pasteBudgetTier, setPasteBudgetTier] = useState<BudgetFitTier>(
    "Mid-Market Qualified"
  );
  const [pastePreview, setPastePreview] = useState<{
    items: Array<{
      companyName: string;
      companyWebsite: string;
      websiteSource?:
        | "pasted"
        | "event-page"
        | "workspace-db"
        | "ai-verified"
        | "unresolved";
      category?: string;
      qualificationReason?: string;
    }>;
    resolvedCount?: number;
    unresolvedCompanies?: string[];
    skippedCount: number;
    eventMeta?: {
      url: string;
      title: string;
      datesHint: string;
      countryHint: string | null;
      linksFound: number;
    } | null;
  } | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [pasteBusy, setPasteBusy] = useState(false);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wasRunningRef = useRef(false);
  const lastBackedUpTotalRef = useRef(0);

  const fetchOverview = useCallback(async () => {
    try {
      const qs = new URLSearchParams({
        includeExtendedMarkets: String(includeExtendedMarkets),
        techOnly: String(techOnly),
      });
      const res = await fetch(`/api/solution-providers/overview?${qs.toString()}`);
      if (!res.ok) return;
      const json = (await res.json()) as SolutionProvidersOverview;
      setOverview(json);
    } finally {
      setLoadingOverview(false);
    }
  }, [includeExtendedMarkets, techOnly]);

  const fetchLlmStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/solution-providers/llm-status");
      if (!res.ok) return;
      const json = (await res.json()) as LlmStatusResponse;
      setLlmStatus(json);
    } catch {
      // ignore transient status poll failures
    }
  }, []);

  const handleTestResetLlm = async () => {
    setTestingLlm(true);
    setStatusNotice(null);
    try {
      const data = await postJson<LlmTestResponse>(
        "/api/solution-providers/llm-test",
        {}
      );
      if (data.status) {
        setLlmStatus(data.status);
      } else {
        await fetchLlmStatus();
      }
      const anyOk = data.results.some((r) => r.ok);
      const probeSummary =
        typeof data.modelsEndpointOk === "boolean"
          ? data.modelsEndpointOk
            ? `NVIDIA /v1/models OK (${data.modelsCount ?? 0} models, ${data.modelsLatencyMs ?? 0}ms)`
            : `NVIDIA /v1/models failed (${data.modelsError || "error"}, ${data.modelsLatencyMs ?? 0}ms)`
          : "";
      const summary = data.results
        .map((r) => {
          if (!r.configured) return `${r.provider}: not configured`;
          const ttftNote =
            typeof r.ttftMs === "number" ? `, TTFT ${r.ttftMs}ms` : "";
          if (r.ok) {
            return `${r.provider}: OK (${r.modelTested}, ${r.latencyMs}ms${ttftNote})`;
          }
          const fmtNote = r.keyFormatOk ? "" : " [invalid key format]";
          return `${r.provider}${fmtNote} (${r.modelTested || "—"}): ${r.error || `HTTP ${r.httpStatus ?? "error"}`}`;
        })
        .join(" | ");
      setStatusNotice({
        type: anyOk ? "success" : "error",
        text: `AI Diagnostics: ${probeSummary ? `${probeSummary} || ` : ""}${summary}`,
      });
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Could not run AI diagnostic test.",
      });
    } finally {
      setTestingLlm(false);
    }
  };

  const fetchProviders = useCallback(async () => {
    setLoadingList(true);
    try {
      const qs = new URLSearchParams({
        includeExtendedMarkets: String(includeExtendedMarkets),
        techOnly: String(techOnly),
        categories:
          selectedCategories.length > 0 ? selectedCategories.join(",") : "All",
        countries:
          selectedCountries.length > 0 ? selectedCountries.join(",") : "All",
        source: sourceFilter,
        budgetTier: budgetTierFilter,
        search,
        page: String(page),
        limit: String(limit),
      });
      const res = await fetch(
        `/api/solution-providers/providers?${qs.toString()}`
      );
      if (!res.ok) return;
      const json = (await res.json()) as ProvidersPageResponse;
      setData(json);
    } finally {
      setLoadingList(false);
    }
  }, [
    includeExtendedMarkets,
    techOnly,
    selectedCategories,
    selectedCountries,
    sourceFilter,
    budgetTierFilter,
    search,
    page,
    limit,
  ]);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  useEffect(() => {
    void fetchLlmStatus();
  }, [fetchLlmStatus]);

  useEffect(() => {
    void fetchProviders();
  }, [fetchProviders]);

  useEffect(() => {
    if (!includeExtendedMarkets) {
      const excluded = new Set(["Vietnam", "Saudi Arabia", "UAE"]);
      setSelectedCountries((prev) => prev.filter((c) => !excluded.has(c)));
    }
  }, [includeExtendedMarkets]);

  // Poll overview & list while live grounded discovery scan runs
  useEffect(() => {
    const running = Boolean(overview?.job.running);
    const progressTotal =
      (overview?.job.providersAdded ?? 0) +
      (overview?.job.providersEnriched ?? 0);

    if (running) {
      wasRunningRef.current = true;
      if (progressTotal > lastBackedUpTotalRef.current) {
        lastBackedUpTotalRef.current = progressTotal;
        notifyCloudDataChanged();
      }
      if (!pollRef.current) {
        pollRef.current = setInterval(() => {
          void fetchOverview();
          void fetchProviders();
          void fetchLlmStatus();
        }, 2500);
      }
    } else {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
      if (wasRunningRef.current) {
        wasRunningRef.current = false;
        lastBackedUpTotalRef.current = 0;
        notifyCloudDataChanged();
        void fetchProviders();
        void fetchLlmStatus();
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
  }, [
    overview?.job.running,
    overview?.job.providersAdded,
    overview?.job.providersEnriched,
    overview?.job.lastError,
    overview?.job.currentStep,
    fetchOverview,
    fetchProviders,
    fetchLlmStatus,
  ]);

  const handleRefreshMerge = async () => {
    setMerging(true);
    setStatusNotice(null);
    try {
      const result = await postJson<{
        ok: boolean;
        totalProviders: number;
        multiSourceCount: number;
        techProvidersCount: number;
      }>("/api/solution-providers/sync-merge", {});
      notifyCloudDataChanged();
      await Promise.all([fetchOverview(), fetchProviders()]);
      setStatusNotice({
        type: "success",
        text: `Cross-source merge refreshed: ${result.totalProviders.toLocaleString()} unique companies consolidated (${result.multiSourceCount.toLocaleString()} multi-source verified).`,
      });
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Could not refresh cross-source merge.",
      });
    } finally {
      setMerging(false);
    }
  };

  const handleStartScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (scanCategories.length === 0) return;
    setStartingScan(true);
    setStatusNotice(null);
    try {
      const targetMarkets =
        scanMarketScope === "individual"
          ? [scanIndividualMarket]
          : CORE_GROUP_MARKETS;
      const res = await postJson<{
        started: boolean;
        alreadyRunning?: boolean;
      }>("/api/solution-providers/scan", {
        categories: scanCategories,
        markets: targetMarkets,
        targetPerPair: scanTargetPerPair,
        preferNvidia,
      });
      setScanModalOpen(false);
      if (res.alreadyRunning) {
        setStatusNotice({
          type: "success",
          text: "A live solution provider discovery scan is already running.",
        });
      }
      await Promise.all([fetchOverview(), fetchLlmStatus()]);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Could not start live discovery scan.",
      });
    } finally {
      setStartingScan(false);
    }
  };

  const handleCancelScan = async () => {
    try {
      await postJson("/api/solution-providers/scan/cancel", {});
      await fetchOverview();
    } catch {
      // ignore cancel failure
    }
  };

  const handlePasteExtract = async (dryRun: boolean) => {
    if (!pasteContent.trim() && !pasteEventUrl.trim()) {
      setPasteError(
        "Paste company names, text, or HTML (or provide an event website URL)."
      );
      return;
    }
    setPasteBusy(true);
    setPasteError(null);
    try {
      const res = await postJson<{
        dryRun: boolean;
        extracted: Array<{
          companyName: string;
          companyWebsite: string;
          websiteSource?:
            | "pasted"
            | "event-page"
            | "workspace-db"
            | "ai-verified"
            | "unresolved";
          category?: string;
          qualificationReason?: string;
        }>;
        extractedCount: number;
        resolvedCount?: number;
        unresolvedCompanies?: string[];
        skippedCount: number;
        eventMeta?: {
          url: string;
          title: string;
          datesHint: string;
          countryHint: string | null;
          linksFound: number;
        } | null;
        added?: number;
        enriched?: number;
        duplicatesSkipped?: number;
        totalProviders?: number;
      }>("/api/solution-providers/extract-from-pasted-content", {
        rawContent: pasteContent,
        eventUrl: pasteEventUrl.trim(),
        category: pasteCategory,
        market: pasteMarket,
        budgetFitTier: pasteBudgetTier,
        dryRun,
      });

      if (dryRun) {
        setPastePreview({
          items: res.extracted || [],
          resolvedCount: res.resolvedCount ?? 0,
          unresolvedCompanies: res.unresolvedCompanies || [],
          skippedCount: res.skippedCount || 0,
          eventMeta: res.eventMeta || null,
        });
      } else {
        notifyCloudDataChanged();
        await Promise.all([fetchOverview(), fetchProviders()]);
        const unresolvedList = res.unresolvedCompanies || [];
        const eventSuffix = res.eventMeta?.title
          ? ` from "${res.eventMeta.title}"`
          : "";
        const unresolvedNote =
          unresolvedList.length > 0
            ? ` Could not verify website for ${unresolvedList.length}: ${unresolvedList.join(", ")}.`
            : "";
        setStatusNotice({
          type: "success",
          text: `Imported${eventSuffix}: ${res.added ?? 0} added, ${res.enriched ?? 0} enriched with Events & Sponsors + Web Discovery, ${res.duplicatesSkipped ?? 0} skipped (${res.resolvedCount ?? res.extractedCount} websites verified of ${res.extractedCount} extracted).${unresolvedNote}`,
        });
        setPasteContent("");
        setPasteEventUrl("");
        setPastePreview(null);
        setScanModalOpen(false);
        setDiscoverModalTab("scan");
      }
    } catch (err) {
      setPasteError(
        err instanceof Error
          ? err.message
          : "Could not extract solution providers from pasted content."
      );
    } finally {
      setPasteBusy(false);
    }
  };

  const handleDeleteRow = async (item: SolutionProviderItem) => {
    if (confirmDeleteId !== item.id) {
      setConfirmDeleteId(item.id);
      return;
    }
    setDeletingId(item.id);
    setConfirmDeleteId(null);
    try {
      const res = await fetch(
        `/api/solution-providers/providers/${encodeURIComponent(item.id)}`,
        { method: "DELETE" }
      );
      if (!res.ok) throw new Error("Failed to delete solution provider.");
      if (onDeleteSolutionProviderFromCloud) {
        void onDeleteSolutionProviderFromCloud(item.id);
      }
      setStatusNotice({
        type: "success",
        text: `Removed "${item.companyName}" from All Solution Providers (suppressed from future merges).`,
      });
      await Promise.all([fetchOverview(), fetchProviders()]);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Failed to delete solution provider.",
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleSendToFront1 = (item: SolutionProviderItem) => {
    const cleanHost = item.companyWebsite
      ? item.companyWebsite.replace(/^https?:\/\/(www\.)?/i, "").split("/")[0]
      : "";
    const prospect: SponsorProspect = {
      id: `spv-f1-${item.id}-${Date.now()}`,
      projectId: activeProject.id,
      company: item.companyName,
      vertical: item.primaryCategory,
      region: item.primaryMarket,
      decisionMaker: "VP Marketing / Head of Field Marketing",
      role: item.budgetFitTier,
      emailPattern: cleanHost
        ? `firstname@${cleanHost}`
        : "Verified via web research",
      buyingSignal: item.qualificationReason,
      recommendedBrand:
        item.recommendedBrand === "GTN" ? "GTN" : activeProject.brand,
      recommendedFormat: mapRecommendedFormatToEventFormat(
        item.recommendedFormat
      ),
      fitTier:
        item.budgetFitTier === "Enterprise / High Budget" ||
        item.budgetFitTier === "Growth / Funded"
          ? "High"
          : "Medium",
      stage: "Discovered",
      sourceUrl: item.sourceUrls[0] || item.companyWebsite,
      notes: `Sources: ${item.sources.join(", ")} · Scale: ${item.estimatedScale}${
        item.fundingAmount ? ` · Funding: ${item.fundingAmount}` : ""
      }${item.companyWebsite ? ` · Website: ${item.companyWebsite}` : ""}`,
    };
    onSendSponsorToFront1([prospect]);
    setSentIds((prev) => ({ ...prev, [item.id]: true }));
    setStatusNotice({
      type: "success",
      text: `Sent "${item.companyName}" to Front 1 Sponsor Prospects with verified proof links.`,
    });
  };

  const buildExportQueryString = () => {
    const qs = new URLSearchParams({
      includeExtendedMarkets: String(includeExtendedMarkets),
      techOnly: String(techOnly),
      categories:
        selectedCategories.length > 0 ? selectedCategories.join(",") : "All",
      countries:
        selectedCountries.length > 0 ? selectedCountries.join(",") : "All",
      source: sourceFilter,
      budgetTier: budgetTierFilter,
      search,
    });
    return qs.toString();
  };

  const handleExportCsv = () => {
    window.location.href = `/api/solution-providers/export?${buildExportQueryString()}`;
  };

  const handleCopyForSheets = async () => {
    setCopyingSheets(true);
    try {
      const { rowCount } = await copyCsvEndpointForGoogleSheets(
        `/api/solution-providers/export?${buildExportQueryString()}`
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
    ? overview?.allMarkets || ALL_MARKETS
    : overview?.defaultMarkets || CORE_GROUP_MARKETS;
  const job = overview?.job;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-950 font-display">
              All Solution Providers
            </h1>
            <InfoTip
              title="Master B2B Solution Provider Directory"
              text="Consolidates and deduplicates genuine B2B Enterprise Technology Solution Providers across Events & Sponsors, News & PR, and live Web Discovery into strictly 1 row per company. Media outlets, mega-cap giants, pure B2C brands, and low-budget organizations are excluded."
            />
          </div>
          <p className="text-[15px] text-slate-600">
            Unified, deduplicated B2B enterprise vendors qualified for
            conferences, executive roundtables, and sponsor budgets
            {overview?.lastMergedAt
              ? ` · Last merged ${formatDateShort(overview.lastMergedAt)}`
              : ""}
            .
          </p>
          {llmStatus && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[12px] font-semibold ${getEngineBadgeClass(
                  llmStatus.activeProvider
                )}`}
              >
                <Cpu className="h-3.5 w-3.5 shrink-0" />
                <span>
                  AI Engine:{" "}
                  {llmStatus.activeProvider
                    ? formatEngineLabel(
                        llmStatus.activeProvider,
                        llmStatus.activeModel
                      )
                    : llmStatus.geminiConfigured ||
                        llmStatus.nvidiaConfigured ||
                        llmStatus.nvidiaUltraConfigured
                      ? "All Providers Cooling Down / Unavailable"
                      : "No AI Key Active"}
                </span>
              </span>
              <button
                type="button"
                onClick={() => void handleTestResetLlm()}
                disabled={testingLlm}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-0.5 text-[12px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                {testingLlm ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                {testingLlm ? "Testing AI..." : "Test / Reset AI"}
              </button>
              {llmStatus.providers?.gemini?.cooldownRemainingSec > 0 && (
                <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11.5px] font-medium text-amber-900">
                  Gemini cooldown ({llmStatus.providers.gemini.cooldownRemainingSec}s)
                </span>
              )}
              {!llmStatus.activeProvider && llmStatus.stats?.lastError && (
                <span className="text-[11.5px] font-medium text-rose-700 break-words">
                  {llmStatus.stats.lastError}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleRefreshMerge()}
            disabled={merging}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-[14px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${merging ? "animate-spin" : ""}`} />
            {merging ? "Merging..." : "Refresh Merge"}
          </button>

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
              ? `Discovering (${job.pairsChecked}/${job.totalPairs})...`
              : "Discover Solution Providers"}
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

      {/* Live Background Discovery Scan Progress */}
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
            {typeof job.totalFeeds === "number" && job.totalFeeds > 0 && (
              <span>
                Feeds:{" "}
                <strong className="font-mono">
                  {job.feedsChecked ?? 0}/{job.totalFeeds}
                </strong>
              </span>
            )}
            {typeof job.headlinesFetched === "number" &&
              job.headlinesFetched > 0 && (
                <span>
                  Headlines:{" "}
                  <strong className="font-mono">{job.headlinesFetched}</strong>
                </span>
              )}
            {typeof job.totalBatches === "number" && job.totalBatches > 0 ? (
              <span>
                Batches:{" "}
                <strong className="font-mono">
                  {job.batchesDone ?? 0}/{job.totalBatches}
                </strong>
              </span>
            ) : (
              <span>
                Pairs:{" "}
                <strong className="font-mono">
                  {job.pairsChecked}/{job.totalPairs}
                </strong>
              </span>
            )}
            <span>
              Added:{" "}
              <strong className="font-mono">{job.providersAdded}</strong>
            </span>
            <span>
              Enriched:{" "}
              <strong className="font-mono">{job.providersEnriched}</strong>
            </span>
            <span>
              Duplicates Skipped:{" "}
              <strong className="font-mono">{job.duplicatesSkipped}</strong>
            </span>
            <span>
              Unqualified Filtered:{" "}
              <strong className="font-mono">{job.disqualifiedCount}</strong>
            </span>
            {(job.failoversCount ?? 0) > 0 && (
              <span>
                Failovers:{" "}
                <strong className="font-mono">{job.failoversCount}</strong>
              </span>
            )}
            {(job.retriesCount ?? 0) > 0 && (
              <span>
                Retries:{" "}
                <strong className="font-mono">{job.retriesCount}</strong>
              </span>
            )}
            {(job.skippedBatches ?? 0) > 0 && (
              <span>
                Skipped Batches:{" "}
                <strong className="font-mono">{job.skippedBatches}</strong>
              </span>
            )}
            {job.lastProvider && (
              <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-white/80 px-2 py-0.5 text-[12px] font-semibold text-indigo-950">
                <Cpu className="h-3 w-3 shrink-0" />
                {formatEngineLabel(job.lastProvider, job.lastModel)}
              </span>
            )}
          </div>
        </div>
      )}

      {/* 4 Compact KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[13px] font-semibold text-slate-600">
            Total Unique Solution Providers
          </p>
          <p className="mt-1 font-mono text-2xl font-extrabold text-slate-950 tabular-nums">
            {loadingOverview
              ? "—"
              : (overview?.totalProviders ?? 0).toLocaleString()}
          </p>
          <p className="mt-0.5 text-[12.5px] text-slate-500">
            1 row per company ({activeMarkets.length} active markets)
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[13px] font-semibold text-slate-600 flex items-center gap-1.5">
            <Layers className="h-4 w-4 text-indigo-700" />
            Multi-Source Verified
          </p>
          <p className="mt-1 font-mono text-2xl font-extrabold text-indigo-900 tabular-nums">
            {loadingOverview
              ? "—"
              : (overview?.multiSourceCount ?? 0).toLocaleString()}
          </p>
          <p className="mt-0.5 text-[12.5px] text-slate-500">
            Confirmed across 2+ independent sources
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[13px] font-semibold text-slate-600 flex items-center gap-1.5">
            <TrendingUp className="h-4 w-4 text-emerald-700" />
            High-Budget / Funded Fit
          </p>
          <p className="mt-1 font-mono text-2xl font-extrabold text-emerald-800 tabular-nums">
            {loadingOverview
              ? "—"
              : (overview?.highBudgetOrFundedCount ?? 0).toLocaleString()}
          </p>
          <p className="mt-0.5 text-[12.5px] text-slate-500">
            Enterprise sponsors &amp; Series A+ funded
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[13px] font-semibold text-slate-600 flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-slate-700" />
            Tech Solution Providers
          </p>
          <p className="mt-1 font-mono text-2xl font-extrabold text-slate-950 tabular-nums">
            {loadingOverview
              ? "—"
              : (overview?.techProvidersCount ?? 0).toLocaleString()}
          </p>
          <p className="mt-0.5 text-[12.5px] text-slate-500">
            Verified B2B enterprise tech vendors
          </p>
        </div>
      </div>

      {/* Category Buckets Grid */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2">
          <h2 className="text-[15px] font-bold text-slate-900">
            Category Buckets
          </h2>
          <InfoTip
            title="Exact 6 Category Buckets"
            text="Select one or more category buckets to filter consolidated B2B solution providers."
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
              {(overview?.totalProviders ?? 0).toLocaleString()}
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

      {/* Markets & Filters Bar */}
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

          <div className="flex flex-wrap items-center gap-2">
            <label
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[13.5px] font-semibold cursor-pointer select-none transition-colors ${
                techOnly
                  ? "border-emerald-400 bg-emerald-50 text-emerald-950"
                  : "border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100"
              }`}
            >
              <input
                type="checkbox"
                checked={techOnly}
                onChange={(e) => {
                  setTechOnly(e.target.checked);
                  setPage(1);
                }}
                className="h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-700 cursor-pointer"
              />
              <span>Tech Solution Providers Only</span>
              {typeof overview?.techProvidersCount === "number" && (
                <span
                  className={`font-mono text-[12.5px] tabular-nums ${
                    techOnly ? "text-emerald-800" : "text-slate-500"
                  }`}
                >
                  {overview.techProvidersCount}
                </span>
              )}
              <InfoTip
                title="Tech Solution Providers Only"
                text="Strictly shows genuine B2B technology solution providers selling software, SaaS, cloud, data centre, cybersecurity, AI, MarTech, or enterprise FinTech platforms to other enterprises."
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

        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search company, website, event sponsor history, news article, funding round, or qualification..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-[15px] text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
          {/* Source Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] font-bold uppercase tracking-wider text-slate-500 mr-1">
              Source:
            </span>
            {SOURCE_FILTER_OPTIONS.map((opt) => {
              const active = sourceFilter === opt;
              const label = opt === "all" ? "All Sources" : opt;
              const count =
                opt === "all"
                  ? overview?.totalProviders
                  : overview?.sourceCounts?.[opt];
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => {
                    setSourceFilter(opt);
                    setPage(1);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {label}
                  {typeof count === "number" && (
                    <span
                      className={`ml-1.5 font-mono text-[12px] tabular-nums ${
                        active ? "text-slate-300" : "text-slate-500"
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Budget Tier Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] font-bold uppercase tracking-wider text-slate-500 mr-1">
              Budget:
            </span>
            {BUDGET_FILTER_OPTIONS.map((opt) => {
              const active = budgetTierFilter === opt;
              const label = opt === "all" ? "All Tiers" : opt;
              const count =
                opt === "all"
                  ? overview?.totalProviders
                  : overview?.budgetTierCounts?.[opt];
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => {
                    setBudgetTierFilter(opt);
                    setPage(1);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? "border-indigo-700 bg-indigo-700 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {label}
                  {typeof count === "number" && (
                    <span
                      className={`ml-1.5 font-mono text-[12px] tabular-nums ${
                        active ? "text-indigo-200" : "text-slate-500"
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Unified Deduplicated Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[13px] font-bold uppercase tracking-wider text-slate-600">
                <th className="px-4 py-3.5">Company</th>
                <th className="px-4 py-3.5">Category &amp; Market</th>
                <th className="px-4 py-3.5">Sources &amp; Signals</th>
                <th className="px-4 py-3.5">Qualification &amp; Fit</th>
                <th className="px-4 py-3.5 whitespace-nowrap">Latest Date</th>
                <th className="px-4 py-3.5 text-right whitespace-nowrap">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-[14.5px]">
              {loadingList ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-12 text-center text-slate-500"
                  >
                    <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />
                    Loading consolidated solution providers...
                  </td>
                </tr>
              ) : data.items.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-14 text-center text-slate-600 space-y-2"
                  >
                    <Layers className="mx-auto h-7 w-7 text-slate-400" />
                    <p className="font-semibold text-slate-900">
                      No solution providers match the current filters.
                    </p>
                    <p className="text-[14px] text-slate-500">
                      Click{" "}
                      <strong className="text-slate-900">Refresh Merge</strong>{" "}
                      to sync Events &amp; News records or{" "}
                      <strong className="text-slate-900">
                        Discover Solution Providers
                      </strong>{" "}
                      to search live via Google.
                    </p>
                  </td>
                </tr>
              ) : (
                data.items.map((item) => {
                  const isExpanded = Boolean(expandedIds[item.id]);
                  const extraCats = Math.max(0, item.categoriesList.length - 1);
                  const extraMarkets = Math.max(0, item.marketsList.length - 1);
                  const proofCount =
                    item.eventsParticipated.length +
                    item.newsArticles.length +
                    item.sourceUrls.length;

                  return (
                    <React.Fragment key={item.id}>
                      <tr className="hover:bg-slate-50/80 transition-colors align-top">
                        {/* Company */}
                        <td className="px-4 py-3.5 max-w-[260px]">
                          <p className="font-bold text-slate-950 leading-snug">
                            {item.companyName}
                          </p>
                          {item.companyWebsite && (
                            <a
                              href={item.companyWebsite}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-0.5 inline-flex items-center gap-1 text-[12.5px] font-medium text-indigo-700 hover:underline break-all"
                            >
                              <span>
                                {formatWebsiteLabel(item.companyWebsite)}
                              </span>
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          )}
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px]">
                            <span
                              className={`inline-flex items-center rounded border px-1.5 py-0.5 font-semibold ${getBudgetBadgeClass(
                                item.budgetFitTier
                              )}`}
                            >
                              {item.budgetFitTier}
                            </span>
                          </div>
                          {item.estimatedScale && (
                            <p className="mt-1 text-[12px] text-slate-500">
                              {item.estimatedScale}
                            </p>
                          )}
                        </td>

                        {/* Category & Market */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <p className="font-semibold text-slate-900">
                            {item.primaryCategory}
                            {extraCats > 0 && (
                              <span className="ml-1 text-[12px] font-medium text-slate-500">
                                +{extraCats}
                              </span>
                            )}
                          </p>
                          <p className="mt-0.5 text-[13px] text-slate-600">
                            {item.primaryMarket}
                            {extraMarkets > 0 && (
                              <span className="ml-1 text-[12px] text-slate-500">
                                +{extraMarkets}
                              </span>
                            )}
                          </p>
                          {!techOnly && !item.isTechSolutionVendor && (
                            <span className="mt-1 inline-flex items-center rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                              Non-Tech / Ecosystem
                            </span>
                          )}
                        </td>

                        {/* Sources & Signals */}
                        <td className="px-4 py-3.5 max-w-[260px]">
                          <div className="flex flex-wrap gap-1.5">
                            {item.sources.map((src) => (
                              <span
                                key={src}
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11.5px] font-semibold ${getSourceBadgeClass(
                                  src
                                )}`}
                              >
                                {src}
                              </span>
                            ))}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-slate-600">
                            {item.eventsParticipated.length > 0 && (
                              <span>
                                <strong className="font-mono text-slate-900">
                                  {item.eventsParticipated.length}
                                </strong>{" "}
                                event
                                {item.eventsParticipated.length === 1
                                  ? ""
                                  : "s"}
                              </span>
                            )}
                            {item.newsArticles.length > 0 && (
                              <span>
                                <strong className="font-mono text-slate-900">
                                  {item.newsArticles.length}
                                </strong>{" "}
                                article
                                {item.newsArticles.length === 1 ? "" : "s"}
                              </span>
                            )}
                            {item.fundingAmount && (
                              <span className="font-semibold text-emerald-800">
                                {item.fundingAmount}
                              </span>
                            )}
                          </div>
                          {proofCount > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedIds((prev) => ({
                                  ...prev,
                                  [item.id]: !prev[item.id],
                                }))
                              }
                              className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2 py-0.5 text-[12px] font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                            >
                              {isExpanded ? "Hide Proof" : "View Proof"}
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </td>

                        {/* Qualification & Fit */}
                        <td className="px-4 py-3.5 max-w-[300px]">
                          <p className="text-[13.5px] text-slate-800 leading-snug">
                            {item.qualificationReason}
                          </p>
                          <p className="mt-1 text-[12px] font-semibold text-indigo-800">
                            {item.recommendedBrand} · {item.recommendedFormat}
                          </p>
                        </td>

                        {/* Latest Activity Date */}
                        <td className="px-4 py-3.5 whitespace-nowrap text-[13.5px] font-medium text-slate-800">
                          {formatDateShort(item.latestActivityDate)}
                        </td>

                        {/* Actions */}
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

                      {/* Expandable Proof Drawer */}
                      {isExpanded && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={6} className="px-6 py-4 space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-[12.5px] font-bold uppercase tracking-wider text-slate-600">
                                Verified Evidence &amp; Cross-Source Proof for{" "}
                                {item.companyName}
                              </p>
                              <div className="flex flex-wrap gap-2 text-[12px] text-slate-600">
                                <span>
                                  Categories:{" "}
                                  <strong className="text-slate-800">
                                    {item.categoriesList.join(", ")}
                                  </strong>
                                </span>
                                <span>·</span>
                                <span>
                                  Markets:{" "}
                                  <strong className="text-slate-800">
                                    {item.marketsList.join(", ")}
                                  </strong>
                                </span>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                              {/* Linked Events */}
                              {item.eventsParticipated.length > 0 && (
                                <div className="space-y-1.5">
                                  <p className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-indigo-800">
                                    <Calendar className="h-3.5 w-3.5" />
                                    Events &amp; Sponsorships (
                                    {item.eventsParticipated.length})
                                  </p>
                                  <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                                    {item.eventsParticipated.map((ev, i) => {
                                      const href =
                                        ev.sourceUrl || ev.eventWebsite;
                                      return (
                                        <div
                                          key={`${ev.eventId}-${i}`}
                                          className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-[13px]"
                                        >
                                          <div className="min-w-0 flex-1">
                                            {href ? (
                                              <a
                                                href={href}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1 font-semibold text-indigo-800 hover:underline"
                                              >
                                                <span>{ev.eventName}</span>
                                                <ExternalLink className="h-3 w-3 shrink-0" />
                                              </a>
                                            ) : (
                                              <p className="font-semibold text-slate-900">
                                                {ev.eventName}
                                              </p>
                                            )}
                                            <p className="text-[12px] text-slate-600">
                                              {ev.role} · {ev.country} ·{" "}
                                              {ev.category}
                                            </p>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}

                              {/* Linked News & PR Articles */}
                              {item.newsArticles.length > 0 && (
                                <div className="space-y-1.5">
                                  <p className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-amber-900">
                                    <Newspaper className="h-3.5 w-3.5" />
                                    News, PR &amp; Funding Articles (
                                    {item.newsArticles.length})
                                  </p>
                                  <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                                    {item.newsArticles.map((art) => (
                                      <div
                                        key={art.id}
                                        className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-[13px]"
                                      >
                                        <div className="min-w-0 flex-1">
                                          <a
                                            href={art.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-start gap-1 font-semibold text-indigo-800 hover:underline leading-snug"
                                          >
                                            <span>{art.title}</span>
                                            <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" />
                                          </a>
                                          <p className="text-[12px] text-slate-600">
                                            <span className="font-semibold text-slate-800">
                                              {art.publisher}
                                            </span>{" "}
                                            · {art.signalType}
                                            {art.fundingAmount
                                              ? ` (${art.fundingAmount})`
                                              : ""}
                                          </p>
                                        </div>
                                        <span className="font-mono text-[12px] font-semibold text-slate-600 shrink-0">
                                          {formatDateShort(art.publishedAt)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>

                            {/* Web Discovery / All Source Proof URLs */}
                            {item.sourceUrls.length > 0 && (
                              <div className="space-y-1.5">
                                <p className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-emerald-800">
                                  <Globe className="h-3.5 w-3.5" />
                                  Verified Source URLs ({item.sourceUrls.length}
                                  )
                                </p>
                                <div className="flex flex-wrap gap-2">
                                  {item.sourceUrls.map((url, idx) => (
                                    <a
                                      key={`${url}-${idx}`}
                                      href={url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-medium text-indigo-700 hover:bg-indigo-50 hover:underline max-w-xs truncate"
                                    >
                                      <span className="truncate">
                                        {formatWebsiteLabel(url)}
                                      </span>
                                      <ExternalLink className="h-3 w-3 shrink-0" />
                                    </a>
                                  ))}
                                </div>
                              </div>
                            )}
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

      {/* Discover Solution Providers Modal */}
      {scanModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-950 font-display">
                  Discover Qualified B2B Solution Providers
                </h2>
                <p className="mt-0.5 text-[13.5px] text-slate-600">
                  {discoverModalTab === "scan"
                    ? "Scans live Google News RSS, press-wire feeds, and existing workspace records with automatic Gemini → NVIDIA fallback extraction and live HTTP website verification. Automatically filters out media, giants, B2C apps, and low-budget organizations."
                    : "Paste plain text or HTML lists of technology solution providers. Partner, sponsor, and exhibitor titles are automatically stripped — only company names and websites are saved under Events & Sponsors + Web Discovery."}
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

            <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-1">
              <button
                type="button"
                onClick={() => {
                  setDiscoverModalTab("scan");
                  setPasteError(null);
                }}
                className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-[13.5px] font-semibold transition-colors cursor-pointer ${
                  discoverModalTab === "scan"
                    ? "bg-white text-slate-950 shadow-sm border border-slate-200"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Radar className="h-4 w-4" />
                Live Discovery Scan
              </button>
              <button
                type="button"
                onClick={() => {
                  setDiscoverModalTab("paste");
                  setPasteError(null);
                }}
                className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-[13.5px] font-semibold transition-colors cursor-pointer ${
                  discoverModalTab === "paste"
                    ? "bg-white text-slate-950 shadow-sm border border-slate-200"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <ClipboardPaste className="h-4 w-4" />
                Paste Text / HTML
              </button>
            </div>

            {discoverModalTab === "scan" ? (
              <form onSubmit={handleStartScan} className="space-y-5">

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[13px] font-bold uppercase tracking-wider text-slate-600">
                  Categories to Discover
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setScanCategories(
                      scanCategories.length === categories.length
                        ? []
                        : [...categories]
                    )
                  }
                  className="text-[12.5px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                >
                  {scanCategories.length === categories.length
                    ? "Clear All"
                    : "Select All"}
                </button>
              </div>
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
                Markets Scope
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
                    {ALL_MARKETS.map((country) => {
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
                      Turn on{" "}
                      <strong className="text-slate-700">
                        Include Vietnam, Saudi Arabia &amp; UAE
                      </strong>{" "}
                      on the page to view results for {scanIndividualMarket}.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <label className="text-[13px] font-bold uppercase tracking-wider text-slate-600">
                Target Vendors per Category × Market
              </label>
              <div className="grid grid-cols-3 gap-2">
                {([6, 8, 12] as const).map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setScanTargetPerPair(n)}
                    className={`rounded-lg border px-3 py-2 text-[13.5px] font-semibold cursor-pointer ${
                      scanTargetPerPair === n
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {n} vendors / pair
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[13px] text-slate-800 cursor-pointer select-none hover:bg-slate-100">
              <input
                type="checkbox"
                checked={preferNvidia}
                onChange={(e) => setPreferNvidia(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-700 focus:ring-indigo-700 cursor-pointer"
              />
              <span className="leading-snug">
                <strong className="block font-semibold text-slate-900">
                  Prefer NVIDIA Fallback Engine
                </strong>
                <span className="text-[12px] text-slate-600">
                  Start directly on NVIDIA Fast Extraction (Fallback 1) and
                  skip Gemini while quota is exhausted.
                  {llmStatus &&
                  !llmStatus.nvidiaConfigured &&
                  !llmStatus.nvidiaUltraConfigured
                    ? " (Add NVIDIA_API_KEY / NVIDIA_ULTRA_API_KEY in Secrets to activate.)"
                    : ""}
                </span>
              </span>
            </label>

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
                      ? `Discover ${scanIndividualMarket}`
                      : "Start Group Discovery (5)"}
                  </>
                )}
              </button>
            </div>
          </form>
            ) : (
              <div className="space-y-4">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[12px] font-bold uppercase tracking-wider text-slate-600">
                      Event Website URL (Optional)
                    </label>
                    <span className="text-[11.5px] text-slate-500">
                      Pulls partner links, event title &amp; dates automatically
                    </span>
                  </div>
                  <input
                    type="url"
                    value={pasteEventUrl}
                    onChange={(e) => {
                      setPasteEventUrl(e.target.value);
                      setPastePreview(null);
                      setPasteError(null);
                    }}
                    placeholder="https://event-website.com/sponsors (optional — auto-extracts partner links & event info)"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px] text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="text-[12px] font-bold uppercase tracking-wider text-slate-600">
                      Category Bucket
                    </label>
                    <select
                      value={pasteCategory}
                      onChange={(e) => setPasteCategory(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px] text-slate-900 focus:border-slate-900 focus:outline-none"
                    >
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[12px] font-bold uppercase tracking-wider text-slate-600">
                      Market
                    </label>
                    <select
                      value={pasteMarket}
                      onChange={(e) => setPasteMarket(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px] text-slate-900 focus:border-slate-900 focus:outline-none"
                    >
                      {ALL_MARKETS.map((country) => (
                        <option key={country} value={country}>
                          {country}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[12px] font-bold uppercase tracking-wider text-slate-600">
                      Budget Fit Tier
                    </label>
                    <select
                      value={pasteBudgetTier}
                      onChange={(e) =>
                        setPasteBudgetTier(e.target.value as BudgetFitTier)
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px] text-slate-900 focus:border-slate-900 focus:outline-none"
                    >
                      <option value="Enterprise / High Budget">
                        Enterprise / High Budget
                      </option>
                      <option value="Growth / Funded">Growth / Funded</option>
                      <option value="Mid-Market Qualified">
                        Mid-Market Qualified
                      </option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[12px] font-bold uppercase tracking-wider text-slate-600">
                      Paste Text or Raw HTML
                    </label>
                    <span className="text-[12px] text-slate-500">
                      Source saved as:{" "}
                      <strong className="text-slate-700">
                        Events &amp; Sponsors + Web Discovery
                      </strong>
                    </span>
                  </div>
                  <textarea
                    value={pasteContent}
                    onChange={(e) => {
                      setPasteContent(e.target.value);
                      setPastePreview(null);
                      setPasteError(null);
                    }}
                    rows={8}
                    placeholder={`Paste plain company names (with or without websites) or raw HTML — partner/sponsor/exhibitor headings are stripped automatically.\n\nExample (no websites needed):\nOur Partners\nCO-PRESENTING PARTNER\nFreshworks\nPLATINUM PARTNER\nDevRev\nGOLD PARTNERS\nMendix\nRubrik\n\nExample (with websites or HTML):\nCrowdStrike - https://crowdstrike.com\n<a href="https://acronis.com"><img alt="Acronis" src="..."></a>`}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50/60 px-3.5 py-2.5 font-mono text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none"
                  />
                </div>

                {pasteError && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-900">
                    {pasteError}
                  </div>
                )}

                {pastePreview && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-2 text-[12.5px]">
                      <span className="font-semibold text-slate-900">
                        Preview: {pastePreview.resolvedCount ?? pastePreview.items.filter((i) => i.companyWebsite).length}{" "}
                        of {pastePreview.items.length} websites verified
                      </span>
                      {pastePreview.skippedCount > 0 && (
                        <span className="text-slate-500">
                          {pastePreview.skippedCount} partner/title{" "}
                          {pastePreview.skippedCount === 1 ? "line" : "lines"}{" "}
                          stripped
                        </span>
                      )}
                    </div>
                    {pastePreview.eventMeta?.title && (
                      <div className="border-b border-slate-200 bg-indigo-50/70 px-3.5 py-1.5 text-[12px] text-indigo-900">
                        Event info pulled:{" "}
                        <strong className="font-semibold">
                          {pastePreview.eventMeta.title}
                        </strong>
                        {pastePreview.eventMeta.datesHint
                          ? ` · ${pastePreview.eventMeta.datesHint}`
                          : ""}
                        {pastePreview.eventMeta.countryHint
                          ? ` · ${pastePreview.eventMeta.countryHint}`
                          : ""}
                        {` · ${pastePreview.eventMeta.linksFound} partner links scanned`}
                      </div>
                    )}
                    {pastePreview.unresolvedCompanies &&
                      pastePreview.unresolvedCompanies.length > 0 && (
                        <div className="border-b border-amber-200 bg-amber-50 px-3.5 py-1.5 text-[12px] text-amber-900">
                          Website not found for{" "}
                          {pastePreview.unresolvedCompanies.length}:{" "}
                          {pastePreview.unresolvedCompanies.join(", ")} (skipped
                          unless URL is added).
                        </div>
                      )}
                    <div className="max-h-52 overflow-y-auto divide-y divide-slate-200/70 bg-white">
                      {pastePreview.items.map((item, idx) => {
                        const sourceLabel =
                          item.websiteSource === "pasted"
                            ? "Pasted"
                            : item.websiteSource === "event-page"
                              ? "Event page"
                              : item.websiteSource === "workspace-db"
                                ? "Workspace DB"
                                : item.websiteSource === "ai-verified"
                                  ? "AI verified"
                                  : "Website not found";
                        const sourceTone =
                          item.websiteSource === "unresolved" ||
                          !item.companyWebsite
                            ? "bg-amber-50 text-amber-800 border-amber-200"
                            : item.websiteSource === "event-page"
                              ? "bg-indigo-50 text-indigo-800 border-indigo-200"
                              : "bg-emerald-50 text-emerald-800 border-emerald-200";
                        return (
                          <div
                            key={`${item.companyName}-${item.companyWebsite || idx}`}
                            className="flex items-center justify-between gap-3 px-3.5 py-2 text-[13px]"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-slate-900 truncate">
                                  {item.companyName}
                                </span>
                                {item.category && (
                                  <span className="hidden sm:inline text-[11px] text-slate-500 truncate">
                                    {item.category}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 max-w-[58%]">
                              {item.companyWebsite ? (
                                <span className="font-mono text-[12px] text-indigo-700 truncate">
                                  {item.companyWebsite}
                                </span>
                              ) : (
                                <span className="text-[12px] text-slate-400 italic">
                                  No URL
                                </span>
                              )}
                              <span
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${sourceTone}`}
                              >
                                {sourceLabel}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setScanModalOpen(false)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-[14px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={
                      pasteBusy ||
                      (!pasteContent.trim() && !pasteEventUrl.trim())
                    }
                    onClick={() => void handlePasteExtract(true)}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[14px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                  >
                    {pasteBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Search className="h-4 w-4" />
                    )}
                    Preview &amp; Find Websites
                  </button>
                  <button
                    type="button"
                    disabled={
                      pasteBusy ||
                      (!pasteContent.trim() && !pasteEventUrl.trim())
                    }
                    onClick={() => void handlePasteExtract(false)}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-950 px-5 py-2 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    {pasteBusy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Finding &amp; Adding...
                      </>
                    ) : (
                      <>
                        <Plus className="h-4 w-4" />
                        Add Solution Providers
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
