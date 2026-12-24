import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldBan,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { InfoTip } from "./InfoTip";
import {
  DeletedEventReason,
  DeletedEventRecord,
  DeletedEventsOverviewResponse,
} from "../types/platform";
import { notifyCloudDataChanged } from "../lib/cloudSync";

const TARGET_COUNTRIES = [
  "India",
  "Singapore",
  "Indonesia",
  "Malaysia",
  "Philippines",
  "Vietnam",
  "Saudi Arabia",
  "UAE",
] as const;

const EVENT_CATEGORIES = [
  "Enterprise Technology",
  "Data Centre & Cloud",
  "Cybersecurity",
  "Customer Experience & MarTech",
  "Enterprise AI & Data",
  "FinTech & Digital Economy",
  "Telecom & Digital Infrastructure",
] as const;

const BLACKLIST_REASONS: DeletedEventReason[] = [
  "Fake / Outdated",
  "Irrelevant",
  "Duplicate",
  "Manual Blacklist",
  "Deleted",
];

interface DeletedEventsViewProps {
  onDeleteFromCloud?: (deletedEventIds: string[]) => Promise<void>;
  onDeleteActiveEventFromCloud?: (
    eventId: string,
    deletedSponsorIds: string[],
    deletedSpeakerIds: string[]
  ) => Promise<void>;
}

