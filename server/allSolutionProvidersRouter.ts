import express from "express";
import {
  ALL_PROVIDER_MARKETS,
  CORE_PROVIDER_MARKETS,
  EXTENDED_PROVIDER_MARKETS,
  PROVIDER_CATEGORIES,
  buildProviderMatchKeys,
  csvEscapeProvider,
  deleteSolutionProviderById,
  exportSolutionProvidersForSync,
  hydrateSolutionProvidersFromCloud,
  loadAllSolutionProvidersDb,
  mergeDiscoveredProviders,
  mergeSourcesIntoMasterDb,
  type BudgetFitTier,
  type IncomingDiscoveredProvider,
  type ProviderCategory,
  type ProviderMarket,
} from "./allSolutionProvidersStore.ts";
import {
  canonicalizeArticleUrl,
  getCutoffDateForMonths,
  isExcludedMediaOrGiantCompany,
  isNonSponsorNewsHeadline,
  isValidCompanyWebsiteUrl,
  isValidVerifiedHttpUrl,
  loadNewsProspectsDb,
} from "./newsProspectsStore.ts";
import {
  isValidPublicHttpUrl,
  loadEventsIntelDb,
} from "./eventsIntelStore.ts";
import {
  generateJsonWithFailover,
  getLlmProviderStatus,
  parseLlmJson,
  resetAllLlmCooldowns,
  runLlmDiagnostics,
  type LlmProviderId,
} from "./llmProvider.ts";

const EXTRACTION_BATCH_SIZE = 6;
const DISCOVERY_LOOKBACK_MONTHS = 18;
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const CATEGORY_QUERY_MAP: Record<ProviderCategory, string> = {
  "Enterprise Technology":
    '("enterprise software" OR "B2B SaaS" OR ERP OR "digital transformation" OR "workflow automation" OR "observability" OR ITSM)',
  "Data Centre & Cloud":
    '("data center" OR "data centre" OR "cloud security" OR "cloud infrastructure" OR "colocation" OR "cloud platform" OR "hybrid cloud")',
  Cybersecurity:
    '(cybersecurity OR "cyber security" OR "zero trust" OR SOC OR IAM OR EDR OR XDR OR "threat intelligence" OR "network security" OR AppSec)',
  "Customer Experience & MarTech":
    '(martech OR "customer experience" OR "CRM platform" OR "marketing automation" OR "CDP" OR "customer engagement" OR "conversational AI" OR "CX software")',
  "Enterprise AI & Data":
    '("enterprise AI" OR "AI platform" OR "data platform" OR "data analytics" OR MLOps OR "AI security" OR "vector database" OR "agentic AI")',
  "FinTech & Digital Economy":
    '("B2B fintech" OR "payment infrastructure" OR "treasury software" OR "regtech" OR "embedded finance" OR "fraud detection" OR "compliance platform" OR "digital banking")',
};

interface RawSignalArticle {
  title: string;
  url: string;
  publisher: string;
  publishedAt: string;
  category: ProviderCategory;
  market: ProviderMarket;
  feedKind: "funding" | "news" | "wire";
}

interface DiscoveryScanJob {
  running: boolean;
  cancelRequested: boolean;
  startedAt: string | null;
  currentStep: string;
  progressPct: number;
  pairsChecked: number;
  totalPairs: number;
  feedsChecked: number;
  totalFeeds: number;
  headlinesFetched: number;
  batchesDone: number;
  totalBatches: number;
  providersAdded: number;
  providersEnriched: number;
  duplicatesSkipped: number;
  disqualifiedCount: number;
  lastProvider: LlmProviderId | null;
  lastModel: string | null;
  failoversCount: number;
  retriesCount: number;
  skippedBatches: number;
  lastError: string | null;
}

const scanJob: DiscoveryScanJob = {
  running: false,
  cancelRequested: false,
  startedAt: null,
  currentStep: "Idle",
  progressPct: 0,
  pairsChecked: 0,
  totalPairs: 0,
  feedsChecked: 0,
  totalFeeds: 0,
  headlinesFetched: 0,
  batchesDone: 0,
  totalBatches: 0,
  providersAdded: 0,
  providersEnriched: 0,
  duplicatesSkipped: 0,
  disqualifiedCount: 0,
  lastProvider: null,
  lastModel: null,
  failoversCount: 0,
  retriesCount: 0,
  skippedBatches: 0,
  lastError: null,
};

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

async function fetchLiveGoogleNewsRss(
  query: string,
  category: ProviderCategory,
  market: ProviderMarket,
  feedKind: "funding" | "news" | "wire",
  cutoffMs: number,
  maxItems = 25
): Promise<RawSignalArticle[]> {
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

  const items: RawSignalArticle[] = [];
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
      publishedAt: new Date(pubMs).toISOString(),
      category,
      market,
      feedKind,
    });
  }
  return items;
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
      try {
        const fp = new URL(res.url || origin);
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

const EXTRACTION_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    providers: {
      type: "array",
      items: {
        type: "object",
        properties: {
          idx: { type: "integer" },
          companyName: { type: "string" },
          companyWebsite: { type: "string" },
          budgetFitTier: { type: "string" },
          estimatedScale: { type: "string" },
          qualificationReason: { type: "string" },
          recommendedBrand: { type: "string" },
          recommendedFormat: { type: "string" },
          fundingAmount: { type: "string" },
        },
        required: [
          "idx",
          "companyName",
          "companyWebsite",
          "budgetFitTier",
          "estimatedScale",
          "qualificationReason",
          "recommendedBrand",
          "recommendedFormat",
        ],
      },
    },
  },
  required: ["providers"],
};

