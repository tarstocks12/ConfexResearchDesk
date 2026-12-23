import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Globe,
  Building2,
  CalendarDays,
  ExternalLink,
  Search,
  Download,
  Plus,
  Loader2,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ArrowUpRight,
  Check,
  Upload,
  X,
  Clock,
  Sparkles,
  Radar,
  CalendarRange,
  Filter,
  Square,
  Layers,
  ShieldCheck,
  Pencil,
  Link2,
  Trash2,
  Copy,
} from "lucide-react";
import {
  EventsIntelOverview,
  OpsProject,
  ScanWindowPreset,
  SponsorProspect,
  SponsorRelevanceTier,
  TrackedEventSponsorItem,
  TrackedTechEventItem,
} from "../types/platform";
import { postJson } from "../lib/api";
import { notifyCloudDataChanged } from "../lib/cloudSync";
import { copyCsvEndpointForGoogleSheets } from "../lib/copyForSheets";
import { InfoTip } from "./InfoTip";
import { MultiSelectDropdown } from "./MultiSelectDropdown";
import { ManualEventPanel } from "./ManualEventPanel";
import { PasteEventLinkPanel } from "./PasteEventLinkPanel";
import { EditEventModal } from "./EditEventModal";

interface EventsIntelDashboardViewProps {
  activeProject: OpsProject;
  onSendSponsorToFront1: (items: SponsorProspect[]) => void;
  onDeleteEventFromCloud?: (
    eventId: string,
    deletedSponsorIds: string[],
    deletedSpeakerIds: string[]
  ) => Promise<void>;
  onDeleteSponsorFromCloud?: (sponsorId: string) => Promise<void>;
  onClearEventSponsorsFromCloud?: (
    deletedSponsorIds: string[]
  ) => Promise<void>;
  onDeleteCategoryRecordsFromCloud?: (
    deletedEventIds: string[],
    deletedSponsorIds: string[],
    deletedSpeakerIds: string[]
  ) => Promise<void>;
}

type ActiveTab = "events" | "sponsors";
type RelevanceFilter = "All" | "GTN_CTE_ONLY" | SponsorRelevanceTier;

interface EventsPageResponse {
  items: TrackedTechEventItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface SponsorsPageResponse {
  items: TrackedEventSponsorItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  eventsList: Array<{ id: string; name: string; country: string }>;
}

const FORMAT_OPTIONS = [
  "All",
  "Expo",
  "Conference",
  "Summit",
  "Convention",
  "Forum",
  "Festival",
];

const SCAN_WINDOW_PRESETS: Array<{ id: ScanWindowPreset; label: string }> = [
  { id: "2025-2027", label: "Jan 2025 – Dec 2027" },
  { id: "next-1m", label: "Next 1 Month" },
  { id: "next-2m", label: "Next 2 Months" },
  { id: "next-3m", label: "Next 3 Months" },
  { id: "next-6m", label: "Next 6 Months" },
  { id: "custom", label: "Custom Range" },
];

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "Pending";
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });
  } catch {
    return iso;
  }
}

function cleanHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function relevanceBadgeStyle(tier: SponsorRelevanceTier): string {
  switch (tier) {
    case "GTN & CTE High Fit":
      return "text-indigo-800 bg-indigo-50 border-indigo-200";
    case "CTE Target":
      return "text-emerald-800 bg-emerald-50 border-emerald-200";
    case "GTN Target":
      return "text-amber-900 bg-amber-50 border-amber-200";
    default:
      return "text-slate-600 bg-slate-100 border-slate-200";
  }
}

function parseSimpleCsv(rawText: string): Array<Record<string, string>> {
  const text = rawText.replace(/^\uFEFF/, "").trim();
  if (!text) return [];

  // Auto-detect delimiter from first non-empty line (comma, tab, or semicolon)
  const firstLine = text.split(/\r?\n/)[0] || "";
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const delimiter =
    tabCount > commaCount && tabCount >= semiCount
      ? "\t"
      : semiCount > commaCount
        ? ";"
        : ",";

  // Full RFC-4180 row/field parser (supports multiline quoted cells & escaped quotes)
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      row.push(cell.trim());
      cell = "";
    } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }

  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.replace(/^\uFEFF/, "").trim());
  const records: Array<Record<string, string>> = [];
  for (let r = 1; r < rows.length; r++) {
    const values = rows[r];
    if (!values.some((v) => v.length > 0)) continue;
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = (values[idx] || "").trim();
    });
    records.push(obj);
  }
  return records;
}

export const EventsIntelDashboardView: React.FC<
  EventsIntelDashboardViewProps
