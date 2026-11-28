import React, { useState, useEffect } from "react";
import {
  FileText,
  Loader2,
  CheckCircle2,
  Copy,
  Check,
  Trash2,
} from "lucide-react";
import {
  BrandKey,
  EventFormat,
  OpsProject,
  PitchDeck,
  SponsorProspect,
} from "../types/platform";
import { postJson } from "../lib/api";
import { InfoTip } from "./InfoTip";

interface Front1PitchViewProps {
  activeProject: OpsProject;
  pitches: PitchDeck[];
  prefillSponsor?: SponsorProspect | null;
  onClearPrefill?: () => void;
  onAddPitch: (deck: PitchDeck) => void;
  onDeletePitch: (id: string) => void;
  onUpdatePitchApproval: (
    id: string,
    status: "Pending Review" | "Approved" | "Revision Needed"
  ) => void;
}

const FORMATS: EventFormat[] = [
  "Round Table",
  "Webinar",
  "Masterclass",
  "Executive Dinner",
  "Digital Boardroom",
  "Flagship Summit",
  "Bespoke Event",
];

export const Front1PitchView: React.FC<Front1PitchViewProps> = ({
  activeProject,
  pitches,
  prefillSponsor,
  onClearPrefill,
  onAddPitch,
  onDeletePitch,
  onUpdatePitchApproval,
}) => {
  const [sponsorName, setSponsorName] = useState(
    activeProject.front1.sponsorName
  );
  const [brand, setBrand] = useState<BrandKey>(activeProject.brand);
  const [eventFormat, setEventFormat] = useState<EventFormat>(
    activeProject.eventFormat
  );
  const [vertical, setVertical] = useState(activeProject.vertical);
  const [region, setRegion] = useState(activeProject.region);
  const [targetPersonas, setTargetPersonas] = useState(
    activeProject.front2.targetPersonas.join(", ")
  );
  const [commercialNotes, setCommercialNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedPitchId, setSelectedPitchId] = useState<string | null>(
    pitches[0]?.id ?? null
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    setSponsorName(activeProject.front1.sponsorName);
    setBrand(activeProject.brand);
    setEventFormat(activeProject.eventFormat);
    setVertical(activeProject.vertical);
    setRegion(activeProject.region);
    setTargetPersonas(activeProject.front2.targetPersonas.join(", "));
  }, [activeProject.id]);

  useEffect(() => {
    if (prefillSponsor) {
      setSponsorName(prefillSponsor.company);
      setBrand(prefillSponsor.recommendedBrand);
      setEventFormat(prefillSponsor.recommendedFormat);
      setVertical(prefillSponsor.vertical);
      setRegion(prefillSponsor.region);
      setCommercialNotes(prefillSponsor.buyingSignal);
      onClearPrefill?.();
    }
  }, [prefillSponsor, onClearPrefill]);

  const activeDeck =
    pitches.find((p) => p.id === selectedPitchId) ?? pitches[0] ?? null;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const data = await postJson<{
        title: string;
        slides: PitchDeck["slides"];
      }>("/api/ai/generate-pitch", {
        sponsorName,
        vertical,
        region,
        brand,
        eventFormat,
        targetPersonas,
        commercialNotes,
      });

      const deck: PitchDeck = {
        id: `pitch-${Date.now()}`,
        projectId: activeProject.id,
        sponsorName: sponsorName.trim() || "Prospective Sponsor",
        brand,
        eventFormat,
        title: data.title || `${sponsorName} — ${eventFormat} Proposal`,
        createdAt: new Date().toISOString().slice(0, 10),
        approvalStatus: "Pending Review",
        slides: data.slides || [],
      };
      onAddPitch(deck);
      setSelectedPitchId(deck.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate deck.");
    } finally {
      setLoading(false);
    }
  };

  const handleCopyDeck = (deck: PitchDeck) => {
    const text = [
      `${deck.title} (${deck.brand} · ${deck.eventFormat})`,
      "",
      ...deck.slides.flatMap((s) => [
        `## ${s.heading}`,
        ...s.bullets.map((b) => `- ${b}`),
        s.commercialNote ? `Commercial Note: ${s.commercialNote}` : "",
        "",
      ]),
    ].join("\n");
    navigator.clipboard.writeText(text);
    setCopiedId(deck.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="space-y-7">
      <div className="flex items-center gap-2.5">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Front 1 · Pitch Decks
        </h1>
        <InfoTip
          title="Custom Partnership Decks"
          text="Generates tailored 6-slide sponsor proposals for Round Tables, Webinars, Masterclasses, Flagship Summits, or CTE outcome-guaranteed pipeline subscriptions (200+ MQLs / 60+ 1-on-1s)."
        />
      </div>

      {/* Generator Form */}
      <form
        onSubmit={handleGenerate}
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
      >
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-bold text-slate-900">
            Generate Tailored Pitch Deck
          </h2>
          <InfoTip text="Switch between CTE (outcome-guaranteed milestone pipeline) and GTN (flagship conference sponsorship or Black Hat-style turnkey program curation)." />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
              Sponsor / Client Name
            </label>
            <input
              required
              value={sponsorName}
              onChange={(e) => setSponsorName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
            />
          </div>

          <div>
            <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
              Commercial Brand
            </label>
            <select
              value={brand}
              onChange={(e) => setBrand(e.target.value as BrandKey)}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900 bg-white"
            >
              <option value="CTE">
                CTE — Outcome Pipeline (70+ MQLs / 4 mos)
              </option>
              <option value="GTN">
                GTN — Flagship Summit / Turnkey Curation
              </option>
            </select>
          </div>

          <div>
            <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
              Event Format
            </label>
            <select
              value={eventFormat}
              onChange={(e) => setEventFormat(e.target.value as EventFormat)}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900 bg-white"
            >
              {FORMATS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
              Vertical &amp; Region
            </label>
            <input
              value={`${vertical} · ${region}`}
              onChange={(e) => {
                const [v, r] = e.target.value.split("·");
                setVertical((v ?? "").trim());
                if (r !== undefined) setRegion(r.trim());
              }}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
            />
          </div>

          <div>
            <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
              Target Executive Personas
            </label>
            <input
              value={targetPersonas}
              onChange={(e) => setTargetPersonas(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
            />
          </div>

          <div>
            <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
              Client Requirements / Notes
            </label>
            <input
              value={commercialNotes}
              onChange={(e) => setCommercialNotes(e.target.value)}
              placeholder="e.g. BFSI focus, Dubai + Bengaluru"
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
            />
          </div>
        </div>

        <div className="flex items-center justify-end pt-1">
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-700 px-5 py-2.5 text-[15px] font-semibold text-white hover:bg-indigo-800 disabled:opacity-60 cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Building Custom Deck...
              </>
            ) : (
              <>
                <FileText className="h-4 w-4" />
                Build Pitch Deck
              </>
            )}
          </button>
        </div>

        {error && (
          <p className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-[15px] text-red-800">
            {error}
          </p>
        )}
      </form>

      {/* Deck Library & Preview Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 space-y-2.5">
          <h3 className="text-[15px] font-bold text-slate-800">
            Saved Proposals ({pitches.length})
          </h3>
          {pitches.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-5 text-[15px] text-slate-600">
              No pitch decks yet. Build your first proposal above.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
              {pitches.map((deck) => (
                <button
                  key={deck.id}
                  type="button"
                  onClick={() => setSelectedPitchId(deck.id)}
                  className={`w-full text-left p-4 transition-colors cursor-pointer ${
                    activeDeck?.id === deck.id
                      ? "bg-indigo-50/70"
                      : "hover:bg-slate-50"
                  }`}
                >
                  <p className="text-[15px] font-bold text-slate-900">
                    {deck.sponsorName}
                  </p>
                  <p className="text-[14px] text-slate-600 mt-0.5">
                    {deck.brand} · {deck.eventFormat} · {deck.createdAt}
                  </p>
                  <p
                    className={`text-[14px] font-semibold mt-1 ${
                      deck.approvalStatus === "Approved"
                        ? "text-emerald-700"
                        : "text-amber-700"
                    }`}
                  >
                    {deck.approvalStatus}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-8">
          {activeDeck ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
                <div className="space-y-1">
                  <p className="text-[14px] font-semibold text-indigo-700">
                    {activeDeck.brand} · {activeDeck.eventFormat} Proposal
                  </p>
                  <h2 className="text-xl font-bold text-slate-900">
                    {activeDeck.title}
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyDeck(activeDeck)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[14px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    {copiedId === activeDeck.id ? (
                      <>
                        <Check className="h-4 w-4 text-emerald-700" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" />
                        Copy Deck
                      </>
                    )}
                  </button>
                  {activeDeck.approvalStatus !== "Approved" && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdatePitchApproval(activeDeck.id, "Approved")
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-[14px] font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Approve Deck
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onDeletePitch(activeDeck.id)}
                    aria-label="Delete proposal"
                    className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="space-y-5">
                {activeDeck.slides.map((slide, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-5 space-y-2.5"
                  >
                    <h3 className="text-[17px] font-bold text-slate-900">
                      {slide.heading}
                    </h3>
                    <ul className="list-disc pl-5 space-y-1.5 text-[15px] text-slate-800 leading-relaxed">
                      {slide.bullets.map((b, bIdx) => (
                        <li key={bIdx}>{b}</li>
                      ))}
                    </ul>
                    {slide.commercialNote && (
                      <p className="pt-2 text-[14px] font-semibold text-indigo-800">
                        Commercial Highlight: {slide.commercialNote}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-[15px] text-slate-600">
              Select or generate a proposal to review slides.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
