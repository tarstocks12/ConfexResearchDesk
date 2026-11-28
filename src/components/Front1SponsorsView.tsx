import React, { useState, useEffect } from "react";
import {
  Search,
  Download,
  Plus,
  Mail,
  Link2,
  Loader2,
  FileText,
  Trash2,
  Copy,
  Check,
} from "lucide-react";
import {
  BrandKey,
  EventFormat,
  OpsProject,
  SponsorProspect,
  SponsorStage,
} from "../types/platform";
import { downloadCsv, postJson } from "../lib/api";
import { InfoTip } from "./InfoTip";

interface Front1SponsorsViewProps {
  activeProject: OpsProject;
  sponsors: SponsorProspect[];
  onAddSponsors: (items: SponsorProspect[]) => void;
  onUpdateSponsorStage: (id: string, stage: SponsorStage) => void;
  onDeleteSponsor: (id: string) => void;
  onPromoteSponsorToProject: (sponsor: SponsorProspect) => void;
  onStartPitchForSponsor: (sponsor: SponsorProspect) => void;
}

const STAGES: SponsorStage[] = [
  "Discovered",
  "Approved",
  "Pitch Sent",
  "Negotiating",
  "Won",
];

const FORMATS: EventFormat[] = [
  "Round Table",
  "Webinar",
  "Masterclass",
  "Executive Dinner",
  "Digital Boardroom",
  "Flagship Summit",
  "Bespoke Event",
];

interface OutreachDraft {
  touch1Subject: string;
  touch1Body: string;
  linkedinNote: string;
  followUpSubject: string;
  followUpBody: string;
}