> = ({
  activeProject,
  onSendSponsorToFront1,
  onDeleteEventFromCloud,
  onDeleteSponsorFromCloud,
  onClearEventSponsorsFromCloud,
  onDeleteCategoryRecordsFromCloud,
}) => {
  const [confirmDeleteEventId, setConfirmDeleteEventId] = useState<
    string | null
  >(null);
  const [deletingRecordId, setDeletingRecordId] = useState<string | null>(null);
  const [deleteBucketsModalOpen, setDeleteBucketsModalOpen] = useState(false);
  const [deleteBucketsImpact, setDeleteBucketsImpact] = useState<{
    categories: string[];
    eventCount: number;
    sponsorCount: number;
    speakerCount: number;
  } | null>(null);
  const [loadingBucketsImpact, setLoadingBucketsImpact] = useState(false);
  const [deletingBuckets, setDeletingBuckets] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("events");
  const [overview, setOverview] = useState<EventsIntelOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);

  // Scan Date Window Custom Range controls
  const [showCustomRange, setShowCustomRange] = useState(false);
  const [customStartMonth, setCustomStartMonth] = useState("2025-01");
  const [customEndMonth, setCustomEndMonth] = useState("2027-12");
  const [updatingWindow, setUpdatingWindow] = useState(false);

  // Tab 1: Events filters & pagination (multi-select Countries & Tech Categories)
  const [eventCountries, setEventCountries] = useState<string[]>([]);
  const [eventCategories, setEventCategories] = useState<string[]>([]);
  const [eventBrandFit, setEventBrandFit] = useState<string>("All");
  const [eventFormat, setEventFormat] = useState<string>("All");
  const [eventVerificationFilter, setEventVerificationFilter] = useState<
    "all" | "verified" | "unverified"
  >("all");
  const [eventConcludedOnly, setEventConcludedOnly] = useState<boolean>(false);
  const [eventSearch, setEventSearch] = useState<string>("");
  const [eventPage, setEventPage] = useState<number>(1);
  const [eventLimit, setEventLimit] = useState<number>(100);
  const [eventsData, setEventsData] = useState<EventsPageResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 100,
    totalPages: 1,
  });
  const [loadingEvents, setLoadingEvents] = useState(false);

  // Tab 1: Checkbox selection & bulk actions (Delete / Deep Crawl)
  const [selectedEventIds, setSelectedEventIds] = useState<string[]>([]);
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkCrawling, setBulkCrawling] = useState(false);
  const [bulkCrawlProgress, setBulkCrawlProgress] = useState<{
    current: number;
    total: number;
    currentName: string;
    addedSponsors: number;
    failed: number;
  } | null>(null);
  const bulkCrawlCancelRef = useRef(false);

  // Tab 2: Sponsors filters, toggles & pagination (multi-select Events, Countries & Tech Categories)
  const [sponsorEventIds, setSponsorEventIds] = useState<string[]>([]);
  const [sponsorCountries, setSponsorCountries] = useState<string[]>([]);
  const [sponsorCategories, setSponsorCategories] = useState<string[]>([]);
  const [sponsorRelevance, setSponsorRelevance] =
    useState<RelevanceFilter>("All");
  const [uniqueBrandsOnly, setUniqueBrandsOnly] = useState<boolean>(false);
  const [paidTechOnly, setPaidTechOnly] = useState<boolean>(false);
  const [expandedBrandIds, setExpandedBrandIds] = useState<
    Record<string, boolean>
  >({});
  const [sponsorSearch, setSponsorSearch] = useState<string>("");
  const [sponsorPage, setSponsorPage] = useState<number>(1);
  const [sponsorLimit, setSponsorLimit] = useState<number>(100);
  const [sponsorsData, setSponsorsData] = useState<SponsorsPageResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 100,
    totalPages: 1,
    eventsList: [],
  });
  const [loadingSponsors, setLoadingSponsors] = useState(false);

  // Manual Deep Scan Modal
  const [manualScanModalOpen, setManualScanModalOpen] = useState(false);
  const [scanMode, setScanMode] = useState<"both" | "events" | "sponsors">(
    "both"
  );
  const [scanDepth, setScanDepth] = useState<"standard" | "deep">("standard");
  const [scanTimeframeMode, setScanTimeframeMode] = useState<
    "prev-6-next-6" | "relative-months"
  >("prev-6-next-6");
  const [scanPrevMonths, setScanPrevMonths] = useState<number>(6);
  const [scanNextMonths, setScanNextMonths] = useState<number>(6);
  const [scanCountries, setScanCountries] = useState<string[]>([
    "India",
    "Singapore",
    "Indonesia",
    "Malaysia",
    "Philippines",
    "Vietnam",
    "Saudi Arabia",
    "UAE",
  ]);
  const [startingScan, setStartingScan] = useState(false);

  // Collapsible Inline "Add Event Manually" Panel & "Paste Event Link" Panel (collapsed by default)
  const [manualEventPanelOpen, setManualEventPanelOpen] = useState(false);
  const [pasteLinkPanelOpen, setPasteLinkPanelOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<TrackedTechEventItem | null>(
    null
  );

  // Per-Event Deep Sponsor Crawl Modal
  const [crawlTargetEvent, setCrawlTargetEvent] =
    useState<TrackedTechEventItem | null>(null);
  const [crawlDirectoryUrl, setCrawlDirectoryUrl] = useState("");
  const [crawlPasses, setCrawlPasses] = useState<number>(2);
  const [crawlingEvent, setCrawlingEvent] = useState(false);

  // Add Sponsor / Bulk Import Modals
  const [addModalType, setAddModalType] = useState<null | "sponsor" | "import">(
    null
  );
  const [newSponsorForm, setNewSponsorForm] = useState({
    eventId: "",
    companyName: "",
    companyWebsite: "",
    role: "Sponsor & Exhibitor",
  });
  const [importType, setImportType] = useState<"events" | "sponsors">("events");
  const [importText, setImportText] = useState("");
  const [importDefaultEventId, setImportDefaultEventId] = useState("");
  const [submittingModal, setSubmittingModal] = useState(false);

  const [copyingSheets, setCopyingSheets] = useState(false);
  const [copiedSheets, setCopiedSheets] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [promotedIds, setPromotedIds] = useState<Record<string, boolean>>({});
  const [showRefreshLogs, setShowRefreshLogs] = useState(false);

  const fetchOverview = useCallback(async () => {
    try {
      const res = await fetch("/api/events-intel/overview");
      if (!res.ok) return;
      const data = (await res.json()) as EventsIntelOverview;
      setOverview(data);
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const handleDeleteEvent = async (evt: TrackedTechEventItem) => {
    if (confirmDeleteEventId !== evt.id) {
      setConfirmDeleteEventId(evt.id);
      return;
    }
    setDeletingRecordId(evt.id);
    setConfirmDeleteEventId(null);
    try {
      const res = await fetch(
        `/api/events-intel/events/${encodeURIComponent(evt.id)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Could not delete event.");
      }
      const data = (await res.json()) as {
        deletedSponsorIds?: string[];
        deletedSpeakerIds?: string[];
      };
      if (onDeleteEventFromCloud) {
        await onDeleteEventFromCloud(
          evt.id,
          data.deletedSponsorIds || [],
          data.deletedSpeakerIds || []
        );
      }
      setStatusNotice({
        type: "success",
        text: `Deleted "${evt.name}" (${(data.deletedSponsorIds || []).length} sponsor(s) & ${(data.deletedSpeakerIds || []).length} speaker(s)) from workspace and Cloud Vault.`,
      });
      await Promise.all([fetchOverview(), fetchEvents(), fetchSponsors()]);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to delete event.",
      });
    } finally {
      setDeletingRecordId(null);
    }
  };

  const handleDeleteSponsorRow = async (sp: TrackedEventSponsorItem) => {
    setDeletingRecordId(sp.id);
    try {
      const res = await fetch(
        `/api/events-intel/sponsors/${encodeURIComponent(sp.id)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Could not delete sponsor.");
      }
      if (onDeleteSponsorFromCloud) {
        await onDeleteSponsorFromCloud(sp.id);
      }
      setStatusNotice({
        type: "success",
        text: `Deleted sponsor "${sp.companyName}" (${sp.eventName}) from workspace and Cloud Vault.`,
      });
      await Promise.all([fetchOverview(), fetchEvents(), fetchSponsors()]);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to delete sponsor.",
      });
    } finally {
      setDeletingRecordId(null);
    }
  };

  const handleOpenDeleteBucketsModal = async () => {
    if (eventCategories.length === 0) return;
    setDeleteBucketsModalOpen(true);
    setDeleteBucketsImpact(null);
    setLoadingBucketsImpact(true);
    try {
      const qs = new URLSearchParams({
        categories: eventCategories.join(","),
      });
      const res = await fetch(`/api/events-intel/categories/impact?${qs.toString()}`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Could not calculate bucket impact.");
      }
      const data = (await res.json()) as {
        categories: string[];
        eventCount: number;
        sponsorCount: number;
        speakerCount: number;
      };
      setDeleteBucketsImpact(data);
    } catch (err) {
      setDeleteBucketsModalOpen(false);
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Could not inspect selected category buckets.",
      });
    } finally {
      setLoadingBucketsImpact(false);
    }
  };

  const handleConfirmDeleteBuckets = async () => {
    const targets = deleteBucketsImpact?.categories || eventCategories;
    if (targets.length === 0) return;
    setDeletingBuckets(true);
    setStatusNotice(null);
    try {
      const data = await postJson<{
        deletedCategories: string[];
        deletedEventIds: string[];
        deletedSponsorIds: string[];
        deletedSpeakerIds: string[];
      }>("/api/events-intel/categories/delete", {
        categories: targets,
      });

      if (onDeleteCategoryRecordsFromCloud) {
        await onDeleteCategoryRecordsFromCloud(
          data.deletedEventIds || [],
          data.deletedSponsorIds || [],
          data.deletedSpeakerIds || []
        );
      }

      const deletedSet = new Set(data.deletedCategories || []);
      setEventCategories((prev) => prev.filter((c) => !deletedSet.has(c)));
      setSponsorCategories((prev) => prev.filter((c) => !deletedSet.has(c)));
      setEventPage(1);
      setSponsorPage(1);
      setDeleteBucketsModalOpen(false);
      setDeleteBucketsImpact(null);
      setStatusNotice({
        type: "success",
        text: `Deleted category bucket(s) (${data.deletedCategories.join(", ")}): removed ${data.deletedEventIds.length} event(s), ${data.deletedSponsorIds.length} sponsor(s), and ${data.deletedSpeakerIds.length} speaker(s) permanently.`,
      });
      await Promise.all([fetchOverview(), fetchEvents(), fetchSponsors()]);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Failed to delete selected category bucket(s).",
      });
    } finally {
      setDeletingBuckets(false);
    }
  };

  // Expose helper for clearing all sponsors of a filtered event if needed
  const _handleClearEventSponsors = async (
    eventId: string,
    eventName: string
  ) => {
    setDeletingRecordId(eventId);
    try {
      const res = await fetch(
        `/api/events-intel/events/${encodeURIComponent(eventId)}/sponsors`,
        { method: "DELETE" }
      );
      if (!res.ok) throw new Error("Could not clear sponsors.");
      const data = (await res.json()) as { deletedSponsorIds?: string[] };
      if (onClearEventSponsorsFromCloud && data.deletedSponsorIds?.length) {
        await onClearEventSponsorsFromCloud(data.deletedSponsorIds);
      }
      setStatusNotice({
        type: "success",
        text: `Cleared ${(data.deletedSponsorIds || []).length} sponsor(s) for "${eventName}".`,
      });
      await Promise.all([fetchOverview(), fetchEvents(), fetchSponsors()]);
    } finally {
      setDeletingRecordId(null);
    }
  };
  void _handleClearEventSponsors;

  const fetchEvents = useCallback(async () => {
    setLoadingEvents(true);
    try {
      const params = new URLSearchParams({
        page: String(eventPage),
        limit: String(eventLimit),
        countries: eventCountries.length > 0 ? eventCountries.join(",") : "All",
        categories:
          eventCategories.length > 0 ? eventCategories.join(",") : "All",
        brandFit: eventBrandFit,
        format: eventFormat,
        verificationStatus: eventVerificationFilter,
        concludedOnly: eventConcludedOnly ? "true" : "false",
        search: eventSearch,
      });
      const res = await fetch(`/api/events-intel/events?${params.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as EventsPageResponse;
      setEventsData(data);
    } finally {
      setLoadingEvents(false);
    }
  }, [
    eventPage,
    eventLimit,
    eventCountries,
    eventCategories,
    eventBrandFit,
    eventFormat,
    eventVerificationFilter,
    eventConcludedOnly,
    eventSearch,
  ]);

  const toggleSelectEvent = (eventId: string) => {
    setSelectedEventIds((prev) =>
      prev.includes(eventId)
        ? prev.filter((id) => id !== eventId)
        : [...prev, eventId]
    );
  };

  const pageEventIds = eventsData.items.map((e) => e.id);
  const allOnPageSelected =
    pageEventIds.length > 0 &&
    pageEventIds.every((id) => selectedEventIds.includes(id));

  const toggleSelectAllOnPage = () => {
    if (allOnPageSelected) {
      const pageSet = new Set(pageEventIds);
      setSelectedEventIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedEventIds((prev) =>
        Array.from(new Set([...prev, ...pageEventIds]))
      );
    }
  };

  const handleConfirmBulkDeleteEvents = async () => {
    if (selectedEventIds.length === 0) return;
    setBulkDeleting(true);
    setStatusNotice(null);
    try {
      const data = await postJson<{
        deletedCount: number;
        deletedEventIds: string[];
        deletedSponsorIds: string[];
        deletedSpeakerIds: string[];
      }>("/api/events-intel/events/bulk-delete", {
        eventIds: selectedEventIds,
      });

      if (onDeleteCategoryRecordsFromCloud && data.deletedEventIds.length > 0) {
        await onDeleteCategoryRecordsFromCloud(
          data.deletedEventIds,
          data.deletedSponsorIds || [],
          data.deletedSpeakerIds || []
        );
      }

      setSelectedEventIds([]);
      setBulkDeleteModalOpen(false);
      setStatusNotice({
        type: "success",
        text: `Deleted ${data.deletedCount} event(s), ${(data.deletedSponsorIds || []).length} sponsor(s), and ${(data.deletedSpeakerIds || []).length} speaker(s) from workspace and Cloud Vault.`,
      });
      await Promise.all([fetchOverview(), fetchEvents(), fetchSponsors()]);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Failed to bulk delete selected events.",
      });
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleBulkDeepCrawl = async () => {
    if (selectedEventIds.length === 0 || bulkCrawling) return;
    bulkCrawlCancelRef.current = false;
    setBulkCrawling(true);
    setStatusNotice(null);

    const targets = [...selectedEventIds];
    const nameMap = new Map(eventsData.items.map((e) => [e.id, e.name]));
    let totalAdded = 0;
    let failed = 0;
    let completed = 0;

    try {
      for (let i = 0; i < targets.length; i += 1) {
        if (bulkCrawlCancelRef.current) break;
        const eventId = targets[i];
        const eventName = nameMap.get(eventId) || `Event ${i + 1}`;
        setBulkCrawlProgress({
          current: i + 1,
          total: targets.length,
          currentName: eventName,
          addedSponsors: totalAdded,
          failed,
        });

        try {
          const data = await postJson<{ addedCount?: number }>(
            "/api/events-intel/harvest-sponsors",
            { eventId, passes: 2 }
          );
          totalAdded += data.addedCount || 0;
        } catch {
          failed += 1;
        }
        completed += 1;
      }

      if (totalAdded > 0) {
        notifyCloudDataChanged();
      }
      const wasCancelled = bulkCrawlCancelRef.current;
      setStatusNotice({
        type: failed > 0 && totalAdded === 0 ? "error" : "success",
        text: wasCancelled
          ? `Bulk deep crawl stopped after ${completed}/${targets.length} event(s). Added ${totalAdded} verified sponsor(s)${failed > 0 ? ` (${failed} failed)` : ""}.`
          : `Bulk deep crawl finished for ${completed} event(s). Added ${totalAdded} verified sponsor(s)${failed > 0 ? ` (${failed} failed or unreachable)` : ""}.`,
      });
      await Promise.all([fetchOverview(), fetchEvents(), fetchSponsors()]);
    } finally {
      setBulkCrawling(false);
      setBulkCrawlProgress(null);
      bulkCrawlCancelRef.current = false;
    }
  };

  const fetchSponsors = useCallback(async () => {
    setLoadingSponsors(true);
    try {
      const params = new URLSearchParams({
        page: String(sponsorPage),
        limit: String(sponsorLimit),
        eventIds:
          sponsorEventIds.length > 0 ? sponsorEventIds.join(",") : "All",
        countries:
          sponsorCountries.length > 0 ? sponsorCountries.join(",") : "All",
        categories:
          sponsorCategories.length > 0 ? sponsorCategories.join(",") : "All",
        relevance: sponsorRelevance,
        uniqueBrands: String(uniqueBrandsOnly),
        paidTechOnly: String(paidTechOnly),
        search: sponsorSearch,
      });
      const res = await fetch(`/api/events-intel/sponsors?${params.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as SponsorsPageResponse;
      setSponsorsData(data);
    } finally {
      setLoadingSponsors(false);
    }
  }, [
    sponsorPage,
    sponsorLimit,
    sponsorEventIds,
    sponsorCountries,
    sponsorCategories,
    sponsorRelevance,
    uniqueBrandsOnly,
    paidTechOnly,
    sponsorSearch,
  ]);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  useEffect(() => {
    void fetchEvents();
  }, [fetchEvents]);

  useEffect(() => {
    void fetchSponsors();
  }, [fetchSponsors]);

  // Poll overview & tables while deep scan or Sunday refresh is running
  const prevScanSnapshotRef = useRef<{ running: boolean; addedTotal: number }>({
    running: false,
    addedTotal: 0,
  });

  useEffect(() => {
    const job = overview?.schedule.job;
    if (!job) return;
    const addedTotal =
      (job.eventsAddedThisRun || 0) + (job.sponsorsAddedThisRun || 0);
    const prev = prevScanSnapshotRef.current;
    if (
      (prev.running && !job.running) ||
      (job.running && addedTotal > prev.addedTotal)
    ) {
      notifyCloudDataChanged();
    }
    prevScanSnapshotRef.current = { running: job.running, addedTotal };
  }, [
    overview?.schedule.job.running,
    overview?.schedule.job.eventsAddedThisRun,
    overview?.schedule.job.sponsorsAddedThisRun,
  ]);

  useEffect(() => {
    if (!overview?.schedule.job.running) return;
    const timer = setInterval(() => {
      void fetchOverview();
      void fetchEvents();
      void fetchSponsors();
    }, 3000);
    return () => clearInterval(timer);
  }, [overview?.schedule.job.running, fetchOverview, fetchEvents, fetchSponsors]);

  const handleSelectScanWindow = async (
    preset: ScanWindowPreset,
    startDate?: string,
    endDate?: string
  ) => {
    if (preset === "custom" && (!startDate || !endDate)) {
      setShowCustomRange(true);
      return;
    }
    setUpdatingWindow(true);
    setStatusNotice(null);
    try {
      const data = await postJson<{ scanWindow: EventsIntelOverview["scanWindow"] }>(
        "/api/events-intel/scan-window",
        { preset, startDate, endDate }
      );
      setShowCustomRange(false);
      setStatusNotice({
        type: "success",
        text: `Active scan date window updated to: ${data.scanWindow.label}`,
      });
      await fetchOverview();
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error ? err.message : "Failed to update scan window.",
      });
    } finally {
      setUpdatingWindow(false);
    }
  };

  const handleLaunchManualScan = async (e: React.FormEvent) => {
    e.preventDefault();
    setStartingScan(true);
    setStatusNotice(null);
    try {
      const data = await postJson<{ started: boolean; message: string }>(
        "/api/events-intel/manual-scan",
        {
          mode: scanMode,
          depth: scanDepth,
          countries: scanCountries,
          categories: ["All Categories"],
          timeframePreset: scanTimeframeMode,
          prevMonths:
            scanTimeframeMode === "prev-6-next-6" ? 6 : scanPrevMonths,
          nextMonths:
            scanTimeframeMode === "prev-6-next-6" ? 6 : scanNextMonths,
        }
      );
      setManualScanModalOpen(false);
      setStatusNotice({ type: "success", text: data.message });
      await fetchOverview();
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error ? err.message : "Failed to start manual scan.",
      });
    } finally {
      setStartingScan(false);
    }
  };

  const handleCancelScan = async () => {
    try {
      await postJson("/api/events-intel/cancel-scan", {});
      await fetchOverview();
    } catch {
      // ignore
    }
  };

  const handleRunDeepSponsorCrawl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!crawlTargetEvent) return;
    setCrawlingEvent(true);
    setStatusNotice(null);
    try {
      const data = await postJson<{
        addedCount: number;
        pagesCrawled: number;
        totalSponsors: number;
        source: string;
      }>("/api/events-intel/harvest-sponsors", {
        eventId: crawlTargetEvent.id,
        passes: crawlPasses,
        customDirectoryUrl: crawlDirectoryUrl.trim() || undefined,
      });

      setStatusNotice({
        type: "success",
        text:
          data.addedCount > 0
            ? `Extracted ${data.addedCount} verified sponsors & exhibitors for ${crawlTargetEvent.name} (${data.pagesCrawled} official site page(s) crawled).`
            : `Crawled ${crawlTargetEvent.name} (${data.pagesCrawled} page(s)) — all discovered sponsors were already in the directory.`,
      });
      setCrawlTargetEvent(null);
      setCrawlDirectoryUrl("");
      await Promise.all([fetchOverview(), fetchEvents(), fetchSponsors()]);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Deep sponsor crawl failed. Please retry.",
      });
    } finally {
      setCrawlingEvent(false);
    }
  };

  const handleViewEventSponsors = (evt: TrackedTechEventItem) => {
    setSponsorEventIds([evt.id]);
    setSponsorCountries([]);
    setSponsorCategories([]);
    setSponsorRelevance("All");
    setSponsorSearch("");
    setSponsorPage(1);
    setActiveTab("sponsors");
  };

  const handlePromoteSponsorToFront1 = (sp: TrackedEventSponsorItem) => {
    const recommendedBrand = sp.relevanceTier === "GTN Target" ? "GTN" : "CTE";
    const participatedCount = sp.eventsParticipated?.length || sp.eventCount || 1;
    const eventsSummary =
      participatedCount > 1 && sp.eventsParticipated
        ? `Active across ${participatedCount} events (${sp.eventsParticipated
            .slice(0, 3)
            .map((e) => e.eventName)
            .join(", ")}${participatedCount > 3 ? ` +${participatedCount - 3} more` : ""}) · ${sp.relevanceTier}`
        : `Active ${sp.role} at ${sp.eventName} (${sp.country}) · ${sp.relevanceTier}`;
    const newProspect: SponsorProspect = {
      id: `sp-intel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      projectId: activeProject.id,
      company: sp.companyName,
      vertical: sp.category,
      region:
        sp.countriesList && sp.countriesList.length > 1
          ? sp.countriesList.join(", ")
          : sp.country,
      decisionMaker: "Field Marketing / ABM Director",
      role: "VP Marketing / Head of Field Marketing",
      emailPattern: `marketing@${cleanHostname(sp.companyWebsite)}`,
      buyingSignal: eventsSummary,
      recommendedBrand,
      recommendedFormat:
        recommendedBrand === "GTN" ? "Flagship Summit" : "Round Table",
      fitTier: sp.relevanceTier === "Ecosystem / General" ? "Medium" : "High",
      stage: "Discovered",
      sourceUrl: sp.companyWebsite,
      notes: `${sp.relevanceReason} | Event: ${sp.eventName} (${sp.eventWebsite})`,
    };
    onSendSponsorToFront1([newProspect]);
    setPromotedIds((prev) => ({ ...prev, [sp.id]: true }));
    setStatusNotice({
      type: "success",
      text: `Sent ${sp.companyName} (${sp.relevanceTier}) to Front 1 · Sponsors pipeline.`,
    });
  };

  const handleCreateManualSponsor = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingModal(true);
    setStatusNotice(null);
    try {
      await postJson("/api/events-intel/add-sponsor", newSponsorForm);
      setStatusNotice({
        type: "success",
        text: `Added verified sponsor "${newSponsorForm.companyName}" with automatic GTN/CTE scoring.`,
      });
      setNewSponsorForm({
        eventId: sponsorsData.eventsList[0]?.id || "",
        companyName: "",
        companyWebsite: "",
        role: "Sponsor & Exhibitor",
      });
      setAddModalType(null);
      await Promise.all([fetchOverview(), fetchEvents(), fetchSponsors()]);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Could not add sponsor.",
      });
    } finally {
      setSubmittingModal(false);
    }
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedRows = parseSimpleCsv(importText);
    if (parsedRows.length === 0) {
      setStatusNotice({
        type: "error",
        text: "No valid CSV/TSV rows found. Make sure your sheet has a header row plus at least one data row.",
      });
      return;
    }
    setSubmittingModal(true);
    setStatusNotice(null);
    try {
      const res = await postJson<{
        importedCount: number;
        duplicateCount?: number;
        skippedCount?: number;
        autoCreatedEvents?: number;
        totalRows?: number;
        skipReasons?: string[];
      }>("/api/events-intel/import-bulk", {
        type: importType,
        rows: parsedRows,
        defaultEventId:
          importType === "sponsors" ? importDefaultEventId || undefined : undefined,
      });

      const reasonsText =
        res.skipReasons && res.skipReasons.length > 0
          ? ` (${res.skipReasons.join("; ")})`
          : "";
      const autoEvtsText =
        res.autoCreatedEvents && res.autoCreatedEvents > 0
          ? ` + auto-created ${res.autoCreatedEvents} new event(s)`
          : "";

      if (res.importedCount > 0) {
        setStatusNotice({
          type: "success",
          text: `Imported ${res.importedCount} ${importType}${autoEvtsText} into the persistent backend database${reasonsText}.`,
        });
        setImportText("");
        setImportDefaultEventId("");
        setAddModalType(null);
        await Promise.all([fetchOverview(), fetchEvents(), fetchSponsors()]);
      } else {
        setStatusNotice({
          type: "error",
          text: `Imported 0 of ${parsedRows.length} rows${reasonsText || ". Check your column headers or pick a Target Event for single-event sponsor sheets."}`,
        });
      }
    } catch (err) {
      setStatusNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Bulk import failed.",
      });
    } finally {
      setSubmittingModal(false);
    }
  };

  const buildExportQueryString = () => {
    const activeCountries =
      activeTab === "events" ? eventCountries : sponsorCountries;
    const activeCategories =
      activeTab === "events" ? eventCategories : sponsorCategories;
    const params = new URLSearchParams({
      type: activeTab,
      countries: activeCountries.length > 0 ? activeCountries.join(",") : "All",
      categories:
        activeCategories.length > 0 ? activeCategories.join(",") : "All",
      ...(activeTab === "sponsors"
        ? {
            eventIds:
              sponsorEventIds.length > 0 ? sponsorEventIds.join(",") : "All",
            relevance: sponsorRelevance,
            uniqueBrands: String(uniqueBrandsOnly),
            paidTechOnly: String(paidTechOnly),
          }
        : {}),
    });
    return params.toString();
  };

  const handleExportCsv = () => {
    window.location.href = `/api/events-intel/export?${buildExportQueryString()}`;
  };

  const handleCopyForSheets = async () => {
    setCopyingSheets(true);
    try {
      const { rowCount } = await copyCsvEndpointForGoogleSheets(
        `/api/events-intel/export?${buildExportQueryString()}`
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

  const countries = overview?.countries || [
    "India",
    "Singapore",
    "Indonesia",
    "Malaysia",
    "Philippines",
    "Vietnam",
    "Saudi Arabia",
    "UAE",
  ];
  const categories = overview
    ? overview.categories
    : [
        "Enterprise Technology",
        "Data Centre & Cloud",
        "Cybersecurity",
        "Customer Experience & MarTech",
        "Enterprise AI & Data",
        "FinTech & Digital Economy",
        "Telecom & Digital Infrastructure",
      ];
  const job = overview?.schedule.job;
  const scanWindow = overview?.scanWindow;
  const relCounts = overview?.relevanceCounts;

  const toggleScanCountry = (c: string) => {
    setScanCountries((prev) =>
      prev.includes(c)
        ? prev.length > 1
          ? prev.filter((item) => item !== c)
          : prev
        : [...prev, c]
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl lg:text-3xl font-extrabold tracking-tight text-slate-950 font-display">
              APAC &amp; MEA Tech Events &amp; Sponsors Intelligence
            </h1>
            <InfoTip
              title="Real-World Events & Sponsors Home Hub"
              text="Tracks real-world technology summits, conferences, and expos across India, Singapore, Indonesia, Malaysia, Philippines, Vietnam, Saudi Arabia, and UAE — plus their verified sponsors and exhibitors scored for GTN and CTE commercial fit. Zero synthetic filler data. Auto-scans every Sunday and supports deep manual scans anytime."
            />
          </div>
          <p className="mt-1.5 text-[15px] text-slate-600">
            8 target markets · 7 event categories · GTN &amp; CTE sponsor ICP
            filter · Automated Sunday refresh + on-demand deep research scanner.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={job?.running}
            onClick={() => setManualScanModalOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-[15px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Radar className={`h-4 w-4 ${job?.running ? "animate-spin" : ""}`} />
            {job?.running
              ? "Scan Running..."
              : "Manual Scan (Events & Sponsors)"}
          </button>

          <button
            type="button"
            onClick={() => {
              setPasteLinkPanelOpen((v) => !v);
              setManualEventPanelOpen(false);
            }}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-[15px] font-semibold transition-colors cursor-pointer ${
              pasteLinkPanelOpen
                ? "border-emerald-700 bg-emerald-700 text-white"
                : "border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
            }`}
          >
            <Link2 className="h-4 w-4" />
            Paste Event Link
          </button>

          <button
            type="button"
            onClick={() => {
              setManualEventPanelOpen((v) => !v);
              setPasteLinkPanelOpen(false);
            }}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-[15px] font-semibold transition-colors cursor-pointer ${
              manualEventPanelOpen
                ? "border-indigo-700 bg-indigo-700 text-white"
                : "border-indigo-300 bg-indigo-50 text-indigo-900 hover:bg-indigo-100"
            }`}
          >
            <Plus className="h-4 w-4" />
            Add Event Manually
          </button>

          <button
            type="button"
            onClick={() => void handleCopyForSheets()}
            disabled={copyingSheets}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-[15px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
              copiedSheets
                ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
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
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-[15px] font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Collapsible Inline "Paste Event Website Link" Extractor (HTML + Image OCR across Both Dashboards) */}
      <PasteEventLinkPanel
        open={pasteLinkPanelOpen}
        onClose={() => setPasteLinkPanelOpen(false)}
        countries={countries}
        categories={categories}
        defaultScope="both"
        onSuccess={async (summaryText) => {
          setStatusNotice({ type: "success", text: summaryText });
          await Promise.all([fetchOverview(), fetchEvents(), fetchSponsors()]);
        }}
        onError={(errorText) =>
          setStatusNotice({ type: "error", text: errorText })
        }
      />

      {/* Collapsible Inline "Add Event Manually" Panel (Hidden until user clicks button) */}
      <ManualEventPanel
        open={manualEventPanelOpen}
        onClose={() => setManualEventPanelOpen(false)}
        countries={countries}
        categories={categories}
        defaultExtractMode="sponsors"
        onSuccess={async (summaryText) => {
          setStatusNotice({ type: "success", text: summaryText });
          setManualEventPanelOpen(false);
          await Promise.all([fetchOverview(), fetchEvents(), fetchSponsors()]);
        }}
        onError={(errorText) =>
          setStatusNotice({ type: "error", text: errorText })
        }
      />

      {/* PROMINENT ACTIVE SCAN DATE WINDOW BAR */}
      <div className="rounded-xl border border-indigo-200 bg-white p-4 shadow-xs space-y-3">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-2 rounded-lg bg-indigo-50 px-3 py-1.5 text-[14px] font-bold text-indigo-950 border border-indigo-200">
              <CalendarRange className="h-4 w-4 text-indigo-700" />
              Active Scan Window:
              <span className="text-indigo-700">
                {scanWindow?.label || "Jan 2025 – Dec 2027 (Full 3-Year Coverage)"}
              </span>
            </span>
            {scanWindow && (
              <span className="font-mono text-[13px] font-semibold text-slate-600 tabular-nums">
                {scanWindow.startDate} → {scanWindow.endDate}
              </span>
            )}
            <InfoTip
              title="Research Scan Timeframe"
              text="Controls the exact historical and forward date window scanned by both the automated Sunday refresh and your Manual Scan engine (e.g., full 2025–2027 archive + forward pipeline, or focused Next 1 / 2 / 3 Month sprints)."
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {SCAN_WINDOW_PRESETS.map((p) => {
              const active =
                (p.id === "custom" && showCustomRange) ||
                (!showCustomRange && scanWindow?.preset === p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={updatingWindow}
                  onClick={() => handleSelectScanWindow(p.id)}
                  className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors cursor-pointer ${
                    active
                      ? "bg-indigo-700 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        {showCustomRange && (
          <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
            <div className="flex items-center gap-2">
              <label className="text-[14px] font-semibold text-slate-700">
                From:
              </label>
              <input
                type="month"
                value={customStartMonth}
                onChange={(e) => setCustomStartMonth(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-[14px] font-medium"
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="text-[14px] font-semibold text-slate-700">
                To:
              </label>
              <input
                type="month"
                value={customEndMonth}
                onChange={(e) => setCustomEndMonth(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-[14px] font-medium"
              />
            </div>
            <button
              type="button"
              disabled={updatingWindow}
              onClick={() =>
                handleSelectScanWindow(
                  "custom",
                  customStartMonth,
                  customEndMonth
                )
              }
              className="rounded-lg bg-slate-900 px-4 py-1.5 text-[14px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              Apply Date Window
            </button>
            <button
              type="button"
              onClick={() => setShowCustomRange(false)}
              className="text-[14px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}
      </div>

      {/* Status Notice */}
      {statusNotice && (
        <div
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[15px] font-medium ${
            statusNotice.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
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

      {/* Live Deep Scan / Sunday Refresh Progress Banner */}
      {job?.running && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-[15px] font-semibold text-indigo-950">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-700 shrink-0" />
              <span>{job.currentStep}</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-[14px] font-bold text-indigo-900 tabular-nums">
                {job.progressPct}% · +{job.eventsAddedThisRun} events · +
                {job.sponsorsAddedThisRun} sponsors · {job.pagesCrawled || 0}{" "}
                pages crawled
              </span>
              <button
                type="button"
                onClick={handleCancelScan}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[13px] font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop
              </button>
            </div>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-indigo-200/70">
            <div
              className="h-full rounded-full bg-indigo-700 transition-all duration-300"
              style={{ width: `${Math.max(5, job.progressPct)}%` }}
            />
          </div>
          {job.lastError && (
            <p className="text-[13px] font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
              {job.lastError}
            </p>
          )}
        </div>
      )}

      {!job?.running && job?.lastError && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[14px] font-medium text-amber-950">
          <strong>Last Scan Notice:</strong> {job.lastError}
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-semibold text-slate-600">
              Verified Real Events
            </span>
            <CalendarDays className="h-5 w-5 text-indigo-600" />
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-slate-950 tabular-nums">
            {loadingOverview
              ? "—"
              : (overview?.totalEvents ?? 0).toLocaleString()}
          </p>
          <p className="mt-1 text-[13px] text-slate-600">
            Across 8 countries &amp; 7 vertical buckets
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-semibold text-slate-600">
              Sponsors &amp; Exhibitors
            </span>
            <Building2 className="h-5 w-5 text-emerald-600" />
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-slate-950 tabular-nums">
            {loadingOverview
              ? "—"
              : (overview?.totalSponsors ?? 0).toLocaleString()}
          </p>
          <p className="mt-1 text-[13px] text-slate-600">
            <strong className="text-emerald-800 font-mono tabular-nums">
              {(overview?.gtnCteRelevantSponsors ?? 0).toLocaleString()}
            </strong>{" "}
            GTN/CTE relevant ·{" "}
            {(overview?.uniqueSponsorCompanies ?? 0).toLocaleString()} unique
            brands
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-semibold text-slate-600">
              Target Markets
            </span>
            <Globe className="h-5 w-5 text-slate-700" />
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-slate-950 tabular-nums">
            8 Countries
          </p>
          <p className="mt-1 text-[13px] text-slate-600">
            IN · SG · ID · MY · PH · VN · KSA · UAE
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-semibold text-slate-600">
              Auto-Refresh Schedule
            </span>
            <Clock className="h-5 w-5 text-amber-600" />
          </div>
          <p className="mt-2 text-[17px] font-bold text-slate-950">
            {formatShortDate(overview?.schedule.nextSundayRefreshAt)}
          </p>
          <div className="mt-1 flex items-center justify-between text-[13px] text-slate-600">
            <span>Every Sun · 00:00 UTC</span>
            <button
              type="button"
              onClick={() => setShowRefreshLogs((v) => !v)}
              className="font-semibold text-indigo-700 hover:underline cursor-pointer"
            >
              {showRefreshLogs ? "Hide Log" : "Scan Log"}
            </button>
          </div>
        </div>
      </div>

      {/* Collapsible Research & Sunday Refresh History Log */}
      {showRefreshLogs && overview && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-bold text-slate-900">
              Sunday Auto-Refresh &amp; Manual Scan History
            </h2>
            <span className="text-[13px] text-slate-600">
              Last Sunday Sync:{" "}
              {formatShortDate(overview.schedule.lastSundayRefreshAt)}
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {overview.refreshLogs.map((log) => (
              <div
                key={log.id}
                className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between text-[14px]"
              >
                <div>
                  <span className="font-semibold text-slate-900">
                    {log.trigger}
                  </span>{" "}
                  <span className="text-slate-500">· {log.scope}</span>
                  {log.dateWindowLabel && (
                    <span className="ml-2 text-[13px] font-medium text-indigo-700">
                      [{log.dateWindowLabel}]
                    </span>
                  )}
                  <p className="text-[13px] text-slate-600">{log.note}</p>
                </div>
                <div className="flex items-center gap-3 font-mono text-[13px] text-slate-700 shrink-0 tabular-nums">
                  <span className="font-semibold text-emerald-700">
                    +{log.eventsAdded} events
                  </span>
                  <span className="font-semibold text-indigo-700">
                    +{log.sponsorsAdded} sponsors
                  </span>
                  <span className="text-slate-500">
                    {formatShortDate(log.completedAt)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Primary Two-Tab Switcher */}
      <div className="flex flex-col gap-3 border-b border-slate-200 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("events")}
            className={`inline-flex items-center gap-2.5 border-b-2 px-4 py-3 text-[16px] font-bold transition-colors cursor-pointer ${
              activeTab === "events"
                ? "border-slate-950 text-slate-950"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            <CalendarDays className="h-4 w-4" />
            Tab 1 · Tech Events by Category
            <span className="font-mono text-[14px] font-semibold text-slate-500 tabular-nums">
              ({(overview?.totalEvents ?? 0).toLocaleString()})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("sponsors")}
            className={`inline-flex items-center gap-2.5 border-b-2 px-4 py-3 text-[16px] font-bold transition-colors cursor-pointer ${
              activeTab === "sponsors"
                ? "border-slate-950 text-slate-950"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            <Building2 className="h-4 w-4" />
            Tab 2 · Sponsors &amp; Exhibitors
            <span className="font-mono text-[14px] font-semibold text-slate-500 tabular-nums">
              ({(overview?.totalSponsors ?? 0).toLocaleString()})
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2 pb-2 sm:pb-0">
          {activeTab === "events" ? (
            <button
              type="button"
              onClick={() => setManualEventPanelOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[14px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Add Event Manually
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (sponsorsData.eventsList[0]) {
                  setNewSponsorForm((prev) => ({
                    ...prev,
                    eventId: prev.eventId || sponsorsData.eventsList[0].id,
                  }));
                }
                setAddModalType("sponsor");
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[14px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Add Sponsor
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setImportType(activeTab);
              setAddModalType("import");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[14px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Upload className="h-4 w-4" />
            Bulk CSV Import
          </button>
        </div>
      </div>

      {/* ==================== TAB 1: TECH EVENTS BY CATEGORY ==================== */}
      {activeTab === "events" && (
        <div className="space-y-5">
          {/* Category Buckets Grid (Supports Multi-Selection) */}
          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-bold text-slate-900">
                  Category Buckets
                </h2>
                <InfoTip
                  title="Multi-Select Category Buckets"
                  text="Click one or multiple technology categories to filter events simultaneously, or use the Tech Categories multi-select dropdown below."
                />
              </div>
              {eventCategories.length > 0 && (
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void handleOpenDeleteBucketsModal()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-[13px] font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Selected Bucket{eventCategories.length > 1 ? "s" : ""} (
                    {eventCategories.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEventCategories([]);
                      setEventPage(1);
                    }}
                    className="text-[14px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                  >
                    Clear Categories ({eventCategories.length})
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <button
                type="button"
                onClick={() => {
                  setEventCategories([]);
                  setEventPage(1);
                }}
                className={`flex items-center justify-between rounded-xl border px-4 py-3 text-left transition-colors cursor-pointer ${
                  eventCategories.length === 0
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                <span className="text-[14px] font-semibold">
                  All Categories
                </span>
                <span className="font-mono text-[15px] font-bold tabular-nums">
                  {(overview?.totalEvents ?? 0).toLocaleString()}
                </span>
              </button>

              {categories.map((cat) => {
                const count = overview?.categoryCounts?.[cat] ?? 0;
                const active = eventCategories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setEventCategories((prev) =>
                        prev.includes(cat)
                          ? prev.filter((item) => item !== cat)
                          : [...prev, cat]
                      );
                      setEventPage(1);
                    }}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-4 py-3 text-left transition-colors cursor-pointer ${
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

          {/* 8-Country Multi-Select Filter Bar + Multi-Select Dropdowns & Search */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEventCountries([]);
                  setEventPage(1);
                }}
                className={`rounded-lg px-3 py-1.5 text-[14px] font-semibold transition-colors cursor-pointer ${
                  eventCountries.length === 0
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                All 8 Markets
              </button>
              {countries.map((c) => {
                const count = overview?.countryCounts?.[c]?.events ?? 0;
                const active = eventCountries.includes(c);
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setEventCountries((prev) =>
                        prev.includes(c)
                          ? prev.filter((item) => item !== c)
                          : [...prev, c]
                      );
                      setEventPage(1);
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

            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="relative md:col-span-4">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={eventSearch}
                  onChange={(e) => {
                    setEventSearch(e.target.value);
                    setEventPage(1);
                  }}
                  placeholder="Search event name, city, organizer, year, or website..."
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-[15px] text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="md:col-span-3">
                <MultiSelectDropdown
                  label="Tech Categories"
                  allLabel="All Tech Categories"
                  options={categories.map((cat) => ({
                    value: cat,
                    label: cat,
                    count: overview?.categoryCounts?.[cat] ?? 0,
                  }))}
                  selected={eventCategories}
                  onChange={(next) => {
                    setEventCategories(next);
                    setEventPage(1);
                  }}
                />
              </div>

              <div className="md:col-span-2">
                <MultiSelectDropdown
                  label="Countries"
                  allLabel="All 8 Countries"
                  options={countries.map((c) => ({
                    value: c,
                    label: c,
                    count: overview?.countryCounts?.[c]?.events ?? 0,
                  }))}
                  selected={eventCountries}
                  onChange={(next) => {
                    setEventCountries(next);
                    setEventPage(1);
                  }}
                />
              </div>

              <div className="md:col-span-3 flex gap-2">
                <select
                  value={eventFormat}
                  onChange={(e) => {
                    setEventFormat(e.target.value);
                    setEventPage(1);
                  }}
                  aria-label="Filter by event format"
                  className="w-1/2 rounded-lg border border-slate-300 bg-white px-2.5 py-2.5 text-[14px] font-medium text-slate-800"
                >
                  {FORMAT_OPTIONS.map((fmt) => (
                    <option key={fmt} value={fmt}>
                      {fmt === "All" ? "All Formats" : fmt}
                    </option>
                  ))}
                </select>

                <select
                  value={eventBrandFit}
                  onChange={(e) => {
                    setEventBrandFit(e.target.value);
                    setEventPage(1);
                  }}
                  aria-label="Filter by GTN or CTE fit"
                  className="w-1/2 rounded-lg border border-slate-300 bg-white px-2.5 py-2.5 text-[14px] font-medium text-slate-800"
                >
                  <option value="All">GTN &amp; CTE</option>
                  <option value="GTN">GTN Fit</option>
                  <option value="CTE">CTE Fit</option>
                </select>
              </div>
            </div>

            {/* Verification Status Filter (Both / Verified Only / Unverified Events) */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12.5px] font-bold uppercase tracking-wider text-slate-500 mr-1">
                  Website Verification:
                </span>
                {(
                  [
                    {
                      id: "all" as const,
                      label: "Both (All Events)",
                      count: overview?.totalEvents ?? 0,
                    },
                    {
                      id: "verified" as const,
                      label: "Verified Only",
                      count: overview?.verifiedEventsCount ?? 0,
                    },
                    {
                      id: "unverified" as const,
                      label: "Unverified Events",
                      count: overview?.unverifiedEventsCount ?? 0,
                    },
                  ]
                ).map((opt) => {
                  const active = eventVerificationFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setEventVerificationFilter(opt.id);
                        setEventPage(1);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? opt.id === "unverified"
                            ? "border-amber-700 bg-amber-600 text-white"
                            : "border-slate-900 bg-slate-900 text-white"
                          : opt.id === "unverified"
                            ? "border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <span>{opt.label}</span>
                      <span
                        className={`font-mono text-[12px] tabular-nums ${
                          active ? "text-white/85" : "text-slate-500"
                        }`}
                      >
                        {opt.count.toLocaleString()}
                      </span>
                    </button>
                  );
                })}
                <span className="mx-1 h-5 w-px bg-slate-200 hidden sm:inline-block" />
                <button
                  type="button"
                  onClick={() => {
                    setEventConcludedOnly((prev) => !prev);
                    setEventPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-semibold transition-colors cursor-pointer ${
                    eventConcludedOnly
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <span>Concluded Events Only</span>
                  <span
                    className={`font-mono text-[12px] tabular-nums ${
                      eventConcludedOnly ? "text-white/85" : "text-slate-500"
                    }`}
                  >
                    {(overview?.concludedEventsCount ?? 0).toLocaleString()}
                  </span>
                </button>
              </div>
              {eventVerificationFilter === "unverified" && (
                <p className="text-[12.5px] text-amber-800">
                  Showing events missing an exact event page URL (e.g. generic organizer homepages). Edit to add the exact URL or select to bulk delete.
                </p>
              )}
            </div>
          </div>

          {/* Bulk Action Bar (visible when events are selected or bulk crawl is active) */}
          {(selectedEventIds.length > 0 || bulkCrawling) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2.5 text-[14px] text-indigo-950">
                {bulkCrawling && bulkCrawlProgress ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-indigo-700" />
                    <span className="font-bold">
                      Deep crawling {bulkCrawlProgress.current}/{bulkCrawlProgress.total}:
                    </span>
                    <span className="font-medium truncate max-w-[300px]">
                      {bulkCrawlProgress.currentName}
                    </span>
                    <span className="text-[13px] text-indigo-800">
                      ({bulkCrawlProgress.addedSponsors} sponsor(s) added)
                    </span>
                  </>
                ) : (
                  <>
                    <span className="font-bold font-mono tabular-nums">
                      {selectedEventIds.length}
                    </span>
                    <span className="font-semibold">
                      event{selectedEventIds.length === 1 ? "" : "s"} selected
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {bulkCrawling ? (
                  <button
                    type="button"
                    onClick={() => {
                      bulkCrawlCancelRef.current = true;
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-[13px] font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                  >
                    <Square className="h-3.5 w-3.5" />
                    Stop Crawl
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleBulkDeepCrawl()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-[13px] font-semibold text-indigo-900 hover:bg-indigo-100 cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Bulk Deep Crawl ({selectedEventIds.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setBulkDeleteModalOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-rose-700 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Bulk Delete ({selectedEventIds.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedEventIds([])}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      Clear
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Events Table */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[13px] font-bold uppercase tracking-wider text-slate-600">
                    <th className="w-10 px-3 py-3.5 text-center">
                      <input
                        type="checkbox"
                        checked={allOnPageSelected}
                        onChange={toggleSelectAllOnPage}
                        aria-label="Select all events on this page"
                        className="h-4 w-4 rounded border-slate-300 text-indigo-700 focus:ring-indigo-500 cursor-pointer"
                      />
                    </th>
                    <th className="px-4 py-3.5">Event &amp; Official Website</th>
                    <th className="px-4 py-3.5">Category &amp; Format</th>
                    <th className="px-4 py-3.5">Country &amp; City</th>
                    <th className="px-4 py-3.5">Dates / Editions</th>
                    <th className="px-4 py-3.5">Fit</th>
                    <th className="px-4 py-3.5 text-right">
                      Sponsors &amp; Deep Crawl
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-[15px]">
                  {loadingEvents ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-4 py-12 text-center text-slate-500"
                      >
                        <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />
                        Loading events...
                      </td>
                    </tr>
                  ) : eventsData.items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-4 py-12 text-center text-slate-600"
                      >
                        No events matched the current filters. Clear filters or
                        click{" "}
                        <strong className="text-slate-900">
                          Manual Scan (Events &amp; Sponsors)
                        </strong>{" "}
                        to run a deep research sweep.
                      </td>
                    </tr>
                  ) : (
                    eventsData.items.map((evt) => {
                      const isSelected = selectedEventIds.includes(evt.id);
                      const isUnverified = evt.verificationStatus === "unverified";
                      return (
                      <tr
                        key={evt.id}
                        className={`transition-colors align-top ${
                          isSelected
                            ? "bg-indigo-50/50 hover:bg-indigo-50/70"
                            : "hover:bg-slate-50/80"
                        }`}
                      >
                        <td className="px-3 py-3.5 text-center">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectEvent(evt.id)}
                            aria-label={`Select ${evt.name}`}
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-700 focus:ring-indigo-500 cursor-pointer"
                          />
                        </td>
                        <td className="px-4 py-3.5 max-w-[340px]">
                          <p className="font-bold text-slate-950 leading-snug">
                            {evt.name}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-2">
                            <a
                              href={evt.website}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[14px] font-medium text-indigo-700 hover:underline break-all"
                            >
                              {cleanHostname(evt.website)}
                              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                            </a>
                            {isUnverified && (
                              <span
                                title={
                                  evt.verificationReason ||
                                  "Generic or unverified website — click Edit to add the exact event page URL."
                                }
                                className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-amber-800"
                              >
                                Unverified URL
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[13px] text-slate-500">
                            {evt.organizer}
                          </p>
                        </td>

                        <td className="px-4 py-3.5">
                          <p className="font-semibold text-slate-900">
                            {evt.category}
                          </p>
                          <p className="mt-0.5 text-[13px] text-slate-600">
                            {evt.format} · {evt.estimatedScale}
                          </p>
                        </td>

                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <p className="font-semibold text-slate-900">
                            {evt.country}
                          </p>
                          <p className="mt-0.5 text-[13px] text-slate-600">
                            {evt.city}
                          </p>
                        </td>

                        <td className="px-4 py-3.5">
                          <p className="text-[14px] font-medium text-slate-800">
                            {evt.dates}
                          </p>
                          <p className="mt-0.5 text-[12px] text-slate-500">
                            {evt.source}
                          </p>
                        </td>

                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span className="text-[14px] font-bold text-slate-800">
                            {evt.brandFit}
                          </span>
                        </td>

                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <div className="flex flex-col items-end gap-2">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingEvent(evt)}
                                title="Edit event details & official URLs"
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Edit
                              </button>

                              <button
                                type="button"
                                onClick={() => handleViewEventSponsors(evt)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[14px] font-bold text-emerald-900 hover:bg-emerald-100 cursor-pointer"
                              >
                                <span className="font-mono tabular-nums">
                                  {evt.sponsorCount}
                                </span>
                                <span>Sponsors</span>
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setCrawlTargetEvent(evt);
                                  setCrawlDirectoryUrl(evt.sponsorsUrl || "");
                                  setCrawlPasses(2);
                                }}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[13px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                              >
                                <Sparkles className="h-3.5 w-3.5" />
                                Deep Crawl Sponsors
                              </button>

                              <button
                                type="button"
                                disabled={deletingRecordId === evt.id}
                                onClick={() => void handleDeleteEvent(evt)}
                                onMouseLeave={() => {
                                  if (confirmDeleteEventId === evt.id) {
                                    setConfirmDeleteEventId(null);
                                  }
                                }}
                                title="Delete event and all its sponsors/speakers from workspace & Firebase"
                                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[12.5px] font-semibold transition-colors cursor-pointer ${
                                  confirmDeleteEventId === evt.id
                                    ? "border-rose-600 bg-rose-600 text-white"
                                    : "border-rose-200 bg-white text-rose-700 hover:bg-rose-50"
                                }`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                {confirmDeleteEventId === evt.id
                                  ? "Confirm Delete"
                                  : "Delete"}
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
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
                    {eventsData.total === 0
                      ? 0
                      : (eventsData.page - 1) * eventsData.limit + 1}
                    –
                    {Math.min(
                      eventsData.page * eventsData.limit,
                      eventsData.total
                    )}
                  </strong>{" "}
                  of{" "}
                  <strong className="font-mono text-slate-950 tabular-nums">
                    {eventsData.total.toLocaleString()}
                  </strong>{" "}
                  {eventConcludedOnly
                    ? "concluded "
                    : ""}
                  {eventVerificationFilter === "unverified"
                    ? "unverified events"
                    : eventVerificationFilter === "verified"
                      ? "verified events"
                      : "events"}
                </span>
                <select
                  value={eventLimit}
                  onChange={(e) => {
                    setEventLimit(Number(e.target.value));
                    setEventPage(1);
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
                  disabled={eventsData.page <= 1}
                  onClick={() => setEventPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Prev
                </button>
                <span className="font-mono text-[14px] font-semibold tabular-nums">
                  Page {eventsData.page} / {eventsData.totalPages}
                </span>
                <button
                  type="button"
                  disabled={eventsData.page >= eventsData.totalPages}
                  onClick={() =>
                    setEventPage((p) => Math.min(eventsData.totalPages, p + 1))
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: SPONSORS & EXHIBITORS DIRECTORY ==================== */}
      {activeTab === "sponsors" && (
        <div className="space-y-5">
          {/* GTN & CTE RELEVANCE FILTER BAR */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Filter className="h-4 w-4 text-indigo-700" />
                <h2 className="text-[15px] font-bold text-slate-900">
                  GTN &amp; CTE Commercial Relevance Filter
                </h2>
                <InfoTip
                  title="GTN & CTE Sponsor ICP Scoring"
                  text="Filter out non-target institutional or general exhibitors and isolate enterprise B2B tech buyers: GTN & CTE High Fit (dual buyers), CTE Target (intimate round tables, webinars & MQL pipeline), or GTN Target (flagship conference booths, keynotes & infrastructure)."
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  setSponsorRelevance((prev) =>
                    prev === "GTN_CTE_ONLY" ? "All" : "GTN_CTE_ONLY"
                  );
                  setSponsorPage(1);
                }}
                className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-1.5 text-[14px] font-bold transition-colors cursor-pointer ${
                  sponsorRelevance === "GTN_CTE_ONLY"
                    ? "border-indigo-700 bg-indigo-700 text-white"
                    : "border-indigo-200 bg-indigo-50 text-indigo-900 hover:bg-indigo-100"
                }`}
              >
                <Check className="h-4 w-4" />
                GTN &amp; CTE Relevant Only (
                {(overview?.gtnCteRelevantSponsors ?? 0).toLocaleString()})
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
              {(
                [
                  {
                    id: "All" as RelevanceFilter,
                    label: "All Exhibitors & Sponsors",
                    count: overview?.totalSponsors ?? 0,
                  },
                  {
                    id: "GTN & CTE High Fit" as RelevanceFilter,
                    label: "GTN & CTE High Fit",
                    count: relCounts?.["GTN & CTE High Fit"] ?? 0,
                  },
                  {
                    id: "CTE Target" as RelevanceFilter,
                    label: "CTE Target (Intimate / MQL)",
                    count: relCounts?.["CTE Target"] ?? 0,
                  },
                  {
                    id: "GTN Target" as RelevanceFilter,
                    label: "GTN Target (Booths / Expo)",
                    count: relCounts?.["GTN Target"] ?? 0,
                  },
                  {
                    id: "Ecosystem / General" as RelevanceFilter,
                    label: "Ecosystem / Non-ICP",
                    count: relCounts?.["Ecosystem / General"] ?? 0,
                  },
                ] as const
              ).map((bucket) => {
                const active = sponsorRelevance === bucket.id;
                return (
                  <button
                    key={bucket.id}
                    type="button"
                    onClick={() => {
                      setSponsorRelevance(bucket.id);
                      setSponsorPage(1);
                    }}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                      active
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-300 hover:bg-slate-100"
                    }`}
                  >
                    <span className="text-[13px] font-semibold truncate">
                      {bucket.label}
                    </span>
                    <span className="font-mono text-[14px] font-bold shrink-0 tabular-nums">
                      {bucket.count.toLocaleString()}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* TWO SPECIFIC QUALIFICATION & DEDUPLICATION TOGGLES FOR TAB 2 */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {/* Toggle 1: Unique Brands (No Repetitive Names + Events Dropdown) */}
            <div
              className={`flex items-start justify-between gap-4 rounded-xl border p-4 transition-colors ${
                uniqueBrandsOnly
                  ? "border-indigo-300 bg-indigo-50/70"
                  : "border-slate-200 bg-white"
              }`}
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Layers className="h-4 w-4 text-indigo-700 shrink-0" />
                  <span className="text-[15px] font-bold text-slate-950">
                    Unique Brands Only (Avoid Repetitive Names)
                  </span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[12px] font-bold text-slate-700 tabular-nums">
                    {(paidTechOnly
                      ? overview?.uniquePaidTechVendors ?? 0
                      : overview?.uniqueSponsorCompanies ?? 0
                    ).toLocaleString()}{" "}
                    brands
                  </span>
                  <InfoTip
                    title="Deduplicated Unique Brand View"
                    text="Consolidates repetitive company rows into one entry per unique brand and adds an Events Participated dropdown on each row listing every event name and official event website."
                  />
                </div>
                <p className="text-[13px] text-slate-600 leading-snug">
                  Lists each brand once with a dropdown of all events they
                  participated in and clickable event websites.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={uniqueBrandsOnly}
                aria-label="Toggle unique brands only"
                onClick={() => {
                  setUniqueBrandsOnly((prev) => !prev);
                  setExpandedBrandIds({});
                  setSponsorPage(1);
                }}
                className={`relative mt-0.5 inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  uniqueBrandsOnly ? "bg-indigo-700" : "bg-slate-300"
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                    uniqueBrandsOnly ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>

            {/* Toggle 2: Paid Tech Solution Vendors Only */}
            <div
              className={`flex items-start justify-between gap-4 rounded-xl border p-4 transition-colors ${
                paidTechOnly
                  ? "border-emerald-300 bg-emerald-50/70"
                  : "border-slate-200 bg-white"
              }`}
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
                  <span className="text-[15px] font-bold text-slate-950">
                    Paid Tech Solution Vendors Only
                  </span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[12px] font-bold text-slate-700 tabular-nums">
                    {(uniqueBrandsOnly
                      ? overview?.uniquePaidTechVendors ?? 0
                      : overview?.paidTechVendorRecords ?? 0
                    ).toLocaleString()}{" "}
                    {uniqueBrandsOnly ? "vendors" : "records"}
                  </span>
                  <InfoTip
                    title="Strict Paid Tech Solutions & Services Filter"
                    text="Strictly retains paid sponsors and exhibitors that provide technology solutions, products, or IT services (SaaS, Cloud, Cybersecurity, AI/Data, Hardware, Infra, IT Services). Excludes strategic partners, institutional/knowledge/media/ecosystem partners, banks, government bodies, pharma, associations, and non-tech organizations."
                  />
                </div>
                <p className="text-[13px] text-slate-600 leading-snug">
                  Strictly paid sponsors &amp; exhibitors offering technology
                  solutions, products &amp; services — hides strategic or
                  institutional partners and non-tech firms.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={paidTechOnly}
                aria-label="Toggle paid technology solution vendors only"
                onClick={() => {
                  setPaidTechOnly((prev) => !prev);
                  setExpandedBrandIds({});
                  setSponsorPage(1);
                }}
                className={`relative mt-0.5 inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  paidTechOnly ? "bg-emerald-700" : "bg-slate-300"
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                    paidTechOnly ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Search, Multi-Select Event, Country & Tech Category Filter Controls */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="relative md:col-span-4">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={sponsorSearch}
                  onChange={(e) => {
                    setSponsorSearch(e.target.value);
                    setSponsorPage(1);
                  }}
                  placeholder="Search sponsor company, website, role, or event..."
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-[15px] text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="md:col-span-3">
                <MultiSelectDropdown
                  label="Events"
                  allLabel="All Tracked Events"
                  searchable
                  searchPlaceholder="Search events..."
                  options={sponsorsData.eventsList.map((e) => ({
                    value: e.id,
                    label: e.name,
                    sublabel: e.country,
                  }))}
                  selected={sponsorEventIds}
                  onChange={(next) => {
                    setSponsorEventIds(next);
                    setSponsorPage(1);
                  }}
                />
              </div>

              <div className="md:col-span-2">
                <MultiSelectDropdown
                  label="Countries"
                  allLabel="All 8 Countries"
                  options={countries.map((c) => ({
                    value: c,
                    label: c,
                  }))}
                  selected={sponsorCountries}
                  onChange={(next) => {
                    setSponsorCountries(next);
                    setSponsorPage(1);
                  }}
                />
              </div>

              <div className="md:col-span-3">
                <MultiSelectDropdown
                  label="Tech Categories"
                  allLabel="All Tech Categories"
                  options={categories.map((cat) => ({
                    value: cat,
                    label: cat,
                  }))}
                  selected={sponsorCategories}
                  onChange={(next) => {
                    setSponsorCategories(next);
                    setSponsorPage(1);
                  }}
                />
              </div>
            </div>

            {sponsorEventIds.length > 0 && (
              <div className="flex items-center justify-between rounded-lg bg-slate-100 px-3.5 py-2 text-[14px]">
                <span className="font-medium text-slate-800">
                  Filtered to{" "}
                  <strong>
                    {sponsorEventIds.length === 1
                      ? sponsorsData.eventsList.find(
                          (e) => e.id === sponsorEventIds[0]
                        )?.name || "1 selected event"
                      : `${sponsorEventIds.length} selected events`}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSponsorEventIds([]);
                    setSponsorPage(1);
                  }}
                  className="font-semibold text-indigo-700 hover:underline cursor-pointer"
                >
                  Show All Events
                </button>
              </div>
            )}
          </div>

          {/* Sponsors Table */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[13px] font-bold uppercase tracking-wider text-slate-600">
                    <th className="px-4 py-3.5">
                      {uniqueBrandsOnly
                        ? "Unique Brand & Company Website"
                        : "Sponsor / Exhibitor & Website"}
                    </th>
                    <th className="px-4 py-3.5">GTN / CTE Fit</th>
                    <th className="px-4 py-3.5">Role / Vendor Type</th>
                    <th className="px-4 py-3.5">
                      {uniqueBrandsOnly
                        ? "Events Participated & Websites"
                        : "Event & Event Website"}
                    </th>
                    <th className="px-4 py-3.5">Category &amp; Country</th>
                    <th className="px-4 py-3.5 text-right">Front 1 Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-[15px]">
                  {loadingSponsors ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-12 text-center text-slate-500"
                      >
                        <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />
                        Loading verified sponsors &amp; exhibitors...
                      </td>
                    </tr>
                  ) : sponsorsData.items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-12 text-center text-slate-600"
                      >
                        No sponsors matched the current filters. Try clearing
                        filters or run{" "}
                        <strong className="text-slate-900">
                          Deep Crawl Sponsors
                        </strong>{" "}
                        from Tab 1 on any tracked event.
                      </td>
                    </tr>
                  ) : (
                    sponsorsData.items.map((sp) => {
                      const isExpanded = Boolean(expandedBrandIds[sp.id]);
                      const participated = sp.eventsParticipated || [];
                      return (
                        <tr
                          key={sp.id}
                          className="hover:bg-slate-50/80 transition-colors align-top"
                        >
                          <td className="px-4 py-3.5">
                            <p className="font-bold text-slate-950">
                              {sp.companyName}
                            </p>
                            <a
                              href={sp.companyWebsite}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-1 inline-flex items-center gap-1 text-[14px] font-medium text-indigo-700 hover:underline break-all"
                            >
                              {cleanHostname(sp.companyWebsite)}
                              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                            </a>
                          </td>

                          <td className="px-4 py-3.5 max-w-[260px]">
                            <span
                              className={`inline-block rounded-md border px-2.5 py-0.5 text-[13px] font-bold ${relevanceBadgeStyle(
                                sp.relevanceTier
                              )}`}
                            >
                              {sp.relevanceTier}
                            </span>
                            <p className="mt-1 text-[12px] leading-snug text-slate-600">
                              {sp.relevanceReason}
                            </p>
                          </td>

                          <td className="px-4 py-3.5">
                            <p className="font-semibold text-slate-900">
                              {sp.role}
                            </p>
                            {sp.vendorClassification && (
                              <p
                                className={`mt-1 text-[12px] font-semibold ${
                                  sp.isTechSolutionVendor && sp.isPaidSponsor
                                    ? "text-emerald-700"
                                    : "text-slate-500"
                                }`}
                              >
                                {sp.vendorClassification}
                              </p>
                            )}
                            <p className="mt-0.5 text-[12px] text-slate-500">
                              {sp.source}
                            </p>
                            {sp.sourceUrl && (
                              <a
                                href={sp.sourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-1 inline-flex items-center gap-1 text-[12px] font-semibold text-emerald-700 hover:underline"
                              >
                                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                                Verify Source
                                <ExternalLink className="h-3 w-3 shrink-0" />
                              </a>
                            )}
                          </td>

                          <td className="px-4 py-3.5 min-w-[260px] max-w-[340px]">
                            {uniqueBrandsOnly && participated.length > 0 ? (
                              <div className="space-y-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedBrandIds((prev) => ({
                                      ...prev,
                                      [sp.id]: !prev[sp.id],
                                    }))
                                  }
                                  className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-[14px] font-semibold transition-colors cursor-pointer ${
                                    isExpanded
                                      ? "border-indigo-300 bg-indigo-50 text-indigo-950"
                                      : "border-slate-300 bg-white text-slate-900 hover:bg-slate-50"
                                  }`}
                                >
                                  <span className="truncate">
                                    {participated.length === 1
                                      ? participated[0].eventName
                                      : `${participated.length} Events Participated`}
                                  </span>
                                  {isExpanded ? (
                                    <ChevronUp className="h-4 w-4 shrink-0 text-indigo-700" />
                                  ) : (
                                    <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />
                                  )}
                                </button>

                                {!isExpanded && participated.length > 1 && (
                                  <p className="text-[12px] text-slate-500 truncate">
                                    Includes: {participated[0].eventName}
                                    {participated[1]
                                      ? `, ${participated[1].eventName}`
                                      : ""}
                                    {participated.length > 2
                                      ? ` +${participated.length - 2} more`
                                      : ""}
                                  </p>
                                )}

                                {!isExpanded && participated.length === 1 && (
                                  <a
                                    href={participated[0].eventWebsite}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[13px] font-medium text-indigo-700 hover:underline"
                                  >
                                    {cleanHostname(
                                      participated[0].eventWebsite
                                    )}
                                    <ExternalLink className="h-3 w-3 shrink-0" />
                                  </a>
                                )}

                                {isExpanded && (
                                  <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 divide-y divide-slate-200">
                                    {participated.map((ev) => (
                                      <div
                                        key={`${sp.id}-${ev.eventId}`}
                                        className="px-3 py-2 space-y-0.5"
                                      >
                                        <p className="text-[13px] font-bold text-slate-900 leading-snug">
                                          {ev.eventName}
                                        </p>
                                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[12px]">
                                          <a
                                            href={ev.eventWebsite}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1 font-medium text-indigo-700 hover:underline break-all"
                                          >
                                            {cleanHostname(ev.eventWebsite)}
                                            <ExternalLink className="h-3 w-3 shrink-0" />
                                          </a>
                                          <span className="text-slate-500">
                                            {ev.country} · {ev.role}
                                          </span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <>
                                <p className="font-semibold text-slate-900 leading-snug">
                                  {sp.eventName}
                                </p>
                                <a
                                  href={sp.eventWebsite}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="mt-1 inline-flex items-center gap-1 text-[13px] font-medium text-slate-600 hover:text-indigo-700 hover:underline"
                                >
                                  {cleanHostname(sp.eventWebsite)}
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                </a>
                              </>
                            )}
                          </td>

                          <td className="px-4 py-3.5">
                            <p className="font-medium text-slate-900">
                              {uniqueBrandsOnly &&
                              sp.categoriesList &&
                              sp.categoriesList.length > 1
                                ? `${sp.categoriesList[0]} (+${
                                    sp.categoriesList.length - 1
                                  })`
                                : sp.category}
                            </p>
                            <p className="mt-0.5 text-[13px] text-slate-600">
                              {uniqueBrandsOnly &&
                              sp.countriesList &&
                              sp.countriesList.length > 1
                                ? sp.countriesList.join(", ")
                                : sp.country}
                            </p>
                          </td>

                          <td className="px-4 py-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {promotedIds[sp.id] ? (
                                <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-1.5 text-[14px] font-semibold text-emerald-800">
                                  <Check className="h-4 w-4" />
                                  In Front 1
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handlePromoteSponsorToFront1(sp)
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[14px] font-semibold text-slate-800 hover:bg-slate-900 hover:text-white hover:border-slate-900 transition-colors cursor-pointer"
                                >
                                  Add to Front 1
                                </button>
                              )}
                              {!uniqueBrandsOnly && (
                                <button
                                  type="button"
                                  disabled={deletingRecordId === sp.id}
                                  onClick={() =>
                                    void handleDeleteSponsorRow(sp)
                                  }
                                  title="Delete this sponsor record from workspace & Firebase"
                                  className="rounded-lg border border-rose-200 bg-white p-2 text-rose-600 hover:bg-rose-50 hover:text-rose-800 disabled:opacity-50 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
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
                    {sponsorsData.total === 0
                      ? 0
                      : (sponsorsData.page - 1) * sponsorsData.limit + 1}
                    –
                    {Math.min(
                      sponsorsData.page * sponsorsData.limit,
                      sponsorsData.total
                    )}
                  </strong>{" "}
                  of{" "}
                  <strong className="font-mono text-slate-950 tabular-nums">
                    {sponsorsData.total.toLocaleString()}
                  </strong>{" "}
                  {uniqueBrandsOnly
                    ? paidTechOnly
                      ? "unique paid tech solution vendors"
                      : "unique sponsor brands"
                    : paidTechOnly
                    ? "paid tech solution vendor records"
                    : "verified sponsors & exhibitors"}
                </span>
                <select
                  value={sponsorLimit}
                  onChange={(e) => {
                    setSponsorLimit(Number(e.target.value));
                    setSponsorPage(1);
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
                  disabled={sponsorsData.page <= 1}
                  onClick={() => setSponsorPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Prev
                </button>
                <span className="font-mono text-[14px] font-semibold tabular-nums">
                  Page {sponsorsData.page} / {sponsorsData.totalPages}
                </span>
                <button
                  type="button"
                  disabled={sponsorsData.page >= sponsorsData.totalPages}
                  onClick={() =>
                    setSponsorPage((p) =>
                      Math.min(sponsorsData.totalPages, p + 1)
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: MANUAL DEEP RESEARCH SCANNER ==================== */}
      {manualScanModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleLaunchManualScan}
            className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-slate-950 font-display">
                  Manual Deep Research Scan
                </h2>
                <InfoTip text="Runs our multi-pass research engine immediately across your selected markets, crawling official event sites for net-new events and sponsors/exhibitors within your Active Scan Window." />
              </div>
              <button
                type="button"
                onClick={() => setManualScanModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {(() => {
              const p = scanTimeframeMode === "prev-6-next-6" ? 6 : scanPrevMonths;
              const n = scanTimeframeMode === "prev-6-next-6" ? 6 : scanNextMonths;
              const nowD = new Date();
              const startD = new Date(nowD.getTime());
              startD.setUTCMonth(startD.getUTCMonth() - p);
              const endD = new Date(nowD.getTime());
              endD.setUTCMonth(endD.getUTCMonth() + n);
              const sIso = startD.toISOString().slice(0, 10);
              const eIso = endD.toISOString().slice(0, 10);
              return (
                <div className="space-y-2.5">
                  <label className="block text-[14px] font-semibold text-slate-800">
                    Scan Timeframe
                  </label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setScanTimeframeMode("prev-6-next-6")}
                      className={`rounded-lg border p-3 text-left cursor-pointer ${
                        scanTimeframeMode === "prev-6-next-6"
                          ? "border-indigo-700 bg-indigo-50 text-indigo-950"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <p className="text-[14px] font-bold">
                        Previous 6M + Next 6M
                      </p>
                      <p className="mt-0.5 text-[12.5px] text-slate-600">
                        Scan the past 6 months and upcoming 6 months together.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setScanTimeframeMode("relative-months")}
                      className={`rounded-lg border p-3 text-left cursor-pointer ${
                        scanTimeframeMode === "relative-months"
                          ? "border-indigo-700 bg-indigo-50 text-indigo-950"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <p className="text-[14px] font-bold">
                        Custom Previous / Next Months
                      </p>
                      <p className="mt-0.5 text-[12.5px] text-slate-600">
                        Choose 1–12 previous months and 1–12 next months.
                      </p>
                    </button>
                  </div>

                  {scanTimeframeMode === "relative-months" && (
                    <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-[13px] font-semibold text-slate-700 mb-1">
                          Previous Months (1–12)
                        </label>
                        <select
                          value={scanPrevMonths}
                          onChange={(e) =>
                            setScanPrevMonths(Number(e.target.value))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] font-medium text-slate-900"
                        >
                          {Array.from({ length: 12 }, (_, i) => i + 1).map(
                            (m) => (
                              <option key={m} value={m}>
                                Previous {m} {m === 1 ? "Month" : "Months"}
                              </option>
                            )
                          )}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[13px] font-semibold text-slate-700 mb-1">
                          Next Months (1–12)
                        </label>
                        <select
                          value={scanNextMonths}
                          onChange={(e) =>
                            setScanNextMonths(Number(e.target.value))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] font-medium text-slate-900"
                        >
                          {Array.from({ length: 12 }, (_, i) => i + 1).map(
                            (m) => (
                              <option key={m} value={m}>
                                Next {m} {m === 1 ? "Month" : "Months"}
                              </option>
                            )
                          )}
                        </select>
                      </div>
                    </div>
                  )}

                  <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-[13.5px] text-indigo-950">
                    <strong>Selected Scan Window:</strong>{" "}
                    Previous {p} {p === 1 ? "Month" : "Months"} + Next {n}{" "}
                    {n === 1 ? "Month" : "Months"}{" "}
                    <span className="font-mono text-[12.5px] text-indigo-700">
                      ({sIso} → {eIso})
                    </span>
                  </div>
                </div>
              );
            })()}

            <div className="space-y-4">
              <div>
                <label className="block text-[14px] font-semibold text-slate-800 mb-1.5">
                  What to Scan
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(
                    [
                      { id: "both", label: "Events + Sponsors" },
                      { id: "events", label: "Events Only" },
                      { id: "sponsors", label: "Sponsors Deep Crawl" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setScanMode(opt.id)}
                      className={`rounded-lg border px-3 py-2.5 text-[14px] font-semibold cursor-pointer ${
                        scanMode === opt.id
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[14px] font-semibold text-slate-800 mb-1.5">
                  Research Depth
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setScanDepth("standard")}
                    className={`rounded-lg border p-3 text-left cursor-pointer ${
                      scanDepth === "standard"
                        ? "border-indigo-700 bg-indigo-50 text-indigo-950"
                        : "border-slate-200 bg-white text-slate-700"
                    }`}
                  >
                    <p className="text-[14px] font-bold">
                      Standard Multi-Pass (Fast)
                    </p>
                    <p className="mt-0.5 text-[13px] text-slate-600">
                      2 passes per country + top 5 under-indexed events sponsor
                      crawl.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setScanDepth("deep")}
                    className={`rounded-lg border p-3 text-left cursor-pointer ${
                      scanDepth === "deep"
                        ? "border-indigo-700 bg-indigo-50 text-indigo-950"
                        : "border-slate-200 bg-white text-slate-700"
                    }`}
                  >
                    <p className="text-[14px] font-bold">
                      Deep Matrix Sweep (Max Coverage)
                    </p>
                    <p className="mt-0.5 text-[13px] text-slate-600">
                      Sweeps every Country × Category bucket individually +
                      multi-pass sponsor crawl on 10 events.
                    </p>
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[14px] font-semibold text-slate-800">
                    Target Markets ({scanCountries.length}/8 selected)
                  </label>
                  <button
                    type="button"
                    onClick={() => setScanCountries([...countries])}
                    className="text-[13px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                  >
                    Select All 8
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {countries.map((c) => {
                    const checked = scanCountries.includes(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => toggleScanCountry(c)}
                        className={`rounded-lg border px-3 py-1.5 text-[14px] font-semibold cursor-pointer ${
                          checked
                            ? "border-slate-900 bg-slate-900 text-white"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {c}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setManualScanModalOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2.5 text-[15px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={startingScan}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-[15px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                <Radar className="h-4 w-4" />
                {startingScan ? "Launching..." : "Start Manual Scan"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: CONFIRM DELETE CATEGORY BUCKETS ==================== */}
      {deleteBucketsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-rose-100 text-rose-700 shrink-0">
                  <Trash2 className="h-4 w-4" />
                </span>
                <h2 className="text-lg font-bold text-slate-950 font-display">
                  Delete Category Bucket
                  {(deleteBucketsImpact?.categories.length ?? eventCategories.length) > 1
                    ? "s"
                    : ""}
                </h2>
              </div>
              <button
                type="button"
                disabled={deletingBuckets}
                onClick={() => {
                  setDeleteBucketsModalOpen(false);
                  setDeleteBucketsImpact(null);
                }}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 text-[14px] text-slate-700">
              <p>
                You are about to permanently remove the following category
                bucket(s):
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(deleteBucketsImpact?.categories || eventCategories).map(
                  (cat) => (
                    <span
                      key={cat}
                      className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-[13px] font-semibold text-rose-800"
                    >
                      {cat}
                    </span>
                  )
                )}
              </div>

              {loadingBucketsImpact ? (
                <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 text-[13.5px] text-slate-600">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Calculating events and sponsors to delete...
                </div>
              ) : (
                <div className="rounded-lg border border-rose-200 bg-rose-50/70 px-3.5 py-3 text-[13.5px] text-rose-950 space-y-1">
                  <p>
                    This will permanently delete{" "}
                    <strong className="font-mono">
                      {(deleteBucketsImpact?.eventCount ?? 0).toLocaleString()}
                    </strong>{" "}
                    event(s),{" "}
                    <strong className="font-mono">
                      {(deleteBucketsImpact?.sponsorCount ?? 0).toLocaleString()}
                    </strong>{" "}
                    sponsor(s)/exhibitor(s), and{" "}
                    <strong className="font-mono">
                      {(deleteBucketsImpact?.speakerCount ?? 0).toLocaleString()}
                    </strong>{" "}
                    speaker(s) in these bucket(s).
                  </p>
                  <p className="text-[12.5px] text-rose-800">
                    Deleted buckets are synced with your Cloud Firestore Vault
                    and will not re-appear after updates or future scans.
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deletingBuckets}
                onClick={() => {
                  setDeleteBucketsModalOpen(false);
                  setDeleteBucketsImpact(null);
                }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-[14px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={loadingBucketsImpact || deletingBuckets}
                onClick={() => void handleConfirmDeleteBuckets()}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-[14px] font-semibold text-white hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                {deletingBuckets ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <Trash2 className="h-4 w-4" />
                    Delete Permanently
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: CONFIRM BULK DELETE EVENTS ==================== */}
      {bulkDeleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-rose-100 text-rose-700 shrink-0">
                  <Trash2 className="h-4 w-4" />
                </span>
                <h2 className="text-lg font-bold text-slate-950 font-display">
                  Delete {selectedEventIds.length} Selected Event
                  {selectedEventIds.length === 1 ? "" : "s"}
                </h2>
              </div>
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => setBulkDeleteModalOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="rounded-lg border border-rose-200 bg-rose-50/70 px-3.5 py-3 text-[13.5px] text-rose-950 space-y-1">
              <p>
                This will permanently delete{" "}
                <strong className="font-mono">{selectedEventIds.length}</strong>{" "}
                selected event(s) along with all linked sponsors, exhibitors, and
                speakers from your workspace and Cloud Firestore Vault.
              </p>
              <p className="text-[12.5px] text-rose-800">
                This action cannot be undone.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => setBulkDeleteModalOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-[14px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => void handleConfirmBulkDeleteEvents()}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-[14px] font-semibold text-white hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                {bulkDeleting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <Trash2 className="h-4 w-4" />
                    Delete Permanently
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: PER-EVENT DEEP SPONSOR CRAWLER ==================== */}
      {crawlTargetEvent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleRunDeepSponsorCrawl}
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold text-slate-950 font-display">
                Deep Crawl Sponsors &amp; Exhibitors
              </h2>
              <button
                type="button"
                onClick={() => setCrawlTargetEvent(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5">
              <p className="font-bold text-slate-950">
                {crawlTargetEvent.name}
              </p>
              <p className="text-[13px] text-slate-600 mt-0.5">
                {crawlTargetEvent.city}, {crawlTargetEvent.country} · Currently
                tracking{" "}
                <strong className="font-mono">
                  {crawlTargetEvent.sponsorCount}
                </strong>{" "}
                sponsors
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-[14px] font-semibold text-slate-800 mb-1">
                  Optional Specific Exhibitor / Sponsor Directory URL
                </label>
                <input
                  type="url"
                  value={crawlDirectoryUrl}
                  onChange={(e) => setCrawlDirectoryUrl(e.target.value)}
                  placeholder={`${crawlTargetEvent.website}/exhibitors (leave blank to auto-crawl official site)`}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[14px]"
                />
                <p className="mt-1 text-[12px] text-slate-500">
                  Crawler automatically inspects homepage + /sponsors,
                  /exhibitors, and /partners links and scores every extracted
                  company for GTN &amp; CTE relevance.
                </p>
              </div>

              <div>
                <label className="block text-[14px] font-semibold text-slate-800 mb-1.5">
                  Multi-Pass Extraction Depth
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { n: 1, label: "1 Pass (Fast)" },
                    { n: 2, label: "2 Passes (Deep)" },
                    { n: 3, label: "3 Passes (Max)" },
                  ].map((p) => (
                    <button
                      key={p.n}
                      type="button"
                      onClick={() => setCrawlPasses(p.n)}
                      className={`rounded-lg border py-2 text-[14px] font-semibold cursor-pointer ${
                        crawlPasses === p.n
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-300 text-slate-700"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setCrawlTargetEvent(null)}
                className="rounded-lg border border-slate-300 px-4 py-2.5 text-[15px] font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={crawlingEvent}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-[15px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                {crawlingEvent ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Crawling Site...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Run Deep Crawl
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: EDIT EXISTING EVENT ==================== */}
      <EditEventModal
        event={editingEvent}
        onClose={() => setEditingEvent(null)}
        countries={countries}
        categories={categories}
        defaultReExtractMode="sponsors"
        onSaved={async (summaryText) => {
          setStatusNotice({ type: "success", text: summaryText });
          setEditingEvent(null);
          await Promise.all([fetchOverview(), fetchEvents(), fetchSponsors()]);
        }}
        onError={(errorText) =>
          setStatusNotice({ type: "error", text: errorText })
        }
      />

      {/* ==================== MODAL: ADD SPONSOR / BULK CSV ==================== */}
      {addModalType && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold text-slate-950 font-display">
                {addModalType === "sponsor"
                  ? "Add Verified Sponsor / Exhibitor"
                  : "Bulk Import Verified CSV Data"}
              </h2>
              <button
                type="button"
                onClick={() => setAddModalType(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {addModalType === "sponsor" && (
              <form
                onSubmit={handleCreateManualSponsor}
                className="space-y-3.5"
              >
                <div>
                  <label className="block text-[14px] font-semibold text-slate-800 mb-1">
                    Linked Event *
                  </label>
                  <select
                    required
                    value={newSponsorForm.eventId}
                    onChange={(e) =>
                      setNewSponsorForm((p) => ({
                        ...p,
                        eventId: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[15px]"
                  >
                    <option value="">Select tracked event...</option>
                    {sponsorsData.eventsList.map((evt) => (
                      <option key={evt.id} value={evt.id}>
                        {evt.name} ({evt.country})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[14px] font-semibold text-slate-800 mb-1">
                    Sponsor / Exhibitor Company Name *
                  </label>
                  <input
                    required
                    type="text"
                    value={newSponsorForm.companyName}
                    onChange={(e) =>
                      setNewSponsorForm((p) => ({
                        ...p,
                        companyName: e.target.value,
                      }))
                    }
                    placeholder="e.g. CrowdStrike"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-[15px]"
                  />
                </div>
                <div>
                  <label className="block text-[14px] font-semibold text-slate-800 mb-1">
                    Official Company Website URL *
                  </label>
                  <input
                    required
                    type="url"
                    value={newSponsorForm.companyWebsite}
                    onChange={(e) =>
                      setNewSponsorForm((p) => ({
                        ...p,
                        companyWebsite: e.target.value,
                      }))
                    }
                    placeholder="https://www.crowdstrike.com"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-[15px]"
                  />
                </div>
                <div>
                  <label className="block text-[14px] font-semibold text-slate-800 mb-1">
                    Role / Tier
                  </label>
                  <input
                    type="text"
                    value={newSponsorForm.role}
                    onChange={(e) =>
                      setNewSponsorForm((p) => ({ ...p, role: e.target.value }))
                    }
                    placeholder="e.g. Platinum Sponsor, Exhibitor"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-[15px]"
                  />
                </div>
                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setAddModalType(null)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-[15px] font-semibold text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingModal}
                    className="rounded-lg bg-slate-900 px-5 py-2 text-[15px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    {submittingModal ? "Saving..." : "Save Verified Sponsor"}
                  </button>
                </div>
              </form>
            )}

            {addModalType === "import" && (
              <form onSubmit={handleBulkImport} className="space-y-4">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setImportType("events")}
                    className={`flex-1 rounded-lg border py-2 text-[14px] font-semibold cursor-pointer ${
                      importType === "events"
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-300 text-slate-700"
                    }`}
                  >
                    Import Events CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportType("sponsors")}
                    className={`flex-1 rounded-lg border py-2 text-[14px] font-semibold cursor-pointer ${
                      importType === "sponsors"
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-300 text-slate-700"
                    }`}
                  >
                    Import Sponsors CSV
                  </button>
                </div>

                <p className="text-[13px] text-slate-600">
                  {importType === "events"
                    ? "Flexible headers supported (CSV or Tab-separated from Excel/Google Sheets): Name/Event Name, Website/URL, Country, Category, City, Dates, Organizer."
                    : "Flexible headers supported (CSV or Tab-separated from Excel/Google Sheets): Company Name / Sponsor / Exhibitor, Website / URL, Role / Tier, Event Name. Re-importing exported sheets works automatically."}
                </p>

                {importType === "sponsors" && (
                  <div>
                    <label className="block text-[13px] font-semibold text-slate-800 mb-1">
                      Target Event (optional — used if your sheet has no Event
                      Name column or as a fallback)
                    </label>
                    <select
                      value={importDefaultEventId}
                      onChange={(e) => setImportDefaultEventId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-800"
                    >
                      <option value="">
                        Auto-match from Event Name column in CSV
                      </option>
                      {sponsorsData.eventsList.map((evt) => (
                        <option key={evt.id} value={evt.id}>
                          {evt.name} ({evt.country})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[14px] font-semibold text-slate-800 mb-1">
                    Upload .csv / .tsv file (supports thousands of rows) or
                    paste directly from Excel / Google Sheets
                  </label>
                  <input
                    type="file"
                    accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () =>
                        setImportText(String(reader.result || ""));
                      reader.readAsText(file);
                    }}
                    className="mb-2 block w-full text-[14px] text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:font-semibold file:text-slate-800 hover:file:bg-slate-200"
                  />
                  {importText.trim() && (() => {
                    const previewRows = parseSimpleCsv(importText);
                    const cols = previewRows[0]
                      ? Object.keys(previewRows[0])
                      : [];
                    return (
                      <div className="mb-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] text-slate-700">
                        <span className="font-semibold text-slate-900">
                          Detected {previewRows.length.toLocaleString()} row(s)
                        </span>
                        {cols.length > 0 && (
                          <span>
                            {" "}
                            · Columns: {cols.slice(0, 8).join(", ")}
                            {cols.length > 8 ? ` +${cols.length - 8} more` : ""}
                          </span>
                        )}
                      </div>
                    );
                  })()}
                  <textarea
                    rows={7}
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    placeholder={
                      importType === "events"
                        ? "Event Name,Category,Country,City,Dates,Organizer,Website\nCloud Expo Asia,Data Centre & Cloud,Singapore,Singapore,Oct 2027,CloserStill,https://www.cloudexpoasia.com"
                        : "Event Name,Company Name,Company Website,Role\nBengaluru Tech Summit (BTS),CrowdStrike,https://www.crowdstrike.com,Exhibitor"
                    }
                    className="w-full rounded-lg border border-slate-300 p-3 font-mono text-[13px]"
                  />
                </div>

                <div className="flex justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setAddModalType(null)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-[15px] font-semibold text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingModal}
                    className="rounded-lg bg-slate-900 px-5 py-2 text-[15px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    {submittingModal ? "Importing..." : "Import Verified Rows"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
