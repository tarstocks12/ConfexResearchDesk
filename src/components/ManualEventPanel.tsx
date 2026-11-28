import React, { useState } from "react";
import { Plus, Loader2, X, Sparkles } from "lucide-react";
import { postJson } from "../lib/api";

interface ManualEventPanelProps {
  open: boolean;
  onClose: () => void;
  countries: string[];
  categories: string[];
  defaultExtractMode: "both" | "sponsors" | "speakers";
  onSuccess: (summaryText: string) => Promise<void> | void;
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

export const ManualEventPanel: React.FC<ManualEventPanelProps> = ({
  open,
  onClose,
  countries,
  categories,
  defaultExtractMode,
  onSuccess,
  onError,
}) => {
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  const [sponsorsUrl, setSponsorsUrl] = useState("");
  const [speakersUrl, setSpeakersUrl] = useState("");
  const [country, setCountry] = useState(countries[0] || "India");
  const [city, setCity] = useState("");
  const [category, setCategory] = useState(
    categories[0] || "Enterprise Technology"
  );
  const [format, setFormat] = useState("Conference");
  const [dates, setDates] = useState("");
  const [organizer, setOrganizer] = useState("");
  const [brandFit, setBrandFit] = useState<"GTN & CTE" | "GTN" | "CTE">(
    "GTN & CTE"
  );
  const [autoExtract, setAutoExtract] = useState<
    "both" | "sponsors" | "speakers" | "none"
  >(defaultExtractMode);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const data = await postJson<{
        added: { id: string; name: string };
        sponsorsExtracted?: number;
        speakersExtracted?: number;
      }>("/api/events-intel/add-event", {
        name,
        website,
        sponsorsUrl: sponsorsUrl.trim() || undefined,
        speakersUrl: speakersUrl.trim() || undefined,
        country,
        city: city.trim() || country,
        category,
        format,
        dates: dates.trim() || "2026 / 2027",
        organizer: organizer.trim() || "Official Organizer",
        brandFit,
        autoExtract,
      });

      const extractBits: string[] = [];
      if (autoExtract === "both" || autoExtract === "sponsors") {
        extractBits.push(`${data.sponsorsExtracted ?? 0} verified sponsors`);
      }
      if (autoExtract === "both" || autoExtract === "speakers") {
        extractBits.push(`${data.speakersExtracted ?? 0} verified speakers`);
      }

      const msg =
        extractBits.length > 0
          ? `Added "${data.added.name}" to both Events & Sponsors and Events & Speakers and auto-extracted ${extractBits.join(" & ")} from its official website.`
          : `Added "${data.added.name}" to both Events & Sponsors and Events & Speakers.`;

      setName("");
      setWebsite("");
      setSponsorsUrl("");
      setSpeakersUrl("");
      setCity("");
      setDates("");
      setOrganizer("");
      onClose();
      await onSuccess(msg);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not add event.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-xl border border-indigo-200 bg-white shadow-sm overflow-hidden">
      <div className="flex items-center justify-between border-b border-indigo-100 bg-indigo-50/70 px-5 py-3.5">
        <div>
          <h3 className="text-[16px] font-extrabold text-slate-950 font-display flex items-center gap-2">
            <Plus className="h-4 w-4 text-indigo-700" />
            Add Event Manually (Synced Across Events &amp; Sponsors + Events &amp; Speakers)
          </h3>
          <p className="text-[13px] text-slate-600 mt-0.5">
            Provide the official event website (and optional direct /sponsors or /speakers page) to automatically crawl and verify real-world data.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-slate-500 hover:bg-white hover:text-slate-900 cursor-pointer"
          aria-label="Collapse manual event panel"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-5 space-y-4">
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
          <div>
            <label className="block text-[13px] font-bold text-slate-700 mb-1">
              Event Name *
            </label>
            <input
              required
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Cloud & Cyber Security Expo Singapore 2026"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900 focus:border-slate-900 focus:outline-none"
            />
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
              placeholder="https://www.official-event-site.com"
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
              placeholder="e.g. Informa Tech / CloserStill Media"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          <div>
            <label className="block text-[13px] font-bold text-slate-700 mb-1">
              Direct Sponsors / Exhibitors Page URL (Optional)
            </label>
            <input
              type="url"
              value={sponsorsUrl}
              onChange={(e) => setSponsorsUrl(e.target.value)}
              placeholder="https://www.official-event-site.com/sponsors"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[13px] font-bold text-slate-700 mb-1">
              Direct Speakers / Agenda Page URL (Optional)
            </label>
            <input
              type="url"
              value={speakersUrl}
              onChange={(e) => setSpeakersUrl(e.target.value)}
              placeholder="https://www.official-event-site.com/speakers"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="block text-[13px] font-bold text-slate-700 mb-1">
              Country *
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
              placeholder="e.g. Bengaluru / Dubai"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900"
            />
          </div>

          <div>
            <label className="block text-[13px] font-bold text-slate-700 mb-1">
              Technology Category *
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
              Event Dates
            </label>
            <input
              type="text"
              value={dates}
              onChange={(e) => setDates(e.target.value)}
              placeholder="e.g. Oct 14–16, 2026"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3.5">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <label className="text-[13px] font-bold text-slate-700">
                Brand Fit:
              </label>
              <select
                value={brandFit}
                onChange={(e) =>
                  setBrandFit(e.target.value as "GTN & CTE" | "GTN" | "CTE")
                }
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[13px] font-semibold text-slate-800"
              >
                <option value="GTN & CTE">GTN &amp; CTE</option>
                <option value="GTN">GTN Only</option>
                <option value="CTE">CTE Only</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-[13px] font-bold text-slate-700">
                Auto-Extract From Website:
              </label>
              <select
                value={autoExtract}
                onChange={(e) =>
                  setAutoExtract(
                    e.target.value as "both" | "sponsors" | "speakers" | "none"
                  )
                }
                className="rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-[13px] font-semibold text-indigo-950"
              >
                <option value="both">Sponsors &amp; Speakers</option>
                <option value="sponsors">Sponsors Only</option>
                <option value="speakers">Speakers Only</option>
                <option value="none">Save Event Only (Extract Later)</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[14px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving &amp; Crawling Website...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  Save Event{autoExtract !== "none" ? " & Extract Verified Data" : ""}
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
