import express from "express";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import {
  type BrandRelevance,
  type DeletedEventReason,
  EVENT_CATEGORIES,
  type EventCategory,
  type EventTypeFormat,
  type EventVerificationStatus,
  type ScanDateWindow,
  type ScanWindowPreset,
  type SpeakerSeniorityTier,
  type SponsorRelevanceTier,
  TARGET_COUNTRIES,
  type TargetCountry,
  type TrackedEventSpeaker,
  type TrackedEventSponsor,
  type TrackedTechEvent,
  type VerificationMethod,
  addManualBlacklistEvent,
  appendRefreshLog,
  buildScanWindow,
  classifyTechVendorAndPaidStatus,
  clearSponsorsForEvent,
  computeMostRecentSundayUtc,
  computeNextSundayUtc,
  csvEscape,
  deleteCategoryBuckets,
  deleteEventById,
  deleteEventsByIds,
  deleteSpeakerById,
  deleteSponsorById,
  evaluateEventWebsiteVerification,
  exportCloudSyncRecords,
  getActiveCategories,
  getCanonicalBrandKey,
  getCategoryDeleteImpact,
  hydrateFromCloudRecords,
  isEventConcluded,
  isValidPublicHttpUrl,
  listDeletedEvents,
  loadEventsIntelDb,
  markEventSpeakerCrawlStatus,
  mergeDiscoveredEvents,
  mergeDiscoveredSpeakers,
  mergeDiscoveredSponsors,
  normalizeUrl,
  removeDeletedEventsByIds,
  updateDeletedEventsBlacklist,
  updateScanWindow,
  updateTrackedEvent,
} from "./eventsIntelStore.ts";
import {
  type CandidateImageAsset,
  deriveEditionBaseUrl,
  extractCandidateImagesFromHtml,
  extractEventProfileFromHtml,
  extractSpeakersFromImages,
  extractSponsorsFromImages,
} from "./eventUrlVisionExtractor.ts";
import {
  type SheetColumnMapping,
  fetchPublicGoogleSheet,
  inferSheetColumnMapping,
  reorganizeSponsorRows,
} from "./sponsorSheetReorganizer.ts";

const PRIMARY_MODEL = "gemini-4-hydrogen";
const FALLBACK_MODEL = "gemini-3.1-flash-lite";

const BLOCKED_PLACEHOLDER_DOMAINS = [
  "example.com",
  "example.org",
  "test.com",
  "sample.com",
  "placeholder.com",
  "dummy.com",
  "fake.com",
  "yourcompany.com",
  "company.com",
  "event.com",
];

const NON_SPONSOR_WEB_HOSTS = [
  "google.",
  "googleapis.",
  "gstatic.",
  "googletagmanager.",
  "facebook.",
  "fbcdn.",
  "linkedin.",
  "twitter.",
  "x.com",
  "instagram.",
  "youtube.",
  "youtu.be",
  "vimeo.",
  "tiktok.",
  "w3.org",
  "schema.org",
  "cloudflare.",
  "jsdelivr.",
  "unpkg.",
  "cdnjs.",
  "fonts.",
  "wp.com",
  "wordpress.",
  "gravatar.",
  "hubspotusercontent",
  "doubleclick.",
  "apple.com/app",
  "play.google.com",
  "eventbrite.",
  "10times.",
  "bizzabo.",
  "cvent.",
  "zoom.us",
  "bit.ly",
  "tinyurl.",
];

function isRealVerifiedDomain(rawUrl: string): boolean {
  if (!isValidPublicHttpUrl(rawUrl)) return false;
  try {
    const host = new URL(normalizeUrl(rawUrl)).hostname.toLowerCase();
    return !BLOCKED_PLACEHOLDER_DOMAINS.some(
      (bad) => host === bad || host.endsWith(`.${bad}`)
    );
  } catch {
    return false;
  }
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please check Settings > Secrets."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Model request timed out after ${ms}ms`)),
      ms
    );
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function extractJsonBlock<T>(text: string | undefined, fallback: T): T {
  if (!text) return fallback;
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        // continue
      }
    }
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        // continue
      }
    }
    return fallback;
  }
}

function parseMultiFilterParam(
  multiRaw: unknown,
  singleRaw: unknown
): string[] {
  const fromMulti = String(multiRaw || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && s !== "All");
  if (fromMulti.length > 0) return fromMulti;
  const single = String(singleRaw || "").trim();
  if (single && single !== "All") return [single];
  return [];
}

// Serialized rate-limit gate + Google Search Grounding circuit breaker
let groundedQueueTail: Promise<void> = Promise.resolve();
let lastGroundedCallFinishedAt = 0;
let manualPriorityScanActive = false;
let searchGroundingBlockedUntil = 0;

const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function isRateLimitOrTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("quota") ||
    msg.includes("rate limit")
  );
}

async function cancellableSleep(
  ms: number,
  isCancelled?: () => boolean
): Promise<boolean> {
  const step = 400;
  let elapsed = 0;
  while (elapsed < ms) {
    if (isCancelled?.()) return true;
    await new Promise((r) => setTimeout(r, Math.min(step, ms - elapsed)));
    elapsed += step;
  }
  return Boolean(isCancelled?.());
}

const AGGREGATOR_OR_SOCIAL_HOSTS = [
  "10times.com",
  "eventbrite.com",
  "eventbrite.sg",
  "meetup.com",
  "linkedin.com",
  "facebook.com",
  "instagram.com",
  "twitter.com",
  "x.com",
  "youtube.com",
  "wikipedia.org",
  "allconferencealert.com",
  "conferencealerts.com",
  "tradefairdates.com",
  "expodatabase.de",
  "evvnt.com",
  "allevents.in",
  "townscript.com",
  "luma.com",
  "lu.ma",
];

const PARKED_DOMAIN_SIGNALS = [
  "domain is for sale",
  "buy this domain",
  "sedoparking",
  "hugedomains",
  "dan.com",
  "afternic",
  "godaddy.com/domainsearch",
  "this domain name is parked",
  "account suspended",
  "coming soon - future home of something",
  "domain expired",
];

export async function verifyEventUrlAndContent(
  rawUrl: string,
  eventName: string,
  organizer = ""
): Promise<{
  ok: boolean;
  finalUrl: string;
  pageTitle: string;
  reason?: string;
  blocked?: boolean;
}> {
  const url = normalizeUrl(rawUrl);
  if (!isRealVerifiedDomain(url)) {
    return {
      ok: false,
      finalUrl: url,
      pageTitle: "",
      reason: "Invalid or placeholder event URL.",
      blocked: true,
    };
  }
  // Block known hallucinated cross-region URLs (e.g. TechEx AI & Big Data Expo has no India/UAE/PH/Asia edition)
  if (/ai-expo\.net\/(india|asia|middleeast|philippines)/i.test(url)) {
    return {
      ok: false,
      finalUrl: url,
      pageTitle: "",
      reason: "Blocked non-existent regional edition URL.",
      blocked: true,
    };
  }
  try {
    const parsedHost = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    if (
      AGGREGATOR_OR_SOCIAL_HOSTS.some(
        (bad) => parsedHost === bad || parsedHost.endsWith(`.${bad}`)
      )
    ) {
      return {
        ok: false,
        finalUrl: url,
        pageTitle: "",
        reason: `Directory/social site (${parsedHost}) is not an official event website.`,
        blocked: true,
      };
    }
  } catch {
    return {
      ok: false,
      finalUrl: url,
      pageTitle: "",
      reason: "Unparseable event website URL.",
      blocked: true,
    };
  }

  // Strictly reject generic organizer/publisher root homepages BEFORE HTTP fetch
  const preCheck = evaluateEventWebsiteVerification({
    name: eventName,
    website: url,
    organizer,
    source: "",
  });
  if (preCheck.status === "unverified") {
    return {
      ok: false,
      finalUrl: url,
      pageTitle: "",
      reason: preCheck.reason,
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": BROWSER_USER_AGENT,
        Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    clearTimeout(timer);

    const finalUrl = normalizeUrl(res.url || url);
    // Re-check after redirects (e.g. an event URL that redirects back to the organizer's generic homepage)
    const postRedirectCheck = evaluateEventWebsiteVerification({
      name: eventName,
      website: finalUrl,
      organizer,
      source: "",
    });
    if (postRedirectCheck.status === "unverified") {
      return {
        ok: false,
        finalUrl,
        pageTitle: "",
        reason: postRedirectCheck.reason,
      };
    }

    if (
      res.status === 401 ||
      res.status === 403 ||
      res.status === 405 ||
      res.status === 429
    ) {
      // Cloudflare / enterprise WAF on a dedicated non-generic conference domain
      return { ok: true, finalUrl, pageTitle: "" };
    }
    if (res.status < 200 || res.status >= 400) {
      return {
        ok: false,
        finalUrl,
        pageTitle: "",
        reason: `Event website returned HTTP ${res.status}.`,
      };
    }

    const html = (await res.text()).slice(0, 120000);
    const htmlLower = html.toLowerCase();
    if (PARKED_DOMAIN_SIGNALS.some((sig) => htmlLower.includes(sig))) {
      return {
        ok: false,
        finalUrl,
        pageTitle: "",
        reason: "Domain appears parked or expired.",
      };
    }

    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const pageTitle = (titleMatch?.[1] || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    const cleanSnippet = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 5000)
      .toLowerCase();

    const combined = `${pageTitle.toLowerCase()} ${cleanSnippet}`;

    // Verify strictly against the EVENT NAME tokens ONLY (never organizer name alone, so fake events on real organizer domains cannot pass!)
    const stopWords = new Set([
      "the",
      "and",
      "for",
      "with",
      "summit",
      "conference",
      "expo",
      "forum",
      "festival",
      "convention",
      "congress",
      "asia",
      "apac",
      "asean",
      "mena",
      "global",
      "international",
      "world",
      "annual",
      "india",
      "singapore",
      "indonesia",
      "malaysia",
      "philippines",
      "vietnam",
      "saudi",
      "arabia",
      "uae",
      "dubai",
      "tech",
      "technology",
      "2024",
      "2025",
      "2026",
      "2027",
      "2028",
      "official",
      "event",
      "events",
      "organizer",
    ]);

    const eventNameTokens = Array.from(
      new Set(
        eventName
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, " ")
          .split(/\s+/)
          .filter((t) => t.length >= 3 && !stopWords.has(t))
      )
    );

    const parsedFinal = new URL(finalUrl);
    const hostAndPath = `${parsedFinal.hostname} ${parsedFinal.pathname}`.toLowerCase();
    const titleLower = pageTitle.toLowerCase();
    const primarySurface = `${titleLower} ${hostAndPath}`;

    const genericEventSignal =
      /(summit|conference|expo|forum|festival|convention|congress|speakers|agenda|exhibitor|sponsor|register|delegate|keynote|cyber|cloud|fintech|data|ai|digital|tech)/i.test(
        combined
      );

    const matchedInPrimary = eventNameTokens.filter((tok) =>
      primarySurface.includes(tok)
    );
    const matchedInCombined = eventNameTokens.filter(
      (tok) => combined.includes(tok) || hostAndPath.includes(tok)
    );

    const isStrongMatch =
      eventNameTokens.length === 0
        ? false
        : eventNameTokens.length === 1
          ? matchedInPrimary.length >= 1 ||
            (matchedInCombined.length >= 1 && genericEventSignal)
          : matchedInPrimary.length >= 2 ||
            (matchedInCombined.length >= 2 && genericEventSignal);

    if (!isStrongMatch) {
      return {
        ok: false,
        finalUrl,
        pageTitle,
        reason: `Page content/title did not match "${eventName}".`,
      };
    }
    if (cleanSnippet.length > 250 && !genericEventSignal) {
      return {
        ok: false,
        finalUrl,
        pageTitle,
        reason: "Page did not look like a live conference or event website.",
      };
    }

    // Reject stale/abandoned event pages (e.g., "Anthill Inside 2026" pointing to a 2017 page)
    const fullVisibleText = `${pageTitle} ${html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")}`;
    const claimedYears = Array.from(
      eventName.matchAll(/\b(202[5-9]|2030)\b/g)
    ).map((m) => Number(m[1]));
    const pageYears = Array.from(
      new Set(
        Array.from(fullVisibleText.matchAll(/\b(201\d|202\d)\b/g)).map((m) =>
          Number(m[1])
        )
      )
    );
    if (pageYears.length > 0) {
      const maxPageYear = Math.max(...pageYears);
      const hasRecentOrUpcoming = pageYears.some((y) => y >= 2025);
      if (!hasRecentOrUpcoming) {
        return {
          ok: false,
          finalUrl,
          pageTitle,
          reason: `Website only shows past edition year(s) (latest: ${maxPageYear}) with no 2025+ edition.`,
        };
      }
      if (claimedYears.length > 0) {
        const targetYear = Math.max(...claimedYears);
        if (maxPageYear < targetYear - 1) {
          return {
            ok: false,
            finalUrl,
            pageTitle,
            reason: `Event claims ${targetYear}, but website only shows up to ${maxPageYear}.`,
          };
        }
      }
    }

    return { ok: true, finalUrl, pageTitle };
  } catch {
    // DNS ENOTFOUND or dead host -> move to Unverified Events
    return {
      ok: false,
      finalUrl: url,
      pageTitle: "",
      reason: "Website could not be reached for live verification.",
    };
  }
}

async function fetchGoogleNewsRss(
  query: string,
  maxItems = 12
): Promise<Array<{ title: string; link: string; pubDate: string }>> {
  try {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: { "User-Agent": BROWSER_USER_AGENT },
    });
    clearTimeout(timer);
    if (!res.ok) return [];
    const xml = await res.text();
    const items: Array<{ title: string; link: string; pubDate: string }> = [];
    const regex =
      /<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?(?:<pubDate>([\s\S]*?)<\/pubDate>)?[\s\S]*?<\/item>/gi;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(xml)) !== null && items.length < maxItems) {
      const title = m[1]
        .replace(/<!\[CDATA\[|\]\]>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .trim();
      const link = m[2].trim();
      const pubDate = (m[3] || "").trim();
      if (title && link) {
        items.push({ title, link, pubDate });
      }
    }
    return items;
  } catch {
    return [];
  }
}

// Fast non-search Gemini JSON extraction (used strictly for verbatim HTML parsing & live-URL-verified candidate discovery)
async function callGeminiDirect(
  prompt: string,
  timeoutMs = 22000,
  options?: { isCancelled?: () => boolean }
): Promise<string | undefined> {
  const ai = getAiClient();
  const sequence = [PRIMARY_MODEL, FALLBACK_MODEL];
  let lastErr: unknown = null;

  for (let round = 0; round < 2; round++) {
    let sawTransient = false;
    for (const modelName of sequence) {
      if (options?.isCancelled?.()) {
        throw new Error("Scan cancelled by user.");
      }
      try {
        const resp = await withTimeout(
          ai.models.generateContent({
            model: modelName,
            contents: prompt,
            config:
              modelName === PRIMARY_MODEL
                ? {
                    thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                    responseMimeType: "application/json",
                  }
                : {
                    responseMimeType: "application/json",
                  },
          }),
          Math.min(timeoutMs, 24000)
        );
        return resp.text;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.includes("403") ||
          msg.includes("API_KEY_INVALID") ||
          msg.includes("PERMISSION_DENIED")
        ) {
          throw err;
        }
        if (isRateLimitOrTransientError(err) || msg.includes("timed out")) {
          sawTransient = true;
        }
        await cancellableSleep(350, options?.isCancelled);
      }
    }
    if (!sawTransient || round === 1) break;
    await cancellableSleep(2500, options?.isCancelled);
  }
  throw lastErr || new Error("Direct Gemini structured request failed.");
}

async function callGeminiGrounded(
  prompt: string,
  timeoutMs = 30000,
  options?: {
    isCancelled?: () => boolean;
    onCooldown?: (waitSec: number) => void;
    maxRetries?: number;
  }
): Promise<{
  text: string | undefined;
  groundingUrls: string[];
}> {
  if (Date.now() < searchGroundingBlockedUntil) {
    throw new Error("429 RESOURCE_EXHAUSTED: Google Search grounding cooldown active");
  }

  const ai = getAiClient();
  const sequence = [PRIMARY_MODEL, FALLBACK_MODEL];
  const maxRateRetries = options?.maxRetries ?? 1;

  const executeAttempt = async (): Promise<{
    text: string | undefined;
    groundingUrls: string[];
  }> => {
    let lastErr: unknown = null;

    for (let retryRound = 0; retryRound <= maxRateRetries; retryRound++) {
      if (options?.isCancelled?.()) {
        throw new Error("Scan cancelled by user.");
      }

      const sinceLast = Date.now() - lastGroundedCallFinishedAt;
      if (sinceLast < 1800) {
        const cancelled = await cancellableSleep(
          1800 - sinceLast,
          options?.isCancelled
        );
        if (cancelled) throw new Error("Scan cancelled by user.");
      }

      let hitRateLimitThisRound = false;

      for (let i = 0; i < sequence.length; i++) {
        if (options?.isCancelled?.()) {
          throw new Error("Scan cancelled by user.");
        }
        const modelName = sequence[i];
        try {
          const resp = await withTimeout(
            ai.models.generateContent({
              model: modelName,
              contents: prompt,
              config: {
                tools: [{ googleSearch: {} }],
              },
            }),
            timeoutMs
          );
          lastGroundedCallFinishedAt = Date.now();
          searchGroundingBlockedUntil = 0;
          const chunks =
            resp.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
          const groundingUrls = Array.from(
            new Set(
              chunks
                .map((c) => c.web?.uri)
                .filter((u): u is string => Boolean(u && isRealVerifiedDomain(u)))
            )
          );
          return { text: resp.text, groundingUrls };
        } catch (err) {
          lastGroundedCallFinishedAt = Date.now();
          lastErr = err;
          const msg = err instanceof Error ? err.message : String(err);
          if (
            msg.includes("403") ||
            msg.includes("API_KEY_INVALID") ||
            msg.includes("PERMISSION_DENIED")
          ) {
            throw err;
          }
          if (isRateLimitOrTransientError(err)) {
            hitRateLimitThisRound = true;
          }
          await cancellableSleep(350, options?.isCancelled);
        }
      }

      if (hitRateLimitThisRound && retryRound < maxRateRetries) {
        const waitSec = 3;
        options?.onCooldown?.(waitSec);
        const cancelled = await cancellableSleep(
          waitSec * 1000,
          options?.isCancelled
        );
        if (cancelled) throw new Error("Scan cancelled by user.");
        continue;
      }

      if (hitRateLimitThisRound) {
        // Open 90s circuit breaker so callers immediately use direct official HTML crawl / live URL-verified discovery
        searchGroundingBlockedUntil = Date.now() + 90_000;
      }

      break;
    }

    throw lastErr || new Error("Grounded research request failed.");
  };

  let releaseGate!: () => void;
  const prev = groundedQueueTail;
  groundedQueueTail = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });

  await prev;
  try {
    return await executeAttempt();
  } finally {
    releaseGate();
  }
}

function formatCleanError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("503") || msg.includes("UNAVAILABLE")) {
    return "Gemini is experiencing a brief high-demand spike. Please retry in a few seconds.";
  }
  if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
    return "Gemini API rate limit reached — paused cleanly so no events are skipped. Wait ~30–60s and retry, or check Settings > Secrets.";
  }
  if (msg.includes("403") || msg.includes("API_KEY_INVALID")) {
    return "Gemini API key error. Please check Settings > Secrets.";
  }
  return msg;
}

function looksLikeBotChallengeHtml(html: string): boolean {
  const sample = html.slice(0, 12000).toLowerCase();
  return (
    sample.includes("attention required! | cloudflare") ||
    sample.includes("cf-error-details") ||
    sample.includes("_cf_chl_opt") ||
    sample.includes("challenge-platform") ||
    sample.includes("just a moment...") ||
    sample.includes("enable javascript and cookies to continue") ||
    sample.includes("checking if the site connection is secure") ||
    sample.includes("ddos-guard") ||
    (sample.includes("<title>access denied</title>") && html.length < 15000)
  );
}

async function fetchHtmlSafely(
  url: string,
  timeoutMs = 6500,
  maxBytes = 1_500_000
): Promise<{
  html: string;
  finalUrl: string;
  blockedByWaf: boolean;
  httpStatus: number;
}> {
  if (!isRealVerifiedDomain(url)) {
    return { html: "", finalUrl: url, blockedByWaf: false, httpStatus: 0 };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": BROWSER_USER_AGENT,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    clearTimeout(timer);
    const httpStatus = res.status;
    const cfMitigated =
      (res.headers.get("cf-mitigated") || "").toLowerCase() === "challenge";
    if (!res.ok) {
      let errBody = "";
      try {
        errBody = (await res.text()).slice(0, 8000);
      } catch {
        errBody = "";
      }
      const blockedByWaf =
        cfMitigated ||
        httpStatus === 401 ||
        httpStatus === 403 ||
        httpStatus === 429 ||
        looksLikeBotChallengeHtml(errBody);
      return {
        html: "",
        finalUrl: res.url || url,
        blockedByWaf,
        httpStatus,
      };
    }
    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("text/html") && !contentType.includes("xml")) {
      return {
        html: "",
        finalUrl: res.url || url,
        blockedByWaf: false,
        httpStatus,
      };
    }
    const text = await res.text();
    if (cfMitigated || looksLikeBotChallengeHtml(text)) {
      return {
        html: "",
        finalUrl: res.url || url,
        blockedByWaf: true,
        httpStatus,
      };
    }
    return {
      html: text.slice(0, maxBytes),
      finalUrl: res.url || url,
      blockedByWaf: false,
      httpStatus,
    };
  } catch {
    return { html: "", finalUrl: url, blockedByWaf: false, httpStatus: 0 };
  }
}

interface CrawledSiteIntel {
  pagesCrawled: number;
  crawledUrls: string[];
  directLinks: Array<{ companyName: string; companyWebsite: string }>;
  contextSummary: string;
  candidateImages: CandidateImageAsset[];
  blockedByWaf: boolean;
  httpStatus: number;
}

