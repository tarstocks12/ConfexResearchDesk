import React, { useState, useEffect } from "react";
import {
  Megaphone,
  Loader2,
  Briefcase,
  Users,
  Copy,
  Check,
  Trash2,
} from "lucide-react";
import {
  BrandKey,
  GtmCampaign,
  GtmRoadmapPhase,
  OpsProject,
} from "../types/platform";
import { postJson } from "../lib/api";
import { InfoTip } from "./InfoTip";
import { GtmRoadmapVisualizer } from "./GtmRoadmapVisualizer";

interface TwoFrontGtmViewProps {
  initialFront: "Front 1" | "Front 2";
  activeProject: OpsProject;
  campaigns: GtmCampaign[];
  roadmapPhases: GtmRoadmapPhase[];
  onAddCampaign: (campaign: GtmCampaign) => void;
  onToggleCampaignStatus: (id: string) => void;
  onDeleteCampaign: (id: string) => void;
  onToggleRoadmapCheck: (
    phaseId: string,
    front: "front1" | "front2",
    field: "milestoneDone" | "contentDone" | "outreachDone"
  ) => void;
  onReplaceBrandRoadmap: (brand: BrandKey, nextPhases: GtmRoadmapPhase[]) => void;
  onSwitchFrontNav: (front: "Front 1" | "Front 2") => void;
}

interface StrategyRow {
  dimension: string;
  cte: string;
  gtn: string;
}

interface ChannelPlanRow {
  channel: string;
  targeting: string;
  offer: string;
  cadence: string;
  budgetShare: string;
  targetKpi: string;
}

const FRONT1_STRATEGY_ROWS: StrategyRow[] = [
  {
    dimension: "Commercial Format Model",
    cte: "Intimate, direct executive formats ONLY (NO booths): Invite-only Round Tables (15–30 leaders), Webinars, Masterclasses, Executive Breakfasts/Dinners, Digital Boardrooms & curated 1-on-1s.",
    gtn: "Large-scale owned Flagship Conferences, Regional Summits, Awards & Turnkey Conference Curation (Black Hat India / Informa blueprint) featuring Exhibitor Booths, Sponsor Booths, Keynotes & Panels.",
  },
  {
    dimension: "Decision Makers & Buying Committee",
    cte: "Field Marketing Managers, Head of ABM, VP Demand Generation, APAC & MEA CMOs, Enterprise Regional Sales VPs (AI, Cloud, Cybersecurity, FinTech, MarTech, CX).",
    gtn: "VP Brand & Corporate Events, Enterprise Sponsorship Directors, Global Exhibition Organizers, Government & Trade Association Partners.",
  },
  {
    dimension: "Core Buyer Pain Points",
    cte: "Cold outbound fails to reach CIOs/CISOs; digital ads yield junior leads; hard to penetrate named enterprise Target Account Lists (TAL) with verifiable SQL attribution.",
    gtn: "Conference exhibitor booths and keynotes underperform when organizers lack senior C-suite & regulator pull or regional agenda credibility across APAC & MEA.",
  },
  {
    dimension: "Core Value Proposition & Pricing",
    cte: "'Charged by results, not format' — 200+ vetted MQLs/year (70+ every 4 months) + 60+ curated 1-on-1 SQLs billed across 3 milestone-linked installments.",
    gtn: "Multi-tier Conference Sponsorships, High-Footfall Exhibitor & Sponsor Booths, Main-Stage Keynotes, and Milestone-Based Turnkey Program Development Retainers.",
  },
  {
    dimension: "Proof & Objection Handling",
    cte: "Show anonymized TAL seniority roster, live Milestone Client Portal transparency, and zero-risk 4-month installment verification gates.",
    gtn: "Reference Black Hat India 2026 Program Development partnership (Informa Markets), regulator keynote track record, and senior delegate seniority audit.",
  },
];