async function extractQualifiedProvidersFromBatch(params: {
  batch: RawSignalArticle[];
  websiteCache: Map<string, string>;
  preferNvidia: boolean;
}): Promise<{
  providers: IncomingDiscoveredProvider[];
  disqualified: number;
  provider: LlmProviderId;
  model: string;
  failovers: number;
  retries: number;
}> {
  const numberedLines = params.batch
    .map(
      (a, idx) =>
        `[${idx}] (${a.market} | ${a.category} | ${a.feedKind === "funding" ? "Funding Feed" : a.feedKind === "wire" ? "Press Wire" : "News/PR"} | ${a.publisher} | ${a.publishedAt.slice(0, 10)}) ${a.title}`
    )
    .join("\n");

  const prompt = `You are a STRICT Verbatim B2B Enterprise Technology Solution Provider Qualifier.
Below are REAL, LIVE Google News RSS and press-wire headlines.
Extract ONLY genuine B2B Enterprise Technology Solution Providers explicitly named in each headline that sell software, SaaS, cloud/data centre infrastructure, cybersecurity, enterprise AI/data platforms, MarTech/CX software, or B2B FinTech infrastructure to other enterprises and have realistic B2B marketing budget to sponsor conferences or executive roundtables.

LIVE HEADLINES:
${numberedLines}

STRICT VERBATIM, EXCLUSION & BUDGET RULES (MANDATORY):
1. Reference each extracted company ONLY by its exact integer "idx" from the list above.
2. "companyName" MUST literally appear in that exact headline. NEVER invent, recall, or guess a company not printed in the headline.
3. STRICTLY EXCLUDE media/publishers/PR wires (Newsweek, Reuters, Bloomberg, Forbes, CNBC, TechCrunch, Economic Times, Press Gazette, PR Newswire, Business Wire, GlobeNewswire, W.Media, Media Indonesia, Inc42, YourStory, magazines, newspapers, broadcasters).
4. STRICTLY EXCLUDE mega-cap giants, hyperscalers, Big 4 & SI giants: OpenAI, Anthropic, AMD, IBM, Oracle, Google, Alphabet, Amazon, AWS, Accenture, Jio, Paytm, PhonePe, Razorpay, Microsoft, Azure, Apple, Meta, NVIDIA, Intel, Cisco, Salesforce, SAP, Adobe, TCS, Infosys, Wipro, HCL, Cognizant, Capgemini, Deloitte, PwC, EY, KPMG, SpaceX, Tesla, Flipkart, Swiggy, Zomato, Uber, Grab, Shopee.
5. STRICTLY EXCLUDE pure B2C/consumer apps, D2C marketplaces, lawsuits, copyright disputes, regulatory fines, earnings/stock reports, "Top 10" lists, government bodies, universities, analyst firms (Gartner/IDC/Forrester), and event organizers.
6. DISQUALIFY small/under-budgeted organizations: micro-agencies, freelancers, small local resellers, tiny bootstrapped/pre-revenue teams without enterprise scale, Series A+/growth funding, regional GTM presence, or sponsorship history.
7. Provide "companyWebsite" ONLY as the company's real official corporate domain URL (e.g. "https://examplevendor.com"). Never return news, social, wikipedia, or crunchbase URLs. If unsure, return "".
8. "budgetFitTier" MUST be strictly one of: "Enterprise / High Budget" | "Growth / Funded" | "Mid-Market Qualified".
9. "estimatedScale": short factual note from the headline/company scale (e.g. "Series B · $40M", "Enterprise APAC GTM") or "Verified Active Vendor".
10. "qualificationReason": 1 concise factual sentence grounded strictly in the headline explaining B2B tech fit & budget signal.
11. "recommendedBrand": strictly "GTN" | "CTE" | "GTN & CTE".
12. "recommendedFormat": e.g. "Round Table" | "Executive Dinner" | "Flagship Summit".
13. "fundingAmount": ONLY if explicitly stated in the headline (e.g. "$50M Series B"), otherwise "".

Return ONLY valid JSON:
{"providers":[{"idx":0,"companyName":"...","companyWebsite":"https://...","budgetFitTier":"Enterprise / High Budget","estimatedScale":"...","qualificationReason":"...","recommendedBrand":"CTE","recommendedFormat":"Round Table","fundingAmount":""}]}`;

  const llmRes = await generateJsonWithFailover({
    prompt,
    geminiThinkingLevel: "minimal",
    geminiJsonSchema: EXTRACTION_RESPONSE_SCHEMA,
    preferNvidia: params.preferNvidia,
    temperature: 0.1,
    maxTokens: 1600,
  });

  const parsed = parseLlmJson<{
    providers?: Array<{
      idx?: number;
      companyName?: string;
      companyWebsite?: string;
      budgetFitTier?: string;
      estimatedScale?: string;
      qualificationReason?: string;
      recommendedBrand?: string;
      recommendedFormat?: string;
      fundingAmount?: string;
    }>;
  }>(llmRes.text, { providers: [] });

  let disqualified = 0;
  const candidates: Array<{
    rss: RawSignalArticle;
    companyName: string;
    rawWebsite: string;
    budgetFitTier: BudgetFitTier;
    estimatedScale: string;
    qualificationReason: string;
    recommendedBrand: "GTN" | "CTE" | "GTN & CTE";
    recommendedFormat: string;
    fundingAmount: string;
  }> = [];

  for (const row of parsed.providers || []) {
    const idx = Number(row.idx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= params.batch.length) {
      disqualified += 1;
      continue;
    }
    const rss = params.batch[idx];
    const companyName = String(row.companyName || "").trim();
    if (!companyName || companyName.length < 2) {
      disqualified += 1;
      continue;
    }
    if (isExcludedMediaOrGiantCompany(companyName).excluded) {
      disqualified += 1;
      continue;
    }
    if (isNonSponsorNewsHeadline(rss.title)) {
      disqualified += 1;
      continue;
    }
    // STRICT verbatim grounding: company must literally appear in retrieved headline
    if (!companyNameAppearsInTitle(companyName, rss.title)) {
      disqualified += 1;
      continue;
    }
    const tierRaw = String(row.budgetFitTier || "").trim();
    if (/small|low budget|bootstrapped|disqualif/i.test(tierRaw)) {
      disqualified += 1;
      continue;
    }
    const budgetFitTier: BudgetFitTier =
      tierRaw === "Enterprise / High Budget"
        ? "Enterprise / High Budget"
        : tierRaw === "Growth / Funded"
          ? "Growth / Funded"
          : "Mid-Market Qualified";

    const rawWeb = String(row.companyWebsite || "").trim();
    if (!rawWeb || !isValidCompanyWebsiteUrl(/^https?:\/\//i.test(rawWeb) ? rawWeb : `https://${rawWeb}`)) {
      disqualified += 1;
      continue;
    }

    const recommendedBrand: "GTN" | "CTE" | "GTN & CTE" =
      row.recommendedBrand === "GTN"
        ? "GTN"
        : row.recommendedBrand === "GTN & CTE"
          ? "GTN & CTE"
          : "CTE";

    const looksLikeFunding =
      /\b(rais(?:e|es|ed|ing)|fund(?:ing|ed)|series\s+[a-g]|seed|pre-seed|round|secures?|valuation|investment|million|billion|\$\d)/i.test(
        rss.title
      );

    candidates.push({
      rss,
      companyName,
      rawWebsite: rawWeb,
      budgetFitTier,
      estimatedScale:
        String(row.estimatedScale || "").trim().slice(0, 120) ||
        "Verified Active Vendor",
      qualificationReason:
        String(row.qualificationReason || "").trim().slice(0, 320) ||
        `${rss.title} (${rss.publisher}, ${rss.publishedAt.slice(0, 10)})`,
      recommendedBrand,
      recommendedFormat:
        String(row.recommendedFormat || "Round Table").trim().slice(0, 80),
      fundingAmount: looksLikeFunding
        ? String(row.fundingAmount || "").trim().slice(0, 80)
        : "",
    });
  }

  // Live HTTP GET verify official corporate websites with cross-batch cache
  const uncached = Array.from(
    new Set(
      candidates
        .map((c) => c.rawWebsite)
        .filter((u) => Boolean(u) && !params.websiteCache.has(u))
    )
  );
  for (let i = 0; i < uncached.length; i += 8) {
    const slice = uncached.slice(i, i + 8);
    const checked = await Promise.all(
      slice.map(async (u) => ({
        raw: u,
        verified: await verifyCompanyWebsiteLive(u),
      }))
    );
    for (const r of checked) params.websiteCache.set(r.raw, r.verified);
  }

  const validProviders: IncomingDiscoveredProvider[] = [];
  for (const c of candidates) {
    const verifiedWeb = params.websiteCache.get(c.rawWebsite) || "";
    if (!verifiedWeb) {
      disqualified += 1;
      continue;
    }
    validProviders.push({
      companyName: c.companyName,
      companyWebsite: verifiedWeb,
      primaryCategory: c.rss.category,
      primaryMarket: c.rss.market,
      budgetFitTier: c.budgetFitTier,
      estimatedScale: c.estimatedScale,
      qualificationReason: c.qualificationReason,
      recommendedBrand: c.recommendedBrand,
      recommendedFormat: c.recommendedFormat,
      fundingAmount: c.fundingAmount,
      sourceUrl: c.rss.url,
    });
  }

  return {
    providers: validProviders,
    disqualified,
    provider: llmRes.provider,
    model: llmRes.model,
    failovers: llmRes.failovers,
    retries: llmRes.retries,
  };
}

function parseMultiList(raw: unknown): string[] {
  const str = String(raw || "").trim();
  if (!str || str.toLowerCase() === "all") return [];
  return str
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function runBackgroundDiscoveryScan(options: {
  categories: ProviderCategory[];
  markets: ProviderMarket[];
  targetPerPair: number;
  preferNvidia: boolean;
}) {
  const pairs: Array<{ category: ProviderCategory; market: ProviderMarket }> = [];
  for (const category of options.categories) {
    for (const market of options.markets) {
      pairs.push({ category, market });
    }
  }

  const cutoffDate = getCutoffDateForMonths(DISCOVERY_LOOKBACK_MONTHS);
  const cutoffIso = cutoffDate.toISOString().slice(0, 10);
  const cutoffMs = cutoffDate.getTime();

  // Build RSS & press-wire tasks (zero LLM quota used)
  const feedTasks: Array<{
    category: ProviderCategory;
    market: ProviderMarket;
    feedKind: "funding" | "news" | "wire";
    query: string;
  }> = [];

  for (const pair of pairs) {
    const catQ = CATEGORY_QUERY_MAP[pair.category];
    feedTasks.push({
      category: pair.category,
      market: pair.market,
      feedKind: "funding",
      query: `"${pair.market}" ${catQ} (raises OR funding OR "Series A" OR "Series B" OR "Series C" OR "growth equity") after:${cutoffIso}`,
    });
    feedTasks.push({
      category: pair.category,
      market: pair.market,
      feedKind: "news",
      query: `"${pair.market}" ${catQ} (launches OR announces OR expands OR partnership OR "new platform") after:${cutoffIso}`,
    });
    feedTasks.push({
      category: pair.category,
      market: pair.market,
      feedKind: "wire",
      query: `"${pair.market}" ${catQ} (site:prnewswire.com OR site:businesswire.com OR site:globenewswire.com) after:${cutoffIso}`,
    });
  }

  scanJob.running = true;
  scanJob.cancelRequested = false;
  scanJob.startedAt = new Date().toISOString();
  scanJob.currentStep = `Merging existing sources & preparing ${feedTasks.length} live RSS/wire feeds...`;
  scanJob.progressPct = 2;
  scanJob.pairsChecked = 0;
  scanJob.totalPairs = pairs.length;
  scanJob.feedsChecked = 0;
  scanJob.totalFeeds = feedTasks.length;
  scanJob.headlinesFetched = 0;
  scanJob.batchesDone = 0;
  scanJob.totalBatches = 0;
  scanJob.providersAdded = 0;
  scanJob.providersEnriched = 0;
  scanJob.duplicatesSkipped = 0;
  scanJob.disqualifiedCount = 0;
  scanJob.lastProvider = null;
  scanJob.lastModel = null;
  scanJob.failoversCount = 0;
  scanJob.retriesCount = 0;
  scanJob.skippedBatches = 0;
  scanJob.lastError = null;

  try {
    // Phase 1: Always run deterministic merge first so existing records are fresh & deduplicated
    mergeSourcesIntoMasterDb();

    // Index existing canonical URLs & company keys to avoid re-processing saved records
    const baselineDb = loadAllSolutionProvidersDb();
    const existingUrls = new Set<string>();
    const existingKeys = new Set<string>();
    for (const p of baselineDb.providers) {
      existingKeys.add(p.canonicalKey);
      for (const u of p.sourceUrls || []) {
        existingUrls.add(canonicalizeArticleUrl(u));
      }
      for (const art of p.newsArticles || []) {
        existingUrls.add(canonicalizeArticleUrl(art.url));
      }
    }

    // Phase 2: Collect live Google News RSS + Press Wires (zero LLM quota)
    const seenUrls = new Set<string>(existingUrls);
    const byCategory = new Map<ProviderCategory, RawSignalArticle[]>();
    for (const cat of options.categories) byCategory.set(cat, []);

    const fetchConcurrency = 5;
    for (let i = 0; i < feedTasks.length; i += fetchConcurrency) {
      if (scanJob.cancelRequested) break;
      const chunk = feedTasks.slice(i, i + fetchConcurrency);
      scanJob.currentStep = `Collecting live RSS & wire feeds (${chunk[0].category} · ${chunk[0].market})...`;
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
          if (seenUrls.has(cu)) {
            scanJob.duplicatesSkipped += 1;
            continue;
          }
          seenUrls.add(cu);
          byCategory.get(item.category)?.push(item);
        }
      }
      scanJob.feedsChecked = Math.min(feedTasks.length, i + chunk.length);
      scanJob.pairsChecked = Math.min(
        pairs.length,
        Math.ceil(scanJob.feedsChecked / 3)
      );
      const totalCollected = Array.from(byCategory.values()).reduce(
        (sum, arr) => sum + arr.length,
        0
      );
      scanJob.headlinesFetched = totalCollected;
      scanJob.progressPct = Math.min(
        40,
        Math.round((scanJob.feedsChecked / Math.max(1, feedTasks.length)) * 38) + 2
      );
    }

    // Cap per-category queue gently proportional to targetPerPair × markets
    const perPairCap = Math.max(20, options.targetPerPair * 3);
    const maxPerCategory = perPairCap * options.markets.length;
    const trimmedByCat = new Map<ProviderCategory, RawSignalArticle[]>();
    for (const cat of options.categories) {
      const list = byCategory.get(cat) || [];
      list.sort(
        (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
      );
      trimmedByCat.set(cat, list.slice(0, maxPerCategory));
    }

    // Interleave evenly across selected categories
    const queue: RawSignalArticle[] = [];
    const maxLen = Math.max(
      0,
      ...Array.from(trimmedByCat.values()).map((arr) => arr.length)
    );
    for (let idx = 0; idx < maxLen; idx += 1) {
      for (const cat of options.categories) {
        const list = trimmedByCat.get(cat);
        if (list && idx < list.length) queue.push(list[idx]);
      }
    }

    // Phase 3: Extract & qualify via Gemini -> NVIDIA_API_KEY -> NVIDIA_ULTRA_API_KEY
    const totalBatches = Math.max(1, Math.ceil(queue.length / EXTRACTION_BATCH_SIZE));
    scanJob.totalBatches = queue.length > 0 ? totalBatches : 0;
    const websiteCache = new Map<string, string>();
    let fatalNoProviderError: string | null = null;

    if (queue.length === 0 && !scanJob.cancelRequested) {
      scanJob.currentStep =
        "No new unseen RSS or press-wire headlines found beyond your already-merged database.";
      scanJob.progressPct = 100;
      mergeDiscoveredProviders([], true);
      return;
    }

    for (let b = 0; b < queue.length; b += EXTRACTION_BATCH_SIZE) {
      if (scanJob.cancelRequested) break;
      const batch = queue.slice(b, b + EXTRACTION_BATCH_SIZE);
      const batchNum = Math.floor(b / EXTRACTION_BATCH_SIZE) + 1;
      const engineHint = scanJob.lastProvider
        ? ` · ${scanJob.lastProvider}`
        : "";
      scanJob.currentStep = `Qualifying B2B vendors (batch ${batchNum}/${totalBatches}${engineHint} · ${scanJob.providersAdded} added)...`;

      try {
        const res = await extractQualifiedProvidersFromBatch({
          batch,
          websiteCache,
          preferNvidia: options.preferNvidia,
        });

        scanJob.lastProvider = res.provider;
        scanJob.lastModel = res.model;
        scanJob.failoversCount += res.failovers;
        scanJob.retriesCount += res.retries;
        scanJob.disqualifiedCount += res.disqualified;

        // Skip any brand-new duplicate that matches already-existing company canonical keys only when no new proof URL
        const toMerge = res.providers.filter((p) => {
          const k = buildProviderMatchKeys(p.companyName, p.companyWebsite);
          if (existingKeys.has(k.canonicalKey) && !p.sourceUrl) {
            scanJob.duplicatesSkipped += 1;
            return false;
          }
          existingKeys.add(k.canonicalKey);
          return true;
        });

        if (toMerge.length > 0) {
          const merged = mergeDiscoveredProviders(toMerge, false);
          scanJob.providersAdded += merged.added;
          scanJob.providersEnriched += merged.enriched;
          scanJob.duplicatesSkipped += merged.duplicatesSkipped;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("No AI provider API key is configured")) {
          fatalNoProviderError = msg;
          scanJob.lastError = msg;
          break;
        }
        scanJob.skippedBatches += 1;
        scanJob.failoversCount += 1;
        // Stop cleanly only if 5 consecutive batches failed and zero vendors extracted
        if (
          scanJob.skippedBatches >= 5 &&
          scanJob.providersAdded === 0 &&
          scanJob.providersEnriched === 0
        ) {
          fatalNoProviderError = msg;
          scanJob.lastError = msg;
          break;
        }
      }

      scanJob.batchesDone = batchNum;
      scanJob.progressPct = Math.min(
        98,
        40 + Math.round((batchNum / totalBatches) * 58)
      );
    }

    if (fatalNoProviderError) {
      scanJob.currentStep = `Scan stopped: ${fatalNoProviderError}`;
    } else if (!scanJob.cancelRequested) {
      mergeDiscoveredProviders([], true);
      const skippedNote =
        scanJob.skippedBatches > 0
          ? ` (${scanJob.skippedBatches} batch skipped)`
          : "";
      scanJob.lastError = null;
      scanJob.currentStep = `Discovery complete: ${scanJob.providersAdded} new qualified vendors added, ${scanJob.providersEnriched} existing enriched, ${scanJob.disqualifiedCount} unqualified filtered out across ${scanJob.feedsChecked} feeds.${skippedNote}`;
      scanJob.progressPct = 100;
    } else {
      scanJob.currentStep = `Stopped after adding ${scanJob.providersAdded} new vendors & enriching ${scanJob.providersEnriched}.`;
    }
  } catch (err) {
    scanJob.lastError = err instanceof Error ? err.message : String(err);
    scanJob.currentStep = `Scan error: ${scanJob.lastError}`;
  } finally {
    scanJob.running = false;
    scanJob.cancelRequested = false;
  }
}

export function createAllSolutionProvidersRouter(): express.Router {
  const router = express.Router();

  // 0. Safe LLM provider status, reset, and diagnostic endpoints (NO secrets ever returned)
  router.get("/llm-status", (_req, res) => {
    res.json(getLlmProviderStatus());
  });

  router.post("/llm-reset-cooldowns", (_req, res) => {
    const result = resetAllLlmCooldowns();
    res.json({ ...result, status: getLlmProviderStatus() });
  });

  router.post("/llm-test", async (_req, res) => {
    try {
      const diagnostics = await runLlmDiagnostics();
      res.json({ ...diagnostics, status: getLlmProviderStatus() });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "LLM diagnostic test failed.",
      });
    }
  });

  // 1. Overview KPIs + Category/Market/Source/Budget counts
  router.get("/overview", (req, res) => {
    const db = loadAllSolutionProvidersDb();
    const includeExtended =
      String(req.query.includeExtendedMarkets || "false").toLowerCase() ===
      "true";
    const techOnly =
      String(req.query.techOnly || "false").toLowerCase() === "true";

    const activeMarkets: readonly string[] = includeExtended
      ? ALL_PROVIDER_MARKETS
      : CORE_PROVIDER_MARKETS;

    const categoryCounts: Record<string, number> = {};
    for (const cat of PROVIDER_CATEGORIES) categoryCounts[cat] = 0;

    const countryCounts: Record<string, number> = {};
    for (const m of ALL_PROVIDER_MARKETS) countryCounts[m] = 0;

    const sourceCounts: Record<string, number> = {
      "Events & Sponsors": 0,
      "News & PR": 0,
      "Web Discovery": 0,
      "Multi-Source": 0,
    };

    const budgetTierCounts: Record<string, number> = {
      "Enterprise / High Budget": 0,
      "Growth / Funded": 0,
      "Mid-Market Qualified": 0,
    };

    let totalProviders = 0;
    let multiSourceCount = 0;
    let highBudgetOrFundedCount = 0;
    let techProvidersCount = 0;

    for (const p of db.providers) {
      const marketsInView = p.marketsList.filter((m) =>
        activeMarkets.includes(m)
      );
      if (!techOnly || p.isTechSolutionVendor) {
        for (const m of p.marketsList) {
          countryCounts[m] = (countryCounts[m] || 0) + 1;
        }
      }
      if (marketsInView.length === 0) continue;
      if (p.isTechSolutionVendor) techProvidersCount += 1;
      if (techOnly && !p.isTechSolutionVendor) continue;

      totalProviders += 1;
      if (p.sources.length >= 2) {
        multiSourceCount += 1;
        sourceCounts["Multi-Source"] += 1;
      }
      for (const s of p.sources) {
        sourceCounts[s] = (sourceCounts[s] || 0) + 1;
      }
      budgetTierCounts[p.budgetFitTier] =
        (budgetTierCounts[p.budgetFitTier] || 0) + 1;
      if (
        p.budgetFitTier === "Enterprise / High Budget" ||
        p.budgetFitTier === "Growth / Funded"
      ) {
        highBudgetOrFundedCount += 1;
      }
      for (const cat of p.categoriesList) {
        if (categoryCounts[cat] !== undefined) {
          categoryCounts[cat] += 1;
        }
      }
    }

    res.json({
      totalProviders,
      multiSourceCount,
      highBudgetOrFundedCount,
      techProvidersCount,
      defaultMarkets: CORE_PROVIDER_MARKETS,
      excludedByDefaultMarkets: EXTENDED_PROVIDER_MARKETS,
      allMarkets: ALL_PROVIDER_MARKETS,
      categories: PROVIDER_CATEGORIES,
      categoryCounts,
      countryCounts,
      sourceCounts,
      budgetTierCounts,
      lastMergedAt: db.lastMergedAt,
      lastScanAt: db.lastScanAt,
      job: scanJob,
    });
  });

  // 2. Paginated deduplicated master list
  router.get("/providers", (req, res) => {
    const db = loadAllSolutionProvidersDb();
    const includeExtended =
      String(req.query.includeExtendedMarkets || "false").toLowerCase() ===
      "true";
    const techOnly =
      String(req.query.techOnly || "false").toLowerCase() === "true";
    const allowedMarkets: readonly string[] = includeExtended
      ? ALL_PROVIDER_MARKETS
      : CORE_PROVIDER_MARKETS;

    const categoriesFilter = parseMultiList(req.query.categories);
    const countriesFilter = parseMultiList(req.query.countries);
    const sourceFilter = String(req.query.source || "all").trim();
    const budgetTierFilter = String(req.query.budgetTier || "all").trim();
    const sortBy = String(req.query.sort || "sources").trim().toLowerCase();
    const search = String(req.query.search || "").trim().toLowerCase();
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(
      1000,
      Math.max(10, parseInt(String(req.query.limit || "100"), 10) || 100)
    );

    const filtered = db.providers.filter((p) => {
      const hasAllowedMarket = p.marketsList.some((m) =>
        allowedMarkets.includes(m)
      );
      if (!hasAllowedMarket) return false;
      if (techOnly && !p.isTechSolutionVendor) return false;
      if (
        countriesFilter.length > 0 &&
        !p.marketsList.some((m) => countriesFilter.includes(m))
      ) {
        return false;
      }
      if (
        categoriesFilter.length > 0 &&
        !p.categoriesList.some((c) => categoriesFilter.includes(c))
      ) {
        return false;
      }
      if (sourceFilter && sourceFilter.toLowerCase() !== "all") {
        if (sourceFilter === "Multi-Source") {
          if (p.sources.length < 2) return false;
        } else if (!p.sources.includes(sourceFilter as typeof p.sources[number])) {
          return false;
        }
      }
      if (
        budgetTierFilter &&
        budgetTierFilter.toLowerCase() !== "all" &&
        p.budgetFitTier !== budgetTierFilter
      ) {
        return false;
      }
      if (search) {
        const eventsHay = p.eventsParticipated
          .map((e) => `${e.eventName} ${e.role}`)
          .join(" ");
        const newsHay = p.newsArticles
          .map((a) => `${a.title} ${a.publisher} ${a.fundingAmount || ""}`)
          .join(" ");
        const hay = `${p.companyName} ${p.companyWebsite} ${p.categoriesList.join(" ")} ${p.marketsList.join(" ")} ${p.qualificationReason} ${p.estimatedScale} ${p.fundingAmount} ${eventsHay} ${newsHay}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (sortBy === "name") {
        return a.companyName.localeCompare(b.companyName);
      }
      if (sortBy === "recent") {
        return (
          Date.parse(b.latestActivityDate || "") -
          Date.parse(a.latestActivityDate || "")
        );
      }
      if (b.sources.length !== a.sources.length) {
        return b.sources.length - a.sources.length;
      }
      return (
        Date.parse(b.latestActivityDate || "") -
        Date.parse(a.latestActivityDate || "")
      );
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

  // 3. Re-run deterministic cross-source merge
  router.post("/sync-merge", (_req, res) => {
    try {
      const counts = mergeSourcesIntoMasterDb();
      res.json({ ok: true, ...counts });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Could not merge sources into All Solution Providers.",
      });
    }
  });

  // 4. Start live RSS + Press-Wire + multi-provider LLM discovery scan
  router.post("/scan", (req, res) => {
    if (scanJob.running) {
      res.json({ started: false, alreadyRunning: true, job: scanJob });
      return;
    }

    const rawCategories = Array.isArray(req.body?.categories)
      ? req.body.categories.map(String)
      : [];
    const categories =
      rawCategories.length > 0
        ? PROVIDER_CATEGORIES.filter((c) => rawCategories.includes(c))
        : [...PROVIDER_CATEGORIES];

    const rawMarkets = Array.isArray(req.body?.markets)
      ? req.body.markets.map(String)
      : [];
    const markets =
      rawMarkets.length > 0
        ? ALL_PROVIDER_MARKETS.filter((m) => rawMarkets.includes(m))
        : [...CORE_PROVIDER_MARKETS];

    const targetPerPair = Math.min(
      15,
      Math.max(4, Math.round(Number(req.body?.targetPerPair) || 8))
    );
    const preferNvidia = Boolean(req.body?.preferNvidia ?? false);

    if (categories.length === 0 || markets.length === 0) {
      res
        .status(400)
        .json({ error: "Select at least one category and market to discover." });
      return;
    }

    void runBackgroundDiscoveryScan({
      categories,
      markets,
      targetPerPair,
      preferNvidia,
    });
    res.json({ started: true, job: scanJob });
  });

  // 5. Cancel running discovery scan
  router.post("/scan/cancel", (_req, res) => {
    if (scanJob.running) {
      scanJob.cancelRequested = true;
      scanJob.currentStep = "Stopping discovery scan gracefully...";
    }
    res.json({ ok: true, job: scanJob });
  });

  // 6. Delete (and suppress from future auto-merges) a company row
  router.delete("/providers/:id", (req, res) => {
    const id = String(req.params.id || "").trim();
    if (!id) {
      res.status(400).json({ error: "id is required." });
      return;
    }
    const result = deleteSolutionProviderById(id);
    if (!result.deleted) {
      res.status(404).json({ error: "Solution provider not found." });
      return;
    }
    res.json({ deleted: true, id, canonicalKey: result.canonicalKey });
  });

  // 7. Export CSV (used by both Export CSV & Copy for Google Sheets)
  router.get("/export", (req, res) => {
    const db = loadAllSolutionProvidersDb();
    const includeExtended =
      String(req.query.includeExtendedMarkets || "false").toLowerCase() ===
      "true";
    const techOnly =
      String(req.query.techOnly || "false").toLowerCase() === "true";
    const allowedMarkets: readonly string[] = includeExtended
      ? ALL_PROVIDER_MARKETS
      : CORE_PROVIDER_MARKETS;

    const categoriesFilter = parseMultiList(req.query.categories);
    const countriesFilter = parseMultiList(req.query.countries);
    const sourceFilter = String(req.query.source || "all").trim();
    const budgetTierFilter = String(req.query.budgetTier || "all").trim();
    const search = String(req.query.search || "").trim().toLowerCase();

    const filtered = db.providers.filter((p) => {
      if (!p.marketsList.some((m) => allowedMarkets.includes(m))) return false;
      if (techOnly && !p.isTechSolutionVendor) return false;
      if (
        countriesFilter.length > 0 &&
        !p.marketsList.some((m) => countriesFilter.includes(m))
      ) {
        return false;
      }
      if (
        categoriesFilter.length > 0 &&
        !p.categoriesList.some((c) => categoriesFilter.includes(c))
      ) {
        return false;
      }
      if (sourceFilter && sourceFilter.toLowerCase() !== "all") {
        if (sourceFilter === "Multi-Source") {
          if (p.sources.length < 2) return false;
        } else if (!p.sources.includes(sourceFilter as typeof p.sources[number])) {
          return false;
        }
      }
      if (
        budgetTierFilter &&
        budgetTierFilter.toLowerCase() !== "all" &&
        p.budgetFitTier !== budgetTierFilter
      ) {
        return false;
      }
      if (search) {
        const hay = `${p.companyName} ${p.companyWebsite} ${p.categoriesList.join(" ")} ${p.marketsList.join(" ")} ${p.qualificationReason}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const header = [
      "Company Name",
      "Company Website",
      "Primary Category",
      "All Categories",
      "Primary Market",
      "All Markets",
      "Tech Solution Provider",
      "Budget Fit Tier",
      "Estimated Scale",
      "Sources",
      "Events Count",
      "News Articles Count",
      "Funding Amount",
      "Qualification Reason",
      "Recommended Brand & Format",
      "Latest Activity Date",
      "Primary Proof URL",
    ].join(",");

    const lines = filtered.map((p) =>
      [
        csvEscapeProvider(p.companyName),
        csvEscapeProvider(p.companyWebsite || ""),
        csvEscapeProvider(p.primaryCategory),
        csvEscapeProvider(p.categoriesList.join("; ")),
        csvEscapeProvider(p.primaryMarket),
        csvEscapeProvider(p.marketsList.join("; ")),
        p.isTechSolutionVendor ? "Yes" : "No",
        csvEscapeProvider(p.budgetFitTier),
        csvEscapeProvider(p.estimatedScale),
        csvEscapeProvider(p.sources.join("; ")),
        String(p.eventsParticipated.length),
        String(p.newsArticles.length),
        csvEscapeProvider(p.fundingAmount || ""),
        csvEscapeProvider(p.qualificationReason || ""),
        csvEscapeProvider(`${p.recommendedBrand} · ${p.recommendedFormat}`),
        csvEscapeProvider((p.latestActivityDate || "").slice(0, 10)),
        csvEscapeProvider(p.sourceUrls[0] || p.companyWebsite || ""),
      ].join(",")
    );

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="nexusops-all-solution-providers.csv"`
    );
    res.send([header, ...lines].join("\n"));
  });

  // 8. Cloud Vault Sync Export
  router.get("/sync-export", (_req, res) => {
    try {
      res.json(exportSolutionProvidersForSync());
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Could not export solution providers for sync.",
      });
    }
  });

  // 9. Cloud Vault Additive Hydrate
  router.post("/sync-hydrate", (req, res) => {
    try {
      const providers = Array.isArray(req.body?.providers)
        ? req.body.providers
        : [];
      const result = hydrateSolutionProvidersFromCloud(providers);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Could not hydrate solution providers from cloud.",
      });
    }
  });

  // 10. Manual Bulk Add from Pasted Text or HTML (with or without URLs, optional event page crawl & auto website finder)
  router.post("/extract-from-pasted-content", async (req, res) => {
    try {
      const rawContent = String(req.body?.rawContent || "").trim();
      const rawEventUrl = String(req.body?.eventUrl || "").trim();
      const dryRun = Boolean(req.body?.dryRun);
      const rawCategory = String(req.body?.category || "").trim();
      const rawMarket = String(req.body?.market || "").trim();
      const rawBudget = String(req.body?.budgetFitTier || "").trim();

      if (rawContent.length < 2 && rawEventUrl.length < 4) {
        res.status(400).json({
          error:
            "Please paste company names, text, or HTML — or provide an event website URL.",
        });
        return;
      }

      const defaultCategory: ProviderCategory = (
        PROVIDER_CATEGORIES as readonly string[]
      ).includes(rawCategory)
        ? (rawCategory as ProviderCategory)
        : "Enterprise Technology";

      const defaultMarket: ProviderMarket = (
        ALL_PROVIDER_MARKETS as readonly string[]
      ).includes(rawMarket)
        ? (rawMarket as ProviderMarket)
        : "India";

      const budgetFitTier: BudgetFitTier =
        rawBudget === "Enterprise / High Budget" ||
        rawBudget === "Growth / Funded" ||
        rawBudget === "Mid-Market Qualified"
          ? rawBudget
          : "Mid-Market Qualified";

      // Stage 1: Parse pasted content (supports BOTH with URLs and plain company-name lists!)
      const parsed = extractCompanyCandidatesFromPaste(rawContent);
      let candidates = parsed.items;
      let skippedCount = parsed.skippedCount;
      let usedLlmFallback = false;

      // Stage 2: Optional Event Website URL Crawl (extracts official partner/sponsor links & event metadata)
      let eventMeta: {
        url: string;
        title: string;
        datesHint: string;
        countryHint: ProviderMarket | null;
        linksFound: number;
      } | null = null;
      const eventLinksMap = new Map<string, { name: string; url: string }>();

      if (rawEventUrl) {
        const cleanEventUrl = /^https?:\/\//i.test(rawEventUrl)
          ? rawEventUrl
          : `https://${rawEventUrl}`;
        if (isValidPublicHttpUrl(cleanEventUrl)) {
          const crawled = await crawlEventPageForContext(cleanEventUrl);
          eventMeta = {
            url: cleanEventUrl,
            title: crawled.title,
            datesHint: crawled.datesHint,
            countryHint: crawled.countryHint,
            linksFound: crawled.links.length,
          };
          for (const lnk of crawled.links) {
            const key = normalizeCompanyLookupKey(lnk.name);
            if (key && !eventLinksMap.has(key)) {
              eventLinksMap.set(key, lnk);
            }
          }
          // If user pasted only noise or very short text, also allow crawled event links as fallback
          if (candidates.length === 0 && crawled.links.length > 0) {
            for (const lnk of crawled.links) {
              candidates.push({
                companyName: lnk.name,
                companyWebsite: lnk.url,
                websiteSource: "event-page",
              });
            }
          }
        }
      }

      if (candidates.length === 0) {
        res.status(400).json({
          error:
            "No company names found in the pasted text/HTML. Paste company names (one per line), HTML links, or provide the event page URL.",
        });
        return;
      }

      // Stage 3a: Build local verified DB lookup index (0ms, 100% accurate)
      const localWebLookup = buildLocalCompanyWebsiteIndex();

      // Apply Event Page Link match & Local DB match before calling AI
      for (const c of candidates) {
        if (c.companyWebsite) continue;
        const key = normalizeCompanyLookupKey(c.companyName);
        if (!key) continue;

        // 3a-i: Match against crawled event page links
        let matchedEventLink = eventLinksMap.get(key);
        if (!matchedEventLink && key.length >= 4) {
          for (const [evKey, evVal] of eventLinksMap.entries()) {
            const evHostCore = getHostOnly(evVal.url).split(".")[0] || "";
            if (
              evKey.includes(key) ||
              key.includes(evKey) ||
              (evHostCore.length >= 4 &&
                (evHostCore === key ||
                  evHostCore.includes(key) ||
                  key.includes(evHostCore)))
            ) {
              matchedEventLink = evVal;
              break;
            }
          }
        }
        if (matchedEventLink) {
          c.companyWebsite = matchedEventLink.url;
          c.websiteSource = "event-page";
          if (
            matchedEventLink.name.length >= 2 &&
            c.companyName === c.companyName.toLowerCase()
          ) {
            c.companyName = matchedEventLink.name;
          }
          continue;
        }

        // 3a-ii: Match against existing workspace DBs (Solution Providers, Events & Sponsors, News & PR)
        const localHit = localWebLookup.get(key);
        if (localHit) {
          c.companyWebsite = localHit.website;
          c.websiteSource = "workspace-db";
          if (localHit.name && c.companyName === c.companyName.toLowerCase()) {
            c.companyName = localHit.name;
          }
          if (localHit.category) c.category = localHit.category;
          if (localHit.qualificationReason) {
            c.qualificationReason = localHit.qualificationReason;
          }
        }
      }

      // Stage 3b: Resolve remaining websites via AI (Gemini -> NVIDIA failover) in fast batches + live HTTP verify
      const unresolvedBeforeAi = candidates.filter((c) => !c.companyWebsite);
      if (unresolvedBeforeAi.length > 0) {
        usedLlmFallback = true;
        const eventContextLine = eventMeta
          ? `Event Context: ${eventMeta.title || "Conference"} (${eventMeta.url})${eventMeta.datesHint ? ` · Dates: ${eventMeta.datesHint}` : ""}${eventMeta.countryHint ? ` · Market: ${eventMeta.countryHint}` : ""}`
          : `Target Market: ${defaultMarket} · Default Category: ${defaultCategory}`;

        const AI_BATCH = 12;
        for (let i = 0; i < unresolvedBeforeAi.length; i += AI_BATCH) {
          const slice = unresolvedBeforeAi.slice(i, i + AI_BATCH);
          const numbered = slice
            .map((item, idx) => `[${idx}] ${item.companyName}`)
            .join("\n");
          const resolvePrompt = `You are a B2B enterprise technology researcher.
${eventContextLine}

For each company name below, find its real official corporate website URL (NOT social media, Wikipedia, Crunchbase, or news sites), its proper brand capitalization, and its best matching category from:
- Enterprise Technology
- Data Centre & Cloud
- Cybersecurity
- Customer Experience & MarTech
- Enterprise AI & Data
- FinTech & Digital Economy

COMPANIES:
${numbered}

RULES:
1. Return the real official homepage URL (e.g. "https://freshworks.com"). If a name is too ambiguous/short (like a generic 3-letter word with no clear B2B tech vendor match in this event context) or you are unsure, return "".
2. If there is a minor obvious typo of a real tech vendor at this event (e.g. "seckureclod" -> "SecureCloud" only if real), verify carefully or return "".
3. "qualificationReason": 1 short factual phrase describing what B2B solution the vendor offers (max 140 chars).

Return ONLY valid JSON:
{"companies":[{"idx":0,"canonicalName":"...","companyWebsite":"https://...","category":"Enterprise Technology","qualificationReason":"..."}]}`;

          try {
            const llmRes = await generateJsonWithFailover({
              prompt: resolvePrompt,
              temperature: 0.1,
              maxTokens: 1600,
            });
            const llmJson = parseLlmJson<{
              companies?: Array<{
                idx?: number;
                canonicalName?: string;
                companyWebsite?: string;
                category?: string;
                qualificationReason?: string;
              }>;
            }>(llmRes.text, { companies: [] });

            // Verify suggested URLs live in parallel
            const aiCandidates = (llmJson.companies || [])
              .map((row) => ({
                row,
                idx: Number(row.idx),
                url: normalizeExtractedCompanyUrl(String(row.companyWebsite || "")),
              }))
              .filter(
                (entry) =>
                  Number.isInteger(entry.idx) &&
                  entry.idx >= 0 &&
                  entry.idx < slice.length &&
                  Boolean(entry.url)
              );

            const verifiedUrls = await Promise.all(
              aiCandidates.map(async (entry) => ({
                entry,
                verified: await verifyCompanyWebsiteLive(entry.url),
              }))
            );

            for (const { entry, verified } of verifiedUrls) {
              if (!verified) continue;
              const target = slice[entry.idx];
              if (target.companyWebsite) continue;
              target.companyWebsite = verified;
              target.websiteSource = "ai-verified";
              const canonName = cleanCompanyNameLabel(
                String(entry.row.canonicalName || "")
              );
              if (canonName && canonName.length >= 2) {
                target.companyName = canonName;
              }
              const aiCat = String(entry.row.category || "").trim();
              if ((PROVIDER_CATEGORIES as readonly string[]).includes(aiCat)) {
                target.category = aiCat as ProviderCategory;
              }
              const qr = String(entry.row.qualificationReason || "").trim();
              if (qr) {
                target.qualificationReason = qr.slice(0, 220);
              }
            }
          } catch {
            // Keep unresolved companies so UI can report them transparently
          }
        }
      }

      // Deduplicate again after website resolution (in case two aliases resolved to same domain)
      const deduped: ExtractedPasteCandidate[] = [];
      const seenHosts = new Set<string>();
      const seenNames = new Set<string>();
      for (const c of candidates) {
        const host = c.companyWebsite ? getHostOnly(c.companyWebsite) : "";
        const nkey = normalizeCompanyLookupKey(c.companyName);
        if (host) {
          if (seenHosts.has(host)) continue;
          seenHosts.add(host);
          if (nkey) seenNames.add(nkey);
          deduped.push(c);
        } else {
          if (!nkey || seenNames.has(nkey)) continue;
          seenNames.add(nkey);
          deduped.push(c);
        }
      }

      const resolvedItems = deduped.filter((c) => Boolean(c.companyWebsite));
      const unresolvedCompanies = deduped
        .filter((c) => !c.companyWebsite)
        .map((c) => c.companyName);

      if (dryRun) {
        res.json({
          dryRun: true,
          extracted: deduped.map((c) => ({
            companyName: c.companyName,
            companyWebsite: c.companyWebsite,
            websiteSource: c.websiteSource,
            category: c.category || defaultCategory,
            qualificationReason: c.qualificationReason || "",
          })),
          extractedCount: deduped.length,
          resolvedCount: resolvedItems.length,
          unresolvedCompanies,
          skippedCount,
          usedLlmFallback,
          eventMeta,
        });
        return;
      }

      if (resolvedItems.length === 0) {
        res.status(400).json({
          error:
            "Found company names, but could not verify any official website URL automatically. Add the event page link or include websites next to the company names.",
          unresolvedCompanies,
        });
        return;
      }

      const targetMarket: ProviderMarket = eventMeta?.countryHint && !rawMarket
        ? eventMeta.countryHint
        : defaultMarket;

      const eventSuffix = eventMeta?.title
        ? `Listed at ${eventMeta.title}${eventMeta.datesHint ? ` (${eventMeta.datesHint})` : ""}.`
        : eventMeta?.url
          ? `Listed at ${eventMeta.url}.`
          : "";

      const incoming: IncomingDiscoveredProvider[] = resolvedItems.map((entry) => {
        const reasonParts = [
          entry.qualificationReason,
          eventSuffix,
          !entry.qualificationReason && !eventSuffix
            ? "Manually added technology solution provider from pasted text/HTML."
            : "",
        ].filter(Boolean);
        return {
          companyName: entry.companyName,
          companyWebsite: entry.companyWebsite,
          primaryCategory: entry.category || defaultCategory,
          primaryMarket: targetMarket,
          budgetFitTier,
          estimatedScale: "Verified Active Vendor",
          qualificationReason: reasonParts.join(" ").slice(0, 320),
          recommendedBrand: "GTN & CTE",
          recommendedFormat: "Round Table",
          sourceUrl: eventMeta?.url || entry.companyWebsite,
          sources: ["Events & Sponsors", "Web Discovery"],
        };
      });

      const mergeResult = mergeDiscoveredProviders(incoming, false);
      res.json({
        dryRun: false,
        extracted: deduped.map((c) => ({
          companyName: c.companyName,
          companyWebsite: c.companyWebsite,
          websiteSource: c.websiteSource,
          category: c.category || defaultCategory,
          qualificationReason: c.qualificationReason || "",
        })),
        extractedCount: deduped.length,
        resolvedCount: resolvedItems.length,
        unresolvedCompanies,
        skippedCount,
        usedLlmFallback,
        eventMeta,
        ...mergeResult,
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Could not extract solution providers from pasted content.",
      });
    }
  });

  return router;
}

