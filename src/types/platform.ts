export type BrandKey = "CTE" | "GTN";

export type EventFormat =
  | "Round Table"
  | "Webinar"
  | "Masterclass"
  | "Executive Dinner"
  | "Digital Boardroom"
  | "Flagship Summit"
  | "Bespoke Event";

export type NavSection =
  | "projects"
  | "events-intel"
  | "events-speakers"
  | "news-prospects"
  | "all-solution-providers"
  | "deleted-events"
  | "control"
  | "sponsors"
  | "pitches"
  | "portal"
  | "front1-gtm"
  | "tal"
  | "logistics"
  | "roi"
  | "front2-gtm";

export type SponsorStage =
  | "Discovered"
  | "Approved"
  | "Pitch Sent"
  | "Negotiating"
  | "Won";

export type TalStage =
  | "Identified"
  | "Approved"
  | "Invited"
  | "Follow-Up Sent"
  | "RSVP Confirmed"
  | "Attended"
  | "MQL Qualified"
  | "1-on-1 SQL";

export interface ProjectFront1 {
  sponsorId?: string;
  sponsorName: string;
  contractModel: string;
  totalMqlTarget: number;
  milestoneMqlTarget: number;
  totalMeetingsTarget: number;
  milestoneMeetingsTarget: number;
  currentMilestone: 1 | 2 | 3;
  installmentStatus: "In Progress" | "Ready for Verification" | "Verified";
}

export interface ProjectFront2 {
  talAccounts: string[];
  targetPersonas: string[];
  eventDate: string;
  venueOrPlatform: string;
  vendorNeutralVerified: boolean;
}

export interface OpsProject {
  id: string;
  name: string;
  brand: BrandKey;
  eventFormat: EventFormat;
  vertical: string;
  region: string;
  city: string;
  status: "Active" | "Planning" | "Completed" | "Archived";
  isSystemAcquisition?: boolean;
  createdAt: string;
  front1: ProjectFront1;
  front2: ProjectFront2;
}

export interface SponsorProspect {
  id: string;
  projectId: string;
  company: string;
  vertical: string;
  region: string;
  decisionMaker: string;
  role: string;
  emailPattern: string;
  buyingSignal: string;
  recommendedBrand: BrandKey;
  recommendedFormat: EventFormat;
  fitTier: "High" | "Medium";
  stage: SponsorStage;
  sourceUrl?: string;
  notes?: string;
}

export interface PitchSlide {
  heading: string;
  bullets: string[];
  commercialNote?: string;
}

export interface PitchDeck {
  id: string;
  projectId: string;
  sponsorName: string;
  brand: BrandKey;
  eventFormat: EventFormat;
  title: string;
  createdAt: string;
  approvalStatus: "Pending Review" | "Approved" | "Revision Needed";
  slides: PitchSlide[];
}

export interface TalExecutive {
  id: string;
  projectId: string;
  name: string;
  title: string;
  company: string;
  region: string;
  emailPattern: string;
  topicHook: string;
  outreachStage: TalStage;
  sourceUrl?: string;
  matchedSponsorRep?: string;
}

export interface LogisticsItem {
  id: string;
  projectId: string;
  phase:
    | "Pre-Event"
    | "Vendor-Neutral Guardrail"
    | "On-Site / Live"
    | "1-on-1 Matchmaking";
  task: string;
  owner: string;
  dueOffset: string;
  completed: boolean;
}

export interface PostEventReport {
  id: string;
  projectId: string;
  generatedAt: string;
  executiveSummary: string;
  milestoneVerdict: string;
  keyInsights: string[];
  optimizations: string[];
  upsellAngles: string[];
}

export interface AgentRole {
  id: string;
  name: string;
  department: "Control" | "Front 1" | "Front 2";
  reportsTo: string;
  triggerMode: string;
  active: boolean;
  responsibility: string;
  targetSection: NavSection;
  actionLabel: string;
}

export interface ApprovalGateItem {
  id: string;
  projectId: string;
  front: "Front 1" | "Front 2";
  agentName: string;
  title: string;
  summary: string;
  status: "Pending" | "Approved" | "Rejected";
  createdAt: string;
  targetType?: "sponsor" | "tal" | "pitch";
  targetId?: string;
}

export interface GtmCampaign {
  id: string;
  front: "Front 1" | "Front 2";
  brand: BrandKey;
  campaignName: string;
  channel: string;
  region: string;
  targetPersona: string;
  painPoint: string;
  messagingHook: string;
  adHeadline: string;
  adCopy: string;
  primaryKpi: string;
  status: "Active" | "Draft";
}