const FRONT2_STRATEGY_ROWS: StrategyRow[] = [
  {
    dimension: "Target Executive Personas",
    cte: "Named TAL decision-makers: CIOs, CISOs, CTOs, CDOs, VPs of IT/Engineering & Heads of AI/Data across BFSI, Telecom, Retail, Manufacturing & Digital Natives.",
    gtn: "Enterprise C-Suite Technology Leaders, Senior Government Policymakers, Industry Regulators, Chief Architects & Ecosystem Analysts across APAC & MEA.",
  },
  {
    dimension: "Core Executive Pain Points",
    cte: "Severe vendor sales pitch fatigue; zero tolerance for generic product demos; urgent need for off-the-record peer benchmarking on AI governance, cyber resilience & cloud FinOps.",
    gtn: "Fragmented regional conferences diluted by pay-to-play pitches instead of independent research tracks, regulatory dialogue, and peer-curated technology showcases.",
  },
  {
    dimension: "Messaging & Trust Firewall",
    cte: "100% cost-free, invite-only Chatham House Rule peer room (15–25 executives). Strictly vendor-neutral agendas moderated by peers — zero sales decks.",
    gtn: "Editorial-first flagship summits & ICT publication leadership: independent conference tracks, regulator keynotes, peer awards, and vetted innovation expo floors.",
  },
  {
    dimension: "Acquisition & Referral Flywheel",
    cte: "Recruit 2–3 anchor CIO/CISO Roundtable Chairs per city to organically pull peers from the sponsor's exact TAL cohort, backed by personalized 1-to-1 concierge invites.",
    gtn: "GTN ICT Editorial & Executive Podcast series, Call for Speakers advisory boards, industry association partnerships, and multi-wave VIP delegate campaigns.",
  },
  {
    dimension: "North-Star Audience KPIs",
    cte: "TAL Account Match Rate (>85%), Invite-to-RSVP Conversion, VIP Show-Up Rate (>80%), Opt-in 1-on-1 Acceptance, and Repeat Peer Attendance.",
    gtn: "Senior Delegate Ratio (>70% Director+), Keynote Speaker Acceptance, Summit Attendance Volume, and Post-Summit Editorial Downloads.",
  },
];

const CHANNEL_PLANS: Record<
  "Front 1" | "Front 2",
  Record<BrandKey, ChannelPlanRow[]>