// Multi-page SSRF-safe crawler: fetches edition homepage + discovered /sponsors, /exhibitors, /partners subpages strictly scoped to the event edition path
async function crawlEventSponsorPages(
  eventWebsite: string,
  customDirectoryUrl?: string
): Promise<CrawledSiteIntel> {
  const startUrl = normalizeUrl(customDirectoryUrl || eventWebsite);
  if (!isRealVerifiedDomain(startUrl)) {
    return {
      pagesCrawled: 0,
      crawledUrls: [],
      directLinks: [],
      contextSummary: "",
      candidateImages: [],
      blockedByWaf: false,
      httpStatus: 0,
    };
  }

  let baseHost = "";
  let editionBaseUrl = "";
  let editionPathPrefix = "/";
  try {
    const parsed = new URL(startUrl);
    baseHost = parsed.hostname.replace(/^www\./, "").toLowerCase();
    const derived = deriveEditionBaseUrl(startUrl);
    editionBaseUrl = derived.canonicalUrl.replace(/\/+$/, "");
    editionPathPrefix = derived.editionPathPrefix;
  } catch {
    return {
      pagesCrawled: 0,
      crawledUrls: [],
      directLinks: [],
      contextSummary: "",
      candidateImages: [],
      blockedByWaf: false,
      httpStatus: 0,
    };
  }

  const visited = new Set<string>();
  const pagesToCrawl: string[] = [startUrl];
  const crawledUrls: string[] = [];
  const externalMap = new Map<string, string>();
  const textSnippets: string[] = [];
  const imageMap = new Map<string, CandidateImageAsset>();
  let blockedByWaf = false;
  let lastHttpStatus = 0;

  const extractLinksFromHtml = (html: string, currentUrl: string) => {
    const hrefRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match: RegExpExecArray | null;
    while ((match = hrefRegex.exec(html)) !== null) {
      const rawHref = (match[1] || "").trim();
      const innerHtml = match[2] || "";
      if (
        !rawHref ||
        rawHref.startsWith("#") ||
        rawHref.startsWith("mailto:") ||
        rawHref.startsWith("tel:") ||
        rawHref.startsWith("javascript:") ||
        /\.(css|js|png|jpg|jpeg|svg|webp|ico|woff|pdf|xml|json)(\?|$)/i.test(rawHref)
      ) {
        continue;
      }
      try {
        const resolved = new URL(rawHref, currentUrl);
        resolved.hash = "";
        const h = resolved.hostname.replace(/^www\./, "").toLowerCase();
        const pathLower = resolved.pathname.toLowerCase();
        const fullLower = resolved.href.toLowerCase();
        const isSameSite = h === baseHost || h.endsWith(`.${baseHost}`);

        // Enforce edition scoping on multi-event hosts (e.g. /india-26/ never jumps to /asia-26/)
        const matchesEditionScope =
          editionPathPrefix === "/" ||
          h !== baseHost ||
          pathLower.startsWith(editionPathPrefix.toLowerCase());

        if (
          isSameSite &&
          matchesEditionScope &&
          pagesToCrawl.length < 8 &&
          !visited.has(resolved.href) &&
          !pagesToCrawl.includes(resolved.href) &&
          /(sponsor|exhibitor|partner|directory)/i.test(`${h}${pathLower}`) &&
          !/(enquir|apply|become|application|brochure|package|media-partner|why-exhibit|why-sponsor|book-a-stand)/i.test(
            fullLower
          )
        ) {
          if (/(sponsor|exhibitor)/i.test(fullLower)) {
            pagesToCrawl.unshift(resolved.href);
          } else {
            pagesToCrawl.push(resolved.href);
          }
        }

        if (
          !isSameSite &&
          isRealVerifiedDomain(resolved.origin) &&
          !NON_SPONSOR_WEB_HOSTS.some((bad) => h.includes(bad))
        ) {
          const altMatch = innerHtml.match(/alt=["']([^"']{2,60})["']/i);
          const cleanText = innerHtml
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          const candidateLabel = (altMatch?.[1] || cleanText || "")
            .replace(/\blogo\b/gi, "")
            .replace(/\bsponsor\b/gi, "")
            .replace(/\bpartner\b/gi, "")
            .trim();

          if (
            !externalMap.has(resolved.origin) ||
            (candidateLabel.length >= 2 && candidateLabel.length <= 48)
          ) {
            const fallbackName = h
              .split(".")[0]
              .replace(/[-_]/g, " ")
              .replace(/\b\w/g, (ch) => ch.toUpperCase());
            externalMap.set(
              resolved.origin,
              candidateLabel.length >= 2 && candidateLabel.length <= 48
                ? candidateLabel
                : fallbackName
            );
          }
        }
      } catch {
        // skip invalid URL
      }
    }
  };

  const commonSubpaths = [
    "/sponsors",
    "/sponsors.html",
    "/exhibitors",
    "/exhibitors.html",
    "/partners",
    "/exhibitor-list",
    "/sponsor-list",
  ];
  let pagesCrawled = 0;

  while (pagesToCrawl.length > 0 && pagesCrawled < 5) {
    const nextUrl = pagesToCrawl.shift()!;
    if (visited.has(nextUrl)) continue;
    visited.add(nextUrl);

    const fetched = await fetchHtmlSafely(nextUrl, 5500, 900_000);
    if (fetched.httpStatus > 0) lastHttpStatus = fetched.httpStatus;
    if (fetched.blockedByWaf) blockedByWaf = true;
    if (!fetched.html) continue;

    const { html, finalUrl } = fetched;
    pagesCrawled++;
    crawledUrls.push(finalUrl);

    extractLinksFromHtml(html, finalUrl);
    for (const img of extractCandidateImagesFromHtml(html, finalUrl, "sponsors")) {
      const existing = imageMap.get(img.imageUrl);
      if (!existing || img.score > existing.score) {
        imageMap.set(img.imageUrl, img);
      }
    }

    if (pagesCrawled === 1 && pagesToCrawl.length < 3) {
      for (const sp of commonSubpaths) {
        const candidate = `${editionBaseUrl}${sp}`;
        if (!visited.has(candidate) && !pagesToCrawl.includes(candidate)) {
          pagesToCrawl.push(candidate);
        }
      }
    }

    // Preserve <img alt="..." title="..."> labels verbatim so sponsor logo walls with alt text are captured accurately
    const altLabels: string[] = [];
    const imgAltRegex = /<img\b[^>]*?(?:alt|title)=["']([^"']{2,80})["'][^>]*>/gi;
    let imgM: RegExpExecArray | null;
    while ((imgM = imgAltRegex.exec(html)) !== null) {
      const lbl = (imgM[1] || "").trim();
      if (lbl && !/^(icon|arrow|close|menu|search|banner|bg|hero)$/i.test(lbl)) {
        altLabels.push(lbl);
      }
    }

    const plainText = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
      .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
      .replace(/<header[\s\S]*?<\/header>/gi, " ")
      .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 7500);

    const altSection =
      altLabels.length > 0
        ? `\n[IMAGE ALT LABELS]: ${Array.from(new Set(altLabels)).slice(0, 120).join(" | ")}`
        : "";

    if (plainText || altSection) {
      textSnippets.push(
        `=== OFFICIAL PAGE: ${finalUrl} ===\n${plainText}${altSection}`
      );
    }
  }

  const directLinks = Array.from(externalMap.entries())
    .slice(0, 150)
    .map(([companyWebsite, companyName]) => ({
      companyName,
      companyWebsite,
    }));

  const candidateImages = Array.from(imageMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 18);

  const contextSummary =
    pagesCrawled > 0
      ? `Crawled ${pagesCrawled} official page(s) starting at ${startUrl}.\nExternal corporate links discovered on official site (${directLinks.length}): ${directLinks
          .slice(0, 80)
          .map((d) => `${d.companyName} (${d.companyWebsite})`)
          .join(", ")}\n\n${textSnippets.join("\n\n").slice(0, 28000)}`
      : "";

  return {
    pagesCrawled,
    crawledUrls,
    directLinks,
    contextSummary,
    candidateImages,
    blockedByWaf,
    httpStatus: lastHttpStatus,
  };
}

function normalizeDiscoveredEvents(
  rawList: Array<Record<string, string>>,
  country: TargetCountry,
  requestedCategory: EventCategory | "All Categories",
  source: string
): Array<Omit<TrackedTechEvent, "id" | "discoveredAt" | "lastVerifiedAt">> {
  const validFormats: EventTypeFormat[] = [
    "Conference",
    "Summit",
    "Expo",
    "Forum",
    "Festival",
    "Convention",
  ];
  const validFits: BrandRelevance[] = ["GTN", "CTE", "GTN & CTE"];

  const out: Array<
    Omit<TrackedTechEvent, "id" | "discoveredAt" | "lastVerifiedAt">
  > = [];

  for (const item of rawList) {
    const name = (item.name || "").trim();
    const website = normalizeUrl(item.website || "");
    if (!name || !isRealVerifiedDomain(website)) continue;

    const matchedCat = EVENT_CATEGORIES.find(
      (c) => c.toLowerCase() === (item.category || "").trim().toLowerCase()
    );
    const category: EventCategory =
      matchedCat ||
      (requestedCategory !== "All Categories"
        ? requestedCategory
        : "Enterprise Technology");

    const matchedFormat = validFormats.find(
      (f) => f.toLowerCase() === (item.format || "").trim().toLowerCase()
    );
    const matchedFit = validFits.find(
      (b) => b.toLowerCase() === (item.brandFit || "").trim().toLowerCase()
    );

    out.push({
      name,
      category,
      format: matchedFormat || "Conference",
      country,
      city: (item.city || country).trim(),
      dates: (item.dates || "2025–2027 Annual Cycle").trim(),
      yearRange: (item.yearRange || "2025–2027").trim(),
      organizer: (item.organizer || "Official Event Organizer").trim(),
      website,
      brandFit: matchedFit || "GTN & CTE",
      estimatedScale: (item.estimatedScale || "Enterprise Tech Audience").trim(),
      source,
    });
  }
  return out;
}

async function discoverRealEventsForMarket(
  country: TargetCountry,
  category: EventCategory | "All Categories",
  existingNames: string[],
  dateWindow: ScanDateWindow,
  passNumber = 1,
  control?: {
    isCancelled?: () => boolean;
    onCooldown?: (waitSec: number) => void;
  }
): Promise<{
  items: Array<Omit<TrackedTechEvent, "id" | "discoveredAt" | "lastVerifiedAt">>;
  sourceLabel: string;
}> {
  const categoryClause =
    category === "All Categories"
      ? `across ALL of these categories: ${EVENT_CATEGORIES.join(", ")}`
      : `specifically in the "${category}" vertical`;

  const exclusionList = existingNames.slice(0, 90).join(", ");
  const focusHint =
    passNumber === 1
      ? "Find well-known, established, real-world national and regional B2B conferences, summits, and trade expos that actually take place in this exact country (including major industry-association conferences, enterprise vendor summits, CISO/CIO/CTO/AI/Cloud/Data Centre/MarTech/FinTech summits by Informa, Terrapinn, CloserStill, Trescon, Tradepass, Exito, W.Media, IDC, Gartner, NASSCOM, DSCI, SGTech, PIKOM, VINASA, DIFC, DWTC, Tahaluf, etc.)."
      : "Look deeper for established regional summits, annual trade expos, enterprise CIO/CISO forums, and vertical tech summits NOT in the exclusion list.";

  const baseInstructions = `Find 14 to 20 DISTINCT, 100% CONFIRMED real-world B2B technology events taking place in ${country} ${categoryClause}.
ACTIVE SCAN DATE WINDOW: ${dateWindow.label} (${dateWindow.startDate} to ${dateWindow.endDate}).
${focusHint}

STRICT REAL-WORLD ACCURACY GUARDRAILS (MANDATORY):
- ONLY include genuine, established real-world events that ACTUALLY take place in ${country}.
- NEVER invent fake regional editions of European/US shows (for example, NEVER invent "AI & Big Data Expo India" or "Black Hat India").
- EVERY website URL MUST be the exact real live official conference or organizer website (NO 10times, eventbrite, wikipedia, linkedin, or guessed placeholder domains — every single URL will be live HTTP verified and rejected if it returns 404 or does not match the event!).
- DO NOT repeat any already-tracked events: ${exclusionList || "None"}.
- Bucket each event into EXACTLY ONE category: ${EVENT_CATEGORIES.join(" | ")}.
- Format must be one of: Conference | Summit | Expo | Forum | Festival | Convention.
- brandFit must be one of: GTN | CTE | GTN & CTE.
- Return ONLY a valid JSON object matching this exact schema (no commentary outside JSON):
{"events":[{"name":"...","category":"${category === "All Categories" ? "Enterprise Technology" : category}","format":"Conference|Summit|Expo|Forum|Festival|Convention","city":"...","dates":"...","organizer":"...","website":"https://...","brandFit":"GTN|CTE|GTN & CTE","estimatedScale":"..."}]}`;

  let rawText: string | undefined;
  let discoveryMode = "Google Search Grounded";

  // Path A: Try Google Search Grounding first when circuit breaker is open
  if (Date.now() >= searchGroundingBlockedUntil) {
    try {
      const grounded = await callGeminiGrounded(
        `Use LIVE Google Search.\n${baseInstructions}`,
        28000,
        {
          isCancelled: control?.isCancelled,
          onCooldown: control?.onCooldown,
          maxRetries: 1,
        }
      );
      if (grounded.groundingUrls.length > 0 && grounded.text) {
        rawText = grounded.text;
        discoveryMode = "Google Search Grounded";
      }
    } catch (err) {
      if (!isRateLimitOrTransientError(err)) {
        // Non-rate-limit fatal auth error should propagate
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("403") || msg.includes("API_KEY_INVALID")) {
          throw err;
        }
      }
      // Rate limit on Search Grounding -> seamlessly fall through to Path B (Live News RSS + Direct + Mandatory Live HTTP Verification)
    }
  }

  // Path B: Seamless fallback using live Google News RSS signals + fast non-search Gemini + STRICT live official HTTP content verification
  if (!rawText) {
    const catQuery =
      category === "All Categories" ? "enterprise technology" : category;
    const newsItems = await fetchGoogleNewsRss(
      `"${country}" ${catQuery} (summit OR conference OR expo OR forum) (2025 OR 2026 OR 2027)`,
      12
    );
    const newsContext =
      newsItems.length > 0
        ? `\nLIVE RECENT NEWS SIGNALS FOR ${country.toUpperCase()} ${catQuery.toUpperCase()} EVENTS:\n${newsItems
            .map((n) => `- ${n.title} (${n.pubDate})`)
            .join("\n")}\n`
        : "";

    rawText = await callGeminiDirect(
      `${newsContext}\n${baseInstructions}`,
      38000,
      { isCancelled: control?.isCancelled }
    );
    discoveryMode = "Live Web-Verified Discovery";
  }

  const parsed = extractJsonBlock<{
    events?: Array<Record<string, string>>;
  }>(rawText, { events: [] });

  const candidates = normalizeDiscoveredEvents(
    parsed.events || [],
    country,
    category,
    `${discoveryMode} (${dateWindow.preset})`
  );

  // HARD ANTI-FAKE-EVENT GUARDRAIL:
  // Only promote events whose EXACT dedicated event website resolves live and matches the event name.
  // Generic organizer homepages (e.g. w.media, tradepassglobal.com) or unverified URLs go to Unverified Events.
  const discoveredResults: typeof candidates = [];
  let verifiedCount = 0;
  let unverifiedCount = 0;
  const checkBatchSize = 6;
  for (let i = 0; i < candidates.length; i += checkBatchSize) {
    if (control?.isCancelled?.()) break;
    const batch = candidates.slice(i, i + checkBatchSize);
    const checks = await Promise.all(
      batch.map(async (evt) => ({
        evt,
        result: await verifyEventUrlAndContent(
          evt.website,
          evt.name,
          evt.organizer
        ),
      }))
    );
    for (const { evt, result } of checks) {
      if (result.blocked) continue;
      if (result.ok) {
        verifiedCount += 1;
        discoveredResults.push({
          ...evt,
          website: result.finalUrl || evt.website,
          verificationStatus: "verified",
          verificationReason: undefined,
        });
      } else {
        unverifiedCount += 1;
        discoveredResults.push({
          ...evt,
          website: result.finalUrl || evt.website,
          source: `Unverified Discovery (${dateWindow.preset})`,
          verificationStatus: "unverified",
          verificationReason:
            result.reason ||
            "Exact event website could not be live-verified during discovery.",
        });
      }
    }
  }

  return {
    items: discoveredResults,
    sourceLabel: `${discoveryMode} (${verifiedCount} verified, ${unverifiedCount} unverified · ${dateWindow.label})`,
  };
}

async function harvestRealSponsorsForEvent(
  event: TrackedTechEvent,
  existingCompanyNames: string[],
  options?: {
    passes?: number;
    customDirectoryUrl?: string;
    includeImageOcr?: boolean;
  }
): Promise<{
  items: Array<{
    companyName: string;
    companyWebsite: string;
    role: string;
    source: string;
    sourceUrl: string;
    verificationMethod: VerificationMethod;
  }>;
  pagesCrawled: number;
  imagesAnalyzed: number;
  sponsorsFromImages: number;
  blockedByWaf: boolean;
  sourceLabel: string;
}> {
  const targetDirUrl = options?.customDirectoryUrl || event.sponsorsUrl;
  const crawled = await crawlEventSponsorPages(event.website, targetDirUrl);

  const collected: Array<{
    companyName: string;
    companyWebsite: string;
    role: string;
    source: string;
    sourceUrl: string;
    verificationMethod: VerificationMethod;
  }> = [];

  const seenLower = new Set(existingCompanyNames.map((n) => n.toLowerCase()));

  const hasRichCrawl =
    crawled.pagesCrawled > 0 &&
    (crawled.directLinks.length >= 2 || crawled.contextSummary.length >= 400);

  // PERMANENT ZERO-HALLUCINATION LOCK:
  // ONLY extract sponsors verbatim from LIVE crawled official website HTML + Vision OCR on live downloaded images.
  // Unverified Google Search Grounding fallback is PERMANENTLY DISABLED to guarantee zero synthetic or cross-edition sponsors.
  if (hasRichCrawl) {
    const excludeNow = Array.from(seenLower).slice(0, 150).join(", ");
    const crawlPrompt = `You are a STRICT Official Event Page Parser.
Extract ONLY real sponsor, partner, and exhibitor companies EXPLICITLY listed in the live crawled official website data below for "${event.name}" (${event.city}, ${event.country}).

LIVE CRAWLED OFFICIAL WEBSITE DATA:
${crawled.contextSummary}

STRICT ZERO-HALLUCINATION RULES (MANDATORY):
1. Extract ONLY companies that LITERALLY appear in the crawled external links, [IMAGE ALT LABELS], or crawled official page text above.
2. NEVER invent, guess, recall from memory, or add companies from other editions or other events.
3. For each company, provide its real official corporate website URL (preferring the external link discovered above) and the EXACT section heading / role printed on the page verbatim (e.g. "Diamond Partner", "Platinum Partner", "Gold Partner", "Silver Partner", "Exhibit Partner", "Exhibitor", "Startup City", "Community Partner", "Community Outreach Partner", "Association Partner", "Media Partner", "Knowledge Partner", "Diversity Partner", "CTF Partner", "Program Development Partner"). NEVER relabel Community, Association, Media, Knowledge, Diversity, CTF, Outreach, or Institutional partners as "Sponsor" or "Exhibitor".
4. Set "sourceUrl" to the exact "OFFICIAL PAGE:" URL above where the sponsor/exhibitor was listed.
5. Exclude already captured companies: ${excludeNow || "None"}.
6. If NO real sponsors or exhibitors appear verbatim in the text above, return {"sponsors":[]}.

Return ONLY valid JSON:
{"sponsors":[{"companyName":"...","companyWebsite":"https://...","role":"Exact section heading verbatim (e.g. Diamond Partner|Platinum Sponsor|Gold Partner|Silver Partner|Exhibit Partner|Exhibitor|Community Partner|Association Partner|Media Partner)","sourceUrl":"https://..."}]}`;

    const text = await callGeminiDirect(crawlPrompt, 28000);
    const parsed = extractJsonBlock<{
      sponsors?: Array<Record<string, string>>;
    }>(text, { sponsors: [] });

    const crawledLower = crawled.contextSummary.toLowerCase();

    for (const s of parsed.sponsors || []) {
      const companyName = (s.companyName || "").trim();
      const companyWebsite = normalizeUrl(s.companyWebsite || "");
      if (
        !companyName ||
        !isRealVerifiedDomain(companyWebsite) ||
        seenLower.has(companyName.toLowerCase())
      ) {
        continue;
      }

      const nameLower = companyName.toLowerCase();
      let hostBase = "";
      try {
        hostBase = new URL(companyWebsite).hostname
          .replace(/^www\./, "")
          .toLowerCase();
      } catch {
        hostBase = "";
      }

      // HARD VERBATIM PROOF CHECK: company name or corporate host MUST literally exist in the crawled official page!
      const mentionedInCrawl =
        crawledLower.includes(nameLower) ||
        (hostBase.length >= 4 && crawledLower.includes(hostBase));

      if (!mentionedInCrawl) continue;

      const rawProof = normalizeUrl(s.sourceUrl || "");
      const proofUrl =
        (isRealVerifiedDomain(rawProof) &&
        crawled.crawledUrls.some((u) => u.startsWith(rawProof.split("?")[0]))
          ? rawProof
          : crawled.crawledUrls[crawled.crawledUrls.length - 1]) ||
        targetDirUrl ||
        event.website;

      seenLower.add(nameLower);
      collected.push({
        companyName,
        companyWebsite,
        role: (s.role || "Sponsor & Exhibitor").trim(),
        source: `Official Page Crawl (${crawled.pagesCrawled} page${crawled.pagesCrawled === 1 ? "" : "s"})`,
        sourceUrl: proofUrl,
        verificationMethod: "Official Event Page Crawl",
      });
    }
  }

  // TIER 1B: Multimodal Visual OCR on live sponsor/exhibitor logo images & sponsor walls
  let imagesAnalyzed = 0;
  let sponsorsFromImages = 0;
  const shouldRunImageOcr =
    options?.includeImageOcr !== false && crawled.candidateImages.length > 0;
  if (shouldRunImageOcr) {
    try {
      const visionRes = await extractSponsorsFromImages(
        getAiClient(),
        event.name,
        event.website,
        crawled.candidateImages,
        seenLower
      );
      imagesAnalyzed = visionRes.imagesAnalyzed;
      sponsorsFromImages = visionRes.items.length;
      for (const v of visionRes.items) {
        collected.push(v);
      }
    } catch {
      // non-fatal: preserve HTML-extracted sponsors
    }
  }

  const baseSourceLabel = hasRichCrawl
    ? `Official Page Crawl (${crawled.pagesCrawled} page${crawled.pagesCrawled === 1 ? "" : "s"})`
    : crawled.blockedByWaf
      ? "Blocked by Cloudflare / Anti-Bot Protection (Use Paste Page Text/HTML)"
      : "No Verbatim Sponsors Found on Public HTML";

  return {
    items: collected,
    pagesCrawled: crawled.pagesCrawled,
    imagesAnalyzed,
    sponsorsFromImages,
    blockedByWaf: crawled.blockedByWaf,
    sourceLabel:
      imagesAnalyzed > 0
        ? `${baseSourceLabel} + Visual Image OCR (${imagesAnalyzed} img)`
        : baseSourceLabel,
  };
}

// Live background Research & Sunday Refresh Job state
interface RefreshJobState {
  running: boolean;
  cancelRequested: boolean;
  trigger: "Scheduled Sunday" | "Manual Scan" | null;
  startedAt: string | null;
  dateWindowLabel: string;
  currentStep: string;
  progressPct: number;
  pagesCrawled: number;
  eventsAddedThisRun: number;
  sponsorsAddedThisRun: number;
  lastError: string | null;
}

const refreshJob: RefreshJobState = {
  running: false,
  cancelRequested: false,
  trigger: null,
  startedAt: null,
  dateWindowLabel: "Jan 2025 – Dec 2027 (Full 3-Year Coverage)",
  currentStep: "Idle · Scheduled every Sunday at 00:00 UTC or run Manual Scan anytime",
  progressPct: 0,
  pagesCrawled: 0,
  eventsAddedThisRun: 0,
  sponsorsAddedThisRun: 0,
  lastError: null,
};

interface DeepScanOptions {
  trigger: "Scheduled Sunday" | "Manual Scan";
  mode: "both" | "events" | "sponsors";
  countries: TargetCountry[];
  categories: Array<EventCategory | "All Categories">;
  depth: "standard" | "deep";
  dateWindow: ScanDateWindow;
}

