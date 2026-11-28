import React, { useState } from "react";
import {
  CheckSquare,
  Square,
  Plus,
  Loader2,
  ListChecks,
  Trash2,
} from "lucide-react";
import { LogisticsItem, OpsProject, TalExecutive } from "../types/platform";
import { postJson } from "../lib/api";
import { InfoTip } from "./InfoTip";

interface Front2LogisticsViewProps {
  activeProject: OpsProject;
  items: LogisticsItem[];
  projectTal: TalExecutive[];
  onToggleItem: (id: string) => void;
  onAddItems: (newItems: LogisticsItem[]) => void;
  onDeleteItem: (id: string) => void;
  onAssignSponsorRep: (talId: string, repName: string) => void;
}

const PHASES: LogisticsItem["phase"][] = [
  "Pre-Event",
  "Vendor-Neutral Guardrail",
  "1-on-1 Matchmaking",
  "On-Site / Live",
];

export const Front2LogisticsView: React.FC<Front2LogisticsViewProps> = ({
  activeProject,
  items,
  projectTal,
  onToggleItem,
  onAddItems,
  onDeleteItem,
  onAssignSponsorRep,
}) => {
  const [newTask, setNewTask] = useState("");
  const [newPhase, setNewPhase] = useState<LogisticsItem["phase"]>("Pre-Event");
  const [newDue, setNewDue] = useState("T-7 Days");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const completedCount = items.filter((i) => i.completed).length;
  const pct =
    items.length === 0 ? 0 : Math.round((completedCount / items.length) * 100);

  const confirmedVips = projectTal.filter((t) =>
    ["RSVP Confirmed", "Attended", "MQL Qualified", "1-on-1 SQL"].includes(
      t.outreachStage
    )
  );

  const handleAddManual = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTask.trim()) return;
    onAddItems([
      {
        id: `log-${Date.now()}`,
        projectId: activeProject.id,
        phase: newPhase,
        task: newTask.trim(),
        owner: "Event Operations",
        dueOffset: newDue.trim() || "T-7 Days",
        completed: false,
      },
    ]);
    setNewTask("");
  };

  const handleGenerateChecklist = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await postJson<{
        items: Array<{
          phase: LogisticsItem["phase"];
          task: string;
          owner: string;
          dueOffset: string;
        }>;
      }>("/api/ai/generate-logistics", {
        eventFormat: activeProject.eventFormat,
        city: activeProject.city,
        sponsorName: activeProject.front1.sponsorName,
        targetCount: 25,
      });

      const normalized: LogisticsItem[] = (data.items || []).map(
        (item, idx) => ({
          id: `log-${Date.now()}-${idx}`,
          projectId: activeProject.id,
          phase: PHASES.includes(item.phase) ? item.phase : "Pre-Event",
          task: item.task,
          owner: item.owner || "Event Concierge",
          dueOffset: item.dueOffset || "T-7 Days",
          completed: false,
        })
      );
      onAddItems(normalized);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not generate playbook."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Front 2 · Event Logistics &amp; Matchmaking
          </h1>
          <InfoTip
            title="End-to-End Execution"
            text="Tracks venue/broadcast setup, Chatham House vendor-neutral agenda checks, VIP reminders, and pre-approved 1-on-1 matchmaking between sponsor reps and confirmed TAL executives."
          />
        </div>

        <button
          type="button"
          onClick={handleGenerateChecklist}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-[15px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Building Playbook...
            </>
          ) : (
            <>
              <ListChecks className="h-4 w-4" />
              Generate Format Playbook
            </>
          )}
        </button>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-[15px] text-red-800">
          {error}
        </p>
      )}

      {/* Event Readiness Summary */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 flex flex-wrap items-center justify-between gap-6">
        <div className="space-y-1">
          <p className="text-[14px] font-semibold text-emerald-700">
            {activeProject.eventFormat} · {activeProject.front2.eventDate}
          </p>
          <h2 className="text-xl font-bold text-slate-900">
            {activeProject.front2.venueOrPlatform}
          </h2>
          <p className="text-[15px] text-slate-600">
            Confirmed VIPs ready for seating &amp; 1-on-1 pairing:{" "}
            <strong className="font-mono tabular-nums text-slate-900">
              {confirmedVips.length}
            </strong>
          </p>
        </div>

        <div className="w-full sm:w-64 space-y-2">
          <div className="flex items-center justify-between text-[15px] font-semibold text-slate-900 font-mono tabular-nums">
            <span>Readiness</span>
            <span>
              {completedCount}/{items.length} ({pct}%)
            </span>
          </div>
          <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-700 transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Add Logistics Task */}
      <form
        onSubmit={handleAddManual}
        className="rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-center gap-3"
      >
        <select
          value={newPhase}
          onChange={(e) =>
            setNewPhase(e.target.value as LogisticsItem["phase"])
          }
          className="rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-[15px] text-slate-900"
        >
          {PHASES.map((ph) => (
            <option key={ph} value={ph}>
              {ph}
            </option>
          ))}
        </select>
        <input
          value={newTask}
          onChange={(e) => setNewTask(e.target.value)}
          placeholder="Add logistics or VIP concierge task..."
          className="flex-1 min-w-60 rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
        />
        <input
          value={newDue}
          onChange={(e) => setNewDue(e.target.value)}
          placeholder="e.g. T-5 Days"
          className="w-32 rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
        />
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-[15px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          Add Task
        </button>
      </form>

      {/* Grouped Checklist */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {PHASES.map((phase) => {
          const phaseItems = items.filter((i) => i.phase === phase);
          return (
            <div
              key={phase}
              className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="text-[17px] font-bold text-slate-900">{phase}</h3>
                <span className="text-[14px] font-mono tabular-nums text-slate-600">
                  {phaseItems.filter((i) => i.completed).length}/
                  {phaseItems.length}
                </span>
              </div>

              {phaseItems.length === 0 ? (
                <p className="text-[14px] text-slate-500 py-2">
                  No tasks in this phase yet.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {phaseItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-2 rounded-lg p-2.5 hover:bg-slate-50 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => onToggleItem(item.id)}
                        className="flex-1 text-left flex items-start gap-3 cursor-pointer"
                      >
                        {item.completed ? (
                          <CheckSquare className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" />
                        ) : (
                          <Square className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
                        )}
                        <div className="space-y-0.5">
                          <p
                            className={`text-[15px] leading-snug ${
                              item.completed
                                ? "line-through text-slate-500"
                                : "text-slate-900 font-medium"
                            }`}
                          >
                            {item.task}
                          </p>
                          <p className="text-[13px] text-slate-500">
                            {item.owner} · {item.dueOffset}
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteItem(item.id)}
                        aria-label="Delete task"
                        className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Confirmed VIP Matchmaking Roster */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex items-center gap-2">
          <h3 className="text-lg font-bold text-slate-900">
            Confirmed VIPs · 1-on-1 Sponsor Matchmaking
          </h3>
          <InfoTip text="Automatically synced from Front 2 TAL executives marked RSVP Confirmed, Attended, MQL Qualified, or 1-on-1 SQL. Assign a sponsor rep to each VIP." />
        </div>

        {confirmedVips.length === 0 ? (
          <p className="text-[15px] text-slate-600">
            Mark executives as RSVP Confirmed in Front 2 TAL to populate the
            seating &amp; 1-on-1 roster.
          </p>
        ) : (
          <div className="divide-y divide-slate-200">
            {confirmedVips.map((vip) => (
              <div
                key={vip.id}
                className="py-3.5 flex flex-wrap items-center justify-between gap-4 text-[15px]"
              >
                <div>
                  <span className="font-semibold text-slate-900">
                    {vip.name}
                  </span>{" "}
                  <span className="text-slate-600">
                    · {vip.title}, {vip.company}
                  </span>
                  <span className="ml-2 font-semibold text-emerald-800">
                    ({vip.outreachStage})
                  </span>
                </div>
                <input
                  value={vip.matchedSponsorRep ?? ""}
                  onChange={(e) => onAssignSponsorRep(vip.id, e.target.value)}
                  placeholder="Assign Sponsor Rep (e.g. Enterprise AE)"
                  aria-label={`Matched sponsor rep for ${vip.name}`}
                  className="w-full sm:w-72 rounded-lg border border-slate-300 px-3 py-1.5 text-[14px] text-slate-900"
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