> = {
  "Front 1": {
    CTE: [
      {
        channel: "LinkedIn ABM Ads",
        targeting:
          "APAC/MEA Field CMOs, ABM Leads & Demand Gen VPs at Series B+ AI, Cloud, Cyber & FinTech vendors",
        offer: "4-Month Milestone Guarantee Calculator & Sample TAL Roster",
        cadence: "Always-on + 2 creative refreshes / month",
        budgetShare: "40%",
        targetKpi: "Sponsor SQL CPL & Pitch Bookings",
      },
      {
        channel: "Trigger-Based Outbound ABM",
        targeting:
          "Vendors announcing APAC/MEA funding, regional sales hiring, or new enterprise product launches",
        offer: "Bespoke 25-Seat Round Table / Masterclass Proposal",
        cadence: "Weekly 3-touch sequence (Email + LinkedIn)",
        budgetShare: "25%",
        targetKpi: ">18% Reply Rate · 4–6 Pitches/Month",
      },
      {
        channel: "Google Search High-Intent",
        targeting:
          "Queries: 'B2B CISO roundtable agency India/Dubai', 'executive lead generation APAC', 'ABM roundtable'",
        offer: "Outcome-Guaranteed Pipeline Landing Page",
        cadence: "Continuous exact/phrase match bidding",
        budgetShare: "20%",
        targetKpi: ">8% Landing Page-to-Call Rate",
      },
      {
        channel: "Proof Retargeting",
        targeting:
          "Site visitors, pitch viewers & rival-event sponsors across LinkedIn & Display",
        offer: "Anonymized 70+ MQL / 20+ 1-on-1 Case Studies",
        cadence: "90-day nurture rotation",
        budgetShare: "15%",
        targetKpi: "Pitch-to-Close Acceleration",
      },
    ],
    GTN: [
      {
        channel: "Direct Exhibition & Brand ABM",
        targeting:
          "VP Brand/Events, Enterprise Field Sponsors & Global Exhibition Organizers (Informa-tier)",
        offer: "Flagship Summit Floorplan (Exhibitor & Sponsor Booths) + Turnkey Curation Pack",
        cadence: "Bi-weekly executive sequence starting T-16 weeks",
        budgetShare: "35%",
        targetKpi: "Anchor Booth & Retainer Proposals",
      },
      {
        channel: "Competitive Summit Retargeting",
        targeting:
          "Exhibitors & booth sponsors from rival APAC/MEA tech conferences (GITEX, RSA APJ, IDC)",
        offer: "Early-Bird Exhibitor Booth & Keynote Slot Prospectus",
        cadence: "Wave 1 (T-16w) & Wave 2 (T-8w)",
        budgetShare: "30%",
        targetKpi: "85% Booth Inventory Sold by T-4w",
      },
      {
        channel: "Google Search & Industry PR",
        targeting:
          "Queries: 'tech conference sponsorship APAC/MEA', 'cybersecurity summit exhibitor booth India'",
        offer: "Interactive Sponsorship Tier & Floorplan Request",
        cadence: "Continuous pre-summit campaign",
        budgetShare: "20%",
        targetKpi: "Inbound Sponsor Prospectus Downloads",
      },
      {
        channel: "Awards & Editorial Sponsorships",
        targeting:
          "Enterprise vendors seeking brand authority via GTN ICT publications, podcasts & annual awards",
        offer: "Bundled Booth + Keynote + Editorial Spotlight Package",
        cadence: "Quarterly flagship release cycle",
        budgetShare: "15%",
        targetKpi: "Average Contract Value (ACV) Lift",
      },
    ],
  },
  "Front 2": {
    CTE: [
      {
        channel: "1-to-1 Concierge TAL Outreach",
        targeting:
          "Net-new CIOs, CISOs, CTOs & VPs mapped 100% to the sponsor's Target Account List",
        offer: "Chatham House Invite-Only Round Table / Masterclass Seat (Zero Sales Pitch)",
        cadence: "3-touch personalized cadence + WhatsApp VIP confirm",
        budgetShare: "40%",
        targetKpi: ">85% TAL Match · >80% Show-Up Rate",
      },
      {
        channel: "Peer Advisory Chair Referrals",
        targeting:
          "2–3 respected enterprise CISOs/CIOs per city co-chairing the roundtable discussion",
        offer: "Co-Chair Authority + Curated Peer Nominations",
        cadence: "Activated Weeks 1–6 before general invites",
        budgetShare: "25%",
        targetKpi: "30–40% Seats Filled via Peer Referrals",
      },
      {
        channel: "TAL-Filtered LinkedIn Thought-Leader Ads",
        targeting:
          "Strict company-list upload (sponsor TAL) + C-Level/VP job titles only",
        offer: "Vendor-Neutral Benchmark Brief + Seat Request",
        cadence: "4-week sprint prior to event lock-in",
        budgetShare: "25%",
        targetKpi: "Qualified Executive Seat Requests",
      },
      {
        channel: "Post-Event Peer Brief Loop",
        targeting:
          "Attendees & invited TAL executives who could not make the date",
        offer: "Exclusive Chatham House Takeaways Report + Next Session Priority",
        cadence: "48 hours post-event",
        budgetShare: "10%",
        targetKpi: "Repeat Attendance & 1-on-1 Opt-Ins",
      },
    ],
    GTN: [
      {
        channel: "GTN Editorial & Executive Podcast",
        targeting:
          "APAC & MEA C-suite tech leaders, regulators & enterprise architects",
        offer: "Keynote Speaker Spotlights, Research Benchmarks & VIP Pass Access",
        cadence: "Weekly editorial drops & podcast clips",
        budgetShare: "35%",
        targetKpi: "Organic C-Suite Delegate Opt-Ins",
      },
      {
        channel: "Call for Speakers & Advisory Council",
        targeting:
          "Senior CIOs, CISOs, Policy Regulators & Analysts",
        offer: "Main-Stage Keynote, Panel Seat & VIP Lounge Credentials",
        cadence: "Weeks 1–8 pre-summit",
        budgetShare: "25%",
        targetKpi: "15+ Headline C-Suite Speakers Confirmed",
      },
      {
        channel: "LinkedIn & Newsletter Delegate Waves",
        targeting:
          "Director+ & C-Suite personas across target enterprise sectors in host city & region",
        offer: "Complimentary Vetted VIP Delegate Pass & Guided Expo Showcase",
        cadence: "4 structured registration waves (T-12w to T-1w)",
        budgetShare: "25%",
        targetKpi: "800+ Registered Senior Delegates",
      },
      {
        channel: "Partner & Association Syndication",
        targeting:
          "Regional cybersecurity, cloud, fintech & CIO chapters",
        offer: "Community Partner Allocation & Awards Nominations",
        cadence: "Bi-weekly partner co-marketing",
        budgetShare: "15%",
        targetKpi: "25% Partner-Sourced VIP Registrations",
      },
    ],
  },
};