export interface GtmRoadmapTrack {
  marketingMilestone: string;
  milestoneDone: boolean;
  contentRelease: string;
  contentDone: boolean;
  outreachSequence: string;
  outreachDone: boolean;
  kpiTarget: string;
}

export interface GtmRoadmapPhase {
  id: string;
  brand: BrandKey;
  phaseLabel: string;
  phaseTitle: string;
  alignmentBridge: string;
  front1: GtmRoadmapTrack;
  front2: GtmRoadmapTrack;
}

export interface PlatformState {
  projects: OpsProject[];
  activeProjectId: string;
  sponsors: SponsorProspect[];
  pitches: PitchDeck[];
  talExecutives: TalExecutive[];
  logistics: LogisticsItem[];
  reports: PostEventReport[];
  agents: AgentRole[];
  approvals: ApprovalGateItem[];
  gtmCampaigns: GtmCampaign[];
  gtmRoadmap: GtmRoadmapPhase[];
}

export type SponsorRelevanceTier =
  | "GTN & CTE High Fit"
  | "CTE Target"
  | "GTN Target"
  | "Ecosystem / General";

export type ScanWindowPreset =
  | "2025-2027"
  | "next-1m"
  | "next-2m"
  | "next-3m"
  | "next-6m"
  | "prev-6-next-6"
  | "relative-months"
  | "custom";

export interface ScanDateWindow {
  preset: ScanWindowPreset;
  startDate: string;
  endDate: string;
  label: string;
}

export interface TrackedTechEventItem {
  id: string;
  name: string;
  category: string;
  format: string;
  country: string;
  city: string;
  dates: string;
  yearRange?: string;
  organizer: string;
  website: string;
  speakersUrl?: string;
  sponsorsUrl?: string;
  brandFit: "GTN" | "CTE" | "GTN & CTE";
  estimatedScale: string;
  source: string;
  verificationStatus?: "verified" | "unverified";
  verificationReason?: string;
  sponsorCount: number;
  speakerCount?: number;
  relevantSponsorCount?: number;
  lastSpeakerCrawlAt?: string;
  lastSpeakerCrawlStatus?: string;
  discoveredAt: string;
  lastVerifiedAt: string;
}

export interface SponsorEventParticipation {
  eventId: string;
  eventName: string;
  eventWebsite: string;
  country: string;
  category: string;
  role: string;
}

export type VerificationMethod =
  | "Official Event Page Crawl"
  | "Google Search Grounded"
  | "Manual Entry / CSV";

export interface TrackedEventSponsorItem {
  id: string;
  eventId: string;
  eventName: string;
  eventWebsite: string;
  companyName: string;
  companyWebsite: string;
  role: string;
  country: string;
  category: string;
  relevanceTier: SponsorRelevanceTier;
  relevanceReason: string;
  isTechSolutionVendor?: boolean;
  isPaidSponsor?: boolean;
  vendorClassification?: string;
  eventCount?: number;
  eventsParticipated?: SponsorEventParticipation[];
  countriesList?: string[];
  categoriesList?: string[];
  source: string;
  sourceUrl?: string;
  verificationMethod?: VerificationMethod;
  discoveredAt: string;
}

export interface EventsIntelRefreshLog {
  id: string;
  trigger: "Scheduled Sunday" | "Manual Scan" | "Live Discovery";
  startedAt: string;
  completedAt: string;
  eventsAdded: number;
  sponsorsAdded: number;
  scope: string;
  dateWindowLabel?: string;
  status: "Completed" | "Partial" | "Cancelled" | "Error";
  note: string;
}

export interface EventsIntelOverview {
  totalEvents: number;
  verifiedEventsCount?: number;
  unverifiedEventsCount?: number;
  concludedEventsCount?: number;
  totalSponsors: number;
  gtnCteRelevantSponsors: number;
  uniqueSponsorCompanies: number;
  paidTechVendorRecords?: number;
  uniquePaidTechVendors?: number;
  countries: string[];
  categories: string[];
  categoryCounts: Record<string, number>;
  countryCounts: Record<string, { events: number; sponsors: number }>;
  relevanceCounts: Record<SponsorRelevanceTier, number>;
  scanWindow: ScanDateWindow;
  schedule: {
    cadence: string;
    lastSundayRefreshAt: string | null;
    nextSundayRefreshAt: string;
    job: {
      running: boolean;
      cancelRequested?: boolean;
      trigger: string | null;
      startedAt: string | null;
      dateWindowLabel?: string;
      currentStep: string;
      progressPct: number;
      pagesCrawled?: number;
      eventsAddedThisRun: number;
      sponsorsAddedThisRun: number;
      lastError: string | null;
    };
  };
  refreshLogs: EventsIntelRefreshLog[];
}

