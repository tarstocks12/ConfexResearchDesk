import React from "react";
import { Check, X, ShieldCheck, ArrowRight } from "lucide-react";
import {
  AgentRole,
  ApprovalGateItem,
  NavSection,
} from "../types/platform";
import { InfoTip } from "./InfoTip";

interface AgentControlViewProps {
  agents: AgentRole[];
  approvals: ApprovalGateItem[];
  onToggleAgent: (id: string) => void;
  onResolveApproval: (id: string, status: "Approved" | "Rejected") => void;
  onNavigate: (section: NavSection) => void;
}

export const AgentControlView: React.FC<AgentControlViewProps> = ({
  agents,
  approvals,
  onToggleAgent,
  onResolveApproval,
  onNavigate,
}) => {
  const pendingApprovals = approvals.filter((a) => a.status === "Pending");
  const activeCount = agents.filter((a) => a.active).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Workflow Agents &amp; Approval Queue
          </h1>
          <InfoTip
            title="Human-in-the-Loop Control"
            text="Review and approve Front 1 sponsor outreach, pitch decks, and Front 2 executive invites before anything goes out. Everything runs on-demand when you trigger it — no background billing or budget caps needed."
          />
        </div>
        <div className="text-[15px] font-mono tabular-nums text-slate-700">
          Active Roles:{" "}
          <strong className="text-slate-900">
            {activeCount} / {agents.length}
          </strong>
        </div>
      </div>

      {/* Human Approval Gates */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-indigo-700" />
          <h2 className="text-xl font-bold text-slate-900">
            Approval Queue ({pendingApprovals.length} Pending)
          </h2>
          <InfoTip text="Approving an item automatically updates its stage in Front 1 Sponsor Prospects, Pitch Decks, or Front 2 TAL Outreach." />
        </div>

        {approvals.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-[15px] text-slate-600">
            No items awaiting review. New sponsor discoveries, pitch decks, and
            TAL invites automatically appear here for sign-off.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {approvals.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-4 p-5"
              >
                <div className="space-y-1 max-w-3xl">
                  <div className="flex flex-wrap items-center gap-2 text-[14px] text-slate-600">
                    <span
                      className={`font-semibold ${
                        item.front === "Front 1"
                          ? "text-indigo-700"
                          : "text-emerald-700"
                      }`}
                    >
                      {item.front}
                    </span>
                    <span>·</span>
                    <span>{item.agentName}</span>
                    <span>·</span>
                    <span>{item.createdAt}</span>
                  </div>
                  <p className="text-[16px] font-semibold text-slate-900">
                    {item.title}
                  </p>
                  <p className="text-[15px] text-slate-700">{item.summary}</p>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  {item.status === "Pending" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onResolveApproval(item.id, "Approved")}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-[14px] font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                      >
                        <Check className="h-4 w-4" />
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => onResolveApproval(item.id, "Rejected")}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[14px] font-semibold text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-300 cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                        Reject
                      </button>
                    </>
                  ) : (
                    <span
                      className={`text-[15px] font-semibold ${
                        item.status === "Approved"
                          ? "text-emerald-700"
                          : "text-red-700"
                      }`}
                    >
                      {item.status}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Specialist Roles Directory */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <h2 className="text-xl font-bold text-slate-900">
            Specialist Role Directory
          </h2>
          <InfoTip text="Each specialist role owns one step across Front 1 or Front 2. Click any role's action button to launch its workflow immediately." />
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[14px] font-semibold text-slate-700">
                <th className="py-3.5 px-5">Specialist Role</th>
                <th className="py-3.5 px-4">Front</th>
                <th className="py-3.5 px-4">Trigger</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-5 text-right">Workflow</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-[15px]">
              {agents.map((agent) => (
                <tr key={agent.id} className="hover:bg-slate-50/70">
                  <td className="py-4 px-5">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-900">
                        {agent.name}
                      </span>
                      <InfoTip
                        title={`${agent.name} · Reports to ${agent.reportsTo}`}
                        text={agent.responsibility}
                      />
                    </div>
                  </td>
                  <td className="py-4 px-4">
                    <span
                      className={`font-semibold ${
                        agent.department === "Front 1"
                          ? "text-indigo-700"
                          : agent.department === "Front 2"
                          ? "text-emerald-700"
                          : "text-slate-700"
                      }`}
                    >
                      {agent.department}
                    </span>
                  </td>
                  <td className="py-4 px-4 text-slate-700">
                    {agent.triggerMode}
                  </td>
                  <td className="py-4 px-4">
                    <button
                      type="button"
                      onClick={() => onToggleAgent(agent.id)}
                      className={`rounded-lg px-3.5 py-1.5 text-[14px] font-semibold cursor-pointer transition-colors ${
                        agent.active
                          ? "bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {agent.active ? "Active" : "Paused"}
                    </button>
                  </td>
                  <td className="py-4 px-5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onNavigate(agent.targetSection)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-[14px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      {agent.actionLabel}
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
