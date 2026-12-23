import express from "express";
import { GoogleGenAI } from "@google/genai";
import {
  ALL_NEWS_MARKETS,
  DEFAULT_NEWS_MARKETS,
  DEFAULT_RETENTION_MONTHS,
  EXCLUDED_BY_DEFAULT_MARKETS,
  NEWS_CATEGORIES,
  type IncomingVerifiedNewsEntry,
  type NewsCategory,
  type NewsMarket,
  type NewsSignalType,
  canonicalizeArticleUrl,
  csvEscapeNews,
  deleteNewsProspectById,
  enrichNewsProspectRecord,
  exportNewsProspectsForSync,
  getCutoffDateForMonths,
  hydrateNewsProspectsFromCloud,
  isExcludedMediaOrGiantCompany,
  isNonSponsorNewsHeadline,
  isValidCompanyWebsiteUrl,
  isValidVerifiedHttpUrl,
  loadNewsProspectsDb,
  mergeVerifiedNewsProspects,
  updateRetentionMonths,
} from "./newsProspectsStore.ts";

const EXTRACTION_MODELS: Array<{
  model: string;
  thinkingLevel: "minimal" | "low";
}> = [
  { model: "gemini-helium", thinkingLevel: "minimal" },
  { model: "gemini-3.5-flash-lite", thinkingLevel: "minimal" },
  { model: "gemini-4-hydrogen", thinkingLevel: "low" },
];
const MODEL_CALL_TIMEOUT_MS = 60000;
const EXTRACTION_BATCH_SIZE = 12;
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const CATEGORY_QUERY_MAP: Record<NewsCategory, string> = {
  "Enterprise Technology":
    '("enterprise software" OR "B2B SaaS" OR ERP OR "digital transformation" OR "workflow automation" OR "observability" OR ITSM)',
  "Data Centre & Cloud":
    '("data center" OR "data centre" OR "cloud security" OR "cloud infrastructure" OR "colocation" OR "cloud platform" OR "hyperscale" OR "hybrid cloud")',
  Cybersecurity:
    '(cybersecurity OR "cyber security" OR "zero trust" OR ransomware OR SOC OR IAM OR EDR OR "threat intelligence" OR "network security" OR AppSec)',
  "Customer Experience & MarTech":
    '(martech OR "customer experience" OR "CRM platform" OR "marketing automation" OR "CDP" OR "customer engagement" OR "conversational AI" OR "CX software")',
  "Enterprise AI & Data":
    '("enterprise AI" OR "AI platform" OR "AI startup" OR "data platform" OR "data analytics" OR MLOps OR "AI security" OR "vector database" OR "agentic AI")',
  "FinTech & Digital Economy":
    '("B2B fintech" OR "payment infrastructure" OR "treasury software" OR "regtech" OR "embedded finance" OR "digital lending" OR "fraud detection" OR "compliance platform")',
};

const VALID_SIGNAL_TYPES: NewsSignalType[] = [
  "Startup Funding",
  "Product Launch",
  "Market Expansion",
  "Strategic Partnership",
  "Press Release",
  "Enterprise News",
];

interface RawRssArticle {
  title: string;
  url: string;
  publisher: string;
  publisherUrl?: string;
  publishedAt: string;
  category: NewsCategory;
  country: NewsMarket;
  feedKind: "funding" | "news";
}

interface NewsScanJob {
  running: boolean;
  cancelRequested: boolean;
  startedAt: string | null;
  lookbackMonths: number;
  currentStep: string;
  progressPct: number;
  feedsChecked: number;
  totalFeeds: number;
  articlesFetched: number;
  companiesAdded: number;
  articlesAdded: number;
  duplicatesSkipped: number;
  lastError: string | null;
}

const scanJob: NewsScanJob = {
  running: false,
  cancelRequested: false,
  startedAt: null,
  lookbackMonths: DEFAULT_RETENTION_MONTHS,
  currentStep: "Idle",
  progressPct: 0,
  feedsChecked: 0,
  totalFeeds: 0,
  articlesFetched: 0,
  companiesAdded: 0,
  articlesAdded: 0,
  duplicatesSkipped: 0,
  lastError: null,
};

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

