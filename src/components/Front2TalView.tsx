import React, { useState, useEffect } from "react";
import {
  Search,
  Download,
  Plus,
  Mail,
  Loader2,
  ShieldCheck,
  Trash2,
  Copy,
  Check,
} from "lucide-react";
import { OpsProject, TalExecutive, TalStage } from "../types/platform";
import { downloadCsv, postJson } from "../lib/api";
import { InfoTip } from "./InfoTip";

interface Front2TalViewProps {
  activeProject: OpsProject;
  projectTal: TalExecutive[];
  onAddTalExecutives: (items: TalExecutive[]) => void;
  onUpdateTalStage: (id: string, stage: TalStage) => void;
  onDeleteTal: (id: string) => void;
}

const TAL_STAGES: TalStage[] = [
  "Identified",
  "Approved",
  "Invited",
  "Follow-Up Sent",
  "RSVP Confirmed",
  "Attended",
  "MQL Qualified",
  "1-on-1 SQL",
];

interface InviteDraft {
  touch1Subject: string;
  touch1Body: string;
  linkedinNote: string;
  followUpSubject: string;
  followUpBody: string;
}

export const Front2TalView: React.FC<Front2TalViewProps> = ({
  activeProject,
  projectTal,
  onAddTalExecutives,
  onUpdateTalStage,
  onDeleteTal,
}) => {
  const [accountsInput, setAccountsInput] = useState(
    activeProject.front2.talAccounts.join(", ")
  );
  const [personasInput, setPersonasInput] = useState(
    activeProject.front2.targetPersonas.join(", ")
  );
  const [topicInput, setTopicInput] = useState(
    `${activeProject.vertical} Peer Exchange (${activeProject.city})`
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [showManual, setShowManual] = useState(false);
  const [mName, setMName] = useState("");
  const [mTitle, setMTitle] = useState("Chief Information Security Officer");
  const [mCompany, setMCompany] = useState("");
  const [mHook, setMHook] = useState("");
  const [copiedTouch, setCopiedTouch] = useState<string | null>(null);

  const [inviteModal, setInviteModal] = useState<{
    exec: TalExecutive;
    loading: boolean;
    draft?: InviteDraft;
    error?: string;
  } | null>(null);

  useEffect(() => {
    setAccountsInput(activeProject.front2.talAccounts.join(", "));
    setPersonasInput(activeProject.front2.targetPersonas.join(", "));
    setTopicInput(
      `${activeProject.vertical} Peer Exchange (${activeProject.city})`
    );
    setSuccessMsg(null);
    setError(null);
  }, [activeProject.id]);

  const visibleTal = projectTal.filter((t) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      t.name.toLowerCase().includes(q) ||
      t.company.toLowerCase().includes(q) ||
      t.title.toLowerCase().includes(q) ||
      t.region.toLowerCase().includes(q)
    );
  });

  const handleBuildNetNewTal = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const accounts = accountsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const personas = personasInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const data = await postJson<{
        executives: Array<Partial<TalExecutive>>;
      }>("/api/ai/discover-tal", {
        accounts,
        personas,
        region: activeProject.region,
        eventTopic: topicInput,
      });

      const created: TalExecutive[] = (data.executives || []).map(
        (ex, idx) => ({
          id: `tal-${Date.now()}-${idx}`,
          projectId: activeProject.id,
          name: ex.name || "Executive Leadership Desk",
          title: ex.title || "CIO / CISO",
          company: ex.company || accounts[0] || "Enterprise Account",
          region: ex.region || activeProject.city,
          emailPattern: ex.emailPattern || "first.last@company.com",
          topicHook:
            ex.topicHook ||
            "Peer roundtable benchmarking on enterprise modernization.",
          outreachStage: "Identified",
        })
      );

      if (created.length === 0) {
        setError(
          "No TAL profiles returned. Try listing specific target companies."
        );
      } else {
        onAddTalExecutives(created);
        setSuccessMsg(
          `Added ${created.length} net-new TAL executive records to ${activeProject.name}.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "TAL discovery failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleManualAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mName.trim() || !mCompany.trim()) return;
    onAddTalExecutives([
      {
        id: `tal-${Date.now()}`,
        projectId: activeProject.id,
        name: mName.trim(),
        title: mTitle.trim(),
        company: mCompany.trim(),
        region: activeProject.city,
        emailPattern: `first.last@${mCompany
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "")}.com`,
        topicHook:
          mHook.trim() || "Vendor-neutral executive roundtable exchange.",
        outreachStage: "Identified",
      },
    ]);
    setMName("");
    setMCompany("");
    setMHook("");
    setShowManual(false);
  };

  const handleDraftInvite = async (exec: TalExecutive) => {
    setInviteModal({ exec, loading: true });
    try {
      const draft = await postJson<InviteDraft>("/api/ai/generate-outreach", {
        front: "Front 2",
        recipientName: exec.name,
        recipientRole: exec.title,
        company: exec.company,
        eventFormat: activeProject.eventFormat,
        topicOrSignal: exec.topicHook,
        brand: activeProject.brand,
      });
      setInviteModal({ exec, loading: false, draft });
    } catch (err) {
      setInviteModal({
        exec,
        loading: false,
        error:
          err instanceof Error ? err.message : "Could not generate invitation.",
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
      `tal-${activeProject.id}.csv`,
      [
        "Executive Name",
        "Title",
        "Company",
        "Region",
        "Email Pattern",
        "Peer Topic Hook",
        "Outreach Stage",
      ],
      visibleTal.map((t) => [
        t.name,
        t.title,
        t.company,
        t.region,
        t.emailPattern,
        t.topicHook,
        t.outreachStage,
      ])
    );
  };

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Front 2 · Net-New TAL &amp; Outreach
          </h1>
          <InfoTip
            title="Zero Legacy Database TAL Builder"
            text="Builds a fresh, compliant executive buyer list specifically for this project's sponsor TAL. Every outreach touchpoint stays strictly vendor-neutral and feeds straight into the Front 1 Client Portal."
          />
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[15px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Add Executive
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[15px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <Download className="h-4 w-4" />
            Export TAL CSV
          </button>
        </div>
      </div>

      {/* Standalone TAL Discovery Form */}
      <form
        onSubmit={handleBuildNetNewTal}
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900">
              Build Brand-New TAL Database
            </h2>
            <InfoTip text="Paste the sponsor's Target Account List below. Generates account-mapped C-level targets, domain email patterns, and vendor-neutral peer discussion hooks with zero external MCP setup." />
          </div>
          <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-emerald-800">
            <ShieldCheck className="h-4 w-4" />
            Vendor-Neutral Firewall Active
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
              Target Account List (comma-separated)
            </label>
            <input
              value={accountsInput}
              onChange={(e) => setAccountsInput(e.target.value)}
              placeholder="HDFC Bank, Infosys, Reliance Jio, Emirates NBD"
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
            />
          </div>

          <div>
            <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
              Target Personas
            </label>
            <input
              value={personasInput}
              onChange={(e) => setPersonasInput(e.target.value)}
              placeholder="CIO, CISO, CTO, CDO, VP IT"
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
            />
          </div>

          <div>
            <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
              Peer Discussion Theme
            </label>
            <input
              value={topicInput}
              onChange={(e) => setTopicInput(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <p className="text-[14px] text-slate-600">
            Paired with Front 1 Sponsor:{" "}
            <strong className="text-slate-900">
              {activeProject.front1.sponsorName}
            </strong>
          </p>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-[15px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Building Net-New TAL...
              </>
            ) : (
              <>
                <Search className="h-4 w-4" />
                Research &amp; Add 6 TAL Executives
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

      {/* Manual TAL Entry */}
      {showManual && (
        <form
          onSubmit={handleManualAdd}
          className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
        >
          <h3 className="text-lg font-bold text-slate-900">
            Add TAL Executive Manually
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <input
              required
              value={mName}
              onChange={(e) => setMName(e.target.value)}
              placeholder="Executive Full Name"
              className="rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px]"
            />
            <input
              value={mTitle}
              onChange={(e) => setMTitle(e.target.value)}
              placeholder="Executive Title"
              className="rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px]"
            />
            <input
              required
              value={mCompany}
              onChange={(e) => setMCompany(e.target.value)}
              placeholder="Target Account Company"
              className="rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px]"
            />
            <input
              value={mHook}
              onChange={(e) => setMHook(e.target.value)}
              placeholder="Vendor-neutral peer topic hook"
              className="rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px]"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-4 py-2.5 text-[15px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            Save Executive
          </button>
        </form>
      )}

      {/* TAL Conversion Table */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter TAL executives by name, company, or title..."
            className="w-full sm:w-96 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-[15px] text-slate-900"
          />
          <span className="text-[14px] font-mono tabular-nums text-slate-600">
            {visibleTal.length} executives in this project
          </span>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[14px] font-semibold text-slate-700">
                <th className="py-3.5 px-5">Executive &amp; Account</th>
                <th className="py-3.5 px-4">Peer Discussion Hook</th>
                <th className="py-3.5 px-4">Conversion Stage</th>
                <th className="py-3.5 px-5 text-right">Outreach</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-[15px]">
              {visibleTal.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 px-5 text-slate-600">
                    No TAL contacts in this project yet. Use the TAL Builder
                    above to discover net-new executives.
                  </td>
                </tr>
              ) : (
                visibleTal.map((exec) => (
                  <tr key={exec.id} className="hover:bg-slate-50/70 align-top">
                    <td className="py-4 px-5">
                      <div className="font-semibold text-slate-900">
                        {exec.name}
                      </div>
                      <div className="text-[14px] text-slate-700">
                        {exec.title} · <strong>{exec.company}</strong>
                      </div>
                      <div className="text-[13px] font-mono text-slate-500 mt-1">
                        {exec.region} · {exec.emailPattern}
                      </div>
                    </td>
                    <td className="py-4 px-4 max-w-md text-[14px] text-slate-700 leading-snug">
                      {exec.topicHook}
                    </td>
                    <td className="py-4 px-4">
                      <select
                        value={exec.outreachStage}
                        onChange={(e) =>
                          onUpdateTalStage(exec.id, e.target.value as TalStage)
                        }
                        aria-label={`Stage for ${exec.name}`}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[14px] font-medium text-slate-900"
                      >
                        {TAL_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-4 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleDraftInvite(exec)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-[14px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                        >
                          <Mail className="h-4 w-4" />
                          Draft Peer Invite
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteTal(exec.id)}
                          aria-label={`Remove ${exec.name}`}
                          className="inline-flex items-center justify-center rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Vendor-Neutral Invite Modal */}
      {inviteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xl max-h-[90vh] overflow-y-auto space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[14px] font-semibold text-emerald-700">
                  Front 2 · Strictly Vendor-Neutral Peer Invitation
                </p>
                <h3 className="text-xl font-bold text-slate-900">
                  {inviteModal.exec.name} ({inviteModal.exec.company})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInviteModal(null)}
                className="rounded-lg px-3 py-1.5 text-[15px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Close
              </button>
            </div>

            {inviteModal.loading ? (
              <div className="flex items-center gap-3 py-10 text-[16px] text-slate-700">
                <Loader2 className="h-5 w-5 animate-spin text-emerald-700" />
                Drafting Chatham House Rule invitation sequence...
              </div>
            ) : inviteModal.error ? (
              <p className="text-[15px] text-red-700">{inviteModal.error}</p>
            ) : inviteModal.draft ? (
              <div className="space-y-5 text-[15px]">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold text-emerald-800">
                      Touch 1 · Executive Invitation Email
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          "t1",
                          `Subject: ${inviteModal.draft!.touch1Subject}\n\n${inviteModal.draft!.touch1Body}`
                        )
                      }
                      className="inline-flex items-center gap-1 text-[14px] font-semibold text-slate-700 hover:text-emerald-700 cursor-pointer"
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
                    Subject: {inviteModal.draft.touch1Subject}
                  </p>
                  <p className="whitespace-pre-line rounded-lg bg-slate-50 border border-slate-200 p-4 text-slate-800 leading-relaxed">
                    {inviteModal.draft.touch1Body}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold text-emerald-800">
                      Touch 2 · LinkedIn Peer Note
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        copyText("t2", inviteModal.draft!.linkedinNote)
                      }
                      className="inline-flex items-center gap-1 text-[14px] font-semibold text-slate-700 hover:text-emerald-700 cursor-pointer"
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
                    {inviteModal.draft.linkedinNote}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold text-emerald-800">
                      Touch 3 · Concierge Follow-Up
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          "t3",
                          `Subject: ${inviteModal.draft!.followUpSubject}\n\n${inviteModal.draft!.followUpBody}`
                        )
                      }
                      className="inline-flex items-center gap-1 text-[14px] font-semibold text-slate-700 hover:text-emerald-700 cursor-pointer"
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
                    Subject: {inviteModal.draft.followUpSubject}
                  </p>
                  <p className="whitespace-pre-line rounded-lg bg-slate-50 border border-slate-200 p-4 text-slate-800 leading-relaxed">
                    {inviteModal.draft.followUpBody}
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
