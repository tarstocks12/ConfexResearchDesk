import React, { useState, useEffect, useCallback, useRef } from "react";
import { onAuthStateChanged, User } from "firebase/auth";
import {
  FolderKanban,
  Cpu,
  Briefcase,
  FileText,
  Gauge,
  Users,
  CalendarCheck,
  BarChart3,
  Megaphone,
  Plus,
  Menu,
  X,
  Link2,
  RotateCcw,
  Globe,
  Mic,
  Newspaper,
  Layers,
  Ban,
  Cloud,
} from "lucide-react";
import {
  BrandKey,
  GtmCampaign,
  GtmRoadmapPhase,
  LogisticsItem,
  NavSection,
  OpsProject,
  PitchDeck,
  PlatformState,
  PostEventReport,
  SponsorProspect,
  SponsorStage,
  TalExecutive,
  TalStage,
} from "./types/platform";
import { ACQUISITION_PROJECT_ID, INITIAL_PLATFORM_STATE } from "./data/seedData";
import { InfoTip } from "./components/InfoTip";
import { ProjectsHubView } from "./components/ProjectsHubView";
import { AgentControlView } from "./components/AgentControlView";
import { Front1SponsorsView } from "./components/Front1SponsorsView";
import { Front1PitchView } from "./components/Front1PitchView";
import { Front1PortalView } from "./components/Front1PortalView";
import { Front2TalView } from "./components/Front2TalView";
import { Front2LogisticsView } from "./components/Front2LogisticsView";
import { Front2RoiView } from "./components/Front2RoiView";
import { TwoFrontGtmView } from "./components/TwoFrontGtmView";
import { EventsIntelDashboardView } from "./components/EventsIntelDashboardView";
import { EventsSpeakersDashboardView } from "./components/EventsSpeakersDashboardView";
import { NewsProspectsDashboardView } from "./components/NewsProspectsDashboardView";
import { AllSolutionProvidersView } from "./components/AllSolutionProvidersView";
import { DeletedEventsView } from "./components/DeletedEventsView";
import { CloudVaultStatusBar } from "./components/CloudVaultStatusBar";
import { auth, signInWithGoogle, signOutUser } from "./lib/firebase";
import {
  backupLocalChangesToCloud,
  CloudSyncStatus,
  deleteCategoryRecordsFromCloud,
  deleteDeletedEventsFromCloud,
  deleteEventFromCloud,
  deleteNewsProspectFromCloud,
  deleteSolutionProviderFromCloud,
  deleteSpeakerFromCloud,
  deleteSponsorFromCloud,
  deleteSponsorsBatchFromCloud,
  hydrateAndSyncWithCloud,
  notifyCloudDataChanged,
  resetCloudSyncCache,
  subscribeCloudDataChanges,
} from "./lib/cloudSync";

const STORAGE_KEY = "nexusops_gtn_cte_state_v3";

function loadInitialState(): PlatformState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_PLATFORM_STATE;
    const parsed = JSON.parse(raw) as PlatformState;
    if (!parsed.projects || parsed.projects.length === 0) {
      return INITIAL_PLATFORM_STATE;
    }
    return {
      ...INITIAL_PLATFORM_STATE,
      ...parsed,
      gtmRoadmap:
        parsed.gtmRoadmap && parsed.gtmRoadmap.length > 0
          ? parsed.gtmRoadmap
          : INITIAL_PLATFORM_STATE.gtmRoadmap,
    };
  } catch {
    return INITIAL_PLATFORM_STATE;
  }
}