function decodeXmlEntities(raw: string): string {
  return String(raw || "")
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    })
    .trim();
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Request timed out after ${ms}ms`)),
      ms
    );
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

function extractJsonArray<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw.trim()) as T;
  } catch {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        return fallback;
      }
    }
    const objMatch = raw.match(/\{[\s\S]*\}/);
    if (objMatch) {
      try {
        return JSON.parse(objMatch[0]) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

async function verifyCompanyWebsiteLive(rawUrl?: string): Promise<string> {
  const clean = String(rawUrl || "").trim();
  if (!clean) return "";
  const withProto = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
  if (!isValidCompanyWebsiteUrl(withProto)) return "";

  let origin = "";
  try {
    const parsed = new URL(withProto);
    origin = `${parsed.protocol}//${parsed.hostname}`;
  } catch {
    return "";
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(origin, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": BROWSER_USER_AGENT,
        Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
      },
    });
    clearTimeout(timer);
    if (
      (res.status >= 200 && res.status < 400) ||
      res.status === 401 ||
      res.status === 403 ||
      res.status === 405 ||
      res.status === 429
    ) {
      const finalUrl = res.url || origin;
      try {
        const fp = new URL(finalUrl);
        const normalized = `${fp.protocol}//${fp.hostname}`;
        return isValidCompanyWebsiteUrl(normalized) ? normalized : origin;
      } catch {
        return origin;
      }
    }
    return "";
  } catch {
    return "";
  }
}

async function fetchLiveGoogleNewsRss(
  query: string,
  category: NewsCategory,
  country: NewsMarket,
  feedKind: "funding" | "news",
  cutoffMs: number,
  maxItems = 25
): Promise<RawRssArticle[]> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
  let xml = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 11000);
      const res = await fetch(url, {
        method: "GET",
        signal: controller.signal,
        headers: {
          "User-Agent": BROWSER_USER_AGENT,
          Accept: "application/rss+xml,application/xml,text/xml,*/*;q=0.8",
        },
      });
      clearTimeout(timer);
      if (res.ok) {
        xml = await res.text();
        break;
      }
      if (res.status === 429 || res.status >= 500) {
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        continue;
      }
      return [];
    } catch {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }
      return [];
    }
  }
  if (!xml) return [];

  const items: RawRssArticle[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  const nowMaxMs = Date.now() + 86400000;
  let block: RegExpExecArray | null;

  while ((block = itemRegex.exec(xml)) !== null && items.length < maxItems) {
    const inner = block[1];
    const titleMatch = inner.match(/<title>([\s\S]*?)<\/title>/i);
    const linkMatch = inner.match(/<link>([\s\S]*?)<\/link>/i);
    const pubMatch = inner.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    const sourceMatch = inner.match(
      /<source(?:\s+url="([^"]*)")?[^>]*>([\s\S]*?)<\/source>/i
    );

    const title = decodeXmlEntities(titleMatch?.[1] || "");
    const link = decodeXmlEntities(linkMatch?.[1] || "");
    const pubRaw = decodeXmlEntities(pubMatch?.[1] || "");
    const publisherUrl = decodeXmlEntities(sourceMatch?.[1] || "");
    const publisherFromTag = decodeXmlEntities(sourceMatch?.[2] || "");

    if (!title || !isValidVerifiedHttpUrl(link) || !pubRaw) continue;
    if (isNonSponsorNewsHeadline(title)) continue;
    const pubMs = Date.parse(pubRaw);
    if (Number.isNaN(pubMs) || pubMs < cutoffMs || pubMs > nowMaxMs) continue;

    const dashPubMatch = title.match(/\s+[-–|]\s+([^-–|]{2,45})$/);
    const publisher =
      publisherFromTag || dashPubMatch?.[1]?.trim() || "Verified Press";

    items.push({
      title,
      url: link,
      publisher,
      ...(publisherUrl && isValidVerifiedHttpUrl(publisherUrl)
        ? { publisherUrl }
        : {}),
      publishedAt: new Date(pubMs).toISOString(),
      category,
      country,
      feedKind,
    });
  }
  return items;
}

function companyNameAppearsInTitle(companyName: string, title: string): boolean {
  const cleanTitle = title.toLowerCase().replace(/[^a-z0-9\s]/g, " ");
  const cleanCompany = companyName.toLowerCase().replace(/[^a-z0-9\s]/g, " ").trim();
  if (!cleanCompany || cleanCompany.length < 2) return false;
  if (cleanTitle.includes(cleanCompany)) return true;

  const ignore = new Set([
    "inc",
    "ltd",
    "pte",
    "pvt",
    "corp",
    "llc",
    "group",
    "global",
    "tech",
    "technologies",
    "systems",
    "solutions",
    "ai",
    "the",
    "labs",
    "cloud",
  ]);
  const tokens = cleanCompany
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !ignore.has(t));
  if (tokens.length === 0) return false;
  return tokens.every((t) => cleanTitle.includes(t));
}