export type SpeakerSeniorityTier =
  | "C-Suite / Board"
  | "VP / SVP / Head"
  | "Government / Regulator"
  | "Principal / Expert";

export interface TrackedEventSpeakerItem {
  id: string;
  eventId: string;
  eventName: string;
  eventWebsite: string;
  eventDates: string;
  speakerName: string;
  jobTitle: string;
  company: string;
  companyWebsite: string;
  linkedinOrProfileUrl: string;
  sessionTopic: string;
  speakerRole: string;
  country: string;
  category: string;
  seniorityTier: SpeakerSeniorityTier;
  source: string;
  sourceUrl?: string;
  verificationMethod?: VerificationMethod;
  discoveredAt: string;
}

export interface SpeakersIntelOverview {
  totalSpeakers: number;
  uniqueSpeakers: number;
  eventsWithSpeakers: number;
  eventsCrawledCount: number;
  totalImportedEvents: number;
  cSuiteAndVpCount: number;
  countries: string[];
  categories: string[];
  countryCounts: Record<string, number>;
  categoryCounts: Record<string, number>;
  seniorityCounts: Record<SpeakerSeniorityTier, number>;
  countryCategoryMatrix: Record<string, Record<string, number>>;
  job: {
    running: boolean;
    cancelRequested: boolean;
    mode?: "auto" | "manual";
    startedAt: string | null;
    currentStep: string;
    progressPct: number;
    pagesCrawled: number;
    speakersAddedThisRun: number;
    eventsProcessed: number;
    totalEventsQueued?: number;
    lastError: string | null;
  };
}

export type NewsSignalType =
  | "Startup Funding"
  | "Product Launch"
  | "Market Expansion"
  | "Strategic Partnership"
  | "Press Release"
  | "Enterprise News";

export interface NewsProspectArticle {
  id: string;
  title: string;
  url: string;
  publisher: string;
  publisherUrl?: string;
  publishedAt: string;
  signalType: NewsSignalType;
  fundingAmount?: string;
  summary: string;
  verifiedSource: "Google News RSS Verified";
}

export interface NewsSponsorProspectItem {
  id: string;
  companyName: string;
  companyWebsite?: string;
  canonicalKey: string;
  category: string;
  country: string;
  isStartupFunding: boolean;
  isTechSolutionProvider?: boolean;
  vendorTypeLabel?: string;
  latestFundingAmount?: string;
  latestSignalType: NewsSignalType;
  latestArticleDate: string;
  articles: NewsProspectArticle[];
  createdAt: string;
  updatedAt: string;
}

export interface NewsProspectsOverview {
  totalCompanies: number;
  totalUniqueArticles: number;
  startupFundingCompanies: number;
  techSolutionProvidersCount?: number;
  defaultMarkets: string[];
  excludedByDefaultMarkets: string[];
  allMarkets: string[];
  categories: string[];
  categoryCounts: Record<string, number>;
  countryCounts: Record<string, number>;
  retentionMonths: number;
  cutoffDate: string;
  lastScanAt: string | null;
  job: {
    running: boolean;
    cancelRequested: boolean;
    startedAt: string | null;
    lookbackMonths?: number;
    currentStep: string;
    progressPct: number;
    feedsChecked: number;
    totalFeeds: number;
    articlesFetched: number;
    companiesAdded: number;
    articlesAdded: number;
    duplicatesSkipped: number;
    lastError: string | null;
  };
}

export type ProviderSourceLabel =
  | "Events & Sponsors"
  | "News & PR"
  | "Web Discovery";

export type BudgetFitTier =
  | "Enterprise / High Budget"
  | "Growth / Funded"
  | "Mid-Market Qualified";

export interface ProviderEventProof {
  eventId: string;
  eventName: string;
  eventWebsite: string;
  country: string;
  category: string;
  role: string;
  sourceUrl?: string;
}

export interface ProviderNewsProof {
  id: string;
  title: string;
  url: string;
  publisher: string;
  publishedAt: string;
  signalType: string;
  fundingAmount?: string;
}

