import { User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "./firebase";

// ==================== VALIDATION SYNCHRONICITY (firebase-blueprint.json) ====================

const ID_MAX_LEN = 128;
const ID_SAFE_REGEX = /^[a-zA-Z0-9_\-]+$/;

function sanitizeFirestoreId(raw: string, fallbackPrefix: string): string {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, ID_MAX_LEN);
  if (cleaned && ID_SAFE_REGEX.test(cleaned)) return cleaned;
  return `${fallbackPrefix}-${Date.now().toString(36)}`;
}

function boundStr(raw: unknown, maxLen: number, fallback = ""): string {
  const s = String(raw ?? "").trim();
  const out = s.length > 0 ? s : fallback;
  return out.slice(0, maxLen);
}

function normalizeBrandFit(raw: unknown): "GTN" | "CTE" | "GTN & CTE" {
  if (raw === "GTN" || raw === "CTE" || raw === "GTN & CTE") return raw;
  return "GTN & CTE";
}

export interface CloudEventRecord {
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
  lastSpeakerCrawlAt?: string;
  lastSpeakerCrawlStatus?: string;
  discoveredAt: string;
  lastVerifiedAt: string;
}

export interface CloudSponsorRecord {
  id: string;
  eventId: string;
  eventName: string;
  eventWebsite: string;
  companyName: string;
  companyWebsite: string;
  role: string;
  country: string;
  category: string;
  relevanceTier: string;
  relevanceReason: string;
  isTechSolutionVendor: boolean;
  isPaidSponsor: boolean;
  vendorClassification: string;
  source: string;
  sourceUrl?: string;
  verificationMethod?: string;
  discoveredAt: string;
}

export interface CloudSpeakerRecord {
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
  seniorityTier: string;
  source: string;
  sourceUrl?: string;
  verificationMethod?: string;
  discoveredAt: string;
}

export interface CloudNewsProspectArticle {
  id: string;
  title: string;
  url: string;
  publisher: string;
  publisherUrl?: string;
  publishedAt: string;
  signalType: string;
  fundingAmount?: string;
  summary: string;
  verifiedSource: string;
}

export interface CloudNewsProspectRecord {
  id: string;
  companyName: string;
  companyWebsite?: string;
  canonicalKey: string;
  category: string;
  country: string;
  isStartupFunding: boolean;
  latestFundingAmount?: string;
  latestSignalType: string;
  latestArticleDate: string;
  articles: CloudNewsProspectArticle[];
  createdAt?: string;
  updatedAt?: string;
}

export interface CloudSolutionProviderRecord {
  id: string;
  companyName: string;
  companyWebsite?: string;
  canonicalKey: string;
  primaryCategory: string;
  categoriesList: string[];
  primaryMarket: string;
  marketsList: string[];
  sources: string[];
  isTechSolutionVendor: boolean;
  isPaidSponsor: boolean;
  vendorClassification: string;
  budgetFitTier: string;
  estimatedScale: string;
  qualificationReason: string;
  recommendedBrand: string;
  recommendedFormat: string;
  fundingAmount?: string;
  isStartupFunding: boolean;
  eventsParticipated: Array<{
    eventId: string;
    eventName: string;
    eventWebsite: string;
    country: string;
    category: string;
    role: string;
    sourceUrl?: string;
  }>;
  newsArticles: Array<{
    id: string;
    title: string;
    url: string;
    publisher: string;
    publishedAt: string;
    signalType: string;
    fundingAmount?: string;
  }>;
  sourceUrls: string[];
  latestActivityDate: string;
  firstSeenAt: string;
  lastUpdatedAt: string;
  lastVerifiedAt: string;
}

export interface CloudDeletedEventRecord {
  id: string;
  name: string;
  canonicalKey: string;
  baseNameKey?: string;
  country: string;
  category: string;
  format?: string;
  dates?: string;
  organizer?: string;
  website?: string;
  reason: string;
  blacklisted: boolean;
  deletedAt: string;
  source?: string;
}

export interface CloudSyncStatus {
  eventsBackedUp: number;
  sponsorsBackedUp: number;
  speakersBackedUp: number;
  newsProspectsBackedUp: number;
  solutionProvidersBackedUp: number;
  deletedEventsBackedUp?: number;
  lastSyncedAt: string | null;
  lastRestoredSummary: string | null;
}

// Tracks known cloud document hashes per signed-in user to avoid redundant writes
interface CloudIndexCache {
  uid: string;
  profileExists: boolean;
  eventHashes: Map<string, string>;
  sponsorHashes: Map<string, string>;
  speakerHashes: Map<string, string>;
  newsProspectHashes: Map<string, string>;
  solutionProviderHashes: Map<string, string>;
  deletedEventHashes: Map<string, string>;
}

let cloudCache: CloudIndexCache | null = null;

function ensureCache(uid: string): CloudIndexCache {
  if (!cloudCache || cloudCache.uid !== uid) {
    cloudCache = {
      uid,
      profileExists: false,
      eventHashes: new Map(),
      sponsorHashes: new Map(),
      speakerHashes: new Map(),
      newsProspectHashes: new Map(),
      solutionProviderHashes: new Map(),
      deletedEventHashes: new Map(),
    };
  }
  return cloudCache;
}

export function resetCloudSyncCache(): void {
  cloudCache = null;
}

// Global mutation notification bus (so any API mutation triggers automatic cloud backup)
type DataChangeListener = () => void;
const dataChangeListeners = new Set<DataChangeListener>();

export function subscribeCloudDataChanges(
  listener: DataChangeListener
): () => void {
  dataChangeListeners.add(listener);
  return () => {
    dataChangeListeners.delete(listener);
  };
}

export function notifyCloudDataChanged(): void {
  for (const listener of dataChangeListeners) {
    try {
      listener();
    } catch {
      // ignore listener error
    }
  }
}

function buildEventPayload(uid: string, evt: CloudEventRecord) {
  const eventId = sanitizeFirestoreId(evt.id, "evt");
  return {
    docId: eventId,
    fields: {
      ownerId: uid,
      eventId,
      name: boundStr(evt.name, 240, "Untitled Event"),
      category: boundStr(evt.category, 80, "Enterprise Technology"),
      format: boundStr(evt.format, 40, "Conference"),
      country: boundStr(evt.country, 60, "India"),
      city: boundStr(evt.city, 120, ""),
      dates: boundStr(evt.dates, 160, ""),
      yearRange: boundStr(evt.yearRange, 40, "2025-2027"),
      organizer: boundStr(evt.organizer, 200, ""),
      website: boundStr(evt.website, 500, "https://example.org"),
      speakersUrl: boundStr(evt.speakersUrl, 500, ""),
      sponsorsUrl: boundStr(evt.sponsorsUrl, 500, ""),
      brandFit: normalizeBrandFit(evt.brandFit),
      estimatedScale: boundStr(evt.estimatedScale, 200, ""),
      source: boundStr(evt.source, 160, ""),
      lastSpeakerCrawlAt: boundStr(evt.lastSpeakerCrawlAt, 64, ""),
      lastSpeakerCrawlStatus: boundStr(evt.lastSpeakerCrawlStatus, 160, ""),
      discoveredAt: boundStr(evt.discoveredAt, 64, ""),
      lastVerifiedAt: boundStr(evt.lastVerifiedAt, 64, ""),
    },
  };
}