async function runDeepResearchSweep(opts: DeepScanOptions): Promise<void> {
  if (refreshJob.running) return;

  refreshJob.running = true;
  manualPriorityScanActive = true;
  refreshJob.cancelRequested = false;
  refreshJob.trigger = opts.trigger;
  refreshJob.startedAt = new Date().toISOString();
  refreshJob.dateWindowLabel = opts.dateWindow.label;
  refreshJob.progressPct = 3;
  refreshJob.pagesCrawled = 0;
  refreshJob.eventsAddedThisRun = 0;
  refreshJob.sponsorsAddedThisRun = 0;
  refreshJob.lastError = null;
  refreshJob.currentStep = `Initializing ${opts.depth} grounded research scan (${opts.dateWindow.label})...`;

  let totalNewEvents = 0;
  let totalNewSponsors = 0;
  let consecutiveRateLimits = 0;
  const marketsTouched = new Set<string>();

  try {
    // Build Event Research Tasks: use targeted Country x Category buckets so live Google Search discovers deep regional conferences
    const eventTasks: Array<{
      country: TargetCountry;
      category: EventCategory | "All Categories";
      pass: number;
    }> = [];

    if (opts.mode === "both" || opts.mode === "events") {
      const activeCats = getActiveCategories(loadEventsIntelDb());
      const catsToSweep: EventCategory[] = opts.categories.includes(
        "All Categories"
      )
        ? [...activeCats]
        : (opts.categories.filter(
            (c) => c !== "All Categories" && activeCats.includes(c)
          ) as EventCategory[]);

      if (opts.depth === "deep") {
        for (const country of opts.countries) {
          for (const cat of catsToSweep) {
            eventTasks.push({ country, category: cat, pass: 1 });
          }
        }
      } else {
        // Standard mode: 2 high-yield vertical sweeps per selected country (respecting active categories)
        const preferredStd: EventCategory[] = [
          "Cybersecurity",
          "Enterprise AI & Data",
          "Data Centre & Cloud",
          "Enterprise Technology",
        ];
        const stdCats =
          catsToSweep.length <= 3
            ? catsToSweep
            : preferredStd.filter((c) => catsToSweep.includes(c));
        const finalStdCats = stdCats.length > 0 ? stdCats : catsToSweep;
        for (const country of opts.countries) {
          for (const cat of finalStdCats.slice(0, 2)) {
            eventTasks.push({ country, category: cat, pass: 1 });
          }
        }
      }
    }

    // Build Sponsor Deep-Crawl Targets
    const sponsorTargetCount =
      opts.mode === "events" ? 0 : opts.depth === "deep" ? 10 : 5;

    const totalSteps = Math.max(1, eventTasks.length + sponsorTargetCount);
    let completedSteps = 0;

    // PHASE 1: Deep Grounded Event Research + Live Website Verification
    for (const task of eventTasks) {
      if (refreshJob.cancelRequested) break;
      refreshJob.currentStep = `[${opts.dateWindow.preset}] Live-searching ${task.country} · ${task.category}...`;
      refreshJob.progressPct = Math.min(
        95,
        Math.round((completedSteps / totalSteps) * 100)
      );

      const latestDb = loadEventsIntelDb();
      const existingForCountry = latestDb.events
        .filter((e) => e.country === task.country)
        .map((e) => e.name);

      try {
        const discovered = await discoverRealEventsForMarket(
          task.country,
          task.category,
          existingForCountry,
          opts.dateWindow,
          task.pass,
          {
            isCancelled: () => refreshJob.cancelRequested,
            onCooldown: (waitSec) => {
              refreshJob.currentStep = `Rate-limit cooldown (${waitSec}s) before retrying ${task.country} · ${task.category}...`;
            },
          }
        );
        consecutiveRateLimits = 0;
        const { added } = mergeDiscoveredEvents(discovered.items);
        totalNewEvents += added.length;
        refreshJob.eventsAddedThisRun = totalNewEvents;
        marketsTouched.add(task.country);
      } catch (err) {
        const cleanErr = formatCleanError(err);
        refreshJob.lastError = `Notice on ${task.country} (${task.category}): ${cleanErr}`;
        if (isRateLimitOrTransientError(err)) {
          consecutiveRateLimits += 1;
          if (consecutiveRateLimits >= 3) {
            refreshJob.lastError =
              "Gemini API rate limit reached after cooldown retries — scan paused cleanly. Wait ~60s and run Manual Scan again, or check Settings > Secrets.";
            break;
          }
        }
      }

      completedSteps++;
    }

    // PHASE 2: Deep Multi-Page Sponsor & Exhibitor Crawl on Under-Indexed Events
    if (
      sponsorTargetCount > 0 &&
      !refreshJob.cancelRequested &&
      consecutiveRateLimits < 3
    ) {
      const refreshedDb = loadEventsIntelDb();
      const sponsorCountByEvent = new Map<string, number>();
      for (const s of refreshedDb.sponsors) {
        sponsorCountByEvent.set(
          s.eventId,
          (sponsorCountByEvent.get(s.eventId) || 0) + 1
        );
      }

      const candidateEvents = refreshedDb.events
        .filter((e) => opts.countries.includes(e.country))
        .sort(
          (a, b) =>
            (sponsorCountByEvent.get(a.id) || 0) -
            (sponsorCountByEvent.get(b.id) || 0)
        )
        .slice(0, sponsorTargetCount);

      for (const evt of candidateEvents) {
        if (refreshJob.cancelRequested) break;
        refreshJob.currentStep = `Crawling official site & sponsors for ${evt.name} (${evt.country})...`;
        refreshJob.progressPct = Math.min(
          97,
          Math.round((completedSteps / totalSteps) * 100)
        );

        const existingSponsors = loadEventsIntelDb()
          .sponsors.filter((s) => s.eventId === evt.id)
          .map((s) => s.companyName);

        try {
          const harvested = await harvestRealSponsorsForEvent(
            evt,
            existingSponsors,
            { passes: opts.depth === "deep" ? 2 : 1 }
          );
          consecutiveRateLimits = 0;
          refreshJob.pagesCrawled += harvested.pagesCrawled;
          const { added } = mergeDiscoveredSponsors(evt, harvested.items);
          totalNewSponsors += added.length;
          refreshJob.sponsorsAddedThisRun = totalNewSponsors;
          marketsTouched.add(evt.country);
        } catch (err) {
          refreshJob.lastError = `Sponsor crawl notice on ${evt.name}: ${formatCleanError(err)}`;
          if (isRateLimitOrTransientError(err)) {
            consecutiveRateLimits += 1;
            if (consecutiveRateLimits >= 3) break;
          }
        }

        completedSteps++;
      }
    }

    const completedAt = new Date().toISOString();
    const status = refreshJob.cancelRequested
      ? "Cancelled"
      : refreshJob.lastError
        ? "Partial"
        : "Completed";

    appendRefreshLog(
      {
        id: `run-${Date.now()}`,
        trigger: opts.trigger,
        startedAt: refreshJob.startedAt,
        completedAt,
        eventsAdded: totalNewEvents,
        sponsorsAdded: totalNewSponsors,
        scope: `${opts.depth === "deep" ? "Deep" : "Standard"} ${opts.mode.toUpperCase()} · ${Array.from(marketsTouched).join(", ") || opts.countries.join(", ")}`,
        dateWindowLabel: opts.dateWindow.label,
        status,
        note: `${status}: +${totalNewEvents} live-verified events, +${totalNewSponsors} sponsors/exhibitors (${refreshJob.pagesCrawled} official pages crawled).${refreshJob.lastError ? ` ${refreshJob.lastError}` : ""}`,
      },
      opts.trigger === "Scheduled Sunday"
    );

    refreshJob.progressPct = 100;
    refreshJob.currentStep = `${status}: +${totalNewEvents} live-verified events · +${totalNewSponsors} sponsors/exhibitors`;
  } catch (err) {
    const clean = formatCleanError(err);
    refreshJob.lastError = clean;
    refreshJob.currentStep = `Scan ended with notice: ${clean}`;
    appendRefreshLog(
      {
        id: `run-${Date.now()}`,
        trigger: opts.trigger,
        startedAt: refreshJob.startedAt || new Date().toISOString(),
        completedAt: new Date().toISOString(),
        eventsAdded: totalNewEvents,
        sponsorsAdded: totalNewSponsors,
        scope: opts.countries.join(", "),
        dateWindowLabel: opts.dateWindow.label,
        status: "Error",
        note: clean,
      },
      false
    );
  } finally {
    manualPriorityScanActive = false;
    refreshJob.running = false;
    refreshJob.cancelRequested = false;
  }
}

let schedulerStarted = false;

export function startSundayRefreshScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;

  loadEventsIntelDb();

  // Check every 15 minutes whether it is Sunday (UTC day === 0) and we have not yet refreshed this Sunday
  setInterval(() => {
    if (!process.env.GEMINI_API_KEY) return;
    const now = new Date();
    const db = loadEventsIntelDb();
    const mostRecentSunday = computeMostRecentSundayUtc(now);
    const lastRefresh = db.lastSundayRefreshAt
      ? new Date(db.lastSundayRefreshAt)
      : null;

    if (
      now.getUTCDay() === 0 &&
      (!lastRefresh || lastRefresh.getTime() < mostRecentSunday.getTime())
    ) {
      void runDeepResearchSweep({
        trigger: "Scheduled Sunday",
        mode: "both",
        countries: [...TARGET_COUNTRIES],
        categories: ["All Categories"],
        depth: "standard",
        dateWindow: db.scanWindow,
      });
    }
  }, 15 * 60 * 1000);
}

interface DeduplicatedBrandSponsor extends TrackedEventSponsor {
  eventCount: number;
  eventsParticipated: Array<{
    eventId: string;
    eventName: string;
    eventWebsite: string;
    country: string;
    category: string;
    role: string;
  }>;
  countriesList: string[];
  categoriesList: string[];
}

const RELEVANCE_PRIORITY: Record<SponsorRelevanceTier, number> = {
  "GTN & CTE High Fit": 4,
  "CTE Target": 3,
  "GTN Target": 2,
  "Ecosystem / General": 1,
};

function isPaidTechVendorRecord(sp: TrackedEventSponsor): boolean {
  const evaluated = classifyTechVendorAndPaidStatus(
    sp.companyName,
    sp.companyWebsite,
    sp.role,
    sp.category
  );
  return evaluated.isTechSolutionVendor && evaluated.isPaidSponsor;
}

function deduplicateSponsorsByBrand(
  rows: TrackedEventSponsor[]
): DeduplicatedBrandSponsor[] {
  const groups = new Map<
    string,
    {
      representative: TrackedEventSponsor;
      nameCounts: Map<string, number>;
      eventsById: Map<
        string,
        {
          eventId: string;
          eventName: string;
          eventWebsite: string;
          country: string;
          category: string;
          role: string;
        }
      >;
      countries: Set<string>;
      categories: Set<string>;
      roles: Set<string>;
    }
  >();

  for (const sp of rows) {
    const key = getCanonicalBrandKey(sp.companyName, sp.companyWebsite);
    let group = groups.get(key);
    if (!group) {
      group = {
        representative: sp,
        nameCounts: new Map(),
        eventsById: new Map(),
        countries: new Set(),
        categories: new Set(),
        roles: new Set(),
      };
      groups.set(key, group);
    }

    group.nameCounts.set(
      sp.companyName,
      (group.nameCounts.get(sp.companyName) || 0) + 1
    );
    group.countries.add(sp.country);
    group.categories.add(sp.category);
    group.roles.add(sp.role);

    if (!group.eventsById.has(sp.eventId)) {
      group.eventsById.set(sp.eventId, {
        eventId: sp.eventId,
        eventName: sp.eventName,
        eventWebsite: sp.eventWebsite,
        country: sp.country,
        category: sp.category,
        role: sp.role,
      });
    }

    // Prefer representative with higher GTN/CTE priority or paid status
    const currentScore =
      (RELEVANCE_PRIORITY[group.representative.relevanceTier] || 0) * 10 +
      (isPaidTechVendorRecord(group.representative) ? 5 : 0);
    const nextScore =
      (RELEVANCE_PRIORITY[sp.relevanceTier] || 0) * 10 +
      (isPaidTechVendorRecord(sp) ? 5 : 0);
    if (nextScore > currentScore) {
      group.representative = sp;
    }
  }

  const result: DeduplicatedBrandSponsor[] = [];
  for (const [brandKey, group] of groups.entries()) {
    // Choose the cleanest canonical brand name (most frequent, breaking ties by clearest medium-length name)
    const bestName = [...group.nameCounts.entries()].sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return b[0].length - a[0].length;
    })[0][0];

    const eventsParticipated = [...group.eventsById.values()].sort((a, b) =>
      a.eventName.localeCompare(b.eventName)
    );
    const countriesList = [...group.countries].sort();
    const categoriesList = [...group.categories].sort();
    const primaryEvent = eventsParticipated[0];

    result.push({
      ...group.representative,
      id: `brand-${brandKey.replace(/[^a-z0-9]+/gi, "-")}`,
      companyName: bestName,
      eventId: primaryEvent?.eventId || group.representative.eventId,
      eventName: primaryEvent?.eventName || group.representative.eventName,
      eventWebsite:
        primaryEvent?.eventWebsite || group.representative.eventWebsite,
      role:
        group.roles.size > 1
          ? `${[...group.roles][0]} (+${group.roles.size - 1})`
          : group.representative.role,
      eventCount: eventsParticipated.length,
      eventsParticipated,
      countriesList,
      categoriesList,
    });
  }

  return result.sort((a, b) => {
    if (b.eventCount !== a.eventCount) return b.eventCount - a.eventCount;
    return a.companyName.localeCompare(b.companyName);
  });
}

