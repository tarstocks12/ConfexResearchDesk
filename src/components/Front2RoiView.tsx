import React, { useState } from "react";
import { BarChart3, Loader2, Copy, Check } from "lucide-react";
import { OpsProject, PostEventReport, TalExecutive } from "../types/platform";
import { postJson } from "../lib/api";
import { InfoTip } from "./InfoTip";

interface Front2RoiViewProps {
  activeProject: OpsProject;
  projectTal: TalExecutive[];
  reports: PostEventReport[];
  onAddReport: (report: PostEventReport) => void;
}

export const Front2RoiView: React.FC<Front2RoiViewProps> = ({
  activeProject,
  projectTal,
  reports,
  onAddReport,
}) => {
  const [notes, setNotes] = useState(
    "Strong CISO attendance across BFSI accounts; attendees requested a deeper follow-up on AI security governance and zero-trust identity."
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const totalTal = projectTal.length;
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

  const latestReport = reports[0] ?? null;

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const data = await postJson<{
        executiveSummary: string;
        milestoneVerdict: string;
        keyInsights: string[];
        optimizations: string[];
        upsellAngles: string[];
      }>("/api/ai/analyze-post-event", {
        projectName: activeProject.name,
        sponsorName: activeProject.front1.sponsorName,
        eventFormat: activeProject.eventFormat,
        city: activeProject.city,
        metrics: {
          talMapped: totalTal,
          rsvps,
          mqlsDelivered: mqls,
          mqlMilestoneTarget: activeProject.front1.milestoneMqlTarget,
          oneOnOneSqls: sqls,
          oneOnOneTarget: activeProject.front1.milestoneMeetingsTarget,
        },
        qualitativeNotes: notes,
      });

      onAddReport({
        id: `rep-${Date.now()}`,
        projectId: activeProject.id,
        generatedAt: new Date().toISOString().slice(0, 10),
        ...data,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Analysis failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleCopyReport = (report: PostEventReport) => {
    const text = [
      `Post-Event ROI Report — ${activeProject.name} (${report.generatedAt})`,
      "",
      `Executive Summary: ${report.executiveSummary}`,
      `Milestone Verdict: ${report.milestoneVerdict}`,
      "",
      "Performance Insights:",
      ...report.keyInsights.map((i) => `- ${i}`),
      "",
      "Next-Cycle Optimizations:",
      ...report.optimizations.map((i) => `- ${i}`),
      "",
      "Front 1 Renewal & Upsell Angles:",
      ...report.upsellAngles.map((i) => `- ${i}`),
    ].join("\n");
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-7">
      <div className="flex items-center gap-2.5">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Front 2 · Post-Event ROI &amp; Optimization
        </h1>
        <InfoTip
          title="Closed-Loop Intelligence"
          text="Combines Front 2 attendance and conversion numbers with qualitative room notes to produce a sponsor ROI report, next-quarter city/format optimizations, and Front 1 renewal angles."
        />
      </div>

      {/* Live Metrics Snapshot */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "TAL Mapped", value: totalTal },
          { label: "Confirmed RSVPs", value: rsvps },
          { label: "MQLs Delivered", value: mqls },
          { label: "1-on-1 SQLs", value: sqls },
        ].map((metric) => (
          <div
            key={metric.label}
            className="rounded-xl border border-slate-200 bg-white p-5"
          >
            <p className="text-[14px] font-medium text-slate-600">
              {metric.label}
            </p>
            <p className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {metric.value}
            </p>
          </div>
        ))}
      </div>

      {/* Analysis Input */}
      <form
        onSubmit={handleAnalyze}
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
      >
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-bold text-slate-900">
            Run Post-Event Analysis
          </h2>
          <InfoTip text="Add room feedback, moderator takeaways, or buyer intent signals from the event to tailor the report." />
        </div>
        <textarea
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="w-full rounded-lg border border-slate-300 p-3.5 text-[15px] text-slate-900 leading-relaxed"
          placeholder="Enter moderator takeaways, attendee sentiment, and commercial intent notes..."
        />
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-[15px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Synthesizing ROI Report...
              </>
            ) : (
              <>
                <BarChart3 className="h-4 w-4" />
                Generate Post-Event Report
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

      {/* Report Output */}
      {latestReport ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <p className="text-[14px] font-semibold text-emerald-700">
                Generated {latestReport.generatedAt} · {activeProject.name}
              </p>
              <h2 className="text-xl font-bold text-slate-900 mt-1">
                Executive ROI Summary
              </h2>
            </div>
            <button
              type="button"
              onClick={() => handleCopyReport(latestReport)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[14px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 text-emerald-700" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  Copy Report
                </>
              )}
            </button>
          </div>

          <p className="text-[16px] text-slate-800 leading-relaxed">
            {latestReport.executiveSummary}
          </p>

          <div className="rounded-lg bg-slate-50 border border-slate-200 p-4">
            <p className="text-[14px] font-semibold text-slate-700">
              Milestone Installment Verdict
            </p>
            <p className="text-[15px] font-medium text-slate-900 mt-1">
              {latestReport.milestoneVerdict}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-2">
              <h3 className="text-[16px] font-bold text-slate-900">
                Performance Insights
              </h3>
              <ul className="list-disc pl-5 space-y-1.5 text-[15px] text-slate-800">
                {latestReport.keyInsights.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>

            <div className="space-y-2">
              <h3 className="text-[16px] font-bold text-slate-900">
                Next-Cycle Optimizations
              </h3>
              <ul className="list-disc pl-5 space-y-1.5 text-[15px] text-slate-800">
                {latestReport.optimizations.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>

            <div className="space-y-2">
              <h3 className="text-[16px] font-bold text-indigo-900">
                Front 1 Renewal &amp; Upsell Angles
              </h3>
              <ul className="list-disc pl-5 space-y-1.5 text-[15px] text-slate-800">
                {latestReport.upsellAngles.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-[15px] text-slate-600">
          Run the Post-Event Analysis above to generate a sponsor-ready ROI
          summary and next-quarter growth playbook.
        </div>
      )}
    </div>
  );
};
