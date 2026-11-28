import React, { useState, useEffect, useRef, useMemo } from "react";
import * as XLSX from "xlsx";
import {
  Link2,
  Loader2,
  X,
  Sparkles,
  ScanEye,
  CheckCircle2,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Building2,
  Mic,
  FileSpreadsheet,
  Upload,
  Download,
  Square,
  AlertCircle,
  Table2,
  Check,
  ClipboardPaste,
  ShieldCheck,
  Search,
} from "lucide-react";
import { postJson } from "../lib/api";

interface PasteEventLinkPanelProps {
  open: boolean;
  onClose: () => void;
  countries: string[];
  categories: string[];
  defaultScope?: "both" | "sponsors" | "speakers";
  onSuccess: (summaryText: string) => Promise<void> | void;
  onError: (errorText: string) => void;
}

interface UrlExtractionResponse {
  event: {
    id: string;
    name: string;
    country: string;
    city: string;
    category: string;
    dates: string;
    organizer: string;
    website: string;
  };
  eventStatus: "created" | "updated";
  pagesCrawled: number;
  imagesAnalyzed: number;
  sponsorsAdded: number;
  sponsorsFromImages: number;
  totalEventSponsors: number;
  speakersAdded: number;
  speakersFromImages: number;
  totalEventSpeakers: number;
  discoveredSponsorsUrl: string | null;
  discoveredSpeakersUrl: string | null;
  sampleSponsors: Array<{ companyName: string; role: string; source: string }>;
  sampleSpeakers: Array<{
    speakerName: string;
    jobTitle: string;
    company: string;
    source: string;
  }>;
}

interface BatchLinkRowResult {
  inputUrl: string;
  status: "pending" | "running" | "done" | "error";
  eventName?: string;
  country?: string;
  eventStatus?: "created" | "updated";
  pagesCrawled?: number;
  imagesAnalyzed?: number;
  sponsorsAdded?: number;
  sponsorsFromImages?: number;
  speakersAdded?: number;
  speakersFromImages?: number;
  error?: string;
}

interface EventIndexOption {
  id: string;
  name: string;
  country: string;
  category: string;
  website: string;
  sponsorCount: number;
}

interface ReorganizeResponse {
  event: {
    id: string;
    name: string;
    country: string;
    category: string;
    website: string;
  };
  headers: string[];
  columnMapping: {
    companyNameCol: string;
    websiteCol: string;
    roleCol: string;
    boothCol: string;
    notesCol: string;
    mappedBy: "Header Matcher" | "AI Schema Reorganizer";
    explanation: string;
  };
  previewOnly: boolean;
  stats: {
    totalInputRows: number;
    uniqueInSheet: number;
    newRowsReady: number;
    importedCount: number;
    alreadyInDbCount: number;
    skippedCount: number;
    paidTechVendorCount: number;
    nonTechOrPartnerCount: number;
    totalEventSponsors: number;
  };
  previewRows: Array<{
    companyName: string;
    companyWebsite: string;
    role: string;
    boothInfo: string;
    isTechSolutionVendor: boolean;
    isPaidSponsor: boolean;
    relevanceTier: string;
    status: "new" | "duplicate";
  }>;
  cleanCsv: string;
  skipReasons: string[];
}

interface PastedContentExtractionResponse {
  event: {
    id: string;
    name: string;
    country: string;
    category: string;
    website: string;
  };
  eventStatus: "created" | "updated";
  sponsorsAdded: number;
  totalEventSponsors: number;
  speakersAdded: number;
  totalEventSpeakers: number;
  sampleSponsors: Array<{ companyName: string; role: string; source: string }>;
  sampleSpeakers: Array<{
    speakerName: string;
    jobTitle: string;
    company: string;
    source: string;
  }>;
}

type PanelMode = "links" | "paste-content" | "sheet";

function parseMultipleEventUrls(raw: string): string[] {
  const tokens = raw
    .split(/[\r\n,;\t]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const unique: string[] = [];
  const seen = new Set<string>();

  for (const token of tokens) {
    // Allow pasting lines that include a label + URL (e.g. "GITEX - https://www.gitex.com")
    const urlMatch = token.match(/https?:\/\/[^\s"'<>]+/i);
    let candidate = urlMatch ? urlMatch[0] : token;
    if (!/^https?:\/\//i.test(candidate)) {
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(candidate)) {
        candidate = `https://${candidate}`;
      } else {
        continue;
      }
    }
    try {
      const u = new URL(candidate);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      if (!u.hostname.includes(".")) continue;
      const clean = u.href.replace(/\/+$/, "");
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(clean);
      }
    } catch {
      // skip invalid tokens
    }
  }
  return unique;
}

function worksheetToRows(sheet: XLSX.WorkSheet): {
  headers: string[];
  rows: Array<Record<string, string>>;
} {
  const rawObjects = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: "",
    raw: false,
  });
  const rows: Array<Record<string, string>> = rawObjects
    .map((r) => {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(r)) {
        const cleanKey = String(k).replace(/^\uFEFF/, "").trim();
        if (!cleanKey) continue;
        out[cleanKey] = String(v ?? "").trim();
      }
      return out;
    })
    .filter((r) => Object.values(r).some((v) => v.length > 0));
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  return { headers, rows };
}