async function extractVerifiedEntriesFromRssBatch(
  batch: RawRssArticle[],
  sharedWebsiteCache: Map<string, string>
): Promise<IncomingVerifiedNewsEntry[]> {
  if (batch.length === 0) return [];
  const ai = getAiClient();

  const numberedLines = batch
    .map(
      (a, idx) =>
        `[${idx}] (${a.country} | ${a.category} | ${a.feedKind === "funding" ? "Funding Feed" : "News/PR Feed"} | ${a.publisher} | ${a.publishedAt.slice(0, 10)}) ${a.title}`
    )
    .join("\n");

  const prompt = `You are a STRICT Verbatim B2B Event Sponsor Prospect Extractor.
Below are REAL, LIVE Google News RSS headlines.
Extract ONLY genuine B2B technology solution vendors, enterprise SaaS/cloud/cyber/AI/MarTech/FinTech solution providers, or recently funded B2B tech startups EXPLICITLY named in each headline — companies that offer technology solutions or services similar to real sponsors and exhibitors of enterprise tech events in those exact categories.

LIVE HEADLINES:
${numberedLines}

STRICT INCLUSION & EXCLUSION RULES (MANDATORY):
1. Reference each entry ONLY by its exact integer "idx" from the list above.
2. "companyName" MUST be literally spelled inside that exact headline. NEVER invent, guess, or recall a company not written in the headline.
3. STRICTLY EXCLUDE ALL MEDIA & NEWS COMPANIES (e.g., Newsweek, New York Times, NYT, Reuters, Bloomberg, Forbes, CNBC, TechCrunch, Economic Times, Press Gazette, PR Newswire, Business Wire, GlobeNewswire, W.Media, Inc42, YourStory, magazines, newspapers, broadcasters).
4. STRICTLY EXCLUDE MEGA-CAP GIANTS & UNLIKELY SPONSORS: OpenAI, Anthropic, AMD, IBM, Oracle, Google, Alphabet, Amazon, AWS, Accenture, Jio, Reliance Jio, Paytm, PhonePe, Razorpay, Microsoft, Azure, Apple, Meta, NVIDIA, Intel, Cisco, Salesforce, SAP, Adobe, TCS, Infosys, Wipro, HCL, Cognizant, Capgemini, Deloitte, PwC, EY, KPMG, SpaceX, Tesla, Flipkart, Swiggy, Zomato, Uber, Grab, Shopee.
5. STRICTLY EXCLUDE lawsuits, class actions, copyright disputes, regulatory fines, earnings/stock reports, opinion pieces, government agencies, or "Top 10" roundups.
6. Provide "companyWebsite" ONLY as the company's real official corporate domain URL (e.g. "https://examplevendor.com") if you are confident it is genuine (never return news/social/wikipedia links). If unsure, return "".
7. "signalType" must be one of: "Startup Funding" | "Product Launch" | "Market Expansion" | "Strategic Partnership" | "Press Release" | "Enterprise News".
8. Set "fundingAmount" ONLY if a funding round amount is explicitly printed in the headline (e.g. "$50M Series B", "$12M Seed"); otherwise "".
9. Keep "summary" to 1 factual sentence strictly restating what the headline says.
10. Set "isEnterpriseTechProvider" to true ONLY if this company strictly sells/offers B2B technology solutions (software, SaaS, cloud, data centre infrastructure, cybersecurity, enterprise AI/data platform, MarTech/CX software, or enterprise FinTech/payment infrastructure) to other enterprises. Set it to false for VC/investment funds, consumer lenders/BNPL/banks, telcos, BPOs, institutes/associations, event organizers, conglomerates, consumer apps/fashion/travel/agrifood, or agencies.
11. Set "vendorTypeLabel" to "B2B Tech Solution Provider" when true, or a short label describing why it is not (e.g. "VC / Investment Fund", "Consumer Lender / Bank", "Telco / Conglomerate", "Non-B2B-Tech / Vertical") when false.

Return ONLY valid JSON matching the schema.`;

  let rawText: string | undefined;
  let lastErr: unknown;

  for (let i = 0; i < EXTRACTION_MODELS.length; i += 1) {
    const candidate = EXTRACTION_MODELS[i];
    try {
      const interaction = await withTimeout(
        ai.interactions.create({
          model: candidate.model,
          input: prompt,
          store: false,
          generation_config: {
            thinking_level: candidate.thinkingLevel,
          },
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: {
              type: "object",
              properties: {
                items: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      idx: { type: "integer" },
                      companyName: { type: "string" },
                      companyWebsite: { type: "string" },
                      signalType: { type: "string" },
                      fundingAmount: { type: "string" },
                      summary: { type: "string" },
                      isEnterpriseTechProvider: { type: "boolean" },
                      vendorTypeLabel: { type: "string" },
                    },
                    required: [
                      "idx",
                      "companyName",
                      "companyWebsite",
                      "signalType",
                      "fundingAmount",
                      "summary",
                      "isEnterpriseTechProvider",
                      "vendorTypeLabel",
                    ],
                  },
                },
              },
              required: ["items"],
            },
          },
        }),
        MODEL_CALL_TIMEOUT_MS
      );
      rawText = interaction.output_text;
      if (rawText && rawText.trim().length > 0) {
        break;
      }
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("API_KEY_INVALID") || msg.includes("PERMISSION_DENIED")) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 900 * (i + 1)));
    }
  }

  if (!rawText) {
    // Auto-split batch in half if every model timed out on this size
    if (batch.length > 4) {
      const mid = Math.ceil(batch.length / 2);
      const [left, right] = [
        await extractVerifiedEntriesFromRssBatch(
          batch.slice(0, mid),
          sharedWebsiteCache
        ),
        await extractVerifiedEntriesFromRssBatch(
          batch.slice(mid),
          sharedWebsiteCache
        ),
      ];
      return [...left, ...right];
    }
    if (lastErr) throw lastErr;
    return [];
  }

  const parsed = extractJsonArray<{
    items?: Array<{
      idx?: number;
      companyName?: string;
      companyWebsite?: string;
      signalType?: string;
      fundingAmount?: string;
      summary?: string;
      isEnterpriseTechProvider?: boolean;
      vendorTypeLabel?: string;
    }>;
  }>(rawText, { items: [] });

  const candidates: Array<{
    rss: RawRssArticle;
    companyName: string;
    rawWebsite: string;
    finalSignalType: NewsSignalType;
    fundingAmount: string;
    summary: string;
    isTechSolutionProvider?: boolean;
    vendorTypeLabel?: string;
  }> = [];

  for (const row of parsed.items || []) {
    const idx = Number(row.idx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= batch.length) continue;
    const rss = batch[idx];
    const companyName = String(row.companyName || "").trim();
    if (!companyName || companyName.length < 2) continue;

    // Hard code guardrails: exclude media companies, mega-cap giants, and lawsuits
    if (isExcludedMediaOrGiantCompany(companyName).excluded) continue;
    if (isNonSponsorNewsHeadline(rss.title)) continue;
    if (!companyNameAppearsInTitle(companyName, rss.title)) continue;

    const signalType = VALID_SIGNAL_TYPES.includes(
      row.signalType as NewsSignalType
    )
      ? (row.signalType as NewsSignalType)
      : rss.feedKind === "funding"
        ? "Startup Funding"
        : "Enterprise News";

    const looksLikeFunding =
      /\b(rais(?:e|es|ed|ing)|fund(?:ing|ed)|series\s+[a-g]|seed|pre-seed|round|secures?|backs?|led\s+by|valuation|investment|invests|million|billion|\$\d)/i.test(
        rss.title
      );
    const finalSignalType: NewsSignalType =
      signalType === "Startup Funding" && !looksLikeFunding
        ? "Enterprise News"
        : signalType;

    candidates.push({
      rss,
      companyName,
      rawWebsite: String(row.companyWebsite || "").trim(),
      finalSignalType,
      fundingAmount: looksLikeFunding
        ? String(row.fundingAmount || "").trim()
        : "",
      summary: String(row.summary || rss.title).trim(),
      isTechSolutionProvider:
        typeof row.isEnterpriseTechProvider === "boolean"
          ? row.isEnterpriseTechProvider
          : undefined,
      vendorTypeLabel: String(row.vendorTypeLabel || "").trim() || undefined,
    });
  }

  // Verify official company websites live using shared cross-batch cache
  const uncachedWebsites = Array.from(
    new Set(
      candidates
        .map((c) => c.rawWebsite)
        .filter((u) => Boolean(u) && !sharedWebsiteCache.has(u))
    )
  );
  const webBatchSize = 10;
  for (let i = 0; i < uncachedWebsites.length; i += webBatchSize) {
    const slice = uncachedWebsites.slice(i, i + webBatchSize);
    const verified = await Promise.all(
      slice.map(async (u) => ({
        raw: u,
        verified: await verifyCompanyWebsiteLive(u),
      }))
    );
    for (const v of verified) {
      sharedWebsiteCache.set(v.raw, v.verified);
    }
  }

  return candidates.map((c) => ({
    companyName: c.companyName,
    companyWebsite: c.rawWebsite
      ? sharedWebsiteCache.get(c.rawWebsite) || ""
      : "",
    category: c.rss.category,
    country: c.rss.country,
    title: c.rss.title,
    url: c.rss.url,
    publisher: c.rss.publisher,
    publisherUrl: c.rss.publisherUrl,
    publishedAt: c.rss.publishedAt,
    signalType: c.finalSignalType,
    fundingAmount: c.fundingAmount,
    summary: c.summary,
    isTechSolutionProvider: c.isTechSolutionProvider,
    vendorTypeLabel: c.vendorTypeLabel,
  }));
}