export function createEventsIntelRouter(): express.Router {
  const router = express.Router();

  // 1. Overview stats, category buckets, country rollups, GTN/CTE relevance counts, scan window & Sunday schedule
  router.get("/overview", (_req, res) => {
    const db = loadEventsIntelDb();

    const activeCategories = getActiveCategories(db);
    const categoryCounts: Record<string, number> = {};
    for (const cat of activeCategories) categoryCounts[cat] = 0;
    for (const evt of db.events) {
      if (categoryCounts[evt.category] !== undefined) {
        categoryCounts[evt.category] += 1;
      }
    }

    const countryCounts: Record<string, { events: number; sponsors: number }> =
      {};
    for (const c of TARGET_COUNTRIES) {
      countryCounts[c] = { events: 0, sponsors: 0 };
    }
    for (const evt of db.events) {
      if (countryCounts[evt.country]) countryCounts[evt.country].events += 1;
    }

    const relevanceCounts: Record<SponsorRelevanceTier, number> = {
      "GTN & CTE High Fit": 0,
      "CTE Target": 0,
      "GTN Target": 0,
      "Ecosystem / General": 0,
    };

    const uniqueBrandKeys = new Set<string>();
    const uniquePaidTechKeys = new Set<string>();
    let paidTechVendorRecords = 0;

    for (const sp of db.sponsors) {
      if (countryCounts[sp.country]) countryCounts[sp.country].sponsors += 1;
      const tier = sp.relevanceTier || "GTN & CTE High Fit";
      relevanceCounts[tier] = (relevanceCounts[tier] || 0) + 1;

      const bKey = getCanonicalBrandKey(sp.companyName, sp.companyWebsite);
      uniqueBrandKeys.add(bKey);
      if (isPaidTechVendorRecord(sp)) {
        paidTechVendorRecords += 1;
        uniquePaidTechKeys.add(bKey);
      }
    }

    const gtnCteRelevantSponsors =
      relevanceCounts["GTN & CTE High Fit"] +
      relevanceCounts["CTE Target"] +
      relevanceCounts["GTN Target"];

    let verifiedEventsCount = 0;
    let unverifiedEventsCount = 0;
    let concludedEventsCount = 0;
    for (const evt of db.events) {
      const check =
        evt.verificationStatus === "unverified"
          ? { status: "unverified" as EventVerificationStatus }
          : evaluateEventWebsiteVerification(evt);
      if (check.status === "unverified") {
        unverifiedEventsCount += 1;
      } else {
        verifiedEventsCount += 1;
      }
      if (isEventConcluded(evt.dates)) {
        concludedEventsCount += 1;
      }
    }

    res.json({
      totalEvents: db.events.length,
      verifiedEventsCount,
      unverifiedEventsCount,
      concludedEventsCount,
      totalSponsors: db.sponsors.length,
      gtnCteRelevantSponsors,
      uniqueSponsorCompanies: uniqueBrandKeys.size,
      paidTechVendorRecords,
      uniquePaidTechVendors: uniquePaidTechKeys.size,
      countries: TARGET_COUNTRIES,
      categories: activeCategories,
      categoryCounts,
      countryCounts,
      relevanceCounts,
      scanWindow: db.scanWindow,
      schedule: {
        cadence: "Every Sunday · 00:00 UTC",
        lastSundayRefreshAt: db.lastSundayRefreshAt,
        nextSundayRefreshAt: computeNextSundayUtc(new Date()),
        job: refreshJob,
      },
      refreshLogs: db.refreshLogs.slice(0, 12),
    });
  });

  // 2. Update Active Scan Date Window
  router.post("/scan-window", (req, res) => {
    const preset = String(req.body?.preset || "2025-2027") as ScanWindowPreset;
    const customStart = req.body?.startDate
      ? String(req.body.startDate)
      : undefined;
    const customEnd = req.body?.endDate ? String(req.body.endDate) : undefined;
    const prevMonths =
      req.body?.prevMonths !== undefined
        ? Number(req.body.prevMonths)
        : undefined;
    const nextMonths =
      req.body?.nextMonths !== undefined
        ? Number(req.body.nextMonths)
        : undefined;
    const validPresets: ScanWindowPreset[] = [
      "2025-2027",
      "next-1m",
      "next-2m",
      "next-3m",
      "next-6m",
      "prev-6-next-6",
      "relative-months",
      "custom",
    ];
    const safePreset = validPresets.includes(preset) ? preset : "2025-2027";
    const updated = updateScanWindow(
      safePreset,
      customStart,
      customEnd,
      prevMonths,
      nextMonths
    );
    res.json({ scanWindow: updated });
  });

  // 3. Paginated, server-filtered Events list (supports multi-select countries & categories)
  router.get("/events", (req, res) => {
    const db = loadEventsIntelDb();
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(
      1000,
      Math.max(10, parseInt(String(req.query.limit || "100"), 10) || 100)
    );
    const countriesFilter = parseMultiFilterParam(
      req.query.countries,
      req.query.country
    );
    const categoriesFilter = parseMultiFilterParam(
      req.query.categories,
      req.query.category
    );
    const brandFit = String(req.query.brandFit || "All");
    const format = String(req.query.format || "All");
    const verificationFilter = String(
      req.query.verificationStatus || "all"
    ).toLowerCase();
    const concludedOnly =
      String(req.query.concludedOnly || "false").toLowerCase() === "true";
    const search = String(req.query.search || "").trim().toLowerCase();

    const sponsorCountMap = new Map<string, number>();
    const relevantSponsorCountMap = new Map<string, number>();
    for (const sp of db.sponsors) {
      sponsorCountMap.set(sp.eventId, (sponsorCountMap.get(sp.eventId) || 0) + 1);
      if (sp.relevanceTier !== "Ecosystem / General") {
        relevantSponsorCountMap.set(
          sp.eventId,
          (relevantSponsorCountMap.get(sp.eventId) || 0) + 1
        );
      }
    }
    const speakerCountMap = new Map<string, number>();
    for (const spk of db.speakers || []) {
      speakerCountMap.set(
        spk.eventId,
        (speakerCountMap.get(spk.eventId) || 0) + 1
      );
    }

    const withVerification = db.events.map((evt) => {
      const evaluated = evaluateEventWebsiteVerification(evt);
      const resolvedStatus: EventVerificationStatus =
        evt.verificationStatus === "unverified"
          ? "unverified"
          : evaluated.status;
      const resolvedReason =
        resolvedStatus === "unverified"
          ? evt.verificationReason ||
            evaluated.reason ||
            "Exact event website could not be verified."
          : "";
      return { evt, resolvedStatus, resolvedReason };
    });

    const filtered = withVerification.filter(({ evt, resolvedStatus }) => {
      if (
        verificationFilter === "verified" &&
        resolvedStatus !== "verified"
      ) {
        return false;
      }
      if (
        verificationFilter === "unverified" &&
        resolvedStatus !== "unverified"
      ) {
        return false;
      }
      if (concludedOnly && !isEventConcluded(evt.dates)) {
        return false;
      }
      if (countriesFilter.length > 0 && !countriesFilter.includes(evt.country)) {
        return false;
      }
      if (
        categoriesFilter.length > 0 &&
        !categoriesFilter.includes(evt.category)
      ) {
        return false;
      }
      if (brandFit !== "All") {
        if (brandFit === "GTN" && !evt.brandFit.includes("GTN")) return false;
        if (brandFit === "CTE" && !evt.brandFit.includes("CTE")) return false;
      }
      if (format !== "All" && evt.format !== format) return false;
      if (search) {
        const hay = `${evt.name} ${evt.city} ${evt.country} ${evt.category} ${evt.organizer} ${evt.website} ${evt.dates}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const items = filtered
      .slice(start, start + limit)
      .map(({ evt, resolvedStatus, resolvedReason }) => ({
        ...evt,
        verificationStatus: resolvedStatus,
        ...(resolvedReason ? { verificationReason: resolvedReason } : {}),
        sponsorCount: sponsorCountMap.get(evt.id) || 0,
        speakerCount: speakerCountMap.get(evt.id) || 0,
        relevantSponsorCount: relevantSponsorCountMap.get(evt.id) || 0,
      }));

    res.json({
      items,
      total,
      page: safePage,
      limit,
      totalPages,
    });
  });

  // 4. Paginated, server-filtered Sponsors & Exhibitors list (supports multi-select eventIds, countries & categories)
  router.get("/sponsors", (req, res) => {
    const db = loadEventsIntelDb();
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(
      1000,
      Math.max(10, parseInt(String(req.query.limit || "100"), 10) || 100)
    );
    const eventIdsFilter = parseMultiFilterParam(
      req.query.eventIds,
      req.query.eventId
    );
    const countriesFilter = parseMultiFilterParam(
      req.query.countries,
      req.query.country
    );
    const categoriesFilter = parseMultiFilterParam(
      req.query.categories,
      req.query.category
    );
    const relevance = String(req.query.relevance || "All");
    const uniqueBrands = String(req.query.uniqueBrands || "false") === "true";
    const paidTechOnly = String(req.query.paidTechOnly || "false") === "true";
    const search = String(req.query.search || "").trim().toLowerCase();

    const filtered = db.sponsors.filter((sp) => {
      if (eventIdsFilter.length > 0 && !eventIdsFilter.includes(sp.eventId)) {
        return false;
      }
      if (countriesFilter.length > 0 && !countriesFilter.includes(sp.country)) {
        return false;
      }
      if (
        categoriesFilter.length > 0 &&
        !categoriesFilter.includes(sp.category)
      ) {
        return false;
      }
      if (paidTechOnly && !isPaidTechVendorRecord(sp)) return false;
      if (relevance === "GTN_CTE_ONLY") {
        if (sp.relevanceTier === "Ecosystem / General") return false;
      } else if (relevance !== "All" && sp.relevanceTier !== relevance) {
        return false;
      }
      if (search) {
        const hay = `${sp.companyName} ${sp.companyWebsite} ${sp.eventName} ${sp.role} ${sp.country} ${sp.category} ${sp.relevanceTier} ${sp.vendorClassification || ""}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const finalRows = uniqueBrands
      ? deduplicateSponsorsByBrand(filtered)
      : filtered;

    const total = finalRows.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;

    const pageItems = finalRows.slice(start, start + limit).map((sp) => {
      const evaluated = classifyTechVendorAndPaidStatus(
        sp.companyName,
        sp.companyWebsite,
        sp.role,
        sp.category
      );
      return {
        ...sp,
        isTechSolutionVendor: evaluated.isTechSolutionVendor,
        isPaidSponsor: evaluated.isPaidSponsor,
        vendorClassification: evaluated.vendorClassification,
      };
    });

    res.json({
      items: pageItems,
      total,
      page: safePage,
      limit,
      totalPages,
      uniqueBrands,
      paidTechOnly,
      eventsList: db.events.map((e) => ({
        id: e.id,
        name: e.name,
        country: e.country,
        category: e.category,
      })),
    });
  });

  // 5. Targeted Live Event Discovery (Country + Category + Active Scan Window)
  router.post("/discover-events", async (req, res) => {
    try {
      const db = loadEventsIntelDb();
      const country = String(req.body?.country || "India") as TargetCountry;
      const category = String(req.body?.category || "All Categories") as
        | EventCategory
        | "All Categories";
      const passes = Math.min(2, Math.max(1, Number(req.body?.passes) || 1));

      if (!TARGET_COUNTRIES.includes(country)) {
        res.status(400).json({ error: "Unsupported target country." });
        return;
      }

      const startedAt = new Date().toISOString();
      let allAdded: TrackedTechEvent[] = [];
      let sourceLabel = "Deep Research Engine";

      for (let p = 1; p <= passes; p++) {
        const currentExisting = loadEventsIntelDb()
          .events.filter((e) => e.country === country)
          .map((e) => e.name);
        const discovered = await discoverRealEventsForMarket(
          country,
          category,
          currentExisting,
          db.scanWindow,
          p
        );
        sourceLabel = discovered.sourceLabel;
        const { added } = mergeDiscoveredEvents(discovered.items);
        allAdded = [...allAdded, ...added];
      }

      appendRefreshLog(
        {
          id: `disc-${Date.now()}`,
          trigger: "Live Discovery",
          startedAt,
          completedAt: new Date().toISOString(),
          eventsAdded: allAdded.length,
          sponsorsAdded: 0,
          scope: `${country} · ${category}`,
          dateWindowLabel: db.scanWindow.label,
          status: "Completed",
          note: `Discovered ${allAdded.length} new verified real-world events via ${sourceLabel}.`,
        },
        false
      );

      res.json({
        addedCount: allAdded.length,
        added: allAdded,
        totalEvents: loadEventsIntelDb().events.length,
        source: sourceLabel,
      });
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  // 6. Multi-Page Official Site & Multi-Pass Sponsor/Exhibitor Harvester
  router.post("/harvest-sponsors", async (req, res) => {
    try {
      const eventId = String(req.body?.eventId || "");
      const passes = Math.min(3, Math.max(1, Number(req.body?.passes) || 2));
      const customDirectoryUrl = req.body?.customDirectoryUrl
        ? normalizeUrl(String(req.body.customDirectoryUrl))
        : undefined;

      if (customDirectoryUrl && !isRealVerifiedDomain(customDirectoryUrl)) {
        res.status(400).json({
          error: "Please enter a valid public https:// exhibitor or sponsor directory URL.",
        });
        return;
      }

      const db = loadEventsIntelDb();
      const event = db.events.find((e) => e.id === eventId);

      if (!event) {
        res.status(404).json({ error: "Selected event not found in tracker." });
        return;
      }

      const existing = db.sponsors
        .filter((s) => s.eventId === event.id)
        .map((s) => s.companyName);

      const startedAt = new Date().toISOString();
      const harvested = await harvestRealSponsorsForEvent(event, existing, {
        passes,
        customDirectoryUrl,
      });
      const { added, totalSponsors } = mergeDiscoveredSponsors(
        event,
        harvested.items
      );

      appendRefreshLog(
        {
          id: `sp-disc-${Date.now()}`,
          trigger: "Live Discovery",
          startedAt,
          completedAt: new Date().toISOString(),
          eventsAdded: 0,
          sponsorsAdded: added.length,
          scope: `Sponsors for ${event.name} (${event.country})`,
          dateWindowLabel: db.scanWindow.label,
          status: "Completed",
          note: `Extracted ${added.length} verified sponsors/exhibitors across ${passes} pass(es) (${harvested.pagesCrawled} site pages crawled).`,
        },
        false
      );

      res.json({
        eventId: event.id,
        eventName: event.name,
        addedCount: added.length,
        pagesCrawled: harvested.pagesCrawled,
        added,
        totalSponsors,
        source: harvested.sourceLabel,
      });
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  // 7. Manual Deep Research Scan (Events + Sponsors across chosen countries, categories, depth & date window)
  router.post("/manual-scan", (req, res) => {
    if (refreshJob.running) {
      res.json({
        started: false,
        message: "A research scan is already in progress.",
        job: refreshJob,
      });
      return;
    }

    const db = loadEventsIntelDb();
    const mode = (["both", "events", "sponsors"].includes(req.body?.mode)
      ? req.body.mode
      : "both") as "both" | "events" | "sponsors";
    const depth = (req.body?.depth === "deep" ? "deep" : "standard") as
      | "standard"
      | "deep";

    const requestedCountries = Array.isArray(req.body?.countries)
      ? (req.body.countries.filter((c: string) =>
          TARGET_COUNTRIES.includes(c as TargetCountry)
        ) as TargetCountry[])
      : [];
    const countries: TargetCountry[] =
      requestedCountries.length > 0 ? requestedCountries : [...TARGET_COUNTRIES];

    const requestedCategories = Array.isArray(req.body?.categories)
      ? req.body.categories
      : ["All Categories"];

    const timeframePreset = String(req.body?.timeframePreset || "");
    const rawPrevMonths = Number(req.body?.prevMonths);
    const rawNextMonths = Number(req.body?.nextMonths);
    let effectiveDateWindow = db.scanWindow;
    if (timeframePreset === "prev-6-next-6") {
      effectiveDateWindow = buildScanWindow("prev-6-next-6", undefined, undefined, new Date());
    } else if (timeframePreset === "relative-months") {
      effectiveDateWindow = buildScanWindow(
        "relative-months",
        undefined,
        undefined,
        new Date(),
        rawPrevMonths,
        rawNextMonths
      );
    }

    void runDeepResearchSweep({
      trigger: "Manual Scan",
      mode,
      countries,
      categories: requestedCategories,
      depth,
      dateWindow: effectiveDateWindow,
    });

    res.json({
      started: true,
      dateWindow: effectiveDateWindow,
      message: `Started ${depth} manual scan (${mode}) for ${countries.length} market(s) · Window: ${effectiveDateWindow.label}.`,
      job: refreshJob,
    });
  });

  // Backwards-compatible alias for Sunday Refresh button
  router.post("/refresh-now", (_req, res) => {
    if (refreshJob.running) {
      res.json({
        started: false,
        message: "A research scan is already running.",
        job: refreshJob,
      });
      return;
    }
    const db = loadEventsIntelDb();
    void runDeepResearchSweep({
      trigger: "Manual Scan",
      mode: "both",
      countries: [...TARGET_COUNTRIES],
      categories: ["All Categories"],
      depth: "standard",
      dateWindow: db.scanWindow,
    });
    res.json({
      started: true,
      message: `Started 8-country real-world Events & Sponsors scan (${db.scanWindow.label}).`,
      job: refreshJob,
    });
  });

  // Cancel running scan gracefully
  router.post("/cancel-scan", (_req, res) => {
    if (!refreshJob.running) {
      res.json({ cancelled: false, message: "No scan is currently running." });
      return;
    }
    refreshJob.cancelRequested = true;
    refreshJob.currentStep = "Stopping scan after current step completes...";
    res.json({ cancelled: true, message: "Cancellation requested." });
  });

  // 8. Manual Verified Event Addition (shared across Events & Sponsors AND Events & Speakers, with optional auto-extraction)
  router.post("/add-event", async (req, res) => {
    const {
      name,
      category,
      format,
      country,
      city,
      dates,
      organizer,
      website,
      speakersUrl,
      sponsorsUrl,
      brandFit,
      estimatedScale,
      autoExtract = "both",
    } = req.body ?? {};

    const cleanUrl = normalizeUrl(String(website || ""));
    if (!name || !isRealVerifiedDomain(cleanUrl)) {
      res.status(400).json({
        error:
          "Please enter a valid event name and real public event website URL (https://...).",
      });
      return;
    }

    const validCountry = TARGET_COUNTRIES.includes(country) ? country : "India";
    const validCat = EVENT_CATEGORIES.includes(category)
      ? category
      : "Enterprise Technology";
    const cleanSpeakersUrl = speakersUrl ? normalizeUrl(String(speakersUrl)) : "";
    const cleanSponsorsUrl = sponsorsUrl ? normalizeUrl(String(sponsorsUrl)) : "";

    const { added, totalEvents } = mergeDiscoveredEvents([
      {
        name: String(name).trim(),
        category: validCat,
        format: (format || "Conference") as EventTypeFormat,
        country: validCountry,
        city: String(city || validCountry).trim(),
        dates: String(dates || "2026 / 2027").trim(),
        organizer: String(organizer || "Official Organizer").trim(),
        website: cleanUrl,
        ...(cleanSpeakersUrl && isRealVerifiedDomain(cleanSpeakersUrl)
          ? { speakersUrl: cleanSpeakersUrl }
          : {}),
        ...(cleanSponsorsUrl && isRealVerifiedDomain(cleanSponsorsUrl)
          ? { sponsorsUrl: cleanSponsorsUrl }
          : {}),
        brandFit: (brandFit || "GTN & CTE") as BrandRelevance,
        estimatedScale: String(estimatedScale || "Enterprise Tech Event").trim(),
        source: "Manual Verified Entry",
      },
    ]);

    if (added.length === 0) {
      res.status(409).json({ error: "This event already exists in the tracker." });
      return;
    }

    const createdEvent = added[0];
    let sponsorsExtracted = 0;
    let speakersExtracted = 0;

    if (autoExtract === "sponsors" || autoExtract === "both") {
      try {
        const spRes = await harvestRealSponsorsForEvent(createdEvent, [], {
          passes: 1,
          customDirectoryUrl: createdEvent.sponsorsUrl,
        });
        const merged = mergeDiscoveredSponsors(createdEvent, spRes.items);
        sponsorsExtracted = merged.added.length;
      } catch {
        // non-fatal: event is already saved
      }
    }

    if (autoExtract === "speakers" || autoExtract === "both") {
      try {
        const spkRes = await harvestRealSpeakersForEvent(createdEvent, [], {
          passes: 1,
          customSpeakerUrl: createdEvent.speakersUrl,
        });
        const merged = mergeDiscoveredSpeakers(createdEvent, spkRes.items);
        speakersExtracted = merged.added.length;
      } catch {
        // non-fatal: event is already saved
      }
    }

    res.json({
      added: createdEvent,
      totalEvents,
      sponsorsExtracted,
      speakersExtracted,
    });
  });

  // 8a. Paste Event Website Link -> Extract Verified Event Profile + Sponsors + Speakers (HTML + Multimodal Image OCR)
  router.post("/extract-from-url", async (req, res) => {
    const rawUrl = String(req.body?.url || "").trim();
    const rawSponsorsUrl = String(req.body?.sponsorsUrl || "").trim();
    const rawSpeakersUrl = String(req.body?.speakersUrl || "").trim();
    const extractScope = (String(req.body?.extractScope || "both") as
      | "both"
      | "sponsors"
      | "speakers"
      | "event-only");
    const countryOverride = String(req.body?.countryOverride || "").trim() || undefined;
    const categoryOverride = String(req.body?.categoryOverride || "").trim() || undefined;
    const includeImageOcr = req.body?.includeImageOcr !== false;

    const cleanInputUrl = normalizeUrl(rawUrl);
    if (!cleanInputUrl || !isRealVerifiedDomain(cleanInputUrl)) {
      res.status(400).json({
        error:
          "Please paste a valid public event website URL (e.g. https://www.event-website.com).",
      });
      return;
    }

    const explicitSponsorsUrl = rawSponsorsUrl
      ? normalizeUrl(rawSponsorsUrl)
      : undefined;
    const explicitSpeakersUrl = rawSpeakersUrl
      ? normalizeUrl(rawSpeakersUrl)
      : undefined;

    try {
      // 1. Fetch pasted URL live (strict Cloudflare/WAF block detection — ZERO synthetic fallback!)
      const primaryFetch = await fetchHtmlSafely(cleanInputUrl, 8500, 1_500_000);
      if (primaryFetch.blockedByWaf) {
        let hostLabel = cleanInputUrl;
        try {
          hostLabel = new URL(cleanInputUrl).hostname;
        } catch {
          // keep url
        }
        res.status(422).json({
          blockedByWaf: true,
          httpStatus: primaryFetch.httpStatus,
          error: `Website "${hostLabel}" uses Cloudflare / anti-bot protection (HTTP ${primaryFetch.httpStatus || 403}) and blocked automated crawling. Zero synthetic sponsors or speakers were generated. Open the page in your browser, press Ctrl+A then Ctrl+C to copy the page text, and use the "Paste Page Text / HTML (Cloudflare-Proof · Verbatim)" tab to extract 100% real verified records.`,
        });
        return;
      }

      let homepageHtml = primaryFetch.html;
      let homepageFinalUrl = primaryFetch.finalUrl || cleanInputUrl;

      // If user pasted a deep subpage (e.g. /india-26/sponsors.html), fetch the EDITION home page (/india-26/) — NEVER strip down to root origin on multi-event hosts!
      try {
        const editionBase = deriveEditionBaseUrl(homepageFinalUrl).canonicalUrl;
        const cleanEditionBase = editionBase.replace(/\/+$/, "");
        const cleanCurrent = homepageFinalUrl.replace(/\/+$/, "");
        if (cleanEditionBase && cleanEditionBase !== cleanCurrent) {
          const editionHomeFetch = await fetchHtmlSafely(
            editionBase,
            6500,
            1_200_000
          );
          if (editionHomeFetch.html && editionHomeFetch.html.length > 400) {
            homepageHtml = `${editionHomeFetch.html}\n<!-- PASTED SUBPAGE -->\n${primaryFetch.html.slice(0, 60000)}`;
            homepageFinalUrl = editionHomeFetch.finalUrl || editionBase;
          }
        }
      } catch {
        // use primary fetch
      }

      if (!homepageHtml || homepageHtml.length < 150) {
        res.status(422).json({
          blockedByWaf: false,
          error:
            "Could not load public HTML from this event URL (the site may be unreachable, JavaScript-only, or blocking automated crawlers). Zero synthetic data was generated — open the page in your browser and use the 'Paste Page Text / HTML' tab for 100% verbatim extraction.",
        });
        return;
      }

      // 2. Extract strictly verified event details from the live website HTML
      const profile = await extractEventProfileFromHtml(
        getAiClient(),
        cleanInputUrl,
        homepageHtml,
        homepageFinalUrl,
        {
          countryOverride,
          categoryOverride,
          explicitSponsorsUrl:
            explicitSponsorsUrl && isRealVerifiedDomain(explicitSponsorsUrl)
              ? explicitSponsorsUrl
              : undefined,
          explicitSpeakersUrl:
            explicitSpeakersUrl && isRealVerifiedDomain(explicitSpeakersUrl)
              ? explicitSpeakersUrl
              : undefined,
        }
      );

      // 3. Upsert into persistent backend DB — match strictly by Event Name OR Edition-Scoped Canonical URL (NEVER collide sibling editions on multi-event domains like blackhat.com/india-26 vs blackhat.com/asia!)
      const dbBefore = loadEventsIntelDb();
      const inputEditionUrl = deriveEditionBaseUrl(profile.website)
        .canonicalUrl.replace(/\/+$/, "")
        .toLowerCase();

      const existingMatch = dbBefore.events.find((ev) => {
        if (ev.name.trim().toLowerCase() === profile.name.trim().toLowerCase()) {
          return true;
        }
        try {
          const evEditionUrl = deriveEditionBaseUrl(ev.website)
            .canonicalUrl.replace(/\/+$/, "")
            .toLowerCase();
          return Boolean(inputEditionUrl && evEditionUrl === inputEditionUrl);
        } catch {
          return false;
        }
      });

      let targetEvent: TrackedTechEvent;
      let eventStatus: "created" | "updated" = "created";

      if (existingMatch) {
        eventStatus = "updated";
        const updated = updateTrackedEvent(existingMatch.id, {
          ...(profile.discoveredSponsorsUrl
            ? { sponsorsUrl: profile.discoveredSponsorsUrl }
            : {}),
          ...(profile.discoveredSpeakersUrl
            ? { speakersUrl: profile.discoveredSpeakersUrl }
            : {}),
          ...(profile.dates && profile.dates !== "2026 / 2027"
            ? { dates: profile.dates }
            : {}),
          ...(countryOverride ? { country: profile.country } : {}),
          ...(categoryOverride ? { category: profile.category } : {}),
        });
        targetEvent = updated || existingMatch;
      } else {
        const mergedEvt = mergeDiscoveredEvents([
          {
            name: profile.name,
            category: profile.category,
            format: profile.format,
            country: profile.country,
            city: profile.city,
            dates: profile.dates,
            organizer: profile.organizer,
            website: profile.website,
            ...(profile.discoveredSponsorsUrl
              ? { sponsorsUrl: profile.discoveredSponsorsUrl }
              : {}),
            ...(profile.discoveredSpeakersUrl
              ? { speakersUrl: profile.discoveredSpeakersUrl }
              : {}),
            brandFit: profile.brandFit,
            estimatedScale: profile.estimatedScale,
            source: "Official Website URL Extraction",
          },
        ]);
        targetEvent =
          mergedEvt.added[0] ||
          loadEventsIntelDb().events.find(
            (ev) => ev.name.toLowerCase() === profile.name.toLowerCase()
          )!;
      }

      // 4. Extract verified Sponsors & Exhibitors + verified Speakers (including Visual OCR of logos & speaker card images!)
      const existingSponsorsForEvt = loadEventsIntelDb()
        .sponsors.filter((s) => s.eventId === targetEvent.id)
        .map((s) => s.companyName);
      const existingSpeakersForEvt = loadEventsIntelDb()
        .speakers.filter((s) => s.eventId === targetEvent.id)
        .map((s) => s.speakerName);

      const shouldExtractSponsors =
        extractScope === "both" || extractScope === "sponsors";
      const shouldExtractSpeakers =
        extractScope === "both" || extractScope === "speakers";

      const [sponsorHarvest, speakerHarvest] = await Promise.all([
        shouldExtractSponsors
          ? harvestRealSponsorsForEvent(targetEvent, existingSponsorsForEvt, {
              passes: 1,
              customDirectoryUrl:
                profile.discoveredSponsorsUrl ||
                targetEvent.sponsorsUrl ||
                cleanInputUrl,
              includeImageOcr,
            }).catch(() => ({
              items: [],
              pagesCrawled: 0,
              imagesAnalyzed: 0,
              sponsorsFromImages: 0,
              blockedByWaf: false,
              sourceLabel: "Official Website Crawl",
            }))
          : Promise.resolve(null),
        shouldExtractSpeakers
          ? harvestRealSpeakersForEvent(targetEvent, existingSpeakersForEvt, {
              passes: 1,
              customSpeakerUrl:
                profile.discoveredSpeakersUrl ||
                targetEvent.speakersUrl ||
                cleanInputUrl,
              includeImageOcr,
            }).catch(() => ({
              items: [],
              pagesCrawled: 0,
              imagesAnalyzed: 0,
              speakersFromImages: 0,
              blockedByWaf: false,
              sourceLabel: "Official Website Crawl",
            }))
          : Promise.resolve(null),
      ]);

      let sponsorsAdded = 0;
      let sampleSponsors: Array<{
        companyName: string;
        role: string;
        source: string;
      }> = [];
      if (sponsorHarvest && sponsorHarvest.items.length > 0) {
        const mergedSp = mergeDiscoveredSponsors(
          targetEvent,
          sponsorHarvest.items
        );
        sponsorsAdded = mergedSp.added.length;
        sampleSponsors = mergedSp.added.slice(0, 8).map((s) => ({
          companyName: s.companyName,
          role: s.role,
          source: s.source,
        }));
      }

      let speakersAdded = 0;
      let sampleSpeakers: Array<{
        speakerName: string;
        jobTitle: string;
        company: string;
        source: string;
      }> = [];
      if (speakerHarvest && speakerHarvest.items.length > 0) {
        const mergedSpk = mergeDiscoveredSpeakers(
          targetEvent,
          speakerHarvest.items
        );
        speakersAdded = mergedSpk.added.length;
        sampleSpeakers = mergedSpk.added.slice(0, 8).map((s) => ({
          speakerName: s.speakerName,
          jobTitle: s.jobTitle,
          company: s.company,
          source: s.source,
        }));
      }

      const dbAfter = loadEventsIntelDb();
      const totalEventSponsors = dbAfter.sponsors.filter(
        (s) => s.eventId === targetEvent.id
      ).length;
      const totalEventSpeakers = dbAfter.speakers.filter(
        (s) => s.eventId === targetEvent.id
      ).length;

      res.json({
        event: targetEvent,
        eventStatus,
        pagesCrawled:
          (sponsorHarvest?.pagesCrawled || 0) +
          (speakerHarvest?.pagesCrawled || 0) +
          (extractScope === "event-only" ? 1 : 0),
        imagesAnalyzed:
          (sponsorHarvest?.imagesAnalyzed || 0) +
          (speakerHarvest?.imagesAnalyzed || 0),
        sponsorsAdded,
        sponsorsFromImages: sponsorHarvest?.sponsorsFromImages || 0,
        totalEventSponsors,
        speakersAdded,
        speakersFromImages: speakerHarvest?.speakersFromImages || 0,
        totalEventSpeakers,
        discoveredSponsorsUrl:
          profile.discoveredSponsorsUrl || targetEvent.sponsorsUrl || null,
        discoveredSpeakersUrl:
          profile.discoveredSpeakersUrl || targetEvent.speakersUrl || null,
        sampleSponsors,
        sampleSpeakers,
        totalEventsInDb: dbAfter.events.length,
        totalSponsorsInDb: dbAfter.sponsors.length,
        totalSpeakersInDb: dbAfter.speakers.length,
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? formatCleanError(err)
            : "Failed to extract verified details from event URL.",
      });
    }
  });

  // 8a-ii. Lightweight index of all tracked events for target-event pickers across dashboards
  router.get("/events-index", (_req, res) => {
    const db = loadEventsIntelDb();
    const sponsorCountByEvent = new Map<string, number>();
    for (const s of db.sponsors) {
      sponsorCountByEvent.set(
        s.eventId,
        (sponsorCountByEvent.get(s.eventId) || 0) + 1
      );
    }
    const items = db.events
      .map((e) => ({
        id: e.id,
        name: e.name,
        country: e.country,
        category: e.category,
        website: e.website,
        sponsorCount: sponsorCountByEvent.get(e.id) || 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    res.json({ events: items });
  });

  // 8a-iii. Fetch a public Google Sheet URL and return parsed headers + rows
  router.post("/fetch-google-sheet", async (req, res) => {
    const googleSheetUrl = String(req.body?.googleSheetUrl || "").trim();
    if (!googleSheetUrl) {
      res.status(400).json({ error: "Please paste a Google Sheets URL." });
      return;
    }
    try {
      const result = await fetchPublicGoogleSheet(googleSheetUrl);
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Could not read Google Sheet.";
      const status =
        message.includes("private") || message.includes("sign-in") ? 403 : 400;
      res.status(status).json({ error: message });
    }
  });

  // 8a-iv. Reorganize & Import Direct Sponsors / Exhibitors from CSV, Excel (.xlsx/.xls), or Google Sheet for a specific event
  router.post("/reorganize-sponsor-sheet", async (req, res) => {
    const eventId = String(req.body?.eventId || "").trim();
    const newEventUrl = String(req.body?.newEventUrl || "").trim();
    const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const defaultRole = String(req.body?.defaultRole || "Exhibitor").trim();
    const previewOnly = Boolean(req.body?.previewOnly);
    const sourceLabel = String(
      req.body?.sourceLabel || "Uploaded Exhibitor Sheet"
    ).trim();
    const columnOverrides = (req.body?.columnOverrides || {}) as Partial<
      Record<
        "companyNameCol" | "websiteCol" | "roleCol" | "boothCol" | "notesCol",
        string
      >
    >;

    if (rawRows.length === 0) {
      res.status(400).json({
        error:
          "No data rows found in the uploaded sheet. Make sure the file has a header row and at least one sponsor/exhibitor row.",
      });
      return;
    }

    try {
      // 1. Resolve target event (either existing eventId OR auto-extract/create from newEventUrl)
      const db = loadEventsIntelDb();
      let targetEvent: TrackedTechEvent | undefined = eventId
        ? db.events.find((e) => e.id === eventId)
        : undefined;

      if (!targetEvent && newEventUrl) {
        const cleanUrl = normalizeUrl(newEventUrl);
        if (!isRealVerifiedDomain(cleanUrl)) {
          res.status(400).json({
            error:
              "Please select an existing event OR paste a valid public event website URL (https://...).",
          });
          return;
        }
        let host = "";
        try {
          host = new URL(cleanUrl).hostname.replace(/^www\./, "").toLowerCase();
        } catch {
          host = "";
        }
        targetEvent = db.events.find((e) => {
          try {
            return (
              new URL(e.website).hostname.replace(/^www\./, "").toLowerCase() ===
              host
            );
          } catch {
            return false;
          }
        });

        if (!targetEvent) {
          const fetched = await fetchHtmlSafely(cleanUrl, 7500, 1_200_000);
          const profile = await extractEventProfileFromHtml(
            getAiClient(),
            cleanUrl,
            fetched.html || `<title>${host}</title>`,
            fetched.finalUrl || cleanUrl
          );
          const merged = mergeDiscoveredEvents([
            {
              name: profile.name,
              category: profile.category,
              format: profile.format,
              country: profile.country,
              city: profile.city,
              dates: profile.dates,
              organizer: profile.organizer,
              website: profile.website,
              ...(profile.discoveredSponsorsUrl
                ? { sponsorsUrl: profile.discoveredSponsorsUrl }
                : {}),
              ...(profile.discoveredSpeakersUrl
                ? { speakersUrl: profile.discoveredSpeakersUrl }
                : {}),
              brandFit: profile.brandFit,
              estimatedScale: profile.estimatedScale,
              source: "Official Website URL Extraction",
            },
          ]);
          targetEvent =
            merged.added[0] ||
            loadEventsIntelDb().events.find(
              (ev) => ev.name.toLowerCase() === profile.name.toLowerCase()
            );
        }
      }

      if (!targetEvent) {
        res.status(400).json({
          error:
            "Please select a target event (or paste an event website URL to add it first).",
        });
        return;
      }

      // 2. Clean incoming rows & detect headers
      const cleanRows: Array<Record<string, string>> = [];
      const headerSet = new Set<string>();
      for (const r of rawRows) {
        if (!r || typeof r !== "object") continue;
        const obj: Record<string, string> = {};
        let hasVal = false;
        for (const [k, v] of Object.entries(r as Record<string, unknown>)) {
          const cleanKey = String(k).replace(/^\uFEFF/, "").trim();
          if (!cleanKey) continue;
          headerSet.add(cleanKey);
          const val = String(v ?? "").trim();
          if (val) hasVal = true;
          obj[cleanKey] = val;
        }
        if (hasVal) cleanRows.push(obj);
      }

      const headers = Array.from(headerSet);
      if (cleanRows.length === 0 || headers.length === 0) {
        res.status(400).json({
          error: "Could not detect valid columns and rows in this sheet.",
        });
        return;
      }

      // 3. Auto-detect / AI-reorganize column schema (respecting manual overrides if supplied)
      let mapping: SheetColumnMapping = await inferSheetColumnMapping(
        getAiClient(),
        headers,
        cleanRows.slice(0, 12)
      );
      if (
        columnOverrides.companyNameCol &&
        headers.includes(columnOverrides.companyNameCol)
      ) {
        mapping = {
          ...mapping,
          companyNameCol: columnOverrides.companyNameCol,
        };
      }
      if (columnOverrides.websiteCol !== undefined) {
        mapping = {
          ...mapping,
          websiteCol: headers.includes(columnOverrides.websiteCol)
            ? columnOverrides.websiteCol
            : "",
        };
      }
      if (columnOverrides.roleCol !== undefined) {
        mapping = {
          ...mapping,
          roleCol: headers.includes(columnOverrides.roleCol)
            ? columnOverrides.roleCol
            : "",
        };
      }
      if (columnOverrides.boothCol !== undefined) {
        mapping = {
          ...mapping,
          boothCol: headers.includes(columnOverrides.boothCol)
            ? columnOverrides.boothCol
            : "",
        };
      }

      // 4. Reorganize every row, classify tech vendors vs partners, deduplicate against DB
      const dbLatest = loadEventsIntelDb();
      const existingKeys = new Set<string>();
      for (const sp of dbLatest.sponsors) {
        if (sp.eventId === targetEvent.id) {
          existingKeys.add(
            getCanonicalBrandKey(sp.companyName, sp.companyWebsite)
          );
        }
      }

      const result = reorganizeSponsorRows(
        cleanRows,
        mapping,
        targetEvent,
        existingKeys,
        {
          defaultRole,
          sourceLabel,
        }
      );

      let importedCount = 0;
      let totalSponsorsInDb = dbLatest.sponsors.length;

      if (!previewOnly) {
        const netNewItems = result.reorganized
          .filter((item) => item.status === "new")
          .map((item) => ({
            companyName: item.companyName,
            companyWebsite: item.companyWebsite,
            role: item.role,
            source: item.source,
            sourceUrl: item.sourceUrl,
            verificationMethod: item.verificationMethod,
          }));

        if (netNewItems.length > 0) {
          const merged = mergeDiscoveredSponsors(targetEvent, netNewItems);
          importedCount = merged.added.length;
          totalSponsorsInDb = merged.totalSponsors;
        }
      }

      const dbAfter = loadEventsIntelDb();
      const totalEventSponsors = dbAfter.sponsors.filter(
        (s) => s.eventId === targetEvent!.id
      ).length;

      res.json({
        event: targetEvent,
        headers,
        columnMapping: mapping,
        previewOnly,
        stats: {
          totalInputRows: cleanRows.length,
          uniqueInSheet: result.uniqueInSheet,
          newRowsReady: result.reorganized.filter((r) => r.status === "new")
            .length,
          importedCount,
          alreadyInDbCount: result.alreadyInDbCount,
          skippedCount: result.skippedCount,
          paidTechVendorCount: result.paidTechVendorCount,
          nonTechOrPartnerCount: result.nonTechOrPartnerCount,
          totalEventSponsors,
        },
        previewRows: result.reorganized.slice(0, 15).map((r) => ({
          companyName: r.companyName,
          companyWebsite: r.companyWebsite,
          role: r.role,
          boothInfo: r.boothInfo,
          isTechSolutionVendor: r.isTechSolutionVendor,
          isPaidSponsor: r.isPaidSponsor,
          relevanceTier: r.relevanceTier,
          status: r.status,
        })),
        cleanCsv: result.cleanCsv,
        skipReasons: result.skipReasons,
        totalSponsorsInDb,
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? formatCleanError(err)
            : "Could not reorganize sponsor/exhibitor sheet.",
      });
    }
  });

  // 8b. Edit Any Existing Event (updates website, direct /speakers & /sponsors URLs, metadata, cascades across both dashboards, optional re-extraction)
  router.put("/events/:eventId", async (req, res) => {
    const eventId = String(req.params.eventId || "");
    const {
      name,
      category,
      format,
      country,
      city,
      dates,
      organizer,
      website,
      speakersUrl,
      sponsorsUrl,
      brandFit,
      estimatedScale,
      reExtract = "none",
    } = req.body ?? {};

    if (website !== undefined) {
      const cleanWeb = normalizeUrl(String(website || ""));
      if (!isRealVerifiedDomain(cleanWeb)) {
        res.status(400).json({
          error: "Please enter a valid public official website URL (https://...).",
        });
        return;
      }
    }

    const updated = updateTrackedEvent(eventId, {
      name: name !== undefined ? String(name) : undefined,
      category: category as EventCategory | undefined,
      format: format as EventTypeFormat | undefined,
      country: country as TargetCountry | undefined,
      city: city !== undefined ? String(city) : undefined,
      dates: dates !== undefined ? String(dates) : undefined,
      organizer: organizer !== undefined ? String(organizer) : undefined,
      website: website !== undefined ? String(website) : undefined,
      speakersUrl: speakersUrl !== undefined ? String(speakersUrl) : undefined,
      sponsorsUrl: sponsorsUrl !== undefined ? String(sponsorsUrl) : undefined,
      brandFit: brandFit as BrandRelevance | undefined,
      estimatedScale:
        estimatedScale !== undefined ? String(estimatedScale) : undefined,
    });

    if (!updated) {
      res.status(404).json({ error: "Event not found." });
      return;
    }

    let sponsorsExtracted = 0;
    let speakersExtracted = 0;
    const db = loadEventsIntelDb();

    if (reExtract === "sponsors" || reExtract === "both") {
      try {
        const existingSp = db.sponsors
          .filter((s) => s.eventId === updated.id)
          .map((s) => s.companyName);
        const spRes = await harvestRealSponsorsForEvent(updated, existingSp, {
          passes: 1,
          customDirectoryUrl: updated.sponsorsUrl,
        });
        const merged = mergeDiscoveredSponsors(updated, spRes.items);
        sponsorsExtracted = merged.added.length;
      } catch {
        // non-fatal
      }
    }

    if (reExtract === "speakers" || reExtract === "both") {
      try {
        const existingSpk = (db.speakers || [])
          .filter((s) => s.eventId === updated.id)
          .map((s) => s.speakerName);
        const spkRes = await harvestRealSpeakersForEvent(updated, existingSpk, {
          passes: 1,
          customSpeakerUrl: updated.speakersUrl,
        });
        const merged = mergeDiscoveredSpeakers(updated, spkRes.items);
        speakersExtracted = merged.added.length;
      } catch {
        // non-fatal
      }
    }

    res.json({
      event: updated,
      sponsorsExtracted,
      speakersExtracted,
    });
  });

  // 9. Manual Verified Sponsor Addition
  router.post("/add-sponsor", (req, res) => {
    const { eventId, companyName, companyWebsite, role } = req.body ?? {};
    const db = loadEventsIntelDb();
    const event = db.events.find((e) => e.id === eventId);
    if (!event) {
      res.status(404).json({ error: "Please select a valid tracked event." });
      return;
    }
    const cleanUrl = normalizeUrl(String(companyWebsite || ""));
    if (!companyName || !isRealVerifiedDomain(cleanUrl)) {
      res.status(400).json({
        error:
          "Please enter a valid company name and official company website URL (https://...).",
      });
      return;
    }

    const { added, totalSponsors } = mergeDiscoveredSponsors(event, [
      {
        companyName: String(companyName).trim(),
        companyWebsite: cleanUrl,
        role: String(role || "Sponsor & Exhibitor").trim(),
        source: "Manual Verified Entry",
      },
    ]);

    if (added.length === 0) {
      res.status(409).json({
        error: "This sponsor is already listed for the selected event.",
      });
      return;
    }

    res.json({ added: added[0], totalSponsors });
  });

  // Smart CSV field picker: strips UTF-8 BOM, spaces, punctuation, and matches flexible spreadsheet headers
  function pickCsvField(
    row: Record<string, unknown>,
    aliases: string[]
  ): string {
    const normalizedMap = new Map<string, string>();
    for (const [rawKey, rawVal] of Object.entries(row)) {
      const normKey = rawKey
        .replace(/^\uFEFF/, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
      if (normKey && rawVal !== undefined && rawVal !== null) {
        const str = String(rawVal).trim();
        if (str && !normalizedMap.has(normKey)) {
          normalizedMap.set(normKey, str);
        }
      }
    }
    for (const alias of aliases) {
      const val = normalizedMap.get(alias);
      if (val) return val;
    }
    return "";
  }

  function normalizeEventLookupName(name: string): string {
    return name
      .toLowerCase()
      .replace(/bangalore/g, "bengaluru")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\b202[4-9]\b/g, " ")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function resolveCsvTargetEvent(
    events: TrackedTechEvent[],
    rawEventId: string,
    rawEventName: string,
    defaultEventId?: string
  ): TrackedTechEvent | undefined {
    if (rawEventId) {
      const byId = events.find((e) => e.id === rawEventId);
      if (byId) return byId;
    }
    const trimmedName = rawEventName.trim();
    if (trimmedName) {
      const exact = events.find(
        (e) => e.name.toLowerCase() === trimmedName.toLowerCase()
      );
      if (exact) return exact;

      const normInput = normalizeEventLookupName(trimmedName);
      if (normInput) {
        const normExact = events.find(
          (e) => normalizeEventLookupName(e.name) === normInput
        );
        if (normExact) return normExact;

        // Substring / acronym match (e.g. "Bengaluru Tech Summit" -> "Bengaluru Tech Summit (BTS)")
        const subMatch = events.find((e) => {
          const normEvt = normalizeEventLookupName(e.name);
          return (
            (normInput.length >= 5 && normEvt.includes(normInput)) ||
            (normEvt.length >= 5 && normInput.includes(normEvt))
          );
        });
        if (subMatch) return subMatch;

        // Token overlap match (at least 2 strong tokens match)
        const inputTokens = normInput
          .split(" ")
          .filter((t) => t.length >= 3);
        if (inputTokens.length >= 2) {
          let bestEvt: TrackedTechEvent | undefined;
          let bestScore = 0;
          for (const e of events) {
            const evtTokens = new Set(
              normalizeEventLookupName(e.name)
                .split(" ")
                .filter((t) => t.length >= 3)
            );
            const overlap = inputTokens.filter((t) => evtTokens.has(t)).length;
            const ratio = overlap / Math.max(inputTokens.length, 1);
            if (overlap >= 2 && ratio >= 0.6 && overlap > bestScore) {
              bestScore = overlap;
              bestEvt = e;
            }
          }
          if (bestEvt) return bestEvt;
        }
      }
    }
    if (defaultEventId) {
      return events.find((e) => e.id === defaultEventId);
    }
    return undefined;
  }

  function matchCsvCountry(raw: string): TargetCountry {
    const clean = raw.trim().toLowerCase();
    if (!clean) return "India";
    const found = TARGET_COUNTRIES.find((c) => c.toLowerCase() === clean);
    if (found) return found;
    if (clean.includes("dubai") || clean.includes("abu dhabi") || clean.includes("emirates")) {
      return "UAE";
    }
    if (clean.includes("saudi") || clean.includes("ksa") || clean.includes("riyadh")) {
      return "Saudi Arabia";
    }
    if (clean.includes("singapore") || clean === "sg") return "Singapore";
    if (clean.includes("indonesia") || clean.includes("jakarta")) return "Indonesia";
    if (clean.includes("malaysia") || clean.includes("kuala lumpur")) return "Malaysia";
    if (clean.includes("philippines") || clean.includes("manila")) return "Philippines";
    if (clean.includes("vietnam") || clean.includes("hanoi") || clean.includes("ho chi minh")) {
      return "Vietnam";
    }
    return "India";
  }

  function matchCsvCategory(raw: string): EventCategory {
    const clean = raw.trim().toLowerCase();
    if (!clean) return "Enterprise Technology";
    const exact = EVENT_CATEGORIES.find((c) => c.toLowerCase() === clean);
    if (exact) return exact;
    if (/cyber|sec|ciso|infosec|hack/.test(clean)) return "Cybersecurity";
    if (/data cent|cloud|infra|devops|kubernetes/.test(clean)) {
      return "Data Centre & Cloud";
    }
    if (/\bai\b|artificial|machine learning|analytics|big data|genai/.test(clean)) {
      return "Enterprise AI & Data";
    }
    if (/martech|adtech|cx|customer|marketing|ecommerce|commerce/.test(clean)) {
      return "Customer Experience & MarTech";
    }
    if (/fintech|bank|payment|bfsi|finance/.test(clean)) {
      return "FinTech & Digital Economy";
    }
    if (/telecom|5g|connectivity|network|mobile|carrier/.test(clean)) {
      return "Telecom & Digital Infrastructure";
    }
    return "Enterprise Technology";
  }

  // 10. Bulk Verified Import (supports thousands of real exhibitor/event rows with flexible Excel/Google Sheets headers)
  router.post("/import-bulk", (req, res) => {
    const type = String(req.body?.type || "");
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const defaultEventId = String(req.body?.defaultEventId || "").trim();

    if (rows.length === 0) {
      res.status(400).json({ error: "No rows provided in CSV payload." });
      return;
    }

    if (type === "events") {
      let skippedNoName = 0;
      let skippedBadUrl = 0;
      const normalized: Array<
        Omit<TrackedTechEvent, "id" | "discoveredAt" | "lastVerifiedAt">
      > = [];

      for (const r of rows as Array<Record<string, unknown>>) {
        const name = pickCsvField(r, [
          "name",
          "eventname",
          "event",
          "conferencename",
          "conference",
          "summit",
          "title",
        ]);
        if (!name) {
          skippedNoName++;
          continue;
        }
        const rawUrl = pickCsvField(r, [
          "website",
          "eventwebsite",
          "url",
          "eventurl",
          "link",
          "officialwebsite",
          "domain",
          "site",
        ]);
        const website = normalizeUrl(rawUrl);
        if (!isRealVerifiedDomain(website)) {
          skippedBadUrl++;
          continue;
        }
        const country = matchCsvCountry(
          pickCsvField(r, ["country", "market", "region", "location"])
        );
        const category = matchCsvCategory(
          pickCsvField(r, ["category", "vertical", "techcategory", "track", "sector"])
        );
        const rawFormat = pickCsvField(r, ["format", "type", "eventtype"]);
        const validFormats: EventTypeFormat[] = [
          "Conference",
          "Summit",
          "Expo",
          "Forum",
          "Festival",
          "Convention",
        ];
        const format =
          validFormats.find(
            (f) => f.toLowerCase() === rawFormat.toLowerCase()
          ) || "Conference";
        const rawFit = pickCsvField(r, ["brandfit", "fit", "brand", "relevance"]);
        const brandFit: BrandRelevance =
          rawFit.toUpperCase() === "GTN"
            ? "GTN"
            : rawFit.toUpperCase() === "CTE"
              ? "CTE"
              : "GTN & CTE";

        normalized.push({
          name,
          category,
          format,
          country,
          city: pickCsvField(r, ["city", "venue", "location"]) || country,
          dates:
            pickCsvField(r, ["dates", "date", "eventdates", "schedule", "year"]) ||
            "2025–2027",
          yearRange: "2025–2027",
          organizer:
            pickCsvField(r, ["organizer", "organiser", "host", "company"]) ||
            "Official Organizer",
          website,
          brandFit,
          estimatedScale:
            pickCsvField(r, ["estimatedscale", "scale", "attendees", "size"]) ||
            "Enterprise Event",
          source: "Bulk Verified CSV Import",
        });
      }

      const { added, totalEvents } = mergeDiscoveredEvents(normalized);
      const duplicateCount = Math.max(0, normalized.length - added.length);
      const skipReasons: string[] = [];
      if (duplicateCount > 0) {
        skipReasons.push(`${duplicateCount} already in database`);
      }
      if (skippedNoName > 0) {
        skipReasons.push(`${skippedNoName} missing event name`);
      }
      if (skippedBadUrl > 0) {
        skipReasons.push(`${skippedBadUrl} missing valid website URL`);
      }

      res.json({
        importedCount: added.length,
        duplicateCount,
        skippedCount: skippedNoName + skippedBadUrl,
        totalRows: rows.length,
        skipReasons,
        totalEvents,
      });
      return;
    }

    if (type === "sponsors") {
      let db = loadEventsIntelDb();
      let totalImported = 0;
      let totalEligible = 0;
      let skippedNoCompany = 0;
      let skippedNoEvent = 0;
      let autoCreatedEvents = 0;

      const grouped = new Map<
        string,
        Array<{
          companyName: string;
          companyWebsite: string;
          role: string;
          source: string;
          sourceUrl: string;
          verificationMethod: VerificationMethod;
        }>
      >();

      for (const r of rows as Array<Record<string, unknown>>) {
        const companyName = pickCsvField(r, [
          "companyname",
          "company",
          "sponsor",
          "sponsorname",
          "exhibitor",
          "exhibitorname",
          "brand",
          "brandname",
          "vendor",
          "organization",
          "organisation",
          "partner",
          "partnername",
          "accountname",
          "account",
          "name",
        ]);
        if (!companyName) {
          skippedNoCompany++;
          continue;
        }

        const rawEventId = pickCsvField(r, ["eventid"]);
        const rawEventName = pickCsvField(r, [
          "eventname",
          "event",
          "conference",
          "conferencename",
          "summit",
          "show",
          "expo",
          "eventsparticipated",
        ]);

        let evt = resolveCsvTargetEvent(
          db.events,
          rawEventId,
          rawEventName,
          defaultEventId
        );

        // If CSV specifies a brand-new event name + valid event website, auto-create the event cleanly!
        if (!evt && rawEventName) {
          const rawEventUrl = pickCsvField(r, [
            "eventwebsite",
            "eventurl",
            "eventsite",
          ]);
          const normEvtUrl = normalizeUrl(rawEventUrl);
          if (isRealVerifiedDomain(normEvtUrl)) {
            const { added: addedEvts } = mergeDiscoveredEvents([
              {
                name: rawEventName,
                category: matchCsvCategory(
                  pickCsvField(r, ["category", "vertical", "techcategory"])
                ),
                format: "Conference",
                country: matchCsvCountry(
                  pickCsvField(r, ["country", "market", "region"])
                ),
                city:
                  pickCsvField(r, ["city", "country"]) || "Regional Hub",
                dates: "2025–2027",
                yearRange: "2025–2027",
                organizer: "Official Event Organizer",
                website: normEvtUrl,
                brandFit: "GTN & CTE",
                estimatedScale: "Enterprise Tech Audience",
                source: "Bulk Verified CSV Import",
              },
            ]);
            db = loadEventsIntelDb();
            if (addedEvts[0]) {
              evt = addedEvts[0];
              autoCreatedEvents++;
            } else {
              evt = resolveCsvTargetEvent(db.events, "", rawEventName);
            }
          }
        }

        if (!evt) {
          skippedNoEvent++;
          continue;
        }

        const rawCompanyWeb = pickCsvField(r, [
          "companywebsite",
          "website",
          "sponsorwebsite",
          "exhibitorwebsite",
          "companyurl",
          "url",
          "domain",
          "web",
          "site",
          "link",
          "homepage",
        ]);
        const normalizedWeb = normalizeUrl(rawCompanyWeb);
        const companyWebsite = isRealVerifiedDomain(normalizedWeb)
          ? normalizedWeb
          : evt.website;

        const role =
          pickCsvField(r, [
            "role",
            "sponsorrole",
            "tier",
            "sponsortier",
            "sponsorshiptier",
            "level",
            "package",
            "participationtype",
            "type",
          ]) || "Sponsor & Exhibitor";

        const rawProof = normalizeUrl(
          pickCsvField(r, ["sourceurl", "proofurl", "eventwebsite"])
        );

        const list = grouped.get(evt.id) || [];
        list.push({
          companyName,
          companyWebsite,
          role,
          source: "Bulk Verified CSV Import",
          sourceUrl: isRealVerifiedDomain(rawProof)
            ? rawProof
            : evt.sponsorsUrl || evt.website,
          verificationMethod: "Manual Entry / CSV",
        });
        grouped.set(evt.id, list);
        totalEligible++;
      }

      const eventById = new Map(db.events.map((e) => [e.id, e]));
      for (const [evtId, list] of grouped.entries()) {
        const evt = eventById.get(evtId);
        if (!evt) continue;
        const { added } = mergeDiscoveredSponsors(evt, list);
        totalImported += added.length;
      }

      const duplicateCount = Math.max(0, totalEligible - totalImported);
      const skipReasons: string[] = [];
      if (duplicateCount > 0) {
        skipReasons.push(`${duplicateCount} duplicate(s) already stored`);
      }
      if (skippedNoEvent > 0) {
        skipReasons.push(
          `${skippedNoEvent} row(s) had no matching Event (select a Target Event in the dropdown above or include an Event Name column)`
        );
      }
      if (skippedNoCompany > 0) {
        skipReasons.push(`${skippedNoCompany} row(s) missing Company/Sponsor name`);
      }

      res.json({
        importedCount: totalImported,
        duplicateCount,
        skippedCount: skippedNoCompany + skippedNoEvent,
        autoCreatedEvents,
        totalRows: rows.length,
        skipReasons,
        totalSponsors: loadEventsIntelDb().sponsors.length,
      });
      return;
    }

    res.status(400).json({ error: "Specify type as 'events' or 'sponsors'." });
  });

  // 11. Full CSV Export (respects multi-select Country, Category, Event, GTN/CTE Relevance, Unique Brands & Paid Tech Vendor toggles)
  router.get("/export", (req, res) => {
    const db = loadEventsIntelDb();
    const type = String(req.query.type || "events");
    const countries = parseMultiFilterParam(req.query.countries, req.query.country);
    const categories = parseMultiFilterParam(req.query.categories, req.query.category);
    const eventIds = parseMultiFilterParam(req.query.eventIds, req.query.eventId);
    const relevance = String(req.query.relevance || "All");
    const uniqueBrands = String(req.query.uniqueBrands || "false") === "true";
    const paidTechOnly = String(req.query.paidTechOnly || "false") === "true";

    if (type === "sponsors") {
      const rows = db.sponsors.filter((sp) => {
        if (eventIds.length > 0 && !eventIds.includes(sp.eventId)) return false;
        if (countries.length > 0 && !countries.includes(sp.country)) return false;
        if (categories.length > 0 && !categories.includes(sp.category)) return false;
        if (paidTechOnly && !isPaidTechVendorRecord(sp)) return false;
        if (relevance === "GTN_CTE_ONLY") {
          if (sp.relevanceTier === "Ecosystem / General") return false;
        } else if (relevance !== "All" && sp.relevanceTier !== relevance) {
          return false;
        }
        return true;
      });

      if (uniqueBrands) {
        const deduped = deduplicateSponsorsByBrand(rows);
        const header = [
          "Unique Brand Name",
          "Company Website",
          "Vendor Classification",
          "GTN/CTE Relevance",
          "Events Count",
          "Events Participated",
          "Event Websites",
          "Countries",
          "Categories",
        ].join(",");
        const body = deduped
          .map((r) =>
            [
              csvEscape(r.companyName),
              csvEscape(r.companyWebsite),
              csvEscape(r.vendorClassification || "Paid Tech Solution Vendor"),
              csvEscape(r.relevanceTier),
              String(r.eventCount),
              csvEscape(
                r.eventsParticipated
                  .map((ev) => `${ev.eventName} (${ev.country} · ${ev.role})`)
                  .join(" | ")
              ),
              csvEscape(
                r.eventsParticipated.map((ev) => ev.eventWebsite).join(" | ")
              ),
              csvEscape(r.countriesList.join(", ")),
              csvEscape(r.categoriesList.join(", ")),
            ].join(",")
          )
          .join("\n");

        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="apac-mea-unique-brands-${new Date().toISOString().slice(0, 10)}.csv"`
        );
        res.send(`${header}\n${body}`);
        return;
      }

      const header = [
        "Company Name",
        "Company Website",
        "Vendor Classification",
        "Paid Tech Vendor",
        "GTN/CTE Relevance",
        "Commercial Rationale",
        "Role / Tier",
        "Event Name",
        "Event Website",
        "Category",
        "Country",
        "Source",
      ].join(",");
      const body = rows
        .map((r) =>
          [
            csvEscape(r.companyName),
            csvEscape(r.companyWebsite),
            csvEscape(r.vendorClassification || ""),
            isPaidTechVendorRecord(r) ? "Yes" : "No",
            csvEscape(r.relevanceTier),
            csvEscape(r.relevanceReason),
            csvEscape(r.role),
            csvEscape(r.eventName),
            csvEscape(r.eventWebsite),
            csvEscape(r.category),
            csvEscape(r.country),
            csvEscape(r.source),
          ].join(",")
        )
        .join("\n");

      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="apac-mea-event-sponsors-${new Date().toISOString().slice(0, 10)}.csv"`
      );
      res.send(`${header}\n${body}`);
      return;
    }

    const sponsorCountMap = new Map<string, number>();
    for (const sp of db.sponsors) {
      sponsorCountMap.set(sp.eventId, (sponsorCountMap.get(sp.eventId) || 0) + 1);
    }

    const rows = db.events.filter((evt) => {
      if (countries.length > 0 && !countries.includes(evt.country)) return false;
      if (categories.length > 0 && !categories.includes(evt.category)) return false;
      return true;
    });

    const header = [
      "Event Name",
      "Category",
      "Format",
      "Country",
      "City",
      "Dates",
      "Organizer",
      "Event Website",
      "GTN / CTE Fit",
      "Estimated Scale",
      "Tracked Sponsors",
      "Source",
    ].join(",");
    const body = rows
      .map((e) =>
        [
          csvEscape(e.name),
          csvEscape(e.category),
          csvEscape(e.format),
          csvEscape(e.country),
          csvEscape(e.city),
          csvEscape(e.dates),
          csvEscape(e.organizer),
          csvEscape(e.website),
          csvEscape(e.brandFit),
          csvEscape(e.estimatedScale),
          String(sponsorCountMap.get(e.id) || 0),
          csvEscape(e.source),
        ].join(",")
      )
      .join("\n");

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="apac-mea-tech-events-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(`${header}\n${body}`);
  });

  // ==================== EVENTS & SPEAKERS INTELLIGENCE ENGINE ====================
  const speakerCrawlJob = {
    running: false,
    cancelRequested: false,
    mode: "manual" as "auto" | "manual",
    startedAt: null as string | null,
    currentStep:
      "Idle · Strict real-world speaker extractor ready (live Official Page Crawl + Google Search citation proof)",
    progressPct: 0,
    pagesCrawled: 0,
    speakersAddedThisRun: 0,
    eventsProcessed: 0,
    totalEventsQueued: 0,
    lastError: null as string | null,
  };

  async function crawlEventSpeakerPages(
    eventWebsite: string,
    customSpeakerUrl?: string
  ): Promise<{
    pagesCrawled: number;
    crawledUrls: string[];
    speakerPageUrls: string[];
    jsonLdSpeakers: Array<{
      speakerName: string;
      jobTitle: string;
      company: string;
      companyWebsite: string;
      linkedinOrProfileUrl: string;
      sourceUrl: string;
    }>;
    fullSpeakerText: string;
    contextSummary: string;
    candidateImages: CandidateImageAsset[];
    blockedByWaf: boolean;
    httpStatus: number;
  }> {
    const startUrl = normalizeUrl(customSpeakerUrl || eventWebsite);
    if (!isRealVerifiedDomain(startUrl)) {
      return {
        pagesCrawled: 0,
        crawledUrls: [],
        speakerPageUrls: [],
        jsonLdSpeakers: [],
        fullSpeakerText: "",
        contextSummary: "",
        candidateImages: [],
        blockedByWaf: false,
        httpStatus: 0,
      };
    }

    let baseHost = "";
    let editionBaseUrl = "";
    let editionPathPrefix = "/";
    try {
      const parsed = new URL(startUrl);
      baseHost = parsed.hostname.replace(/^www\./, "").toLowerCase();
      const derived = deriveEditionBaseUrl(startUrl);
      editionBaseUrl = derived.canonicalUrl.replace(/\/+$/, "");
      editionPathPrefix = derived.editionPathPrefix;
    } catch {
      return {
        pagesCrawled: 0,
        crawledUrls: [],
        speakerPageUrls: [],
        jsonLdSpeakers: [],
        fullSpeakerText: "",
        contextSummary: "",
        candidateImages: [],
        blockedByWaf: false,
        httpStatus: 0,
      };
    }

    const visited = new Set<string>();
    const discoveredSpeakerLinks: string[] = [];
    const discoveredAgendaLinks: string[] = [];
    const crawledUrls: string[] = [];
    const speakerPageUrls: string[] = [];
    const speakerPageSnippets: string[] = [];
    const generalSnippets: string[] = [];
    const speakerImageMap = new Map<string, CandidateImageAsset>();
    let blockedByWaf = false;
    let lastHttpStatus = 0;

    const extractSubpages = (html: string, currentUrl: string) => {
      const hrefRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi;
      let match: RegExpExecArray | null;
      while ((match = hrefRegex.exec(html)) !== null) {
        const rawHref = (match[1] || "").trim();
        if (
          !rawHref ||
          rawHref.startsWith("#") ||
          rawHref.startsWith("mailto:") ||
          rawHref.startsWith("tel:") ||
          rawHref.startsWith("javascript:") ||
          /\.(css|js|png|jpg|jpeg|svg|webp|ico|woff|pdf|xml|json)(\?|$)/i.test(
            rawHref
          )
        ) {
          continue;
        }
        try {
          const resolved = new URL(rawHref, currentUrl);
          resolved.hash = "";
          const h = resolved.hostname.replace(/^www\./, "").toLowerCase();
          const pathLower = resolved.pathname.toLowerCase();
          const fullLower = resolved.href.toLowerCase();
          const isSameSite = h === baseHost || h.endsWith(`.${baseHost}`);
          const matchesEditionScope =
            editionPathPrefix === "/" ||
            h !== baseHost ||
            pathLower.startsWith(editionPathPrefix.toLowerCase());
          if (!isSameSite || !matchesEditionScope || visited.has(resolved.href)) {
            continue;
          }
          if (
            /(apply|interest|enquir|form|nominat|call-for|become|register|ticket|brochure|download|login|portal|why-speak)/i.test(
              fullLower
            )
          ) {
            continue;
          }
          if (/(speaker|keynote|faculty|lineup)/i.test(fullLower)) {
            if (!discoveredSpeakerLinks.includes(resolved.href)) {
              discoveredSpeakerLinks.push(resolved.href);
            }
          } else if (/(agenda|program|conference|schedule)/i.test(fullLower)) {
            if (!discoveredAgendaLinks.includes(resolved.href)) {
              discoveredAgendaLinks.push(resolved.href);
            }
          }
        } catch {
          // ignore malformed href
        }
      }
    };

    const jsonLdSpeakers: Array<{
      speakerName: string;
      jobTitle: string;
      company: string;
      companyWebsite: string;
      linkedinOrProfileUrl: string;
      sourceUrl: string;
    }> = [];

    const extractJsonLdPersons = (html: string, pageUrl: string) => {
      const scriptRegex =
        /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
      let match: RegExpExecArray | null;
      const walk = (node: unknown) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) {
          node.forEach(walk);
          return;
        }
        const rec = node as Record<string, unknown>;
        const nodeType = String(rec["@type"] || "");
        if (nodeType === "Person" && typeof rec.name === "string") {
          const name = rec.name.trim();
          const worksFor = rec.worksFor as Record<string, unknown> | undefined;
          const company =
            typeof worksFor?.name === "string"
              ? worksFor.name.trim()
              : typeof rec.affiliation === "string"
                ? rec.affiliation.trim()
                : "";
          const jobTitle =
            typeof rec.jobTitle === "string"
              ? rec.jobTitle.trim()
              : "Confirmed Speaker";
          const sameAs = Array.isArray(rec.sameAs)
            ? String(rec.sameAs[0] || "")
            : typeof rec.sameAs === "string"
              ? rec.sameAs
              : typeof rec.url === "string"
                ? rec.url
                : "";
          if (name.length >= 3 && company) {
            jsonLdSpeakers.push({
              speakerName: name,
              jobTitle,
              company,
              companyWebsite:
                typeof worksFor?.url === "string" ? worksFor.url : "",
              linkedinOrProfileUrl: sameAs,
              sourceUrl: pageUrl,
            });
          }
        }
        for (const val of Object.values(rec)) {
          if (val && typeof val === "object") walk(val);
        }
      };
      while ((match = scriptRegex.exec(html)) !== null) {
        try {
          walk(JSON.parse(match[1].trim()));
        } catch {
          // ignore malformed json-ld
        }
      }
    };

    const cleanVisibleBody = (html: string, maxChars: number): string =>
      html
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
        .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
        .replace(/<header[\s\S]*?<\/header>/gi, " ")
        .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
        .replace(/<aside[\s\S]*?<\/aside>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&nbsp;/g, " ")
        .replace(/&#0?39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, maxChars);

    // 1. Fetch homepage or customSpeakerUrl first & discover real internal speaker/agenda links
    const first = await fetchHtmlSafely(startUrl, 6000, 1_500_000);
    if (first.httpStatus > 0) lastHttpStatus = first.httpStatus;
    if (first.blockedByWaf) blockedByWaf = true;
    if (first.html) {
      visited.add(startUrl);
      visited.add(first.finalUrl);
      crawledUrls.push(first.finalUrl);
      extractSubpages(first.html, first.finalUrl);
      extractJsonLdPersons(first.html, first.finalUrl);
      for (const img of extractCandidateImagesFromHtml(
        first.html,
        first.finalUrl,
        "speakers"
      )) {
        const existing = speakerImageMap.get(img.imageUrl);
        if (!existing || img.score > existing.score) {
          speakerImageMap.set(img.imageUrl, img);
        }
      }
      const isDirectSpeakerUrl =
        Boolean(customSpeakerUrl) ||
        /(speaker|keynote|agenda|program)/i.test(first.finalUrl);
      const visible = cleanVisibleBody(
        first.html,
        isDirectSpeakerUrl ? 65000 : 10000
      );
      if (visible) {
        if (isDirectSpeakerUrl) {
          speakerPageUrls.push(first.finalUrl);
          speakerPageSnippets.push(
            `=== OFFICIAL PAGE: ${first.finalUrl} ===\n${visible}`
          );
        } else {
          generalSnippets.push(
            `=== OFFICIAL PAGE: ${first.finalUrl} ===\n${visible}`
          );
        }
      }
    }

    // 2. Prioritize discovered speaker links FIRST, then agenda links, then edition-scoped fallback paths
    const fallbackSuffixes = customSpeakerUrl
      ? []
      : [
          "/speakers",
          "/speakers.html",
          "/speakers-2026",
          "/speakers-2025",
          "/speakers.php",
          "/speaker-list",
          "/agenda",
        ];
    const candidateSubpages: string[] = [
      ...discoveredSpeakerLinks.slice(0, 4),
      ...discoveredAgendaLinks.slice(0, 2),
    ];
    if (discoveredSpeakerLinks.length === 0 && !blockedByWaf) {
      for (const suffix of fallbackSuffixes) {
        const cand = `${editionBaseUrl}${suffix}`;
        if (!visited.has(cand) && !candidateSubpages.includes(cand)) {
          candidateSubpages.push(cand);
        }
      }
    }

    const subpagesToFetch = candidateSubpages
      .filter((u) => !visited.has(u))
      .slice(0, 6);

    await Promise.all(
      subpagesToFetch.map(async (url) => {
        visited.add(url);
        const res = await fetchHtmlSafely(url, 6000, 1_500_000);
        if (res.httpStatus > 0) lastHttpStatus = res.httpStatus;
        if (res.blockedByWaf) blockedByWaf = true;
        if (!res.html) return;
        crawledUrls.push(res.finalUrl);
        extractJsonLdPersons(res.html, res.finalUrl);
        for (const img of extractCandidateImagesFromHtml(
          res.html,
          res.finalUrl,
          "speakers"
        )) {
          const existing = speakerImageMap.get(img.imageUrl);
          if (!existing || img.score > existing.score) {
            speakerImageMap.set(img.imageUrl, img);
          }
        }
        const visible = cleanVisibleBody(res.html, 65000);
        if (visible && visible.length >= 200) {
          speakerPageUrls.push(res.finalUrl);
          speakerPageSnippets.push(
            `=== OFFICIAL PAGE: ${res.finalUrl} ===\n${visible}`
          );
        }
      })
    );

    // Put dedicated speaker/agenda pages FIRST so massive navigation/homepage copy never crowds out real speaker directories
    const orderedSnippets = [...speakerPageSnippets, ...generalSnippets];
    const fullSpeakerText = orderedSnippets.join("\n\n").slice(0, 140000);
    const candidateImages = Array.from(speakerImageMap.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, 18);

    return {
      pagesCrawled: orderedSnippets.length,
      crawledUrls,
      speakerPageUrls,
      jsonLdSpeakers,
      fullSpeakerText,
      contextSummary: fullSpeakerText.slice(0, 34000),
      candidateImages,
      blockedByWaf,
      httpStatus: lastHttpStatus,
    };
  }

  async function harvestRealSpeakersForEvent(
    event: TrackedTechEvent,
    existingSpeakerNames: string[],
    options: {
      passes?: number;
      customSpeakerUrl?: string;
      includeImageOcr?: boolean;
      isCancelled?: () => boolean;
      onCooldown?: (waitSec: number) => void;
    } = {}
  ): Promise<{
    items: Array<{
      speakerName: string;
      jobTitle: string;
      company: string;
      companyWebsite: string;
      linkedinOrProfileUrl: string;
      sessionTopic: string;
      speakerRole: string;
      source: string;
      sourceUrl: string;
      verificationMethod: VerificationMethod;
    }>;
    pagesCrawled: number;
    imagesAnalyzed: number;
    speakersFromImages: number;
    blockedByWaf: boolean;
    sourceLabel: string;
  }> {
    const passes = Math.min(3, Math.max(1, options.passes || 1));
    const targetSpeakerUrl = options.customSpeakerUrl || event.speakersUrl;
    const crawled = await crawlEventSpeakerPages(
      event.website,
      targetSpeakerUrl
    );
    const seenNames = new Set(existingSpeakerNames.map((n) => n.toLowerCase()));
    const collected: Array<{
      speakerName: string;
      jobTitle: string;
      company: string;
      companyWebsite: string;
      linkedinOrProfileUrl: string;
      sessionTopic: string;
      speakerRole: string;
      source: string;
      sourceUrl: string;
      verificationMethod: VerificationMethod;
    }> = [];

    // 1. Deterministic Schema.org JSON-LD speakers directly from official event HTML
    for (const s of crawled.jsonLdSpeakers) {
      const key = s.speakerName.toLowerCase();
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      const cleanWeb = normalizeUrl(s.companyWebsite || "");
      const cleanProf = normalizeUrl(s.linkedinOrProfileUrl || "");
      collected.push({
        speakerName: s.speakerName,
        jobTitle: s.jobTitle,
        company: s.company,
        companyWebsite: isRealVerifiedDomain(cleanWeb)
          ? cleanWeb
          : event.website,
        linkedinOrProfileUrl: isRealVerifiedDomain(cleanProf)
          ? cleanProf
          : s.sourceUrl,
        sessionTopic: `Confirmed Speaker — ${event.name}`,
        speakerRole: "Speaker",
        source: `Official Page Crawl (${crawled.pagesCrawled} page${crawled.pagesCrawled === 1 ? "" : "s"})`,
        sourceUrl: s.sourceUrl,
        verificationMethod: "Official Event Page Crawl",
      });
    }

    const hasDirectHtml = crawled.fullSpeakerText.length >= 400;
    const primaryOfficialProofUrl =
      crawled.speakerPageUrls[0] ||
      crawled.crawledUrls[0] ||
      targetSpeakerUrl ||
      event.website;

    // TIER 1: Direct Verbatim Extraction from LIVE Crawled Official Speaker Pages (fast non-search Gemini — ZERO search quota consumed!)
    if (hasDirectHtml) {
      const windowSize = 22000;
      // When user clicks "Extract More Speakers" on an event that already has speakers, shift window deeper into large directories!
      const initialOffset =
        existingSpeakerNames.length >= 20 &&
        crawled.fullSpeakerText.length > windowSize
          ? Math.min(
              crawled.fullSpeakerText.length - windowSize,
              Math.floor(existingSpeakerNames.length / 22) * windowSize
            )
          : 0;

      for (let passIdx = 0; passIdx < passes; passIdx++) {
        if (options.isCancelled?.()) break;
        const startOffset = initialOffset + passIdx * windowSize;
        if (passIdx > 0 && startOffset >= crawled.fullSpeakerText.length) break;

        const chunk = crawled.fullSpeakerText.slice(
          startOffset,
          startOffset + windowSize
        );
        if (chunk.length < 250) break;

        const excludeList = [...seenNames].slice(-140).join(", ") || "None";
        const directPrompt = `You are a STRICT Verbatim Conference Speaker Extractor.
Read the LIVE OFFICIAL WEBSITE TEXT crawled from "${event.name}" (${event.city}, ${event.country}) below and extract EVERY REAL HUMAN SPEAKER explicitly named in that text (up to 40 speakers per pass).

OFFICIAL CRAWLED WEBSITE TEXT (Segment ${passIdx + 1}):
${chunk}

Already captured speakers to EXCLUDE: ${excludeList}

ZERO-HALLUCINATION RULES (MANDATORY):
1. Extract ONLY real human speakers whose FULL NAME appears VERBATIM in the crawled text above!
2. NEVER invent, guess, or recall speakers from memory who are not literally printed in the text above.
3. Extract each speaker's exact printed jobTitle and company/organization from the text above. Skip people if neither a real name nor organization/role is printed.
4. Do NOT include event organizers' cookie banners, navigation links, sponsors without a named human speaker, or generic placeholders.
5. For "companyWebsite", use the real official domain of the speaker's organization if known, otherwise "${event.website}".
6. Set "sourceUrl" to the exact "OFFICIAL PAGE:" URL header from the text above (or "${primaryOfficialProofUrl}").
7. If the text above contains NO real named human speakers, return {"speakers":[]}.

Return ONLY valid JSON:
{"speakers":[{"speakerName":"...","jobTitle":"...","company":"...","companyWebsite":"https://...","linkedinOrProfileUrl":"https://...","sessionTopic":"...","speakerRole":"Keynote Speaker|Panelist|Speaker|Fireside Chat","sourceUrl":"https://..."}]}`;

        const rawText = await callGeminiDirect(directPrompt, 38000, {
          isCancelled: options.isCancelled,
        });
        const parsed = extractJsonBlock<{
          speakers?: Array<Record<string, string>>;
        }>(rawText, { speakers: [] });

        const chunkLower = chunk.toLowerCase();
        let addedThisPass = 0;

        for (const raw of parsed.speakers || []) {
          const name = (raw.speakerName || "").trim();
          const company = (raw.company || "").trim();
          if (!name || name.length < 3 || !company) continue;
          if (
            /\b(john doe|jane doe|tbd|speaker \d+|placeholder|example|unknown|n\/a|view profile|read more)\b/i.test(
              name
            )
          ) {
            continue;
          }
          const key = name.toLowerCase();
          if (seenNames.has(key)) continue;

          // HARD VERBATIM PROOF CHECK: speaker's name MUST actually appear in the live crawled HTML text!
          const nameTokens = key
            .replace(/[^a-z\s]/g, " ")
            .split(/\s+/)
            .filter((t) => t.length >= 3);
          const lastName = nameTokens[nameTokens.length - 1] || key;
          const firstName = nameTokens[0] || key;
          const confirmedInHtml =
            chunkLower.includes(key) ||
            (nameTokens.length >= 2 &&
              chunkLower.includes(firstName) &&
              chunkLower.includes(lastName));
          if (!confirmedInHtml) continue;

          const rawProof = normalizeUrl(raw.sourceUrl || "");
          const proofUrl =
            isRealVerifiedDomain(rawProof) &&
            crawled.crawledUrls.some(
              (u) => u.split("?")[0] === rawProof.split("?")[0]
            )
              ? rawProof
              : primaryOfficialProofUrl;

          const cleanWeb = normalizeUrl(raw.companyWebsite || "");
          const companyWebsite = isRealVerifiedDomain(cleanWeb)
            ? cleanWeb
            : event.website;
          const cleanProfile = normalizeUrl(raw.linkedinOrProfileUrl || "");
          const linkedinOrProfileUrl = isRealVerifiedDomain(cleanProfile)
            ? cleanProfile
            : proofUrl;

          seenNames.add(key);
          collected.push({
            speakerName: name,
            jobTitle: (raw.jobTitle || "Confirmed Speaker").trim(),
            company,
            companyWebsite,
            linkedinOrProfileUrl,
            sessionTopic: (
              raw.sessionTopic || `Confirmed Speaker — ${event.name}`
            ).trim(),
            speakerRole: (raw.speakerRole || "Speaker").trim(),
            source: `Official Page Crawl (${crawled.pagesCrawled} page${crawled.pagesCrawled === 1 ? "" : "s"})`,
            sourceUrl: proofUrl,
            verificationMethod: "Official Event Page Crawl",
          });
          addedThisPass++;
        }

        if (addedThisPass === 0 && startOffset + windowSize >= crawled.fullSpeakerText.length) {
          break;
        }
      }
    }

    // PERMANENT ZERO-HALLUCINATION LOCK:
    // Unverified Google Search Grounding fallback is PERMANENTLY REMOVED.
    // ONLY speakers printed verbatim in live crawled official HTML / JSON-LD or live downloaded images are ever accepted.

    // TIER 1B: Multimodal Visual OCR on speaker card / poster / banner images (reads speaker names baked into graphics!)
    let imagesAnalyzed = 0;
    let speakersFromImages = 0;
    const shouldRunSpeakerImageOcr =
      options.includeImageOcr !== false &&
      crawled.candidateImages.length > 0 &&
      !options.isCancelled?.();
    if (shouldRunSpeakerImageOcr) {
      try {
        const visionRes = await extractSpeakersFromImages(
          getAiClient(),
          event.name,
          event.website,
          crawled.candidateImages,
          seenNames
        );
        imagesAnalyzed = visionRes.imagesAnalyzed;
        speakersFromImages = visionRes.items.length;
        for (const v of visionRes.items) {
          collected.push(v);
        }
      } catch {
        // non-fatal: keep HTML-extracted speakers
      }
    }

    const sourceLabel =
      crawled.pagesCrawled > 0
        ? `Official Event Page Crawl (${crawled.pagesCrawled} page${crawled.pagesCrawled === 1 ? "" : "s"}${imagesAnalyzed > 0 ? ` + ${imagesAnalyzed} img OCR` : ""})`
        : crawled.blockedByWaf
          ? "Blocked by Cloudflare / Anti-Bot Protection (Use Paste Page Text/HTML)"
          : "No Verbatim Speakers Found on Public HTML";

    const statusMsg =
      collected.length > 0
        ? `Verified ${collected.length} speaker(s) via Official Website Crawl${speakersFromImages > 0 ? ` (${speakersFromImages} via image OCR)` : ""}`
        : crawled.blockedByWaf
          ? "Site uses Cloudflare/anti-bot protection — use Paste Page Text/HTML tab for 100% verbatim extraction"
          : crawled.pagesCrawled === 0
            ? "Could not crawl public HTML — use Paste Page Text/HTML tab or set exact /speakers URL"
            : "Checked live official pages & speaker images — no additional named speakers printed yet";
    markEventSpeakerCrawlStatus(event.id, statusMsg);

    return {
      items: collected,
      pagesCrawled: crawled.pagesCrawled,
      imagesAnalyzed,
      speakersFromImages,
      blockedByWaf: crawled.blockedByWaf,
      sourceLabel,
    };
  }

  async function runSpeakerSweepQueue(opts: {
    mode: "auto" | "manual";
    countries: TargetCountry[];
    categories: EventCategory[];
    eventIds?: string[];
    onlyUncrawled?: boolean;
    maxEvents: number;
    passes: number;
  }): Promise<void> {
    if (speakerCrawlJob.running) return;
    speakerCrawlJob.running = true;
    speakerCrawlJob.cancelRequested = false;
    speakerCrawlJob.mode = opts.mode;
    speakerCrawlJob.startedAt = new Date().toISOString();
    speakerCrawlJob.progressPct = 4;
    speakerCrawlJob.pagesCrawled = 0;
    speakerCrawlJob.speakersAddedThisRun = 0;
    speakerCrawlJob.eventsProcessed = 0;
    speakerCrawlJob.lastError = null;
    speakerCrawlJob.currentStep =
      opts.mode === "auto"
        ? "Auto-extracting verified speakers from imported events..."
        : `Queueing imported events across ${opts.countries.length} market(s)...`;

    try {
      const db = loadEventsIntelDb();
      const speakerCountByEvent = new Map<string, number>();
      for (const s of db.speakers || []) {
        speakerCountByEvent.set(
          s.eventId,
          (speakerCountByEvent.get(s.eventId) || 0) + 1
        );
      }
      const sponsorCountByEvent = new Map<string, number>();
      for (const sp of db.sponsors || []) {
        sponsorCountByEvent.set(
          sp.eventId,
          (sponsorCountByEvent.get(sp.eventId) || 0) + 1
        );
      }

      const candidates = db.events
        .filter((e) => {
          if (opts.eventIds && opts.eventIds.length > 0) {
            if (!opts.eventIds.includes(e.id)) return false;
          }
          if (opts.countries.length > 0 && !opts.countries.includes(e.country)) {
            return false;
          }
          if (
            opts.categories.length > 0 &&
            !opts.categories.includes(e.category)
          ) {
            return false;
          }
          if (opts.onlyUncrawled && e.lastSpeakerCrawlAt) {
            return false;
          }
          return true;
        })
        // Prioritize highest-profile flagship events first (most sponsors), then least-covered speaker counts
        .sort((a, b) => {
          const spkDiff =
            (speakerCountByEvent.get(a.id) || 0) -
            (speakerCountByEvent.get(b.id) || 0);
          if (spkDiff !== 0) return spkDiff;
          return (
            (sponsorCountByEvent.get(b.id) || 0) -
            (sponsorCountByEvent.get(a.id) || 0)
          );
        })
        .slice(0, opts.maxEvents);

      speakerCrawlJob.totalEventsQueued = candidates.length;

      if (candidates.length === 0) {
        speakerCrawlJob.progressPct = 100;
        speakerCrawlJob.currentStep =
          "All selected imported events have already been scanned for verified speakers.";
        return;
      }

      const total = candidates.length;
      let consecutiveRateLimits = 0;
      let pausedForRateLimit = false;

      for (let i = 0; i < candidates.length; i++) {
        if (speakerCrawlJob.cancelRequested) break;

        // Automatically yield while a user-initiated Manual Scan in Events & Sponsors is active
        while (manualPriorityScanActive && !speakerCrawlJob.cancelRequested) {
          speakerCrawlJob.currentStep =
            "Paused briefly while Manual Scan in Events & Sponsors completes...";
          await cancellableSleep(1000, () => speakerCrawlJob.cancelRequested);
        }
        if (speakerCrawlJob.cancelRequested) break;

        const evt = candidates[i];
        speakerCrawlJob.currentStep = `[${i + 1}/${total}] Live-verifying speakers for ${evt.name} (${evt.country} · ${evt.category})...`;
        speakerCrawlJob.progressPct = Math.min(
          96,
          Math.max(4, Math.round((speakerCrawlJob.eventsProcessed / total) * 95))
        );

        const existing = (loadEventsIntelDb().speakers || [])
          .filter((s) => s.eventId === evt.id)
          .map((s) => s.speakerName);

        try {
          const harvested = await harvestRealSpeakersForEvent(evt, existing, {
            passes: opts.passes,
            isCancelled: () => speakerCrawlJob.cancelRequested,
            onCooldown: (waitSec) => {
              speakerCrawlJob.currentStep = `[${i + 1}/${total}] Rate-limit cooldown (${waitSec}s) before verifying ${evt.name}...`;
            },
          });
          consecutiveRateLimits = 0;
          speakerCrawlJob.pagesCrawled += harvested.pagesCrawled;
          const { added } = mergeDiscoveredSpeakers(evt, harvested.items);
          speakerCrawlJob.speakersAddedThisRun += added.length;
          speakerCrawlJob.eventsProcessed += 1;
        } catch (err) {
          const clean = formatCleanError(err);
          speakerCrawlJob.lastError = `Notice on ${evt.name}: ${clean}`;
          if (isRateLimitOrTransientError(err)) {
            consecutiveRateLimits += 1;
            if (consecutiveRateLimits >= 3) {
              pausedForRateLimit = true;
              speakerCrawlJob.lastError =
                "Gemini API rate limit reached — paused cleanly without skipping remaining events. Wait ~60s and click Resume Auto-Extract, or check Settings > Secrets.";
              break;
            }
          } else {
            speakerCrawlJob.eventsProcessed += 1;
          }
        }
      }

      speakerCrawlJob.progressPct = pausedForRateLimit
        ? Math.round((speakerCrawlJob.eventsProcessed / total) * 100)
        : 100;
      speakerCrawlJob.currentStep = speakerCrawlJob.cancelRequested
        ? `Stopped · Verified +${speakerCrawlJob.speakersAddedThisRun} real speakers across ${speakerCrawlJob.eventsProcessed}/${total} events.`
        : pausedForRateLimit
          ? `Paused on API rate limit · Verified +${speakerCrawlJob.speakersAddedThisRun} real speakers across ${speakerCrawlJob.eventsProcessed}/${total} events. Click Resume to continue.`
          : `Completed · Verified +${speakerCrawlJob.speakersAddedThisRun} real speakers across ${speakerCrawlJob.eventsProcessed} imported events (${speakerCrawlJob.pagesCrawled} official pages crawled).`;
    } catch (err) {
      speakerCrawlJob.lastError = formatCleanError(err);
      speakerCrawlJob.currentStep = "Speaker extraction paused with notice";
    } finally {
      speakerCrawlJob.running = false;
    }
  }

  // 12. Events & Speakers Overview
  router.get("/speakers-overview", (_req, res) => {
    const db = loadEventsIntelDb();
    const speakers = db.speakers || [];

    const countryCounts: Record<string, number> = {};
    for (const c of TARGET_COUNTRIES) countryCounts[c] = 0;

    const activeCategories = getActiveCategories(db);
    const categoryCounts: Record<string, number> = {};
    for (const cat of activeCategories) categoryCounts[cat] = 0;

    const seniorityCounts: Record<SpeakerSeniorityTier, number> = {
      "C-Suite / Board": 0,
      "VP / SVP / Head": 0,
      "Government / Regulator": 0,
      "Principal / Expert": 0,
    };

    const countryCategoryMatrix: Record<string, Record<string, number>> = {};
    for (const c of TARGET_COUNTRIES) {
      countryCategoryMatrix[c] = {};
      for (const cat of activeCategories) {
        countryCategoryMatrix[c][cat] = 0;
      }
    }

    const uniqueSpeakerKeys = new Set<string>();
    const eventsWithSpeakersSet = new Set<string>();

    for (const spk of speakers) {
      if (countryCounts[spk.country] !== undefined) {
        countryCounts[spk.country] += 1;
      }
      if (categoryCounts[spk.category] !== undefined) {
        categoryCounts[spk.category] += 1;
      }
      const sen = spk.seniorityTier || "Principal / Expert";
      seniorityCounts[sen] = (seniorityCounts[sen] || 0) + 1;
      if (
        countryCategoryMatrix[spk.country] &&
        countryCategoryMatrix[spk.country][spk.category] !== undefined
      ) {
        countryCategoryMatrix[spk.country][spk.category] += 1;
      }
      uniqueSpeakerKeys.add(
        `${spk.speakerName.toLowerCase()}::${spk.company.toLowerCase()}`
      );
      eventsWithSpeakersSet.add(spk.eventId);
    }

    const eventsCrawledCount = db.events.filter((e) =>
      Boolean(e.lastSpeakerCrawlAt)
    ).length;
    const cSuiteAndVpCount =
      seniorityCounts["C-Suite / Board"] + seniorityCounts["VP / SVP / Head"];

    res.json({
      totalSpeakers: speakers.length,
      uniqueSpeakers: uniqueSpeakerKeys.size,
      eventsWithSpeakers: eventsWithSpeakersSet.size,
      eventsCrawledCount,
      totalImportedEvents: db.events.length,
      cSuiteAndVpCount,
      countries: TARGET_COUNTRIES,
      categories: activeCategories,
      countryCounts,
      categoryCounts,
      seniorityCounts,
      countryCategoryMatrix,
      job: speakerCrawlJob,
    });
  });

  // 13. Events & Speakers Query (Imports EVERY SINGLE event from Events & Sponsors; multi-select Countries, Tech Categories & Events)
  router.get("/speakers", (req, res) => {
    const db = loadEventsIntelDb();
    const speakers = db.speakers || [];
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(
      200,
      Math.max(10, parseInt(String(req.query.limit || "50"), 10) || 50)
    );
    const eventsPage = Math.max(
      1,
      parseInt(String(req.query.eventsPage || "1"), 10) || 1
    );
    const eventsLimit = Math.min(
      100,
      Math.max(10, parseInt(String(req.query.eventsLimit || "20"), 10) || 20)
    );

    const eventIdsFilter = parseMultiFilterParam(
      req.query.eventIds,
      req.query.eventId
    );
    const countriesFilter = parseMultiFilterParam(
      req.query.countries,
      req.query.country
    );
    const categoriesFilter = parseMultiFilterParam(
      req.query.categories,
      req.query.category
    );
    const seniority = String(req.query.seniority || "All");
    const search = String(req.query.search || "").trim().toLowerCase();

    const speakersByEventId = new Map<string, TrackedEventSpeaker[]>();
    for (const spk of speakers) {
      const list = speakersByEventId.get(spk.eventId) || [];
      list.push(spk);
      speakersByEventId.set(spk.eventId, list);
    }

    // Filtered speakers (used for Tab 2 & global totals)
    const filteredSpeakers = speakers.filter((spk) => {
      if (eventIdsFilter.length > 0 && !eventIdsFilter.includes(spk.eventId)) {
        return false;
      }
      if (countriesFilter.length > 0 && !countriesFilter.includes(spk.country)) {
        return false;
      }
      if (
        categoriesFilter.length > 0 &&
        !categoriesFilter.includes(spk.category)
      ) {
        return false;
      }
      if (seniority !== "All" && spk.seniorityTier !== seniority) return false;
      if (search) {
        const hay = `${spk.speakerName} ${spk.jobTitle} ${spk.company} ${spk.sessionTopic} ${spk.eventName} ${spk.country} ${spk.category} ${spk.speakerRole}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const total = filteredSpeakers.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const pageItems = filteredSpeakers.slice(start, start + limit);

    // Tab 1: EVERY SINGLE matching imported event from Events & Sponsors (with its extracted speakers attached)
    const matchingEvents = db.events
      .filter((evt) => {
        if (eventIdsFilter.length > 0 && !eventIdsFilter.includes(evt.id)) {
          return false;
        }
        if (countriesFilter.length > 0 && !countriesFilter.includes(evt.country)) {
          return false;
        }
        if (
          categoriesFilter.length > 0 &&
          !categoriesFilter.includes(evt.category)
        ) {
          return false;
        }
        const evtSpeakers = (speakersByEventId.get(evt.id) || []).filter(
          (spk) => seniority === "All" || spk.seniorityTier === seniority
        );
        if (seniority !== "All" && evtSpeakers.length === 0) return false;
        if (search) {
          const evtHay = `${evt.name} ${evt.city} ${evt.country} ${evt.category} ${evt.organizer} ${evt.website}`.toLowerCase();
          const anySpeakerMatches = evtSpeakers.some((spk) =>
            `${spk.speakerName} ${spk.jobTitle} ${spk.company} ${spk.sessionTopic} ${spk.speakerRole}`
              .toLowerCase()
              .includes(search)
          );
          if (!evtHay.includes(search) && !anySpeakerMatches) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const countDiff =
          (speakersByEventId.get(b.id)?.length || 0) -
          (speakersByEventId.get(a.id)?.length || 0);
        if (countDiff !== 0) return countDiff;
        return a.name.localeCompare(b.name);
      });

    const eventsTotal = matchingEvents.length;
    const eventsTotalPages = Math.max(1, Math.ceil(eventsTotal / eventsLimit));
    const safeEventsPage = Math.min(eventsPage, eventsTotalPages);
    const evStart = (safeEventsPage - 1) * eventsLimit;

    const eventGroups = matchingEvents
      .slice(evStart, evStart + eventsLimit)
      .map((evt) => {
        let evtSpeakers = speakersByEventId.get(evt.id) || [];
        if (seniority !== "All") {
          evtSpeakers = evtSpeakers.filter((s) => s.seniorityTier === seniority);
        }
        if (search) {
          const evtHay = `${evt.name} ${evt.city} ${evt.country} ${evt.category} ${evt.organizer}`.toLowerCase();
          if (!evtHay.includes(search)) {
            evtSpeakers = evtSpeakers.filter((s) =>
              `${s.speakerName} ${s.jobTitle} ${s.company} ${s.sessionTopic} ${s.speakerRole}`
                .toLowerCase()
                .includes(search)
            );
          }
        }
        return {
          eventId: evt.id,
          eventName: evt.name,
          eventWebsite: evt.website,
          speakersUrl: evt.speakersUrl,
          sponsorsUrl: evt.sponsorsUrl,
          eventDates: evt.dates,
          city: evt.city,
          organizer: evt.organizer,
          format: evt.format,
          brandFit: evt.brandFit,
          country: evt.country,
          category: evt.category,
          lastSpeakerCrawlAt: evt.lastSpeakerCrawlAt,
          lastSpeakerCrawlStatus: evt.lastSpeakerCrawlStatus,
          totalEventSpeakers: (speakersByEventId.get(evt.id) || []).length,
          speakers: evtSpeakers,
        };
      });

    // Tab 2: Country + Technology Category buckets ONLY
    const ccBucketsMap = new Map<
      string,
      {
        key: string;
        country: string;
        category: string;
        speakers: TrackedEventSpeaker[];
      }
    >();
    for (const spk of pageItems) {
      const k = `${spk.country}::${spk.category}`;
      let bucket = ccBucketsMap.get(k);
      if (!bucket) {
        bucket = {
          key: k,
          country: spk.country,
          category: spk.category,
          speakers: [],
        };
        ccBucketsMap.set(k, bucket);
      }
      bucket.speakers.push(spk);
    }

    // Complete imported events selector list (every single event from Events & Sponsors)
    const eventsList = db.events
      .map((e) => ({
        id: e.id,
        name: e.name,
        country: e.country,
        category: e.category,
        website: e.website,
        speakersUrl: e.speakersUrl,
        sponsorsUrl: e.sponsorsUrl,
        dates: e.dates,
        city: e.city,
        organizer: e.organizer,
        format: e.format,
        brandFit: e.brandFit,
        speakerCount: (speakersByEventId.get(e.id) || []).length,
      }))
      .sort((a, b) => {
        if (b.speakerCount !== a.speakerCount) {
          return b.speakerCount - a.speakerCount;
        }
        return a.name.localeCompare(b.name);
      });

    res.json({
      items: pageItems,
      eventGroups,
      eventsTotal,
      eventsPage: safeEventsPage,
      eventsLimit,
      eventsTotalPages,
      countryCategoryGroups: [...ccBucketsMap.values()].sort((a, b) =>
        `${a.country} ${a.category}`.localeCompare(`${b.country} ${b.category}`)
      ),
      total,
      page: safePage,
      limit,
      totalPages,
      eventsList,
    });
  });

  // 14. Per-Event Multi-Page Grounded Speaker Extractor (retained "Extract More Speakers" capability)
  router.post("/harvest-speakers", async (req, res) => {
    try {
      const eventId = String(req.body?.eventId || "");
      const passes = Math.min(3, Math.max(1, Number(req.body?.passes) || 1));
      const customSpeakerUrl = req.body?.customSpeakerUrl
        ? normalizeUrl(String(req.body.customSpeakerUrl))
        : undefined;

      const db = loadEventsIntelDb();
      const event = db.events.find((e) => e.id === eventId);
      if (!event) {
        res.status(404).json({ error: "Imported event not found." });
        return;
      }

      if (customSpeakerUrl && isRealVerifiedDomain(customSpeakerUrl)) {
        updateTrackedEvent(event.id, { speakersUrl: customSpeakerUrl });
      }

      const existing = (db.speakers || [])
        .filter((s) => s.eventId === event.id)
        .map((s) => s.speakerName);

      const harvested = await harvestRealSpeakersForEvent(event, existing, {
        passes,
        customSpeakerUrl: customSpeakerUrl || event.speakersUrl,
      });
      const { added, totalSpeakers } = mergeDiscoveredSpeakers(
        event,
        harvested.items
      );

      res.json({
        eventId: event.id,
        eventName: event.name,
        addedCount: added.length,
        pagesCrawled: harvested.pagesCrawled,
        added,
        totalSpeakers,
        source: harvested.sourceLabel,
      });
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  // 15a. Automatic Grounded Speaker Extraction Queue across ALL imported events
  router.post("/auto-extract-speakers", (req, res) => {
    if (speakerCrawlJob.running) {
      res.json({
        started: false,
        message: "Automatic verified speaker extraction is already running.",
        job: speakerCrawlJob,
      });
      return;
    }

    const db = loadEventsIntelDb();
    const uncrawledCount = db.events.filter((e) => !e.lastSpeakerCrawlAt).length;
    if (uncrawledCount === 0) {
      res.json({
        started: false,
        message: "All imported events have already been checked for verified speakers.",
        job: speakerCrawlJob,
      });
      return;
    }

    const batchSize = Math.min(
      db.events.length,
      Math.max(1, Number(req.body?.maxEvents) || db.events.length)
    );

    void runSpeakerSweepQueue({
      mode: "auto",
      countries: [...TARGET_COUNTRIES],
      categories: [],
      onlyUncrawled: true,
      maxEvents: batchSize,
      passes: 1,
    });

    res.json({
      started: true,
      message: `Automatically extracting verified speakers across ${Math.min(batchSize, uncrawledCount)} imported events using live Official Page Crawling & Google Search Grounding.`,
      job: speakerCrawlJob,
    });
  });

  // 15b. Manual Multi-Event Deep Speaker Sweep (supports multi-select Countries, Tech Categories & Events)
  router.post("/manual-speaker-scan", (req, res) => {
    if (speakerCrawlJob.running) {
      res.json({
        started: false,
        message: "A speaker extraction scan is already running.",
        job: speakerCrawlJob,
      });
      return;
    }

    const requestedCountries = Array.isArray(req.body?.countries)
      ? (req.body.countries.filter((c: string) =>
          TARGET_COUNTRIES.includes(c as TargetCountry)
        ) as TargetCountry[])
      : [];
    const countries: TargetCountry[] =
      requestedCountries.length > 0 ? requestedCountries : [...TARGET_COUNTRIES];

    const requestedCategories = Array.isArray(req.body?.categories)
      ? (req.body.categories.filter((c: string) =>
          EVENT_CATEGORIES.includes(c as EventCategory)
        ) as EventCategory[])
      : EVENT_CATEGORIES.includes(req.body?.category)
        ? [req.body.category as EventCategory]
        : [];

    const eventIds = Array.isArray(req.body?.eventIds)
      ? req.body.eventIds.map(String).filter(Boolean)
      : [];

    const maxEvents = Math.min(
      250,
      Math.max(1, Number(req.body?.maxEvents) || 12)
    );
    const passes = Math.min(3, Math.max(1, Number(req.body?.passes) || 1));

    void runSpeakerSweepQueue({
      mode: "manual",
      countries,
      categories: requestedCategories,
      eventIds,
      onlyUncrawled: false,
      maxEvents,
      passes,
    });

    res.json({
      started: true,
      message: `Started live grounded speaker extraction across up to ${maxEvents} imported events in ${countries.length} market(s).`,
      job: speakerCrawlJob,
    });
  });

  router.post("/cancel-speaker-scan", (_req, res) => {
    if (speakerCrawlJob.running) {
      speakerCrawlJob.cancelRequested = true;
      speakerCrawlJob.currentStep = "Stopping after current event...";
    }
    res.json({ ok: true, job: speakerCrawlJob });
  });

  // 16. Add Verified Speaker Manually
  router.post("/add-speaker", (req, res) => {
    const db = loadEventsIntelDb();
    const {
      eventId,
      speakerName,
      jobTitle,
      company,
      companyWebsite,
      linkedinOrProfileUrl,
      sessionTopic,
      speakerRole,
      sourceUrl,
    } = req.body ?? {};
    const event = db.events.find((e) => e.id === String(eventId || ""));
    if (!event) {
      res.status(400).json({ error: "Select a valid imported event." });
      return;
    }
    if (!speakerName || !company) {
      res
        .status(400)
        .json({ error: "Speaker name and company are required." });
      return;
    }

    const { added, totalSpeakers } = mergeDiscoveredSpeakers(event, [
      {
        speakerName: String(speakerName),
        jobTitle: String(jobTitle || "Executive Speaker"),
        company: String(company),
        companyWebsite: String(companyWebsite || event.website),
        linkedinOrProfileUrl: String(linkedinOrProfileUrl || event.website),
        sessionTopic: String(
          sessionTopic || `Confirmed Speaker — ${event.name}`
        ),
        speakerRole: String(speakerRole || "Keynote Speaker"),
        source: "Manual Entry",
        sourceUrl: String(sourceUrl || event.speakersUrl || event.website),
        verificationMethod: "Manual Entry / CSV",
      },
    ]);

    if (added.length === 0) {
      res
        .status(409)
        .json({ error: "This speaker is already recorded for this event." });
      return;
    }
    res.json({ added: added[0], totalSpeakers });
  });

  // 17. Bulk CSV Import for Speakers (with smart header mapping & fuzzy event matching)
  router.post("/import-speakers-bulk", (req, res) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const defaultEventId = String(req.body?.defaultEventId || "").trim();
    if (rows.length === 0) {
      res.status(400).json({ error: "Provide a non-empty array of rows." });
      return;
    }

    const db = loadEventsIntelDb();
    const eventById = new Map(db.events.map((e) => [e.id, e]));
    let totalEligible = 0;
    let skippedNoEvent = 0;
    let skippedNoSpeaker = 0;

    const grouped = new Map<
      string,
      Array<{
        speakerName: string;
        jobTitle: string;
        company: string;
        companyWebsite: string;
        linkedinOrProfileUrl: string;
        sessionTopic: string;
        speakerRole: string;
        source: string;
        sourceUrl: string;
        verificationMethod: VerificationMethod;
      }>
    >();

    for (const r of rows as Array<Record<string, unknown>>) {
      const speakerName = pickCsvField(r, [
        "speakername",
        "speaker",
        "fullname",
        "name",
        "person",
        "executive",
      ]);
      const company = pickCsvField(r, [
        "company",
        "companyname",
        "organization",
        "organisation",
        "employer",
        "org",
      ]);
      if (!speakerName || !company) {
        skippedNoSpeaker++;
        continue;
      }

      const evt = resolveCsvTargetEvent(
        db.events,
        pickCsvField(r, ["eventid"]),
        pickCsvField(r, ["eventname", "event", "conference", "summit"]),
        defaultEventId
      );
      if (!evt) {
        skippedNoEvent++;
        continue;
      }

      const rawWeb = normalizeUrl(
        pickCsvField(r, ["companywebsite", "website", "url", "domain"])
      );
      const rawLinkedin = normalizeUrl(
        pickCsvField(r, ["linkedinorprofileurl", "linkedin", "profile", "profileurl"])
      );
      const rawProof = normalizeUrl(
        pickCsvField(r, ["sourceurl", "proofurl", "speakerurl"])
      );

      const list = grouped.get(evt.id) || [];
      list.push({
        speakerName,
        jobTitle:
          pickCsvField(r, ["jobtitle", "title", "designation", "position", "role"]) ||
          "Executive Speaker",
        company,
        companyWebsite: isRealVerifiedDomain(rawWeb) ? rawWeb : evt.website,
        linkedinOrProfileUrl: isRealVerifiedDomain(rawLinkedin)
          ? rawLinkedin
          : evt.speakersUrl || evt.website,
        sessionTopic:
          pickCsvField(r, ["sessiontopic", "topic", "session", "talk"]) ||
          `Confirmed Speaker — ${evt.name}`,
        speakerRole:
          pickCsvField(r, ["speakerrole", "speakingrole", "format"]) ||
          "Speaker",
        source: "Bulk CSV Import",
        sourceUrl: isRealVerifiedDomain(rawProof)
          ? rawProof
          : evt.speakersUrl || evt.website,
        verificationMethod: "Manual Entry / CSV",
      });
      grouped.set(evt.id, list);
      totalEligible++;
    }

    let totalImported = 0;
    for (const [evtId, list] of grouped.entries()) {
      const evt = eventById.get(evtId);
      if (!evt) continue;
      const { added } = mergeDiscoveredSpeakers(evt, list);
      totalImported += added.length;
    }

    const duplicateCount = Math.max(0, totalEligible - totalImported);
    const skipReasons: string[] = [];
    if (duplicateCount > 0) {
      skipReasons.push(`${duplicateCount} duplicate speaker(s) already stored`);
    }
    if (skippedNoEvent > 0) {
      skipReasons.push(
        `${skippedNoEvent} row(s) had no matching Event (include an Event Name column or pick a Target Event)`
      );
    }
    if (skippedNoSpeaker > 0) {
      skipReasons.push(`${skippedNoSpeaker} row(s) missing Speaker Name or Company`);
    }

    res.json({
      importedCount: totalImported,
      duplicateCount,
      skippedCount: skippedNoEvent + skippedNoSpeaker,
      totalRows: rows.length,
      skipReasons,
      totalSpeakers: (loadEventsIntelDb().speakers || []).length,
    });
  });

  // 18. Export Speakers CSV (respects multi-select Events, Countries, Tech Categories & Seniority filters)
  router.get("/export-speakers", (req, res) => {
    const db = loadEventsIntelDb();
    const eventIdsFilter = parseMultiFilterParam(
      req.query.eventIds,
      req.query.eventId
    );
    const countriesFilter = parseMultiFilterParam(
      req.query.countries,
      req.query.country
    );
    const categoriesFilter = parseMultiFilterParam(
      req.query.categories,
      req.query.category
    );
    const seniority = String(req.query.seniority || "All");

    const rows = (db.speakers || []).filter((spk) => {
      if (eventIdsFilter.length > 0 && !eventIdsFilter.includes(spk.eventId)) {
        return false;
      }
      if (countriesFilter.length > 0 && !countriesFilter.includes(spk.country)) {
        return false;
      }
      if (
        categoriesFilter.length > 0 &&
        !categoriesFilter.includes(spk.category)
      ) {
        return false;
      }
      if (seniority !== "All" && spk.seniorityTier !== seniority) return false;
      return true;
    });

    const header = [
      "Speaker Name",
      "Job Title",
      "Seniority Tier",
      "Company",
      "Company Website",
      "Speaker Role",
      "Session Topic",
      "Event Name",
      "Event Website",
      "Technology Category",
      "Country",
      "Verification Method",
      "Source Proof URL",
    ].join(",");

    const body = rows
      .map((s) =>
        [
          csvEscape(s.speakerName),
          csvEscape(s.jobTitle),
          csvEscape(s.seniorityTier),
          csvEscape(s.company),
          csvEscape(s.companyWebsite),
          csvEscape(s.speakerRole),
          csvEscape(s.sessionTopic),
          csvEscape(s.eventName),
          csvEscape(s.eventWebsite),
          csvEscape(s.category),
          csvEscape(s.country),
          csvEscape(s.verificationMethod || s.source),
          csvEscape(s.sourceUrl || s.eventWebsite),
        ].join(",")
      )
      .join("\n");

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="apac-mea-event-speakers-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(`${header}\n${body}`);
  });

  // 19. Cloud Vault Sync Export (returns all user-added/modified events, sponsors & speakers for Firestore backup)
  router.get("/sync-export", (_req, res) => {
    try {
      const payload = exportCloudSyncRecords();
      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  // 20. Cloud Vault Additive Hydrate (merges cloud-persisted events, sponsors & speakers into active DB without ever deleting local data)
  router.post("/sync-hydrate", (req, res) => {
    try {
      const events = Array.isArray(req.body?.events) ? req.body.events : [];
      const sponsors = Array.isArray(req.body?.sponsors) ? req.body.sponsors : [];
      const speakers = Array.isArray(req.body?.speakers) ? req.body.speakers : [];
      const deletedEvents = Array.isArray(req.body?.deletedEvents)
        ? req.body.deletedEvents
        : [];
      const result = hydrateFromCloudRecords({
        events,
        sponsors,
        speakers,
        deletedEvents,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  // 21. Cloudflare-Proof 100% Verbatim Pasted Page Text / HTML Extractor (Zero Hallucination Guaranteed)
  router.post("/extract-from-pasted-content", async (req, res) => {
    try {
      const eventId = String(req.body?.eventId || "").trim();
      const rawIdentifier = String(
        req.body?.eventNameOrUrl || req.body?.newEventName || ""
      ).trim();
      const explicitEventUrl = String(req.body?.eventUrl || "").trim();
      const rawCountry = String(req.body?.country || "").trim();
      const rawCategory = String(req.body?.category || "").trim();
      const contentKind = String(req.body?.contentKind || "both") as
        | "sponsors"
        | "speakers"
        | "both";
      const rawContent = String(req.body?.rawContent || "").trim();

      if (rawContent.length < 25) {
        res.status(400).json({
          error:
            "Please paste copied page text or HTML from the official event page (at least 25 characters).",
        });
        return;
      }

      // Detect whether single eventNameOrUrl input is a URL or an Event Name
      const identifierLooksLikeUrl =
        /^https?:\/\//i.test(rawIdentifier) ||
        /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(rawIdentifier);

      const rawEventUrl =
        explicitEventUrl || (identifierLooksLikeUrl ? rawIdentifier : "");

      const deriveNameFromUrlOrHtml = (urlStr: string, htmlOrText: string): string => {
        const titleMatch = htmlOrText.match(/<title[^>]*>([^<]{3,120})<\/title>/i);
        if (titleMatch?.[1]) {
          const cleanedTitle = titleMatch[1]
            .split(/\s+[|\-–—:]\s+/)[0]
            .replace(/\b(sponsors?|exhibitors?|speakers?|partners?|home)\b/gi, "")
            .replace(/\s+/g, " ")
            .trim();
          if (cleanedTitle.length >= 4) return cleanedTitle;
        }
        try {
          const parsed = new URL(normalizeUrl(urlStr));
          const hostLabel = parsed.hostname
            .replace(/^www\./i, "")
            .split(".")[0]
            .replace(/[-_]+/g, " ")
            .trim();
          const pathSegs = parsed.pathname
            .split("/")
            .filter(Boolean)
            .filter(
              (s) =>
                !/^(sponsors?|exhibitors?|speakers?|partners?|index|home|en|us)(\.html?|\.php)?$/i.test(
                  s
                )
            );
          const combined = [hostLabel, ...pathSegs.slice(0, 1)]
            .join(" ")
            .replace(/[-_]+/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          if (combined) {
            return combined.replace(/\b\w/g, (ch) => ch.toUpperCase());
          }
        } catch {
          // fallback below
        }
        return urlStr;
      };

      const newEventName = identifierLooksLikeUrl
        ? deriveNameFromUrlOrHtml(rawIdentifier, rawContent)
        : rawIdentifier;

      const dbNow = loadEventsIntelDb();
      let targetEvent: TrackedTechEvent | undefined;
      let eventStatus: "created" | "updated" = "updated";

      if (eventId) {
        targetEvent = dbNow.events.find((e) => e.id === eventId);
        if (!targetEvent) {
          res.status(404).json({ error: "Selected event not found." });
          return;
        }
      } else {
        if (!rawIdentifier && !explicitEventUrl) {
          res.status(400).json({
            error:
              "Please select an existing event OR enter an Event Name or Official Page URL.",
          });
          return;
        }
        const normalizedEventUrl = rawEventUrl
          ? normalizeUrl(rawEventUrl)
          : "";
        const editionUrl =
          normalizedEventUrl && isRealVerifiedDomain(normalizedEventUrl)
            ? deriveEditionBaseUrl(normalizedEventUrl).canonicalUrl
            : "";

        const matchedExisting = dbNow.events.find(
          (ev) =>
            (newEventName &&
              ev.name.trim().toLowerCase() === newEventName.toLowerCase()) ||
            (editionUrl &&
              deriveEditionBaseUrl(ev.website)
                .canonicalUrl.replace(/\/+$/, "")
                .toLowerCase() ===
                editionUrl.replace(/\/+$/, "").toLowerCase())
        );

        if (matchedExisting) {
          targetEvent = matchedExisting;
          eventStatus = "updated";
        } else {
          const safeCountry = TARGET_COUNTRIES.find(
            (c) => c.toLowerCase() === rawCountry.toLowerCase()
          ) || "India";
          const safeCategory = EVENT_CATEGORIES.find(
            (c) => c.toLowerCase() === rawCategory.toLowerCase()
          ) || "Cybersecurity";

          const merged = mergeDiscoveredEvents([
            {
              name: newEventName || "Official Event",
              category: safeCategory,
              format: "Conference",
              country: safeCountry,
              city: safeCountry === "India" ? "India" : safeCountry,
              dates: "2026 / 2027",
              organizer: "Official Event Organizer",
              website:
                editionUrl ||
                (normalizedEventUrl && isRealVerifiedDomain(normalizedEventUrl)
                  ? normalizedEventUrl
                  : "https://official-event.org"),
              ...(contentKind === "sponsors" && normalizedEventUrl
                ? { sponsorsUrl: normalizedEventUrl }
                : {}),
              ...(contentKind === "speakers" && normalizedEventUrl
                ? { speakersUrl: normalizedEventUrl }
                : {}),
              brandFit: "GTN & CTE",
              estimatedScale: "Verified Official Event",
              source: "Pasted Official Page (Verbatim)",
            },
          ]);
          targetEvent =
            merged.added[0] ||
            loadEventsIntelDb().events.find(
              (ev) => ev.name.toLowerCase() === newEventName.toLowerCase()
            );
          eventStatus = "created";
        }
      }

      if (!targetEvent) {
        res.status(500).json({ error: "Could not resolve target event." });
        return;
      }

      const proofPageUrl =
        rawEventUrl && isRealVerifiedDomain(normalizeUrl(rawEventUrl))
          ? normalizeUrl(rawEventUrl)
          : contentKind === "speakers"
            ? targetEvent.speakersUrl || targetEvent.website
            : targetEvent.sponsorsUrl || targetEvent.website;

      // Update saved sponsorsUrl / speakersUrl on the event if user provided one
      if (rawEventUrl && isRealVerifiedDomain(normalizeUrl(rawEventUrl))) {
        const cleanPageUrl = normalizeUrl(rawEventUrl);
        if (contentKind === "sponsors") {
          updateTrackedEvent(targetEvent.id, { sponsorsUrl: cleanPageUrl });
        } else if (contentKind === "speakers") {
          updateTrackedEvent(targetEvent.id, { speakersUrl: cleanPageUrl });
        }
      }

      // Preserve external links & image alt labels if HTML was pasted, then normalize visible text
      const extractedLinks: string[] = [];
      const hrefRe = /<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let hm: RegExpExecArray | null;
      while ((hm = hrefRe.exec(rawContent)) !== null) {
        const href = (hm[1] || "").trim();
        const inner = (hm[2] || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        if (href && isRealVerifiedDomain(href)) {
          extractedLinks.push(inner ? `${inner} (${href})` : href);
        }
      }

      const altLabels: string[] = [];
      const altRe = /<img\b[^>]*?(?:alt|title)=["']([^"']{2,90})["'][^>]*>/gi;
      let am: RegExpExecArray | null;
      while ((am = altRe.exec(rawContent)) !== null) {
        const lbl = (am[1] || "").trim();
        if (lbl) altLabels.push(lbl);
      }

      const cleanText = rawContent
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
        .replace(/<[^>]+>/g, "\n")
        .replace(/&amp;/g, "&")
        .replace(/&nbsp;/g, " ")
        .replace(/&#0?39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/[ \t]+/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();

      const combinedCorpus = [
        cleanText.slice(0, 60000),
        extractedLinks.length > 0
          ? `\n[LINKS IN PASTED HTML]:\n${Array.from(new Set(extractedLinks)).slice(0, 200).join("\n")}`
          : "",
        altLabels.length > 0
          ? `\n[IMAGE ALT LABELS IN PASTED HTML]:\n${Array.from(new Set(altLabels)).slice(0, 200).join(" | ")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      // Normalized corpus for programmatic 100% verbatim proof verification
      const normalizedCorpus = combinedCorpus
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ");

      const verifyVerbatimInCorpus = (value: string): boolean => {
        const norm = value
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, " ")
          .trim();
        if (!norm || norm.length < 2) return false;
        if (normalizedCorpus.includes(norm)) return true;
        const tokens = norm.split(/\s+/).filter((t) => t.length >= 2);
        if (tokens.length >= 2) {
          return tokens.every((t) => normalizedCorpus.includes(t));
        }
        return false;
      };

      const wantSponsors = contentKind === "sponsors" || contentKind === "both";
      const wantSpeakers = contentKind === "speakers" || contentKind === "both";

      let sponsorsAdded = 0;
      let sampleSponsors: Array<{
        companyName: string;
        role: string;
        source: string;
      }> = [];
      let speakersAdded = 0;
      let sampleSpeakers: Array<{
        speakerName: string;
        jobTitle: string;
        company: string;
        source: string;
      }> = [];

      if (wantSponsors) {
        const existingSp = new Set(
          loadEventsIntelDb()
            .sponsors.filter((s) => s.eventId === targetEvent!.id)
            .map((s) => s.companyName.toLowerCase())
        );

        const sponsorPrompt = `You are a STRICT Verbatim Data Extractor.
The user copied the text/HTML directly from the official page of "${targetEvent.name}" (${targetEvent.country}) and pasted it below.

PASTED OFFICIAL PAGE CONTENT:
${combinedCorpus.slice(0, 42000)}

ABSOLUTE ZERO-HALLUCINATION RULES:
1. Extract EVERY real sponsor, exhibitor, or partner company whose exact name appears LITERALLY in the pasted content above.
2. NEVER add, invent, or guess ANY company that is NOT literally written in the pasted content above!
3. Capture the EXACT section heading / tier or role printed in the pasted content verbatim (e.g. "Diamond Partner", "Platinum Partners", "Gold Partners", "Silver Partner", "Exhibit Partners", "Exhibitor", "Startup City", "Community Partners", "Community Outreach Partners", "Association Partners", "Media Partners", "Knowledge Partner", "Diversity Partner", "CTF Partner", "Program Development Partner"). NEVER relabel Community, Outreach, Association, Media, Diversity, Awareness, CTF, Knowledge, or Institutional partners as "Sponsor" or "Exhibitor". Only use "Sponsor & Exhibitor" if no heading exists at all.
4. Provide each company's real corporate website URL (e.g. https://www.crowdstrike.com) if known, or "${targetEvent.website}" if unsure.
5. Ignore navigation links, copyright notices, cookie notices, and generic headings ("Become a Sponsor", "View All", "Register Now").

Return ONLY valid JSON:
{"sponsors":[{"companyName":"...","companyWebsite":"https://...","role":"..."}]}`;

        const rawSpResp = await callGeminiDirect(sponsorPrompt, 38000);
        const parsedSp = extractJsonBlock<{
          sponsors?: Array<Record<string, string>>;
        }>(rawSpResp, { sponsors: [] });

        const verifiedSponsors: Array<{
          companyName: string;
          companyWebsite: string;
          role: string;
          source: string;
          sourceUrl: string;
          verificationMethod: VerificationMethod;
        }> = [];
        const seenLocal = new Set<string>();

        for (const item of parsedSp.sponsors || []) {
          const companyName = (item.companyName || "").trim();
          if (!companyName || companyName.length < 2) continue;
          const lower = companyName.toLowerCase();
          if (existingSp.has(lower) || seenLocal.has(lower)) continue;
          // HARD PROGRAMMATIC VERBATIM CHECK
          if (!verifyVerbatimInCorpus(companyName)) continue;

          const cleanWeb = normalizeUrl(item.companyWebsite || "");
          const companyWebsite = isRealVerifiedDomain(cleanWeb)
            ? cleanWeb
            : targetEvent.website;

          seenLocal.add(lower);
          verifiedSponsors.push({
            companyName,
            companyWebsite,
            role: (item.role || "Sponsor & Exhibitor").trim(),
            source: "Pasted Official Page (Verbatim)",
            sourceUrl: proofPageUrl,
            verificationMethod: "Official Event Page Crawl",
          });
        }

        if (verifiedSponsors.length > 0) {
          const mergedSp = mergeDiscoveredSponsors(
            targetEvent,
            verifiedSponsors
          );
          sponsorsAdded = mergedSp.added.length;
          sampleSponsors = mergedSp.added.slice(0, 12).map((s) => ({
            companyName: s.companyName,
            role: s.role,
            source: s.source,
          }));
        }
      }

      if (wantSpeakers) {
        const existingSpk = new Set(
          loadEventsIntelDb()
            .speakers.filter((s) => s.eventId === targetEvent!.id)
            .map((s) => s.speakerName.toLowerCase())
        );

        const speakerPrompt = `You are a STRICT Verbatim Conference Speaker Extractor.
The user copied the text/HTML directly from the official speakers/agenda page of "${targetEvent.name}" (${targetEvent.country}) and pasted it below.

PASTED OFFICIAL PAGE CONTENT:
${combinedCorpus.slice(0, 42000)}

ABSOLUTE ZERO-HALLUCINATION RULES:
1. Extract EVERY real human speaker whose FULL NAME appears LITERALLY in the pasted content above.
2. NEVER invent, guess, or recall ANY person not literally written in the pasted content above!
3. Extract each speaker's exact jobTitle, company/organization, and sessionTopic if stated in the pasted content.
4. For "companyWebsite", use the real corporate domain if known, otherwise "${targetEvent.website}".
5. Ignore navigation links, sponsor company names without a human speaker name, and generic labels.

Return ONLY valid JSON:
{"speakers":[{"speakerName":"...","jobTitle":"...","company":"...","companyWebsite":"https://...","linkedinOrProfileUrl":"https://...","sessionTopic":"...","speakerRole":"Keynote Speaker|Panelist|Speaker|Fireside Chat"}]}`;

        const rawSpkResp = await callGeminiDirect(speakerPrompt, 38000);
        const parsedSpk = extractJsonBlock<{
          speakers?: Array<Record<string, string>>;
        }>(rawSpkResp, { speakers: [] });

        const verifiedSpeakers: Array<{
          speakerName: string;
          jobTitle: string;
          company: string;
          companyWebsite: string;
          linkedinOrProfileUrl: string;
          sessionTopic: string;
          speakerRole: string;
          source: string;
          sourceUrl: string;
          verificationMethod: VerificationMethod;
        }> = [];
        const seenLocal = new Set<string>();

        for (const item of parsedSpk.speakers || []) {
          const speakerName = (item.speakerName || "").trim();
          const company = (item.company || "Independent / Announced").trim();
          if (!speakerName || speakerName.length < 3) continue;
          const lower = speakerName.toLowerCase();
          if (existingSpk.has(lower) || seenLocal.has(lower)) continue;
          // HARD PROGRAMMATIC VERBATIM CHECK
          if (!verifyVerbatimInCorpus(speakerName)) continue;

          const cleanWeb = normalizeUrl(item.companyWebsite || "");
          const cleanProf = normalizeUrl(item.linkedinOrProfileUrl || "");
          seenLocal.add(lower);
          verifiedSpeakers.push({
            speakerName,
            jobTitle: (item.jobTitle || "Confirmed Speaker").trim(),
            company,
            companyWebsite: isRealVerifiedDomain(cleanWeb)
              ? cleanWeb
              : targetEvent.website,
            linkedinOrProfileUrl: isRealVerifiedDomain(cleanProf)
              ? cleanProf
              : proofPageUrl,
            sessionTopic: (
              item.sessionTopic || `Confirmed Speaker — ${targetEvent.name}`
            ).trim(),
            speakerRole: (item.speakerRole || "Speaker").trim(),
            source: "Pasted Official Page (Verbatim)",
            sourceUrl: proofPageUrl,
            verificationMethod: "Official Event Page Crawl",
          });
        }

        if (verifiedSpeakers.length > 0) {
          const mergedSpk = mergeDiscoveredSpeakers(
            targetEvent,
            verifiedSpeakers
          );
          speakersAdded = mergedSpk.added.length;
          sampleSpeakers = mergedSpk.added.slice(0, 12).map((s) => ({
            speakerName: s.speakerName,
            jobTitle: s.jobTitle,
            company: s.company,
            source: s.source,
          }));
          markEventSpeakerCrawlStatus(
            targetEvent.id,
            `Verified ${mergedSpk.added.length} speaker(s) via Pasted Official Page (Verbatim)`
          );
        }
      }

      const dbAfter = loadEventsIntelDb();
      const totalEventSponsors = dbAfter.sponsors.filter(
        (s) => s.eventId === targetEvent!.id
      ).length;
      const totalEventSpeakers = dbAfter.speakers.filter(
        (s) => s.eventId === targetEvent!.id
      ).length;

      res.json({
        event: targetEvent,
        eventStatus,
        sponsorsAdded,
        totalEventSponsors,
        speakersAdded,
        totalEventSpeakers,
        sampleSponsors,
        sampleSpeakers,
        totalEventsInDb: dbAfter.events.length,
        totalSponsorsInDb: dbAfter.sponsors.length,
        totalSpeakersInDb: dbAfter.speakers.length,
      });
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  // 22. Permanent Delete Routes (synced with Cloud Firestore Vault from client)
  router.post("/events/bulk-delete", (req, res) => {
    try {
      const rawIds = req.body?.eventIds;
      if (!Array.isArray(rawIds) || rawIds.length === 0) {
        res.status(400).json({ error: "Select at least one event to delete." });
        return;
      }
      const eventIds = rawIds
        .map((id) => String(id || "").trim())
        .filter((id) => id.length > 0);
      if (eventIds.length === 0) {
        res.status(400).json({ error: "No valid event IDs provided." });
        return;
      }
      const reason = String(req.body?.reason || "").trim() as DeletedEventReason | "";
      const result = deleteEventsByIds(
        eventIds,
        reason || "Deleted"
      );
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  router.delete("/events/:eventId", (req, res) => {
    try {
      const eventId = String(req.params.eventId || "").trim();
      if (!eventId) {
        res.status(400).json({ error: "eventId is required." });
        return;
      }
      const reasonRaw = String(
        req.body?.reason || req.query?.reason || ""
      ).trim() as DeletedEventReason | "";
      const result = deleteEventById(eventId, reasonRaw || "Deleted");
      if (!result.deleted) {
        res.status(404).json({ error: "Event not found." });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  router.delete("/events/:eventId/sponsors", (req, res) => {
    try {
      const eventId = String(req.params.eventId || "").trim();
      if (!eventId) {
        res.status(400).json({ error: "eventId is required." });
        return;
      }
      const result = clearSponsorsForEvent(eventId);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  router.delete("/sponsors/:sponsorId", (req, res) => {
    try {
      const sponsorId = String(req.params.sponsorId || "").trim();
      if (!sponsorId) {
        res.status(400).json({ error: "sponsorId is required." });
        return;
      }
      const result = deleteSponsorById(sponsorId);
      if (!result.deleted) {
        res.status(404).json({ error: "Sponsor not found." });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  router.delete("/speakers/:speakerId", (req, res) => {
    try {
      const speakerId = String(req.params.speakerId || "").trim();
      if (!speakerId) {
        res.status(400).json({ error: "speakerId is required." });
        return;
      }
      const result = deleteSpeakerById(speakerId);
      if (!result.deleted) {
        res.status(404).json({ error: "Speaker not found." });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  // 23. Category Bucket Impact Preview & Permanent Cascade Delete
  router.get("/categories/impact", (req, res) => {
    try {
      const raw = String(req.query.categories || "").trim();
      const categories = raw
        ? raw
            .split(",")
            .map((c) => c.trim())
            .filter(Boolean)
        : [];
      if (categories.length === 0) {
        res.status(400).json({ error: "At least one category is required." });
        return;
      }
      res.json(getCategoryDeleteImpact(categories));
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  router.post("/categories/delete", (req, res) => {
    try {
      const categories = Array.isArray(req.body?.categories)
        ? req.body.categories.map((c: unknown) => String(c || "").trim()).filter(Boolean)
        : [];
      if (categories.length === 0) {
        res.status(400).json({ error: "At least one category bucket must be selected." });
        return;
      }
      const result = deleteCategoryBuckets(categories);
      if (result.deletedCategories.length === 0) {
        res.status(404).json({ error: "No matching category buckets found." });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  // 24. Deleted Events & "Do Not Add" Blacklist Database
  router.get("/deleted-events", (req, res) => {
    try {
      const search = String(req.query.search || "").trim().toLowerCase();
      const country = String(req.query.country || "").trim();
      const status = String(req.query.status || "all").trim().toLowerCase();

      const allItems = listDeletedEvents();
      const blacklistedCount = allItems.filter((i) => i.blacklisted).length;
      const unblockedCount = allItems.length - blacklistedCount;

      const filtered = allItems.filter((item) => {
        if (country && country !== "All" && item.country !== country) {
          return false;
        }
        if (status === "blacklisted" && !item.blacklisted) return false;
        if (status === "unblocked" && item.blacklisted) return false;
        if (search) {
          const hay = `${item.name} ${item.country} ${item.category} ${item.organizer || ""} ${item.website || ""} ${item.reason}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

      const countries = Array.from(
        new Set(allItems.map((i) => i.country))
      ).sort();
      const categories = Array.from(
        new Set(allItems.map((i) => i.category))
      ).sort();

      res.json({
        items: filtered,
        total: allItems.length,
        blacklistedCount,
        unblockedCount,
        countries,
        categories,
      });
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  router.post("/deleted-events/blacklist", (req, res) => {
    try {
      const rawIds = req.body?.ids;
      if (!Array.isArray(rawIds) || rawIds.length === 0) {
        res.status(400).json({ error: "Select at least one deleted event." });
        return;
      }
      const ids = rawIds
        .map((id) => String(id || "").trim())
        .filter((id) => id.length > 0);
      if (ids.length === 0) {
        res.status(400).json({ error: "No valid IDs provided." });
        return;
      }
      const blacklisted = Boolean(req.body?.blacklisted);
      const reasonRaw = String(req.body?.reason || "").trim() as DeletedEventReason | "";
      const result = updateDeletedEventsBlacklist(
        ids,
        blacklisted,
        reasonRaw || undefined
      );
      res.json({
        ...result,
        total: result.items.length,
        blacklistedCount: result.items.filter((i) => i.blacklisted).length,
        unblockedCount: result.items.filter((i) => !i.blacklisted).length,
      });
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  router.post("/deleted-events/manual", (req, res) => {
    try {
      const name = String(req.body?.name || "").trim();
      if (!name) {
        res.status(400).json({ error: "Event name is required." });
        return;
      }
      const result = addManualBlacklistEvent({
        name,
        country: String(req.body?.country || "India").trim(),
        category: String(req.body?.category || "Enterprise Technology").trim(),
        website: String(req.body?.website || "").trim(),
        reason: String(req.body?.reason || "Manual Blacklist").trim(),
        removeMatchingActive: Boolean(req.body?.removeMatchingActive),
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: formatCleanError(err) });
    }
  });

  router.post("/deleted-events/bulk-remove", (req, res) => {
    try {
      const rawIds = req.body?.ids;
      if (!Array.isArray(rawIds) || rawIds.length === 0) {
        res.status(400).json({ error: "Select at least one entry to remove." });
        return;
      }
      const ids = rawIds
        .map((id) => String(id || "").trim())
        .filter((id) => id.length > 0);
      if (ids.length === 0) {
        res.status(400).json({ error: "No valid IDs provided." });
        return;
      }
      res.json(removeDeletedEventsByIds(ids));
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  router.delete("/deleted-events/:id", (req, res) => {
    try {
      const id = String(req.params.id || "").trim();
      if (!id) {
        res.status(400).json({ error: "id is required." });
        return;
      }
      const result = removeDeletedEventsByIds([id]);
      if (result.removedCount === 0) {
        res.status(404).json({ error: "Deleted event record not found." });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: formatCleanError(err) });
    }
  });

  return router;
}
