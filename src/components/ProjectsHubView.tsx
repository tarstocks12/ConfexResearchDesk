import React, { useState } from "react";
import {
  ArrowRight,
  Link2,
  Plus,
  Trash2,
  FolderKanban,
  Briefcase,
  Users,
} from "lucide-react";
import {
  BrandKey,
  EventFormat,
  NavSection,
  OpsProject,
  SponsorProspect,
  TalExecutive,
} from "../types/platform";
import { ACQUISITION_PROJECT_ID } from "../data/seedData";
import { InfoTip } from "./InfoTip";

interface ProjectsHubViewProps {
  projects: OpsProject[];
  activeProjectId: string;
  sponsors: SponsorProspect[];
  talExecutives: TalExecutive[];
  onSelectProject: (id: string) => void;
  onNavigate: (section: NavSection) => void;
  onCreateProject: (project: OpsProject) => void;
  onDeleteProject: (id: string) => void;
  onPairSponsorToProject: (projectId: string, sponsor: SponsorProspect) => void;
  openCreateModalExternal?: boolean;
  onCloseCreateModalExternal?: () => void;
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

export const ProjectsHubView: React.FC<ProjectsHubViewProps> = ({
  projects,
  activeProjectId,
  sponsors,
  talExecutives,
  onSelectProject,
  onNavigate,
  onCreateProject,
  onDeleteProject,
  onPairSponsorToProject,
  openCreateModalExternal,
  onCloseCreateModalExternal,
}) => {
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [brand, setBrand] = useState<BrandKey>("CTE");
  const [eventFormat, setEventFormat] = useState<EventFormat>("Round Table");
  const [sponsorName, setSponsorName] = useState("");
  const [vertical, setVertical] = useState("Cybersecurity & AI");
  const [region] = useState("APAC & MEA");
  const [city, setCity] = useState("Bengaluru");
  const [talInput, setTalInput] = useState(
    "HDFC Bank, Infosys, Tata Digital, Emirates NBD"
  );
  const [eventDate, setEventDate] = useState("2027-01-22");
  const [pairingProjectId, setPairingProjectId] = useState<string | null>(null);

  const isModalOpen = showCreate || Boolean(openCreateModalExternal);
  const closeModal = () => {
    setShowCreate(false);
    onCloseCreateModalExternal?.();
  };

  const clientProjects = projects.filter(
    (p) => !p.isSystemAcquisition && p.status !== "Archived"
  );
  const acquisitionProject = projects.find((p) => p.isSystemAcquisition);
  const isAcquisitionFallbackActive = clientProjects.length === 0;

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const accounts = talInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const newProj: OpsProject = {
      id: `proj-${Date.now()}`,
      name: name.trim(),
      brand,
      eventFormat,
      vertical: vertical.trim() || "Enterprise Tech",
      region: region.trim() || "APAC & MEA",
      city: city.trim() || "Bengaluru",
      status: "Active",
      createdAt: new Date().toISOString().slice(0, 10),
      front1: {
        sponsorName: sponsorName.trim() || "Unassigned Sponsor",
        contractModel:
          brand === "CTE"
            ? "CTE Outcome Subscription · 3x 4-Month Milestones"
            : "GTN Flagship / Turnkey Program Retainer",
        totalMqlTarget: 200,
        milestoneMqlTarget: 70,
        totalMeetingsTarget: 60,
        milestoneMeetingsTarget: 20,
        currentMilestone: 1,
        installmentStatus: "In Progress",
      },
      front2: {
        talAccounts: accounts.length ? accounts : ["Target Enterprise List"],
        targetPersonas: ["CIO", "CISO", "CTO", "VP Engineering"],
        eventDate,
        venueOrPlatform:
          eventFormat === "Webinar" || eventFormat === "Digital Boardroom"
            ? "Private Executive Broadcast Studio"
            : `${city.trim() || "Bengaluru"} Five-Star Venue`,
        vendorNeutralVerified: true,
      },
    };

    onCreateProject(newProj);
    setName("");
    setSponsorName("");
    closeModal();
  };

