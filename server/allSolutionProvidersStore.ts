import fs from "fs";
import path from "path";
import {
  EVENT_CATEGORIES,
  TARGET_COUNTRIES,
  classifyTechVendorAndPaidStatus,
  getCanonicalBrandKey,
  loadEventsIntelDb,
  type EventCategory,
  type TargetCountry,
} from "./eventsIntelStore.ts";
import {
  ALL_NEWS_MARKETS,
  DEFAULT_NEWS_MARKETS,
  EXCLUDED_BY_DEFAULT_MARKETS,
  NEWS_CATEGORIES,
  canonicalizeArticleUrl,
  classifyNewsTechSolutionProvider,
  getCanonicalCompanyKey,
  isExcludedMediaOrGiantCompany,
  isValidCompanyWebsiteUrl,
  isValidVerifiedHttpUrl,
  loadNewsProspectsDb,
  type NewsCategory,
  type NewsMarket,
} from "./newsProspectsStore.ts";

export const PROVIDER_CATEGORIES = NEWS_CATEGORIES;
export type ProviderCategory = NewsCategory;

export const ALL_PROVIDER_MARKETS = ALL_NEWS_MARKETS;
export type ProviderMarket = NewsMarket;

export const CORE_PROVIDER_MARKETS = DEFAULT_NEWS_MARKETS;
export const EXTENDED_PROVIDER_MARKETS = EXCLUDED_BY_DEFAULT_MARKETS;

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

export interface SolutionProviderRecord {
  id: string;
  companyName: string;
  companyWebsite: string;
  canonicalKey: string;
  primaryCategory: ProviderCategory;
  categoriesList: ProviderCategory[];
  primaryMarket: ProviderMarket;
  marketsList: ProviderMarket[];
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
  latestActivityDate: string; // ISO string
  firstSeenAt: string;
  lastUpdatedAt: string;
  lastVerifiedAt: string;
}

export interface AllSolutionProvidersDb {
  version: number;
  lastMergedAt: string | null;
  lastScanAt: string | null;
  dismissedKeys: string[];
  providers: SolutionProviderRecord[];
}

export interface IncomingDiscoveredProvider {
  companyName: string;
  companyWebsite: string;
  primaryCategory: ProviderCategory;
  primaryMarket: ProviderMarket;
  budgetFitTier: BudgetFitTier;
  estimatedScale: string;
  qualificationReason: string;
  recommendedBrand: "GTN" | "CTE" | "GTN & CTE";
  recommendedFormat: string;
  fundingAmount?: string;
  sourceUrl: string;
  sources?: ProviderSourceLabel[];
}

const DB_DIR = path.resolve(process.cwd(), "data");
const DB_PATH = path.join(DB_DIR, "all-solution-providers-db.json");

export const MAX_EVENTS_PER_PROVIDER = 25;
export const MAX_ARTICLES_PER_PROVIDER = 25;
export const MAX_PROOF_URLS_PER_PROVIDER = 15;

// Extra disqualification patterns for under-budgeted / non-tech / analyst / media / event orgs
const DISQUALIFY_EXTRA_RE =
  /\b(micro[- ]?agency|freelanc(?:er|e)|local reseller|small reseller|digital marketing agency|creative agency|seo agency|pr agency|web design agency|staffing agency|recruitment agency|university|polytechnic|college|academy|institute of|analyst firm|gartner|forrester|idc\b|statista|exhibition organizer|conference organizer|summit organizer|media concepts|media indonesia|events?\s+(?:group|media|concepts)|press wire|newswire|chamber of commerce|trade association|ministry of|government of|municipal|city council)\b/i;

function normalizeCategory(raw: string): ProviderCategory {
  if ((PROVIDER_CATEGORIES as readonly string[]).includes(raw)) {
    return raw as ProviderCategory;
  }
  const s = String(raw || "").toLowerCase();
  if (/cyber|security|zero trust|soc\b|iam\b|edr|ransomware/.test(s)) {
    return "Cybersecurity";
  }
  if (/data cent|cloud|colocation|hyperscale|infrastructure/.test(s)) {
    return "Data Centre & Cloud";
  }
  if (/martech|customer experience|\bcx\b|crm|cdp|engagement/.test(s)) {
    return "Customer Experience & MarTech";
  }
  if (/\bai\b|data platform|analytics|mlops|machine learning/.test(s)) {
    return "Enterprise AI & Data";
  }
  if (/fintech|payment|bank|treasury|regtech|lending|fraud/.test(s)) {
    return "FinTech & Digital Economy";
  }
  return "Enterprise Technology";
}

function normalizeMarket(raw: string): ProviderMarket | null {
  const s = String(raw || "").trim();
  if ((ALL_PROVIDER_MARKETS as readonly string[]).includes(s)) {
    return s as ProviderMarket;
  }
  const lower = s.toLowerCase();
  if (lower.includes("india")) return "India";
  if (lower.includes("singapore")) return "Singapore";
  if (lower.includes("indonesia")) return "Indonesia";
  if (lower.includes("malaysia")) return "Malaysia";
  if (lower.includes("philippines")) return "Philippines";
  if (lower.includes("vietnam")) return "Vietnam";
  if (lower.includes("saudi") || lower.includes("ksa")) return "Saudi Arabia";
  if (lower.includes("uae") || lower.includes("dubai") || lower.includes("abu dhabi")) {
    return "UAE";
  }
  return null;
}