function buildDateWindowSlices(
  lookbackMonths: number
): Array<{ after: string; before?: string; label: string }> {
  const now = new Date();
  const safeMonths = Math.min(
    24,
    Math.max(1, Math.round(lookbackMonths || DEFAULT_RETENTION_MONTHS))
  );
  const fullCutoff = getCutoffDateForMonths(safeMonths, now);

  if (safeMonths <= 6) {
    return [
      {
        after: fullCutoff.toISOString().slice(0, 10),
        label: `last ${safeMonths}m`,
      },
    ];
  }

  // Split long ranges into 2 slices so Google News RSS returns deep historical coverage too
  const midMonths = Math.ceil(safeMonths / 2);
  const midDate = getCutoffDateForMonths(midMonths, now);
  const midIso = midDate.toISOString().slice(0, 10);
  const fullIso = fullCutoff.toISOString().slice(0, 10);
  return [
    { after: midIso, label: `recent ${midMonths}m` },
    { after: fullIso, before: midIso, label: `older ${midMonths}–${safeMonths}m` },
  ];
}

async function runBackgroundNewsScan(options: {
  markets: NewsMarket[];
  categories: NewsCategory[];
  mode: "both" | "funding" | "news";
  lookbackMonths: number;
}) {
  const safeMonths = Math.min(
    24,
    Math.max(1, Math.round(options.lookbackMonths || DEFAULT_RETENTION_MONTHS))
  );
  if (safeMonths > DEFAULT_RETENTION_MONTHS) {
    updateRetentionMonths(safeMonths);
  }
  const cutoffDate = getCutoffDateForMonths(safeMonths);
  const cutoffMs = cutoffDate.getTime();
  const slices = buildDateWindowSlices(safeMonths);

  // Build deep, exhaustive multi-angle RSS tasks interleaved evenly across all selected categories
  const tasks: Array<{
    market: NewsMarket;
    category: NewsCategory;
    feedKind: "funding" | "news";
    query: string;
    windowLabel: string;
  }> = [];

  for (const slice of slices) {
    const dateFilter = slice.before
      ? `after:${slice.after} before:${slice.before}`
      : `after:${slice.after}`;

    for (const category of options.categories) {
      const catQ = CATEGORY_QUERY_MAP[category];
      for (const market of options.markets) {
        if (options.mode === "both" || options.mode === "funding") {
          tasks.push({
            market,
            category,
            feedKind: "funding",
            windowLabel: slice.label,
            query: `"${market}" ${catQ} (raises OR funding OR "Series A" OR "Series B" OR "Series C" OR "seed round") ${dateFilter}`,
          });
          tasks.push({
            market,
            category,
            feedKind: "funding",
            windowLabel: slice.label,
            query: `"${market}" ${catQ} (secures OR "pre-Series" OR "Series D" OR "growth equity" OR "venture funding" OR "funding round") ${dateFilter}`,
          });
        }
        if (options.mode === "both" || options.mode === "news") {
          tasks.push({
            market,
            category,
            feedKind: "news",
            windowLabel: slice.label,
            query: `"${market}" ${catQ} (launches OR announces OR unveils OR "new platform" OR expands) ${dateFilter}`,
          });
          tasks.push({
            market,
            category,
            feedKind: "news",
            windowLabel: slice.label,
            query: `"${market}" ${catQ} (partnership OR "press release" OR appoints OR opens OR collaborates) ${dateFilter}`,
          });
          // Dedicated wire press releases on recent slice for richer B2B vendor discovery
          if (!slice.before) {
            tasks.push({
              market,
              category,
              feedKind: "news",
              windowLabel: "press wires",
              query: `"${market}" ${catQ} (site:prnewswire.com OR site:businesswire.com OR site:globenewswire.com) after:${slice.after}`,
            });
          }
        }
      }
    }
  }

  scanJob.running = true;
  scanJob.cancelRequested = false;
  scanJob.startedAt = new Date().toISOString();
  scanJob.lookbackMonths = safeMonths;
  scanJob.currentStep = `Launching deep scan across ${tasks.length} live feeds (last ${safeMonths} month${safeMonths === 1 ? "" : "s"})...`;
  scanJob.progressPct = 2;
  scanJob.feedsChecked = 0;
  scanJob.totalFeeds = tasks.length;
  scanJob.articlesFetched = 0;
  scanJob.companiesAdded = 0;
  scanJob.articlesAdded = 0;
  scanJob.duplicatesSkipped = 0;
  scanJob.lastError = null;

  try {
    const seenFeedUrls = new Set<string>();
    const allByCategory = new Map<NewsCategory, RawRssArticle[]>();
    for (const cat of options.categories) allByCategory.set(cat, []);

    const fetchConcurrency = 5;
    for (let i = 0; i < tasks.length; i += fetchConcurrency) {
      if (scanJob.cancelRequested) break;
      const chunk = tasks.slice(i, i + fetchConcurrency);
      scanJob.currentStep = `Deep RSS scrape (${chunk[0].category} · ${chunk[0].market} · ${chunk[0].windowLabel})...`;
      const results = await Promise.all(
        chunk.map((t) =>
          fetchLiveGoogleNewsRss(
            t.query,
            t.category,
            t.market,
            t.feedKind,
            cutoffMs,
            25
          )
        )
      );
      for (const list of results) {
        for (const item of list) {
          const cu = canonicalizeArticleUrl(item.url);
          if (seenFeedUrls.has(cu)) {
            scanJob.duplicatesSkipped += 1;
            continue;
          }
          seenFeedUrls.add(cu);
          allByCategory.get(item.category)?.push(item);
        }
      }
      scanJob.feedsChecked = Math.min(tasks.length, i + chunk.length);
      scanJob.articlesFetched = seenFeedUrls.size;
      scanJob.progressPct = Math.min(
        45,
        Math.round((scanJob.feedsChecked / Math.max(1, tasks.length)) * 43) + 2
      );
    }

    // Round-robin interleave articles across categories so every bucket fills evenly
    const allRawArticles: RawRssArticle[] = [];
    const maxLen = Math.max(
      0,
      ...Array.from(allByCategory.values()).map((arr) => arr.length)
    );
    for (let idx = 0; idx < maxLen; idx += 1) {
      for (const cat of options.categories) {
        const list = allByCategory.get(cat);
        if (list && idx < list.length) {
          allRawArticles.push(list[idx]);
        }
      }
    }

    const totalBatches = Math.max(
      1,
      Math.ceil(allRawArticles.length / EXTRACTION_BATCH_SIZE)
    );
    const sharedWebsiteCache = new Map<string, string>();
    let fatalAuthError: string | null = null;
    let skippedBatches = 0;

    for (let b = 0; b < allRawArticles.length; b += EXTRACTION_BATCH_SIZE) {
      if (scanJob.cancelRequested) break;
      const batch = allRawArticles.slice(b, b + EXTRACTION_BATCH_SIZE);
      const batchNum = Math.floor(b / EXTRACTION_BATCH_SIZE) + 1;
      scanJob.currentStep = `Extracting & verifying B2B vendors (batch ${batchNum}/${totalBatches} · ${scanJob.companiesAdded} new found)...`;
      try {
        const verifiedEntries = await extractVerifiedEntriesFromRssBatch(
          batch,
          sharedWebsiteCache
        );
        const merged = mergeVerifiedNewsProspects(
          verifiedEntries,
          false,
          safeMonths
        );
        scanJob.companiesAdded += merged.companiesAdded;
        scanJob.articlesAdded += merged.articlesAdded;
        scanJob.duplicatesSkipped += merged.duplicatesSkipped;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.includes("API_KEY_INVALID") ||
          msg.includes("PERMISSION_DENIED") ||
          msg.includes("GEMINI_API_KEY")
        ) {
          fatalAuthError = msg;
          scanJob.lastError = msg;
          break;
        }
        // Keep scanning remaining batches even if one tiny split fails transiently
        skippedBatches += 1;
      }
      scanJob.progressPct = Math.min(
        98,
        45 + Math.round((batchNum / totalBatches) * 53)
      );
    }

    if (fatalAuthError) {
      scanJob.currentStep = `Scan stopped: ${fatalAuthError}`;
    } else if (!scanJob.cancelRequested) {
      mergeVerifiedNewsProspects([], true, safeMonths);
      const skippedNote =
        skippedBatches > 0 ? ` (${skippedBatches} small batch retried/skipped)` : "";
      scanJob.lastError = null;
      scanJob.currentStep = `Completed deep scan (last ${safeMonths}m): ${scanJob.companiesAdded} new B2B sponsor prospects, ${scanJob.articlesAdded} exclusive verified articles across ${scanJob.feedsChecked} feeds.${skippedNote}`;
      scanJob.progressPct = 100;
    } else {
      scanJob.currentStep = `Stopped after saving ${scanJob.companiesAdded} prospects & ${scanJob.articlesAdded} exclusive articles.`;
    }
  } catch (err) {
    scanJob.lastError = err instanceof Error ? err.message : String(err);
    scanJob.currentStep = `Scan error: ${scanJob.lastError}`;
  } finally {
    scanJob.running = false;
    scanJob.cancelRequested = false;
  }
}

