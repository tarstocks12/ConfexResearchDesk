import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Mic,
  Globe,
  CalendarDays,
  ExternalLink,
  Search,
  Download,
  Plus,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Check,
  Upload,
  X,
  Sparkles,
  Radar,
  Square,
  Users,
  Layers,
  Pencil,
  ShieldCheck,
  Play,
  Link2,
  Trash2,
  Copy,
} from "lucide-react";
import {
  OpsProject,
  SpeakerSeniorityTier,
  SpeakersIntelOverview,
  TalExecutive,
  TrackedEventSpeakerItem,
  VerificationMethod,
} from "../types/platform";
import { postJson } from "../lib/api";
import { copyCsvEndpointForGoogleSheets } from "../lib/copyForSheets";
import { notifyCloudDataChanged } from "../lib/cloudSync";
import { InfoTip } from "./InfoTip";
import { MultiSelectDropdown } from "./MultiSelectDropdown";
import { ManualEventPanel } from "./ManualEventPanel";
import { PasteEventLinkPanel } from "./PasteEventLinkPanel";
import { EditEventModal, EditableEventRecord } from "./EditEventModal";

interface EventsSpeakersDashboardViewProps {
  activeProject: OpsProject;
  onSendSpeakerToFront2: (items: TalExecutive[]) => void;
  onDeleteEventFromCloud?: (
    eventId: string,
    deletedSponsorIds: string[],
    deletedSpeakerIds: string[]
  ) => Promise<void>;
  onDeleteSpeakerFromCloud?: (speakerId: string) => Promise<void>;
}

type SpeakersTab = "by-event" | "by-country-category";

interface ImportedEventOption {
  id: string;
  name: string;
  country: string;
  category: string;
  website: string;
  speakersUrl?: string;
  sponsorsUrl?: string;
  dates: string;
  city?: string;
  organizer?: string;
  format?: string;
  brandFit?: "GTN" | "CTE" | "GTN & CTE";
  speakerCount: number;
}

interface EventSpeakerGroup {
  eventId: string;
  eventName: string;
  eventWebsite: string;
  speakersUrl?: string;
  sponsorsUrl?: string;
  eventDates: string;
  city: string;
  organizer: string;
  format: string;
  brandFit: "GTN" | "CTE" | "GTN & CTE";
  country: string;
  category: string;
  lastSpeakerCrawlAt?: string;
  lastSpeakerCrawlStatus?: string;
  totalEventSpeakers: number;
  speakers: TrackedEventSpeakerItem[];
}

interface CountryCategorySpeakerGroup {
  key: string;
  country: string;
  category: string;
  speakers: TrackedEventSpeakerItem[];
}

interface SpeakersPageResponse {
  items: TrackedEventSpeakerItem[];
  eventGroups: EventSpeakerGroup[];
  eventsTotal: number;
  eventsPage: number;
  eventsLimit: number;
  eventsTotalPages: number;
  countryCategoryGroups: CountryCategorySpeakerGroup[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  eventsList: ImportedEventOption[];
}

const SENIORITY_OPTIONS: Array<"All" | SpeakerSeniorityTier> = [
  "All",
  "C-Suite / Board",
  "VP / SVP / Head",
  "Government / Regulator",
  "Principal / Expert",
];

function cleanHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function seniorityBadgeStyle(tier: SpeakerSeniorityTier): string {
  switch (tier) {
    case "C-Suite / Board":
      return "text-indigo-800 bg-indigo-50 border-indigo-200";
    case "VP / SVP / Head":
      return "text-emerald-800 bg-emerald-50 border-emerald-200";
    case "Government / Regulator":
      return "text-amber-900 bg-amber-50 border-amber-200";
    default:
      return "text-slate-700 bg-slate-100 border-slate-200";
  }
}

function verificationBadgeStyle(method?: VerificationMethod): string {
  switch (method) {
    case "Official Event Page Crawl":
      return "text-emerald-800 bg-emerald-50 border-emerald-200";
    case "Google Search Grounded":
      return "text-indigo-800 bg-indigo-50 border-indigo-200";
    default:
      return "text-slate-700 bg-slate-100 border-slate-200";
  }
}

function parseSimpleCsv(rawText: string): Array<Record<string, string>> {
  const cleaned = rawText.replace(/^\uFEFF/, "").trim();
  if (!cleaned) return [];

  const firstNewline = cleaned.search(/\r?\n/);
  const headerSample =
    firstNewline >= 0 ? cleaned.slice(0, firstNewline) : cleaned;
  const tabCount = (headerSample.match(/\t/g) || []).length;
  const commaCount = (headerSample.match(/,/g) || []).length;
  const semiCount = (headerSample.match(/;/g) || []).length;
  let delimiter = ",";
  if (tabCount > commaCount && tabCount >= semiCount) {
    delimiter = "\t";
  } else if (semiCount > commaCount && semiCount > tabCount) {
    delimiter = ";";
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && cleaned[i + 1] === "\n") i++;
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
    const obj: Record<string, string> = {};
    let hasValue = false;
    headers.forEach((h, idx) => {
      if (!h) return;
      const val = (values[idx] || "").trim();
      if (val) hasValue = true;
      obj[h] = val;
    });
    if (hasValue) records.push(obj);
  }
  return records;
}

export const EventsSpeakersDashboardView: React.FC<
  EventsSpeakersDashboardViewProps
