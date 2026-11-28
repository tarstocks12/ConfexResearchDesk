import React, { useState, useEffect } from "react";
import { Pencil, Loader2, X, Sparkles, Save } from "lucide-react";
import { notifyCloudDataChanged } from "../lib/cloudSync";

export interface EditableEventRecord {
  id: string;
  name: string;
  website: string;
  speakersUrl?: string;
  sponsorsUrl?: string;
  country: string;
  city: string;
  category: string;
  format: string;
  dates: string;
  organizer: string;
  brandFit: "GTN" | "CTE" | "GTN & CTE";
}

interface EditEventModalProps {
  event: EditableEventRecord | null;
  onClose: () => void;
  countries: string[];
  categories: string[];
  defaultReExtractMode: "sponsors" | "speakers" | "both";
  onSaved: (summaryText: string) => Promise<void> | void;
  onError: (errorText: string) => void;
}

const FORMAT_OPTIONS = [
  "Conference",
  "Summit",
  "Expo",
  "Convention",
  "Forum",
  "Festival",
];

export const EditEventModal: React.FC<EditEventModalProps> = ({
  event,
  onClose,
  countries,
  categories,
  defaultReExtractMode,
  onSaved,
  onError,
}) => {
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  const [sponsorsUrl, setSponsorsUrl] = useState("");
  const [speakersUrl, setSpeakersUrl] = useState("");
  const [country, setCountry] = useState("India");
  const [city, setCity] = useState("");
  const [category, setCategory] = useState("Enterprise Technology");
  const [format, setFormat] = useState("Conference");
  const [dates, setDates] = useState("");
  const [organizer, setOrganizer] = useState("");
  const [brandFit, setBrandFit] = useState<"GTN" | "CTE" | "GTN & CTE">(
    "GTN & CTE"
  );
  const [savingMode, setSavingMode] = useState<null | "save" | "reextract">(
    null
  );

  useEffect(() => {
    if (!event) return;
    setName(event.name || "");
    setWebsite(event.website || "");
    setSponsorsUrl(event.sponsorsUrl || "");
    setSpeakersUrl(event.speakersUrl || "");
    setCountry(event.country || "India");
    setCity(event.city || "");
    setCategory(event.category || "Enterprise Technology");
    setFormat(event.format || "Conference");
    setDates(event.dates || "");
    setOrganizer(event.organizer || "");
    setBrandFit(event.brandFit || "GTN & CTE");
  }, [event]);

  if (!event) return null;

  const submitUpdate = async (reExtract: "none" | "sponsors" | "speakers" | "both") => {
    setSavingMode(reExtract === "none" ? "save" : "reextract");
    try {
      const res = await fetch(
        `/api/events-intel/events/${encodeURIComponent(event.id)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            website,
            sponsorsUrl: sponsorsUrl.trim(),
            speakersUrl: speakersUrl.trim(),
            country,
            city,
            category,
            format,
            dates,
            organizer,
            brandFit,
            reExtract,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not update event.");
      }

      const bits: string[] = [];
      if (reExtract === "sponsors" || reExtract === "both") {
        bits.push(`+${data.sponsorsExtracted ?? 0} verified sponsors`);
      }
      if (reExtract === "speakers" || reExtract === "both") {
        bits.push(`+${data.speakersExtracted ?? 0} verified speakers`);
      }

      const summary =
        bits.length > 0
          ? `Updated "${data.event.name}" across both dashboards and re-extracted ${bits.join(" & ")} from the updated website.`
          : `Updated "${data.event.name}" across both Events & Sponsors and Events & Speakers.`;

      notifyCloudDataChanged();
      onClose();
      await onSaved(summary);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to save event changes.");
    } finally {
      setSavingMode(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
          <div>
            <h2 className="text-lg font-extrabold text-slate-950 font-display flex items-center gap-2">
              <Pencil className="h-4 w-4 text-indigo-700" />
              Edit Event Details &amp; Extraction URLs
            </h2>
            <p className="text-[13px] text-slate-600 mt-0.5">
              Changes sync immediately to both Events &amp; Sponsors and Events &amp; Speakers. Update websites to crawl more accurate pages.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
            aria-label="Close edit modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitUpdate("none");
          }}
          className="overflow-y-auto p-6 space-y-4"
        >
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label className="block text-[13px] font-bold text-slate-700 mb-1">
                Event Name *
              </label>
              <input
                required
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[13px] font-bold text-slate-700 mb-1">
                Organizer
              </label>
              <input
                type="text"
                value={organizer}
                onChange={(e) => setOrganizer(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[13px] font-bold text-slate-700 mb-1">
              Official Event Website *
            </label>
            <input
              required
              type="url"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="https://..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label className="block text-[13px] font-bold text-slate-700 mb-1">
                Exact Sponsors / Exhibitors Page URL
              </label>
              <input
                type="url"
                value={sponsorsUrl}
                onChange={(e) => setSponsorsUrl(e.target.value)}
                placeholder="https://event-site.com/sponsors"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[13px] font-bold text-slate-700 mb-1">
                Exact Speakers / Agenda Page URL
              </label>
              <input
                type="url"
                value={speakersUrl}
                onChange={(e) => setSpeakersUrl(e.target.value)}
                placeholder="https://event-site.com/speakers"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            <div>
              <label className="block text-[13px] font-bold text-slate-700 mb-1">
                Country
              </label>
              <select
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900"
              >
                {countries.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[13px] font-bold text-slate-700 mb-1">
                City
              </label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[13px] font-bold text-slate-700 mb-1">
                Dates
              </label>
              <input
                type="text"
                value={dates}
                onChange={(e) => setDates(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            <div>
              <label className="block text-[13px] font-bold text-slate-700 mb-1">
                Technology Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900"
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[13px] font-bold text-slate-700 mb-1">
                Format
              </label>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900"
              >
                {FORMAT_OPTIONS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[13px] font-bold text-slate-700 mb-1">
                Brand Fit
              </label>
              <select
                value={brandFit}
                onChange={(e) =>
                  setBrandFit(e.target.value as "GTN" | "CTE" | "GTN & CTE")
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900"
              >
                <option value="GTN & CTE">GTN &amp; CTE</option>
                <option value="GTN">GTN Only</option>
                <option value="CTE">CTE Only</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[14px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingMode !== null}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[14px] font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-60 cursor-pointer"
            >
              {savingMode === "save" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Save Changes
            </button>
            <button
              type="button"
              disabled={savingMode !== null}
              onClick={() => void submitUpdate(defaultReExtractMode)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              {savingMode === "reextract" ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving &amp; Crawling Updated URL...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  Save &amp; Re-Extract Verified{" "}
                  {defaultReExtractMode === "speakers"
                    ? "Speakers"
                    : defaultReExtractMode === "sponsors"
                      ? "Sponsors"
                      : "Data"}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