function buildSponsorPayload(uid: string, sp: CloudSponsorRecord) {
  const sponsorId = sanitizeFirestoreId(sp.id, "sp");
  const eventId = sanitizeFirestoreId(sp.eventId, "evt");
  return {
    docId: sponsorId,
    fields: {
      ownerId: uid,
      sponsorId,
      eventId,
      eventName: boundStr(sp.eventName, 240, "Event"),
      eventWebsite: boundStr(sp.eventWebsite, 500, ""),
      companyName: boundStr(sp.companyName, 200, "Sponsor"),
      companyWebsite: boundStr(sp.companyWebsite, 500, "https://example.org"),
      role: boundStr(sp.role, 160, ""),
      country: boundStr(sp.country, 60, "India"),
      category: boundStr(sp.category, 80, "Enterprise Technology"),
      relevanceTier: boundStr(sp.relevanceTier, 60, ""),
      relevanceReason: boundStr(sp.relevanceReason, 400, ""),
      isTechSolutionVendor: Boolean(sp.isTechSolutionVendor),
      isPaidSponsor: Boolean(sp.isPaidSponsor),
      vendorClassification: boundStr(sp.vendorClassification, 120, ""),
      source: boundStr(sp.source, 160, ""),
      sourceUrl: boundStr(sp.sourceUrl, 500, ""),
      verificationMethod: boundStr(sp.verificationMethod, 80, ""),
      discoveredAt: boundStr(sp.discoveredAt, 64, ""),
    },
  };
}

function buildSpeakerPayload(uid: string, spk: CloudSpeakerRecord) {
  const speakerId = sanitizeFirestoreId(spk.id, "spk");
  const eventId = sanitizeFirestoreId(spk.eventId, "evt");
  return {
    docId: speakerId,
    fields: {
      ownerId: uid,
      speakerId,
      eventId,
      eventName: boundStr(spk.eventName, 240, "Event"),
      eventWebsite: boundStr(spk.eventWebsite, 500, ""),
      eventDates: boundStr(spk.eventDates, 160, ""),
      speakerName: boundStr(spk.speakerName, 160, "Speaker"),
      jobTitle: boundStr(spk.jobTitle, 200, ""),
      company: boundStr(spk.company, 200, "Organization"),
      companyWebsite: boundStr(spk.companyWebsite, 500, ""),
      linkedinOrProfileUrl: boundStr(spk.linkedinOrProfileUrl, 500, ""),
      sessionTopic: boundStr(spk.sessionTopic, 300, ""),
      speakerRole: boundStr(spk.speakerRole, 120, ""),
      country: boundStr(spk.country, 60, "India"),
      category: boundStr(spk.category, 80, "Enterprise Technology"),
      seniorityTier: boundStr(spk.seniorityTier, 60, ""),
      source: boundStr(spk.source, 160, ""),
      sourceUrl: boundStr(spk.sourceUrl, 500, ""),
      verificationMethod: boundStr(spk.verificationMethod, 80, ""),
      discoveredAt: boundStr(spk.discoveredAt, 64, ""),
    },
  };
}

function buildNewsProspectPayload(uid: string, np: CloudNewsProspectRecord) {
  const prospectId = sanitizeFirestoreId(np.id, "nwp");
  const safeArticles = (Array.isArray(np.articles) ? np.articles : [])
    .slice(0, 25)
    .map((a) => ({
      id: boundStr(a.id, 120, "art"),
      title: boundStr(a.title, 320, "Article"),
      url: boundStr(a.url, 600, "https://news.google.com"),
      publisher: boundStr(a.publisher, 120, "Verified News"),
      publisherUrl: boundStr(a.publisherUrl, 400, ""),
      publishedAt: boundStr(a.publishedAt, 64, new Date().toISOString()),
      signalType: boundStr(a.signalType, 60, "Enterprise News"),
      fundingAmount: boundStr(a.fundingAmount, 80, ""),
      summary: boundStr(a.summary, 320, ""),
      verifiedSource: boundStr(a.verifiedSource, 80, "Google News RSS Verified"),
    }));
  return {
    docId: prospectId,
    fields: {
      ownerId: uid,
      prospectId,
      companyName: boundStr(np.companyName, 200, "Vendor"),
      companyWebsite: boundStr(np.companyWebsite, 500, ""),
      canonicalKey: boundStr(np.canonicalKey || prospectId, 160, prospectId),
      category: boundStr(np.category, 80, "Enterprise Technology"),
      country: boundStr(np.country, 60, "India"),
      isStartupFunding: Boolean(np.isStartupFunding),
      latestFundingAmount: boundStr(np.latestFundingAmount, 120, ""),
      latestSignalType: boundStr(np.latestSignalType, 60, "Enterprise News"),
      latestArticleDate: boundStr(np.latestArticleDate, 64, ""),
      articles: safeArticles,
    },
  };
}

function buildSolutionProviderPayload(
  uid: string,
  sp: CloudSolutionProviderRecord
) {
  const providerId = sanitizeFirestoreId(sp.id, "spv");
  const safeCategories = (
    Array.isArray(sp.categoriesList) ? sp.categoriesList : []
  )
    .map((c) => boundStr(c, 80))
    .filter(Boolean)
    .slice(0, 10);
  const safeMarkets = (Array.isArray(sp.marketsList) ? sp.marketsList : [])
    .map((m) => boundStr(m, 60))
    .filter(Boolean)
    .slice(0, 12);
  const safeSources = (Array.isArray(sp.sources) ? sp.sources : [])
    .map((s) => boundStr(s, 40))
    .filter(Boolean)
    .slice(0, 5);
  const safeEvents = (
    Array.isArray(sp.eventsParticipated) ? sp.eventsParticipated : []
  )
    .slice(0, 25)
    .map((e) => ({
      eventId: boundStr(e.eventId, 128, "evt"),
      eventName: boundStr(e.eventName, 240, "Event"),
      eventWebsite: boundStr(e.eventWebsite, 500, ""),
      country: boundStr(e.country, 60, "India"),
      category: boundStr(e.category, 80, "Enterprise Technology"),
      role: boundStr(e.role, 160, "Sponsor"),
      sourceUrl: boundStr(e.sourceUrl, 500, ""),
    }));
  const safeArticles = (Array.isArray(sp.newsArticles) ? sp.newsArticles : [])
    .slice(0, 25)
    .map((a) => ({
      id: boundStr(a.id, 120, "art"),
      title: boundStr(a.title, 320, "Article"),
      url: boundStr(a.url, 600, "https://news.google.com"),
      publisher: boundStr(a.publisher, 120, "Verified News"),
      publishedAt: boundStr(a.publishedAt, 64, new Date().toISOString()),
      signalType: boundStr(a.signalType, 60, "Enterprise News"),
      fundingAmount: boundStr(a.fundingAmount, 80, ""),
    }));
  const safeSourceUrls = (Array.isArray(sp.sourceUrls) ? sp.sourceUrls : [])
    .map((u) => boundStr(u, 600))
    .filter(Boolean)
    .slice(0, 15);
  const primaryCategory = boundStr(
    sp.primaryCategory,
    80,
    "Enterprise Technology"
  );
  const primaryMarket = boundStr(sp.primaryMarket, 60, "India");
  const recommendedBrand =
    sp.recommendedBrand === "GTN" ||
    sp.recommendedBrand === "CTE" ||
    sp.recommendedBrand === "GTN & CTE"
      ? sp.recommendedBrand
      : "CTE";
  const budgetFitTier =
    sp.budgetFitTier === "Enterprise / High Budget" ||
    sp.budgetFitTier === "Growth / Funded" ||
    sp.budgetFitTier === "Mid-Market Qualified"
      ? sp.budgetFitTier
      : "Mid-Market Qualified";

  return {
    docId: providerId,
    fields: {
      ownerId: uid,
      providerId,
      companyName: boundStr(sp.companyName, 200, "Vendor"),
      companyWebsite: boundStr(sp.companyWebsite, 500, ""),
      canonicalKey: boundStr(sp.canonicalKey || providerId, 160, providerId),
      primaryCategory,
      categoriesList:
        safeCategories.length > 0 ? safeCategories : [primaryCategory],
      primaryMarket,
      marketsList: safeMarkets.length > 0 ? safeMarkets : [primaryMarket],
      sources: safeSources.length > 0 ? safeSources : ["Web Discovery"],
      isTechSolutionVendor: Boolean(sp.isTechSolutionVendor),
      isPaidSponsor: Boolean(sp.isPaidSponsor),
      vendorClassification: boundStr(
        sp.vendorClassification,
        120,
        "B2B Tech Solution Provider"
      ),
      budgetFitTier,
      estimatedScale: boundStr(
        sp.estimatedScale,
        160,
        "Verified Active Vendor"
      ),
      qualificationReason: boundStr(sp.qualificationReason, 400, ""),
      recommendedBrand,
      recommendedFormat: boundStr(sp.recommendedFormat, 80, "Round Table"),
      fundingAmount: boundStr(sp.fundingAmount, 120, ""),
      isStartupFunding: Boolean(sp.isStartupFunding),
      eventsParticipated: safeEvents,
      newsArticles: safeArticles,
      sourceUrls: safeSourceUrls,
      latestActivityDate: boundStr(sp.latestActivityDate, 64, ""),
      firstSeenAt: boundStr(sp.firstSeenAt, 64, ""),
      lastUpdatedAt: boundStr(sp.lastUpdatedAt, 64, ""),
      lastVerifiedAt: boundStr(sp.lastVerifiedAt, 64, ""),
    },
  };
}