> = ({
  activeProject,
  onSendSpeakerToFront2,
  onDeleteEventFromCloud,
  onDeleteSpeakerFromCloud,
}) => {
  const [confirmDeleteEventId, setConfirmDeleteEventId] = useState<
    string | null
  >(null);
  const [deletingRecordId, setDeletingRecordId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<SpeakersTab>("by-event");
  const [overview, setOverview] = useState<SpeakersIntelOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);

  // Collapsible "Add Event Manually" & "Paste Event Link" inline panels (collapsed by default)
  const [manualEventPanelOpen, setManualEventPanelOpen] = useState(false);
  const [pasteLinkPanelOpen, setPasteLinkPanelOpen] = useState(false);

  // Edit Existing Event Modal
  const [editingEvent, setEditingEvent] = useState<EditableEventRecord | null>(
    null
  );

  // Tab 1 multi-select filters (Separated by Event, Category & Country)
  const [tab1EventIds, setTab1EventIds] = useState<string[]>([]);
  const [tab1Countries, setTab1Countries] = useState<string[]>([]);
  const [tab1Categories, setTab1Categories] = useState<string[]>([]);
  const [tab1Seniority, setTab1Seniority] = useState<string>("All");
  const [tab1Search, setTab1Search] = useState<string>("");
  const [tab1EventsPage, setTab1EventsPage] = useState<number>(1);
  const [tab1EventsLimit, setTab1EventsLimit] = useState<number>(15);

  // Tab 2 multi-select filters (Separated ONLY by Country & Technology Category)
  const [tab2Countries, setTab2Countries] = useState<string[]>([]);
  const [tab2Categories, setTab2Categories] = useState<string[]>([]);
  const [tab2Seniority, setTab2Seniority] = useState<string>("All");
  const [tab2Search, setTab2Search] = useState<string>("");
  const [tab2Page, setTab2Page] = useState<number>(1);
  const [tab2Limit, setTab2Limit] = useState<number>(50);

  const [speakersData, setSpeakersData] = useState<SpeakersPageResponse>({
    items: [],
    eventGroups: [],
    eventsTotal: 0,
    eventsPage: 1,
    eventsLimit: 15,
    eventsTotalPages: 1,
    countryCategoryGroups: [],
    total: 0,
    page: 1,
    limit: 50,
    totalPages: 1,
    eventsList: [],
  });
  const [loadingSpeakers, setLoadingSpeakers] = useState(false);

  // Extract From Specific Event Modal ("Extract More Speakers")
  const [extractEventModalOpen, setExtractEventModalOpen] = useState(false);
  const [extractTargetEventId, setExtractTargetEventId] = useState<string>("");
  const [extractEventSearch, setExtractEventSearch] = useState<string>("");
  const [extractSpeakerUrl, setExtractSpeakerUrl] = useState<string>("");
  const [extractPasses, setExtractPasses] = useState<number>(1);
  const [extractingEvent, setExtractingEvent] = useState(false);

  // Manual Multi-Event Deep Speaker Sweep Modal
  const [sweepModalOpen, setSweepModalOpen] = useState(false);
  const [sweepCountries, setSweepCountries] = useState<string[]>([
    "India",
    "Singapore",
    "Indonesia",
    "Malaysia",
    "Philippines",
    "Vietnam",
    "Saudi Arabia",
    "UAE",
  ]);
  const [sweepCategories, setSweepCategories] = useState<string[]>([]);
  const [sweepMaxEvents, setSweepMaxEvents] = useState<number>(20);
  const [sweepPasses, setSweepPasses] = useState<number>(1);
  const [startingSweep, setStartingSweep] = useState(false);

  // Add Speaker / Bulk Import Modal
  const [modalType, setModalType] = useState<null | "add" | "import">(null);
  const [newSpeakerForm, setNewSpeakerForm] = useState({
    eventId: "",
    speakerName: "",
    jobTitle: "",
    company: "",
    companyWebsite: "",
    speakerRole: "Keynote Speaker",
    sessionTopic: "",
    sourceUrl: "",
  });
  const [importText, setImportText] = useState("");
  const [importDefaultEventId, setImportDefaultEventId] = useState("");
  const [submittingModal, setSubmittingModal] = useState(false);

  const [statusNotice, setStatusNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [promotedIds, setPromotedIds] = useState<Record<string, boolean>>({});

  const fetchOverview = useCallback(async () => {
    try {
      const res = await fetch("/api/events-intel/speakers-overview");
      if (!res.ok) return null;
      const data = (await res.json()) as SpeakersIntelOverview;
      setOverview(data);
      return data;
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const handleDeleteEventGroup = async (
    eventId: string,
    eventName: string
  ) => {
    if (confirmDeleteEventId !== eventId) {
      setConfirmDeleteEventId(eventId);
      return;
    }
    setDeletingRecordId(eventId);
    setConfirmDeleteEventId(null);
    try {
      const res = await fetch(
        `/api/events-intel/events/${encodeURIComponent(eventId)}`,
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
          eventId,
          data.deletedSponsorIds || [],
          data.deletedSpeakerIds || []
        );
      }
      setStatusNotice({
        type: "success",
        text: `Deleted "${eventName}" from workspace and Cloud Vault.`,
      });
      await Promise.all([fetchOverview(), fetchSpeakers()]);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to delete event.",
      });
    } finally {
      setDeletingRecordId(null);
    }
  };

  const handleDeleteSpeakerRow = async (spk: TrackedEventSpeakerItem) => {
    setDeletingRecordId(spk.id);
    try {
      const res = await fetch(
        `/api/events-intel/speakers/${encodeURIComponent(spk.id)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Could not delete speaker.");
      }
      if (onDeleteSpeakerFromCloud) {
        await onDeleteSpeakerFromCloud(spk.id);
      }
      setStatusNotice({
        type: "success",
        text: `Deleted speaker "${spk.speakerName}" (${spk.eventName}) from workspace and Cloud Vault.`,
      });
      await Promise.all([fetchOverview(), fetchSpeakers()]);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to delete speaker.",
      });
    } finally {
      setDeletingRecordId(null);
    }
  };

  const fetchSpeakers = useCallback(async () => {
    setLoadingSpeakers(true);
    try {
      const params =
        activeTab === "by-event"
          ? new URLSearchParams({
              eventsPage: String(tab1EventsPage),
              eventsLimit: String(tab1EventsLimit),
              eventIds: tab1EventIds.join(","),
              countries: tab1Countries.join(","),
              categories: tab1Categories.join(","),
              seniority: tab1Seniority,
              search: tab1Search,
            })
          : new URLSearchParams({
              page: String(tab2Page),
              limit: String(tab2Limit),
              countries: tab2Countries.join(","),
              categories: tab2Categories.join(","),
              seniority: tab2Seniority,
              search: tab2Search,
            });
      const res = await fetch(`/api/events-intel/speakers?${params.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as SpeakersPageResponse;
      setSpeakersData(data);
    } finally {
      setLoadingSpeakers(false);
    }
  }, [
    activeTab,
    tab1EventsPage,
    tab1EventsLimit,
    tab1EventIds,
    tab1Countries,
    tab1Categories,
    tab1Seniority,
    tab1Search,
    tab2Page,
    tab2Limit,
    tab2Countries,
    tab2Categories,
    tab2Seniority,
    tab2Search,
  ]);

  // Load persisted verified speakers directly from the backend database on mount (never auto-crawl on visit)
  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  useEffect(() => {
    void fetchSpeakers();
  }, [fetchSpeakers]);

  // Live poll while automatic or manual speaker extraction is running
  const prevSpeakerJobRef = useRef<{ running: boolean; addedTotal: number }>({
    running: false,
    addedTotal: 0,
  });

  useEffect(() => {
    const job = overview?.job;
    if (!job) return;
    const addedTotal = job.speakersAddedThisRun || 0;
    const prev = prevSpeakerJobRef.current;
    if (
      (prev.running && !job.running) ||
      (job.running && addedTotal > prev.addedTotal)
    ) {
      notifyCloudDataChanged();
    }
    prevSpeakerJobRef.current = { running: job.running, addedTotal };
  }, [overview?.job.running, overview?.job.speakersAddedThisRun]);

  useEffect(() => {
    if (!overview?.job.running) return;
    const timer = setInterval(() => {
      void fetchOverview();
      void fetchSpeakers();
    }, 3500);
    return () => clearInterval(timer);
  }, [overview?.job.running, fetchOverview, fetchSpeakers]);

  const handleOpenExtractForEvent = (eventId: string) => {
    const matched = speakersData.eventsList.find((e) => e.id === eventId);
    setExtractTargetEventId(eventId);
    setExtractSpeakerUrl(matched?.speakersUrl || "");
    setExtractPasses(1);
    setExtractEventModalOpen(true);
  };

  const handleRunExtractForEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extractTargetEventId) return;
    setExtractingEvent(true);
    setStatusNotice(null);
    try {
      const data = await postJson<{
        eventName: string;
        addedCount: number;
        pagesCrawled: number;
        totalSpeakers: number;
      }>("/api/events-intel/harvest-speakers", {
        eventId: extractTargetEventId,
        passes: extractPasses,
        customSpeakerUrl: extractSpeakerUrl.trim() || undefined,
      });
      setStatusNotice({
        type: "success",
        text:
          data.addedCount > 0
            ? `Verified & added ${data.addedCount} real speaker(s) from ${data.eventName} (${data.pagesCrawled} official page(s) crawled + Google Search proof).`
            : `Checked live official website & Google Search for ${data.eventName} (${data.pagesCrawled} page(s) crawled) — no additional publicly verifiable speakers found. Use Edit Event to set the exact /speakers URL if needed.`,
      });
      setExtractEventModalOpen(false);
      await Promise.all([fetchOverview(), fetchSpeakers()]);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Speaker extraction failed. Please retry.",
      });
    } finally {
      setExtractingEvent(false);
    }
  };

  const handleResumeAutoExtract = async () => {
    setStatusNotice(null);
    try {
      const data = await postJson<{ started: boolean; message: string }>(
        "/api/events-intel/auto-extract-speakers",
        { maxEvents: overview?.totalImportedEvents || 250 }
      );
      setStatusNotice({ type: "success", text: data.message });
      await fetchOverview();
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Could not start automatic speaker extraction.",
      });
    }
  };

  const handleLaunchSpeakerSweep = async (e: React.FormEvent) => {
    e.preventDefault();
    setStartingSweep(true);
    setStatusNotice(null);
    try {
      const data = await postJson<{ started: boolean; message: string }>(
        "/api/events-intel/manual-speaker-scan",
        {
          countries: sweepCountries,
          categories: sweepCategories,
          maxEvents: sweepMaxEvents,
          passes: sweepPasses,
        }
      );
      setSweepModalOpen(false);
      setStatusNotice({ type: "success", text: data.message });
      await fetchOverview();
    } catch (err) {
      setStatusNotice({
        type: "error",
        text:
          err instanceof Error ? err.message : "Failed to start speaker sweep.",
      });
    } finally {
      setStartingSweep(false);
    }
  };

  const handleCancelSweep = async () => {
    try {
      await postJson("/api/events-intel/cancel-speaker-scan", {});
      await fetchOverview();
    } catch {
      // ignore
    }
  };

  const handleAddSpeaker = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingModal(true);
    setStatusNotice(null);
    try {
      await postJson("/api/events-intel/add-speaker", newSpeakerForm);
      setStatusNotice({
        type: "success",
        text: `Added "${newSpeakerForm.speakerName}" to the verified speaker directory.`,
      });
      setNewSpeakerForm({
        eventId: speakersData.eventsList[0]?.id || "",
        speakerName: "",
        jobTitle: "",
        company: "",
        companyWebsite: "",
        speakerRole: "Keynote Speaker",
        sessionTopic: "",
        sourceUrl: "",
      });
      setModalType(null);
      await Promise.all([fetchOverview(), fetchSpeakers()]);
    } catch (err) {
      setStatusNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Could not add speaker.",
      });
    } finally {
      setSubmittingModal(false);
    }
  };

  const handleBulkImportSpeakers = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedRows = parseSimpleCsv(importText);
    if (parsedRows.length === 0) {
      setStatusNotice({
        type: "error",
        text: "No valid CSV/TSV rows found. Include a header row (e.g. Event Name, Speaker Name, Job Title, Company, Website) and at least one data row.",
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
        skipReasons?: string[];
      }>("/api/events-intel/import-speakers-bulk", {
        rows: parsedRows,
        defaultEventId: importDefaultEventId || undefined,
      });

      const dupCount = res.duplicateCount ?? 0;
      const skipCount = res.skippedCount ?? 0;
      const reasons = res.skipReasons ?? [];

      if (res.importedCount === 0) {
        const detail =
          reasons.length > 0
            ? ` ${reasons.slice(0, 3).join(" | ")}`
            : dupCount > 0
              ? ` All ${dupCount} matching row(s) already exist in the database.`
              : " Check that your sheet includes a Speaker Name column and either an Event Name column or a selected Target Event above.";
        setStatusNotice({
          type: "error",
          text: `Imported 0 speakers (${dupCount} duplicates, ${skipCount} skipped).${detail}`,
        });
      } else {
        const extras: string[] = [];
        if (dupCount > 0) extras.push(`${dupCount} already existed`);
        if (skipCount > 0) extras.push(`${skipCount} skipped`);
        setStatusNotice({
          type: "success",
          text: `Imported ${res.importedCount} verified speaker(s) into the persistent backend database${
            extras.length > 0 ? ` (${extras.join(", ")})` : ""
          }.`,
        });
        setImportText("");
        setImportDefaultEventId("");
        setModalType(null);
        await Promise.all([fetchOverview(), fetchSpeakers()]);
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

  const handlePromoteSpeakerToFront2 = (spk: TrackedEventSpeakerItem) => {
    const newTal: TalExecutive = {
      id: `tal-spk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      projectId: activeProject.id,
      name: spk.speakerName,
      title: spk.jobTitle,
      company: spk.company,
      region: spk.country,
      emailPattern: `first.last@${cleanHostname(spk.companyWebsite)}`,
      topicHook: `Confirmed speaker at ${spk.eventName}: "${spk.sessionTopic}" (${spk.category})`,
      outreachStage: "Identified",
      sourceUrl: spk.sourceUrl || spk.eventWebsite,
    };
    onSendSpeakerToFront2([newTal]);
    setPromotedIds((prev) => ({ ...prev, [spk.id]: true }));
    setStatusNotice({
      type: "success",
      text: `Added ${spk.speakerName} (${spk.company}) to Front 2 · Executive TAL Outreach.`,
    });
  };

  const [copyingSheets, setCopyingSheets] = useState(false);
  const [copiedSheets, setCopiedSheets] = useState(false);

  const buildExportQueryString = () => {
    const params =
      activeTab === "by-event"
        ? new URLSearchParams({
            eventIds: tab1EventIds.join(","),
            countries: tab1Countries.join(","),
            categories: tab1Categories.join(","),
            seniority: tab1Seniority,
          })
        : new URLSearchParams({
            countries: tab2Countries.join(","),
            categories: tab2Categories.join(","),
            seniority: tab2Seniority,
          });
    return params.toString();
  };

  const handleExportCsv = () => {
    window.location.href = `/api/events-intel/export-speakers?${buildExportQueryString()}`;
  };

  const handleCopyForSheets = async () => {
    setCopyingSheets(true);
    try {
      const { rowCount } = await copyCsvEndpointForGoogleSheets(
        `/api/events-intel/export-speakers?${buildExportQueryString()}`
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
  const categories = overview?.categories || [
    "Enterprise Technology",
    "Data Centre & Cloud",
    "Cybersecurity",
    "Customer Experience & MarTech",
    "Enterprise AI & Data",
    "FinTech & Digital Economy",
    "Telecom & Digital Infrastructure",
  ];
  const job = overview?.job;

  const toggleSweepCountry = (c: string) => {
    setSweepCountries((prev) =>
      prev.includes(c)
        ? prev.length > 1
          ? prev.filter((item) => item !== c)
          : prev
        : [...prev, c]
    );
  };

  const filteredModalEvents = speakersData.eventsList.filter((ev) => {
    if (!extractEventSearch.trim()) return true;
    const q = extractEventSearch.trim().toLowerCase();
    return (
      ev.name.toLowerCase().includes(q) ||
      ev.country.toLowerCase().includes(q) ||
      ev.category.toLowerCase().includes(q)
    );
  });

  const selectedExtractEvent = speakersData.eventsList.find(
    (e) => e.id === extractTargetEventId
  );

  // Dynamic category counts for Tab 2 (sums across selected countries if multi-selected)
  const getTab2CategoryCount = (cat: string): number => {
    if (!overview) return 0;
    if (tab2Countries.length === 0) {
      return overview.categoryCounts?.[cat] ?? 0;
    }
    return tab2Countries.reduce(
      (sum, c) => sum + (overview.countryCategoryMatrix?.[c]?.[cat] ?? 0),
      0
    );
  };

  const uncrawledEventsCount = Math.max(
    0,
    (overview?.totalImportedEvents ?? 0) - (overview?.eventsCrawledCount ?? 0)
  );

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl lg:text-3xl font-extrabold tracking-tight text-slate-950 font-display">
              Events &amp; Speakers Intelligence
            </h1>
            <InfoTip
              title="Persistent Backend Database · Verified Event Speakers"
              text="All verified speakers are stored persistently in the backend database and load immediately without re-crawling on every visit. Run on-demand extraction or a Multi-Event Sweep anytime you want to scan newly added events, or wait for the automatic Sunday refresh."
            />
          </div>
          <p className="mt-1.5 text-[15px] text-slate-600">
            All{" "}
            <strong className="font-mono text-slate-900 tabular-nums">
              {(overview?.totalImportedEvents ?? 0).toLocaleString()}
            </strong>{" "}
            events synced from Events &amp; Sponsors · Loaded from persistent
            backend database · Live scans run on demand or weekly Sunday refresh.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setPasteLinkPanelOpen((o) => !o);
              setManualEventPanelOpen(false);
            }}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-[14px] font-bold transition-colors cursor-pointer ${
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
              setManualEventPanelOpen((o) => !o);
              setPasteLinkPanelOpen(false);
            }}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-[14px] font-bold transition-colors cursor-pointer ${
              manualEventPanelOpen
                ? "border-indigo-700 bg-indigo-700 text-white"
                : "border-indigo-300 bg-indigo-50 text-indigo-900 hover:bg-indigo-100"
            }`}
          >
            <Plus className="h-4 w-4" />
            Add Event Manually
          </button>

          {!job?.running && uncrawledEventsCount > 0 && (
            <button
              type="button"
              onClick={handleResumeAutoExtract}
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-[14px] font-bold text-emerald-900 hover:bg-emerald-100 transition-colors cursor-pointer"
            >
              <Play className="h-4 w-4 text-emerald-700" />
              Scan Uncrawled Events ({uncrawledEventsCount})
            </button>
          )}

          <button
            type="button"
            disabled={job?.running}
            onClick={() => setSweepModalOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Radar className={`h-4 w-4 ${job?.running ? "animate-spin" : ""}`} />
            {job?.running ? "Live-Verifying Speakers..." : "Multi-Event Sweep"}
          </button>

          <button
            type="button"
            onClick={() => void handleCopyForSheets()}
            disabled={copyingSheets}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-[14px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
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
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-[14px] font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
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
        onSuccess={async (msg) => {
          setStatusNotice({ type: "success", text: msg });
          await Promise.all([fetchOverview(), fetchSpeakers()]);
        }}
        onError={(err) => setStatusNotice({ type: "error", text: err })}
      />

      {/* Collapsible Inline "Add Event Manually" Panel (Expands ONLY on click) */}
      <ManualEventPanel
        open={manualEventPanelOpen}
        onClose={() => setManualEventPanelOpen(false)}
        countries={countries}
        categories={categories}
        defaultExtractMode="speakers"
        onSuccess={async (msg) => {
          setStatusNotice({ type: "success", text: msg });
          await Promise.all([fetchOverview(), fetchSpeakers()]);
        }}
        onError={(err) => setStatusNotice({ type: "error", text: err })}
      />

      {/* Strict Grounded Accuracy Guardrail Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-[13px] text-emerald-950">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
          <span>
            <strong>Real-World Accuracy Guardrail Active:</strong> Every speaker
            shown is strictly backed by a live crawled official event page or a
            live Google Search proof link (clickable on every row). Unverified
            or guessed names are automatically blocked.
          </span>
        </div>
        <span className="font-mono text-[12px] font-bold text-emerald-900 tabular-nums shrink-0">
          {overview?.eventsCrawledCount ?? 0} / {overview?.totalImportedEvents ?? 0}{" "}
          events scanned
        </span>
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

      {/* Live Automatic / Manual Speaker Extraction Progress Banner */}
      {job?.running && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/80 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-[14px] font-semibold text-indigo-950">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-700 shrink-0" />
              <span>{job.currentStep}</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-[13px] font-bold text-indigo-900 tabular-nums">
                {job.progressPct}% · +{job.speakersAddedThisRun} verified
                speakers · {job.eventsProcessed}/
                {job.totalEventsQueued || job.eventsProcessed} events ·{" "}
                {job.pagesCrawled} official pages
              </span>
              <button
                type="button"
                onClick={handleCancelSweep}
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
              style={{ width: `${Math.max(4, job.progressPct)}%` }}
            />
          </div>
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-semibold text-slate-600">
              Verified Speakers Extracted
            </span>
            <Mic className="h-5 w-5 text-indigo-600" />
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-slate-950 tabular-nums">
            {loadingOverview
              ? "—"
              : (overview?.totalSpeakers ?? 0).toLocaleString()}
          </p>
          <p className="mt-1 text-[13px] text-slate-600">
            {(overview?.uniqueSpeakers ?? 0).toLocaleString()} unique leaders
            with proof URLs
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-semibold text-slate-600">
              All Imported Events
            </span>
            <CalendarDays className="h-5 w-5 text-emerald-600" />
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-slate-950 tabular-nums">
            {loadingOverview
              ? "—"
              : (overview?.totalImportedEvents ?? 0).toLocaleString()}
          </p>
          <p className="mt-1 text-[13px] text-slate-600">
            {(overview?.eventsWithSpeakers ?? 0).toLocaleString()} with speakers
            · {(overview?.eventsCrawledCount ?? 0).toLocaleString()} crawled
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-semibold text-slate-600">
              C-Suite &amp; VP Decision-Makers
            </span>
            <Users className="h-5 w-5 text-slate-800" />
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-slate-950 tabular-nums">
            {loadingOverview
              ? "—"
              : (overview?.cSuiteAndVpCount ?? 0).toLocaleString()}
          </p>
          <p className="mt-1 text-[13px] text-slate-600">
            Ready to add to Front 2 · Executive TAL
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-semibold text-slate-600">
              Markets &amp; Tech Verticals
            </span>
            <Globe className="h-5 w-5 text-amber-600" />
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-slate-950 tabular-nums">
            8 × 7
          </p>
          <p className="mt-1 text-[13px] text-slate-600">
            8 APAC/MEA Countries · 7 Tech Categories
          </p>
        </div>
      </div>

      {/* Primary Two-Tab Switcher */}
      <div className="flex flex-col gap-3 border-b border-slate-200 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("by-event")}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-[15px] font-bold transition-colors cursor-pointer ${
              activeTab === "by-event"
                ? "border-slate-950 text-slate-950"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            <CalendarDays className="h-4 w-4" />
            Tab 1 · Speakers by Event, Category &amp; Country
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("by-country-category")}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-[15px] font-bold transition-colors cursor-pointer ${
              activeTab === "by-country-category"
                ? "border-slate-950 text-slate-950"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            <Layers className="h-4 w-4" />
            Tab 2 · Speakers by Country &amp; Tech Category
          </button>
        </div>

        <div className="flex items-center gap-2 pb-2 sm:pb-0">
          <button
            type="button"
            onClick={() => {
              if (speakersData.eventsList[0]) {
                setNewSpeakerForm((prev) => ({
                  ...prev,
                  eventId: prev.eventId || speakersData.eventsList[0].id,
                }));
              }
              setModalType("add");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[14px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Add Speaker
          </button>

          <button
            type="button"
            onClick={() => setModalType("import")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[14px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Upload className="h-4 w-4" />
            Bulk CSV Import
          </button>
        </div>
      </div>

      {/* ==================== TAB 1: ALL IMPORTED EVENTS & SPEAKERS (MULTI-SELECT EVENTS, COUNTRIES, TECH CATEGORIES) ==================== */}
      {activeTab === "by-event" && (
        <div className="space-y-5">
          {/* Multi-Select Filters Bar */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="relative md:col-span-3">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={tab1Search}
                  onChange={(e) => {
                    setTab1Search(e.target.value);
                    setTab1EventsPage(1);
                  }}
                  placeholder="Search events, speakers, companies..."
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-[14px] text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="md:col-span-3">
                <MultiSelectDropdown
                  label="Events"
                  allLabel={`All Imported Events (${speakersData.eventsList.length})`}
                  searchable
                  searchPlaceholder="Filter all imported events..."
                  options={speakersData.eventsList.map((ev) => ({
                    value: ev.id,
                    label: ev.name,
                    sublabel: `${ev.country} · ${ev.category}`,
                    count: ev.speakerCount,
                  }))}
                  selected={tab1EventIds}
                  onChange={(next) => {
                    setTab1EventIds(next);
                    setTab1EventsPage(1);
                  }}
                />
              </div>

              <div className="md:col-span-3">
                <MultiSelectDropdown
                  label="Countries"
                  allLabel="All 8 Countries"
                  options={countries.map((c) => ({
                    value: c,
                    label: c,
                    count: overview?.countryCounts?.[c] ?? 0,
                  }))}
                  selected={tab1Countries}
                  onChange={(next) => {
                    setTab1Countries(next);
                    setTab1EventsPage(1);
                  }}
                />
              </div>

              <div className="md:col-span-3">
                <MultiSelectDropdown
                  label="Tech Categories"
                  allLabel="All 7 Tech Categories"
                  options={categories.map((cat) => ({
                    value: cat,
                    label: cat,
                    count: overview?.categoryCounts?.[cat] ?? 0,
                  }))}
                  selected={tab1Categories}
                  onChange={(next) => {
                    setTab1Categories(next);
                    setTab1EventsPage(1);
                  }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {SENIORITY_OPTIONS.map((tier) => {
                  const active = tab1Seniority === tier;
                  return (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => {
                        setTab1Seniority(tier);
                        setTab1EventsPage(1);
                      }}
                      className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? "bg-slate-900 text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      {tier === "All" ? "All Seniority Levels" : tier}
                    </button>
                  );
                })}
              </div>

              {(tab1EventIds.length > 0 ||
                tab1Countries.length > 0 ||
                tab1Categories.length > 0 ||
                tab1Search.trim()) && (
                <button
                  type="button"
                  onClick={() => {
                    setTab1EventIds([]);
                    setTab1Countries([]);
                    setTab1Categories([]);
                    setTab1Seniority("All");
                    setTab1Search("");
                    setTab1EventsPage(1);
                  }}
                  className="text-[13px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                >
                  Reset All Filters
                </button>
              )}
            </div>
          </div>

          {/* All Imported Events Grouped With Their Verified Speakers */}
          {loadingSpeakers ? (
            <div className="rounded-xl border border-slate-200 bg-white px-6 py-16 text-center text-slate-500">
              <Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin" />
              Loading all imported events &amp; verified speakers...
            </div>
          ) : speakersData.eventGroups.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center space-y-2">
              <p className="text-[16px] font-semibold text-slate-900">
                No imported events match the current filter combination.
              </p>
              <p className="text-[14px] text-slate-600">
                Try clearing a filter or click Add Event Manually above to add a
                new event and crawl its speakers.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {speakersData.eventGroups.map((group) => (
                <div
                  key={group.eventId}
                  className="overflow-hidden rounded-xl border border-slate-200 bg-white"
                >
                  {/* Event Group Header */}
                  <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-[17px] font-extrabold text-slate-950 font-display">
                          {group.eventName}
                        </h2>
                        <span className="rounded-md bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 text-[12px] font-bold text-indigo-800">
                          {group.category}
                        </span>
                        <span className="rounded-md bg-white border border-slate-300 px-2.5 py-0.5 text-[12px] font-bold text-slate-800">
                          {group.country}
                        </span>
                        <span className="font-mono text-[13px] font-bold text-slate-700 tabular-nums">
                          · {group.totalEventSpeakers} verified speaker
                          {group.totalEventSpeakers === 1 ? "" : "s"}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[13px] text-slate-600">
                        <span>{group.eventDates}</span>
                        <span>·</span>
                        <a
                          href={group.eventWebsite}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline"
                        >
                          {cleanHostname(group.eventWebsite)}
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                        {group.speakersUrl && (
                          <>
                            <span>·</span>
                            <a
                              href={group.speakersUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline"
                            >
                              Direct Speakers Page
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingEvent({
                            id: group.eventId,
                            name: group.eventName,
                            website: group.eventWebsite,
                            speakersUrl: group.speakersUrl,
                            sponsorsUrl: group.sponsorsUrl,
                            country: group.country,
                            city: group.city,
                            category: group.category,
                            format: group.format,
                            dates: group.eventDates,
                            organizer: group.organizer,
                            brandFit: group.brandFit,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13px] font-semibold text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit Event
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenExtractForEvent(group.eventId)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[13px] font-bold text-slate-900 hover:bg-slate-900 hover:text-white hover:border-slate-900 transition-colors cursor-pointer"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Extract More Speakers
                      </button>

                      <button
                        type="button"
                        disabled={deletingRecordId === group.eventId}
                        onClick={() =>
                          void handleDeleteEventGroup(
                            group.eventId,
                            group.eventName
                          )
                        }
                        onMouseLeave={() => {
                          if (confirmDeleteEventId === group.eventId) {
                            setConfirmDeleteEventId(null);
                          }
                        }}
                        title="Delete event and its speakers/sponsors from workspace & Firebase"
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 text-[13px] font-semibold transition-colors cursor-pointer ${
                          confirmDeleteEventId === group.eventId
                            ? "border-rose-600 bg-rose-600 text-white"
                            : "border-rose-200 bg-white text-rose-700 hover:bg-rose-50"
                        }`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {confirmDeleteEventId === group.eventId
                          ? "Confirm Delete"
                          : "Delete"}
                      </button>
                    </div>
                  </div>

                  {/* Speakers Table OR Transparent Crawl Status */}
                  {group.speakers.length === 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-[14px] text-slate-600 bg-white">
                      <span>
                        {group.lastSpeakerCrawlStatus
                          ? group.lastSpeakerCrawlStatus
                          : job?.running
                            ? "Queued in automatic real-world speaker verification..."
                            : "Not yet scanned for verified speakers — auto-extraction will crawl its official website & live web citations."}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingEvent({
                            id: group.eventId,
                            name: group.eventName,
                            website: group.eventWebsite,
                            speakersUrl: group.speakersUrl,
                            sponsorsUrl: group.sponsorsUrl,
                            country: group.country,
                            city: group.city,
                            category: group.category,
                            format: group.format,
                            dates: group.eventDates,
                            organizer: group.organizer,
                            brandFit: group.brandFit,
                          })
                        }
                        className="text-[13px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                      >
                        Update Website / Speakers URL →
                      </button>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left">
                        <thead>
                          <tr className="border-b border-slate-200 bg-white text-[12px] font-bold uppercase tracking-wider text-slate-500">
                            <th className="px-4 py-3">
                              Speaker &amp; Seniority
                            </th>
                            <th className="px-4 py-3">
                              Job Title &amp; Company
                            </th>
                            <th className="px-4 py-3">
                              Role, Session &amp; Live Proof
                            </th>
                            <th className="px-4 py-3 text-right">
                              Front 2 TAL Action
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-[15px]">
                          {group.speakers.map((spk) => (
                            <tr
                              key={spk.id}
                              className="hover:bg-slate-50/80 transition-colors align-top"
                            >
                              <td className="px-4 py-3.5 whitespace-nowrap">
                                <p className="font-bold text-slate-950">
                                  {spk.speakerName}
                                </p>
                                <span
                                  className={`mt-1 inline-block rounded-md border px-2 py-0.5 text-[12px] font-bold ${seniorityBadgeStyle(
                                    spk.seniorityTier
                                  )}`}
                                >
                                  {spk.seniorityTier}
                                </span>
                              </td>

                              <td className="px-4 py-3.5 max-w-[300px]">
                                <p className="font-semibold text-slate-900 leading-snug">
                                  {spk.jobTitle}
                                </p>
                                <div className="mt-1 flex flex-wrap items-center gap-2 text-[14px]">
                                  <span className="font-semibold text-slate-700">
                                    {spk.company}
                                  </span>
                                  <a
                                    href={spk.companyWebsite}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[13px] font-medium text-indigo-700 hover:underline"
                                  >
                                    {cleanHostname(spk.companyWebsite)}
                                    <ExternalLink className="h-3 w-3 shrink-0" />
                                  </a>
                                </div>
                              </td>

                              <td className="px-4 py-3.5 max-w-[380px]">
                                <p className="text-[13px] font-bold text-slate-700">
                                  {spk.speakerRole}
                                </p>
                                <p className="mt-0.5 text-[14px] text-slate-800 leading-snug">
                                  {spk.sessionTopic}
                                </p>
                                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                                  <span
                                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-bold ${verificationBadgeStyle(
                                      spk.verificationMethod
                                    )}`}
                                  >
                                    <ShieldCheck className="h-3 w-3" />
                                    {spk.verificationMethod || spk.source}
                                  </span>
                                  {spk.sourceUrl && (
                                    <a
                                      href={spk.sourceUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-[12px] font-semibold text-indigo-700 hover:underline"
                                    >
                                      Verify Source (
                                      {cleanHostname(spk.sourceUrl)})
                                      <ExternalLink className="h-3 w-3" />
                                    </a>
                                  )}
                                </div>
                              </td>

                              <td className="px-4 py-3.5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  {promotedIds[spk.id] ? (
                                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-1.5 text-[13px] font-semibold text-emerald-800">
                                      <Check className="h-4 w-4" />
                                      In Front 2 TAL
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handlePromoteSpeakerToFront2(spk)
                                      }
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-semibold text-slate-800 hover:bg-emerald-700 hover:text-white hover:border-emerald-700 transition-colors cursor-pointer"
                                    >
                                      Add to Front 2 TAL
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={deletingRecordId === spk.id}
                                    onClick={() =>
                                      void handleDeleteSpeakerRow(spk)
                                    }
                                    title="Delete speaker from workspace & Firebase"
                                    className="rounded-lg border border-rose-200 bg-white p-2 text-rose-600 hover:bg-rose-50 hover:text-rose-800 disabled:opacity-50 cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Pagination Footer Tab 1 (Paginated across ALL Imported Events) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-[14px] text-slate-700">
            <div className="flex items-center gap-3">
              <span>
                Showing{" "}
                <strong className="font-mono text-slate-950 tabular-nums">
                  {speakersData.eventsTotal === 0
                    ? 0
                    : (speakersData.eventsPage - 1) * speakersData.eventsLimit +
                      1}
                  –
                  {Math.min(
                    speakersData.eventsPage * speakersData.eventsLimit,
                    speakersData.eventsTotal
                  )}
                </strong>{" "}
                of{" "}
                <strong className="font-mono text-slate-950 tabular-nums">
                  {speakersData.eventsTotal.toLocaleString()}
                </strong>{" "}
                imported events ({speakersData.total.toLocaleString()} verified
                speakers)
              </span>
              <select
                value={tab1EventsLimit}
                onChange={(e) => {
                  setTab1EventsLimit(Number(e.target.value));
                  setTab1EventsPage(1);
                }}
                aria-label="Imported events per page"
                className="rounded border border-slate-300 bg-white px-2 py-1 text-[13px] font-medium"
              >
                <option value={15}>15 events / page</option>
                <option value={30}>30 events / page</option>
                <option value={50}>50 events / page</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={speakersData.eventsPage <= 1}
                onClick={() => setTab1EventsPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
                Prev
              </button>
              <span className="font-mono text-[13px] font-semibold text-slate-800 tabular-nums">
                Page {speakersData.eventsPage} / {speakersData.eventsTotalPages}
              </span>
              <button
                type="button"
                disabled={
                  speakersData.eventsPage >= speakersData.eventsTotalPages
                }
                onClick={() =>
                  setTab1EventsPage((p) =>
                    Math.min(speakersData.eventsTotalPages, p + 1)
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: SPEAKERS SEPARATED ONLY BY COUNTRY & TECHNOLOGY CATEGORY ==================== */}
      {activeTab === "by-country-category" && (
        <div className="space-y-5">
          {/* Multi-Select Country & Tech Category Filters */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="relative md:col-span-4">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={tab2Search}
                  onChange={(e) => {
                    setTab2Search(e.target.value);
                    setTab2Page(1);
                  }}
                  placeholder="Search speakers, job titles, companies, topics..."
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-[14px] text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="md:col-span-3">
                <MultiSelectDropdown
                  label="Countries"
                  allLabel="All 8 Countries"
                  options={countries.map((c) => ({
                    value: c,
                    label: c,
                    count: overview?.countryCounts?.[c] ?? 0,
                  }))}
                  selected={tab2Countries}
                  onChange={(next) => {
                    setTab2Countries(next);
                    setTab2Page(1);
                  }}
                />
              </div>

              <div className="md:col-span-3">
                <MultiSelectDropdown
                  label="Tech Categories"
                  allLabel="All 7 Tech Categories"
                  options={categories.map((cat) => ({
                    value: cat,
                    label: cat,
                    count: getTab2CategoryCount(cat),
                  }))}
                  selected={tab2Categories}
                  onChange={(next) => {
                    setTab2Categories(next);
                    setTab2Page(1);
                  }}
                />
              </div>

              <div className="md:col-span-2">
                <select
                  value={tab2Seniority}
                  onChange={(e) => {
                    setTab2Seniority(e.target.value);
                    setTab2Page(1);
                  }}
                  aria-label="Filter by speaker seniority"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-[14px] font-medium text-slate-800"
                >
                  {SENIORITY_OPTIONS.map((tier) => (
                    <option key={tier} value={tier}>
                      {tier === "All" ? "All Seniority" : tier}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Quick Tech Category Matrix Cards (Toggle multi-selection cleanly) */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7 pt-1">
              {categories.map((cat) => {
                const active = tab2Categories.includes(cat);
                const count = getTab2CategoryCount(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setTab2Categories((prev) =>
                        prev.includes(cat)
                          ? prev.filter((item) => item !== cat)
                          : [...prev, cat]
                      );
                      setTab2Page(1);
                    }}
                    className={`rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                      active
                        ? "border-indigo-700 bg-indigo-50 text-indigo-950"
                        : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <p className="text-[12px] font-bold leading-snug line-clamp-2">
                      {cat}
                    </p>
                    <p className="mt-1 font-mono text-[14px] font-extrabold tabular-nums">
                      {count}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Country × Tech Category Grouped Speaker Tables (NO Event Grouping) */}
          {loadingSpeakers ? (
            <div className="rounded-xl border border-slate-200 bg-white px-6 py-16 text-center text-slate-500">
              <Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin" />
              Loading speakers by Country &amp; Technology Category...
            </div>
          ) : speakersData.countryCategoryGroups.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center space-y-2">
              <p className="text-[16px] font-semibold text-slate-900">
                No verified speakers extracted yet for this Country / Technology
                Category selection.
              </p>
              <p className="text-[14px] text-slate-600 max-w-xl mx-auto">
                {job?.running
                  ? "Automatic real-world verification is currently scanning imported events — verified speakers will populate here live as proof URLs are confirmed."
                  : "Run Multi-Event Sweep or switch to Tab 1 to inspect individual imported events and update their official /speakers URLs."}
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {speakersData.countryCategoryGroups.map((group) => (
                <div
                  key={group.key}
                  className="overflow-hidden rounded-xl border border-slate-200 bg-white"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="rounded-md bg-slate-900 px-2.5 py-1 text-[13px] font-bold text-white">
                        {group.country}
                      </span>
                      <span className="text-[16px] font-extrabold text-slate-950 font-display">
                        {group.category}
                      </span>
                    </div>
                    <span className="font-mono text-[13px] font-bold text-slate-700 tabular-nums">
                      {group.speakers.length} verified speaker
                      {group.speakers.length === 1 ? "" : "s"}
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left">
                      <thead>
                        <tr className="border-b border-slate-200 bg-white text-[12px] font-bold uppercase tracking-wider text-slate-500">
                          <th className="px-4 py-3">Speaker &amp; Seniority</th>
                          <th className="px-4 py-3">Job Title &amp; Company</th>
                          <th className="px-4 py-3">
                            Session Topic &amp; Live Proof
                          </th>
                          <th className="px-4 py-3 text-right">
                            Front 2 TAL Action
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-[15px]">
                        {group.speakers.map((spk) => (
                          <tr
                            key={spk.id}
                            className="hover:bg-slate-50/80 transition-colors align-top"
                          >
                            <td className="px-4 py-3.5 whitespace-nowrap">
                              <p className="font-bold text-slate-950">
                                {spk.speakerName}
                              </p>
                              <span
                                className={`mt-1 inline-block rounded-md border px-2 py-0.5 text-[12px] font-bold ${seniorityBadgeStyle(
                                  spk.seniorityTier
                                )}`}
                              >
                                {spk.seniorityTier}
                              </span>
                            </td>

                            <td className="px-4 py-3.5 max-w-[300px]">
                              <p className="font-semibold text-slate-900 leading-snug">
                                {spk.jobTitle}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[14px]">
                                <span className="font-semibold text-slate-700">
                                  {spk.company}
                                </span>
                                <a
                                  href={spk.companyWebsite}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[13px] font-medium text-indigo-700 hover:underline"
                                >
                                  {cleanHostname(spk.companyWebsite)}
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                </a>
                              </div>
                            </td>

                            <td className="px-4 py-3.5 max-w-[380px]">
                              <p className="text-[13px] font-bold text-slate-700">
                                {spk.speakerRole}
                              </p>
                              <p className="mt-0.5 text-[14px] text-slate-800 leading-snug">
                                {spk.sessionTopic}
                              </p>
                              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-bold ${verificationBadgeStyle(
                                    spk.verificationMethod
                                  )}`}
                                >
                                  <ShieldCheck className="h-3 w-3" />
                                  {spk.verificationMethod || spk.source}
                                </span>
                                {spk.sourceUrl && (
                                  <a
                                    href={spk.sourceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[12px] font-semibold text-indigo-700 hover:underline"
                                  >
                                    Verify Source (
                                    {cleanHostname(spk.sourceUrl)})
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                )}
                              </div>
                            </td>

                            <td className="px-4 py-3.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {promotedIds[spk.id] ? (
                                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-1.5 text-[13px] font-semibold text-emerald-800">
                                    <Check className="h-4 w-4" />
                                    In Front 2 TAL
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handlePromoteSpeakerToFront2(spk)
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-semibold text-slate-800 hover:bg-emerald-700 hover:text-white hover:border-emerald-700 transition-colors cursor-pointer"
                                  >
                                    Add to Front 2 TAL
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={deletingRecordId === spk.id}
                                  onClick={() =>
                                    void handleDeleteSpeakerRow(spk)
                                  }
                                  title="Delete speaker from workspace & Firebase"
                                  className="rounded-lg border border-rose-200 bg-white p-2 text-rose-600 hover:bg-rose-50 hover:text-rose-800 disabled:opacity-50 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Pagination Footer Tab 2 */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-[14px] text-slate-700">
            <div className="flex items-center gap-3">
              <span>
                Showing{" "}
                <strong className="font-mono text-slate-950 tabular-nums">
                  {speakersData.total === 0
                    ? 0
                    : (speakersData.page - 1) * speakersData.limit + 1}
                  –
                  {Math.min(
                    speakersData.page * speakersData.limit,
                    speakersData.total
                  )}
                </strong>{" "}
                of{" "}
                <strong className="font-mono text-slate-950 tabular-nums">
                  {speakersData.total.toLocaleString()}
                </strong>{" "}
                verified speakers
              </span>
              <select
                value={tab2Limit}
                onChange={(e) => {
                  setTab2Limit(Number(e.target.value));
                  setTab2Page(1);
                }}
                aria-label="Speakers per page"
                className="rounded border border-slate-300 bg-white px-2 py-1 text-[13px] font-medium"
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={speakersData.page <= 1}
                onClick={() => setTab2Page((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
                Prev
              </button>
              <span className="font-mono text-[13px] font-semibold text-slate-800 tabular-nums">
                Page {speakersData.page} / {speakersData.totalPages}
              </span>
              <button
                type="button"
                disabled={speakersData.page >= speakersData.totalPages}
                onClick={() =>
                  setTab2Page((p) => Math.min(speakersData.totalPages, p + 1))
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: EDIT ANY EXISTING EVENT ==================== */}
      <EditEventModal
        event={editingEvent}
        onClose={() => setEditingEvent(null)}
        countries={countries}
        categories={categories}
        defaultReExtractMode="speakers"
        onSaved={async (msg) => {
          setStatusNotice({ type: "success", text: msg });
          await Promise.all([fetchOverview(), fetchSpeakers()]);
        }}
        onError={(err) => setStatusNotice({ type: "error", text: err })}
      />

      {/* ==================== MODAL: EXTRACT MORE SPEAKERS FOR SPECIFIC EVENT ==================== */}
      {extractEventModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
              <div>
                <h2 className="text-lg font-extrabold text-slate-950 font-display">
                  Extract Verified Speakers From Imported Event
                </h2>
                <p className="text-[13px] text-slate-600 mt-0.5">
                  Crawls official /speakers &amp; /agenda pages + live Google
                  Search with mandatory source proof URLs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExtractEventModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleRunExtractForEvent} className="p-6 space-y-4">
              <div>
                <label className="block text-[13px] font-bold text-slate-700 mb-1">
                  Search &amp; Select Imported Event
                </label>
                <input
                  type="text"
                  value={extractEventSearch}
                  onChange={(e) => setExtractEventSearch(e.target.value)}
                  placeholder="Type event name, country, or category..."
                  className="mb-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px]"
                />
                <select
                  required
                  value={extractTargetEventId}
                  onChange={(e) => {
                    setExtractTargetEventId(e.target.value);
                    const matched = speakersData.eventsList.find(
                      (ev) => ev.id === e.target.value
                    );
                    setExtractSpeakerUrl(matched?.speakersUrl || "");
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px]"
                >
                  {filteredModalEvents.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.name} ({ev.country} · {ev.category}) —{" "}
                      {ev.speakerCount} verified
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[13px] font-bold text-slate-700 mb-1">
                  Exact Official Speakers / Agenda URL (Optional — Saved to Event)
                </label>
                <input
                  type="url"
                  value={extractSpeakerUrl}
                  onChange={(e) => setExtractSpeakerUrl(e.target.value)}
                  placeholder={
                    selectedExtractEvent
                      ? `${selectedExtractEvent.website}/speakers`
                      : "https://event-site.com/speakers"
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px]"
                />
              </div>

              <div>
                <label className="block text-[13px] font-bold text-slate-700 mb-1">
                  Extraction Depth Passes
                </label>
                <select
                  value={extractPasses}
                  onChange={(e) => setExtractPasses(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px]"
                >
                  <option value={1}>
                    1 Pass · Keynotes &amp; Primary Speakers (Fast)
                  </option>
                  <option value={2}>
                    2 Passes · Keynotes + Track Speakers &amp; Panelists
                  </option>
                  <option value={3}>
                    3 Passes · Deep Full-Agenda Verification
                  </option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setExtractEventModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[14px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={extractingEvent || !extractTargetEventId}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  {extractingEvent ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Live-Verifying Speakers...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      Extract Verified Speakers
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: MULTI-EVENT DEEP SPEAKER SWEEP ==================== */}
      {sweepModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
              <div>
                <h2 className="text-lg font-extrabold text-slate-950 font-display">
                  Multi-Event Verified Speaker Sweep
                </h2>
                <p className="text-[13px] text-slate-600 mt-0.5">
                  Crawls official speaker pages &amp; Google Search across
                  selected countries and tech categories.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSweepModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleLaunchSpeakerSweep} className="p-6 space-y-4">
              <div>
                <label className="block text-[13px] font-bold text-slate-700 mb-2">
                  Target Countries ({sweepCountries.length} selected)
                </label>
                <div className="flex flex-wrap gap-2">
                  {countries.map((c) => {
                    const active = sweepCountries.includes(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => toggleSweepCountry(c)}
                        className={`rounded-lg border px-3 py-1.5 text-[13px] font-semibold cursor-pointer ${
                          active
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

              <div>
                <label className="block text-[13px] font-bold text-slate-700 mb-1">
                  Technology Categories (Multi-Select · Leave empty for All)
                </label>
                <MultiSelectDropdown
                  label="Tech Categories"
                  allLabel="All 7 Tech Categories"
                  options={categories.map((cat) => ({
                    value: cat,
                    label: cat,
                  }))}
                  selected={sweepCategories}
                  onChange={setSweepCategories}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[13px] font-bold text-slate-700 mb-1">
                    Imported Events to Scan
                  </label>
                  <select
                    value={sweepMaxEvents}
                    onChange={(e) => setSweepMaxEvents(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px]"
                  >
                    <option value={10}>10 events</option>
                    <option value={25}>25 events</option>
                    <option value={60}>60 events</option>
                    <option value={overview?.totalImportedEvents || 200}>
                      All {overview?.totalImportedEvents || 200} imported events
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-[13px] font-bold text-slate-700 mb-1">
                    Passes per Event
                  </label>
                  <select
                    value={sweepPasses}
                    onChange={(e) => setSweepPasses(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px]"
                  >
                    <option value={1}>1 Pass (Fast)</option>
                    <option value={2}>2 Passes (Deep)</option>
                    <option value={3}>3 Passes (Maximum)</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setSweepModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[14px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={startingSweep}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  {startingSweep ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Radar className="h-4 w-4" />
                  )}
                  Start Verified Speaker Sweep
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: ADD SPEAKER / BULK CSV IMPORT ==================== */}
      {modalType && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
              <h2 className="text-lg font-extrabold text-slate-950 font-display">
                {modalType === "add"
                  ? "Add Verified Event Speaker"
                  : "Bulk CSV Import Speakers"}
              </h2>
              <button
                type="button"
                onClick={() => setModalType(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {modalType === "add" ? (
              <form onSubmit={handleAddSpeaker} className="p-6 space-y-3.5">
                <div>
                  <label className="block text-[13px] font-bold text-slate-700 mb-1">
                    Imported Event *
                  </label>
                  <select
                    required
                    value={newSpeakerForm.eventId}
                    onChange={(e) =>
                      setNewSpeakerForm((prev) => ({
                        ...prev,
                        eventId: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px]"
                  >
                    {speakersData.eventsList.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.name} ({ev.country} · {ev.category})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[13px] font-bold text-slate-700 mb-1">
                      Speaker Full Name *
                    </label>
                    <input
                      required
                      type="text"
                      value={newSpeakerForm.speakerName}
                      onChange={(e) =>
                        setNewSpeakerForm((prev) => ({
                          ...prev,
                          speakerName: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[13px] font-bold text-slate-700 mb-1">
                      Job Title *
                    </label>
                    <input
                      required
                      type="text"
                      value={newSpeakerForm.jobTitle}
                      onChange={(e) =>
                        setNewSpeakerForm((prev) => ({
                          ...prev,
                          jobTitle: e.target.value,
                        }))
                      }
                      placeholder="e.g. Chief Information Security Officer"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[13px] font-bold text-slate-700 mb-1">
                      Company / Organization *
                    </label>
                    <input
                      required
                      type="text"
                      value={newSpeakerForm.company}
                      onChange={(e) =>
                        setNewSpeakerForm((prev) => ({
                          ...prev,
                          company: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[13px] font-bold text-slate-700 mb-1">
                      Company Website
                    </label>
                    <input
                      type="url"
                      value={newSpeakerForm.companyWebsite}
                      onChange={(e) =>
                        setNewSpeakerForm((prev) => ({
                          ...prev,
                          companyWebsite: e.target.value,
                        }))
                      }
                      placeholder="https://company.com"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[13px] font-bold text-slate-700 mb-1">
                      Speaker Role
                    </label>
                    <input
                      type="text"
                      value={newSpeakerForm.speakerRole}
                      onChange={(e) =>
                        setNewSpeakerForm((prev) => ({
                          ...prev,
                          speakerRole: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[13px] font-bold text-slate-700 mb-1">
                      Source Proof URL (Optional)
                    </label>
                    <input
                      type="url"
                      value={newSpeakerForm.sourceUrl}
                      onChange={(e) =>
                        setNewSpeakerForm((prev) => ({
                          ...prev,
                          sourceUrl: e.target.value,
                        }))
                      }
                      placeholder="https://event-site.com/speakers"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[13px] font-bold text-slate-700 mb-1">
                    Session Topic
                  </label>
                  <input
                    type="text"
                    value={newSpeakerForm.sessionTopic}
                    onChange={(e) =>
                      setNewSpeakerForm((prev) => ({
                        ...prev,
                        sessionTopic: e.target.value,
                      }))
                    }
                    placeholder="Keynote or panel topic"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setModalType(null)}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[14px] font-semibold text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingModal}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    {submittingModal && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    Save Speaker
                  </button>
                </div>
              </form>
            ) : (
              <form
                onSubmit={handleBulkImportSpeakers}
                className="p-6 space-y-4"
              >
                <div className="space-y-2">
                  <p className="text-[13px] text-slate-600">
                    Upload a CSV/TSV file or paste directly from Excel / Google
                    Sheets. Flexible column names supported (e.g.{" "}
                    <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[12px]">
                      Event Name, Speaker Name, Job Title, Company, Website, Role, Session Topic, Source URL
                    </code>
                    ).
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-[13px] font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer">
                      <Upload className="h-4 w-4 text-slate-600" />
                      Choose CSV / TSV File
                      <input
                        type="file"
                        accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
                        className="hidden"
                        onChange={(ev) => {
                          const file = ev.target.files?.[0];
                          if (!file) return;
                          const reader = new FileReader();
                          reader.onload = () => {
                            setImportText(String(reader.result || ""));
                          };
                          reader.readAsText(file);
                          ev.target.value = "";
                        }}
                      />
                    </label>
                    <span className="text-[12px] text-slate-500">
                      Supports UTF-8 BOM, comma, tab, or semicolon delimiters
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-[13px] font-bold text-slate-700 mb-1">
                    Target Event (optional — used if your sheet has no Event Name column or as a fallback)
                  </label>
                  <select
                    value={importDefaultEventId}
                    onChange={(e) => setImportDefaultEventId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13px]"
                  >
                    <option value="">
                      Auto-match from &quot;Event Name&quot; column in sheet
                    </option>
                    {speakersData.eventsList.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.name} ({ev.country} · {ev.category})
                      </option>
                    ))}
                  </select>
                </div>

                <textarea
                  rows={7}
                  required
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder={"Event Name,Speaker Name,Job Title,Company,Company Website,Role,Session Topic,Source URL\nBengaluru Tech Summit,Jane Doe,CTO,Acme Cloud,https://acme.com,Keynote Speaker,Enterprise AI at Scale,https://bengalurutechsummit.com/speakers"}
                  className="w-full rounded-lg border border-slate-300 p-3 font-mono text-[12.5px]"
                />

                {importText.trim().length > 0 && (() => {
                  const preview = parseSimpleCsv(importText);
                  const cols =
                    preview.length > 0 ? Object.keys(preview[0]) : [];
                  return (
                    <div
                      className={`rounded-lg border px-3 py-2 text-[12.5px] ${
                        preview.length > 0
                          ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                          : "border-amber-200 bg-amber-50 text-amber-900"
                      }`}
                    >
                      {preview.length > 0 ? (
                        <span>
                          Detected{" "}
                          <strong className="font-mono">
                            {preview.length}
                          </strong>{" "}
                          row(s) · Columns:{" "}
                          <span className="font-mono">
                            {cols.slice(0, 8).join(", ")}
                            {cols.length > 8 ? ` (+${cols.length - 8} more)` : ""}
                          </span>
                        </span>
                      ) : (
                        <span>
                          Could not parse rows yet — include a header row plus
                          at least one data row.
                        </span>
                      )}
                    </div>
                  );
                })()}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setModalType(null)}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[14px] font-semibold text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingModal}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    {submittingModal && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    Import Speakers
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