export interface SolutionProviderItem {
  id: string;
  companyName: string;
  companyWebsite: string;
  canonicalKey: string;
  primaryCategory: string;
  categoriesList: string[];
  primaryMarket: string;
  marketsList: string[];
  sources: ProviderSourceLabel[];
  isTechSolutionVendor: boolean;
  isPaidSponsor: boolean;
  vendorClassification: string;
  budgetFitTier: BudgetFitTier;
  estimatedScale: string;
  qualificationReason: string;
  recommendedBrand: "GTN" | "CTE" | "GTN & CTE";
  recommendedFormat: string;
  fundingAmount: string;
  isStartupFunding: boolean;
  eventsParticipated: ProviderEventProof[];
  newsArticles: ProviderNewsProof[];
  sourceUrls: string[];
  latestActivityDate: string;
  firstSeenAt: string;
  lastUpdatedAt: string;
  lastVerifiedAt: string;
}

export type LlmProviderId = "gemini" | "nvidia-lightning" | "nvidia-ultra";

export interface LlmProviderHealth {
  configured: boolean;
  keyPrefixValid: boolean;
  cooldownRemainingSec: number;
  cooldownUntil: string | null;
  lastError: string | null;
  lastSuccessAt: string | null;
  lastModel: string | null;
}

export interface LlmStatusResponse {
  geminiConfigured: boolean;
  nvidiaConfigured: boolean;
  nvidiaUltraConfigured: boolean;
  activeProvider: LlmProviderId | null;
  activeModel: string | null;
  providers: Record<LlmProviderId, LlmProviderHealth>;
  cooldowns: {
    geminiUntil: string | null;
    nvidiaLightningUntil: string | null;
    nvidiaUltraUntil: string | null;
  };
  stats: {
    lastProvider: LlmProviderId | null;
    lastModel: string | null;
    totalCalls: number;
    totalFailovers: number;
    totalRetries: number;
    lastError?: string | null;
  };
}

export interface LlmTestResultItem {
  provider: LlmProviderId;
  configured: boolean;
  keyFormatOk: boolean;
  modelTested: string | null;
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  ttftMs?: number | null;
  error: string | null;
  sampleModels: string[];
}

export interface LlmTestResponse {
  modelsEndpointOk?: boolean;
  modelsLatencyMs?: number;
  modelsCount?: number;
  modelsError?: string | null;
  results: LlmTestResultItem[];
  status?: LlmStatusResponse;
}

export interface SolutionProvidersOverview {
  totalProviders: number;
  multiSourceCount: number;
  highBudgetOrFundedCount: number;
  techProvidersCount: number;
  defaultMarkets: string[];
  excludedByDefaultMarkets: string[];
  allMarkets: string[];
  categories: string[];
  categoryCounts: Record<string, number>;
  countryCounts: Record<string, number>;
  sourceCounts: Record<string, number>;
  budgetTierCounts: Record<string, number>;
  lastMergedAt: string | null;
  lastScanAt: string | null;
  job: {
    running: boolean;
    cancelRequested: boolean;
    startedAt: string | null;
    currentStep: string;
    progressPct: number;
    pairsChecked: number;
    totalPairs: number;
    feedsChecked?: number;
    totalFeeds?: number;
    headlinesFetched?: number;
    batchesDone?: number;
    totalBatches?: number;
    providersAdded: number;
    providersEnriched: number;
    duplicatesSkipped: number;
    disqualifiedCount: number;
    lastProvider?: LlmProviderId | null;
    lastModel?: string | null;
    failoversCount?: number;
    retriesCount?: number;
    skippedBatches?: number;
    lastError: string | null;
  };
}

export type DeletedEventReason =
  | "Irrelevant"
  | "Fake / Outdated"
  | "Duplicate"
  | "Manual Blacklist"
  | "Deleted";

export interface DeletedEventRecord {
  id: string;
  name: string;
  canonicalKey: string;
  baseNameKey: string;
  country: string;
  category: string;
  format?: string;
  dates?: string;
  organizer?: string;
  website?: string;
  reason: DeletedEventReason;
  blacklisted: boolean;
  deletedAt: string;
  source?: string;
}

export interface DeletedEventsOverviewResponse {
  items: DeletedEventRecord[];
  total: number;
  blacklistedCount: number;
  unblockedCount: number;
  countries: string[];
  categories: string[];
}