const VALID_DELETED_EVENT_REASONS = new Set([
  "Irrelevant",
  "Fake / Outdated",
  "Duplicate",
  "Manual Blacklist",
  "Deleted",
]);

function normalizeDeletedReason(raw: unknown): string {
  const val = String(raw || "").trim();
  return VALID_DELETED_EVENT_REASONS.has(val) ? val : "Deleted";
}

function buildDeletedEventPayload(uid: string, del: CloudDeletedEventRecord) {
  const deletedEventId = sanitizeFirestoreId(del.id, "del");
  return {
    docId: deletedEventId,
    fields: {
      ownerId: uid,
      deletedEventId,
      name: boundStr(del.name, 240, "Deleted Event"),
      canonicalKey: boundStr(del.canonicalKey, 200, deletedEventId),
      baseNameKey: boundStr(del.baseNameKey, 200, ""),
      country: boundStr(del.country, 60, "India"),
      category: boundStr(del.category, 80, "Enterprise Technology"),
      format: boundStr(del.format, 40, ""),
      dates: boundStr(del.dates, 160, ""),
      organizer: boundStr(del.organizer, 200, ""),
      website: boundStr(del.website, 500, ""),
      reason: normalizeDeletedReason(del.reason),
      blacklisted: Boolean(del.blacklisted),
      deletedAt: boundStr(del.deletedAt, 64, new Date().toISOString()),
      source: boundStr(del.source, 160, ""),
    },
  };
}

function hashObject(obj: Record<string, unknown>): string {
  const keys = Object.keys(obj).sort();
  return keys
    .map((k) => {
      const val = obj[k];
      if (Array.isArray(val) || (val && typeof val === "object")) {
        return `${k}=${JSON.stringify(val)}`;
      }
      return `${k}=${String(val ?? "")}`;
    })
    .join("|");
}