function normalizeHostKey(rawUrl?: string): string {
  if (!rawUrl || !isValidCompanyWebsiteUrl(rawUrl)) return "";
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const parts = host.split(".");
    if (
      parts.length >= 3 &&
      ["in", "sg", "ae", "sa", "vn", "my", "id", "ph", "uk", "us", "apac", "asia", "global", "hello"].includes(
        parts[0]
      )
    ) {
      return parts.slice(1).join(".");
    }
    return host;
  } catch {
    return "";
  }
}

export function buildProviderMatchKeys(
  companyName: string,
  companyWebsite?: string
): { canonicalKey: string; nameKey: string; hostKey: string } {
  const nameKey = getCanonicalCompanyKey(companyName);
  const hostKey = normalizeHostKey(companyWebsite);
  const brandKeyRaw = companyWebsite
    ? getCanonicalBrandKey(companyName, companyWebsite)
    : nameKey;
  const canonicalKey = (
    nameKey && nameKey.length >= 2
      ? nameKey
      : brandKeyRaw || hostKey || "vendor"
  )
    .toLowerCase()
    .replace(/[^a-z0-9\-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return { canonicalKey: canonicalKey || "vendor", nameKey, hostKey };
}

function toSafeDocId(canonicalKey: string): string {
  const base = canonicalKey
    .replace(/[^a-zA-Z0-9_\-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
  return `spv-${base || "vendor"}`;
}

function computeRecommendedBrandAndFormat(
  category: ProviderCategory,
  budgetFitTier: BudgetFitTier,
  isPaidSponsor: boolean
): { brand: "GTN" | "CTE" | "GTN & CTE"; format: string } {
  if (budgetFitTier === "Enterprise / High Budget" && isPaidSponsor) {
    return {
      brand: "GTN & CTE",
      format:
        category === "Data Centre & Cloud" || category === "Enterprise Technology"
          ? "Flagship Summit / Round Table"
          : "Round Table / Executive Dinner",
    };
  }
  if (
    category === "Cybersecurity" ||
    category === "Enterprise AI & Data" ||
    category === "Customer Experience & MarTech"
  ) {
    return { brand: "CTE", format: "Round Table" };
  }
  if (budgetFitTier === "Growth / Funded") {
    return { brand: "CTE", format: "Executive Dinner" };
  }
  return { brand: "GTN", format: "Flagship Summit" };
}

function isDisqualifiedByGlobalRules(
  companyName: string,
  extraText = ""
): boolean {
  if (!companyName || companyName.trim().length < 2) return true;
  if (isExcludedMediaOrGiantCompany(companyName).excluded) return true;
  if (DISQUALIFY_EXTRA_RE.test(`${companyName} ${extraText}`)) return true;
  return false;
}

function deriveBudgetTierFromSignals(params: {
  eventsCount: number;
  isPaidSponsor: boolean;
  isStartupFunding: boolean;
  fundingAmount: string;
  isTechVendor: boolean;
  newsCount: number;
}): {
  tier: BudgetFitTier;
  estimatedScale: string;
} {
  const fundLower = (params.fundingAmount || "").toLowerCase();
  const isBigFunding =
    /\b(billion|\$\s*[5-9]\d\s*m|\$\s*\d{3,}\s*m|series\s+[c-g]|growth equity|ipo)\b/i.test(
      fundLower
    );
  const isSeriesAPlus =
    /\b(series\s+[a-g]|\$\s*(?:[1-9]\d+)\s*m|£\s*\d+\s*m|€\s*\d+\s*m|rs\s*\d+\s*crore|sar\s*\d+\s*m)\b/i.test(
      fundLower
    );

  if (params.eventsCount >= 2 || (params.isPaidSponsor && isBigFunding)) {
    return {
      tier: "Enterprise / High Budget",
      estimatedScale:
        params.eventsCount >= 2
          ? `Multi-event sponsor (${params.eventsCount} events)`
          : params.fundingAmount || "Multi-event sponsor",
    };
  }
  if (params.isStartupFunding && (isBigFunding || isSeriesAPlus)) {
    return {
      tier: isBigFunding ? "Enterprise / High Budget" : "Growth / Funded",
      estimatedScale: params.fundingAmount
        ? `Funded · ${params.fundingAmount}`
        : "Funded Growth Vendor",
    };
  }
  if (params.isPaidSponsor) {
    return {
      tier: "Enterprise / High Budget",
      estimatedScale:
        params.eventsCount > 0
          ? `Verified sponsor (${params.eventsCount} event${params.eventsCount === 1 ? "" : "s"})`
          : "Verified Active Sponsor",
    };
  }
  if (params.isStartupFunding) {
    return {
      tier: "Growth / Funded",
      estimatedScale: params.fundingAmount
        ? `Funded · ${params.fundingAmount}`
        : "Venture-Backed Startup",
    };
  }
  return {
    tier: "Mid-Market Qualified",
    estimatedScale:
      params.newsCount > 0 ? "Verified Active Vendor" : "Verified Active Vendor",
  };
}

function emptyDb(): AllSolutionProvidersDb {
  return {
    version: 1,
    lastMergedAt: null,
    lastScanAt: null,
    dismissedKeys: [],
    providers: [],
  };
}

let cachedDb: AllSolutionProvidersDb | null = null;
let initialMergeDone = false;

export function saveAllSolutionProvidersDb(db: AllSolutionProvidersDb): void {
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }
  db.providers.sort((a, b) => {
    if (b.sources.length !== a.sources.length) {
      return b.sources.length - a.sources.length;
    }
    return Date.parse(b.latestActivityDate || "") - Date.parse(a.latestActivityDate || "");
  });
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), "utf8");
  cachedDb = db;
}

function loadRawDb(): AllSolutionProvidersDb {
  if (cachedDb) return cachedDb;
  try {
    if (!fs.existsSync(DB_DIR)) {
      fs.mkdirSync(DB_DIR, { recursive: true });
    }
    if (!fs.existsSync(DB_PATH)) {
      const fresh = emptyDb();
      fs.writeFileSync(DB_PATH, JSON.stringify(fresh, null, 2), "utf8");
      cachedDb = fresh;
      return fresh;
    }
    const parsed = JSON.parse(
      fs.readFileSync(DB_PATH, "utf8")
    ) as Partial<AllSolutionProvidersDb>;
    const db: AllSolutionProvidersDb = {
      version: 1,
      lastMergedAt:
        typeof parsed.lastMergedAt === "string" ? parsed.lastMergedAt : null,
      lastScanAt:
        typeof parsed.lastScanAt === "string" ? parsed.lastScanAt : null,
      dismissedKeys: Array.isArray(parsed.dismissedKeys)
        ? parsed.dismissedKeys.map(String)
        : [],
      providers: Array.isArray(parsed.providers) ? parsed.providers : [],
    };
    cachedDb = db;
    return db;
  } catch {
    const fresh = emptyDb();
    cachedDb = fresh;
    return fresh;
  }
}

export function loadAllSolutionProvidersDb(): AllSolutionProvidersDb {
  const db = loadRawDb();
  if (!initialMergeDone) {
    initialMergeDone = true;
    mergeSourcesIntoMasterDb();
    return loadRawDb();
  }
  return db;
}

function addUnique<T>(arr: T[], val: T): void {
  if (!arr.includes(val)) arr.push(val);
}

function addProofUrl(urls: string[], rawUrl?: string): void {
  if (!rawUrl || !isValidVerifiedHttpUrl(rawUrl)) return;
  const clean = rawUrl.trim();
  const canon = canonicalizeArticleUrl(clean);
  if (urls.some((u) => canonicalizeArticleUrl(u) === canon)) return;
  if (urls.length < MAX_PROOF_URLS_PER_PROVIDER) {
    urls.push(clean);
  }
}

function maxIsoDate(a?: string, b?: string): string {
  const ta = a ? Date.parse(a) : NaN;
  const tb = b ? Date.parse(b) : NaN;
  if (Number.isNaN(ta) && Number.isNaN(tb)) return new Date().toISOString();
  if (Number.isNaN(ta)) return new Date(tb).toISOString();
  if (Number.isNaN(tb)) return new Date(ta).toISOString();
  return ta >= tb ? new Date(ta).toISOString() : new Date(tb).toISOString();
}

function recomputeDerivedMetadata(rec: SolutionProviderRecord): void {
  const validEvents = rec.eventsParticipated || [];
  const validNews = rec.newsArticles || [];
  const fromEvents = rec.sources.includes("Events & Sponsors");
  const fromNews = rec.sources.includes("News & PR");
  const fromWeb = rec.sources.includes("Web Discovery");

  // Keep Web Discovery budget tier unless stronger verified signals upgrade it
  const signalDerived = deriveBudgetTierFromSignals({
    eventsCount: validEvents.length,
    isPaidSponsor: rec.isPaidSponsor,
    isStartupFunding: rec.isStartupFunding,
    fundingAmount: rec.fundingAmount,
    isTechVendor: rec.isTechSolutionVendor,
    newsCount: validNews.length,
  });

  const tierRank: Record<BudgetFitTier, number> = {
    "Enterprise / High Budget": 3,
    "Growth / Funded": 2,
    "Mid-Market Qualified": 1,
  };
  if (
    !fromWeb ||
    tierRank[signalDerived.tier] > tierRank[rec.budgetFitTier]
  ) {
    rec.budgetFitTier = signalDerived.tier;
  }
  if (!rec.estimatedScale || rec.estimatedScale === "Verified Active Vendor") {
    rec.estimatedScale = signalDerived.estimatedScale;
  } else if (validEvents.length >= 2 && !rec.estimatedScale.includes("event")) {
    rec.estimatedScale = `${rec.estimatedScale} · ${validEvents.length} events`;
  }

  // Build crisp 1-line qualification reason if not already set from Web Discovery
  if (!fromWeb || !rec.qualificationReason) {
    const parts: string[] = [];
    if (fromEvents && validEvents.length > 0) {
      parts.push(
        `Prior sponsor/exhibitor at ${validEvents.length} verified event${validEvents.length === 1 ? "" : "s"}`
      );
    }
    if (fromNews && validNews.length > 0) {
      if (rec.isStartupFunding) {
        parts.push(
          rec.fundingAmount
            ? `Recently funded (${rec.fundingAmount})`
            : "Verified startup funding signal"
        );
      } else {
        parts.push(
          `${validNews.length} verified news/PR signal${validNews.length === 1 ? "" : "s"}`
        );
      }
    }
    if (rec.isTechSolutionVendor) {
      parts.push(`Active ${rec.primaryCategory} B2B solution vendor`);
    }
    rec.qualificationReason =
      parts.join(" · ") ||
      `Verified active organization in ${rec.primaryCategory} (${rec.primaryMarket}).`;
  }

  const reco = computeRecommendedBrandAndFormat(
    rec.primaryCategory,
    rec.budgetFitTier,
    rec.isPaidSponsor
  );
  if (!fromWeb || !rec.recommendedBrand) {
    rec.recommendedBrand = reco.brand;
  }
  if (!fromWeb || !rec.recommendedFormat) {
    rec.recommendedFormat = reco.format;
  }
}

export function mergeSourcesIntoMasterDb(): {
  totalProviders: number;
  fromEventsCount: number;
  fromNewsCount: number;
  fromWebCount: number;
  multiSourceCount: number;
  techProvidersCount: number;
} {
  const db = loadRawDb();
  const dismissed = new Set(db.dismissedKeys.map((k) => k.toLowerCase()));
  const nowIso = new Date().toISOString();

  // Dual lookup maps so companies merge whether matched by canonical name OR verified corporate domain
  const byCanonical = new Map<string, SolutionProviderRecord>();
  const byHost = new Map<string, SolutionProviderRecord>();

  const registerIndex = (rec: SolutionProviderRecord) => {
    byCanonical.set(rec.canonicalKey, rec);
    const hk = normalizeHostKey(rec.companyWebsite);
    if (hk) byHost.set(hk, rec);
  };

  // Keep existing providers (purge any newly blocked media/giant/disqualified entries)
  const keptExisting: SolutionProviderRecord[] = [];
  for (const existing of db.providers) {
    if (
      dismissed.has(existing.canonicalKey) ||
      isDisqualifiedByGlobalRules(existing.companyName)
    ) {
      continue;
    }
    const existingHost = normalizeHostKey(existing.companyWebsite);
    if (existingHost && dismissed.has(existingHost)) continue;
    keptExisting.push(existing);
    registerIndex(existing);
  }
  db.providers = keptExisting;

  const findExisting = (
    name: string,
    website?: string
  ): SolutionProviderRecord | undefined => {
    const keys = buildProviderMatchKeys(name, website);
    if (dismissed.has(keys.canonicalKey) || (keys.hostKey && dismissed.has(keys.hostKey))) {
      return undefined;
    }
    return (
      byCanonical.get(keys.canonicalKey) ||
      (keys.hostKey ? byHost.get(keys.hostKey) : undefined)
    );
  };

  const isDismissed = (name: string, website?: string): boolean => {
    const keys = buildProviderMatchKeys(name, website);
    return (
      dismissed.has(keys.canonicalKey) ||
      Boolean(keys.hostKey && dismissed.has(keys.hostKey))
    );
  };

  // 1. Merge from Events & Sponsors (server/eventsIntelStore.ts)
  const eventsDb = loadEventsIntelDb();
  const eventsById = new Map<string, { dates: string; website: string; name: string }>();
  for (const ev of eventsDb.events || []) {
    eventsById.set(ev.id, { dates: ev.dates, website: ev.website, name: ev.name });
  }

  for (const sp of eventsDb.sponsors || []) {
    const companyName = String(sp.companyName || "").trim();
    const companyWebsite = isValidCompanyWebsiteUrl(sp.companyWebsite)
      ? sp.companyWebsite
      : "";
    if (!companyName || isDismissed(companyName, companyWebsite)) continue;
    if (isDisqualifiedByGlobalRules(companyName, sp.role || "")) continue;

    const category = normalizeCategory(sp.category);
    const market = normalizeMarket(sp.country);
    if (!market) continue;

    // Evaluate using existing classifyTechVendorAndPaidStatus helper
    const techCheck = classifyTechVendorAndPaidStatus(
      companyName,
      companyWebsite,
      sp.role || "",
      category as EventCategory
    );
    const isTech = Boolean(sp.isTechSolutionVendor && techCheck.isTechSolutionVendor);
    const isPaid = Boolean(sp.isPaidSponsor || techCheck.isPaidSponsor);

    // Skip strictly non-tech orgs from Events & Sponsors unless they are qualified sponsors
    // (User explicitly allowed toggling Tech Solution Providers Only, while excluding media/giants/gov/edu)
    const evMeta = eventsById.get(sp.eventId);
    const eventProof: ProviderEventProof = {
      eventId: sp.eventId,
      eventName: sp.eventName || evMeta?.name || "Verified Event",
      eventWebsite: sp.eventWebsite || evMeta?.website || "",
      country: market,
      category,
      role: sp.role || "Sponsor",
      ...(sp.sourceUrl && isValidVerifiedHttpUrl(sp.sourceUrl)
        ? { sourceUrl: sp.sourceUrl }
        : {}),
    };
    const activityDate = sp.discoveredAt || nowIso;

    let rec = findExisting(companyName, companyWebsite);
    if (!rec) {
      const { canonicalKey } = buildProviderMatchKeys(companyName, companyWebsite);
      rec = {
        id: toSafeDocId(canonicalKey),
        companyName,
        companyWebsite,
        canonicalKey,
        primaryCategory: category,
        categoriesList: [category],
        primaryMarket: market,
        marketsList: [market],
        sources: ["Events & Sponsors"],
        isTechSolutionVendor: isTech,
        isPaidSponsor: isPaid,
        vendorClassification:
          sp.vendorClassification || techCheck.vendorClassification,
        budgetFitTier: isPaid ? "Enterprise / High Budget" : "Mid-Market Qualified",
        estimatedScale: "Verified Active Sponsor",
        qualificationReason: "",
        recommendedBrand: "GTN & CTE",
        recommendedFormat: "Round Table",
        fundingAmount: "",
        isStartupFunding: false,
        eventsParticipated: [eventProof],
        newsArticles: [],
        sourceUrls: [],
        latestActivityDate: activityDate,
        firstSeenAt: activityDate,
        lastUpdatedAt: nowIso,
        lastVerifiedAt: nowIso,
      };
      addProofUrl(rec.sourceUrls, sp.sourceUrl || eventProof.eventWebsite);
      db.providers.push(rec);
      registerIndex(rec);
    } else {
      addUnique(rec.sources, "Events & Sponsors");
      addUnique(rec.categoriesList, category);
      addUnique(rec.marketsList, market);
      if (!rec.companyWebsite && companyWebsite) {
        rec.companyWebsite = companyWebsite;
        registerIndex(rec);
      }
      if (isTech) rec.isTechSolutionVendor = true;
      if (isPaid) rec.isPaidSponsor = true;
      if (sp.vendorClassification && !rec.vendorClassification) {
        rec.vendorClassification = sp.vendorClassification;
      }
      if (
        rec.eventsParticipated.length < MAX_EVENTS_PER_PROVIDER &&
        !rec.eventsParticipated.some(
          (e) => e.eventId === eventProof.eventId && e.role === eventProof.role
        )
      ) {
        rec.eventsParticipated.push(eventProof);
      }
      addProofUrl(rec.sourceUrls, sp.sourceUrl || eventProof.eventWebsite);
      rec.latestActivityDate = maxIsoDate(rec.latestActivityDate, activityDate);
      rec.lastUpdatedAt = nowIso;
    }
  }

  // 2. Merge from News & PR Prospects (server/newsProspectsStore.ts)
  const newsDb = loadNewsProspectsDb();
  for (const np of newsDb.companies || []) {
    const companyName = String(np.companyName || "").trim();
    const companyWebsite = isValidCompanyWebsiteUrl(np.companyWebsite)
      ? String(np.companyWebsite)
      : "";
    if (!companyName || isDismissed(companyName, companyWebsite)) continue;
    if (isDisqualifiedByGlobalRules(companyName)) continue;

    const category = normalizeCategory(np.category);
    const market = normalizeMarket(np.country);
    if (!market) continue;

    const techInfo = classifyNewsTechSolutionProvider(np);
    // Keep non-tech News & PR entries OUT if clearly non-B2B-tech/VC/lender/consumer/event/media,
    // so All Solution Providers stays high-precision B2B solution providers
    if (!techInfo.isTechSolutionProvider) continue;

    const mappedArticles: ProviderNewsProof[] = (np.articles || [])
      .filter((a) => isValidVerifiedHttpUrl(a.url))
      .slice(0, MAX_ARTICLES_PER_PROVIDER)
      .map((a) => ({
        id: a.id,
        title: a.title,
        url: a.url,
        publisher: a.publisher,
        publishedAt: a.publishedAt,
        signalType: a.signalType,
        ...(a.fundingAmount ? { fundingAmount: a.fundingAmount } : {}),
      }));

    if (mappedArticles.length === 0) continue;

    let rec = findExisting(companyName, companyWebsite);
    if (!rec) {
      const { canonicalKey } = buildProviderMatchKeys(companyName, companyWebsite);
      rec = {
        id: toSafeDocId(canonicalKey),
        companyName,
        companyWebsite,
        canonicalKey,
        primaryCategory: category,
        categoriesList: [category],
        primaryMarket: market,
        marketsList: [market],
        sources: ["News & PR"],
        isTechSolutionVendor: techInfo.isTechSolutionProvider,
        isPaidSponsor: false,
        vendorClassification: techInfo.vendorTypeLabel,
        budgetFitTier: np.isStartupFunding ? "Growth / Funded" : "Mid-Market Qualified",
        estimatedScale: np.latestFundingAmount
          ? `Funded · ${np.latestFundingAmount}`
          : "Verified Active Vendor",
        qualificationReason: "",
        recommendedBrand: "CTE",
        recommendedFormat: "Round Table",
        fundingAmount: np.latestFundingAmount || "",
        isStartupFunding: Boolean(np.isStartupFunding),
        eventsParticipated: [],
        newsArticles: mappedArticles,
        sourceUrls: [],
        latestActivityDate: np.latestArticleDate || mappedArticles[0].publishedAt,
        firstSeenAt: np.createdAt || nowIso,
        lastUpdatedAt: nowIso,
        lastVerifiedAt: nowIso,
      };
      for (const a of mappedArticles.slice(0, 5)) addProofUrl(rec.sourceUrls, a.url);
      db.providers.push(rec);
      registerIndex(rec);
    } else {
      addUnique(rec.sources, "News & PR");
      addUnique(rec.categoriesList, category);
      addUnique(rec.marketsList, market);
      if (!rec.companyWebsite && companyWebsite) {
        rec.companyWebsite = companyWebsite;
        registerIndex(rec);
      }
      if (techInfo.isTechSolutionProvider) {
        rec.isTechSolutionVendor = true;
      }
      if (np.isStartupFunding) rec.isStartupFunding = true;
      if (np.latestFundingAmount && !rec.fundingAmount) {
        rec.fundingAmount = np.latestFundingAmount;
      }
      for (const a of mappedArticles) {
        if (rec.newsArticles.length >= MAX_ARTICLES_PER_PROVIDER) break;
        const cu = canonicalizeArticleUrl(a.url);
        if (rec.newsArticles.some((ex) => canonicalizeArticleUrl(ex.url) === cu)) {
          continue;
        }
        rec.newsArticles.push(a);
      }
      rec.newsArticles.sort(
        (a, b) => Date.parse(b.publishedAt || "") - Date.parse(a.publishedAt || "")
      );
      for (const a of mappedArticles.slice(0, 4)) addProofUrl(rec.sourceUrls, a.url);
      rec.latestActivityDate = maxIsoDate(
        rec.latestActivityDate,
        np.latestArticleDate || mappedArticles[0].publishedAt
      );
      rec.lastUpdatedAt = nowIso;
    }
  }

  for (const rec of db.providers) {
    recomputeDerivedMetadata(rec);
  }

  db.lastMergedAt = nowIso;
  saveAllSolutionProvidersDb(db);

  return computeDbSummaryCounts(db);
}

export function mergeDiscoveredProviders(
  incoming: IncomingDiscoveredProvider[],
  markScanComplete = false
): {
  added: number;
  enriched: number;
  duplicatesSkipped: number;
  totalProviders: number;
} {
  const db = loadAllSolutionProvidersDb();
  const dismissed = new Set(db.dismissedKeys.map((k) => k.toLowerCase()));
  const nowIso = new Date().toISOString();

  const byCanonical = new Map<string, SolutionProviderRecord>();
  const byHost = new Map<string, SolutionProviderRecord>();
  for (const rec of db.providers) {
    byCanonical.set(rec.canonicalKey, rec);
    const hk = normalizeHostKey(rec.companyWebsite);
    if (hk) byHost.set(hk, rec);
  }

  let added = 0;
  let enriched = 0;
  let duplicatesSkipped = 0;

  for (const item of incoming) {
    const companyName = String(item.companyName || "").trim();
    const companyWebsite = isValidCompanyWebsiteUrl(item.companyWebsite)
      ? item.companyWebsite.trim()
      : "";
    if (!companyName || !companyWebsite) {
      duplicatesSkipped += 1;
      continue;
    }
    if (isDisqualifiedByGlobalRules(companyName, item.qualificationReason || "")) {
      duplicatesSkipped += 1;
      continue;
    }
    if (
      item.budgetFitTier !== "Enterprise / High Budget" &&
      item.budgetFitTier !== "Growth / Funded" &&
      item.budgetFitTier !== "Mid-Market Qualified"
    ) {
      duplicatesSkipped += 1;
      continue;
    }

    const keys = buildProviderMatchKeys(companyName, companyWebsite);
    if (
      dismissed.has(keys.canonicalKey) ||
      (keys.hostKey && dismissed.has(keys.hostKey))
    ) {
      duplicatesSkipped += 1;
      continue;
    }

    const category = normalizeCategory(item.primaryCategory);
    const market = normalizeMarket(item.primaryMarket);
    if (!market) {
      duplicatesSkipped += 1;
      continue;
    }

    const existing =
      byCanonical.get(keys.canonicalKey) ||
      (keys.hostKey ? byHost.get(keys.hostKey) : undefined);

    const targetSources: ProviderSourceLabel[] =
      Array.isArray(item.sources) && item.sources.length > 0
        ? Array.from(new Set(item.sources))
        : ["Web Discovery"];

    if (!existing) {
      const rec: SolutionProviderRecord = {
        id: toSafeDocId(keys.canonicalKey),
        companyName,
        companyWebsite,
        canonicalKey: keys.canonicalKey,
        primaryCategory: category,
        categoriesList: [category],
        primaryMarket: market,
        marketsList: [market],
        sources: [...targetSources],
        isTechSolutionVendor: true,
        isPaidSponsor: false,
        vendorClassification: "B2B Tech Solution Provider",
        budgetFitTier: item.budgetFitTier,
        estimatedScale:
          String(item.estimatedScale || "").trim().slice(0, 120) ||
          "Verified Active Vendor",
        qualificationReason: String(item.qualificationReason || "")
          .trim()
          .slice(0, 320),
        recommendedBrand: item.recommendedBrand || "CTE",
        recommendedFormat: item.recommendedFormat || "Round Table",
        fundingAmount: String(item.fundingAmount || "").trim().slice(0, 80),
        isStartupFunding: Boolean(item.fundingAmount?.trim()),
        eventsParticipated: [],
        newsArticles: [],
        sourceUrls: [],
        latestActivityDate: nowIso,
        firstSeenAt: nowIso,
        lastUpdatedAt: nowIso,
        lastVerifiedAt: nowIso,
      };
      addProofUrl(rec.sourceUrls, item.sourceUrl || companyWebsite);
      recomputeDerivedMetadata(rec);
      db.providers.push(rec);
      byCanonical.set(rec.canonicalKey, rec);
      if (keys.hostKey) byHost.set(keys.hostKey, rec);
      added += 1;
    } else {
      let addedNewSource = false;
      for (const src of targetSources) {
        if (!existing.sources.includes(src)) {
          addUnique(existing.sources, src);
          addedNewSource = true;
        }
      }
      addUnique(existing.categoriesList, category);
      addUnique(existing.marketsList, market);
      if (!existing.companyWebsite && companyWebsite) {
        existing.companyWebsite = companyWebsite;
      }
      if (item.fundingAmount && !existing.fundingAmount) {
        existing.fundingAmount = item.fundingAmount.trim().slice(0, 80);
        existing.isStartupFunding = true;
      }
      addProofUrl(existing.sourceUrls, item.sourceUrl || companyWebsite);
      existing.lastVerifiedAt = nowIso;
      existing.lastUpdatedAt = nowIso;
      recomputeDerivedMetadata(existing);
      if (addedNewSource) {
        enriched += 1;
      } else {
        duplicatesSkipped += 1;
      }
    }
  }

  if (markScanComplete) {
    db.lastScanAt = nowIso;
  }

  saveAllSolutionProvidersDb(db);
  return {
    added,
    enriched,
    duplicatesSkipped,
    totalProviders: db.providers.length,
  };
}

export function deleteSolutionProviderById(id: string): {
  deleted: boolean;
  canonicalKey?: string;
} {
  const db = loadAllSolutionProvidersDb();
  const idx = db.providers.findIndex((p) => p.id === id);
  if (idx === -1) return { deleted: false };
  const target = db.providers[idx];
  const hostKey = normalizeHostKey(target.companyWebsite);
  if (!db.dismissedKeys.includes(target.canonicalKey)) {
    db.dismissedKeys.push(target.canonicalKey);
  }
  if (hostKey && !db.dismissedKeys.includes(hostKey)) {
    db.dismissedKeys.push(hostKey);
  }
  db.providers.splice(idx, 1);
  saveAllSolutionProvidersDb(db);
  return { deleted: true, canonicalKey: target.canonicalKey };
}

export function computeDbSummaryCounts(db: AllSolutionProvidersDb) {
  let fromEventsCount = 0;
  let fromNewsCount = 0;
  let fromWebCount = 0;
  let multiSourceCount = 0;
  let techProvidersCount = 0;
  for (const p of db.providers) {
    if (p.sources.includes("Events & Sponsors")) fromEventsCount += 1;
    if (p.sources.includes("News & PR")) fromNewsCount += 1;
    if (p.sources.includes("Web Discovery")) fromWebCount += 1;
    if (p.sources.length >= 2) multiSourceCount += 1;
    if (p.isTechSolutionVendor) techProvidersCount += 1;
  }
  return {
    totalProviders: db.providers.length,
    fromEventsCount,
    fromNewsCount,
    fromWebCount,
    multiSourceCount,
    techProvidersCount,
  };
}

export function exportSolutionProvidersForSync(): {
  lastMergedAt: string | null;
  lastScanAt: string | null;
  providers: SolutionProviderRecord[];
} {
  const db = loadAllSolutionProvidersDb();
  return {
    lastMergedAt: db.lastMergedAt,
    lastScanAt: db.lastScanAt,
    providers: db.providers.map((p) => ({
      ...p,
      eventsParticipated: (p.eventsParticipated || []).slice(0, MAX_EVENTS_PER_PROVIDER),
      newsArticles: (p.newsArticles || []).slice(0, MAX_ARTICLES_PER_PROVIDER),
      sourceUrls: (p.sourceUrls || []).slice(0, MAX_PROOF_URLS_PER_PROVIDER),
    })),
  };
}

export function hydrateSolutionProvidersFromCloud(
  cloudProviders: Partial<SolutionProviderRecord>[]
): {
  providersRestored: number;
  totalProviders: number;
} {
  const db = loadAllSolutionProvidersDb();
  const dismissed = new Set(db.dismissedKeys.map((k) => k.toLowerCase()));
  const byCanonical = new Map<string, SolutionProviderRecord>();
  const byHost = new Map<string, SolutionProviderRecord>();
  for (const p of db.providers) {
    byCanonical.set(p.canonicalKey, p);
    const hk = normalizeHostKey(p.companyWebsite);
    if (hk) byHost.set(hk, p);
  }

  let providersRestored = 0;
  const nowIso = new Date().toISOString();

  for (const raw of cloudProviders || []) {
    const companyName = String(raw.companyName || "").trim();
    if (!companyName || isDisqualifiedByGlobalRules(companyName)) continue;
    const companyWebsite = isValidCompanyWebsiteUrl(raw.companyWebsite)
      ? String(raw.companyWebsite)
      : "";
    const keys = buildProviderMatchKeys(companyName, companyWebsite);
    if (
      dismissed.has(keys.canonicalKey) ||
      (keys.hostKey && dismissed.has(keys.hostKey))
    ) {
      continue;
    }

    const primaryCategory = normalizeCategory(String(raw.primaryCategory || ""));
    const primaryMarket = normalizeMarket(String(raw.primaryMarket || ""));
    if (!primaryMarket) continue;

    const existing =
      byCanonical.get(keys.canonicalKey) ||
      (keys.hostKey ? byHost.get(keys.hostKey) : undefined);

    const sources: ProviderSourceLabel[] = (
      Array.isArray(raw.sources) ? raw.sources : []
    ).filter(
      (s): s is ProviderSourceLabel =>
        s === "Events & Sponsors" || s === "News & PR" || s === "Web Discovery"
    );
    if (sources.length === 0) sources.push("Web Discovery");

    const categoriesList: ProviderCategory[] = Array.from(
      new Set([
        primaryCategory,
        ...(Array.isArray(raw.categoriesList) ? raw.categoriesList : []).map((c) =>
          normalizeCategory(String(c))
        ),
      ])
    );
    const marketsList: ProviderMarket[] = Array.from(
      new Set([
        primaryMarket,
        ...(Array.isArray(raw.marketsList) ? raw.marketsList : [])
          .map((m) => normalizeMarket(String(m)))
          .filter((m): m is ProviderMarket => Boolean(m)),
      ])
    );

    if (!existing) {
      const rec: SolutionProviderRecord = {
        id:
          String(raw.id || "").trim() || toSafeDocId(keys.canonicalKey),
        companyName,
        companyWebsite,
        canonicalKey: keys.canonicalKey,
        primaryCategory,
        categoriesList,
        primaryMarket,
        marketsList,
        sources,
        isTechSolutionVendor:
          typeof raw.isTechSolutionVendor === "boolean"
            ? raw.isTechSolutionVendor
            : true,
        isPaidSponsor: Boolean(raw.isPaidSponsor),
        vendorClassification: String(
          raw.vendorClassification || "B2B Tech Solution Provider"
        ),
        budgetFitTier:
          raw.budgetFitTier === "Enterprise / High Budget" ||
          raw.budgetFitTier === "Growth / Funded" ||
          raw.budgetFitTier === "Mid-Market Qualified"
            ? raw.budgetFitTier
            : "Mid-Market Qualified",
        estimatedScale: String(raw.estimatedScale || "Verified Active Vendor"),
        qualificationReason: String(raw.qualificationReason || ""),
        recommendedBrand:
          raw.recommendedBrand === "GTN" ||
          raw.recommendedBrand === "CTE" ||
          raw.recommendedBrand === "GTN & CTE"
            ? raw.recommendedBrand
            : "CTE",
        recommendedFormat: String(raw.recommendedFormat || "Round Table"),
        fundingAmount: String(raw.fundingAmount || ""),
        isStartupFunding: Boolean(raw.isStartupFunding),
        eventsParticipated: (Array.isArray(raw.eventsParticipated)
          ? raw.eventsParticipated
          : []
        ).slice(0, MAX_EVENTS_PER_PROVIDER),
        newsArticles: (Array.isArray(raw.newsArticles)
          ? raw.newsArticles
          : []
        ).slice(0, MAX_ARTICLES_PER_PROVIDER),
        sourceUrls: (Array.isArray(raw.sourceUrls) ? raw.sourceUrls : [])
          .filter((u) => isValidVerifiedHttpUrl(String(u)))
          .slice(0, MAX_PROOF_URLS_PER_PROVIDER),
        latestActivityDate: String(raw.latestActivityDate || nowIso),
        firstSeenAt: String(raw.firstSeenAt || nowIso),
        lastUpdatedAt: String(raw.lastUpdatedAt || nowIso),
        lastVerifiedAt: String(raw.lastVerifiedAt || nowIso),
      };
      recomputeDerivedMetadata(rec);
      db.providers.push(rec);
      byCanonical.set(rec.canonicalKey, rec);
      if (keys.hostKey) byHost.set(keys.hostKey, rec);
      providersRestored += 1;
    } else {
      for (const s of sources) addUnique(existing.sources, s);
      for (const c of categoriesList) addUnique(existing.categoriesList, c);
      for (const m of marketsList) addUnique(existing.marketsList, m);
      if (!existing.companyWebsite && companyWebsite) {
        existing.companyWebsite = companyWebsite;
      }
      if (!existing.fundingAmount && raw.fundingAmount) {
        existing.fundingAmount = String(raw.fundingAmount);
        existing.isStartupFunding = true;
      }
      for (const ev of Array.isArray(raw.eventsParticipated)
        ? raw.eventsParticipated
        : []) {
        if (existing.eventsParticipated.length >= MAX_EVENTS_PER_PROVIDER) break;
        if (!existing.eventsParticipated.some((e) => e.eventId === ev.eventId)) {
          existing.eventsParticipated.push(ev);
        }
      }
      for (const art of Array.isArray(raw.newsArticles) ? raw.newsArticles : []) {
        if (existing.newsArticles.length >= MAX_ARTICLES_PER_PROVIDER) break;
        const cu = canonicalizeArticleUrl(art.url);
        if (
          !existing.newsArticles.some((e) => canonicalizeArticleUrl(e.url) === cu)
        ) {
          existing.newsArticles.push(art);
        }
      }
      for (const u of Array.isArray(raw.sourceUrls) ? raw.sourceUrls : []) {
        addProofUrl(existing.sourceUrls, String(u));
      }
      recomputeDerivedMetadata(existing);
    }
  }

  saveAllSolutionProvidersDb(db);
  return {
    providersRestored,
    totalProviders: db.providers.length,
  };
}

export function csvEscapeProvider(value: string): string {
  const str = String(value ?? "");
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export { TARGET_COUNTRIES, EVENT_CATEGORIES };
export type { TargetCountry, EventCategory };
