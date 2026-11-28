import { PlatformState } from "../types/platform";

export const ACQUISITION_PROJECT_ID = "sys-client-acquisition";

export const INITIAL_PLATFORM_STATE: PlatformState = {
  activeProjectId: "proj-cybershield-apac",
  projects: [
    {
      id: ACQUISITION_PROJECT_ID,
      name: "Always-On Client Acquisition",
      brand: "CTE",
      eventFormat: "Round Table",
      vertical: "AI, Cloud & Cybersecurity",
      region: "APAC & MEA",
      city: "Bengaluru / Dubai / Singapore",
      status: "Active",
      isSystemAcquisition: true,
      createdAt: "Running Continuously",
      front1: {
        sponsorName: "Net-New Sponsor Pipeline",
        contractModel:
          "Acquiring paying sponsors for Round Tables, Webinars, Masterclasses & Bespoke Events",
        totalMqlTarget: 200,
        milestoneMqlTarget: 70,
        totalMeetingsTarget: 60,
        milestoneMeetingsTarget: 20,
        currentMilestone: 1,
        installmentStatus: "In Progress",
      },
      front2: {
        talAccounts: ["Cross-Industry Enterprise Benchmarks"],
        targetPersonas: ["CIO", "CISO", "CTO", "CDO"],
        eventDate: "Rolling Monthly Calendar",
        venueOrPlatform: "Multi-City & Virtual Boardroom",
        vendorNeutralVerified: true,
      },
    },
    {
      id: "proj-cybershield-apac",
      name: "SentinelGrid — Zero-Trust CISO Roundtable",
      brand: "CTE",
      eventFormat: "Round Table",
      vertical: "Cybersecurity",
      region: "India & Middle East",
      city: "Bengaluru",
      status: "Active",
      createdAt: "2026-11-12",
      front1: {
        sponsorId: "sp-1",
        sponsorName: "SentinelGrid Cloud Security",
        contractModel: "CTE Outcome Subscription · 3x 4-Month Milestones",
        totalMqlTarget: 200,
        milestoneMqlTarget: 70,
        totalMeetingsTarget: 60,
        milestoneMeetingsTarget: 20,
        currentMilestone: 1,
        installmentStatus: "In Progress",
      },
      front2: {
        talAccounts: [
          "HDFC Bank",
          "Infosys",
          "Reliance Jio",
          "Axis Bank",
          "Airtel",
          "Flipkart",
        ],
        targetPersonas: [
          "CISO",
          "CIO",
          "VP Infrastructure",
          "Head of Cloud Security",
        ],
        eventDate: "2026-12-18",
        venueOrPlatform: "The Leela Palace, Bengaluru",
        vendorNeutralVerified: true,
      },
    },
  ],
  sponsors: [
    {
      id: "sp-1",
      projectId: "proj-cybershield-apac",
      company: "SentinelGrid Cloud Security",
      vertical: "Cybersecurity",
      region: "India & MEA",
      decisionMaker: "Ananya Deshmukh",
      role: "Director of Field Marketing, APJ",
      emailPattern: "ananya.deshmukh@sentinelgrid.io",
      buyingSignal:
        "Expanded Bengaluru enterprise sales team and seeking BFSI CISO pipeline.",
      recommendedBrand: "CTE",
      recommendedFormat: "Round Table",
      fitTier: "High",
      stage: "Won",
    },
    {
      id: "sp-2",
      projectId: ACQUISITION_PROJECT_ID,
      company: "VectraFlow Enterprise AI",
      vertical: "Enterprise AI",
      region: "Singapore & India",
      decisionMaker: "Marcus Tan",
      role: "VP Demand Generation, APAC",
      emailPattern: "m.tan@vectraflow.ai",
      buyingSignal:
        "Hiring APAC ABM Lead following Series C expansion into enterprise banking.",
      recommendedBrand: "CTE",
      recommendedFormat: "Masterclass",
      fitTier: "High",
      stage: "Discovered",
    },
    {
      id: "sp-3",
      projectId: ACQUISITION_PROJECT_ID,
      company: "CloudScale FinOps",
      vertical: "Cloud Infrastructure",
      region: "UAE & Saudi Arabia",
      decisionMaker: "Tariq Al-Mansoor",
      role: "Regional Marketing Director, MEA",
      emailPattern: "tariq@cloudscalefinops.com",
      buyingSignal:
        "Sponsored GITEX 2026; shifting budget toward curated CIO dinners.",
      recommendedBrand: "CTE",
      recommendedFormat: "Executive Dinner",
      fitTier: "High",
      stage: "Pitch Sent",
    },
    {
      id: "sp-4",
      projectId: ACQUISITION_PROJECT_ID,
      company: "NexaPay Core Systems",
      vertical: "FinTech",
      region: "India & SEA",
      decisionMaker: "Priya Krishnan",
      role: "Head of Enterprise Events",
      emailPattern: "priya.k@nexapaycore.com",
      buyingSignal:
        "Launching regulated payments suite; needs keynote authority & CTO access.",
      recommendedBrand: "GTN",
      recommendedFormat: "Flagship Summit",
      fitTier: "Medium",
      stage: "Discovered",
    },
  ],
  pitches: [
    {
      id: "pitch-1",
      projectId: "proj-cybershield-apac",
      sponsorName: "SentinelGrid Cloud Security",
      brand: "CTE",
      eventFormat: "Round Table",
      title: "Outcome-Guaranteed CISO Pipeline Program — India BFSI & Telecom",
      createdAt: "2026-11-10",
      approvalStatus: "Approved",
      slides: [
        {
          heading: "1. The Enterprise Access Challenge",
          bullets: [
            "Tier-1 CISOs ignore cold outbound and overcrowded exhibition booths.",
            "Breaking into named BFSI and Telecom TAL accounts requires trusted peer settings.",
          ],
        },
        {
          heading: "2. CxO Tech Exchange Commercial Guarantee",
          bullets: [
            "We charge by verified pipeline results, not event format.",
            "200+ vetted MQLs annually (70+ every 4 months) plus 60+ curated 1-on-1 meetings.",
            "Three milestone-linked installments verified before each release.",
          ],
          commercialNote: "Installment 1 unlocks upon 70 MQLs & 20 1-on-1s.",
        },
        {
          heading: "3. Format-Agnostic Execution Mix",
          bullets: [
            "Invite-only 25-seat CISO Round Table in Bengaluru (Chatham House Rule).",
            "Follow-up Digital Boardroom for Mumbai & Delhi NCR accounts.",
            "Concierge-scheduled 1-on-1 discovery briefings with opted-in TAL buyers.",
          ],
        },
        {
          heading: "4. Target Account Alignment & Reporting",
          bullets: [
            "100% net-new account-mapped executive outreach built specifically for your TAL.",
            "Live Sponsor Portal with invite-to-SQL transparency and post-event intent brief.",
          ],
        },
      ],
    },
  ],
  talExecutives: [
    {
      id: "tal-1",
      projectId: "proj-cybershield-apac",
      name: "Rajeshwar Nair",
      title: "SVP & Chief Information Security Officer",
      company: "HDFC Bank",
      region: "Mumbai / Bengaluru",
      emailPattern: "r.nair@hdfcbank.com",
      topicHook:
        "RBI resilience guidelines and zero-trust architecture across hybrid banking.",
      outreachStage: "1-on-1 SQL",
      matchedSponsorRep: "Siddharth Rao (Enterprise AE)",
    },
    {
      id: "tal-2",
      projectId: "proj-cybershield-apac",
      name: "Meera Subramanian",
      title: "VP Cloud Infrastructure & Security",
      company: "Infosys",
      region: "Bengaluru",
      emailPattern: "meera.s@infosys.com",
      topicHook: "Securing multi-cloud enterprise AI workloads at scale.",
      outreachStage: "MQL Qualified",
      matchedSponsorRep: "Siddharth Rao (Enterprise AE)",
    },
    {
      id: "tal-3",
      projectId: "proj-cybershield-apac",
      name: "Vikramaditya Joshi",
      title: "Head of Cyber Defense",
      company: "Reliance Jio",
      region: "Mumbai",
      emailPattern: "vikram.joshi@jio.com",
      topicHook: "5G core security telemetry and automated threat containment.",
      outreachStage: "RSVP Confirmed",
    },
    {
      id: "tal-4",
      projectId: "proj-cybershield-apac",
      name: "Deepika Menon",
      title: "Chief Information Officer",
      company: "Axis Bank",
      region: "Mumbai",
      emailPattern: "deepika.menon@axisbank.com",
      topicHook:
        "Board-level cyber risk reporting and third-party vendor governance.",
      outreachStage: "Follow-Up Sent",
    },
    {
      id: "tal-5",
      projectId: "proj-cybershield-apac",
      name: "Arjun Malhotra",
      title: "VP Engineering & Platform Trust",
      company: "Flipkart",
      region: "Bengaluru",
      emailPattern: "arjun.m@flipkart.com",
      topicHook: "High-throughput API security during peak commerce surges.",
      outreachStage: "Invited",
    },
    {
      id: "tal-6",
      projectId: "proj-cybershield-apac",
      name: "Karthik Sundaram",
      title: "CISO Office — Enterprise Networks",
      company: "Airtel",
      region: "Gurugram",
      emailPattern: "karthik.s@airtel.com",
      topicHook:
        "Zero-trust identity governance across distributed telecom infrastructure.",
      outreachStage: "Identified",
    },
  ],
  logistics: [
    {
      id: "log-1",
      projectId: "proj-cybershield-apac",
      phase: "Pre-Event",
      task: "Lock private boardroom AV, U-shape seating for 25, and fine-dining menu at The Leela Palace",
      owner: "Event Concierge",
      dueOffset: "T-21 Days",
      completed: true,
    },
    {
      id: "log-2",
      projectId: "proj-cybershield-apac",
      phase: "Vendor-Neutral Guardrail",
      task: "Audit roundtable agenda & moderator questions — confirm zero product-pitch slides",
      owner: "VP Revenue Ops",
      dueOffset: "T-14 Days",
      completed: true,
    },
    {
      id: "log-3",
      projectId: "proj-cybershield-apac",
      phase: "1-on-1 Matchmaking",
      task: "Pair top 8 Tier-1 BFSI CISOs with sponsor executive reps for pre-approved 15-min briefings",
      owner: "Outreach Ops",
      dueOffset: "T-5 Days",
      completed: false,
    },
    {
      id: "log-4",
      projectId: "proj-cybershield-apac",
      phase: "On-Site / Live",
      task: "Send 48-hour VIP concierge WhatsApp/calendar confirmation and QR check-in sheet",
      owner: "Event Concierge",
      dueOffset: "T-2 Days",
      completed: false,
    },
  ],
  reports: [],
  agents: [
    {
      id: "ag-vp",
      name: "VP Revenue Ops",
      department: "Control",
      reportsTo: "Executive Board (You)",
      triggerMode: "On Project Spin-Up",
      active: true,
      responsibility:
        "Pairs Front 1 sponsor commitments with Front 2 TAL execution and routes deliverables to your approval queue.",
      targetSection: "projects",
      actionLabel: "Open Projects Hub",
    },
    {
      id: "ag-sponsor",
      name: "Sponsor Intelligence",
      department: "Front 1",
      reportsTo: "VP Revenue Ops",
      triggerMode: "On-Demand Discovery",
      active: true,
      responsibility:
        "Builds net-new sponsor prospect databases for Round Tables, Webinars, Masterclasses, and Flagship Summits.",
      targetSection: "sponsors",
      actionLabel: "Find Sponsors",
    },
    {
      id: "ag-pitch",
      name: "Pitch Architect",
      department: "Front 1",
      reportsTo: "VP Revenue Ops",
      triggerMode: "On Sponsor Selection",
      active: true,
      responsibility:
        "Generates customized GTN & CTE sponsorship pitch decks with 4-month milestone structures.",
      targetSection: "pitches",
      actionLabel: "Build Pitch Deck",
    },
    {
      id: "ag-gtm-f1",
      name: "Front 1 GTM Strategist",
      department: "Front 1",
      reportsTo: "VP Revenue Ops",
      triggerMode: "Campaign Launch",
      active: true,
      responsibility:
        "Creates LinkedIn ABM, Google Search, and outbound campaigns targeting paying B2B tech sponsors.",
      targetSection: "front1-gtm",
      actionLabel: "Open Front 1 GTM",
    },
    {
      id: "ag-tal",
      name: "TAL Research & Outreach",
      department: "Front 2",
      reportsTo: "VP Revenue Ops",
      triggerMode: "On TAL Upload",
      active: true,
      responsibility:
        "Builds brand-new account-mapped executive lists (zero legacy DB) and drafts strictly vendor-neutral peer invites.",
      targetSection: "tal",
      actionLabel: "Build TAL List",
    },
    {
      id: "ag-logistics",
      name: "Event Concierge",
      department: "Front 2",
      reportsTo: "VP Revenue Ops",
      triggerMode: "Pre-Event & Live",
      active: true,
      responsibility:
        "Runs venue/virtual checklists, Chatham House vendor-neutral audits, and 1-on-1 executive matchmaking.",
      targetSection: "logistics",
      actionLabel: "Open Logistics",
    },
    {
      id: "ag-roi",
      name: "Post-Event ROI & Front 2 GTM",
      department: "Front 2",
      reportsTo: "VP Revenue Ops",
      triggerMode: "Post-Event",
      active: true,
      responsibility:
        "Synthesizes attendance, MQL/SQL attribution, renewal angles, and executive community demand campaigns.",
      targetSection: "roi",
      actionLabel: "Run ROI Analysis",
    },
  ],
  approvals: [
    {
      id: "app-1",
      projectId: ACQUISITION_PROJECT_ID,
      front: "Front 1",
      agentName: "Sponsor Intelligence",
      title: "Approve outreach to VectraFlow Enterprise AI",
      summary:
        "High-fit APAC Series C vendor hiring ABM Lead. Recommended CTE Masterclass entry offer.",
      status: "Pending",
      createdAt: "Today · 10:15",
      targetType: "sponsor",
      targetId: "sp-2",
    },
    {
      id: "app-2",
      projectId: "proj-cybershield-apac",
      front: "Front 2",
      agentName: "TAL Research & Outreach",
      title:
        "Approve vendor-neutral roundtable invite to Karthik Sundaram (Airtel)",
      summary:
        "Verified TAL account match. Topic hook focuses on telecom zero-trust governance (zero vendor mentions).",
      status: "Pending",
      createdAt: "Today · 11:40",
      targetType: "tal",
      targetId: "tal-6",
    },
  ],
  gtmCampaigns: [
    {
      id: "gtm-1",
      front: "Front 1",
      brand: "CTE",
      campaignName: "Direct CISO Pipeline — Intimate Roundtables & Masterclasses",
      channel: "LinkedIn ABM",
      region: "India & Singapore",
      targetPersona: "Field Marketing Managers, Head of ABM, VP Demand Gen",
      painPoint:
        "Cold outbound bounces off C-level buyers and large generic events deliver junior leads instead of named TAL accounts.",
      messagingHook:
        "Intimate, direct executive access with zero exhibition clutter — 70+ vetted MQLs and 20+ curated 1-on-1s every 4 months.",
      adHeadline: "Direct CISO roundtables built strictly around your Target Account List",
      adCopy:
        "Skip passive brand awareness. CxO Tech Exchange pairs your leadership with 15–30 vetted CIOs and CISOs via invite-only Round Tables, Masterclasses, and Digital Boardrooms — guaranteeing 200+ MQLs and 60+ 1-on-1 meetings annually.",
      primaryKpi: "Sponsor SQLs & 4-Month Milestone Close Rate",
      status: "Active",
    },
    {
      id: "gtm-2",
      front: "Front 1",
      brand: "GTN",
      campaignName: "Flagship Conferences, Exhibitor Booths & Turnkey Curation",
      channel: "Google Search & Executive ABM",
      region: "APAC & MEA",
      targetPersona:
        "VP Brand & Events, Enterprise Sponsorship Leads, Exhibition Organizers",
      painPoint:
        "High-visibility conference booths and keynote sponsorships underperform when organizers fail to draw senior C-suite & regulator delegations.",
      messagingHook:
        "Flagship summits with curated exhibitor & sponsor booths, keynote slots, and proven turnkey program development (Black Hat India blueprint).",
      adHeadline:
        "Anchor exhibitor booths & keynotes at APAC & MEA flagship tech summits",
      adCopy:
        "Partner with Global Tech Nexus for multi-tier conference sponsorships, high-footfall exhibitor booths, keynote placements, or turnkey conference curation and speaker acquisition.",
      primaryKpi: "Exhibitor Booth Bookings, Tier-1 Sponsorships & Curation Retainers",
      status: "Active",
    },
    {
      id: "gtm-3",
      front: "Front 2",
      brand: "CTE",
      campaignName: "Chatham House Peer Exchange — BFSI & Enterprise CISOs",
      channel: "LinkedIn Thought-Leader Ads",
      region: "Bengaluru, Mumbai, Dubai",
      targetPersona: "CIO, CISO, CTO, CDO, VP Infrastructure",
      painPoint:
        "Vendor sales pitch fatigue and lack of candid peer benchmarking on AI governance and zero-trust resilience.",
      messagingHook:
        "Invite-only, cost-free intimate peer roundtable (15–25 leaders) under Chatham House Rule — zero sales pitches.",
      adHeadline: "20 CISOs. One private table. Real zero-trust playbooks.",
      adCopy:
        "Request a seat at our Bengaluru executive roundtable covering RBI resilience, AI security governance, and board risk metrics alongside verified enterprise peers.",
      primaryKpi: "TAL Account Match Rate % & VIP Show-Up Rate",
      status: "Active",
    },
    {
      id: "gtm-4",
      front: "Front 2",
      brand: "GTN",
      campaignName: "Delegate & Speaker Authority — APAC & MEA Flagship Summits",
      channel: "GTN Editorial & Podcast Flywheel",
      region: "APAC & MEA",
      targetPersona: "C-Suite Tech Leaders, Regulators, Policymakers, Enterprise Architects",
      painPoint:
        "Conference agendas diluted by sponsored product demos instead of independent research and regulatory insight.",
      messagingHook:
        "Editorial-led summit tracks, regulator keynotes, and curated technology showcases built by senior practitioners.",
      adHeadline: "Join 800+ APAC & MEA technology leaders and regulators on stage",
      adCopy:
        "Explore Global Tech Nexus flagship summit agendas, VIP delegate passes, and executive benchmark panels across AI, Cloud, Cybersecurity, and FinTech.",
      primaryKpi: "C-Suite Delegate Registration & Senior Speaker Acceptance Rate",
      status: "Active",
    },
  ],
  gtmRoadmap: [
    // CTE 16-Week Synchronized Roadmap (Intimate formats, NO booths)
    {
      id: "rm-cte-1",
      brand: "CTE",
      phaseLabel: "Phase 1 · Weeks 1–4",
      phaseTitle: "Market Intelligence & Net-New Database Build",
      alignmentBridge:
        "Front 1 identifies high-intent sponsors hiring regional ABM/Field teams while Front 2 validates fresh C-level TAL personas in the exact same verticals so pitches launch with live buyer proof.",
      front1: {
        marketingMilestone:
          "Build 150-account net-new Sponsor Prospect DB across AI, Cloud, Cyber & FinTech in APAC/MEA",
        milestoneDone: true,
        contentRelease:
          "Publish '2026 APAC/MEA Enterprise Pipeline Benchmark' one-pager contrasting intimate roundtables vs. cold outbound",
        contentDone: true,
        outreachSequence:
          "Launch 3-touch trigger outbound (funding, APAC hiring, ABM role openings) to Field CMOs & Demand Gen VPs",
        outreachDone: false,
        kpiTarget: "15 Sponsor Discovery Calls Booked",
      },
      front2: {
        marketingMilestone:
          "Construct net-new account-mapped TAL DB (120+ CIO/CISO/CTO records) with zero legacy DB dependency",
        milestoneDone: true,
        contentRelease:
          "Release vendor-neutral 'State of Zero-Trust & AI Governance' peer discussion brief to seed executive curiosity",
        contentDone: false,
        outreachSequence:
          "Recruit 2–3 anchor enterprise CISOs/CIOs as Roundtable Chairs to establish peer credibility before general invites",
        outreachDone: false,
        kpiTarget: "3 Anchor Peer Chairs Confirmed",
      },
    },
    {
      id: "rm-cte-2",
      brand: "CTE",
      phaseLabel: "Phase 2 · Weeks 5–8",
      phaseTitle: "Commercial Pitch Conversion & Early TAL Seating",
      alignmentBridge:
        "Confirmed Front 2 anchor chairs and peer themes validate Front 1 custom pitch decks, accelerating milestone contract closes and locking the client's exact Target Account List.",
      front1: {
        marketingMilestone:
          "Deliver customized format-agnostic Pitch Decks (Round Table + Masterclass + Digital Boardroom mix) with 4-month milestone SLA",
        milestoneDone: false,
        contentRelease:
          "Launch LinkedIn ABM retargeting showcasing 70+ MQL / 20+ 1-on-1 milestone guarantee & anonymized TAL penetration metrics",
        contentDone: false,
        outreachSequence:
          "Run executive pitch follow-ups with commercial milestone calculator and sample anonymized TAL roster",
        outreachDone: false,
        kpiTarget: "3–5 Signed Outcome Subscriptions",
      },
      front2: {
        marketingMilestone:
          "Ingest signed sponsor's exact TAL accounts and pass vendor-neutral agenda guardrail review",
        milestoneDone: false,
        contentRelease:
          "Run TAL-filtered LinkedIn Thought-Leader ads featuring anchor chair insights (zero vendor logos)",
        contentDone: false,
        outreachSequence:
          "Deploy personalized 3-touch Chatham House Rule invitation cadence (Email + LinkedIn + Concierge follow-up) to Tier-1 TAL buyers",
        outreachDone: false,
        kpiTarget: "50% Seat Capacity Reserved from TAL",
      },
    },
    {
      id: "rm-cte-3",
      brand: "CTE",
      phaseLabel: "Phase 3 · Weeks 9–12",
      phaseTitle: "VIP Lock-In, 1-on-1 Matchmaking & Live Execution",
      alignmentBridge:
        "Front 2 concierge attendance and pre-approved 1-on-1 executive briefings directly convert into verifiable Front 1 Client Portal MQLs and SQLs.",
      front1: {
        marketingMilestone:
          "Activate live Client Milestone Portal with real-time RSVP seniority and TAL coverage visibility",
        milestoneDone: false,
        contentRelease:
          "Deliver Sponsor Pre-Event Executive Dossier (attendee priorities, peer questions, non-sales conversation guide)",
        contentDone: false,
        outreachSequence:
          "Conduct sponsor executive prep call to align AE reps on curated 1-on-1 briefing handoffs",
        outreachDone: false,
        kpiTarget: "100% Sponsor Prep & Portal Sign-Off",
      },
      front2: {
        marketingMilestone:
          "Execute intimate Round Table (15–30 seats), Digital Boardroom, or Masterclass with strict Chatham House moderation",
        milestoneDone: false,
        contentRelease:
          "Capture live peer polls, anonymized room sentiment, and opt-in executive problem statements",
        contentDone: false,
        outreachSequence:
          "Trigger T-7d, T-48h, and morning-of VIP concierge confirmations + waitlist backfill for >85% show-up rate",
        outreachDone: false,
        kpiTarget: "70+ Vetted MQLs · 20+ Curated 1-on-1s",
      },
    },
    {
      id: "rm-cte-4",
      brand: "CTE",
      phaseLabel: "Phase 4 · Weeks 13–16",
      phaseTitle: "ROI Attribution, Installment Verification & Expansion",
      alignmentBridge:
        "Front 2 post-event trend reports keep executives engaged in the community while powering Front 1 installment sign-offs, renewal upsells, and new sponsor acquisition.",
      front1: {
        marketingMilestone:
          "Present Post-Event ROI Report verifying 4-month MQL & 1-on-1 targets to release Installment 2",
        milestoneDone: false,
        contentRelease:
          "Publish anonymized Sponsor Pipeline Case Study back into Front 1 LinkedIn ABM & Google Search funnels",
        contentDone: false,
        outreachSequence:
          "Pitch Cycle 2 regional expansion (e.g. Bengaluru → Mumbai / Dubai Executive Dinner or Masterclass)",
        outreachDone: false,
        kpiTarget: "Installment 2 Released · >80% Renewal",
      },
      front2: {
        marketingMilestone:
          "Compile city/format show-up benchmarks and executive NPS to refine next quarter's peer topics",
        milestoneDone: false,
        contentRelease:
          "Distribute exclusive Chatham House Executive Takeaways Brief to attendees & invited non-attendees",
        contentDone: false,
        outreachSequence:
          "Send VIP thank-you notes, opt-in 1-on-1 scheduling links, and peer-referral invitations for next quarter's cohort",
        outreachDone: false,
        kpiTarget: "NPS > 65 · 30% Peer Referral Pipeline",
      },
    },
    // GTN 16-Week Synchronized Roadmap (Conferences, Summits, Exhibitor & Sponsor Booths)
    {
      id: "rm-gtn-1",
      brand: "GTN",
      phaseLabel: "Phase 1 · Weeks 1–4",
      phaseTitle: "Summit IP Architecture, Speaker Advisory & Sponsor Prospectus",
      alignmentBridge:
        "Front 2 locks high-authority C-suite & regulator advisory boards early so Front 1 can command premium pricing on Exhibitor Booths, Sponsor Booths, and Keynote Tiers.",
      front1: {
        marketingMilestone:
          "Finalize Flagship Conference floorplan (Exhibitor Booths, Sponsor Pavilions, Keynote & Panel tiers) and Turnkey Curation deck",
        milestoneDone: true,
        contentRelease:
          "Launch Summit Sponsorship Prospectus & Black Hat India-style Turnkey Program Development credentials pack",
        contentDone: true,
        outreachSequence:
          "Launch direct ABM outreach to VP Brand/Events, Enterprise Field Sponsors, and Global Exhibition Organizers",
        outreachDone: false,
        kpiTarget: "40% Early-Bird Anchor Booth Reservations",
      },
      front2: {
        marketingMilestone:
          "Form Summit Editorial Advisory Council (CIOs, CISOs, Policy Regulators across APAC & MEA)",
        milestoneDone: true,
        contentRelease:
          "Publish Call for Speakers, Flagship Conference Theme Manifesto, and GTN ICT editorial spotlight articles",
        contentDone: false,
        outreachSequence:
          "Invite keynote regulators, enterprise CIOs, and industry analysts for main-stage & track panels",
        outreachDone: false,
        kpiTarget: "15 Headline Keynote & Panel Speakers Locked",
      },
    },
    {
      id: "rm-gtn-2",
      brand: "GTN",
      phaseLabel: "Phase 2 · Weeks 5–8",
      phaseTitle: "Exhibitor Booth Fill & Large-Scale Delegate Demand Gen",
      alignmentBridge:
        "Announced Front 2 headline speakers and agenda tracks drive Front 1 exhibitor booth closings while sponsored content previews accelerate delegate registrations.",
      front1: {
        marketingMilestone:
          "Close Tier-1 Title Sponsors, Panel Slots, and Exhibition Floor Sponsor Booths",
        milestoneDone: false,
        contentRelease:
          "Deploy Google Search & LinkedIn ABM ads highlighting confirmed C-suite speaker lineup & exhibitor floor ROI",
        contentDone: false,
        outreachSequence:
          "Run competitive-event sponsor outreach targeting vendors exhibiting at rival APAC/MEA trade shows",
        outreachDone: false,
        kpiTarget: "85% Exhibitor Booth & Sponsorship Inventory Sold",
      },
      front2: {
        marketingMilestone:
          "Open VIP Enterprise Delegate & Enterprise Group Pass registration across target industries",
        milestoneDone: false,
        contentRelease:
          "Release GTN Executive Podcast interviews with keynote speakers and track-by-track agenda previews",
        contentDone: false,
        outreachSequence:
          "Run multi-wave editorial newsletter drops, LinkedIn Thought-Leader ads, and association partner blasts",
        outreachDone: false,
        kpiTarget: "500+ Qualified Enterprise Delegates Registered",
      },
    },
    {
      id: "rm-gtn-3",
      brand: "GTN",
      phaseLabel: "Phase 3 · Weeks 9–12",
      phaseTitle: "Expo Floor Logistics, Hosted Buyer Matching & Live Summit",
      alignmentBridge:
        "Front 2 curated VIP delegate traffic and hosted-buyer booth tours ensure Front 1 exhibitor booths and keynote sponsors hit measurable badge-scan and meeting volume.",
      front1: {
        marketingMilestone:
          "Complete exhibitor booth build specs, keynote slide approvals, and lead-capture scanner onboarding",
        milestoneDone: false,
        contentRelease:
          "Publish Official Summit Exhibitor & Innovation Showcase Guide distributed to all VIP delegates",
        contentDone: false,
        outreachSequence:
          "Coordinate sponsor VIP dinner add-ons and pre-booked booth demos with registered enterprise delegates",
        outreachDone: false,
        kpiTarget: "100% Exhibitor Booth Readiness · Zero AV Gaps",
      },
      front2: {
        marketingMilestone:
          "Deliver multi-track Flagship Summit, Awards Ceremony, and curated VIP Lounge networking",
        milestoneDone: false,
        contentRelease:
          "Run live social video clips, keynote quote graphics, and on-site GTN editorial video interviews",
        contentDone: false,
        outreachSequence:
          "Send delegate mobile agenda, VIP lounge pass, and guided booth-tour notifications throughout event days",
        outreachDone: false,
        kpiTarget: "800+ Summit Attendees · >70% Senior Decision Makers",
      },
    },
    {
      id: "rm-gtn-4",
      brand: "GTN",
      phaseLabel: "Phase 4 · Weeks 13–16",
      phaseTitle: "Post-Summit Media Flywheel, Booth ROI & Next-Year Rebooking",
      alignmentBridge:
        "Front 2 post-summit editorial coverage and awards highlight reels create immediate social proof that locks Front 1 early-bird booth renewals and turnkey curation retainers.",
      front1: {
        marketingMilestone:
          "Deliver Sponsor & Exhibitor Booth Performance Dossiers (booth traffic, badge scans, keynote attendance)",
        milestoneDone: false,
        contentRelease:
          "Release Summit Highlight Film & Sponsor ROI Proof Deck for next-edition early-bird sales",
        contentDone: false,
        outreachSequence:
          "Launch 14-day post-summit rebooking campaign offering priority booth floor positioning + CTE year-round pipeline cross-sell",
        outreachDone: false,
        kpiTarget: "45% Next-Edition Rebooking · 25% CTE Cross-Sell",
      },
      front2: {
        marketingMilestone:
          "Publish Post-Summit ICT Industry Report & Awards Winners Feature on Global Tech Nexus",
        milestoneDone: false,
        contentRelease:
          "Roll out 6-week repurposed content series (keynote videos, panel summaries, executive podcasts)",
        contentDone: false,
        outreachSequence:
          "Invite top summit speakers and VIP delegates into year-round CTE intimate roundtables and regional tours",
        outreachDone: false,
        kpiTarget: "2,000+ Post-Summit Editorial Downloads",
      },
    },
  ],
};