async function ensureMasterGateProfile(
  user: User,
  counts?: { events: number; sponsors: number; speakers: number }
): Promise<void> {
  const uid = user.uid;
  const cache = ensureCache(uid);
  const profilePath = `users/${uid}`;
  const profileRef = doc(db, "users", uid);
  const displayName = boundStr(
    user.displayName || "NexusOps Workspace",
    120,
    "NexusOps Workspace"
  );

  if (!cache.profileExists) {
    let existsNow = false;
    try {
      const snap = await getDoc(profileRef);
      existsNow = snap.exists();
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, profilePath);
    }

    if (!existsNow) {
      try {
        await setDoc(profileRef, {
          ownerId: uid,
          displayName,
          eventsSyncedCount: counts?.events ?? 0,
          sponsorsSyncedCount: counts?.sponsors ?? 0,
          speakersSyncedCount: counts?.speakers ?? 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, profilePath);
      }
      cache.profileExists = true;
      return;
    }
    cache.profileExists = true;
  }

  if (counts) {
    try {
      await updateDoc(profileRef, {
        displayName,
        eventsSyncedCount: Math.min(50000, Math.max(0, counts.events)),
        sponsorsSyncedCount: Math.min(250000, Math.max(0, counts.sponsors)),
        speakersSyncedCount: Math.min(250000, Math.max(0, counts.speakers)),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, profilePath);
    }
  }
}

const BHI_SYNTHETIC_PURGE_KEY_PREFIX = "nexusops_purged_synthetic_bhi_v1_";

function isSyntheticBlackHatIndiaEvent(name: string, eventId: string): boolean {
  return (
    /black\s*hat.*india/i.test(name) ||
    /black[-_ ]?hat.*india/i.test(eventId)
  );
}

function isSyntheticBlackHatChild(
  eventName: string,
  eventId: string,
  verificationMethod: string,
  source: string
): boolean {
  if (isSyntheticBlackHatIndiaEvent(eventName, eventId)) return true;
  const isAnyBlackHat = /black\s*hat/i.test(eventName) || /black[-_ ]?hat/i.test(eventId);
  const isUnverifiedGrounded =
    /google search grounded/i.test(verificationMethod) ||
    /google search grounded/i.test(source);
  return isAnyBlackHat && isUnverifiedGrounded;
}

/**
 * Deletes synthetic Black Hat India records (and any unverified Google Search Grounded Black Hat records)
 * permanently from the signed-in user's Cloud Firestore Vault.
 */
export async function purgeSyntheticBlackHatIndiaFromCloud(
  user: User
): Promise<{
  deletedEvents: number;
  deletedSponsors: number;
  deletedSpeakers: number;
}> {
  if (!user.emailVerified) {
    return { deletedEvents: 0, deletedSponsors: 0, deletedSpeakers: 0 };
  }
  const uid = user.uid;
  const cache = ensureCache(uid);
  const CHUNK_SIZE = 320;

  const sponsorIdsToDelete: string[] = [];
  const speakerIdsToDelete: string[] = [];
  const eventIdsToDelete: string[] = [];

  try {
    const spSnap = await getDocs(
      query(
        collection(db, "users", uid, "sponsors"),
        where("ownerId", "==", uid)
      )
    );
    spSnap.forEach((docSnap) => {
      const d = docSnap.data();
      if (
        isSyntheticBlackHatChild(
          String(d.eventName || ""),
          String(d.eventId || ""),
          String(d.verificationMethod || ""),
          String(d.source || "")
        )
      ) {
        sponsorIdsToDelete.push(docSnap.id);
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `users/${uid}/sponsors`);
  }

  try {
    const spkSnap = await getDocs(
      query(
        collection(db, "users", uid, "speakers"),
        where("ownerId", "==", uid)
      )
    );
    spkSnap.forEach((docSnap) => {
      const d = docSnap.data();
      if (
        isSyntheticBlackHatChild(
          String(d.eventName || ""),
          String(d.eventId || ""),
          String(d.verificationMethod || ""),
          String(d.source || "")
        )
      ) {
        speakerIdsToDelete.push(docSnap.id);
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `users/${uid}/speakers`);
  }

  try {
    const evSnap = await getDocs(
      query(
        collection(db, "users", uid, "events"),
        where("ownerId", "==", uid)
      )
    );
    evSnap.forEach((docSnap) => {
      const d = docSnap.data();
      if (
        isSyntheticBlackHatIndiaEvent(
          String(d.name || ""),
          String(d.eventId || docSnap.id)
        )
      ) {
        eventIdsToDelete.push(docSnap.id);
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `users/${uid}/events`);
  }

  // Delete children first, then parent events
  for (let i = 0; i < sponsorIdsToDelete.length; i += CHUNK_SIZE) {
    const slice = sponsorIdsToDelete.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const id of slice) {
      batch.delete(doc(db, "users", uid, "sponsors", id));
    }
    try {
      await batch.commit();
      for (const id of slice) cache.sponsorHashes.delete(id);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/sponsors`);
    }
  }

  for (let i = 0; i < speakerIdsToDelete.length; i += CHUNK_SIZE) {
    const slice = speakerIdsToDelete.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const id of slice) {
      batch.delete(doc(db, "users", uid, "speakers", id));
    }
    try {
      await batch.commit();
      for (const id of slice) cache.speakerHashes.delete(id);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/speakers`);
    }
  }

  for (let i = 0; i < eventIdsToDelete.length; i += CHUNK_SIZE) {
    const slice = eventIdsToDelete.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const id of slice) {
      batch.delete(doc(db, "users", uid, "events", id));
    }
    try {
      await batch.commit();
      for (const id of slice) cache.eventHashes.delete(id);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/events`);
    }
  }

  return {
    deletedEvents: eventIdsToDelete.length,
    deletedSponsors: sponsorIdsToDelete.length,
    deletedSpeakers: speakerIdsToDelete.length,
  };
}

/**
 * Step 1 on Sign-In / Boot:
 * Runs one-time cleanup of synthetic Black Hat India cloud records, then reads ALL verified
 * persisted events, sponsors, and speakers from Cloud Firestore and restores them additively.
 */
export async function hydrateAndSyncWithCloud(
  user: User
): Promise<{
  status: CloudSyncStatus;
  restoredCount: number;
  purgedCount: number;
}> {
  if (!user.emailVerified) {
    throw new Error(
      "Your Google account email must be verified to use persistent Cloud Vault storage."
    );
  }

  const uid = user.uid;
  const cache = ensureCache(uid);

  await ensureMasterGateProfile(user);

  // One-time requested cleanup of synthetic Black Hat India data stored in Firebase
  let purgeNotice: string | null = null;
  let purgedCount = 0;
  try {
    const purgeFlagKey = `${BHI_SYNTHETIC_PURGE_KEY_PREFIX}${uid}`;
    if (!localStorage.getItem(purgeFlagKey)) {
      const purged = await purgeSyntheticBlackHatIndiaFromCloud(user);
      localStorage.setItem(purgeFlagKey, new Date().toISOString());
      purgedCount =
        purged.deletedEvents + purged.deletedSponsors + purged.deletedSpeakers;
      if (purgedCount > 0) {
        purgeNotice = `Deleted synthetic Black Hat India data from Firebase (${purged.deletedEvents} event, ${purged.deletedSponsors} sponsor(s), ${purged.deletedSpeakers} speaker(s))`;
      }
    }
  } catch {
    // non-fatal; continue hydrating valid records
  }

  const eventsPath = `users/${uid}/events`;
  const sponsorsPath = `users/${uid}/sponsors`;
  const speakersPath = `users/${uid}/speakers`;

  const cloudEvents: CloudEventRecord[] = [];
  const cloudSponsors: CloudSponsorRecord[] = [];
  const cloudSpeakers: CloudSpeakerRecord[] = [];

  // 1. Read persisted Events (strictly filtered by ownerId == uid to match Pillar 8 allow list)
  try {
    const eventsQuery = query(
      collection(db, "users", uid, "events"),
      where("ownerId", "==", uid)
    );
    const snap = await getDocs(eventsQuery);
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const rec: CloudEventRecord = {
        id: String(d.eventId || docSnap.id),
        name: String(d.name || ""),
        category: String(d.category || "Enterprise Technology"),
        format: String(d.format || "Conference"),
        country: String(d.country || "India"),
        city: String(d.city || ""),
        dates: String(d.dates || ""),
        yearRange: String(d.yearRange || "2025–2027"),
        organizer: String(d.organizer || ""),
        website: String(d.website || ""),
        ...(d.speakersUrl ? { speakersUrl: String(d.speakersUrl) } : {}),
        ...(d.sponsorsUrl ? { sponsorsUrl: String(d.sponsorsUrl) } : {}),
        brandFit: normalizeBrandFit(d.brandFit),
        estimatedScale: String(d.estimatedScale || ""),
        source: String(d.source || "Cloud Vault"),
        ...(d.lastSpeakerCrawlAt
          ? { lastSpeakerCrawlAt: String(d.lastSpeakerCrawlAt) }
          : {}),
        ...(d.lastSpeakerCrawlStatus
          ? { lastSpeakerCrawlStatus: String(d.lastSpeakerCrawlStatus) }
          : {}),
        discoveredAt: String(d.discoveredAt || ""),
        lastVerifiedAt: String(d.lastVerifiedAt || ""),
      };
      cloudEvents.push(rec);
      const { docId, fields } = buildEventPayload(uid, rec);
      cache.eventHashes.set(docId, hashObject(fields));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, eventsPath);
  }

  // 2. Read persisted Sponsors
  try {
    const sponsorsQuery = query(
      collection(db, "users", uid, "sponsors"),
      where("ownerId", "==", uid)
    );
    const snap = await getDocs(sponsorsQuery);
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const rec: CloudSponsorRecord = {
        id: String(d.sponsorId || docSnap.id),
        eventId: String(d.eventId || ""),
        eventName: String(d.eventName || ""),
        eventWebsite: String(d.eventWebsite || ""),
        companyName: String(d.companyName || ""),
        companyWebsite: String(d.companyWebsite || ""),
        role: String(d.role || ""),
        country: String(d.country || "India"),
        category: String(d.category || "Enterprise Technology"),
        relevanceTier: String(d.relevanceTier || ""),
        relevanceReason: String(d.relevanceReason || ""),
        isTechSolutionVendor: Boolean(d.isTechSolutionVendor),
        isPaidSponsor: Boolean(d.isPaidSponsor),
        vendorClassification: String(d.vendorClassification || ""),
        source: String(d.source || "Cloud Vault"),
        ...(d.sourceUrl ? { sourceUrl: String(d.sourceUrl) } : {}),
        ...(d.verificationMethod
          ? { verificationMethod: String(d.verificationMethod) }
          : {}),
        discoveredAt: String(d.discoveredAt || ""),
      };
      cloudSponsors.push(rec);
      const { docId, fields } = buildSponsorPayload(uid, rec);
      cache.sponsorHashes.set(docId, hashObject(fields));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, sponsorsPath);
  }

  // 3. Read persisted Speakers
  try {
    const speakersQuery = query(
      collection(db, "users", uid, "speakers"),
      where("ownerId", "==", uid)
    );
    const snap = await getDocs(speakersQuery);
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const rec: CloudSpeakerRecord = {
        id: String(d.speakerId || docSnap.id),
        eventId: String(d.eventId || ""),
        eventName: String(d.eventName || ""),
        eventWebsite: String(d.eventWebsite || ""),
        eventDates: String(d.eventDates || ""),
        speakerName: String(d.speakerName || ""),
        jobTitle: String(d.jobTitle || ""),
        company: String(d.company || ""),
        companyWebsite: String(d.companyWebsite || ""),
        linkedinOrProfileUrl: String(d.linkedinOrProfileUrl || ""),
        sessionTopic: String(d.sessionTopic || ""),
        speakerRole: String(d.speakerRole || ""),
        country: String(d.country || "India"),
        category: String(d.category || "Enterprise Technology"),
        seniorityTier: String(d.seniorityTier || ""),
        source: String(d.source || "Cloud Vault"),
        ...(d.sourceUrl ? { sourceUrl: String(d.sourceUrl) } : {}),
        ...(d.verificationMethod
          ? { verificationMethod: String(d.verificationMethod) }
          : {}),
        discoveredAt: String(d.discoveredAt || ""),
      };
      cloudSpeakers.push(rec);
      const { docId, fields } = buildSpeakerPayload(uid, rec);
      cache.speakerHashes.set(docId, hashObject(fields));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, speakersPath);
  }

  // 3b. Read persisted News & PR Sponsor Prospects
  const newsProspectsPath = `users/${uid}/newsProspects`;
  const cloudNewsProspects: CloudNewsProspectRecord[] = [];
  try {
    const newsQuery = query(
      collection(db, "users", uid, "newsProspects"),
      where("ownerId", "==", uid)
    );
    const snap = await getDocs(newsQuery);
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const rawArticles = Array.isArray(d.articles) ? d.articles : [];
      if (rawArticles.length === 0) return;
      const rec: CloudNewsProspectRecord = {
        id: String(d.prospectId || docSnap.id),
        companyName: String(d.companyName || ""),
        ...(d.companyWebsite ? { companyWebsite: String(d.companyWebsite) } : {}),
        canonicalKey: String(d.canonicalKey || docSnap.id),
        category: String(d.category || "Enterprise Technology"),
        country: String(d.country || "India"),
        isStartupFunding: Boolean(d.isStartupFunding),
        ...(d.latestFundingAmount
          ? { latestFundingAmount: String(d.latestFundingAmount) }
          : {}),
        latestSignalType: String(d.latestSignalType || "Enterprise News"),
        latestArticleDate: String(d.latestArticleDate || ""),
        articles: rawArticles.map((a: Record<string, unknown>) => ({
          id: String(a.id || ""),
          title: String(a.title || ""),
          url: String(a.url || ""),
          publisher: String(a.publisher || "Verified News"),
          ...(a.publisherUrl ? { publisherUrl: String(a.publisherUrl) } : {}),
          publishedAt: String(a.publishedAt || ""),
          signalType: String(a.signalType || "Enterprise News"),
          ...(a.fundingAmount ? { fundingAmount: String(a.fundingAmount) } : {}),
          summary: String(a.summary || ""),
          verifiedSource: String(a.verifiedSource || "Google News RSS Verified"),
        })),
      };
      cloudNewsProspects.push(rec);
      const { docId, fields } = buildNewsProspectPayload(uid, rec);
      cache.newsProspectHashes.set(docId, hashObject(fields));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, newsProspectsPath);
  }

  // 3c. Read persisted All Solution Providers
  const solutionProvidersPath = `users/${uid}/solutionProviders`;
  const cloudSolutionProviders: CloudSolutionProviderRecord[] = [];
  try {
    const spvQuery = query(
      collection(db, "users", uid, "solutionProviders"),
      where("ownerId", "==", uid)
    );
    const snap = await getDocs(spvQuery);
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const rec: CloudSolutionProviderRecord = {
        id: String(d.providerId || docSnap.id),
        companyName: String(d.companyName || ""),
        ...(d.companyWebsite ? { companyWebsite: String(d.companyWebsite) } : {}),
        canonicalKey: String(d.canonicalKey || docSnap.id),
        primaryCategory: String(d.primaryCategory || "Enterprise Technology"),
        categoriesList: Array.isArray(d.categoriesList)
          ? d.categoriesList.map(String)
          : [String(d.primaryCategory || "Enterprise Technology")],
        primaryMarket: String(d.primaryMarket || "India"),
        marketsList: Array.isArray(d.marketsList)
          ? d.marketsList.map(String)
          : [String(d.primaryMarket || "India")],
        sources: Array.isArray(d.sources)
          ? d.sources.map(String)
          : ["Web Discovery"],
        isTechSolutionVendor: Boolean(d.isTechSolutionVendor),
        isPaidSponsor: Boolean(d.isPaidSponsor),
        vendorClassification: String(
          d.vendorClassification || "B2B Tech Solution Provider"
        ),
        budgetFitTier: String(d.budgetFitTier || "Mid-Market Qualified"),
        estimatedScale: String(d.estimatedScale || "Verified Active Vendor"),
        qualificationReason: String(d.qualificationReason || ""),
        recommendedBrand: String(d.recommendedBrand || "CTE"),
        recommendedFormat: String(d.recommendedFormat || "Round Table"),
        ...(d.fundingAmount ? { fundingAmount: String(d.fundingAmount) } : {}),
        isStartupFunding: Boolean(d.isStartupFunding),
        eventsParticipated: Array.isArray(d.eventsParticipated)
          ? d.eventsParticipated.map((e: Record<string, unknown>) => ({
              eventId: String(e.eventId || ""),
              eventName: String(e.eventName || ""),
              eventWebsite: String(e.eventWebsite || ""),
              country: String(e.country || "India"),
              category: String(e.category || "Enterprise Technology"),
              role: String(e.role || "Sponsor"),
              ...(e.sourceUrl ? { sourceUrl: String(e.sourceUrl) } : {}),
            }))
          : [],
        newsArticles: Array.isArray(d.newsArticles)
          ? d.newsArticles.map((a: Record<string, unknown>) => ({
              id: String(a.id || ""),
              title: String(a.title || ""),
              url: String(a.url || ""),
              publisher: String(a.publisher || "Verified News"),
              publishedAt: String(a.publishedAt || ""),
              signalType: String(a.signalType || "Enterprise News"),
              ...(a.fundingAmount
                ? { fundingAmount: String(a.fundingAmount) }
                : {}),
            }))
          : [],
        sourceUrls: Array.isArray(d.sourceUrls) ? d.sourceUrls.map(String) : [],
        latestActivityDate: String(d.latestActivityDate || ""),
        firstSeenAt: String(d.firstSeenAt || ""),
        lastUpdatedAt: String(d.lastUpdatedAt || ""),
        lastVerifiedAt: String(d.lastVerifiedAt || ""),
      };
      cloudSolutionProviders.push(rec);
      const { docId, fields } = buildSolutionProviderPayload(uid, rec);
      cache.solutionProviderHashes.set(docId, hashObject(fields));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, solutionProvidersPath);
  }

  // 3d. Read persisted Deleted / Blacklisted Events ("Do Not Add" list)
  const deletedEventsPath = `users/${uid}/deletedEvents`;
  const cloudDeletedEvents: CloudDeletedEventRecord[] = [];
  try {
    const delQuery = query(
      collection(db, "users", uid, "deletedEvents"),
      where("ownerId", "==", uid)
    );
    const snap = await getDocs(delQuery);
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const rec: CloudDeletedEventRecord = {
        id: String(d.deletedEventId || docSnap.id),
        name: String(d.name || ""),
        canonicalKey: String(d.canonicalKey || docSnap.id),
        baseNameKey: String(d.baseNameKey || ""),
        country: String(d.country || "India"),
        category: String(d.category || "Enterprise Technology"),
        format: String(d.format || ""),
        dates: String(d.dates || ""),
        organizer: String(d.organizer || ""),
        website: String(d.website || ""),
        reason: normalizeDeletedReason(d.reason),
        blacklisted: Boolean(d.blacklisted),
        deletedAt: String(d.deletedAt || ""),
        source: String(d.source || ""),
      };
      cloudDeletedEvents.push(rec);
      const { docId, fields } = buildDeletedEventPayload(uid, rec);
      cache.deletedEventHashes.set(docId, hashObject(fields));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, deletedEventsPath);
  }

  // 4. Additively restore all cloud records into the running Express server
  let restoredCount = 0;
  let lastRestoredSummaryParts: string[] = [];
  if (
    cloudEvents.length > 0 ||
    cloudSponsors.length > 0 ||
    cloudSpeakers.length > 0 ||
    cloudDeletedEvents.length > 0
  ) {
    const hydrateRes = await fetch("/api/events-intel/sync-hydrate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        events: cloudEvents,
        sponsors: cloudSponsors,
        speakers: cloudSpeakers,
        deletedEvents: cloudDeletedEvents,
      }),
    });
    if (hydrateRes.ok) {
      const hData = (await hydrateRes.json()) as {
        eventsRestored?: number;
        eventsUpdated?: number;
        sponsorsRestored?: number;
        speakersRestored?: number;
      };
      const evR = (hData.eventsRestored || 0) + (hData.eventsUpdated || 0);
      const spR = hData.sponsorsRestored || 0;
      const spkR = hData.speakersRestored || 0;
      restoredCount += evR + spR + spkR;
      if (evR + spR + spkR > 0) {
        lastRestoredSummaryParts.push(
          `${evR} event(s), ${spR} sponsor(s), ${spkR} speaker(s)`
        );
      }
    }
  }

  if (cloudNewsProspects.length > 0) {
    const npHydrateRes = await fetch("/api/news-prospects/sync-hydrate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companies: cloudNewsProspects,
      }),
    });
    if (npHydrateRes.ok) {
      const npData = (await npHydrateRes.json()) as {
        companiesRestored?: number;
      };
      const npR = npData.companiesRestored || 0;
      if (npR > 0) {
        restoredCount += npR;
        lastRestoredSummaryParts.push(`${npR} news/PR prospect(s)`);
      }
    }
  }

  if (cloudSolutionProviders.length > 0) {
    const spvHydrateRes = await fetch("/api/solution-providers/sync-hydrate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providers: cloudSolutionProviders,
      }),
    });
    if (spvHydrateRes.ok) {
      const spvData = (await spvHydrateRes.json()) as {
        providersRestored?: number;
      };
      const spvR = spvData.providersRestored || 0;
      if (spvR > 0) {
        restoredCount += spvR;
        lastRestoredSummaryParts.push(`${spvR} solution provider(s)`);
      }
    }
  }

  const lastRestoredSummary =
    lastRestoredSummaryParts.length > 0
      ? `Restored ${lastRestoredSummaryParts.join(", ")} from Cloud Vault`
      : null;

  // 5. Immediately push any local unsynced changes up to Firestore
  const backupStatus = await backupLocalChangesToCloud(user);
  if (purgedCount > 0) {
    await ensureMasterGateProfile(user, {
      events: cache.eventHashes.size,
      sponsors: cache.sponsorHashes.size,
      speakers: cache.speakerHashes.size,
    });
  }

  const combinedSummary = [purgeNotice, lastRestoredSummary]
    .filter(Boolean)
    .join(" · ") || null;

  return {
    status: {
      ...backupStatus,
      lastRestoredSummary: combinedSummary,
    },
    restoredCount,
    purgedCount,
  };
}

/**
 * Pushes all newly created or modified user events, sponsors, and speakers from the Express backend
 * into Cloud Firestore using chunked atomic batches (Events FIRST, then Sponsors & Speakers).
 */
export async function backupLocalChangesToCloud(
  user: User
): Promise<CloudSyncStatus> {
  if (!user.emailVerified) {
    throw new Error(
      "Your Google account email must be verified to write to Cloud Vault."
    );
  }

  const uid = user.uid;
  const cache = ensureCache(uid);
  await ensureMasterGateProfile(user);

  const exportRes = await fetch("/api/events-intel/sync-export");
  if (!exportRes.ok) {
    throw new Error("Could not read local sync delta from backend.");
  }
  const exported = (await exportRes.json()) as {
    events: CloudEventRecord[];
    sponsors: CloudSponsorRecord[];
    speakers: CloudSpeakerRecord[];
    deletedEvents?: CloudDeletedEventRecord[];
  };

  // Phase A: Commit all new or changed Events FIRST so hasParentEvent() passes for Sponsors & Speakers
  const eventWrites: Array<{
    docId: string;
    isUpdate: boolean;
    fields: ReturnType<typeof buildEventPayload>["fields"];
    hash: string;
  }> = [];

  for (const evt of exported.events || []) {
    const { docId, fields } = buildEventPayload(uid, evt);
    const hash = hashObject(fields);
    const existingHash = cache.eventHashes.get(docId);
    if (existingHash === hash) continue;
    eventWrites.push({
      docId,
      isUpdate: existingHash !== undefined,
      fields,
      hash,
    });
  }

  const CHUNK_SIZE = 320;
  for (let i = 0; i < eventWrites.length; i += CHUNK_SIZE) {
    const slice = eventWrites.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of slice) {
      const ref = doc(db, "users", uid, "events", item.docId);
      if (item.isUpdate) {
        const { ownerId: _o, eventId: _e, ...mutableFields } = item.fields;
        batch.update(ref, {
          ...mutableFields,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(ref, {
          ...item.fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    try {
      await batch.commit();
      for (const item of slice) {
        cache.eventHashes.set(item.docId, item.hash);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/events`);
    }
  }

  // Phase B: Commit all new or changed Sponsors (only when parent event exists in cloudCache)
  const sponsorWrites: Array<{
    docId: string;
    isUpdate: boolean;
    fields: ReturnType<typeof buildSponsorPayload>["fields"];
    hash: string;
  }> = [];

  for (const sp of exported.sponsors || []) {
    const { docId, fields } = buildSponsorPayload(uid, sp);
    if (!cache.eventHashes.has(fields.eventId)) continue;
    const hash = hashObject(fields);
    const existingHash = cache.sponsorHashes.get(docId);
    if (existingHash === hash) continue;
    sponsorWrites.push({
      docId,
      isUpdate: existingHash !== undefined,
      fields,
      hash,
    });
  }

  for (let i = 0; i < sponsorWrites.length; i += CHUNK_SIZE) {
    const slice = sponsorWrites.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of slice) {
      const ref = doc(db, "users", uid, "sponsors", item.docId);
      if (item.isUpdate) {
        const {
          ownerId: _o,
          sponsorId: _s,
          eventId: _e,
          ...mutableFields
        } = item.fields;
        batch.update(ref, {
          ...mutableFields,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(ref, {
          ...item.fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    try {
      await batch.commit();
      for (const item of slice) {
        cache.sponsorHashes.set(item.docId, item.hash);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/sponsors`);
    }
  }

  // Phase C: Commit all new or changed Speakers (only when parent event exists in cloudCache)
  const speakerWrites: Array<{
    docId: string;
    isUpdate: boolean;
    fields: ReturnType<typeof buildSpeakerPayload>["fields"];
    hash: string;
  }> = [];

  for (const spk of exported.speakers || []) {
    const { docId, fields } = buildSpeakerPayload(uid, spk);
    if (!cache.eventHashes.has(fields.eventId)) continue;
    const hash = hashObject(fields);
    const existingHash = cache.speakerHashes.get(docId);
    if (existingHash === hash) continue;
    speakerWrites.push({
      docId,
      isUpdate: existingHash !== undefined,
      fields,
      hash,
    });
  }

  for (let i = 0; i < speakerWrites.length; i += CHUNK_SIZE) {
    const slice = speakerWrites.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of slice) {
      const ref = doc(db, "users", uid, "speakers", item.docId);
      if (item.isUpdate) {
        const {
          ownerId: _o,
          speakerId: _s,
          eventId: _e,
          ...mutableFields
        } = item.fields;
        batch.update(ref, {
          ...mutableFields,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(ref, {
          ...item.fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    try {
      await batch.commit();
      for (const item of slice) {
        cache.speakerHashes.set(item.docId, item.hash);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/speakers`);
    }
  }

  // Phase D: Commit all new or changed News & PR Sponsor Prospects
  try {
    const npExportRes = await fetch("/api/news-prospects/sync-export");
    if (npExportRes.ok) {
      const npExported = (await npExportRes.json()) as {
        companies?: CloudNewsProspectRecord[];
      };
      const npWrites: Array<{
        docId: string;
        isUpdate: boolean;
        fields: ReturnType<typeof buildNewsProspectPayload>["fields"];
        hash: string;
      }> = [];
      for (const np of npExported.companies || []) {
        if (!Array.isArray(np.articles) || np.articles.length === 0) continue;
        const { docId, fields } = buildNewsProspectPayload(uid, np);
        if (fields.articles.length === 0) continue;
        const hash = hashObject(fields);
        const existingHash = cache.newsProspectHashes.get(docId);
        if (existingHash === hash) continue;
        npWrites.push({
          docId,
          isUpdate: existingHash !== undefined,
          fields,
          hash,
        });
      }
      for (let i = 0; i < npWrites.length; i += CHUNK_SIZE) {
        const slice = npWrites.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const item of slice) {
          const ref = doc(db, "users", uid, "newsProspects", item.docId);
          if (item.isUpdate) {
            const {
              ownerId: _o,
              prospectId: _p,
              ...mutableFields
            } = item.fields;
            batch.update(ref, {
              ...mutableFields,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(ref, {
              ...item.fields,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
        try {
          await batch.commit();
          for (const item of slice) {
            cache.newsProspectHashes.set(item.docId, item.hash);
          }
        } catch (error) {
          handleFirestoreError(
            error,
            OperationType.WRITE,
            `users/${uid}/newsProspects`
          );
        }
      }
    }
  } catch (err) {
    // Surface Firestore errors while keeping non-fatal fetch errors contained
    if (err instanceof Error && /permission|quota|firestore/i.test(err.message)) {
      throw err;
    }
  }

  // Phase E: Commit all new or changed All Solution Providers
  try {
    const spvExportRes = await fetch("/api/solution-providers/sync-export");
    if (spvExportRes.ok) {
      const spvExported = (await spvExportRes.json()) as {
        providers?: CloudSolutionProviderRecord[];
      };
      const spvWrites: Array<{
        docId: string;
        isUpdate: boolean;
        fields: ReturnType<typeof buildSolutionProviderPayload>["fields"];
        hash: string;
      }> = [];
      for (const spv of spvExported.providers || []) {
        const { docId, fields } = buildSolutionProviderPayload(uid, spv);
        const hash = hashObject(fields);
        const existingHash = cache.solutionProviderHashes.get(docId);
        if (existingHash === hash) continue;
        spvWrites.push({
          docId,
          isUpdate: existingHash !== undefined,
          fields,
          hash,
        });
      }
      for (let i = 0; i < spvWrites.length; i += CHUNK_SIZE) {
        const slice = spvWrites.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const item of slice) {
          const ref = doc(db, "users", uid, "solutionProviders", item.docId);
          if (item.isUpdate) {
            const {
              ownerId: _o,
              providerId: _p,
              ...mutableFields
            } = item.fields;
            batch.update(ref, {
              ...mutableFields,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(ref, {
              ...item.fields,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
        try {
          await batch.commit();
          for (const item of slice) {
            cache.solutionProviderHashes.set(item.docId, item.hash);
          }
        } catch (error) {
          handleFirestoreError(
            error,
            OperationType.WRITE,
            `users/${uid}/solutionProviders`
          );
        }
      }
    }
  } catch (err) {
    if (err instanceof Error && /permission|quota|firestore/i.test(err.message)) {
      throw err;
    }
  }

  // Phase F: Commit all new or changed Deleted / Blacklisted Events
  const deletedWrites: Array<{
    docId: string;
    isUpdate: boolean;
    fields: ReturnType<typeof buildDeletedEventPayload>["fields"];
    hash: string;
  }> = [];

  for (const del of exported.deletedEvents || []) {
    const { docId, fields } = buildDeletedEventPayload(uid, del);
    const hash = hashObject(fields);
    const existingHash = cache.deletedEventHashes.get(docId);
    if (existingHash === hash) continue;
    deletedWrites.push({
      docId,
      isUpdate: existingHash !== undefined,
      fields,
      hash,
    });
  }

  for (let i = 0; i < deletedWrites.length; i += CHUNK_SIZE) {
    const slice = deletedWrites.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of slice) {
      const ref = doc(db, "users", uid, "deletedEvents", item.docId);
      if (item.isUpdate) {
        const {
          ownerId: _o,
          deletedEventId: _d,
          ...mutableFields
        } = item.fields;
        batch.update(ref, {
          ...mutableFields,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(ref, {
          ...item.fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    try {
      await batch.commit();
      for (const item of slice) {
        cache.deletedEventHashes.set(item.docId, item.hash);
      }
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `users/${uid}/deletedEvents`
      );
    }
  }

  const totalWrites =
    eventWrites.length + sponsorWrites.length + speakerWrites.length;

  if (totalWrites > 0) {
    await ensureMasterGateProfile(user, {
      events: cache.eventHashes.size,
      sponsors: cache.sponsorHashes.size,
      speakers: cache.speakerHashes.size,
    });
  }

  return {
    eventsBackedUp: cache.eventHashes.size,
    sponsorsBackedUp: cache.sponsorHashes.size,
    speakersBackedUp: cache.speakerHashes.size,
    newsProspectsBackedUp: cache.newsProspectHashes.size,
    solutionProvidersBackedUp: cache.solutionProviderHashes.size,
    deletedEventsBackedUp: cache.deletedEventHashes.size,
    lastSyncedAt: new Date().toISOString(),
    lastRestoredSummary: null,
  };
}

/**
 * Permanently deletes an event and its child sponsors & speakers from Cloud Firestore Vault.
 */
export async function deleteEventFromCloud(
  user: User,
  eventId: string,
  deletedSponsorIds: string[],
  deletedSpeakerIds: string[]
): Promise<CloudSyncStatus> {
  const uid = user.uid;
  const cache = ensureCache(uid);
  const CHUNK_SIZE = 320;

  for (let i = 0; i < deletedSponsorIds.length; i += CHUNK_SIZE) {
    const slice = deletedSponsorIds.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rawId of slice) {
      const docId = sanitizeFirestoreId(rawId, "sp");
      batch.delete(doc(db, "users", uid, "sponsors", docId));
    }
    try {
      await batch.commit();
      for (const rawId of slice) {
        cache.sponsorHashes.delete(sanitizeFirestoreId(rawId, "sp"));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/sponsors`);
    }
  }

  for (let i = 0; i < deletedSpeakerIds.length; i += CHUNK_SIZE) {
    const slice = deletedSpeakerIds.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rawId of slice) {
      const docId = sanitizeFirestoreId(rawId, "spk");
      batch.delete(doc(db, "users", uid, "speakers", docId));
    }
    try {
      await batch.commit();
      for (const rawId of slice) {
        cache.speakerHashes.delete(sanitizeFirestoreId(rawId, "spk"));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/speakers`);
    }
  }

  const cleanEventId = sanitizeFirestoreId(eventId, "evt");
  try {
    await deleteDoc(doc(db, "users", uid, "events", cleanEventId));
    cache.eventHashes.delete(cleanEventId);
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `users/${uid}/events/${cleanEventId}`
    );
  }

  await ensureMasterGateProfile(user, {
    events: cache.eventHashes.size,
    sponsors: cache.sponsorHashes.size,
    speakers: cache.speakerHashes.size,
  });

  return {
    eventsBackedUp: cache.eventHashes.size,
    sponsorsBackedUp: cache.sponsorHashes.size,
    speakersBackedUp: cache.speakerHashes.size,
    newsProspectsBackedUp: cache.newsProspectHashes.size,
    solutionProvidersBackedUp: cache.solutionProviderHashes.size,
    lastSyncedAt: new Date().toISOString(),
    lastRestoredSummary: null,
  };
}

export async function deleteSponsorsBatchFromCloud(
  user: User,
  deletedSponsorIds: string[]
): Promise<CloudSyncStatus> {
  const uid = user.uid;
  const cache = ensureCache(uid);
  const CHUNK_SIZE = 320;

  for (let i = 0; i < deletedSponsorIds.length; i += CHUNK_SIZE) {
    const slice = deletedSponsorIds.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rawId of slice) {
      const docId = sanitizeFirestoreId(rawId, "sp");
      batch.delete(doc(db, "users", uid, "sponsors", docId));
    }
    try {
      await batch.commit();
      for (const rawId of slice) {
        cache.sponsorHashes.delete(sanitizeFirestoreId(rawId, "sp"));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/sponsors`);
    }
  }

  await ensureMasterGateProfile(user, {
    events: cache.eventHashes.size,
    sponsors: cache.sponsorHashes.size,
    speakers: cache.speakerHashes.size,
  });

  return {
    eventsBackedUp: cache.eventHashes.size,
    sponsorsBackedUp: cache.sponsorHashes.size,
    speakersBackedUp: cache.speakerHashes.size,
    newsProspectsBackedUp: cache.newsProspectHashes.size,
    solutionProvidersBackedUp: cache.solutionProviderHashes.size,
    lastSyncedAt: new Date().toISOString(),
    lastRestoredSummary: null,
  };
}

export async function deleteSponsorFromCloud(
  user: User,
  sponsorId: string
): Promise<CloudSyncStatus> {
  return deleteSponsorsBatchFromCloud(user, [sponsorId]);
}

export async function deleteSpeakerFromCloud(
  user: User,
  speakerId: string
): Promise<CloudSyncStatus> {
  const uid = user.uid;
  const cache = ensureCache(uid);
  const docId = sanitizeFirestoreId(speakerId, "spk");
  try {
    await deleteDoc(doc(db, "users", uid, "speakers", docId));
    cache.speakerHashes.delete(docId);
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `users/${uid}/speakers/${docId}`
    );
  }

  await ensureMasterGateProfile(user, {
    events: cache.eventHashes.size,
    sponsors: cache.sponsorHashes.size,
    speakers: cache.speakerHashes.size,
  });

  return {
    eventsBackedUp: cache.eventHashes.size,
    sponsorsBackedUp: cache.sponsorHashes.size,
    speakersBackedUp: cache.speakerHashes.size,
    newsProspectsBackedUp: cache.newsProspectHashes.size,
    solutionProvidersBackedUp: cache.solutionProviderHashes.size,
    lastSyncedAt: new Date().toISOString(),
    lastRestoredSummary: null,
  };
}

/**
 * Permanently deletes all events, sponsors, and speakers belonging to deleted category buckets from Cloud Firestore Vault.
 */
export async function deleteCategoryRecordsFromCloud(
  user: User,
  deletedEventIds: string[],
  deletedSponsorIds: string[],
  deletedSpeakerIds: string[]
): Promise<CloudSyncStatus> {
  const uid = user.uid;
  const cache = ensureCache(uid);
  const CHUNK_SIZE = 320;

  for (let i = 0; i < deletedSponsorIds.length; i += CHUNK_SIZE) {
    const slice = deletedSponsorIds.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rawId of slice) {
      batch.delete(doc(db, "users", uid, "sponsors", sanitizeFirestoreId(rawId, "sp")));
    }
    try {
      await batch.commit();
      for (const rawId of slice) {
        cache.sponsorHashes.delete(sanitizeFirestoreId(rawId, "sp"));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/sponsors`);
    }
  }

  for (let i = 0; i < deletedSpeakerIds.length; i += CHUNK_SIZE) {
    const slice = deletedSpeakerIds.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rawId of slice) {
      batch.delete(doc(db, "users", uid, "speakers", sanitizeFirestoreId(rawId, "spk")));
    }
    try {
      await batch.commit();
      for (const rawId of slice) {
        cache.speakerHashes.delete(sanitizeFirestoreId(rawId, "spk"));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/speakers`);
    }
  }

  for (let i = 0; i < deletedEventIds.length; i += CHUNK_SIZE) {
    const slice = deletedEventIds.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rawId of slice) {
      batch.delete(doc(db, "users", uid, "events", sanitizeFirestoreId(rawId, "evt")));
    }
    try {
      await batch.commit();
      for (const rawId of slice) {
        cache.eventHashes.delete(sanitizeFirestoreId(rawId, "evt"));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/events`);
    }
  }

  await ensureMasterGateProfile(user, {
    events: cache.eventHashes.size,
    sponsors: cache.sponsorHashes.size,
    speakers: cache.speakerHashes.size,
  });

  return {
    eventsBackedUp: cache.eventHashes.size,
    sponsorsBackedUp: cache.sponsorHashes.size,
    speakersBackedUp: cache.speakerHashes.size,
    newsProspectsBackedUp: cache.newsProspectHashes.size,
    solutionProvidersBackedUp: cache.solutionProviderHashes.size,
    lastSyncedAt: new Date().toISOString(),
    lastRestoredSummary: null,
  };
}

/**
 * Permanently deletes a News & PR sponsor prospect from Cloud Firestore Vault.
 */
export async function deleteNewsProspectFromCloud(
  user: User,
  prospectId: string
): Promise<CloudSyncStatus> {
  const uid = user.uid;
  const cache = ensureCache(uid);
  const docId = sanitizeFirestoreId(prospectId, "nwp");
  try {
    await deleteDoc(doc(db, "users", uid, "newsProspects", docId));
    cache.newsProspectHashes.delete(docId);
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `users/${uid}/newsProspects/${docId}`
    );
  }

  return {
    eventsBackedUp: cache.eventHashes.size,
    sponsorsBackedUp: cache.sponsorHashes.size,
    speakersBackedUp: cache.speakerHashes.size,
    newsProspectsBackedUp: cache.newsProspectHashes.size,
    solutionProvidersBackedUp: cache.solutionProviderHashes.size,
    lastSyncedAt: new Date().toISOString(),
    lastRestoredSummary: null,
  };
}

/**
 * Permanently deletes a solution provider record from Cloud Firestore Vault.
 */
export async function deleteSolutionProviderFromCloud(
  user: User,
  providerId: string
): Promise<CloudSyncStatus> {
  const uid = user.uid;
  const cache = ensureCache(uid);
  const docId = sanitizeFirestoreId(providerId, "spv");
  try {
    await deleteDoc(doc(db, "users", uid, "solutionProviders", docId));
    cache.solutionProviderHashes.delete(docId);
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `users/${uid}/solutionProviders/${docId}`
    );
  }

  return {
    eventsBackedUp: cache.eventHashes.size,
    sponsorsBackedUp: cache.sponsorHashes.size,
    speakersBackedUp: cache.speakerHashes.size,
    newsProspectsBackedUp: cache.newsProspectHashes.size,
    solutionProvidersBackedUp: cache.solutionProviderHashes.size,
    deletedEventsBackedUp: cache.deletedEventHashes.size,
    lastSyncedAt: new Date().toISOString(),
    lastRestoredSummary: null,
  };
}

/**
 * Permanently removes deleted/blacklisted event entry IDs from Cloud Firestore Vault.
 */
export async function deleteDeletedEventsFromCloud(
  user: User,
  deletedEventIds: string[]
): Promise<CloudSyncStatus> {
  const uid = user.uid;
  const cache = ensureCache(uid);
  const CHUNK_SIZE = 320;
  for (let i = 0; i < deletedEventIds.length; i += CHUNK_SIZE) {
    const slice = deletedEventIds.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rawId of slice) {
      const docId = sanitizeFirestoreId(rawId, "del");
      batch.delete(doc(db, "users", uid, "deletedEvents", docId));
    }
    try {
      await batch.commit();
      for (const rawId of slice) {
        cache.deletedEventHashes.delete(sanitizeFirestoreId(rawId, "del"));
      }
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.DELETE,
        `users/${uid}/deletedEvents`
      );
    }
  }

  return {
    eventsBackedUp: cache.eventHashes.size,
    sponsorsBackedUp: cache.sponsorHashes.size,
    speakersBackedUp: cache.speakerHashes.size,
    newsProspectsBackedUp: cache.newsProspectHashes.size,
    solutionProvidersBackedUp: cache.solutionProviderHashes.size,
    deletedEventsBackedUp: cache.deletedEventHashes.size,
    lastSyncedAt: new Date().toISOString(),
    lastRestoredSummary: null,
  };
}