export const Front1SponsorsView: React.FC<Front1SponsorsViewProps> = ({
  activeProject,
  sponsors,
  onAddSponsors,
  onUpdateSponsorStage,
  onDeleteSponsor,
  onPromoteSponsorToProject,
  onStartPitchForSponsor,
}) => {
  const [vertical, setVertical] = useState(
    activeProject.vertical || "Cybersecurity & AI"
  );
  const [region, setRegion] = useState(activeProject.region || "APAC & MEA");
  const [eventFormat, setEventFormat] = useState<EventFormat>(
    activeProject.eventFormat || "Round Table"
  );
  const [focusNotes, setFocusNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [filterText, setFilterText] = useState("");
  const [showManual, setShowManual] = useState(false);
  const [manualCompany, setManualCompany] = useState("");
  const [manualDecisionMaker, setManualDecisionMaker] = useState("");
  const [manualRole, setManualRole] = useState("Field Marketing Director");
  const [manualSignal, setManualSignal] = useState("");
  const [manualBrand, setManualBrand] = useState<BrandKey>("CTE");
  const [copiedTouch, setCopiedTouch] = useState<string | null>(null);

  const [outreachModal, setOutreachModal] = useState<{
    sponsor: SponsorProspect;
    loading: boolean;
    draft?: OutreachDraft;
    error?: string;
  } | null>(null);

  useEffect(() => {
    setVertical(activeProject.vertical || "Cybersecurity & AI");
    setRegion(activeProject.region || "APAC & MEA");
    setEventFormat(activeProject.eventFormat || "Round Table");
  }, [
    activeProject.id,
    activeProject.vertical,
    activeProject.region,
    activeProject.eventFormat,
  ]);

  const visibleSponsors = sponsors.filter((s) => {
    const q = filterText.trim().toLowerCase();
    if (!q) return true;
    return (
      s.company.toLowerCase().includes(q) ||
      s.vertical.toLowerCase().includes(q) ||
      s.region.toLowerCase().includes(q) ||
      s.decisionMaker.toLowerCase().includes(q)
    );
  });

  const handleDiscover = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const data = await postJson<{
        prospects: Array<Partial<SponsorProspect>>;
      }>("/api/ai/discover-sponsors", {
        vertical,
        region,
        eventFormat,
        count: 5,
        focusNotes,
      });

      const created: SponsorProspect[] = (data.prospects || []).map(
        (p, idx) => ({
          id: `sp-${Date.now()}-${idx}`,
          projectId: activeProject.id,
          company: p.company || "Unnamed Vendor",
          vertical: p.vertical || vertical,
          region: p.region || region,
          decisionMaker: p.decisionMaker || "Marketing Leadership Desk",
          role: p.role || "Field Marketing / ABM Lead",
          emailPattern: p.emailPattern || "firstname.lastname@company.com",
          buyingSignal: p.buyingSignal || "Active APAC/MEA enterprise growth.",
          recommendedBrand: p.recommendedBrand === "GTN" ? "GTN" : "CTE",
          recommendedFormat: eventFormat,
          fitTier: p.fitTier === "Medium" ? "Medium" : "High",
          stage: "Discovered",
        })
      );

      if (created.length === 0) {
        setError(
          "No prospects returned. Try broadening the vertical or region."
        );
      } else {
        onAddSponsors(created);
        setSuccessMsg(
          `Added ${created.length} new sponsor prospects to your Front 1 database.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Discovery failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleManualAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCompany.trim()) return;
    onAddSponsors([
      {
        id: `sp-${Date.now()}`,
        projectId: activeProject.id,
        company: manualCompany.trim(),
        vertical,
        region,
        decisionMaker: manualDecisionMaker.trim() || "Marketing Lead",
        role: manualRole.trim() || "Field Marketing",
        emailPattern: `first.last@${manualCompany
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "")}.com`,
        buyingSignal:
          manualSignal.trim() || "Added manually to Front 1 pipeline.",
        recommendedBrand: manualBrand,
        recommendedFormat: eventFormat,
        fitTier: "High",
        stage: "Discovered",
      },
    ]);
    setManualCompany("");
    setManualDecisionMaker("");
    setManualSignal("");
    setShowManual(false);
  };

  const handleDraftOutreach = async (sponsor: SponsorProspect) => {
    setOutreachModal({ sponsor, loading: true });
    try {
      const draft = await postJson<OutreachDraft>("/api/ai/generate-outreach", {
        front: "Front 1",
        recipientName: sponsor.decisionMaker,
        recipientRole: sponsor.role,
        company: sponsor.company,
        eventFormat: sponsor.recommendedFormat,
        topicOrSignal: sponsor.buyingSignal,
        brand: sponsor.recommendedBrand,
      });
      setOutreachModal({ sponsor, loading: false, draft });
    } catch (err) {
      setOutreachModal({
        sponsor,
        loading: false,
        error: err instanceof Error ? err.message : "Could not draft sequence.",
      });
    }
  };

  const copyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedTouch(key);
    setTimeout(() => setCopiedTouch(null), 1500);
  };

  const handleExportCsv = () => {
    downloadCsv(
      "gtn-cte-sponsor-prospects.csv",
      [
        "Company",
        "Vertical",
        "Region",
        "Decision Maker",
        "Role",
        "Email Pattern",
        "Buying Signal",
        "Brand",
        "Format",
        "Stage",
      ],
      visibleSponsors.map((s) => [
        s.company,
        s.vertical,
        s.region,
        s.decisionMaker,
        s.role,
        s.emailPattern,
        s.buyingSignal,
        s.recommendedBrand,
        s.recommendedFormat,
        s.stage,
      ])
    );
  };

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Front 1 · Sponsor Prospects
          </h1>
          <InfoTip
            title="Net-New Sponsor Database"
            text="Builds a fresh database of paying B2B tech sponsors from enterprise buying signals — zero legacy database or external MCP tools required."
          />
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[15px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Add Manual
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[15px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Standalone AI Discovery Panel */}
      <form
        onSubmit={handleDiscover}
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
      >
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-bold text-slate-900">
            Discover Net-New Sponsor Prospects
          </h2>
          <InfoTip
            title="Standalone Market Discovery"
            text="Finds enterprise tech vendors expanding in your target region and recommends the ideal GTN or CTE event format."
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
              Tech Vertical
            </label>
            <input
              value={vertical}
              onChange={(e) => setVertical(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
              placeholder="AI, Cloud, Cybersecurity, FinTech"
            />
          </div>

          <div>
            <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
              Region
            </label>
            <input
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
              placeholder="India, UAE, Singapore, KSA"
            />
          </div>

          <div>
            <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
              Event Format Offer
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
              Optional Signal Filter
            </label>
            <input
              value={focusNotes}
              onChange={(e) => setFocusNotes(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
              placeholder="e.g. Series B+, GITEX sponsors"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <p className="text-[14px] text-slate-600">
            Active Project:{" "}
            <strong className="text-slate-900">{activeProject.name}</strong>
          </p>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-700 px-5 py-2.5 text-[15px] font-semibold text-white hover:bg-indigo-800 disabled:opacity-60 cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Discovering Sponsors...
              </>
            ) : (
              <>
                <Search className="h-4 w-4" />
                Find 5 New Sponsors
              </>
            )}
          </button>
        </div>

        {error && (
          <p className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-[15px] text-red-800">
            {error}
          </p>
        )}

        {successMsg && (
          <p className="rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-3 text-[15px] text-emerald-900 font-medium">
            {successMsg}
          </p>
        )}
      </form>

      {/* Manual Entry Form */}
      {showManual && (
        <form
          onSubmit={handleManualAdd}
          className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
        >
          <h3 className="text-lg font-bold text-slate-900">
            Add Sponsor Manually
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <input
              required
              value={manualCompany}
              onChange={(e) => setManualCompany(e.target.value)}
              placeholder="Vendor Company Name"
              className="rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px]"
            />
            <input
              value={manualDecisionMaker}
              onChange={(e) => setManualDecisionMaker(e.target.value)}
              placeholder="Decision Maker Name"
              className="rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px]"
            />
            <input
              value={manualRole}
              onChange={(e) => setManualRole(e.target.value)}
              placeholder="Title (e.g. Head of ABM)"
              className="rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px]"
            />
            <select
              value={manualBrand}
              onChange={(e) => setManualBrand(e.target.value as BrandKey)}
              className="rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] bg-white"
            >
              <option value="CTE">Recommended: CTE</option>
              <option value="GTN">Recommended: GTN</option>
            </select>
            <input
              value={manualSignal}
              onChange={(e) => setManualSignal(e.target.value)}
              placeholder="Buying signal or notes"
              className="sm:col-span-2 lg:col-span-3 rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px]"
            />
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-4 py-2.5 text-[15px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              Save Prospect
            </button>
          </div>
        </form>
      )}

      {/* Search & Prospects Table */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter sponsors by company, region, or vertical..."
            className="w-full sm:w-96 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-[15px] text-slate-900"
          />
          <span className="text-[14px] font-mono tabular-nums text-slate-600">
            Showing {visibleSponsors.length} prospects
          </span>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[14px] font-semibold text-slate-700">
                <th className="py-3.5 px-5">Vendor &amp; Signal</th>
                <th className="py-3.5 px-4">Decision Maker</th>
                <th className="py-3.5 px-4">Offer Fit</th>
                <th className="py-3.5 px-4">Stage</th>
                <th className="py-3.5 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-[15px]">
              {visibleSponsors.map((sp) => (
                <tr key={sp.id} className="hover:bg-slate-50/70 align-top">
                  <td className="py-4 px-5 max-w-sm">
                    <div className="font-semibold text-slate-900">
                      {sp.company}
                    </div>
                    <div className="text-[14px] text-slate-600 mt-0.5">
                      {sp.vertical} · {sp.region}
                    </div>
                    <p className="text-[14px] text-slate-700 mt-1.5 leading-snug">
                      {sp.buyingSignal}
                    </p>
                  </td>
                  <td className="py-4 px-4">
                    <div className="font-medium text-slate-900">
                      {sp.decisionMaker}
                    </div>
                    <div className="text-[14px] text-slate-600">{sp.role}</div>
                    <div className="text-[13px] font-mono text-slate-500 mt-1">
                      {sp.emailPattern}
                    </div>
                  </td>
                  <td className="py-4 px-4 whitespace-nowrap">
                    <div className="font-semibold text-indigo-800">
                      {sp.recommendedBrand} · {sp.recommendedFormat}
                    </div>
                    <div className="text-[14px] text-slate-600">
                      {sp.fitTier} Fit
                    </div>
                  </td>
                  <td className="py-4 px-4">
                    <select
                      value={sp.stage}
                      onChange={(e) =>
                        onUpdateSponsorStage(
                          sp.id,
                          e.target.value as SponsorStage
                        )
                      }
                      aria-label={`Stage for ${sp.company}`}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[14px] font-medium text-slate-900"
                    >
                      {STAGES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-4 px-5 text-right whitespace-nowrap">
                    <div className="inline-flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => handleDraftOutreach(sp)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[14px] font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                      >
                        <Mail className="h-4 w-4" />
                        Outreach
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartPitchForSponsor(sp)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-[14px] font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer"
                      >
                        <FileText className="h-4 w-4" />
                        Pitch
                      </button>
                      <button
                        type="button"
                        onClick={() => onPromoteSponsorToProject(sp)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[14px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                      >
                        <Link2 className="h-4 w-4" />
                        Pair Project
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSponsor(sp.id)}
                        aria-label={`Delete ${sp.company}`}
                        className="inline-flex items-center justify-center rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Sponsor Outreach Modal */}
      {outreachModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xl max-h-[90vh] overflow-y-auto space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-bold text-slate-900">
                Front 1 Outreach · {outreachModal.sponsor.company}
              </h3>
              <button
                type="button"
                onClick={() => setOutreachModal(null)}
                className="rounded-lg px-3 py-1.5 text-[15px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Close
              </button>
            </div>

            {outreachModal.loading ? (
              <div className="flex items-center gap-3 py-10 text-[16px] text-slate-700">
                <Loader2 className="h-5 w-5 animate-spin text-indigo-700" />
                Drafting tailored sponsor outreach sequence...
              </div>
            ) : outreachModal.error ? (
              <p className="text-[15px] text-red-700">{outreachModal.error}</p>
            ) : outreachModal.draft ? (
              <div className="space-y-5 text-[15px]">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold text-indigo-800">
                      Touch 1 · Email
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          "t1",
                          `Subject: ${outreachModal.draft!.touch1Subject}\n\n${outreachModal.draft!.touch1Body}`
                        )
                      }
                      className="inline-flex items-center gap-1 text-[14px] font-semibold text-slate-700 hover:text-indigo-700 cursor-pointer"
                    >
                      {copiedTouch === "t1" ? (
                        <Check className="h-4 w-4 text-emerald-700" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                      {copiedTouch === "t1" ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <p className="font-semibold text-slate-900">
                    Subject: {outreachModal.draft.touch1Subject}
                  </p>
                  <p className="whitespace-pre-line rounded-lg bg-slate-50 border border-slate-200 p-4 text-slate-800 leading-relaxed">
                    {outreachModal.draft.touch1Body}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold text-indigo-800">
                      Touch 2 · LinkedIn Note
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        copyText("t2", outreachModal.draft!.linkedinNote)
                      }
                      className="inline-flex items-center gap-1 text-[14px] font-semibold text-slate-700 hover:text-indigo-700 cursor-pointer"
                    >
                      {copiedTouch === "t2" ? (
                        <Check className="h-4 w-4 text-emerald-700" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                      {copiedTouch === "t2" ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <p className="whitespace-pre-line rounded-lg bg-slate-50 border border-slate-200 p-4 text-slate-800 leading-relaxed">
                    {outreachModal.draft.linkedinNote}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold text-indigo-800">
                      Touch 3 · Follow-Up Email
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          "t3",
                          `Subject: ${outreachModal.draft!.followUpSubject}\n\n${outreachModal.draft!.followUpBody}`
                        )
                      }
                      className="inline-flex items-center gap-1 text-[14px] font-semibold text-slate-700 hover:text-indigo-700 cursor-pointer"
                    >
                      {copiedTouch === "t3" ? (
                        <Check className="h-4 w-4 text-emerald-700" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                      {copiedTouch === "t3" ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <p className="font-semibold text-slate-900">
                    Subject: {outreachModal.draft.followUpSubject}
                  </p>
                  <p className="whitespace-pre-line rounded-lg bg-slate-50 border border-slate-200 p-4 text-slate-800 leading-relaxed">
                    {outreachModal.draft.followUpBody}
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
};