function parseMultiList(raw: unknown): string[] {
  const str = String(raw || "").trim();
  if (!str || str.toLowerCase() === "all") return [];
  return str
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function createNewsProspectsRouter(): express.Router {
  const router = express.Router();

  // 1. Overview & live Category Bucket counts
  router.get("/overview", (req, res) => {
    const db = loadNewsProspectsDb();
    const includeExtended =
      String(req.query.includeExtendedMarkets || "false").toLowerCase() ===
      "true";
    const techProvidersOnly =
      String(req.query.techProvidersOnly || "false").toLowerCase() === "true";
    const activeMarkets: readonly string[] = includeExtended
      ? ALL_NEWS_MARKETS
      : DEFAULT_NEWS_MARKETS;

    const categoryCounts: Record<string, number> = {};
    for (const cat of NEWS_CATEGORIES) categoryCounts[cat] = 0;

    const countryCounts: Record<string, number> = {};
    for (const m of ALL_NEWS_MARKETS) countryCounts[m] = 0;

    let totalCompanies = 0;
    let totalUniqueArticles = 0;
    let startupFundingCompanies = 0;
    let techSolutionProvidersCount = 0;

    for (const rawComp of db.companies) {
      const c = enrichNewsProspectRecord(rawComp);
      if (!techProvidersOnly || c.isTechSolutionProvider) {
        countryCounts[c.country] = (countryCounts[c.country] || 0) + 1;
      }
      if (!activeMarkets.includes(c.country)) continue;
      if (c.isTechSolutionProvider) techSolutionProvidersCount += 1;
      if (techProvidersOnly && !c.isTechSolutionProvider) continue;
      totalCompanies += 1;
      totalUniqueArticles += c.articles.length;
      if (c.isStartupFunding) startupFundingCompanies += 1;
      if (categoryCounts[c.category] !== undefined) {
        categoryCounts[c.category] += 1;
      }
    }

    const retentionMonths = Math.min(
      24,
      Math.max(DEFAULT_RETENTION_MONTHS, db.retentionMonths || DEFAULT_RETENTION_MONTHS)
    );
    const cutoffDate = getCutoffDateForMonths(retentionMonths)
      .toISOString()
      .slice(0, 10);

    res.json({
      totalCompanies,
      totalUniqueArticles,
      startupFundingCompanies,
      techSolutionProvidersCount,
      defaultMarkets: DEFAULT_NEWS_MARKETS,
      excludedByDefaultMarkets: EXCLUDED_BY_DEFAULT_MARKETS,
      allMarkets: ALL_NEWS_MARKETS,
      categories: NEWS_CATEGORIES,
      categoryCounts,
      countryCounts,
      retentionMonths,
      cutoffDate,
      lastScanAt: db.lastScanAt,
      job: scanJob,
    });
  });

  // 2. Paginated, deduplicated company list
  router.get("/prospects", (req, res) => {
    const db = loadNewsProspectsDb();
    const includeExtended =
      String(req.query.includeExtendedMarkets || "false").toLowerCase() ===
      "true";
    const techProvidersOnly =
      String(req.query.techProvidersOnly || "false").toLowerCase() === "true";
    const allowedMarkets: readonly string[] = includeExtended
      ? ALL_NEWS_MARKETS
      : DEFAULT_NEWS_MARKETS;

    const categoriesFilter = parseMultiList(req.query.categories);
    const countriesFilter = parseMultiList(req.query.countries);
    const signalFilter = String(req.query.signal || "all").toLowerCase();
    const search = String(req.query.search || "").trim().toLowerCase();
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(
      1000,
      Math.max(10, parseInt(String(req.query.limit || "100"), 10) || 100)
    );

    const filtered = db.companies
      .map((rawComp) => enrichNewsProspectRecord(rawComp))
      .filter((c) => {
        if (!allowedMarkets.includes(c.country)) return false;
        if (techProvidersOnly && !c.isTechSolutionProvider) return false;
        if (countriesFilter.length > 0 && !countriesFilter.includes(c.country)) {
          return false;
        }
        if (
          categoriesFilter.length > 0 &&
          !categoriesFilter.includes(c.category)
        ) {
          return false;
        }
        if (signalFilter === "funding" && !c.isStartupFunding) return false;
        if (signalFilter === "news" && c.isStartupFunding) return false;
        if (search) {
          const articleHay = c.articles
            .map((a) => `${a.title} ${a.publisher} ${a.fundingAmount || ""}`)
            .join(" ");
          const hay = `${c.companyName} ${c.companyWebsite || ""} ${c.category} ${c.country} ${c.vendorTypeLabel || ""} ${c.latestSignalType} ${c.latestFundingAmount || ""} ${articleHay}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;

    res.json({
      items: filtered.slice(start, start + limit),
      total,
      page: safePage,
      limit,
      totalPages,
    });
  });

  // 3. Start Live Verified News & Startup Funding Scan (supports custom lookbackMonths 1..24)
  router.post("/scan", (req, res) => {
    if (scanJob.running) {
      res.json({ started: false, alreadyRunning: true, job: scanJob });
      return;
    }
    const includeExtended = Boolean(req.body?.includeExtendedMarkets ?? false);
    const rawMarkets = Array.isArray(req.body?.markets)
      ? req.body.markets.map(String)
      : [];
    const markets =
      rawMarkets.length > 0
        ? ALL_NEWS_MARKETS.filter((m) => rawMarkets.includes(m))
        : includeExtended
          ? [...ALL_NEWS_MARKETS]
          : [...DEFAULT_NEWS_MARKETS];

    const rawCategories = Array.isArray(req.body?.categories)
      ? req.body.categories.map(String)
      : [];
    const categories =
      rawCategories.length > 0
        ? NEWS_CATEGORIES.filter((c) => rawCategories.includes(c))
        : [...NEWS_CATEGORIES];

    const mode =
      req.body?.mode === "funding" || req.body?.mode === "news"
        ? req.body.mode
        : "both";

    const lookbackMonths = Math.min(
      24,
      Math.max(
        1,
        Math.round(Number(req.body?.lookbackMonths) || DEFAULT_RETENTION_MONTHS)
      )
    );

    if (markets.length === 0 || categories.length === 0) {
      res
        .status(400)
        .json({ error: "Select at least one market and category to scan." });
      return;
    }

    void runBackgroundNewsScan({ markets, categories, mode, lookbackMonths });
    res.json({ started: true, job: scanJob });
  });

  // 4. Cancel running scan
  router.post("/scan/cancel", (_req, res) => {
    if (scanJob.running) {
      scanJob.cancelRequested = true;
      scanJob.currentStep = "Stopping scan gracefully...";
    }
    res.json({ ok: true, job: scanJob });
  });

  // 5. Delete a company prospect row
  router.delete("/prospects/:id", (req, res) => {
    const id = String(req.params.id || "").trim();
    if (!id) {
      res.status(400).json({ error: "id is required." });
      return;
    }
    const deleted = deleteNewsProspectById(id);
    if (!deleted) {
      res.status(404).json({ error: "Prospect not found." });
      return;
    }
    res.json({ deleted: true, id });
  });

  // 6. Export CSV (includes Company Website column)
  router.get("/export", (req, res) => {
    const db = loadNewsProspectsDb();
    const includeExtended =
      String(req.query.includeExtendedMarkets || "false").toLowerCase() ===
      "true";
    const techProvidersOnly =
      String(req.query.techProvidersOnly || "false").toLowerCase() === "true";
    const allowedMarkets: readonly string[] = includeExtended
      ? ALL_NEWS_MARKETS
      : DEFAULT_NEWS_MARKETS;

    const categoriesFilter = parseMultiList(req.query.categories);
    const countriesFilter = parseMultiList(req.query.countries);
    const signalFilter = String(req.query.signal || "all").toLowerCase();
    const search = String(req.query.search || "").trim().toLowerCase();

    const filtered = db.companies
      .map((rawComp) => enrichNewsProspectRecord(rawComp))
      .filter((c) => {
        if (!allowedMarkets.includes(c.country)) return false;
        if (techProvidersOnly && !c.isTechSolutionProvider) return false;
        if (countriesFilter.length > 0 && !countriesFilter.includes(c.country)) {
          return false;
        }
        if (
          categoriesFilter.length > 0 &&
          !categoriesFilter.includes(c.category)
        ) {
          return false;
        }
        if (signalFilter === "funding" && !c.isStartupFunding) return false;
        if (signalFilter === "news" && c.isStartupFunding) return false;
        if (search) {
          const hay = `${c.companyName} ${c.companyWebsite || ""} ${c.category} ${c.country} ${c.vendorTypeLabel || ""} ${c.latestSignalType} ${c.articles.map((a) => a.title).join(" ")}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

    const header = [
      "Company Name",
      "Company Website",
      "Category",
      "Market",
      "Startup Funding",
      "Funding Amount",
      "Latest Signal",
      "Latest Article Date",
      "Unique Articles Count",
      "Latest Article Title",
      "Publisher",
      "Verified Article URL",
    ].join(",");

    const lines = filtered.map((c) => {
      const latest = c.articles[0];
      return [
        csvEscapeNews(c.companyName),
        csvEscapeNews(c.companyWebsite || ""),
        csvEscapeNews(c.category),
        csvEscapeNews(c.country),
        c.isStartupFunding ? "Yes" : "No",
        csvEscapeNews(c.latestFundingAmount || ""),
        csvEscapeNews(c.latestSignalType),
        csvEscapeNews(latest?.publishedAt.slice(0, 10) || ""),
        String(c.articles.length),
        csvEscapeNews(latest?.title || ""),
        csvEscapeNews(latest?.publisher || ""),
        csvEscapeNews(latest?.url || ""),
      ].join(",");
    });

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="nexusops-news-pr-prospects.csv"`
    );
    res.send([header, ...lines].join("\n"));
  });

  // 7. Cloud Vault Sync Export (returns all verified News & PR sponsor prospects for Firestore backup)
  router.get("/sync-export", (_req, res) => {
    try {
      res.json(exportNewsProspectsForSync());
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Could not export news prospects for sync.",
      });
    }
  });

  // 8. Cloud Vault Additive Hydrate (merges cloud-persisted News & PR sponsor prospects back into active DB)
  router.post("/sync-hydrate", (req, res) => {
    try {
      const companies = Array.isArray(req.body?.companies)
        ? req.body.companies
        : [];
      const retentionMonths = Number(req.body?.retentionMonths);
      if (Number.isFinite(retentionMonths) && retentionMonths > 0) {
        updateRetentionMonths(retentionMonths);
      }
      const result = hydrateNewsProspectsFromCloud(companies);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Could not hydrate news prospects from cloud.",
      });
    }
  });

  return router;
}