type WebsiteResolutionSource =
  | "pasted"
  | "event-page"
  | "workspace-db"
  | "ai-verified"
  | "unresolved";

interface ExtractedPasteCandidate {
  companyName: string;
  companyWebsite: string;
  websiteSource: WebsiteResolutionSource;
  category?: ProviderCategory;
  qualificationReason?: string;
}

const ASSET_EXTENSION_RE = /\.(?:png|jpe?g|gif|svg|webp|ico|pdf|css|js|woff2?|mp4|zip)(?:[?#]|$)/i;

const GENERIC_LINK_LABELS = new Set([
  "website",
  "visit website",
  "visit site",
  "visit",
  "official website",
  "learn more",
  "read more",
  "view more",
  "view profile",
  "view details",
  "more info",
  "click here",
  "here",
  "link",
  "url",
  "homepage",
  "home",
  "know more",
  "see more",
  "details",
  "explore",
  "open",
  "register",
  "book now",
  "buy tickets",
  "agenda",
  "speakers",
  "contact",
  "about",
  "about us",
  "privacy",
  "terms",
]);

// Matches pure sponsorship / partnership / exhibitor / exhibit / business-development headings
const ROLE_HEADING_KEYWORDS_RE =
  /\b(?:sponsors?|sponsorships?|partners?|partnerships?|exhibitors?|exhibit(?:ing|ion)?|co[- ]?presenting|co[- ]?powered|co[- ]?hosted|powered\s+by|supported\s+by|presented\s+by|hosted\s+by|in\s+association\s+with|in\s+partnership\s+with|organizers?|organisers?|co[- ]?hosts?|business\s+development\s+partners?)\b/i;

const PURE_ROLE_TITLE_RE =
  /^(?:(?:our|event|official|co[- ]?presenting|co[- ]?powered|co[- ]?hosted|presenting|title|headline|principal|prime|premier|lead|anchor|founding|foundational|diamond|platinum|gold|silver|bronze|titanium|emerald|ruby|sapphire|pearl|crystal|associate|supporting|strategic|exclusive|keynote|track|session|stage|main|global|regional|national|international|business\s+development|corporate|commercial|growth|channel|distribution|reseller|implementation|consulting|technology|tech|digital|innovation|solution|knowledge|content|agenda|research|analyst|industry|ecosystem|community|diversity|inclusion|media|broadcast|press|editorial|publication|magazine|pr|outreach|networking|hospitality|travel|airline|venue|hotel|lanyard|badge|bag|coffee|lunch|dinner|gala|cocktail|afterparty|reception|wifi|wi[- ]?fi|charging|registration|branding|activation|exhibit|booth|pavilion|startup|scaleup|sme|cloud|ai|cyber(?:security)?|security|data|analytics|fintech|payments?|martech|cx|sustainability|esg|academic|university|education|government|institutional|association|alliance|council|chamber|patron|endorsing|endorsement|host|co[- ]?host|co[- ]?organizer|organizer|organiser|powered\s+by|supported\s+by|in\s+association\s+with|in\s+partnership\s+with|brought\s+to\s+you\s+by|presented\s+by|hosted\s+by|special\s+thanks\s+to|thanks\s+to|welcome|featured|meet\s+our|all|top|more|other|past|previous|returning|confirmed|select|list\s+of|view\s+all|and|&|with|\d{4}|20\d{2})\s*)*\s*(?:sponsors?|sponsorships?|partners?|partnerships?|exhibitors?|exhibit(?:ing|ion)?|co[- ]?sponsors?|co[- ]?partners?|co[- ]?hosts?|organizers?|organisers?|supporters?|patrons?|associates?|presenters?|affiliates?|media|press|pavilion|booths?|zone|showcase)?[\s:–—|\-•·/]*$/i;

// Explicit prefix/suffix role title stripping when attached to a company name
const ROLE_PREFIX_RE =
  /^(?:(?:our|official|co[- ]?presenting|co[- ]?powered|co[- ]?hosted|presenting|title|headline|principal|prime|premier|lead|anchor|founding|foundational|diamond|platinum|gold|silver|bronze|titanium|emerald|ruby|sapphire|associate|supporting|strategic|exclusive|keynote|track|session|stage|business\s+development|corporate|channel|technology|tech|digital|innovation|knowledge|content|industry|ecosystem|community|media|networking|hospitality|travel|venue|lanyard|badge|coffee|lunch|dinner|gala|registration|exhibit|cloud|ai|cyber(?:security)?|security|data|fintech|payments?|martech|cx|sustainability|institutional|event|global|regional|powered\s+by|supported\s+by|presented\s+by|in\s+association\s+with|in\s+partnership\s+with|booth\s*#?\w+|stand\s*#?\w+)\s+)+(?:sponsors?|partners?|exhibitors?|supporters?|co[- ]?hosts?|pavilion)\s*(?:[:\-–—|·•]+\s*|\s+)/i;

const ROLE_SUFFIX_RE =
  /\s*(?:[:\-–—|·•(\[]+)\s*(?:(?:our|official|co[- ]?presenting|co[- ]?powered|presenting|title|headline|principal|prime|premier|lead|anchor|founding|diamond|platinum|gold|silver|bronze|titanium|associate|supporting|strategic|exclusive|keynote|track|session|business\s+development|technology|tech|digital|innovation|knowledge|content|industry|ecosystem|community|media|networking|hospitality|travel|venue|lanyard|badge|coffee|lunch|dinner|gala|registration|exhibit|cloud|ai|cyber(?:security)?|security|data|fintech|payments?|martech|cx|sustainability|institutional|event|global|regional)\s+)*(?:sponsors?|sponsorship|partners?|partnerships?|exhibitors?|exhibiting|booth\s*#?\w*|stand\s*#?\w*|pavilion)\s*[)\]]*$/i;

function decodeHtmlEntitiesQuick(raw: string): string {
  return String(raw || "")
    .replace(/&amp;/gi, "&")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCharCode(code) : " ";
    });
}

function normalizeCompanyLookupKey(raw: string): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/\b(?:inc|ltd|llc|pte|pvt|corp|corporation|limited|company|co|technologies|technology|tech|solutions|systems|software|global|group|india|singapore|asia|apac)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "");
}

function isSponsorOrPartnerTitle(text: string): boolean {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean || clean.length < 2) return true;
  if (GENERIC_LINK_LABELS.has(clean.toLowerCase())) return true;
  if (/^booth\s*#?\s*[a-z0-9-]+$/i.test(clean)) return true;
  if (/^stand\s*#?\s*[a-z0-9-]+$/i.test(clean)) return true;
  if (/^hall\s*[a-z0-9-]+$/i.test(clean)) return true;
  if (
    PURE_ROLE_TITLE_RE.test(clean) &&
    (ROLE_HEADING_KEYWORDS_RE.test(clean) ||
      /^(?:our|featured|meet\s+our|welcome|thanks?\s+to|special\s+thanks|all|top|more|other|list\s+of|view\s+all|\d{4})$/i.test(
        clean
      ))
  ) {
    return true;
  }
  // Short uppercase/heading phrases ending with partner/sponsor/exhibitor
  const words = clean.split(/\s+/);
  if (
    words.length <= 5 &&
    /\b(?:partners?|sponsors?|sponsorships?|exhibitors?|exhibit|co[- ]?hosts?|organizers?|organisers?)$/i.test(
      clean
    )
  ) {
    return true;
  }
  return false;
}

function cleanCompanyNameLabel(raw: string): string {
  let s = decodeHtmlEntitiesQuick(raw)
    .replace(/<[^>]+>/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Strip wrapping parentheses/bullets/numbering
  s = s.replace(/^[(\[{]+|[)\]}]+$/g, "").trim();
  s = s.replace(/^(?:[-•·*►▸✓✔→]+|\d{1,3}[.)])\s+/, "").trim();
  s = s.replace(/^["'`]+|["'`]+$/g, "").trim();

  // Strip explicit role prefixes/suffixes repeatedly
  for (let i = 0; i < 3; i += 1) {
    const next = s
      .replace(ROLE_PREFIX_RE, "")
      .replace(ROLE_SUFFIX_RE, "")
      .trim();
    if (next === s) break;
    s = next;
  }

  // Strip trailing image-alt suffixes like "logo", "icon", "banner"
  s = s
    .replace(/\s+(?:company\s+|official\s+|brand\s+)?(?:logo|icon|wordmark|banner|badge|image|thumbnail|white|dark|light|svg|png|jpg)\s*$/i, "")
    .replace(/^[|\-–—:,;./()[\]]+|[|\-–—:,;./()[\]]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (s.length < 2 || s.length > 100 || isSponsorOrPartnerTitle(s)) return "";
  if (/^\d+$/.test(s)) return "";
  return s;
}

function normalizeExtractedCompanyUrl(raw: string): string {
  let s = decodeHtmlEntitiesQuick(raw)
    .trim()
    .replace(/^[<(\["'`]+|[>)\]"'`.,;:!?]+$/g, "")
    .trim();
  if (!s) return "";
  if (/^(mailto:|tel:|javascript:|data:|#)/i.test(s)) return "";
  if (ASSET_EXTENSION_RE.test(s)) return "";
  if (!/^https?:\/\//i.test(s)) {
    if (!/^(?:www\.)?[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+(?:\/.*)?$/i.test(s)) {
      return "";
    }
    s = `https://${s}`;
  }
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes(".") || /\s/.test(host)) return "";
    const normalized = `${parsed.protocol}//${parsed.hostname}`;
    if (!isValidCompanyWebsiteUrl(normalized)) return "";
    return normalized;
  } catch {
    return "";
  }
}

function getHostOnly(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function deriveNameFromHost(url: string): string {
  const host = getHostOnly(url);
  if (!host) return "";
  const first = host.split(".")[0] || "";
  if (!first || first.length < 2) return "";
  return first
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function buildLocalCompanyWebsiteIndex(): Map<
  string,
  {
    name: string;
    website: string;
    category?: ProviderCategory;
    qualificationReason?: string;
  }
> {
  const map = new Map<
    string,
    {
      name: string;
      website: string;
      category?: ProviderCategory;
      qualificationReason?: string;
    }
  >();

  try {
    const spDb = loadAllSolutionProvidersDb();
    for (const p of spDb.providers || []) {
      const url = normalizeExtractedCompanyUrl(p.companyWebsite || "");
      if (!url) continue;
      const key = normalizeCompanyLookupKey(p.companyName);
      if (key && !map.has(key)) {
        map.set(key, {
          name: p.companyName,
          website: url,
          category: p.primaryCategory,
          qualificationReason: p.qualificationReason,
        });
      }
      const hostCore = normalizeCompanyLookupKey(getHostOnly(url).split(".")[0] || "");
      if (hostCore && hostCore.length >= 4 && !map.has(hostCore)) {
        map.set(hostCore, {
          name: p.companyName,
          website: url,
          category: p.primaryCategory,
          qualificationReason: p.qualificationReason,
        });
      }
    }
  } catch {
    // ignore read error
  }

  try {
    const evDb = loadEventsIntelDb();
    for (const sp of evDb.sponsors || []) {
      const url = normalizeExtractedCompanyUrl(sp.companyWebsite || "");
      if (!url) continue;
      const key = normalizeCompanyLookupKey(sp.companyName);
      if (key && !map.has(key)) {
        map.set(key, {
          name: sp.companyName,
          website: url,
          category: (PROVIDER_CATEGORIES as readonly string[]).includes(sp.category)
            ? (sp.category as ProviderCategory)
            : undefined,
        });
      }
    }
  } catch {
    // ignore read error
  }

  try {
    const npDb = loadNewsProspectsDb();
    for (const np of npDb.companies || []) {
      const url = normalizeExtractedCompanyUrl(np.companyWebsite || "");
      if (!url) continue;
      const key = normalizeCompanyLookupKey(np.companyName);
      if (key && !map.has(key)) {
        map.set(key, {
          name: np.companyName,
          website: url,
          category: (PROVIDER_CATEGORIES as readonly string[]).includes(np.category)
            ? (np.category as ProviderCategory)
            : undefined,
        });
      }
    }
  } catch {
    // ignore read error
  }

  return map;
}

async function crawlEventPageForContext(eventUrl: string): Promise<{
  title: string;
  datesHint: string;
  countryHint: ProviderMarket | null;
  links: Array<{ name: string; url: string }>;
}> {
  try {
    const eventHost = getHostOnly(eventUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const res = await fetch(eventUrl, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": BROWSER_USER_AGENT,
        Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
      },
    });
    clearTimeout(timer);
    if (!res.ok) {
      return { title: "", datesHint: "", countryHint: null, links: [] };
    }
    const html = (await res.text()).slice(0, 250000);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = decodeHtmlEntitiesQuick(
      (titleMatch?.[1] || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
    ).slice(0, 120);

    const visibleText = decodeHtmlEntitiesQuick(
      html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
    ).slice(0, 12000);

    const dateMatch = visibleText.match(
      /\b(?:\d{1,2}(?:\s*[–—-]\s*\d{1,2})?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+202[5-8]|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}(?:\s*[–—-]\s*\d{1,2})?,?\s+202[5-8])\b/i
    );
    const datesHint = dateMatch?.[0]?.trim() || "";

    const lowerText = `${title} ${visibleText}`.toLowerCase();
    let countryHint: ProviderMarket | null = null;
    const countryPatterns: Array<[ProviderMarket, RegExp]> = [
      ["India", /\b(india|mumbai|bengaluru|bangalore|new delhi|delhi|hyderabad|chennai|pune|gurugram|noida)\b/],
      ["Singapore", /\bsingapore\b/],
      ["Indonesia", /\b(indonesia|jakarta|bali)\b/],
      ["Malaysia", /\b(malaysia|kuala lumpur)\b/],
      ["Philippines", /\b(philippines|manila)\b/],
      ["Vietnam", /\b(vietnam|ho chi minh|hanoi)\b/],
      ["Saudi Arabia", /\b(saudi arabia|riyadh|jeddah)\b/],
      ["UAE", /\b(uae|dubai|abu dhabi)\b/],
    ];
    for (const [m, rx] of countryPatterns) {
      if (rx.test(lowerText)) {
        countryHint = m;
        break;
      }
    }

    const strippedHtml = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ");

    const byHost = new Map<string, { name: string; url: string }>();
    const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    let am: RegExpExecArray | null;
    while ((am = anchorRe.exec(strippedHtml)) !== null) {
      const attrs = am[1] || "";
      const inner = am[2] || "";
      const hrefMatch = attrs.match(
        /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i
      );
      const href = (hrefMatch?.[1] || hrefMatch?.[2] || hrefMatch?.[3] || "").trim();
      if (!href) continue;
      const url = normalizeExtractedCompanyUrl(href);
      if (!url) continue;
      const host = getHostOnly(url);
      if (!host || host === eventHost) continue;

      const innerText = decodeHtmlEntitiesQuick(
        inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
      );
      const imgAlt = inner.match(/\balt\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
      const imgTitle = inner.match(/\btitle\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
      const aTitle = attrs.match(/\btitle\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
      const aria = attrs.match(/\baria-label\s*=\s*(?:"([^"]+)"|'([^']+)')/i);

      let name = "";
      for (const c of [
        innerText,
        imgAlt?.[1] || imgAlt?.[2] || "",
        imgTitle?.[1] || imgTitle?.[2] || "",
        aTitle?.[1] || aTitle?.[2] || "",
        aria?.[1] || aria?.[2] || "",
      ]) {
        const cleaned = cleanCompanyNameLabel(c);
        if (cleaned) {
          name = cleaned;
          break;
        }
      }
      if (!name) name = deriveNameFromHost(url);
      if (name && !byHost.has(host)) {
        byHost.set(host, { name, url });
      }
    }

    return {
      title,
      datesHint,
      countryHint,
      links: Array.from(byHost.values()),
    };
  } catch {
    return { title: "", datesHint: "", countryHint: null, links: [] };
  }
}

function extractCompanyCandidatesFromPaste(rawContent: string): {
  items: ExtractedPasteCandidate[];
  skippedCount: number;
} {
  // Trim outer wrapping parentheses if the user pasted the whole block inside (...)
  const trimmedInput = rawContent.trim().replace(/^\(\s*([\s\S]*?)\s*\)$/, "$1");

  const byHost = new Map<string, ExtractedPasteCandidate>();
  const byNameKey = new Map<string, ExtractedPasteCandidate>();
  let skippedCount = 0;

  const upsert = (rawName: string, rawUrl: string, allowHostFallback = false) => {
    const url = rawUrl ? normalizeExtractedCompanyUrl(rawUrl) : "";
    const host = url ? getHostOnly(url) : "";
    let name = cleanCompanyNameLabel(rawName);
    if (!name && url && allowHostFallback) {
      name = deriveNameFromHost(url);
    }
    if (!name || isSponsorOrPartnerTitle(name)) {
      skippedCount += 1;
      return;
    }

    const nameKey = normalizeCompanyLookupKey(name);
    if (!nameKey) {
      skippedCount += 1;
      return;
    }

    if (host && byHost.has(host)) {
      const prev = byHost.get(host)!;
      if (
        prev.companyName.toLowerCase() === deriveNameFromHost(url).toLowerCase() &&
        name.toLowerCase() !== prev.companyName.toLowerCase()
      ) {
        prev.companyName = name;
      }
      return;
    }

    if (byNameKey.has(nameKey)) {
      const prev = byNameKey.get(nameKey)!;
      if (!prev.companyWebsite && url) {
        prev.companyWebsite = url;
        prev.websiteSource = "pasted";
        byHost.set(host, prev);
      }
      return;
    }

    const entry: ExtractedPasteCandidate = {
      companyName: name,
      companyWebsite: url,
      websiteSource: url ? "pasted" : "unresolved",
    };
    byNameKey.set(nameKey, entry);
    if (host) byHost.set(host, entry);
  };

  const hasHtml = /<[a-z][\s\S]*>/i.test(trimmedInput);

  if (hasHtml) {
    const strippedHtml = trimmedInput
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ");

    const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    let am: RegExpExecArray | null;
    while ((am = anchorRe.exec(strippedHtml)) !== null) {
      const attrs = am[1] || "";
      const inner = am[2] || "";
      const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i);
      const href = (hrefMatch?.[1] || hrefMatch?.[2] || hrefMatch?.[3] || "").trim();
      if (!href) continue;
      const url = normalizeExtractedCompanyUrl(href);
      if (!url) continue;

      const innerText = decodeHtmlEntitiesQuick(
        inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
      );
      const imgAltMatch = inner.match(/\balt\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
      const imgTitleMatch = inner.match(/\btitle\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
      const anchorTitleMatch = attrs.match(/\btitle\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
      const ariaMatch = attrs.match(/\baria-label\s*=\s*(?:"([^"]+)"|'([^']+)')/i);

      let bestName = "";
      for (const c of [
        innerText,
        imgAltMatch?.[1] || imgAltMatch?.[2] || "",
        imgTitleMatch?.[1] || imgTitleMatch?.[2] || "",
        anchorTitleMatch?.[1] || anchorTitleMatch?.[2] || "",
        ariaMatch?.[1] || ariaMatch?.[2] || "",
      ]) {
        const cleaned = cleanCompanyNameLabel(c);
        if (cleaned) {
          bestName = cleaned;
          break;
        }
      }
      if (!bestName) {
        const beforeChunk = strippedHtml.slice(Math.max(0, am.index - 220), am.index);
        const nearbyParts = beforeChunk
          .replace(/<[^>]+>/g, "\n")
          .split(/\n+/)
          .map((line) => cleanCompanyNameLabel(line))
          .filter(Boolean);
        if (nearbyParts.length > 0) bestName = nearbyParts[nearbyParts.length - 1];
      }
      upsert(bestName, url, true);
    }

    const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let tm: RegExpExecArray | null;
    while ((tm = trRe.exec(strippedHtml)) !== null) {
      const cells = Array.from(
        (tm[1] || "").matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)
      ).map((m) =>
        decodeHtmlEntitiesQuick(m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
      );
      if (cells.length >= 2) {
        const urlCell = cells.find((c) => Boolean(normalizeExtractedCompanyUrl(c)));
        const nameCell = cells.find((c) => c !== urlCell && Boolean(cleanCompanyNameLabel(c)));
        if (urlCell && nameCell) upsert(nameCell, urlCell, false);
      }
    }
  }

  const textForLines = hasHtml
    ? trimmedInput
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<\/(?:p|div|li|tr|h[1-6]|br)\s*>/gi, "\n")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<[^>]+>/g, " ")
    : trimmedInput;

  const lines = decodeHtmlEntitiesQuick(textForLines)
    .split(/\r?\n+/)
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);

  const inlineUrlRe =
    /(https?:\/\/[^\s"'<>),;|\]]+|(?:www\.)?[a-z0-9][a-z0-9-]*(?:\.[a-z]{2,})+(?:\/[^\s"'<>),;|\]]*)?)/i;

  let pendingName = "";
  for (const line of lines) {
    const urlMatch = line.match(inlineUrlRe);
    if (urlMatch) {
      const rawUrl = urlMatch[0];
      const validUrl = normalizeExtractedCompanyUrl(rawUrl);
      if (validUrl) {
        const remainder = line
          .replace(rawUrl, " ")
          .replace(/^[(\[\s]+|[)\]\s]+$/g, "")
          .replace(/\s*(?:\||,|\t|;|[-–—]+|:)\s*$/g, "")
          .replace(/^\s*(?:\||,|\t|;|[-–—]+|:)\s*/g, "")
          .trim();
        const cleanedRemainder = cleanCompanyNameLabel(remainder);
        if (cleanedRemainder) {
          upsert(cleanedRemainder, validUrl, false);
          pendingName = "";
          continue;
        }
        if (pendingName) {
          upsert(pendingName, validUrl, false);
          pendingName = "";
          continue;
        }
        upsert("", validUrl, true);
        continue;
      }
    }

    // Plain company-name line (NO URL) — flush previous pendingName if any, skip headings
    const candidate = cleanCompanyNameLabel(line);
    if (candidate) {
      if (pendingName) {
        upsert(pendingName, "", false);
      }
      pendingName = candidate;
    } else {
      if (pendingName) {
        upsert(pendingName, "", false);
        pendingName = "";
      }
      skippedCount += 1;
    }
  }
  if (pendingName) {
    upsert(pendingName, "", false);
  }

  return {
    items: Array.from(byNameKey.values()),
    skippedCount,
  };
}
