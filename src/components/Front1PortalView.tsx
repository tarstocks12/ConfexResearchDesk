import React, { useState } from "react";
import { CheckCircle2, ArrowUpRight, Copy, Check } from "lucide-react";
import { NavSection, OpsProject, TalExecutive } from "../types/platform";
import { InfoTip } from "./InfoTip";

interface Front1PortalViewProps {
  activeProject: OpsProject;
  projectTal: TalExecutive[];
  onVerifyMilestone: (projectId: string) => void;
  onUpdateTargets: (
    projectId: string,
    milestoneMqlTarget: number,
    milestoneMeetingsTarget: number
  ) => void;
  onNavigate: (section: NavSection) => void;
}

export const Front1PortalView: React.FC<Front1PortalViewProps> = ({
  activeProject,
  projectTal,
  onVerifyMilestone,
  onUpdateTargets,
  onNavigate,
}) => {
  const [copied, setCopied] = useState(false);

  const invited = projectTal.filter((t) =>
    [
      "Invited",
      "Follow-Up Sent",
      "RSVP Confirmed",
      "Attended",
      "MQL Qualified",
      "1-on-1 SQL",
    ].includes(t.outreachStage)
  ).length;
  const rsvps = projectTal.filter((t) =>
    ["RSVP Confirmed", "Attended", "MQL Qualified", "1-on-1 SQL"].includes(
      t.outreachStage
    )
  ).length;
  const mqls = projectTal.filter((t) =>
    ["MQL Qualified", "1-on-1 SQL"].includes(t.outreachStage)
  ).length;
  const sqls = projectTal.filter(
    (t) => t.outreachStage === "1-on-1 SQL"
  ).length;

  const mqlPct = Math.min(
    100,
    Math.round((mqls / Math.max(1, activeProject.front1.milestoneMqlTarget)) * 100)
  );
  const sqlPct = Math.min(
    100,
    Math.round(
      (sqls / Math.max(1, activeProject.front1.milestoneMeetingsTarget)) * 100
    )
  );

  const handleCopyClientReport = () => {
    const summary = [
      `Client Milestone Report — ${activeProject.front1.sponsorName}`,
      `Project: ${activeProject.name} (${activeProject.brand} · ${activeProject.eventFormat})`,
      `Installment ${activeProject.front1.currentMilestone}/3 · Status: ${activeProject.front1.installmentStatus}`,
      `TAL Mapped: ${projectTal.length} | Invited: ${invited} | RSVPs: ${rsvps}`,
      `MQLs Delivered: ${mqls}/${activeProject.front1.milestoneMqlTarget} (${mqlPct}%)`,
      `1-on-1 Meetings (SQLs): ${sqls}/${activeProject.front1.milestoneMeetingsTarget} (${sqlPct}%)`,
    ].join("\n");
    navigator.clipboard.writeText(summary);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Front 1 · Client Milestone Portal
          </h1>
          <InfoTip
            title="Live Paired Reporting"
            text="Sponsor-facing view fed automatically by Front 2 TAL conversions. Sponsors verify MQL delivery and 1-on-1 meeting quality before releasing each 4-month installment."
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleCopyClientReport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[15px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 text-emerald-700" />
                Report Copied
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                Copy Client Update
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => onNavigate("tal")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[15px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            Open Paired Front 2 TAL
            <ArrowUpRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Sponsor Contract Overview */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
          <div className="space-y-1">
            <p className="text-[14px] font-semibold text-indigo-700">
              {activeProject.brand} · {activeProject.eventFormat} ·{" "}
              {activeProject.city}
            </p>
            <h2 className="text-xl font-bold text-slate-900">
              {activeProject.front1.sponsorName}
            </h2>
            <p className="text-[15px] text-slate-600">
              {activeProject.front1.contractModel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[15px] font-semibold text-slate-800">
              Installment {activeProject.front1.currentMilestone} of 3:{" "}
              <span className="text-indigo-700">
                {activeProject.front1.installmentStatus}
              </span>
            </span>
            {activeProject.front1.installmentStatus !== "Verified" && (
              <button
                type="button"
                onClick={() => onVerifyMilestone(activeProject.id)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-[14px] font-semibold text-white hover:bg-emerald-800 cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4" />
                Verify &amp; Advance Milestone
              </button>
            )}
          </div>
        </div>

        {/* 4-Month Milestone Progress Bars + Editable Targets */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[15px] font-semibold text-slate-900">
                  4-Month MQL Target
                </span>
                <InfoTip text="CTE paces 200+ annual MQLs at 70+ verified MQLs per 4-month milestone. Adjust if this client has a custom target." />
              </div>
              <div className="flex items-center gap-1.5 font-mono tabular-nums text-[15px]">
                <strong className="text-slate-900">{mqls}</strong>
                <span>/</span>
                <input
                  type="number"
                  min={1}
                  value={activeProject.front1.milestoneMqlTarget}
                  onChange={(e) =>
                    onUpdateTargets(
                      activeProject.id,
                      Math.max(1, Number(e.target.value) || 1),
                      activeProject.front1.milestoneMeetingsTarget
                    )
                  }
                  aria-label="4-month MQL target"
                  className="w-16 rounded border border-slate-300 px-2 py-0.5 text-right font-semibold text-slate-900"
                />
                <span className="text-slate-600">({mqlPct}%)</span>
              </div>
            </div>
            <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-indigo-700 transition-all"
                style={{ width: `${Math.max(4, mqlPct)}%` }}
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[15px] font-semibold text-slate-900">
                  Curated 1-on-1 Meetings (SQLs)
                </span>
                <InfoTip text="Warm 1-on-1 executive briefings converting TAL relationships into SQL pipeline." />
              </div>
              <div className="flex items-center gap-1.5 font-mono tabular-nums text-[15px]">
                <strong className="text-slate-900">{sqls}</strong>
                <span>/</span>
                <input
                  type="number"
                  min={1}
                  value={activeProject.front1.milestoneMeetingsTarget}
                  onChange={(e) =>
                    onUpdateTargets(
                      activeProject.id,
                      activeProject.front1.milestoneMqlTarget,
                      Math.max(1, Number(e.target.value) || 1)
                    )
                  }
                  aria-label="4-month 1-on-1 meetings target"
                  className="w-16 rounded border border-slate-300 px-2 py-0.5 text-right font-semibold text-slate-900"
                />
                <span className="text-slate-600">({sqlPct}%)</span>
              </div>
            </div>
            <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-700 transition-all"
                style={{ width: `${Math.max(4, sqlPct)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Conversion Funnel Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-4 border-t border-slate-200">
          {[
            { label: "TAL Mapped", value: projectTal.length },
            { label: "Invited", value: invited },
            { label: "RSVPs", value: rsvps },
            { label: "MQL Qualified", value: mqls },
            { label: "1-on-1 SQLs", value: sqls },
          ].map((step) => (
            <div
              key={step.label}
              className="rounded-lg bg-slate-50 border border-slate-200 p-4"
            >
              <p className="text-[14px] font-medium text-slate-600">
                {step.label}
              </p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {step.value}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* 3-Installment Roadmap */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[1, 2, 3].map((num) => {
          const isCurrent = activeProject.front1.currentMilestone === num;
          const isPast =
            activeProject.front1.currentMilestone > num ||
            (num === 3 &&
              activeProject.front1.installmentStatus === "Verified");
          return (
            <div
              key={num}
              className={`rounded-xl border p-5 space-y-2 ${
                isCurrent
                  ? "border-indigo-600 bg-white"
                  : "border-slate-200 bg-white"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[16px] font-bold text-slate-900">
                  Installment {num}
                </span>
                <span
                  className={`text-[14px] font-semibold ${
                    isPast
                      ? "text-emerald-700"
                      : isCurrent
                      ? "text-indigo-700"
                      : "text-slate-500"
                  }`}
                >
                  {isPast
                    ? "Verified"
                    : isCurrent
                    ? activeProject.front1.installmentStatus
                    : "Upcoming"}
                </span>
              </div>
              <p className="text-[14px] text-slate-700 font-mono tabular-nums">
                Months {(num - 1) * 4 + 1}–{num * 4} ·{" "}
                {activeProject.front1.milestoneMqlTarget}+ MQLs ·{" "}
                {activeProject.front1.milestoneMeetingsTarget}+ 1-on-1s
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
};