  return (
    <div className="space-y-8">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Projects Hub
          </h1>
          <InfoTip
            title="Paired Front 1 & Front 2 Projects"
            text="Each project connects a paying sponsor engagement (Front 1) with its dedicated executive TAL and event delivery workflow (Front 2). When no client project exists, the Always-On Client Acquisition workflow runs automatically to source sponsors for Round Tables, Webinars, Masterclasses, and Bespoke Events."
          />
        </div>

        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-700 px-5 py-2.5 text-[15px] font-semibold text-white hover:bg-indigo-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          Spin Up Paired Project
        </button>
      </div>

      {/* Automatic Fallback Running Project Notice */}
      {isAcquisitionFallbackActive && acquisitionProject && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900">
                  Running Default Workflow: Client Acquisition
                </h2>
                <InfoTip
                  title="Zero-Idle Acquisition Mode"
                  text="Because there are currently no active client delivery projects, the platform automatically runs the Client Acquisition engine to discover sponsors for Round Tables, Webinars, Masterclasses, and Bespoke Events."
                />
              </div>
              <p className="text-[15px] text-slate-700">
                Targeting net-new sponsors for Round Tables, Webinars,
                Masterclasses, and Bespoke Events across APAC &amp; MEA.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onSelectProject(ACQUISITION_PROJECT_ID);
                onNavigate("sponsors");
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-[15px] font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              Find New Clients
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Portfolio KPI Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-medium text-slate-600">
              Active Client Projects
            </span>
            <InfoTip text="Paired Front 1 + Front 2 delivery workspaces currently running." />
          </div>
          <p className="mt-2 text-3xl font-bold font-mono tabular-nums text-slate-900">
            {clientProjects.length}
          </p>
          <p className="mt-1 text-[14px] text-slate-600">
            {clientProjects.length === 0
              ? "Acquisition engine active"
              : "Plus always-on acquisition"}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-medium text-slate-600">
              Front 1 · Sponsor Leads
            </span>
            <InfoTip text="Net-new sponsor prospects discovered without touching your legacy database." />
          </div>
          <p className="mt-2 text-3xl font-bold font-mono tabular-nums text-indigo-700">
            {sponsors.length}
          </p>
          <p className="mt-1 text-[14px] text-slate-600">
            {sponsors.filter((s) => s.stage === "Won").length} won ·{" "}
            {sponsors.filter((s) => s.stage !== "Won").length} in pipeline
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-medium text-slate-600">
              Front 2 · Net-New TAL
            </span>
            <InfoTip text="Enterprise C-suite and VP buyers researched from scratch against sponsor TALs." />
          </div>
          <p className="mt-2 text-3xl font-bold font-mono tabular-nums text-emerald-700">
            {talExecutives.length}
          </p>
          <p className="mt-1 text-[14px] text-slate-600">
            {
              talExecutives.filter(
                (t) =>
                  t.outreachStage === "MQL Qualified" ||
                  t.outreachStage === "1-on-1 SQL"
              ).length
            }{" "}
            MQL / SQL qualified
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-medium text-slate-600">
              1-on-1 Executive SQLs
            </span>
            <InfoTip text="Curated 1-on-1 executive meetings scheduled toward CTE 4-month milestones." />
          </div>
          <p className="mt-2 text-3xl font-bold font-mono tabular-nums text-slate-900">
            {talExecutives.filter((t) => t.outreachStage === "1-on-1 SQL").length}
          </p>
          <p className="mt-1 text-[14px] text-slate-600">
            Vendor-neutral verified
          </p>
        </div>
      </div>

      {/* Project Cards with Clear Front 1 <-> Front 2 Pairing */}
      <div className="space-y-5">
        <div className="flex items-center gap-2">
          <h2 className="text-xl font-bold text-slate-900">
            Workspaces &amp; Front Pairing
          </h2>
          <InfoTip
            title="How Pairing Works"
            text="Select any project to focus all Front 1 and Front 2 views on that engagement. Use 'Pair Sponsor' to link a discovered sponsor directly into a project."
          />
        </div>

        {projects
          .filter((p) => p.status !== "Archived")
          .map((project) => {
            const isSelected = project.id === activeProjectId;
            const projTals = talExecutives.filter(
              (t) => t.projectId === project.id
            );
            const projMqls = projTals.filter(
              (t) =>
                t.outreachStage === "MQL Qualified" ||
                t.outreachStage === "1-on-1 SQL"
            ).length;
            const projSqls = projTals.filter(
              (t) => t.outreachStage === "1-on-1 SQL"
            ).length;

            return (
              <div
                key={project.id}
                className={`rounded-xl border bg-white transition-colors ${
                  isSelected
                    ? "border-indigo-600 ring-1 ring-indigo-600/20"
                    : "border-slate-200 hover:border-slate-300"
                }`}
              >
                {/* Project Header */}
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 px-6 py-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <FolderKanban className="h-5 w-5 text-slate-700 shrink-0" />
                      <h3 className="text-lg font-bold text-slate-900">
                        {project.name}
                      </h3>
                      {project.isSystemAcquisition && (
                        <span className="text-[14px] font-semibold text-amber-800">
                          · Always-On Running Project
                        </span>
                      )}
                      {isSelected && (
                        <span className="text-[14px] font-semibold text-indigo-700">
                          · Active Workspace
                        </span>
                      )}
                    </div>
                    <p className="text-[14px] text-slate-600">
                      {project.brand} · {project.eventFormat} ·{" "}
                      {project.vertical} · {project.city}, {project.region}
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5">
                    {!isSelected && (
                      <button
                        type="button"
                        onClick={() => onSelectProject(project.id)}
                        className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[14px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                      >
                        Open Workspace
                      </button>
                    )}

                    {!project.isSystemAcquisition && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setPairingProjectId(
                              pairingProjectId === project.id ? null : project.id
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[14px] font-medium text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                        >
                          <Link2 className="h-4 w-4" />
                          Pair Sponsor
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteProject(project.id)}
                          aria-label={`Remove ${project.name}`}
                          className="inline-flex items-center justify-center rounded-lg border border-slate-200 p-2 text-slate-500 hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Inline Sponsor Pairing Picker */}
                {pairingProjectId === project.id && (
                  <div className="border-b border-slate-200 bg-slate-50 px-6 py-4">
                    <p className="text-[14px] font-semibold text-slate-800 mb-2">
                      Link a Front 1 Sponsor Prospect to this Project:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {sponsors.map((sp) => (
                        <button
                          key={sp.id}
                          type="button"
                          onClick={() => {
                            onPairSponsorToProject(project.id, sp);
                            setPairingProjectId(null);
                          }}
                          className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[14px] font-medium text-slate-800 hover:border-indigo-500 hover:text-indigo-700 cursor-pointer"
                        >
                          {sp.company} ({sp.stage})
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Paired Two-Front Split Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
                  {/* Front 1 Side */}
                  <div className="p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Briefcase className="h-4 w-4 text-indigo-700" />
                        <span className="text-[15px] font-bold text-indigo-900">
                          Front 1 · Sponsor &amp; Revenue
                        </span>
                        <InfoTip text="Commercial client workflow: sponsor discovery, custom pitch decks, milestone portal, and Front 1 sponsor GTM." />
                      </div>
                      <span className="text-[14px] font-mono tabular-nums text-slate-600">
                        Milestone {project.front1.currentMilestone}/3
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <p className="text-[16px] font-semibold text-slate-900">
                        {project.front1.sponsorName}
                      </p>
                      <p className="text-[14px] text-slate-600">
                        {project.front1.contractModel}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[14px] text-slate-700 font-mono tabular-nums">
                      <span>
                        Target: {project.front1.milestoneMqlTarget} MQLs ·{" "}
                        {project.front1.milestoneMeetingsTarget} 1-on-1s
                      </span>
                      <span>Status: {project.front1.installmentStatus}</span>
                    </div>

                    <div className="flex flex-wrap gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(project.id);
                          onNavigate("sponsors");
                        }}
                        className="rounded-lg bg-indigo-50 px-3.5 py-2 text-[14px] font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer"
                      >
                        Sponsor DB
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(project.id);
                          onNavigate("pitches");
                        }}
                        className="rounded-lg bg-indigo-50 px-3.5 py-2 text-[14px] font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer"
                      >
                        Pitch Decks
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(project.id);
                          onNavigate("portal");
                        }}
                        className="rounded-lg bg-indigo-50 px-3.5 py-2 text-[14px] font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer"
                      >
                        Client Portal
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(project.id);
                          onNavigate("front1-gtm");
                        }}
                        className="rounded-lg bg-indigo-50 px-3.5 py-2 text-[14px] font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer"
                      >
                        Front 1 GTM
                      </button>
                    </div>
                  </div>

                  {/* Front 2 Side */}
                  <div className="p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Users className="h-4 w-4 text-emerald-700" />
                        <span className="text-[15px] font-bold text-emerald-900">
                          Front 2 · Executive TAL &amp; Delivery
                        </span>
                        <InfoTip text="Vendor-neutral executive community workflow: net-new TAL research, outreach, event logistics, post-event ROI, and Front 2 GTM." />
                      </div>
                      <span className="text-[14px] font-mono tabular-nums text-slate-600">
                        {project.front2.eventDate}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <p className="text-[16px] font-semibold text-slate-900">
                        {project.front2.venueOrPlatform}
                      </p>
                      <p className="text-[14px] text-slate-600">
                        TAL Accounts:{" "}
                        {project.front2.talAccounts.slice(0, 4).join(", ")}
                        {project.front2.talAccounts.length > 4
                          ? ` +${project.front2.talAccounts.length - 4} more`
                          : ""}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[14px] text-slate-700 font-mono tabular-nums">
                      <span>TAL Contacts: {projTals.length}</span>
                      <span>
                        MQLs: {projMqls}/{project.front1.milestoneMqlTarget}
                      </span>
                      <span>
                        1-on-1s: {projSqls}/
                        {project.front1.milestoneMeetingsTarget}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(project.id);
                          onNavigate("tal");
                        }}
                        className="rounded-lg bg-emerald-50 px-3.5 py-2 text-[14px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                      >
                        TAL &amp; Outreach
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(project.id);
                          onNavigate("logistics");
                        }}
                        className="rounded-lg bg-emerald-50 px-3.5 py-2 text-[14px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                      >
                        Logistics
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(project.id);
                          onNavigate("roi");
                        }}
                        className="rounded-lg bg-emerald-50 px-3.5 py-2 text-[14px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                      >
                        Post-Event ROI
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(project.id);
                          onNavigate("front2-gtm");
                        }}
                        className="rounded-lg bg-emerald-50 px-3.5 py-2 text-[14px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                      >
                        Front 2 GTM
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
      </div>

      {/* Create Paired Project Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-slate-900">
                  Spin Up Paired Project
                </h2>
                <InfoTip text="Creates one unified project that automatically pairs Front 1 sponsor deliverables with Front 2 TAL discovery and event execution." />
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="rounded-lg px-3 py-1.5 text-[15px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-[14px] font-semibold text-slate-800 mb-1.5">
                    Project Name
                  </label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. CloudScale MEA — Executive CIO Dinner"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-[14px] font-semibold text-slate-800 mb-1.5">
                    Brand Engine
                  </label>
                  <select
                    value={brand}
                    onChange={(e) => setBrand(e.target.value as BrandKey)}
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900 bg-white"
                  >
                    <option value="CTE">
                      CxO Tech Exchange (Outcome Pipeline)
                    </option>
                    <option value="GTN">
                      Global Tech Nexus (Flagship / Turnkey)
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-[14px] font-semibold text-slate-800 mb-1.5">
                    Event Format
                  </label>
                  <select
                    value={eventFormat}
                    onChange={(e) =>
                      setEventFormat(e.target.value as EventFormat)
                    }
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900 bg-white"
                  >
                    {FORMATS.map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {fmt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[14px] font-semibold text-slate-800 mb-1.5">
                    Front 1 · Sponsor Client
                  </label>
                  <input
                    value={sponsorName}
                    onChange={(e) => setSponsorName(e.target.value)}
                    placeholder="e.g. CloudScale FinOps"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-[14px] font-semibold text-slate-800 mb-1.5">
                    Vertical
                  </label>
                  <input
                    value={vertical}
                    onChange={(e) => setVertical(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-[14px] font-semibold text-slate-800 mb-1.5">
                    City
                  </label>
                  <input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-[14px] font-semibold text-slate-800 mb-1.5">
                    Target Date
                  </label>
                  <input
                    type="date"
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[14px] font-semibold text-slate-800 mb-1.5">
                    Front 2 · Target Account List (comma-separated)
                  </label>
                  <input
                    value={talInput}
                    onChange={(e) => setTalInput(e.target.value)}
                    placeholder="HDFC Bank, Infosys, Emirates NBD, STC"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-lg border border-slate-300 px-4 py-2.5 text-[15px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-indigo-700 px-5 py-2.5 text-[15px] font-semibold text-white hover:bg-indigo-800 cursor-pointer"
                >
                  Create Paired Workflow
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