export const TwoFrontGtmView: React.FC<TwoFrontGtmViewProps> = ({
  initialFront,
  activeProject,
  campaigns,
  roadmapPhases,
  onAddCampaign,
  onToggleCampaignStatus,
  onDeleteCampaign,
  onToggleRoadmapCheck,
  onReplaceBrandRoadmap,
  onSwitchFrontNav,
}) => {
  const [frontTab, setFrontTab] = useState<"Front 1" | "Front 2">(
    initialFront
  );
  const [brandLens, setBrandLens] = useState<BrandKey>(activeProject.brand);
  const [channel, setChannel] = useState(
    initialFront === "Front 1" ? "LinkedIn ABM" : "LinkedIn Thought-Leader Ads"
  );
  const [vertical, setVertical] = useState(activeProject.vertical);
  const [region, setRegion] = useState(activeProject.region);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    setFrontTab(initialFront);
    setChannel(
      initialFront === "Front 1"
        ? "LinkedIn ABM"
        : "LinkedIn Thought-Leader Ads"
    );
  }, [initialFront]);

  useEffect(() => {
    setBrandLens(activeProject.brand);
    setVertical(activeProject.vertical);
    setRegion(activeProject.region);
  }, [
    activeProject.id,
    activeProject.brand,
    activeProject.vertical,
    activeProject.region,
  ]);

  const front1Campaigns = campaigns.filter((c) => c.front === "Front 1");
  const front2Campaigns = campaigns.filter((c) => c.front === "Front 2");
  const activeCampaigns = (
    frontTab === "Front 1" ? front1Campaigns : front2Campaigns
  ).filter((c) => c.brand === brandLens);

  const strategyRows =
    frontTab === "Front 1" ? FRONT1_STRATEGY_ROWS : FRONT2_STRATEGY_ROWS;
  const channelRows = CHANNEL_PLANS[frontTab][brandLens];

  const handleTabSwitch = (next: "Front 1" | "Front 2") => {
    setFrontTab(next);
    onSwitchFrontNav(next);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const data = await postJson<
        Omit<
          GtmCampaign,
          "id" | "front" | "brand" | "channel" | "region" | "status"
        >
      >("/api/ai/generate-gtm", {
        front: frontTab,
        brand: brandLens,
        vertical,
        region,
        channel,
      });

      onAddCampaign({
        id: `gtm-${Date.now()}`,
        front: frontTab,
        brand: brandLens,
        channel,
        region,
        status: "Draft",
        ...data,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate brief.");
    } finally {
      setLoading(false);
    }
  };

  const handleCopyAd = (camp: GtmCampaign) => {
    const copyText = [
      `${camp.campaignName} (${camp.front} · ${camp.brand} · ${camp.channel})`,
      `Persona: ${camp.targetPersona}`,
      `Headline: ${camp.adHeadline}`,
      `Body: ${camp.adCopy}`,
      `Primary KPI: ${camp.primaryKpi}`,
    ].join("\n");
    navigator.clipboard.writeText(copyText);
    setCopiedId(camp.id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  return (
    <div className="space-y-8">
      {/* Top Strategic Header & Dual Controls (Front + Brand Lens) */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {frontTab === "Front 1"
              ? "Front 1 · Sponsor GTM & Performance Strategy"
              : "Front 2 · Executive TAL GTM & Community Strategy"}
          </h1>
          <InfoTip
            title="Unified Two-Front Strategy Playbook"
            text="A complete GTM blueprint separating CxO Tech Exchange (intimate Round Tables, Webinars, Masterclasses — zero booths) from Global Tech Nexus (Flagship Conferences, Summits, Exhibitor & Sponsor Booths), synchronized across a 16-week Front 1 ↔ Front 2 Roadmap."
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Brand Model Selector */}
          <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/80 p-1">
            <button
              type="button"
              onClick={() => setBrandLens("CTE")}
              className={`rounded-lg px-3.5 py-2 text-[14px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                brandLens === "CTE"
                  ? "bg-white text-slate-950 shadow-sm"
                  : "text-slate-700 hover:text-slate-900"
              }`}
            >
              CTE · Intimate Formats (No Booths)
            </button>
            <button
              type="button"
              onClick={() => setBrandLens("GTN")}
              className={`rounded-lg px-3.5 py-2 text-[14px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                brandLens === "GTN"
                  ? "bg-white text-slate-950 shadow-sm"
                  : "text-slate-700 hover:text-slate-900"
              }`}
            >
              GTN · Conferences &amp; Booths
            </button>
          </div>

          {/* Front Selector */}
          <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/80 p-1">
            <button
              type="button"
              onClick={() => handleTabSwitch("Front 1")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[14px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                frontTab === "Front 1"
                  ? "bg-white text-indigo-800 shadow-sm"
                  : "text-slate-700 hover:text-slate-900"
              }`}
            >
              <Briefcase className="h-4 w-4" />
              Front 1 · Sponsors
            </button>
            <button
              type="button"
              onClick={() => handleTabSwitch("Front 2")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[14px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                frontTab === "Front 2"
                  ? "bg-white text-emerald-800 shadow-sm"
                  : "text-slate-700 hover:text-slate-900"
              }`}
            >
              <Users className="h-4 w-4" />
              Front 2 · TAL Buyers
            </button>
          </div>
        </div>
      </div>

      {/* SECTION 1: Full-Fledged Strategic Positioning Blueprint (CTE vs GTN Matrix) */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-slate-900">
              1. {frontTab} Commercial &amp; Positioning Strategy (CTE vs. GTN)
            </h2>
            <InfoTip
              title="Why Both Brands Stay Distinct"
              text="CxO Tech Exchange sells intimate, booth-free peer formats backed by outcome-guaranteed MQL/1-on-1 milestones. Global Tech Nexus sells flagship conferences, summits, exhibitor/sponsor booths, keynotes, and turnkey program curation."
            />
          </div>
          <span className="text-[14px] font-semibold text-slate-600">
            Active Brand Focus:{" "}
            <strong className="text-slate-900">
              {brandLens === "CTE"
                ? "CxO Tech Exchange (No Booths)"
                : "Global Tech Nexus (Conferences & Booths)"}
            </strong>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[14px] font-semibold text-slate-700">
                <th className="py-3.5 px-6 w-56">Strategic Pillar</th>
                <th
                  className={`py-3.5 px-5 ${
                    brandLens === "CTE"
                      ? "bg-indigo-50/70 text-indigo-950"
                      : ""
                  }`}
                >
                  CxO Tech Exchange (CTE) — Direct Intimate Formats (No Booths)
                </th>
                <th
                  className={`py-3.5 px-5 ${
                    brandLens === "GTN"
                      ? "bg-indigo-50/70 text-indigo-950"
                      : ""
                  }`}
                >
                  Global Tech Nexus (GTN) — Conferences, Summits &amp; Booths
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-[15px] leading-relaxed">
              {strategyRows.map((row) => (
                <tr key={row.dimension} className="align-top">
                  <td className="py-4 px-6 font-bold text-slate-900">
                    {row.dimension}
                  </td>
                  <td
                    className={`py-4 px-5 text-slate-800 ${
                      brandLens === "CTE" ? "bg-indigo-50/25" : ""
                    }`}
                  >
                    {row.cte}
                  </td>
                  <td
                    className={`py-4 px-5 text-slate-800 ${
                      brandLens === "GTN" ? "bg-indigo-50/25" : ""
                    }`}
                  >
                    {row.gtn}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* SECTION 2: Synchronized 16-Week Front 1 <-> Front 2 GTM Roadmap Visualization */}
      <GtmRoadmapVisualizer
        brand={brandLens}
        activeProject={activeProject}
        phases={roadmapPhases}
        onToggleCheck={onToggleRoadmapCheck}
        onReplaceBrandRoadmap={onReplaceBrandRoadmap}
      />

      {/* SECTION 3: Full-Funnel Performance Marketing & Channel Architecture */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-slate-900">
              3. Performance Marketing Channel Plan · {brandLens} ({frontTab})
            </h2>
            <InfoTip
              title="Channel Execution & Mix"
              text="Concrete channel allocation, exact targeting parameters, lead magnets/offers, cadence, budget split, and conversion KPIs for the selected brand and front."
            />
          </div>
          <span className="text-[14px] font-mono tabular-nums text-slate-600">
            100% Budget Allocation Across 4 Core Channels
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[14px] font-semibold text-slate-700">
                <th className="py-3.5 px-6">Channel</th>
                <th className="py-3.5 px-4">Audience &amp; Targeting Rules</th>
                <th className="py-3.5 px-4">Offer / Conversion Asset</th>
                <th className="py-3.5 px-4">Cadence</th>
                <th className="py-3.5 px-4 text-right">Mix</th>
                <th className="py-3.5 px-6">Primary KPI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-[15px]">
              {channelRows.map((row) => (
                <tr key={row.channel} className="align-top hover:bg-slate-50/70">
                  <td className="py-4 px-6 font-bold text-slate-900 whitespace-nowrap">
                    {row.channel}
                  </td>
                  <td className="py-4 px-4 text-slate-800 max-w-xs">
                    {row.targeting}
                  </td>
                  <td className="py-4 px-4 text-slate-800 max-w-xs">
                    {row.offer}
                  </td>
                  <td className="py-4 px-4 text-slate-700 whitespace-nowrap">
                    {row.cadence}
                  </td>
                  <td className="py-4 px-4 text-right font-mono tabular-nums font-bold text-slate-900">
                    {row.budgetShare}
                  </td>
                  <td className="py-4 px-6 font-medium text-slate-900">
                    {row.targetKpi}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* SECTION 4: Interactive Campaign Creative & Execution Workbench */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-5">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-slate-900">
              4. Campaign Creative Workbench · {brandLens} ({frontTab})
            </h2>
            <InfoTip text="Generate ready-to-launch ad copy, headlines, and campaign briefs strictly adhering to CTE (intimate/no booths) or GTN (conferences/exhibitor booths) rules." />
          </div>
        </div>

        {/* Inline Generator Bar */}
        <form
          onSubmit={handleGenerate}
          className="border-b border-slate-200 bg-slate-50/70 px-6 py-5 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
                Channel
              </label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-[15px] text-slate-900"
              >
                {frontTab === "Front 1" ? (
                  <>
                    <option value="LinkedIn ABM">
                      LinkedIn ABM (Sponsor CMOs)
                    </option>
                    <option value="Google Search Ads">
                      Google Search High-Intent Ads
                    </option>
                    <option value="Trigger-Based Outbound ABM">
                      Trigger-Based Outbound ABM
                    </option>
                    <option value="Case-Study Retargeting">
                      Proof &amp; Case-Study Retargeting
                    </option>
                  </>
                ) : (
                  <>
                    <option value="LinkedIn Thought-Leader Ads">
                      LinkedIn Thought-Leader Ads (TAL)
                    </option>
                    <option value="GTN Editorial & Podcast Flywheel">
                      GTN Editorial &amp; Podcast Flywheel
                    </option>
                    <option value="Peer Advisory Referral Loop">
                      Peer Advisory Chair Referral Loop
                    </option>
                    <option value="Executive Concierge Email">
                      1-to-1 Executive Concierge Email
                    </option>
                  </>
                )}
              </select>
            </div>

            <div>
              <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
                Vertical
              </label>
              <input
                value={vertical}
                onChange={(e) => setVertical(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-[15px] text-slate-900"
              />
            </div>

            <div>
              <label className="block text-[14px] font-semibold text-slate-700 mb-1.5">
                Region
              </label>
              <input
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-[15px] text-slate-900"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={loading}
                className={`w-full inline-flex items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-[15px] font-semibold text-white disabled:opacity-60 cursor-pointer ${
                  frontTab === "Front 1"
                    ? "bg-indigo-700 hover:bg-indigo-800"
                    : "bg-emerald-700 hover:bg-emerald-800"
                }`}
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Generating...
                  </>
                ) : (
                  <>
                    <Megaphone className="h-4 w-4" />
                    Generate {brandLens} Brief
                  </>
                )}
              </button>
            </div>
          </div>

          {error && (
            <p className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-[15px] text-red-800">
              {error}
            </p>
          )}
        </form>

        {/* Active Campaigns List */}
        <div className="divide-y divide-slate-200">
          {activeCampaigns.length === 0 ? (
            <div className="p-6 text-[15px] text-slate-600">
              No saved {brandLens} campaigns for {frontTab} yet. Generate your
              first tailored brief above.
            </div>
          ) : (
            activeCampaigns.map((camp) => (
              <div key={camp.id} className="p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <p
                      className={`text-[14px] font-semibold ${
                        camp.front === "Front 1"
                          ? "text-indigo-700"
                          : "text-emerald-700"
                      }`}
                    >
                      {camp.brand} · {camp.channel} · {camp.region}
                    </p>
                    <h3 className="text-lg font-bold text-slate-900">
                      {camp.campaignName}
                    </h3>
                    <p className="text-[14px] text-slate-600">
                      Persona: {camp.targetPersona} · Primary KPI:{" "}
                      <strong className="text-slate-900">
                        {camp.primaryKpi}
                      </strong>
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopyAd(camp)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-[14px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      {copiedId === camp.id ? (
                        <>
                          <Check className="h-4 w-4 text-emerald-700" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" />
                          Copy
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleCampaignStatus(camp.id)}
                      className={`rounded-lg px-3.5 py-1.5 text-[14px] font-semibold cursor-pointer ${
                        camp.status === "Active"
                          ? "bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      {camp.status}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCampaign(camp.id)}
                      aria-label={`Delete ${camp.campaignName}`}
                      className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-[15px]">
                  <div className="space-y-2">
                    <p className="text-slate-700">
                      <strong className="text-slate-900">Pain Point:</strong>{" "}
                      {camp.painPoint}
                    </p>
                    <p className="text-slate-700">
                      <strong className="text-slate-900">Core Message:</strong>{" "}
                      {camp.messagingHook}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 space-y-1.5">
                    <p className="font-bold text-slate-900">{camp.adHeadline}</p>
                    <p className="text-slate-700 leading-relaxed">
                      {camp.adCopy}
                    </p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
