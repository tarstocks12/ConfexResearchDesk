import React, { useState } from "react";
import {
  CheckSquare,
  Square,
  Link2,
  Calendar,
  FileText,
  Send,
  RefreshCw,
  Loader2,
  Briefcase,
  Users,
} from "lucide-react";
import { BrandKey, GtmRoadmapPhase, OpsProject } from "../types/platform";
import { postJson } from "../lib/api";
import { InfoTip } from "./InfoTip";

interface GtmRoadmapVisualizerProps {
  brand: BrandKey;
  activeProject: OpsProject;
  phases: GtmRoadmapPhase[];
  onToggleCheck: (
    phaseId: string,
    front: "front1" | "front2",
    field: "milestoneDone" | "contentDone" | "outreachDone"
  ) => void;
  onReplaceBrandRoadmap: (brand: BrandKey, nextPhases: GtmRoadmapPhase[]) => void;
}

export const GtmRoadmapVisualizer: React.FC<GtmRoadmapVisualizerProps> = ({
  brand,
  activeProject,
  phases,
  onToggleCheck,
  onReplaceBrandRoadmap,
}) => {
  const [selectedPhaseIdx, setSelectedPhaseIdx] = useState<number | "all">(
    "all"
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const brandPhases = phases.filter((p) => p.brand === brand);
  const visiblePhases =
    selectedPhaseIdx === "all"
      ? brandPhases
      : brandPhases[selectedPhaseIdx]
      ? [brandPhases[selectedPhaseIdx]]
      : brandPhases;

  // Completion calculations across both fronts
  const calcTrackCompletion = (
    list: GtmRoadmapPhase[],
    front: "front1" | "front2"
  ) => {
    const total = list.length * 3;
    if (total === 0) return { done: 0, total: 0, pct: 0 };
    let done = 0;
    for (const ph of list) {
      if (ph[front].milestoneDone) done++;
      if (ph[front].contentDone) done++;
      if (ph[front].outreachDone) done++;
    }
    return { done, total, pct: Math.round((done / total) * 100) };
  };

  const f1Stats = calcTrackCompletion(brandPhases, "front1");
  const f2Stats = calcTrackCompletion(brandPhases, "front2");

  const handleRegenerateRoadmap = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await postJson<{
        phases: Array<{
          phaseLabel: string;
          phaseTitle: string;
          alignmentBridge: string;
          front1: {
            marketingMilestone: string;
            contentRelease: string;
            outreachSequence: string;
            kpiTarget: string;
          };
          front2: {
            marketingMilestone: string;
            contentRelease: string;
            outreachSequence: string;
            kpiTarget: string;
          };
        }>;
      }>("/api/ai/generate-gtm-roadmap", {
        projectName: activeProject.name,
        brand,
        eventFormat:
          brand === "GTN" ? "Flagship Conference & Expo" : activeProject.eventFormat,
        vertical: activeProject.vertical,
        region: activeProject.region,
        city: activeProject.city,
        sponsorName: activeProject.front1.sponsorName,
      });

      if (!data.phases || data.phases.length === 0) {
        setError("No roadmap phases returned. Please retry.");
        return;
      }

      const formatted: GtmRoadmapPhase[] = data.phases.map((p, idx) => ({
        id: `rm-${brand.toLowerCase()}-${Date.now()}-${idx}`,
        brand,
        phaseLabel: p.phaseLabel || `Phase ${idx + 1}`,
        phaseTitle: p.phaseTitle || `Execution Phase ${idx + 1}`,
        alignmentBridge: p.alignmentBridge || "",
        front1: {
          ...p.front1,
          milestoneDone: false,
          contentDone: false,
          outreachDone: false,
        },
        front2: {
          ...p.front2,
          milestoneDone: false,
          contentDone: false,
          outreachDone: false,
        },
      }));

      onReplaceBrandRoadmap(brand, formatted);
      setSelectedPhaseIdx("all");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not generate custom roadmap."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      {/* Roadmap Header */}
      <div className="border-b border-slate-200 px-6 py-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-slate-900">
              Synchronized 16-Week Front 1 ↔ Front 2 GTM Roadmap
            </h2>
            <InfoTip
              title="Two-Front Strategic Alignment"
              text="Maps every Marketing Milestone, Content Release Schedule, and Outreach Sequence across Front 1 (Sponsor Acquisition) and Front 2 (Executive TAL Engagement) over one 4-month commercial cycle. Click any task row to mark it complete."
            />
          </div>
          <p className="text-[15px] text-slate-600">
            {brand === "CTE"
              ? "CxO Tech Exchange · Intimate Round Tables, Webinars, Masterclasses & Digital Boardrooms (No Booths)"
              : "Global Tech Nexus · Flagship Conferences, Summits, Exhibitor & Sponsor Booths & Turnkey Curation"}
          </p>
        </div>

        <button
          type="button"
          onClick={handleRegenerateRoadmap}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-[15px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Tailoring Roadmap...
            </>
          ) : (
            <>
              <RefreshCw className="h-4 w-4" />
              Tailor Roadmap to Active Project
            </>
          )}
        </button>
      </div>

      {error && (
        <div className="px-6 pt-4">
          <p className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-[15px] text-red-800">
            {error}
          </p>
        </div>
      )}

      {/* Dual-Track Readiness Bars + Interactive Phase Timeline Bar */}
      <div className="border-b border-slate-200 bg-slate-50/70 px-6 py-5 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[14px]">
              <span className="inline-flex items-center gap-1.5 font-bold text-indigo-900">
                <Briefcase className="h-4 w-4 text-indigo-700" />
                Front 1 Track · Sponsor Acquisition &amp; Revenue
              </span>
              <span className="font-mono tabular-nums font-semibold text-slate-800">
                {f1Stats.done}/{f1Stats.total} ({f1Stats.pct}%)
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className="h-full rounded-full bg-indigo-700 transition-all"
                style={{ width: `${Math.max(3, f1Stats.pct)}%` }}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[14px]">
              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-900">
                <Users className="h-4 w-4 text-emerald-700" />
                Front 2 Track · Executive TAL &amp; Community Momentum
              </span>
              <span className="font-mono tabular-nums font-semibold text-slate-800">
                {f2Stats.done}/{f2Stats.total} ({f2Stats.pct}%)
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-700 transition-all"
                style={{ width: `${Math.max(3, f2Stats.pct)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Phase Filter Axis */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedPhaseIdx("all")}
            className={`rounded-lg px-3.5 py-2 text-[14px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              selectedPhaseIdx === "all"
                ? "bg-slate-900 text-white"
                : "bg-white border border-slate-300 text-slate-700 hover:bg-slate-100"
            }`}
          >
            All 16 Weeks
          </button>
          {brandPhases.map((phase, idx) => (
            <button
              key={phase.id}
              type="button"
              onClick={() => setSelectedPhaseIdx(idx)}
              className={`rounded-lg px-3.5 py-2 text-[14px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                selectedPhaseIdx === idx
                  ? "bg-slate-900 text-white"
                  : "bg-white border border-slate-300 text-slate-700 hover:bg-slate-100"
              }`}
            >
              {phase.phaseLabel}
            </button>
          ))}
        </div>
      </div>

      {/* Synchronized Phase Swimlanes */}
      <div className="divide-y divide-slate-200">
        {visiblePhases.map((phase) => (
          <div key={phase.id} className="p-6 space-y-5">
            {/* Phase Title + Alignment Bridge */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-lg font-bold text-slate-900">
                  {phase.phaseLabel} — {phase.phaseTitle}
                </h3>
              </div>

              <div className="flex items-start gap-2.5 rounded-lg bg-slate-50 border border-slate-200 px-4 py-3">
                <Link2 className="h-4 w-4 text-slate-600 shrink-0 mt-1" />
                <p className="text-[15px] text-slate-800 leading-snug">
                  <strong className="text-slate-950">Strategic Alignment:</strong>{" "}
                  {phase.alignmentBridge}
                </p>
              </div>
            </div>

            {/* Dual-Front Columns */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Front 1 Swimlane */}
              <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/20 p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-indigo-100 pb-3">
                  <span className="text-[15px] font-bold text-indigo-900">
                    Front 1 · Sponsor Acquisition
                  </span>
                  <span className="text-[13px] font-mono tabular-nums font-semibold text-indigo-800">
                    KPI: {phase.front1.kpiTarget}
                  </span>
                </div>

                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() =>
                      onToggleCheck(phase.id, "front1", "milestoneDone")
                    }
                    className="w-full text-left flex items-start gap-3 rounded-lg p-2 hover:bg-white/80 transition-colors cursor-pointer"
                  >
                    {phase.front1.milestoneDone ? (
                      <CheckSquare className="h-5 w-5 text-indigo-700 shrink-0 mt-0.5" />
                    ) : (
                      <Square className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="inline-flex items-center gap-1.5 text-[13px] font-bold text-indigo-800">
                        <Calendar className="h-3.5 w-3.5" />
                        Marketing Milestone
                      </p>
                      <p
                        className={`text-[15px] mt-0.5 leading-snug ${
                          phase.front1.milestoneDone
                            ? "line-through text-slate-500"
                            : "text-slate-900"
                        }`}
                      >
                        {phase.front1.marketingMilestone}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onToggleCheck(phase.id, "front1", "contentDone")
                    }
                    className="w-full text-left flex items-start gap-3 rounded-lg p-2 hover:bg-white/80 transition-colors cursor-pointer"
                  >
                    {phase.front1.contentDone ? (
                      <CheckSquare className="h-5 w-5 text-indigo-700 shrink-0 mt-0.5" />
                    ) : (
                      <Square className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="inline-flex items-center gap-1.5 text-[13px] font-bold text-indigo-800">
                        <FileText className="h-3.5 w-3.5" />
                        Content Release Schedule
                      </p>
                      <p
                        className={`text-[15px] mt-0.5 leading-snug ${
                          phase.front1.contentDone
                            ? "line-through text-slate-500"
                            : "text-slate-900"
                        }`}
                      >
                        {phase.front1.contentRelease}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onToggleCheck(phase.id, "front1", "outreachDone")
                    }
                    className="w-full text-left flex items-start gap-3 rounded-lg p-2 hover:bg-white/80 transition-colors cursor-pointer"
                  >
                    {phase.front1.outreachDone ? (
                      <CheckSquare className="h-5 w-5 text-indigo-700 shrink-0 mt-0.5" />
                    ) : (
                      <Square className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="inline-flex items-center gap-1.5 text-[13px] font-bold text-indigo-800">
                        <Send className="h-3.5 w-3.5" />
                        Outreach Sequence
                      </p>
                      <p
                        className={`text-[15px] mt-0.5 leading-snug ${
                          phase.front1.outreachDone
                            ? "line-through text-slate-500"
                            : "text-slate-900"
                        }`}
                      >
                        {phase.front1.outreachSequence}
                      </p>
                    </div>
                  </button>
                </div>
              </div>

              {/* Front 2 Swimlane */}
              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/20 p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-emerald-100 pb-3">
                  <span className="text-[15px] font-bold text-emerald-900">
                    Front 2 · Executive TAL Engagement
                  </span>
                  <span className="text-[13px] font-mono tabular-nums font-semibold text-emerald-800">
                    KPI: {phase.front2.kpiTarget}
                  </span>
                </div>

                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() =>
                      onToggleCheck(phase.id, "front2", "milestoneDone")
                    }
                    className="w-full text-left flex items-start gap-3 rounded-lg p-2 hover:bg-white/80 transition-colors cursor-pointer"
                  >
                    {phase.front2.milestoneDone ? (
                      <CheckSquare className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" />
                    ) : (
                      <Square className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="inline-flex items-center gap-1.5 text-[13px] font-bold text-emerald-800">
                        <Calendar className="h-3.5 w-3.5" />
                        Marketing Milestone
                      </p>
                      <p
                        className={`text-[15px] mt-0.5 leading-snug ${
                          phase.front2.milestoneDone
                            ? "line-through text-slate-500"
                            : "text-slate-900"
                        }`}
                      >
                        {phase.front2.marketingMilestone}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onToggleCheck(phase.id, "front2", "contentDone")
                    }
                    className="w-full text-left flex items-start gap-3 rounded-lg p-2 hover:bg-white/80 transition-colors cursor-pointer"
                  >
                    {phase.front2.contentDone ? (
                      <CheckSquare className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" />
                    ) : (
                      <Square className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="inline-flex items-center gap-1.5 text-[13px] font-bold text-emerald-800">
                        <FileText className="h-3.5 w-3.5" />
                        Content Release Schedule
                      </p>
                      <p
                        className={`text-[15px] mt-0.5 leading-snug ${
                          phase.front2.contentDone
                            ? "line-through text-slate-500"
                            : "text-slate-900"
                        }`}
                      >
                        {phase.front2.contentRelease}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onToggleCheck(phase.id, "front2", "outreachDone")
                    }
                    className="w-full text-left flex items-start gap-3 rounded-lg p-2 hover:bg-white/80 transition-colors cursor-pointer"
                  >
                    {phase.front2.outreachDone ? (
                      <CheckSquare className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" />
                    ) : (
                      <Square className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="inline-flex items-center gap-1.5 text-[13px] font-bold text-emerald-800">
                        <Send className="h-3.5 w-3.5" />
                        Outreach Sequence
                      </p>
                      <p
                        className={`text-[15px] mt-0.5 leading-snug ${
                          phase.front2.outreachDone
                            ? "line-through text-slate-500"
                            : "text-slate-900"
                        }`}
                      >
                        {phase.front2.outreachSequence}
                      </p>
                    </div>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};