export const PasteEventLinkPanel: React.FC<PasteEventLinkPanelProps> = ({
  open,
  onClose,
  countries,
  categories,
  defaultScope = "both",
  onSuccess,
  onError,
}) => {
  const [panelMode, setPanelMode] = useState<PanelMode>("links");

  // ---------- MODE 1: SINGLE OR MULTIPLE EVENT LINKS ----------
  const [urlsText, setUrlsText] = useState("");
  const [sponsorsUrl, setSponsorsUrl] = useState("");
  const [speakersUrl, setSpeakersUrl] = useState("");
  const [extractScope, setExtractScope] = useState<
    "both" | "sponsors" | "speakers"
  >(defaultScope);
  const [includeImageOcr, setIncludeImageOcr] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [countryOverride, setCountryOverride] = useState("");
  const [categoryOverride, setCategoryOverride] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [lastSingleResult, setLastSingleResult] =
    useState<UrlExtractionResponse | null>(null);
  const [batchRows, setBatchRows] = useState<BatchLinkRowResult[]>([]);
  const [batchActiveIndex, setBatchActiveIndex] = useState<number>(0);
  const stopBatchRef = useRef(false);

  const detectedUrls = useMemo(
    () => parseMultipleEventUrls(urlsText),
    [urlsText]
  );

  // ---------- MODE 2: REORGANIZE SPONSOR / EXHIBITOR SHEET ----------
  const [eventsIndex, setEventsIndex] = useState<EventIndexOption[]>([]);
  const [loadingEventsIndex, setLoadingEventsIndex] = useState(false);
  const [eventSearch, setEventSearch] = useState("");
  const [targetEventMode, setTargetEventMode] = useState<"existing" | "newUrl">(
    "existing"
  );
  const [selectedEventId, setSelectedEventId] = useState("");
  const [newEventUrlForSheet, setNewEventUrlForSheet] = useState("");
  const [defaultRole, setDefaultRole] = useState("Exhibitor");

  const [googleSheetUrl, setGoogleSheetUrl] = useState("");
  const [loadingGoogleSheet, setLoadingGoogleSheet] = useState(false);
  const [pasteSheetText, setPasteSheetText] = useState("");
  const [showPasteRaw, setShowPasteRaw] = useState(false);

  const [workbookRef, setWorkbookRef] = useState<XLSX.WorkBook | null>(null);
  const [workbookSheets, setWorkbookSheets] = useState<string[]>([]);
  const [activeWorkbookSheet, setActiveWorkbookSheet] = useState("");

  const [loadedSourceLabel, setLoadedSourceLabel] = useState("");
  const [loadedHeaders, setLoadedHeaders] = useState<string[]>([]);
  const [loadedRows, setLoadedRows] = useState<Array<Record<string, string>>>(
    []
  );
  const [colOverrides, setColOverrides] = useState<{
    companyNameCol?: string;
    websiteCol?: string;
    roleCol?: string;
    boothCol?: string;
  }>({});

  const [reorganizing, setReorganizing] = useState(false);
  const [reorgResult, setReorgResult] = useState<ReorganizeResponse | null>(
    null
  );
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [lastUrlError, setLastUrlError] = useState<string | null>(null);

  // ---------- MODE 3: CLOUDFLARE-PROOF 100% VERBATIM PASTE PAGE TEXT / HTML ----------
  const [pasteTargetMode, setPasteTargetMode] = useState<"new" | "existing">(
    "new"
  );
  const [pasteEventId, setPasteEventId] = useState("");
  const [pasteEventNameOrUrl, setPasteEventNameOrUrl] = useState("");
  const [pasteEventDropdownOpen, setPasteEventDropdownOpen] = useState(false);
  const [pasteEventDropdownSearch, setPasteEventDropdownSearch] = useState("");
  const pasteEventDropdownRef = useRef<HTMLDivElement | null>(null);
  const [pasteCountry, setPasteCountry] = useState("India");
  const [pasteCategory, setPasteCategory] = useState("Cybersecurity");
  const [pasteContentKind, setPasteContentKind] = useState<
    "sponsors" | "speakers" | "both"
  >(defaultScope);
  const [pasteRawContent, setPasteRawContent] = useState("");
  const [pasteExtracting, setPasteExtracting] = useState(false);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [pasteResult, setPasteResult] =
    useState<PastedContentExtractionResponse | null>(null);

  // Close the Paste Mode existing-event dropdown when clicking outside
  useEffect(() => {
    if (!pasteEventDropdownOpen) return;
    const handleClickOutside = (ev: MouseEvent) => {
      if (
        pasteEventDropdownRef.current &&
        !pasteEventDropdownRef.current.contains(ev.target as Node)
      ) {
        setPasteEventDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [pasteEventDropdownOpen]);

  const filteredPasteEvents = useMemo(() => {
    const q = pasteEventDropdownSearch.trim().toLowerCase();
    if (!q) return eventsIndex;
    return eventsIndex.filter(
      (ev) =>
        ev.name.toLowerCase().includes(q) ||
        ev.country.toLowerCase().includes(q) ||
        ev.category.toLowerCase().includes(q)
    );
  }, [eventsIndex, pasteEventDropdownSearch]);

  const selectedPasteEventOption = useMemo(
    () => eventsIndex.find((ev) => ev.id === pasteEventId) || null,
    [eventsIndex, pasteEventId]
  );

  // Load events index when panel opens (especially for Mode 2 Target Event dropdown)
  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoadingEventsIndex(true);
    fetch("/api/events-intel/events-index")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { events?: EventIndexOption[] } | null) => {
        if (!active || !data?.events) return;
        setEventsIndex(data.events);
        setSelectedEventId((prev) => prev || data.events?.[0]?.id || "");
      })
      .catch(() => {
        // non-fatal
      })
      .finally(() => {
        if (active) setLoadingEventsIndex(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const filteredEventsIndex = useMemo(() => {
    const q = eventSearch.trim().toLowerCase();
    if (!q) return eventsIndex;
    return eventsIndex.filter(
      (ev) =>
        ev.name.toLowerCase().includes(q) ||
        ev.country.toLowerCase().includes(q) ||
        ev.category.toLowerCase().includes(q)
    );
  }, [eventsIndex, eventSearch]);

  if (!open) return null;

  // ---------- MODE 1 HANDLER: SINGLE OR MULTI-LINK EXTRACTION ----------
  const handleExtractLinks = async (e: React.FormEvent) => {
    e.preventDefault();
    const urls = detectedUrls;
    if (urls.length === 0) {
      onError(
        "Please paste at least one valid public event website URL (e.g. https://www.event-website.com)."
      );
      return;
    }

    setExtracting(true);
    setLastSingleResult(null);
    setLastUrlError(null);
    stopBatchRef.current = false;

    // Single URL flow (with rich detailed card)
    if (urls.length === 1) {
      setBatchRows([]);
      try {
        const data = await postJson<UrlExtractionResponse>(
          "/api/events-intel/extract-from-url",
          {
            url: urls[0],
            sponsorsUrl: sponsorsUrl.trim() || undefined,
            speakersUrl: speakersUrl.trim() || undefined,
            extractScope,
            includeImageOcr,
            countryOverride: countryOverride || undefined,
            categoryOverride: categoryOverride || undefined,
          }
        );
        setLastSingleResult(data);

        const parts: string[] = [];
        if (extractScope === "both" || extractScope === "sponsors") {
          parts.push(
            `${data.sponsorsAdded} new verified sponsor(s)${
              data.sponsorsFromImages > 0
                ? ` (${data.sponsorsFromImages} from logo images)`
                : ""
            }`
          );
        }
        if (extractScope === "both" || extractScope === "speakers") {
          parts.push(
            `${data.speakersAdded} new verified speaker(s)${
              data.speakersFromImages > 0
                ? ` (${data.speakersFromImages} from speaker images)`
                : ""
            }`
          );
        }

        const summary = `${
          data.eventStatus === "created" ? "Added" : "Updated"
        } "${data.event.name}" (${data.event.country}) across both dashboards · Crawled ${
          data.pagesCrawled
        } page(s) & scanned ${data.imagesAnalyzed} image(s) · Extracted ${parts.join(
          " & "
        )}.`;
        await onSuccess(summary);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Could not extract verified details from this event link.";
        setLastUrlError(msg);
        onError(msg);
      } finally {
        setExtracting(false);
      }
      return;
    }

    // Multiple URLs batch flow
    const initialRows: BatchLinkRowResult[] = urls.map((u) => ({
      inputUrl: u,
      status: "pending",
    }));
    setBatchRows(initialRows);

    let succeeded = 0;
    let failed = 0;
    let totalSponsorsAdded = 0;
    let totalSpeakersAdded = 0;
    let totalPages = 0;
    let totalImages = 0;

    for (let i = 0; i < urls.length; i++) {
      if (stopBatchRef.current) break;
      setBatchActiveIndex(i);
      setBatchRows((prev) =>
        prev.map((r, idx) => (idx === i ? { ...r, status: "running" } : r))
      );

      try {
        const data = await postJson<UrlExtractionResponse>(
          "/api/events-intel/extract-from-url",
          {
            url: urls[i],
            extractScope,
            includeImageOcr,
            countryOverride: countryOverride || undefined,
            categoryOverride: categoryOverride || undefined,
          }
        );
        succeeded++;
        totalSponsorsAdded += data.sponsorsAdded;
        totalSpeakersAdded += data.speakersAdded;
        totalPages += data.pagesCrawled;
        totalImages += data.imagesAnalyzed;

        setBatchRows((prev) =>
          prev.map((r, idx) =>
            idx === i
              ? {
                  ...r,
                  status: "done",
                  eventName: data.event.name,
                  country: data.event.country,
                  eventStatus: data.eventStatus,
                  pagesCrawled: data.pagesCrawled,
                  imagesAnalyzed: data.imagesAnalyzed,
                  sponsorsAdded: data.sponsorsAdded,
                  sponsorsFromImages: data.sponsorsFromImages,
                  speakersAdded: data.speakersAdded,
                  speakersFromImages: data.speakersFromImages,
                }
              : r
          )
        );
      } catch (err) {
        failed++;
        setBatchRows((prev) =>
          prev.map((r, idx) =>
            idx === i
              ? {
                  ...r,
                  status: "error",
                  error:
                    err instanceof Error
                      ? err.message
                      : "Extraction failed for this URL.",
                }
              : r
          )
        );
      }
    }

    setExtracting(false);
    const stoppedNote = stopBatchRef.current ? " (stopped early)" : "";
    await onSuccess(
      `Batch URL extraction finished${stoppedNote}: ${succeeded}/${urls.length} event link(s) processed${
        failed > 0 ? ` (${failed} failed)` : ""
      } · Crawled ${totalPages} pages & scanned ${totalImages} images · Added +${totalSponsorsAdded} verified sponsors & +${totalSpeakersAdded} verified speakers.`
    );
  };

  // ---------- MODE 2 HANDLERS: CSV / EXCEL / GOOGLE SHEET REORGANIZER ----------
  const handleFileUpload = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    setSheetError(null);
    setReorgResult(null);
    setColOverrides({});

    const lower = file.name.toLowerCase();
    const isExcel = lower.endsWith(".xlsx") || lower.endsWith(".xls");

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const wb = isExcel
          ? XLSX.read(new Uint8Array(reader.result as ArrayBuffer), {
              type: "array",
              raw: false,
            })
          : XLSX.read(String(reader.result || "").replace(/^\uFEFF/, ""), {
              type: "string",
              raw: false,
            });
        const names = wb.SheetNames || [];
        if (names.length === 0) {
          setSheetError("Uploaded file contains no readable sheets.");
          return;
        }
        const firstName = names[0];
        const parsed = worksheetToRows(wb.Sheets[firstName]);
        if (parsed.rows.length === 0) {
          setSheetError(
            "No data rows found in the uploaded file. Ensure row 1 has column headers."
          );
          return;
        }
        setWorkbookRef(wb);
        setWorkbookSheets(names);
        setActiveWorkbookSheet(firstName);
        setLoadedHeaders(parsed.headers);
        setLoadedRows(parsed.rows);
        setLoadedSourceLabel(
          isExcel ? `Excel (${file.name})` : `CSV (${file.name})`
        );
      } catch (err) {
        setSheetError(
          err instanceof Error
            ? `Could not parse file: ${err.message}`
            : "Could not parse uploaded CSV/Excel file."
        );
      }
    };
    if (isExcel) {
      reader.readAsArrayBuffer(file);
    } else {
      reader.readAsText(file);
    }
    ev.target.value = "";
  };

  const handleSelectWorkbookSheet = (sheetName: string) => {
    if (!workbookRef || !workbookRef.Sheets[sheetName]) return;
    setActiveWorkbookSheet(sheetName);
    setReorgResult(null);
    setColOverrides({});
    setSheetError(null);
    const parsed = worksheetToRows(workbookRef.Sheets[sheetName]);
    setLoadedHeaders(parsed.headers);
    setLoadedRows(parsed.rows);
  };

  const handleLoadGoogleSheet = async () => {
    const trimmed = googleSheetUrl.trim();
    if (!trimmed) return;
    setLoadingGoogleSheet(true);
    setSheetError(null);
    setReorgResult(null);
    setColOverrides({});
    try {
      const res = await postJson<{
        headers: string[];
        rows: Array<Record<string, string>>;
        totalRows: number;
      }>("/api/events-intel/fetch-google-sheet", {
        googleSheetUrl: trimmed,
      });
      setWorkbookRef(null);
      setWorkbookSheets([]);
      setActiveWorkbookSheet("");
      setLoadedHeaders(res.headers);
      setLoadedRows(res.rows);
      setLoadedSourceLabel("Google Sheet");
    } catch (err) {
      setSheetError(
        err instanceof Error ? err.message : "Could not load Google Sheet."
      );
    } finally {
      setLoadingGoogleSheet(false);
    }
  };

  const handleApplyPastedSheetText = () => {
    const raw = pasteSheetText.replace(/^\uFEFF/, "").trim();
    if (!raw) return;
    setSheetError(null);
    setReorgResult(null);
    setColOverrides({});
    try {
      const wb = XLSX.read(raw, { type: "string", raw: false });
      const firstName = wb.SheetNames[0];
      const parsed = worksheetToRows(wb.Sheets[firstName]);
      if (parsed.rows.length === 0) {
        setSheetError(
          "Could not parse pasted text — include a header row plus at least one exhibitor row."
        );
        return;
      }
      setWorkbookRef(null);
      setWorkbookSheets([]);
      setLoadedHeaders(parsed.headers);
      setLoadedRows(parsed.rows);
      setLoadedSourceLabel("Pasted Spreadsheet");
      setShowPasteRaw(false);
    } catch (err) {
      setSheetError(
        err instanceof Error ? err.message : "Could not parse pasted data."
      );
    }
  };

  const runReorganize = async (
    previewOnly: boolean,
    overrideMap?: typeof colOverrides
  ) => {
    if (loadedRows.length === 0) {
      setSheetError(
        "Upload a CSV/Excel file, load a Google Sheet link, or paste rows first."
      );
      return;
    }
    if (targetEventMode === "existing" && !selectedEventId) {
      setSheetError("Please select a target event first.");
      return;
    }
    if (targetEventMode === "newUrl" && !newEventUrlForSheet.trim()) {
      setSheetError("Please paste the event website URL first.");
      return;
    }

    setReorganizing(true);
    setSheetError(null);
    try {
      const res = await postJson<ReorganizeResponse>(
        "/api/events-intel/reorganize-sponsor-sheet",
        {
          eventId: targetEventMode === "existing" ? selectedEventId : undefined,
          newEventUrl:
            targetEventMode === "newUrl"
              ? newEventUrlForSheet.trim()
              : undefined,
          rows: loadedRows,
          headers: loadedHeaders,
          defaultRole,
          previewOnly,
          sourceLabel: loadedSourceLabel || "Uploaded Exhibitor Sheet",
          columnOverrides: overrideMap ?? colOverrides,
        }
      );
      setReorgResult(res);
      setColOverrides({
        companyNameCol: res.columnMapping.companyNameCol,
        websiteCol: res.columnMapping.websiteCol,
        roleCol: res.columnMapping.roleCol,
        boothCol: res.columnMapping.boothCol,
      });

      if (!previewOnly) {
        const msg =
          res.stats.importedCount > 0
            ? `Reorganized & saved ${res.stats.importedCount.toLocaleString()} direct sponsor/exhibitor(s) for "${res.event.name}" (${res.stats.paidTechVendorCount.toLocaleString()} paid tech vendors · ${res.stats.alreadyInDbCount.toLocaleString()} already stored).`
            : `Reorganized ${res.stats.uniqueInSheet.toLocaleString()} row(s) for "${res.event.name}" — all matching brands (${res.stats.alreadyInDbCount.toLocaleString()}) were already stored in the database.`;
        await onSuccess(msg);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Could not reorganize sponsor/exhibitor sheet.";
      setSheetError(msg);
      onError(msg);
    } finally {
      setReorganizing(false);
    }
  };

  // ---------- MODE 3 HANDLER: CLOUDFLARE-PROOF 100% VERBATIM PASTE ----------
  const handleSwitchToVerbatimPaste = (prefillUrl?: string) => {
    if (prefillUrl) {
      setPasteEventNameOrUrl(prefillUrl);
      if (/speaker/i.test(prefillUrl)) {
        setPasteContentKind("speakers");
      } else if (/sponsor|exhibitor/i.test(prefillUrl)) {
        setPasteContentKind("sponsors");
      }
    }
    setPanelMode("paste-content");
  };

  const handleExtractPastedContent = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasteError(null);
    setPasteResult(null);

    if (pasteTargetMode === "existing" && !pasteEventId) {
      setPasteError("Please select the target event.");
      return;
    }
    if (pasteTargetMode === "new" && !pasteEventNameOrUrl.trim()) {
      setPasteError(
        "Please enter either an Event Name (e.g. Black Hat India 2026) or Official Page URL."
      );
      return;
    }
    if (pasteRawContent.trim().length < 25) {
      setPasteError(
        "Please paste the copied text or HTML from the official event page (Ctrl+A, Ctrl+C in your browser)."
      );
      return;
    }

    setPasteExtracting(true);
    try {
      const res = await postJson<PastedContentExtractionResponse>(
        "/api/events-intel/extract-from-pasted-content",
        {
          eventId: pasteTargetMode === "existing" ? pasteEventId : undefined,
          eventNameOrUrl:
            pasteTargetMode === "new" ? pasteEventNameOrUrl.trim() : undefined,
          country: pasteCountry,
          category: pasteCategory,
          contentKind: pasteContentKind,
          rawContent: pasteRawContent,
        }
      );
      setPasteResult(res);
      const parts: string[] = [];
      if (pasteContentKind === "sponsors" || pasteContentKind === "both") {
        parts.push(`+${res.sponsorsAdded} verbatim sponsor(s)`);
      }
      if (pasteContentKind === "speakers" || pasteContentKind === "both") {
        parts.push(`+${res.speakersAdded} verbatim speaker(s)`);
      }
      await onSuccess(
        `Verbatim extraction saved for "${res.event.name}" (${res.event.country}): ${parts.join(
          " & "
        )} — 100% verified from your pasted official page.`
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Could not extract verbatim records from pasted content.";
      setPasteError(msg);
      onError(msg);
    } finally {
      setPasteExtracting(false);
    }
  };

  const handleDownloadCleanCsv = () => {
    if (!reorgResult?.cleanCsv) return;
    const blob = new Blob([`\uFEFF${reorgResult.cleanCsv}`], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeEventSlug = reorgResult.event.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48);
    a.href = url;
    a.download = `${safeEventSlug || "event"}-reorganized-sponsors.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-xl border border-emerald-200 bg-white shadow-sm overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-emerald-100 bg-emerald-50/75 px-5 py-3.5">
        <div>
          <h3 className="text-[16px] font-extrabold text-slate-950 font-display flex items-center gap-2">
            <Link2 className="h-4 w-4 text-emerald-700" />
            Paste Event Website Link · Live Verified Extraction (HTML + Image OCR)
          </h3>
          <p className="text-[13px] text-slate-600 mt-0.5">
            Paste one or multiple event links in one go to extract verified
            details (including images via OCR), or upload a CSV / Excel / Google
            Sheet to reorganize large sponsor &amp; exhibitor lists for any
            event.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-slate-500 hover:bg-white hover:text-slate-900 cursor-pointer"
          aria-label="Close paste event link panel"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Mode Switcher Tabs inside Expandable Panel */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-5 py-2.5">
        <button
          type="button"
          onClick={() => setPanelMode("links")}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-[13.5px] font-bold transition-colors cursor-pointer ${
            panelMode === "links"
              ? "bg-emerald-700 text-white shadow-xs"
              : "bg-white border border-slate-300 text-slate-700 hover:bg-slate-100"
          }`}
        >
          <Link2 className="h-4 w-4" />
          Paste Single or Multiple Event Links
        </button>

        <button
          type="button"
          onClick={() => setPanelMode("paste-content")}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-[13.5px] font-bold transition-colors cursor-pointer ${
            panelMode === "paste-content"
              ? "bg-slate-900 text-white shadow-xs"
              : "bg-white border border-slate-300 text-slate-700 hover:bg-slate-100"
          }`}
        >
          <ClipboardPaste className="h-4 w-4" />
          Paste Page Text / HTML (Cloudflare-Proof · 100% Verbatim)
        </button>

        <button
          type="button"
          onClick={() => setPanelMode("sheet")}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-[13.5px] font-bold transition-colors cursor-pointer ${
            panelMode === "sheet"
              ? "bg-indigo-700 text-white shadow-xs"
              : "bg-white border border-slate-300 text-slate-700 hover:bg-slate-100"
          }`}
        >
          <FileSpreadsheet className="h-4 w-4" />
          Reorganize Direct Sponsors / Exhibitors (CSV · Excel · Google Sheet)
        </button>
      </div>

      {/* ==================== MODE 1: PASTE SINGLE OR MULTIPLE EVENT LINKS ==================== */}
      {panelMode === "links" && (
        <form onSubmit={handleExtractLinks} className="p-5 space-y-4">
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[13px] font-bold text-slate-700">
                  Official Event Website Link(s) * — Paste 1 link or multiple
                  links (one per line)
                </label>
                {detectedUrls.length > 0 && (
                  <span className="font-mono text-[12px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2 py-0.5">
                    {detectedUrls.length} valid URL
                    {detectedUrls.length === 1 ? "" : "s"} detected
                  </span>
                )}
              </div>
              <textarea
                required
                rows={detectedUrls.length > 1 ? 4 : 3}
                value={urlsText}
                onChange={(e) => setUrlsText(e.target.value)}
                placeholder={
                  "Paste one event URL or multiple event URLs (one per line or comma-separated):\nhttps://www.bengalurutechsummit.com\nhttps://www.gitex.com\nhttps://www.fintechfestival.sg"
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none"
              />
            </div>

            <div className="lg:col-span-4 flex flex-col justify-between gap-3">
              <div>
                <label className="block text-[13px] font-bold text-slate-700 mb-1">
                  Extract Into Dashboards
                </label>
                <select
                  value={extractScope}
                  onChange={(e) =>
                    setExtractScope(
                      e.target.value as "both" | "sponsors" | "speakers"
                    )
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-[14px] font-medium text-slate-900"
                >
                  <option value="both">
                    Event + Sponsors + Speakers (Both)
                  </option>
                  <option value="sponsors">
                    Event + Sponsors &amp; Exhibitors Only
                  </option>
                  <option value="speakers">Event + Speakers Only</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={extracting || detectedUrls.length === 0}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-[14px] font-bold text-white hover:bg-emerald-800 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {extracting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {detectedUrls.length > 1
                        ? `Processing ${batchActiveIndex + 1}/${detectedUrls.length}...`
                        : "Crawling & Reading Images..."}
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      {detectedUrls.length > 1
                        ? `Extract All ${detectedUrls.length} Event Links`
                        : "Extract Verified Details"}
                    </>
                  )}
                </button>

                {extracting && detectedUrls.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      stopBatchRef.current = true;
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-2.5 text-[13px] font-bold text-rose-700 hover:bg-rose-50 cursor-pointer"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    Stop
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2.5 text-[13.5px] font-semibold text-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeImageOcr}
                onChange={(e) => setIncludeImageOcr(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
              />
              <ScanEye className="h-4 w-4 text-emerald-700" />
              <span>
                Read speaker names &amp; sponsor logos inside images (Visual
                OCR)
              </span>
            </label>

            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="inline-flex items-center gap-1 text-[13px] font-semibold text-slate-600 hover:text-slate-950 cursor-pointer"
            >
              {showAdvanced ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
              Optional direct /sponsors or /speakers URLs &amp; overrides
            </button>
          </div>

          {showAdvanced && (
            <div className="grid grid-cols-1 gap-3.5 rounded-lg border border-slate-200 bg-slate-50/70 p-4 md:grid-cols-2">
              {detectedUrls.length <= 1 && (
                <>
                  <div>
                    <label className="block text-[12.5px] font-bold text-slate-700 mb-1">
                      Direct Sponsors / Exhibitors Page URL (Optional)
                    </label>
                    <input
                      type="url"
                      value={sponsorsUrl}
                      onChange={(e) => setSponsorsUrl(e.target.value)}
                      placeholder="https://event-site.com/sponsors"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px]"
                    />
                  </div>

                  <div>
                    <label className="block text-[12.5px] font-bold text-slate-700 mb-1">
                      Direct Speakers / Agenda Page URL (Optional)
                    </label>
                    <input
                      type="url"
                      value={speakersUrl}
                      onChange={(e) => setSpeakersUrl(e.target.value)}
                      placeholder="https://event-site.com/speakers"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px]"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-[12.5px] font-bold text-slate-700 mb-1">
                  Country Override (Optional — auto-detected per site)
                </label>
                <select
                  value={countryOverride}
                  onChange={(e) => setCountryOverride(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px]"
                >
                  <option value="">Auto-detect from website</option>
                  {countries.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[12.5px] font-bold text-slate-700 mb-1">
                  Tech Category Override (Optional — auto-detected per site)
                </label>
                <select
                  value={categoryOverride}
                  onChange={(e) => setCategoryOverride(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px]"
                >
                  <option value="">Auto-detect from website</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Single-Link Running Banner */}
          {extracting && detectedUrls.length <= 1 && (
            <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-[13.5px] text-emerald-950">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-700 shrink-0" />
              <span>
                Fetching live official pages, discovering /sponsors &amp;
                /speakers routes, and running Vision OCR on speaker cards &amp;
                sponsor logo graphics...
              </span>
            </div>
          )}

          {/* Cloudflare / Bot-Block Notice with 1-Click Switch to 100% Verbatim Paste Tab */}
          {lastUrlError && !extracting && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2.5 text-[13.5px] text-amber-950">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
                <div className="space-y-1">
                  <p className="font-bold">
                    Automated Crawl Blocked — Zero Synthetic Data Generated
                  </p>
                  <p className="text-[13px] text-amber-900">{lastUrlError}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-6">
                <button
                  type="button"
                  onClick={() =>
                    handleSwitchToVerbatimPaste(detectedUrls[0] || "")
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-[13px] font-bold text-white hover:bg-slate-800 cursor-pointer"
                >
                  <ClipboardPaste className="h-4 w-4" />
                  Switch to Paste Page Text / HTML (100% Verbatim)
                </button>
              </div>
            </div>
          )}

          {/* Multi-Link Live Progress & Results Table */}
          {batchRows.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
                <span className="text-[13.5px] font-bold text-slate-900">
                  Multi-Event Batch Queue (
                  {
                    batchRows.filter(
                      (r) => r.status === "done" || r.status === "error"
                    ).length
                  }{" "}
                  / {batchRows.length} completed)
                </span>
                <div className="flex items-center gap-3 font-mono text-[12px] font-bold">
                  <span className="text-emerald-700">
                    +
                    {batchRows.reduce(
                      (s, r) => s + (r.sponsorsAdded || 0),
                      0
                    )}{" "}
                    sponsors
                  </span>
                  <span className="text-indigo-700">
                    +
                    {batchRows.reduce(
                      (s, r) => s + (r.speakersAdded || 0),
                      0
                    )}{" "}
                    speakers
                  </span>
                </div>
              </div>
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-left text-[13px]">
                  <thead className="border-b border-slate-200 bg-slate-100/80 text-[11.5px] uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="px-4 py-2 font-bold">Event / URL</th>
                      <th className="px-3 py-2 font-bold">Status</th>
                      <th className="px-3 py-2 font-bold text-right">
                        Pages / OCR
                      </th>
                      <th className="px-3 py-2 font-bold text-right">
                        +Sponsors
                      </th>
                      <th className="px-4 py-2 font-bold text-right">
                        +Speakers
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {batchRows.map((row) => (
                      <tr key={row.inputUrl}>
                        <td className="px-4 py-2.5">
                          <div className="font-bold text-slate-900">
                            {row.eventName || row.inputUrl}
                          </div>
                          {row.eventName && (
                            <div className="text-[12px] text-slate-500">
                              {row.country} · {row.inputUrl}
                            </div>
                          )}
                          {row.error && (
                            <div className="text-[12px] text-rose-700 mt-0.5">
                              {row.error}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {row.status === "pending" && (
                            <span className="text-[12px] font-semibold text-slate-500">
                              Queued
                            </span>
                          )}
                          {row.status === "running" && (
                            <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-emerald-700">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              Extracting...
                            </span>
                          )}
                          {row.status === "done" && (
                            <span className="inline-flex items-center gap-1 rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11.5px] font-bold text-emerald-800">
                              <Check className="h-3 w-3" />
                              {row.eventStatus === "created"
                                ? "Created"
                                : "Updated"}
                            </span>
                          )}
                          {row.status === "error" && (
                            <span className="inline-flex items-center gap-1 rounded bg-rose-50 border border-rose-200 px-2 py-0.5 text-[11.5px] font-bold text-rose-800">
                              <AlertCircle className="h-3 w-3" />
                              Failed
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-[12px] text-slate-700 tabular-nums whitespace-nowrap">
                          {row.status === "done"
                            ? `${row.pagesCrawled || 0}p · ${row.imagesAnalyzed || 0} img`
                            : "—"}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-[12.5px] font-bold text-indigo-700 tabular-nums whitespace-nowrap">
                          {row.status === "done"
                            ? `+${row.sponsorsAdded || 0}${
                                (row.sponsorsFromImages || 0) > 0
                                  ? ` (${row.sponsorsFromImages} img)`
                                  : ""
                              }`
                            : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-[12.5px] font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                          {row.status === "done"
                            ? `+${row.speakersAdded || 0}${
                                (row.speakersFromImages || 0) > 0
                                  ? ` (${row.speakersFromImages} img)`
                                  : ""
                              }`
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Single-Link Detailed Verified Extraction Result Card */}
          {lastSingleResult && !extracting && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                    <span className="text-[15px] font-extrabold text-slate-950">
                      {lastSingleResult.event.name}
                    </span>
                    <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11.5px] font-bold text-emerald-900">
                      {lastSingleResult.eventStatus === "created"
                        ? "New Event Saved"
                        : "Existing Event Updated"}
                    </span>
                    <span className="rounded bg-white border border-slate-300 px-2 py-0.5 text-[11.5px] font-bold text-slate-800">
                      {lastSingleResult.event.country} ·{" "}
                      {lastSingleResult.event.category}
                    </span>
                  </div>
                  <p className="text-[13px] text-slate-600">
                    {lastSingleResult.event.city} ·{" "}
                    {lastSingleResult.event.dates} · Organizer:{" "}
                    <strong className="text-slate-800">
                      {lastSingleResult.event.organizer}
                    </strong>{" "}
                    ·{" "}
                    <a
                      href={lastSingleResult.event.website}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline"
                    >
                      Official Site
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] font-bold">
                  <span className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-800">
                    {lastSingleResult.pagesCrawled} page(s) crawled
                  </span>
                  <span className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-emerald-900">
                    {lastSingleResult.imagesAnalyzed} image(s) scanned (OCR)
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-bold text-slate-900">
                      <Building2 className="h-4 w-4 text-indigo-600" />
                      Sponsors &amp; Exhibitors Saved
                    </span>
                    <span className="font-mono text-[13px] font-bold text-indigo-700 tabular-nums">
                      +{lastSingleResult.sponsorsAdded} new (
                      {lastSingleResult.totalEventSponsors} total)
                    </span>
                  </div>
                  {lastSingleResult.sponsorsFromImages > 0 && (
                    <p className="text-[12px] font-semibold text-emerald-700">
                      Includes {lastSingleResult.sponsorsFromImages} brand(s)
                      read directly from sponsor logo images.
                    </p>
                  )}
                  {lastSingleResult.sampleSponsors.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {lastSingleResult.sampleSponsors.map((s, idx) => (
                        <span
                          key={`${s.companyName}-${idx}`}
                          className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[12px] font-medium text-slate-800"
                        >
                          {s.companyName}
                          {s.source.includes("OCR") ? " (Image)" : ""}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[12.5px] text-slate-500">
                      {lastSingleResult.totalEventSponsors > 0
                        ? "All detected sponsors were already stored in the database."
                        : "Have a full exhibitor spreadsheet for this event? Switch to the Reorganize Direct Sponsors / Exhibitors tab above to import 100% of them."}
                    </p>
                  )}
                </div>

                <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-bold text-slate-900">
                      <Mic className="h-4 w-4 text-emerald-700" />
                      Verified Speakers Saved
                    </span>
                    <span className="font-mono text-[13px] font-bold text-emerald-700 tabular-nums">
                      +{lastSingleResult.speakersAdded} new (
                      {lastSingleResult.totalEventSpeakers} total)
                    </span>
                  </div>
                  {lastSingleResult.speakersFromImages > 0 && (
                    <p className="text-[12px] font-semibold text-emerald-700">
                      Includes {lastSingleResult.speakersFromImages} speaker(s)
                      read directly from speaker card/poster images.
                    </p>
                  )}
                  {lastSingleResult.sampleSpeakers.length > 0 ? (
                    <div className="space-y-1">
                      {lastSingleResult.sampleSpeakers
                        .slice(0, 5)
                        .map((spk, idx) => (
                          <div
                            key={`${spk.speakerName}-${idx}`}
                            className="text-[12.5px] text-slate-800 truncate"
                          >
                            <strong>{spk.speakerName}</strong> — {spk.jobTitle},{" "}
                            {spk.company}
                            {spk.source.includes("OCR") && (
                              <span className="ml-1.5 rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[11px] font-bold text-emerald-800">
                                Image OCR
                              </span>
                            )}
                          </div>
                        ))}
                    </div>
                  ) : (
                    <p className="text-[12.5px] text-slate-500">
                      {lastSingleResult.totalEventSpeakers > 0
                        ? "All detected speakers were already stored in the database."
                        : "No named speakers detected on the crawled pages or graphics. Use the optional direct /speakers URL above if hosted separately."}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </form>
      )}

      {/* ==================== MODE 3: CLOUDFLARE-PROOF 100% VERBATIM PASTE PAGE TEXT / HTML ==================== */}
      {panelMode === "paste-content" && (
        <form onSubmit={handleExtractPastedContent} className="p-5 space-y-4">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-[13px] text-emerald-950 flex items-start gap-2.5">
            <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <strong>
                100% Verbatim Mode (Works on Cloudflare-Protected Sites like
                Black Hat):
              </strong>{" "}
              Open the official sponsors or speakers page in your browser, press{" "}
              <strong>Ctrl+A</strong> then <strong>Ctrl+C</strong> (or copy page
              HTML), and paste below. Every single company name or speaker name
              is programmatically verified to exist word-for-word in your pasted
              content — zero synthetic or guessed data is ever allowed.
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
            <div className="lg:col-span-8 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[13px] font-bold text-slate-700">
                  1. Target Event *
                </label>
                <div className="flex items-center gap-2 text-[12px]">
                  <button
                    type="button"
                    onClick={() => setPasteTargetMode("new")}
                    className={`rounded px-2.5 py-1 font-bold cursor-pointer ${
                      pasteTargetMode === "new"
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    Create / Match by Name or URL
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPasteTargetMode("existing");
                      if (!pasteEventId && eventsIndex[0]?.id) {
                        setPasteEventId(eventsIndex[0].id);
                      }
                    }}
                    className={`rounded px-2.5 py-1 font-bold cursor-pointer ${
                      pasteTargetMode === "existing"
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    Attach to Existing Event ({eventsIndex.length})
                  </button>
                </div>
              </div>

              {pasteTargetMode === "new" ? (
                <div className="space-y-2.5">
                  <input
                    type="text"
                    required
                    value={pasteEventNameOrUrl}
                    onChange={(e) => setPasteEventNameOrUrl(e.target.value)}
                    placeholder="Event Name OR Official Page URL (e.g. Black Hat India 2026 or https://www.blackhat-india.com/sponsors)"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[13.5px] font-medium"
                  />
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <select
                      value={pasteCountry}
                      onChange={(e) => setPasteCountry(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px]"
                    >
                      {countries.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <select
                      value={pasteCategory}
                      onChange={(e) => setPasteCategory(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px]"
                    >
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : (
                <div ref={pasteEventDropdownRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setPasteEventDropdownOpen((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-left text-[13.5px] font-medium text-slate-900 hover:border-slate-400 cursor-pointer"
                  >
                    <span className="truncate">
                      {selectedPasteEventOption
                        ? `${selectedPasteEventOption.name} (${selectedPasteEventOption.country} · ${selectedPasteEventOption.sponsorCount} stored)`
                        : "Select existing tracked event..."}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 text-slate-500 shrink-0 transition-transform ${
                        pasteEventDropdownOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {pasteEventDropdownOpen && (
                    <div className="absolute left-0 right-0 z-40 mt-1.5 rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
                      <div className="border-b border-slate-200 bg-slate-50 p-2">
                        <div className="relative">
                          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                          <input
                            type="text"
                            autoFocus
                            value={pasteEventDropdownSearch}
                            onChange={(e) =>
                              setPasteEventDropdownSearch(e.target.value)
                            }
                            placeholder="Search existing events by name, country, or category..."
                            className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-8 py-1.5 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                          />
                          {pasteEventDropdownSearch && (
                            <button
                              type="button"
                              onClick={() => setPasteEventDropdownSearch("")}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                              aria-label="Clear event search"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                        {filteredPasteEvents.length === 0 ? (
                          <div className="px-3.5 py-4 text-center text-[13px] text-slate-500">
                            No existing events matched &ldquo;
                            {pasteEventDropdownSearch}&rdquo;.
                          </div>
                        ) : (
                          filteredPasteEvents.map((ev) => {
                            const isSelected = ev.id === pasteEventId;
                            return (
                              <button
                                key={ev.id}
                                type="button"
                                onClick={() => {
                                  setPasteEventId(ev.id);
                                  setPasteEventDropdownOpen(false);
                                }}
                                className={`w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left text-[13px] transition-colors cursor-pointer ${
                                  isSelected
                                    ? "bg-emerald-50 text-emerald-950 font-bold"
                                    : "text-slate-800 hover:bg-slate-50"
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-semibold">
                                    {ev.name}
                                  </div>
                                  <div className="text-[11.5px] text-slate-500 truncate">
                                    {ev.country} · {ev.category} ·{" "}
                                    {ev.sponsorCount} sponsor(s)
                                  </div>
                                </div>
                                {isSelected && (
                                  <Check className="h-4 w-4 text-emerald-700 shrink-0" />
                                )}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="lg:col-span-4 space-y-2">
              <label className="block text-[13px] font-bold text-slate-700">
                2. What Did You Copy?
              </label>
              <select
                value={pasteContentKind}
                onChange={(e) =>
                  setPasteContentKind(
                    e.target.value as "sponsors" | "speakers" | "both"
                  )
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-[13.5px] font-semibold text-slate-900"
              >
                <option value="sponsors">
                  Sponsors &amp; Exhibitors Page
                </option>
                <option value="speakers">Speakers / Agenda Page</option>
                <option value="both">
                  Both Sponsors &amp; Speakers on Same Page
                </option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[13px] font-bold text-slate-700">
              3. Paste Copied Official Page Text or HTML *
            </label>
            <textarea
              required
              rows={7}
              value={pasteRawContent}
              onChange={(e) => setPasteRawContent(e.target.value)}
              placeholder={
                "Open the official page (e.g. Black Hat India Sponsors or Speakers page) in your browser, press Ctrl+A then Ctrl+C, and paste here..."
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-[12.5px] text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[12.5px] text-slate-500">
              {pasteRawContent.trim().length > 0
                ? `${pasteRawContent.trim().length.toLocaleString()} characters pasted`
                : "Accepts plain browser text (Ctrl+A, Ctrl+C) or raw HTML (View Source / Copy Element)"}
            </span>
            <button
              type="submit"
              disabled={pasteExtracting || pasteRawContent.trim().length < 25}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-[14px] font-bold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {pasteExtracting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Extracting Verbatim Records...
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  Extract 100% Verbatim Real Records
                </>
              )}
            </button>
          </div>

          {pasteError && (
            <div className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-900">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-700" />
              <span>{pasteError}</span>
            </div>
          )}

          {pasteResult && !pasteExtracting && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                  <span className="text-[15px] font-extrabold text-slate-950">
                    {pasteResult.event.name} ({pasteResult.event.country})
                  </span>
                  <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11.5px] font-bold text-emerald-900">
                    100% Verbatim Verified
                  </span>
                </div>
                <div className="flex items-center gap-3 font-mono text-[12.5px] font-bold">
                  <span className="text-indigo-700">
                    +{pasteResult.sponsorsAdded} sponsors (
                    {pasteResult.totalEventSponsors} total)
                  </span>
                  <span className="text-emerald-700">
                    +{pasteResult.speakersAdded} speakers (
                    {pasteResult.totalEventSpeakers} total)
                  </span>
                </div>
              </div>

              {pasteResult.sampleSponsors.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {pasteResult.sampleSponsors.map((s, idx) => (
                    <span
                      key={`${s.companyName}-${idx}`}
                      className="rounded border border-slate-200 bg-white px-2.5 py-0.5 text-[12px] font-semibold text-slate-800"
                    >
                      {s.companyName} · {s.role}
                    </span>
                  ))}
                </div>
              )}

              {pasteResult.sampleSpeakers.length > 0 && (
                <div className="space-y-1">
                  {pasteResult.sampleSpeakers.slice(0, 8).map((spk, idx) => (
                    <div
                      key={`${spk.speakerName}-${idx}`}
                      className="text-[12.5px] text-slate-800"
                    >
                      <strong>{spk.speakerName}</strong> — {spk.jobTitle},{" "}
                      {spk.company}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </form>
      )}

      {/* ==================== MODE 2: REORGANIZE SPONSOR / EXHIBITOR SHEET (CSV · EXCEL · GOOGLE SHEET) ==================== */}
      {panelMode === "sheet" && (
        <div className="p-5 space-y-4">
          <div className="rounded-lg border border-indigo-100 bg-indigo-50/60 px-4 py-3 text-[13px] text-indigo-950">
            <strong>Built for Large Exhibitor Directories:</strong> Upload a raw{" "}
            <strong>CSV</strong>, <strong>Excel (.xlsx / .xls)</strong> file, or
            paste a <strong>Google Sheets link</strong> for any event with
            hundreds or thousands of exhibitors. We automatically map messy
            columns, clean company names &amp; URLs, extract booth numbers,
            classify Paid Tech Solution Vendors vs Non-Tech Partners,
            deduplicate, and store 100% of rows in your backend database.
          </div>

          {/* Step 1: Select Target Event */}
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
            <div className="lg:col-span-8 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[13px] font-bold text-slate-700">
                  1. Select Specific Target Event *
                </label>
                <div className="flex items-center gap-2 text-[12px]">
                  <button
                    type="button"
                    onClick={() => setTargetEventMode("existing")}
                    className={`rounded px-2.5 py-1 font-bold cursor-pointer ${
                      targetEventMode === "existing"
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    Existing Tracked Event ({eventsIndex.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTargetEventMode("newUrl")}
                    className={`rounded px-2.5 py-1 font-bold cursor-pointer ${
                      targetEventMode === "newUrl"
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    Or Paste New Event URL
                  </button>
                </div>
              </div>

              {targetEventMode === "existing" ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <input
                    type="text"
                    value={eventSearch}
                    onChange={(e) => setEventSearch(e.target.value)}
                    placeholder="Filter events by name or country..."
                    className="sm:col-span-5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px]"
                  />
                  <select
                    value={selectedEventId}
                    onChange={(e) => {
                      setSelectedEventId(e.target.value);
                      setReorgResult(null);
                    }}
                    disabled={loadingEventsIndex}
                    className="sm:col-span-7 rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px] font-medium"
                  >
                    {filteredEventsIndex.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.name} ({ev.country} · {ev.sponsorCount} stored)
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <input
                  type="url"
                  value={newEventUrlForSheet}
                  onChange={(e) => setNewEventUrlForSheet(e.target.value)}
                  placeholder="https://www.event-website.com (we will auto-create the event & attach all exhibitors)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[13.5px]"
                />
              )}
            </div>

            <div className="lg:col-span-4 space-y-2">
              <label className="block text-[13px] font-bold text-slate-700">
                Default Role (if sheet has no tier column)
              </label>
              <select
                value={defaultRole}
                onChange={(e) => setDefaultRole(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px] font-medium"
              >
                <option value="Exhibitor">Exhibitor</option>
                <option value="Sponsor & Exhibitor">
                  Sponsor &amp; Exhibitor
                </option>
                <option value="Sponsor">Sponsor</option>
                <option value="Partner">Partner</option>
              </select>
            </div>
          </div>

          {/* Step 2: Upload CSV/Excel OR Load Google Sheet Link */}
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
            {/* Option A: File Upload (CSV / Excel) */}
            <div className="lg:col-span-5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4 flex flex-col justify-between gap-2.5">
              <div>
                <p className="text-[13px] font-bold text-slate-800">
                  2A. Upload CSV or Excel File (.csv, .tsv, .xlsx, .xls)
                </p>
                <p className="text-[12px] text-slate-500 mt-0.5">
                  Handles thousands of rows, UTF-8 BOM, and multi-tab Excel
                  workbooks.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-[13px] font-bold text-white hover:bg-slate-800 cursor-pointer">
                  <Upload className="h-4 w-4" />
                  Choose CSV / Excel File
                  <input
                    type="file"
                    accept=".csv,.tsv,.txt,.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                </label>

                <button
                  type="button"
                  onClick={() => setShowPasteRaw((v) => !v)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-[12.5px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  {showPasteRaw ? "Hide Paste Box" : "Or Paste Cells"}
                </button>
              </div>
            </div>

            {/* Option B: Google Sheets Link */}
            <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-2.5">
              <div>
                <p className="text-[13px] font-bold text-slate-800">
                  2B. Or Paste a Google Sheet Link
                </p>
                <p className="text-[12px] text-slate-500 mt-0.5">
                  Paste any public Google Sheet URL (sharing set to &quot;Anyone
                  with the link can view&quot; — supports specific tab{" "}
                  <code className="text-[11.5px]">#gid=</code>).
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="url"
                  value={googleSheetUrl}
                  onChange={(e) => setGoogleSheetUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/.../edit#gid=0"
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13px]"
                />
                <button
                  type="button"
                  disabled={loadingGoogleSheet || !googleSheetUrl.trim()}
                  onClick={handleLoadGoogleSheet}
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-indigo-300 bg-indigo-600 px-4 py-2 text-[13px] font-bold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {loadingGoogleSheet ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="h-4 w-4" />
                  )}
                  Load Google Sheet
                </button>
              </div>
            </div>
          </div>

          {/* Optional Paste Raw CSV / Spreadsheet Cells */}
          {showPasteRaw && (
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
              <textarea
                rows={5}
                value={pasteSheetText}
                onChange={(e) => setPasteSheetText(e.target.value)}
                placeholder={
                  "Paste directly from Excel or Google Sheets (include header row):\nExhibitor Name,Website,Tier,Booth\nCloudflare,cloudflare.com,Platinum,Hall 2 B14"
                }
                className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-[12.5px]"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleApplyPastedSheetText}
                  className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-[13px] font-bold text-white hover:bg-slate-800 cursor-pointer"
                >
                  Parse Pasted Rows
                </button>
              </div>
            </div>
          )}

          {/* Workbook Multi-Sheet Picker (when Excel has multiple tabs) */}
          {workbookSheets.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[13px]">
              <span className="font-bold text-slate-700">Excel Tab:</span>
              {workbookSheets.map((sn) => (
                <button
                  key={sn}
                  type="button"
                  onClick={() => handleSelectWorkbookSheet(sn)}
                  className={`rounded px-2.5 py-1 text-[12.5px] font-semibold cursor-pointer ${
                    activeWorkbookSheet === sn
                      ? "bg-indigo-700 text-white"
                      : "bg-white border border-slate-300 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {sn}
                </button>
              ))}
            </div>
          )}

          {/* Loaded Sheet Status Bar & Action Buttons */}
          {loadedRows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
              <div className="space-y-0.5 text-[13px] text-emerald-950">
                <div>
                  <strong>Loaded {loadedSourceLabel}:</strong>{" "}
                  <span className="font-mono font-bold">
                    {loadedRows.length.toLocaleString()}
                  </span>{" "}
                  row(s) ·{" "}
                  <span className="font-mono font-bold">
                    {loadedHeaders.length}
                  </span>{" "}
                  column(s)
                </div>
                <div className="text-[12px] text-emerald-800 font-mono truncate max-w-2xl">
                  Columns: {loadedHeaders.slice(0, 10).join(" · ")}
                  {loadedHeaders.length > 10
                    ? ` (+${loadedHeaders.length - 10} more)`
                    : ""}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={reorganizing}
                  onClick={() => void runReorganize(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[13px] font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  {reorganizing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Table2 className="h-4 w-4" />
                  )}
                  Reorganize &amp; Preview
                </button>

                <button
                  type="button"
                  disabled={reorganizing}
                  onClick={() => void runReorganize(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-4 py-2 text-[13px] font-bold text-white hover:bg-indigo-800 disabled:opacity-50 cursor-pointer"
                >
                  {reorganizing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  Reorganize &amp; Save All to Database
                </button>
              </div>
            </div>
          )}

          {/* Error Notice */}
          {sheetError && (
            <div className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-900">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-700" />
              <span>{sheetError}</span>
            </div>
          )}

          {/* Reorganized Preview & Column Mapping Result */}
          {reorgResult && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                    <span className="text-[15px] font-extrabold text-slate-950">
                      {reorgResult.previewOnly
                        ? "Reorganized Preview Ready"
                        : `Saved +${reorgResult.stats.importedCount.toLocaleString()} Direct Sponsors/Exhibitors`}
                    </span>
                    <span className="rounded bg-indigo-100 px-2 py-0.5 text-[11.5px] font-bold text-indigo-900">
                      {reorgResult.event.name} ({reorgResult.event.country})
                    </span>
                    <span className="rounded bg-white border border-slate-300 px-2 py-0.5 text-[11.5px] font-semibold text-slate-700">
                      {reorgResult.columnMapping.mappedBy}
                    </span>
                  </div>
                  <p className="text-[12.5px] text-slate-600">
                    {reorgResult.columnMapping.explanation}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadCleanCsv}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[12.5px] font-bold text-slate-800 hover:bg-slate-100 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Clean CSV
                  </button>
                  {reorgResult.previewOnly &&
                    reorgResult.stats.newRowsReady > 0 && (
                      <button
                        type="button"
                        disabled={reorganizing}
                        onClick={() => void runReorganize(false)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-[12.5px] font-bold text-white hover:bg-emerald-800 cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Confirm &amp; Save{" "}
                        {reorgResult.stats.newRowsReady.toLocaleString()} New
                        Row(s)
                      </button>
                    )}
                </div>
              </div>

              {/* Interactive Column Mapping Overrides */}
              <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block text-[11.5px] font-bold text-slate-600 mb-1">
                    Company / Exhibitor Column
                  </label>
                  <select
                    value={colOverrides.companyNameCol || ""}
                    onChange={(e) => {
                      const next = {
                        ...colOverrides,
                        companyNameCol: e.target.value,
                      };
                      setColOverrides(next);
                      void runReorganize(true, next);
                    }}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[12.5px]"
                  >
                    {reorgResult.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11.5px] font-bold text-slate-600 mb-1">
                    Website / Domain Column
                  </label>
                  <select
                    value={colOverrides.websiteCol ?? ""}
                    onChange={(e) => {
                      const next = {
                        ...colOverrides,
                        websiteCol: e.target.value,
                      };
                      setColOverrides(next);
                      void runReorganize(true, next);
                    }}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[12.5px]"
                  >
                    <option value="">(None — fallback to event site)</option>
                    {reorgResult.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11.5px] font-bold text-slate-600 mb-1">
                    Sponsor Tier / Role Column
                  </label>
                  <select
                    value={colOverrides.roleCol ?? ""}
                    onChange={(e) => {
                      const next = { ...colOverrides, roleCol: e.target.value };
                      setColOverrides(next);
                      void runReorganize(true, next);
                    }}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[12.5px]"
                  >
                    <option value="">(None — use "{defaultRole}")</option>
                    {reorgResult.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11.5px] font-bold text-slate-600 mb-1">
                    Booth / Stand / Hall Column
                  </label>
                  <select
                    value={colOverrides.boothCol ?? ""}
                    onChange={(e) => {
                      const next = {
                        ...colOverrides,
                        boothCol: e.target.value,
                      };
                      setColOverrides(next);
                      void runReorganize(true, next);
                    }}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[12.5px]"
                  >
                    <option value="">(None)</option>
                    {reorgResult.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Stats Strip */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 font-mono text-[12px]">
                <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                  <div className="text-slate-500 font-sans text-[11.5px]">
                    Unique Brands
                  </div>
                  <div className="text-[16px] font-bold text-slate-950">
                    {reorgResult.stats.uniqueInSheet.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5">
                  <div className="text-emerald-800 font-sans text-[11.5px]">
                    {reorgResult.previewOnly ? "Ready to Save" : "Saved New"}
                  </div>
                  <div className="text-[16px] font-bold text-emerald-900">
                    {(reorgResult.previewOnly
                      ? reorgResult.stats.newRowsReady
                      : reorgResult.stats.importedCount
                    ).toLocaleString()}
                  </div>
                </div>
                <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-2.5">
                  <div className="text-indigo-800 font-sans text-[11.5px]">
                    Paid Tech Vendors
                  </div>
                  <div className="text-[16px] font-bold text-indigo-900">
                    {reorgResult.stats.paidTechVendorCount.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                  <div className="text-slate-500 font-sans text-[11.5px]">
                    Non-Tech / Partners
                  </div>
                  <div className="text-[16px] font-bold text-slate-800">
                    {reorgResult.stats.nonTechOrPartnerCount.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                  <div className="text-slate-500 font-sans text-[11.5px]">
                    Already in DB
                  </div>
                  <div className="text-[16px] font-bold text-slate-700">
                    {reorgResult.stats.alreadyInDbCount.toLocaleString()}
                  </div>
                </div>
              </div>

              {reorgResult.skipReasons.length > 0 && (
                <p className="text-[12px] text-slate-600">
                  Reorganization notes: {reorgResult.skipReasons.join(" · ")}
                </p>
              )}

              {/* Reorganized Preview Table (first 15 rows) */}
              {reorgResult.previewRows.length > 0 && (
                <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                  <table className="w-full text-left text-[12.5px]">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-600">
                      <tr>
                        <th className="px-3.5 py-2 font-bold">
                          Company / Exhibitor
                        </th>
                        <th className="px-3 py-2 font-bold">
                          Normalized Website
                        </th>
                        <th className="px-3 py-2 font-bold">
                          Standardized Role / Booth
                        </th>
                        <th className="px-3 py-2 font-bold">Classification</th>
                        <th className="px-3.5 py-2 font-bold text-right">
                          Status
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reorgResult.previewRows.map((r, idx) => (
                        <tr key={`${r.companyName}-${idx}`}>
                          <td className="px-3.5 py-2 font-bold text-slate-900">
                            {r.companyName}
                          </td>
                          <td className="px-3 py-2 font-mono text-[12px] text-indigo-700 truncate max-w-[200px]">
                            {r.companyWebsite}
                          </td>
                          <td className="px-3 py-2 text-slate-800">{r.role}</td>
                          <td className="px-3 py-2">
                            {r.isTechSolutionVendor && r.isPaidSponsor ? (
                              <span className="rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                                Paid Tech Vendor
                              </span>
                            ) : (
                              <span className="rounded bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                {r.relevanceTier}
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2 text-right">
                            {r.status === "new" ? (
                              <span className="font-bold text-emerald-700">
                                {reorgResult.previewOnly ? "New" : "Saved"}
                              </span>
                            ) : (
                              <span className="text-slate-500">In DB</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {reorgResult.stats.uniqueInSheet >
                    reorgResult.previewRows.length && (
                    <div className="border-t border-slate-100 bg-slate-50 px-3.5 py-1.5 text-[12px] text-slate-600">
                      Showing first {reorgResult.previewRows.length} of{" "}
                      <strong>
                        {reorgResult.stats.uniqueInSheet.toLocaleString()}
                      </strong>{" "}
                      reorganized unique brands.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