function formatDateTime(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function reasonBadgeClass(reason: DeletedEventReason): string {
  switch (reason) {
    case "Fake / Outdated":
      return "bg-rose-50 text-rose-800 border-rose-200";
    case "Irrelevant":
      return "bg-amber-50 text-amber-800 border-amber-200";
    case "Duplicate":
      return "bg-slate-100 text-slate-700 border-slate-200";
    case "Manual Blacklist":
      return "bg-indigo-50 text-indigo-800 border-indigo-200";
    default:
      return "bg-slate-50 text-slate-700 border-slate-200";
  }
}

export const DeletedEventsView: React.FC<DeletedEventsViewProps> = ({
  onDeleteFromCloud,
  onDeleteActiveEventFromCloud,
}) => {
  const [data, setData] = useState<DeletedEventsOverviewResponse>({
    items: [],
    total: 0,
    blacklistedCount: 0,
    unblockedCount: 0,
    countries: [],
    categories: [],
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [countryFilter, setCountryFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "blacklisted" | "unblocked"
  >("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmRemoveIds, setConfirmRemoveIds] = useState<string[] | null>(
    null
  );

  // Manual blacklist modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [formName, setFormName] = useState("");
  const [formCountry, setFormCountry] = useState<string>("India");
  const [formCategory, setFormCategory] = useState<string>(
    "Enterprise Technology"
  );
  const [formWebsite, setFormWebsite] = useState("");
  const [formReason, setFormReason] =
    useState<DeletedEventReason>("Fake / Outdated");
  const [formRemoveActive, setFormRemoveActive] = useState(true);
  const [formSubmitting, setFormSubmitting] = useState(false);

  const loadDeletedEvents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/events-intel/deleted-events");
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(errBody.error || "Could not load deleted events.");
      }
      const payload = (await res.json()) as DeletedEventsOverviewResponse;
      setData(payload);
      setSelectedIds((prev) => {
        const validIds = new Set(payload.items.map((i) => i.id));
        const next = new Set<string>();
        prev.forEach((id) => {
          if (validIds.has(id)) next.add(id);
        });
        return next;
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load deleted events."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDeletedEvents();
  }, [loadDeletedEvents]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.items.filter((item) => {
      if (countryFilter !== "All" && item.country !== countryFilter) {
        return false;
      }
      if (statusFilter === "blacklisted" && !item.blacklisted) return false;
      if (statusFilter === "unblocked" && item.blacklisted) return false;
      if (q) {
        const hay = `${item.name} ${item.country} ${item.category} ${item.organizer || ""} ${item.website || ""} ${item.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data.items, search, countryFilter, statusFilter]);

  const allFilteredSelected =
    filteredItems.length > 0 &&
    filteredItems.every((item) => selectedIds.has(item.id));

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        filteredItems.forEach((i) => next.delete(i.id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        filteredItems.forEach((i) => next.add(i.id));
        return next;
      });
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleUpdateBlacklist = async (
    ids: string[],
    blacklisted: boolean,
    reason?: DeletedEventReason
  ) => {
    if (ids.length === 0) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/events-intel/deleted-events/blacklist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, blacklisted, reason }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(errBody.error || "Could not update blacklist status.");
      }
      const updated = (await res.json()) as {
        items: DeletedEventRecord[];
        total: number;
        blacklistedCount: number;
        unblockedCount: number;
        updatedCount: number;
      };
      setData((prev) => ({
        ...prev,
        items: updated.items,
        total: updated.total,
        blacklistedCount: updated.blacklistedCount,
        unblockedCount: updated.unblockedCount,
      }));
      setNotice(
        blacklisted
          ? `Blacklisted ${updated.updatedCount} event(s) — they will be skipped in all future scans.`
          : `Unblocked ${updated.updatedCount} event(s) — future scans can discover them again.`
      );
      notifyCloudDataChanged();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update blacklist."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!confirmRemoveIds || confirmRemoveIds.length === 0) return;
    const ids = [...confirmRemoveIds];
    setConfirmRemoveIds(null);
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/events-intel/deleted-events/bulk-remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(errBody.error || "Could not remove selected entries.");
      }
      const result = (await res.json()) as {
        removedCount: number;
        removedIds: string[];
      };
      if (onDeleteFromCloud && result.removedIds.length > 0) {
        await onDeleteFromCloud(result.removedIds);
      }
      setSelectedIds((prev) => {
        const next = new Set(prev);
        result.removedIds.forEach((id) => next.delete(id));
        return next;
      });
      setNotice(
        `Removed ${result.removedCount} entry/entries from the Deleted Events list.`
      );
      await loadDeletedEvents();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to remove entries."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) {
      setError("Please enter an event name to blacklist.");
      return;
    }
    setFormSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/events-intel/deleted-events/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: formName.trim(),
          country: formCountry,
          category: formCategory,
          website: formWebsite.trim(),
          reason: formReason,
          removeMatchingActive: formRemoveActive,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(errBody.error || "Could not add event to blacklist.");
      }
      const result = (await res.json()) as {
        record: DeletedEventRecord;
        removedEventIds: string[];
        deletedSponsorIds: string[];
        deletedSpeakerIds: string[];
      };
      if (
        onDeleteActiveEventFromCloud &&
        result.removedEventIds.length > 0
      ) {
        for (const evtId of result.removedEventIds) {
          await onDeleteActiveEventFromCloud(
            evtId,
            result.deletedSponsorIds,
            result.deletedSpeakerIds
          );
        }
      }
      notifyCloudDataChanged();
      setModalOpen(false);
      setFormName("");
      setFormWebsite("");
      setFormReason("Fake / Outdated");
      setFormRemoveActive(true);
      setNotice(
        result.removedEventIds.length > 0
          ? `Blacklisted "${result.record.name}" and removed ${result.removedEventIds.length} matching active event(s).`
          : `Added "${result.record.name}" to the Do Not Add blacklist.`
      );
      await loadDeletedEvents();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to add manual blacklist."
      );
    } finally {
      setFormSubmitting(false);
    }
  };

  const selectedArray = Array.from(selectedIds);
  const countryOptions = useMemo(() => {
    const set = new Set<string>([...TARGET_COUNTRIES, ...data.countries]);
    return ["All", ...Array.from(set)];
  }, [data.countries]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Deleted Events
            </h1>
            <InfoTip text='Every event you delete is automatically logged here and marked Blacklisted ("Do Not Add") so future discovery scans, merges, and cloud restores never add it back.' />
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Manage your permanent Do Not Add blacklist to block fake, outdated,
            or irrelevant events across all scans.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadDeletedEvents()}
            disabled={loading || busy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Add to Blacklist</span>
          </button>
        </div>
      </div>

      {/* Feedback banners */}
      {error && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-600 hover:text-rose-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">
            Total Deleted Events
          </p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900">
            {data.total}
          </p>
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-4">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-rose-700">
            Blacklisted (Do Not Add)
          </p>
          <p className="mt-1.5 text-2xl font-bold text-rose-900">
            {data.blacklistedCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">
            Unblocked
          </p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900">
            {data.unblockedCount}
          </p>
        </div>
      </div>

      {/* Filters & Bulk Actions */}
      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search deleted event, organizer, URL..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:outline-none"
              />
            </div>

            <select
              value={countryFilter}
              onChange={(e) => setCountryFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-medium text-slate-700 focus:border-slate-400 focus:outline-none"
            >
              {countryOptions.map((c) => (
                <option key={c} value={c}>
                  {c === "All" ? "All Countries" : c}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(
                  e.target.value as "all" | "blacklisted" | "unblocked"
                )
              }
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-medium text-slate-700 focus:border-slate-400 focus:outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="blacklisted">Blacklisted Only</option>
              <option value="unblocked">Unblocked Only</option>
            </select>
          </div>

          {selectedArray.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-semibold text-slate-600">
                {selectedArray.length} selected
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleUpdateBlacklist(selectedArray, true)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[12px] font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
              >
                <ShieldBan className="h-3.5 w-3.5" />
                <span>Blacklist Selected</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleUpdateBlacklist(selectedArray, false)}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[12px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Unblock Selected</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmRemoveIds(selectedArray)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Remove Selected</span>
              </button>
            </div>
          )}
        </div>

        {/* Inline confirmation banner for permanent entry removal */}
        {confirmRemoveIds && confirmRemoveIds.length > 0 && (
          <div className="flex flex-col gap-2 border-b border-amber-200 bg-amber-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[13px] font-medium text-amber-900">
              Permanently remove {confirmRemoveIds.length} record(s) from the
              Deleted Events database? Future scans will be allowed to discover
              them again.
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmRemoveIds(null)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRemove()}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-rose-700 cursor-pointer"
              >
                Confirm Remove
              </button>
            </div>
          </div>
        )}

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[12px] font-semibold uppercase tracking-wide text-slate-500">
                <th className="w-10 px-4 py-3">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleSelectAll}
                    aria-label="Select all visible deleted events"
                    className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500 cursor-pointer"
                  />
                </th>
                <th className="px-4 py-3">Event Name</th>
                <th className="px-4 py-3">Country</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Reason</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Deleted On</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[13px]">
              {loading ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-12 text-center text-slate-500"
                  >
                    <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-slate-400" />
                    Loading deleted events...
                  </td>
                </tr>
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-12 text-center text-slate-500"
                  >
                    <Ban className="mx-auto mb-2 h-6 w-6 text-slate-300" />
                    <p className="font-semibold text-slate-700">
                      No deleted or blacklisted events found
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Whenever you delete an event from Events &amp; Sponsors or
                      Events &amp; Speakers, it is automatically added here and
                      blocked from future scans.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => {
                  const isSelected = selectedIds.has(item.id);
                  return (
                    <tr
                      key={item.id}
                      className={`hover:bg-slate-50/70 transition-colors ${
                        isSelected ? "bg-indigo-50/40" : ""
                      }`}
                    >
                      <td className="px-4 py-3 align-top">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectRow(item.id)}
                          aria-label={`Select ${item.name}`}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500 cursor-pointer"
                        />
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="font-semibold text-slate-900">
                          {item.name}
                        </div>
                        {(item.organizer || item.dates) && (
                          <div className="mt-0.5 text-[12px] text-slate-500">
                            {[item.organizer, item.dates]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        )}
                        {item.website && (
                          <a
                            href={item.website}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium text-indigo-700 hover:underline max-w-[320px] truncate"
                          >
                            <span className="truncate">{item.website}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top text-slate-700 whitespace-nowrap">
                        {item.country}
                      </td>
                      <td className="px-4 py-3 align-top text-slate-700">
                        {item.category}
                      </td>
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[12px] font-semibold ${reasonBadgeClass(item.reason)}`}
                        >
                          {item.reason}
                        </span>
                      </td>
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        {item.blacklisted ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[12px] font-semibold text-rose-800">
                            <ShieldBan className="h-3 w-3" />
                            Blacklisted
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[12px] font-semibold text-emerald-800">
                            <ShieldCheck className="h-3 w-3" />
                            Unblocked
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top text-slate-600 whitespace-nowrap">
                        {formatDateTime(item.deletedAt)}
                      </td>
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleUpdateBlacklist(
                                [item.id],
                                !item.blacklisted
                              )
                            }
                            className={`rounded-lg border px-2.5 py-1 text-[12px] font-semibold disabled:opacity-50 cursor-pointer ${
                              item.blacklisted
                                ? "border-emerald-200 bg-white text-emerald-800 hover:bg-emerald-50"
                                : "border-rose-200 bg-white text-rose-800 hover:bg-rose-50"
                            }`}
                          >
                            {item.blacklisted ? "Unblock" : "Blacklist"}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmRemoveIds([item.id])}
                            title="Remove from Deleted Events list"
                            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100 hover:text-rose-700 disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add to Blacklist Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Add Event to Blacklist
                </h2>
                <p className="text-[12px] text-slate-500">
                  Blocks matching names, edition years, and event URLs on future
                  scans.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleManualSubmit(e)} className="space-y-4 p-5">
              <div>
                <label className="mb-1 block text-[12px] font-semibold text-slate-700">
                  Event Name *
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="e.g. Anthill Inside 2026"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-[13px] text-slate-900 focus:border-slate-400 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[12px] font-semibold text-slate-700">
                    Country
                  </label>
                  <select
                    value={formCountry}
                    onChange={(e) => setFormCountry(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] text-slate-900 focus:border-slate-400 focus:outline-none"
                  >
                    {TARGET_COUNTRIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[12px] font-semibold text-slate-700">
                    Reason
                  </label>
                  <select
                    value={formReason}
                    onChange={(e) =>
                      setFormReason(e.target.value as DeletedEventReason)
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] text-slate-900 focus:border-slate-400 focus:outline-none"
                  >
                    {BLACKLIST_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[12px] font-semibold text-slate-700">
                  Category
                </label>
                <select
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] text-slate-900 focus:border-slate-400 focus:outline-none"
                >
                  {EVENT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[12px] font-semibold text-slate-700">
                  Event Website URL (optional)
                </label>
                <input
                  type="url"
                  value={formWebsite}
                  onChange={(e) => setFormWebsite(e.target.value)}
                  placeholder="https://example-event.com"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-[13px] text-slate-900 focus:border-slate-400 focus:outline-none"
                />
              </div>

              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formRemoveActive}
                  onChange={(e) => setFormRemoveActive(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span className="text-[12px] text-slate-700">
                  Also remove matching active event(s) from Events &amp;
                  Sponsors and Events &amp; Speakers.
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formSubmitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-[13px] font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {formSubmitting && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>Add to Blacklist</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