export default function App() {
  const [state, setState] = useState<PlatformState>(loadInitialState);
  const [activeNav, setActiveNav] = useState<NavSection>("events-intel");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openNewProjectModal, setOpenNewProjectModal] = useState(false);
  const [prefillPitchSponsor, setPrefillPitchSponsor] =
    useState<SponsorProspect | null>(null);

  // Firebase Cloud Vault Persistence State (survives all container restarts & app updates)
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [cloudHydrateVersion, setCloudHydrateVersion] = useState(0);
  const [cloudBanner, setCloudBanner] = useState<string | null>(null);
  const [unsavedLocalNotice, setUnsavedLocalNotice] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>({
    eventsBackedUp: 0,
    sponsorsBackedUp: 0,
    speakersBackedUp: 0,
    newsProspectsBackedUp: 0,
    solutionProvidersBackedUp: 0,
    deletedEventsBackedUp: 0,
    lastSyncedAt: null,
    lastRestoredSummary: null,
  });

  const syncInFlightRef = useRef(false);
  const syncPendingRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runCloudBackup = useCallback(async (user: User) => {
    if (syncInFlightRef.current) {
      syncPendingRef.current = true;
      return;
    }
    syncInFlightRef.current = true;
    setCloudSyncing(true);
    setCloudSyncError(null);
    try {
      const nextStatus = await backupLocalChangesToCloud(user);
      setCloudStatus((prev) => ({
        ...nextStatus,
        lastRestoredSummary: prev.lastRestoredSummary,
      }));
      setUnsavedLocalNotice(false);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Cloud Vault backup failed.";
      setCloudSyncError(msg);
    } finally {
      syncInFlightRef.current = false;
      setCloudSyncing(false);
      if (syncPendingRef.current) {
        syncPendingRef.current = false;
        void runCloudBackup(user);
      }
    }
  }, []);

  const runCloudHydrate = useCallback(async (user: User) => {
    if (syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    setCloudSyncing(true);
    setCloudSyncError(null);
    try {
      const { status, restoredCount, purgedCount } =
        await hydrateAndSyncWithCloud(user);
      setCloudStatus(status);
      setUnsavedLocalNotice(false);
      if (restoredCount > 0 || purgedCount > 0) {
        setCloudHydrateVersion((v) => v + 1);
        if (status.lastRestoredSummary) {
          setCloudBanner(status.lastRestoredSummary);
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Cloud Vault sync failed.";
      setCloudSyncError(msg);
    } finally {
      syncInFlightRef.current = false;
      setCloudSyncing(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        void runCloudHydrate(user);
      } else {
        resetCloudSyncCache();
        setCloudStatus({
          eventsBackedUp: 0,
          sponsorsBackedUp: 0,
          speakersBackedUp: 0,
          newsProspectsBackedUp: 0,
          solutionProvidersBackedUp: 0,
          lastSyncedAt: null,
          lastRestoredSummary: null,
        });
      }
    });
    return () => unsub();
  }, [runCloudHydrate]);

  // Listen to every Events / Sponsors / Speakers mutation and automatically back up to Cloud Firestore
  useEffect(() => {
    const unsub = subscribeCloudDataChanges(() => {
      if (!firebaseUser) {
        setUnsavedLocalNotice(true);
        return;
      }
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        void runCloudBackup(firebaseUser);
      }, 900);
    });
    return () => {
      unsub();
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [firebaseUser, runCloudBackup]);

  const handleCloudSignIn = async () => {
    setCloudSyncError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Google sign-in was cancelled.";
      setCloudSyncError(msg);
    }
  };

  const handleCloudSignOut = async () => {
    await signOutUser();
  };

  const handleCloudSyncNow = async () => {
    if (!firebaseUser) return;
    await runCloudHydrate(firebaseUser);
  };

  const handleCloudDeleteEvent = useCallback(
    async (
      eventId: string,
      deletedSponsorIds: string[],
      deletedSpeakerIds: string[]
    ) => {
      if (!firebaseUser) return;
      try {
        const nextStatus = await deleteEventFromCloud(
          firebaseUser,
          eventId,
          deletedSponsorIds,
          deletedSpeakerIds
        );
        setCloudStatus((prev) => ({
          ...nextStatus,
          lastRestoredSummary: prev.lastRestoredSummary,
        }));
        notifyCloudDataChanged();
      } catch (err) {
        setCloudSyncError(
          err instanceof Error ? err.message : "Cloud delete sync failed."
        );
      }
    },
    [firebaseUser]
  );

  const handleCloudDeleteCategoryRecords = useCallback(
    async (
      deletedEventIds: string[],
      deletedSponsorIds: string[],
      deletedSpeakerIds: string[]
    ) => {
      if (!firebaseUser) return;
      try {
        const nextStatus = await deleteCategoryRecordsFromCloud(
          firebaseUser,
          deletedEventIds,
          deletedSponsorIds,
          deletedSpeakerIds
        );
        setCloudStatus((prev) => ({
          ...nextStatus,
          lastRestoredSummary: prev.lastRestoredSummary,
        }));
      } catch (err) {
        setCloudSyncError(
          err instanceof Error
            ? err.message
            : "Cloud category delete sync failed."
        );
      }
    },
    [firebaseUser]
  );

  const handleCloudClearEventSponsors = useCallback(
    async (deletedSponsorIds: string[]) => {
      if (!firebaseUser || deletedSponsorIds.length === 0) return;
      try {
        const nextStatus = await deleteSponsorsBatchFromCloud(
          firebaseUser,
          deletedSponsorIds
        );
        setCloudStatus((prev) => ({
          ...nextStatus,
          lastRestoredSummary: prev.lastRestoredSummary,
        }));
      } catch (err) {
        setCloudSyncError(
          err instanceof Error ? err.message : "Cloud delete sync failed."
        );
      }
    },
    [firebaseUser]
  );

  const handleCloudDeleteSponsor = useCallback(
    async (sponsorId: string) => {
      if (!firebaseUser) return;
      try {
        const nextStatus = await deleteSponsorFromCloud(
          firebaseUser,
          sponsorId
        );
        setCloudStatus((prev) => ({
          ...nextStatus,
          lastRestoredSummary: prev.lastRestoredSummary,
        }));
      } catch (err) {
        setCloudSyncError(
          err instanceof Error ? err.message : "Cloud delete sync failed."
        );
      }
    },
    [firebaseUser]
  );

  const handleCloudDeleteSpeaker = useCallback(
    async (speakerId: string) => {
      if (!firebaseUser) return;
      try {
        const nextStatus = await deleteSpeakerFromCloud(
          firebaseUser,
          speakerId
        );
        setCloudStatus((prev) => ({
          ...nextStatus,
          lastRestoredSummary: prev.lastRestoredSummary,
        }));
      } catch (err) {
        setCloudSyncError(
          err instanceof Error ? err.message : "Cloud delete sync failed."
        );
      }
    },
    [firebaseUser]
  );

  const handleCloudDeleteNewsProspect = useCallback(
    async (prospectId: string) => {
      if (!firebaseUser) return;
      try {
        const nextStatus = await deleteNewsProspectFromCloud(
          firebaseUser,
          prospectId
        );
        setCloudStatus((prev) => ({
          ...nextStatus,
          lastRestoredSummary: prev.lastRestoredSummary,
        }));
      } catch (err) {
        setCloudSyncError(
          err instanceof Error ? err.message : "Cloud delete sync failed."
        );
      }
    },
    [firebaseUser]
  );

  const handleCloudDeleteSolutionProvider = useCallback(
    async (providerId: string) => {
      if (!firebaseUser) return;
      try {
        const nextStatus = await deleteSolutionProviderFromCloud(
          firebaseUser,
          providerId
        );
        setCloudStatus((prev) => ({
          ...nextStatus,
          lastRestoredSummary: prev.lastRestoredSummary,
        }));
      } catch (err) {
        setCloudSyncError(
          err instanceof Error ? err.message : "Cloud delete sync failed."
        );
      }
    },
    [firebaseUser]
  );

  const handleCloudDeleteDeletedEvents = useCallback(
    async (deletedEventIds: string[]) => {
      if (!firebaseUser || deletedEventIds.length === 0) return;
      try {
        const nextStatus = await deleteDeletedEventsFromCloud(
          firebaseUser,
          deletedEventIds
        );
        setCloudStatus((prev) => ({
          ...nextStatus,
          lastRestoredSummary: prev.lastRestoredSummary,
        }));
      } catch (err) {
        setCloudSyncError(
          err instanceof Error ? err.message : "Cloud delete sync failed."
        );
      }
    },
    [firebaseUser]
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [state]);

  const activeProjectsList = state.projects.filter(
    (p) => p.status !== "Archived"
  );
  const activeProject =
    activeProjectsList.find((p) => p.id === state.activeProjectId) ??
    activeProjectsList.find((p) => p.isSystemAcquisition) ??
    state.projects[0];

  const pendingApprovalCount = state.approvals.filter(
    (a) => a.status === "Pending"
  ).length;

  const projectTal = state.talExecutives.filter(
    (t) => t.projectId === activeProject.id
  );
  const projectLogistics = state.logistics.filter(
    (l) => l.projectId === activeProject.id
  );
  const projectPitches = state.pitches.filter(
    (p) =>
      p.projectId === activeProject.id || activeProject.isSystemAcquisition
  );
  const projectReports = state.reports.filter(
    (r) => r.projectId === activeProject.id
  );

  // Project Handlers
  const handleSelectProject = (id: string) => {
    setState((prev) => ({ ...prev, activeProjectId: id }));
  };

  const handleCreateProject = (project: OpsProject) => {
    setState((prev) => ({
      ...prev,
      projects: [...prev.projects, project],
      activeProjectId: project.id,
      logistics: [
        ...prev.logistics,
        {
          id: `log-${Date.now()}-1`,
          projectId: project.id,
          phase: "Vendor-Neutral Guardrail",
          task: "Verify Chatham House Rule agenda and ensure zero product-pitch slides",
          owner: "VP Revenue Ops",
          dueOffset: "T-14 Days",
          completed: false,
        },
        {
          id: `log-${Date.now()}-2`,
          projectId: project.id,
          phase: "Pre-Event",
          task: `Confirm ${project.eventFormat} setup for ${project.city}`,
          owner: "Event Concierge",
          dueOffset: "T-21 Days",
          completed: false,
        },
      ],
    }));
  };

  const handleDeleteProject = (id: string) => {
    setState((prev) => {
      const remaining = prev.projects.filter((p) => p.id !== id);
      const clientLeft = remaining.filter(
        (p) => !p.isSystemAcquisition && p.status !== "Archived"
      );
      const nextActive =
        clientLeft.length === 0
          ? ACQUISITION_PROJECT_ID
          : prev.activeProjectId === id
          ? clientLeft[0].id
          : prev.activeProjectId;

      return {
        ...prev,
        projects: remaining,
        activeProjectId: nextActive,
      };
    });
  };

  const handlePairSponsorToProject = (
    projectId: string,
    sponsor: SponsorProspect
  ) => {
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              front1: {
                ...p.front1,
                sponsorId: sponsor.id,
                sponsorName: sponsor.company,
              },
            }
          : p
      ),
    }));
  };

  const handlePromoteSponsorToProject = (sponsor: SponsorProspect) => {
    const newProj: OpsProject = {
      id: `proj-${Date.now()}`,
      name: `${sponsor.company} — ${sponsor.recommendedFormat}`,
      brand: sponsor.recommendedBrand,
      eventFormat: sponsor.recommendedFormat,
      vertical: sponsor.vertical,
      region: sponsor.region,
      city: sponsor.region.split("&")[0]?.trim() || "Bengaluru",
      status: "Active",
      createdAt: new Date().toISOString().slice(0, 10),
      front1: {
        sponsorId: sponsor.id,
        sponsorName: sponsor.company,
        contractModel:
          sponsor.recommendedBrand === "CTE"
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
        talAccounts: ["HDFC Bank", "Infosys", "Emirates NBD", "STC"],
        targetPersonas: ["CIO", "CISO", "CTO", "VP Engineering"],
        eventDate: "2027-02-15",
        venueOrPlatform: "Curated Executive Boardroom",
        vendorNeutralVerified: true,
      },
    };
    handleCreateProject(newProj);
    setActiveNav("tal");
  };

  // Front 1 Handlers
  const handleAddSponsors = (items: SponsorProspect[]) => {
    setState((prev) => ({
      ...prev,
      sponsors: [...items, ...prev.sponsors],
      approvals: [
        {
          id: `app-${Date.now()}`,
          projectId: activeProject.id,
          front: "Front 1",
          agentName: "Sponsor Intelligence",
          title: `Approve ${items.length} newly discovered sponsor prospect(s)`,
          summary: `Added ${items
            .map((i) => i.company)
            .slice(0, 3)
            .join(", ")} to Front 1 net-new database.`,
          status: "Pending",
          createdAt: "Just now",
          targetType: "sponsor",
          targetId: items[0]?.id,
        },
        ...prev.approvals,
      ],
    }));
  };

  const handleUpdateSponsorStage = (id: string, stage: SponsorStage) => {
    setState((prev) => ({
      ...prev,
      sponsors: prev.sponsors.map((s) => (s.id === id ? { ...s, stage } : s)),
    }));
  };

  const handleDeleteSponsor = (id: string) => {
    setState((prev) => ({
      ...prev,
      sponsors: prev.sponsors.filter((s) => s.id !== id),
    }));
  };

  const handleAddPitch = (deck: PitchDeck) => {
    setState((prev) => ({
      ...prev,
      pitches: [deck, ...prev.pitches],
      approvals: [
        {
          id: `app-${Date.now()}`,
          projectId: deck.projectId,
          front: "Front 1",
          agentName: "Pitch Architect",
          title: `Approve custom pitch deck for ${deck.sponsorName}`,
          summary: `${deck.brand} · ${deck.eventFormat} proposal ready for board review.`,
          status: "Pending",
          createdAt: "Just now",
          targetType: "pitch",
          targetId: deck.id,
        },
        ...prev.approvals,
      ],
    }));
  };

  const handleDeletePitch = (id: string) => {
    setState((prev) => ({
      ...prev,
      pitches: prev.pitches.filter((p) => p.id !== id),
    }));
  };

  const handleUpdatePitchApproval = (
    id: string,
    status: PitchDeck["approvalStatus"]
  ) => {
    setState((prev) => ({
      ...prev,
      pitches: prev.pitches.map((p) =>
        p.id === id ? { ...p, approvalStatus: status } : p
      ),
    }));
  };

  const handleVerifyMilestone = (projectId: string) => {
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => {
        if (p.id !== projectId) return p;
        const nextMilestone =
          p.front1.currentMilestone < 3
            ? ((p.front1.currentMilestone + 1) as 1 | 2 | 3)
            : 3;
        return {
          ...p,
          front1: {
            ...p.front1,
            currentMilestone: nextMilestone,
            installmentStatus:
              p.front1.currentMilestone === 3 ? "Verified" : "In Progress",
          },
        };
      }),
    }));
  };

  const handleUpdateMilestoneTargets = (
    projectId: string,
    milestoneMqlTarget: number,
    milestoneMeetingsTarget: number
  ) => {
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              front1: {
                ...p.front1,
                milestoneMqlTarget,
                milestoneMeetingsTarget,
              },
            }
          : p
      ),
    }));
  };

  // Front 2 Handlers
  const handleAddTalExecutives = (items: TalExecutive[]) => {
    setState((prev) => ({
      ...prev,
      talExecutives: [...items, ...prev.talExecutives],
      approvals: [
        {
          id: `app-${Date.now()}`,
          projectId: activeProject.id,
          front: "Front 2",
          agentName: "TAL Research & Outreach",
          title: `Approve ${items.length} net-new TAL executive invite(s)`,
          summary: `Mapped leaders at ${Array.from(
            new Set(items.map((i) => i.company))
          )
            .slice(0, 3)
            .join(", ")} for vendor-neutral outreach.`,
          status: "Pending",
          createdAt: "Just now",
          targetType: "tal",
          targetId: items[0]?.id,
        },
        ...prev.approvals,
      ],
    }));
  };

  const handleUpdateTalStage = (id: string, outreachStage: TalStage) => {
    setState((prev) => ({
      ...prev,
      talExecutives: prev.talExecutives.map((t) =>
        t.id === id ? { ...t, outreachStage } : t
      ),
    }));
  };

  const handleDeleteTal = (id: string) => {
    setState((prev) => ({
      ...prev,
      talExecutives: prev.talExecutives.filter((t) => t.id !== id),
    }));
  };

  const handleAssignSponsorRep = (talId: string, matchedSponsorRep: string) => {
    setState((prev) => ({
      ...prev,
      talExecutives: prev.talExecutives.map((t) =>
        t.id === talId ? { ...t, matchedSponsorRep } : t
      ),
    }));
  };

  const handleToggleLogistics = (id: string) => {
    setState((prev) => ({
      ...prev,
      logistics: prev.logistics.map((l) =>
        l.id === id ? { ...l, completed: !l.completed } : l
      ),
    }));
  };

  const handleAddLogistics = (newItems: LogisticsItem[]) => {
    setState((prev) => ({
      ...prev,
      logistics: [...prev.logistics, ...newItems],
    }));
  };

  const handleDeleteLogistics = (id: string) => {
    setState((prev) => ({
      ...prev,
      logistics: prev.logistics.filter((l) => l.id !== id),
    }));
  };

  const handleAddReport = (report: PostEventReport) => {
    setState((prev) => ({
      ...prev,
      reports: [report, ...prev.reports],
    }));
  };

  // Control & GTM Handlers
  const handleToggleAgent = (id: string) => {
    setState((prev) => ({
      ...prev,
      agents: prev.agents.map((a) =>
        a.id === id ? { ...a, active: !a.active } : a
      ),
    }));
  };

  const handleResolveApproval = (
    id: string,
    status: "Approved" | "Rejected"
  ) => {
    setState((prev) => {
      const targetApproval = prev.approvals.find((a) => a.id === id);
      let nextSponsors = prev.sponsors;
      let nextTal = prev.talExecutives;
      let nextPitches = prev.pitches;

      if (status === "Approved" && targetApproval?.targetId) {
        if (targetApproval.targetType === "sponsor") {
          nextSponsors = prev.sponsors.map((s) =>
            s.id === targetApproval.targetId && s.stage === "Discovered"
              ? { ...s, stage: "Approved" }
              : s
          );
        } else if (targetApproval.targetType === "tal") {
          nextTal = prev.talExecutives.map((t) =>
            t.id === targetApproval.targetId && t.outreachStage === "Identified"
              ? { ...t, outreachStage: "Approved" }
              : t
          );
        } else if (targetApproval.targetType === "pitch") {
          nextPitches = prev.pitches.map((p) =>
            p.id === targetApproval.targetId
              ? { ...p, approvalStatus: "Approved" }
              : p
          );
        }
      }

      return {
        ...prev,
        sponsors: nextSponsors,
        talExecutives: nextTal,
        pitches: nextPitches,
        approvals: prev.approvals.map((a) =>
          a.id === id ? { ...a, status } : a
        ),
      };
    });
  };

  const handleAddGtmCampaign = (campaign: GtmCampaign) => {
    setState((prev) => ({
      ...prev,
      gtmCampaigns: [campaign, ...prev.gtmCampaigns],
    }));
  };

  const handleToggleGtmStatus = (id: string) => {
    setState((prev) => ({
      ...prev,
      gtmCampaigns: prev.gtmCampaigns.map((c) =>
        c.id === id
          ? { ...c, status: c.status === "Active" ? "Draft" : "Active" }
          : c
      ),
    }));
  };

  const handleDeleteGtmCampaign = (id: string) => {
    setState((prev) => ({
      ...prev,
      gtmCampaigns: prev.gtmCampaigns.filter((c) => c.id !== id),
    }));
  };

  const handleToggleRoadmapCheck = (
    phaseId: string,
    front: "front1" | "front2",
    field: "milestoneDone" | "contentDone" | "outreachDone"
  ) => {
    setState((prev) => ({
      ...prev,
      gtmRoadmap: prev.gtmRoadmap.map((phase) =>
        phase.id === phaseId
          ? {
              ...phase,
              [front]: {
                ...phase[front],
                [field]: !phase[front][field],
              },
            }
          : phase
      ),
    }));
  };

  const handleReplaceBrandRoadmap = (
    brand: BrandKey,
    nextPhases: GtmRoadmapPhase[]
  ) => {
    setState((prev) => ({
      ...prev,
      gtmRoadmap: [
        ...prev.gtmRoadmap.filter((p) => p.brand !== brand),
        ...nextPhases,
      ],
    }));
  };

  const handleResetDemo = () => {
    setState(INITIAL_PLATFORM_STATE);
    setActiveNav("events-intel");
  };

  const navGroups: Array<{
    groupLabel: string;
    accentClass: string;
    items: Array<{
      id: NavSection;
      label: string;
      icon: React.FC<{ className?: string }>;
      count?: number;
    }>;
  }> = [
    {
      groupLabel: "Workspace",
      accentClass: "text-slate-500",
      items: [
        { id: "events-intel", label: "Events & Sponsors", icon: Globe },
        { id: "events-speakers", label: "Events & Speakers", icon: Mic },
        { id: "news-prospects", label: "News & PR Prospects", icon: Newspaper },
        {
          id: "all-solution-providers",
          label: "All Solution Providers",
          icon: Layers,
        },
        {
          id: "deleted-events",
          label: "Deleted Events",
          icon: Ban,
        },
        { id: "projects", label: "Projects Hub", icon: FolderKanban },
        {
          id: "control",
          label: "Workflow Agents",
          icon: Cpu,
          count: pendingApprovalCount > 0 ? pendingApprovalCount : undefined,
        },
      ],
    },
    {
      groupLabel: "Front 1 · Sponsors",
      accentClass: "text-indigo-700",
      items: [
        { id: "sponsors", label: "Sponsor Prospects", icon: Briefcase },
        { id: "pitches", label: "Pitch Decks", icon: FileText },
        { id: "portal", label: "Client Portal", icon: Gauge },
        { id: "front1-gtm", label: "GTM & Marketing", icon: Megaphone },
      ],
    },
    {
      groupLabel: "Front 2 · Executive TAL",
      accentClass: "text-emerald-700",
      items: [
        { id: "tal", label: "TAL & Outreach", icon: Users },
        { id: "logistics", label: "Event Logistics", icon: CalendarCheck },
        { id: "roi", label: "Post-Event ROI", icon: BarChart3 },
        { id: "front2-gtm", label: "GTM & Marketing", icon: Megaphone },
      ],
    },
  ];

  const SidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white border-r border-slate-200">
      <div className="p-5 space-y-6 overflow-y-auto">
        <div className="flex items-center justify-between">
          <span className="text-xl font-extrabold tracking-tight text-slate-900 font-display whitespace-nowrap">
            NexusOps
          </span>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
            aria-label="Close menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="space-y-6" aria-label="Primary Navigation">
          {navGroups.map((group) => (
            <div key={group.groupLabel} className="space-y-1">
              <p
                className={`px-3 pb-1 text-[13px] font-bold tracking-wide ${group.accentClass}`}
              >
                {group.groupLabel}
              </p>
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeNav === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveNav(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2.5 rounded-lg px-3 py-2.5 text-[15px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      isActive
                        ? "bg-slate-900 text-white"
                        : "text-slate-700 hover:bg-slate-100 hover:text-slate-950"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 truncate">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.count !== undefined && (
                      <span
                        className={`font-mono tabular-nums text-[13px] ${
                          isActive ? "text-amber-300" : "text-amber-700"
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </div>

      <div className="border-t border-slate-200 p-4 flex items-center justify-between">
        <span className="text-[13px] text-slate-600">GTN &amp; CTE Suite</span>
        <button
          type="button"
          onClick={handleResetDemo}
          title="Reset workspace data"
          className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[264px] shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[272px] h-full shadow-2xl">{SidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean 3-Zone Top Bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-6 border-b border-slate-200 bg-white px-5 lg:px-8 py-3.5">
          {/* Zone 1: Active Project Switcher */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>

            <select
              value={activeProject.id}
              onChange={(e) => handleSelectProject(e.target.value)}
              aria-label="Active Project Workspace"
              className="max-w-[260px] sm:max-w-sm truncate rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[15px] font-semibold text-slate-900"
            >
              {activeProjectsList.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {proj.isSystemAcquisition
                    ? `Running Default: ${proj.name}`
                    : proj.name}
                </option>
              ))}
            </select>
          </div>

          {/* Zone 2: Paired Front 1 <-> Front 2 Context */}
          <div className="hidden xl:flex items-center gap-2.5 text-[14px] text-slate-700 min-w-0">
            <span className="font-semibold text-indigo-800 truncate max-w-[200px]">
              {activeProject.front1.sponsorName}
            </span>
            <Link2 className="h-4 w-4 text-slate-400 shrink-0" />
            <span className="font-semibold text-emerald-800 whitespace-nowrap">
              {activeProject.eventFormat} · {activeProject.city}
            </span>
            <InfoTip
              title="Paired Project Context"
              text="All Front 1 (Sponsor, Pitch, Client Portal, GTM) and Front 2 (TAL, Logistics, ROI, GTM) views stay synced to this selected project."
              align="center"
            />
          </div>

          {/* Zone 3: Cloud Vault Persistence + New Project Action */}
          <div className="flex items-center gap-2.5 shrink-0">
            <CloudVaultStatusBar
              authReady={authReady}
              user={firebaseUser}
              syncing={cloudSyncing}
              syncStatus={cloudStatus}
              syncError={cloudSyncError}
              onSignIn={handleCloudSignIn}
              onSignOut={handleCloudSignOut}
              onSyncNow={handleCloudSyncNow}
            />
            <button
              type="button"
              onClick={() => {
                setActiveNav("projects");
                setOpenNewProjectModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-[15px] font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">New Project</span>
            </button>
          </div>
        </header>

        {/* Cloud Restore or Sign-In Persistence Banner */}
        {cloudBanner && (
          <div className="bg-emerald-50 border-b border-emerald-200 px-5 lg:px-8 py-2.5 flex items-center justify-between gap-3 text-[13px] font-medium text-emerald-900">
            <span className="inline-flex items-center gap-2">
              <Cloud className="h-4 w-4 text-emerald-700 shrink-0" />
              {cloudBanner}
            </span>
            <button
              type="button"
              onClick={() => setCloudBanner(null)}
              className="rounded p-1 hover:bg-emerald-100 cursor-pointer"
              aria-label="Dismiss cloud notice"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {unsavedLocalNotice && authReady && !firebaseUser && (
          <div className="bg-amber-50 border-b border-amber-200 px-5 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[13px] font-medium text-amber-950">
            <span>
              You added or updated records locally. Sign in with Google once so they are saved permanently in Cloud Firestore across all future app updates.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCloudSignIn()}
                className="rounded-md bg-amber-900 px-3 py-1 text-[12px] font-semibold text-white hover:bg-amber-800 cursor-pointer"
              >
                Sign In with Google
              </button>
              <button
                type="button"
                onClick={() => setUnsavedLocalNotice(false)}
                className="rounded p-1 hover:bg-amber-100 cursor-pointer"
                aria-label="Dismiss notice"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 w-full max-w-[1360px] mx-auto px-5 lg:px-8 py-7">
          {activeNav === "events-intel" && (
            <EventsIntelDashboardView
              key={`events-intel-${cloudHydrateVersion}`}
              activeProject={activeProject}
              onSendSponsorToFront1={handleAddSponsors}
              onDeleteEventFromCloud={handleCloudDeleteEvent}
              onDeleteSponsorFromCloud={handleCloudDeleteSponsor}
              onClearEventSponsorsFromCloud={handleCloudClearEventSponsors}
              onDeleteCategoryRecordsFromCloud={handleCloudDeleteCategoryRecords}
            />
          )}

          {activeNav === "events-speakers" && (
            <EventsSpeakersDashboardView
              key={`events-speakers-${cloudHydrateVersion}`}
              activeProject={activeProject}
              onSendSpeakerToFront2={handleAddTalExecutives}
              onDeleteEventFromCloud={handleCloudDeleteEvent}
              onDeleteSpeakerFromCloud={handleCloudDeleteSpeaker}
            />
          )}

          {activeNav === "news-prospects" && (
            <NewsProspectsDashboardView
              key={`news-prospects-${cloudHydrateVersion}`}
              activeProject={activeProject}
              onSendSponsorToFront1={handleAddSponsors}
              onDeleteNewsProspectFromCloud={handleCloudDeleteNewsProspect}
            />
          )}

          {activeNav === "all-solution-providers" && (
            <AllSolutionProvidersView
              key={`all-solution-providers-${cloudHydrateVersion}`}
              activeProject={activeProject}
              onSendSponsorToFront1={handleAddSponsors}
              onDeleteSolutionProviderFromCloud={
                handleCloudDeleteSolutionProvider
              }
            />
          )}

          {activeNav === "deleted-events" && (
            <DeletedEventsView
              key={`deleted-events-${cloudHydrateVersion}`}
              onDeleteFromCloud={handleCloudDeleteDeletedEvents}
              onDeleteActiveEventFromCloud={handleCloudDeleteEvent}
            />
          )}

          {activeNav === "projects" && (
            <ProjectsHubView
              projects={state.projects}
              activeProjectId={activeProject.id}
              sponsors={state.sponsors}
              talExecutives={state.talExecutives}
              onSelectProject={handleSelectProject}
              onNavigate={setActiveNav}
              onCreateProject={handleCreateProject}
              onDeleteProject={handleDeleteProject}
              onPairSponsorToProject={handlePairSponsorToProject}
              openCreateModalExternal={openNewProjectModal}
              onCloseCreateModalExternal={() => setOpenNewProjectModal(false)}
            />
          )}

          {activeNav === "control" && (
            <AgentControlView
              agents={state.agents}
              approvals={state.approvals}
              onToggleAgent={handleToggleAgent}
              onResolveApproval={handleResolveApproval}
              onNavigate={setActiveNav}
            />
          )}

          {activeNav === "sponsors" && (
            <Front1SponsorsView
              activeProject={activeProject}
              sponsors={state.sponsors}
              onAddSponsors={handleAddSponsors}
              onUpdateSponsorStage={handleUpdateSponsorStage}
              onDeleteSponsor={handleDeleteSponsor}
              onPromoteSponsorToProject={handlePromoteSponsorToProject}
              onStartPitchForSponsor={(sp) => {
                setPrefillPitchSponsor(sp);
                setActiveNav("pitches");
              }}
            />
          )}

          {activeNav === "pitches" && (
            <Front1PitchView
              activeProject={activeProject}
              pitches={projectPitches}
              prefillSponsor={prefillPitchSponsor}
              onClearPrefill={() => setPrefillPitchSponsor(null)}
              onAddPitch={handleAddPitch}
              onDeletePitch={handleDeletePitch}
              onUpdatePitchApproval={handleUpdatePitchApproval}
            />
          )}

          {activeNav === "portal" && (
            <Front1PortalView
              activeProject={activeProject}
              projectTal={projectTal}
              onVerifyMilestone={handleVerifyMilestone}
              onUpdateTargets={handleUpdateMilestoneTargets}
              onNavigate={setActiveNav}
            />
          )}

          {(activeNav === "front1-gtm" || activeNav === "front2-gtm") && (
            <TwoFrontGtmView
              initialFront={activeNav === "front1-gtm" ? "Front 1" : "Front 2"}
              activeProject={activeProject}
              campaigns={state.gtmCampaigns}
              roadmapPhases={state.gtmRoadmap}
              onAddCampaign={handleAddGtmCampaign}
              onToggleCampaignStatus={handleToggleGtmStatus}
              onDeleteCampaign={handleDeleteGtmCampaign}
              onToggleRoadmapCheck={handleToggleRoadmapCheck}
              onReplaceBrandRoadmap={handleReplaceBrandRoadmap}
              onSwitchFrontNav={(front) =>
                setActiveNav(front === "Front 1" ? "front1-gtm" : "front2-gtm")
              }
            />
          )}

          {activeNav === "tal" && (
            <Front2TalView
              activeProject={activeProject}
              projectTal={projectTal}
              onAddTalExecutives={handleAddTalExecutives}
              onUpdateTalStage={handleUpdateTalStage}
              onDeleteTal={handleDeleteTal}
            />
          )}

          {activeNav === "logistics" && (
            <Front2LogisticsView
              activeProject={activeProject}
              items={projectLogistics}
              projectTal={projectTal}
              onToggleItem={handleToggleLogistics}
              onAddItems={handleAddLogistics}
              onDeleteItem={handleDeleteLogistics}
              onAssignSponsorRep={handleAssignSponsorRep}
            />
          )}

          {activeNav === "roi" && (
            <Front2RoiView
              activeProject={activeProject}
              projectTal={projectTal}
              reports={projectReports}
              onAddReport={handleAddReport}
            />
          )}
        </main>
      </div>
    </div>
  );
}
