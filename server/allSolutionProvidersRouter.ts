import express from "express";
import { GoogleGenAI } from "@google/genai";
import {
  ALL_PROVIDER_MARKETS,
  CORE_PROVIDER_MARKETS,
  EXTENDED_PROVIDER_MARKETS,
  PROVIDER_CATEGORIES,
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
  isExcludedMediaOrGiantCompany,
  isValidCompanyWebsiteUrl,
  isValidVerifiedHttpUrl,
} from "./newsProspectsStore.ts";

const DISCOVERY_MODELS: Array<{
  model: string;
  thinkingLevel: "minimal" | "low";
}> = [
  { model: "gemini-helium", thinkingLevel: "low" },
  { model: "gemini-3.5-flash-lite", thinkingLevel: "minimal" },
  { model: "gemini-4-hydrogen", thinkingLevel: "low" },
];
const MODEL_CALL_TIMEOUT_MS = 45000;
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

interface DiscoveryScanJob {
  running: boolean;
  cancelRequested: boolean;
  startedAt: string | null;
  currentStep: string;
  progressPct: number;
  pairsChecked: number;
  totalPairs: number;
  providersAdded: number;
  providersEnriched: number;
  duplicatesSkipped: number;
  disqualifiedCount: number;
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
  providersAdded: 0,
  providersEnriched: 0,
  duplicatesSkipped: 0,
  disqualifiedCount: 0,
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

function parseJsonLoose<T>(raw: string | undefined, fallback: T): T {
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
    const timer = setTimeout(() => controller.abort(), 3500);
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

const CATEGORY_DESCRIPTORS: Record<ProviderCategory, string> = {
  "Enterprise Technology":
    "B2B SaaS, ERP, ITSM, workflow automation, observability, digital transformation platforms",
  "Data Centre & Cloud":
    "cloud platforms, cloud security, cloud infrastructure, hybrid cloud, colocation / data centre tech",
  Cybersecurity:
    "zero trust, SOC, IAM, EDR/XDR, AppSec, network & data security, threat intelligence",
  "Customer Experience & MarTech":
    "CRM, CDP, marketing automation, customer engagement, conversational AI, CX software",
  "Enterprise AI & Data":
    "enterprise AI platforms, agentic AI, MLOps, AI security, data platforms, analytics, vector DBs",
  "FinTech & Digital Economy":
    "B2B FinTech, digital banking platforms, enterprise payment infrastructure, treasury software, RegTech, embedded finance, fraud detection, compliance platforms",
};

function parseMultiList(raw: unknown): string[] {
  const str = String(raw || "").trim();
  if (!str || str.toLowerCase() === "all") return [];
  return str
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function discoverVendorsForPair(params: {
  category: ProviderCategory;
  market: ProviderMarket;
  targetCount: number;
  existingNames: string[];
  websiteCache: Map<string, string>;
}): Promise<{
  providers: IncomingDiscoveredProvider[];
  disqualified: number;
}> {
  const ai = getAiClient();
  const skipSample = params.existingNames.slice(0, 60).join(", ");

  const prompt = `Use live Google Search to discover ${params.targetCount} REAL, active B2B Enterprise Technology Solution Providers in the category "${params.category}" (${CATEGORY_DESCRIPTORS[params.category]}) that have active enterprise sales/GTM presence in "${params.market}".

Avoid duplicating companies already in our database (sample): ${skipSample || "none"}.

STRICT BUDGET & QUALIFICATION RULES (MANDATORY):
- ONLY include genuine B2B technology solution providers selling software, platforms, cloud/data centre infrastructure, security, AI/data, MarTech, or enterprise FinTech infrastructure to other enterprises.
- Each company MUST have realistic B2B marketing budget to sponsor conferences or commission bespoke executive roundtables: prior event sponsorship/exhibition, active regional GTM office/presence, Series A+ / growth funding / institutional backing, or mid-market/enterprise scale (50+ employees or clearly enterprise-backed).
- STRICTLY DISQUALIFY and DO NOT return:
  1. Small/low-budget organizations (micro-agencies, freelancers, small local resellers, tiny bootstrapped/pre-revenue teams).
  2. Non-tech companies, media/publishers/PR wires, analyst firms (Gartner/IDC/Forrester), universities, government agencies, event organizers.
  3. Pure B2C/consumer apps, D2C marketplaces, retail lenders/BNPL.
  4. Mega-cap giants already blocked: OpenAI, Anthropic, AMD, IBM, Oracle, Google, Alphabet, Amazon, AWS, Accenture, Jio, Paytm, PhonePe, Razorpay, Microsoft, Azure, Apple, Meta, NVIDIA, Intel, Cisco, Salesforce, SAP, Adobe, TCS, Infosys, Wipro, HCL, Cognizant, Capgemini, Deloitte, PwC, EY, KPMG, SpaceX, Tesla, Flipkart, Swiggy, Zomato, Uber, Grab, Shopee.
- ZERO fabricated names or URLs. Only include verified official corporate website URLs (never social media, wikipedia, crunchbase, or news sites).
- For "budgetFitTier", pick ONLY one of: "Enterprise / High Budget" | "Growth / Funded" | "Mid-Market Qualified".
- For "estimatedScale", give ONLY factual info verified in search (e.g. "Series B · $40M", "500+ employees", "Multi-event APAC sponsor") or "Verified Active Vendor" — never invent numbers.
- For "qualificationReason", write 1 factual sentence citing verified funding, sponsorship history, enterprise platform focus, or regional presence.
- For "recommendedBrand", pick "GTN" | "CTE" | "GTN & CTE".
- For "recommendedFormat", pick e.g. "Round Table" | "Executive Dinner" | "Flagship Summit".

Return ONLY valid JSON:
{"providers":[{"companyName":"...","companyWebsite":"https://...","budgetFitTier":"Enterprise / High Budget | Growth / Funded | Mid-Market Qualified","estimatedScale":"...","qualificationReason":"...","recommendedBrand":"GTN | CTE | GTN & CTE","recommendedFormat":"...","fundingAmount":"","sourceUrl":"https://..."}]}`;

  let rawText: string | undefined;
  const citationUrls: string[] = [];
  let lastErr: unknown;

  for (let i = 0; i < DISCOVERY_MODELS.length; i += 1) {
    const candidate = DISCOVERY_MODELS[i];
    try {
      const interaction = await withTimeout(
        ai.interactions.create({
          model: candidate.model,
          input: prompt,
          tools: [{ type: "google_search" }],
          generation_config: {
            thinking_level: candidate.thinkingLevel,
          },
          store: false,
        }),
        MODEL_CALL_TIMEOUT_MS
      );
      rawText = interaction.output_text;
      for (const step of interaction.steps ?? []) {
        if (step.type === "model_output") {
          for (const block of step.content ?? []) {
            if (block.type === "text") {
              for (const ann of block.annotations ?? []) {
                if (ann.type === "url_citation" && ann.url && isValidVerifiedHttpUrl(ann.url)) {
                  citationUrls.push(ann.url);
                }
              }
            }
          }
        }
      }
      if (rawText && rawText.trim().length > 0) break;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes("API_KEY_INVALID") ||
        msg.includes("PERMISSION_DENIED") ||
        msg.includes("429") ||
        msg.includes("RESOURCE_EXHAUSTED")
      ) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 900 * (i + 1)));
    }
  }

  if (!rawText) {
    if (lastErr) throw lastErr;
    return { providers: [], disqualified: 0 };
  }

  const parsed = parseJsonLoose<{
    providers?: Array<{
      companyName?: string;
      companyWebsite?: string;
      budgetFitTier?: string;
      estimatedScale?: string;
      qualificationReason?: string;
      recommendedBrand?: string;
      recommendedFormat?: string;
      fundingAmount?: string;
      sourceUrl?: string;
    }>;
  }>(rawText, { providers: [] });

  let disqualified = 0;
  const rawCandidates = (parsed.providers || []).filter((p) => {
    const name = String(p.companyName || "").trim();
    if (!name || isExcludedMediaOrGiantCompany(name).excluded) {
      disqualified += 1;
      return false;
    }
    const tier = String(p.budgetFitTier || "");
    if (/small|low budget|bootstrapped/i.test(tier)) {
      disqualified += 1;
      return false;
    }
    const web = String(p.companyWebsite || "").trim();
    if (!isValidCompanyWebsiteUrl(web)) {
      disqualified += 1;
      return false;
    }
    return true;
  });

  // Live HTTP verify official corporate websites with cross-pair cache
  const uncached = Array.from(
    new Set(
      rawCandidates
        .map((c) => String(c.companyWebsite || "").trim())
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
  for (let i = 0; i < rawCandidates.length; i += 1) {
    const c = rawCandidates[i];
    const rawWeb = String(c.companyWebsite || "").trim();
    const verifiedWeb = params.websiteCache.get(rawWeb) || "";
    if (!verifiedWeb) {
      disqualified += 1;
      continue;
    }
    const rawTier = String(c.budgetFitTier || "").trim();
    const budgetFitTier: BudgetFitTier =
      rawTier === "Enterprise / High Budget"
        ? "Enterprise / High Budget"
        : rawTier === "Growth / Funded"
          ? "Growth / Funded"
          : "Mid-Market Qualified";
    const recommendedBrand: "GTN" | "CTE" | "GTN & CTE" =
      c.recommendedBrand === "GTN"
        ? "GTN"
        : c.recommendedBrand === "GTN & CTE"
          ? "GTN & CTE"
          : "CTE";
    const sourceUrl =
      c.sourceUrl && isValidVerifiedHttpUrl(c.sourceUrl)
        ? c.sourceUrl
        : citationUrls[i] || citationUrls[0] || verifiedWeb;

    validProviders.push({
      companyName: String(c.companyName || "").trim(),
      companyWebsite: verifiedWeb,
      primaryCategory: params.category,
      primaryMarket: params.market,
      budgetFitTier,
      estimatedScale:
        String(c.estimatedScale || "").trim() || "Verified Active Vendor",
      qualificationReason:
        String(c.qualificationReason || "").trim() ||
        `Verified active ${params.category} B2B solution vendor serving ${params.market}.`,
      recommendedBrand,
      recommendedFormat: String(c.recommendedFormat || "Round Table").trim(),
      fundingAmount: String(c.fundingAmount || "").trim(),
      sourceUrl,
    });
  }

  return { providers: validProviders, disqualified };
}

async function runBackgroundDiscoveryScan(options: {
  categories: ProviderCategory[];
  markets: ProviderMarket[];
  targetPerPair: number;
}) {
  const pairs: Array<{ category: ProviderCategory; market: ProviderMarket }> = [];
  for (const category of options.categories) {
    for (const market of options.markets) {
      pairs.push({ category, market });
    }
  }

  scanJob.running = true;
  scanJob.cancelRequested = false;
  scanJob.startedAt = new Date().toISOString();
  scanJob.currentStep = `Preparing grounded discovery across ${pairs.length} category × market combinations...`;
  scanJob.progressPct = 3;
  scanJob.pairsChecked = 0;
  scanJob.totalPairs = pairs.length;
  scanJob.providersAdded = 0;
  scanJob.providersEnriched = 0;
  scanJob.duplicatesSkipped = 0;
  scanJob.disqualifiedCount = 0;
  scanJob.lastError = null;

  try {
    // Ensure baseline merge is fresh before discovery
    mergeSourcesIntoMasterDb();
    const websiteCache = new Map<string, string>();
    let fatalAuthError: string | null = null;
    let skippedPairs = 0;

    for (let idx = 0; idx < pairs.length; idx += 1) {
      if (scanJob.cancelRequested) break;
      const pair = pairs[idx];
      scanJob.currentStep = `Discovering ${pair.category} vendors in ${pair.market} (${idx + 1}/${pairs.length})...`;

      try {
        const currentDb = loadAllSolutionProvidersDb();
        const existingNames = currentDb.providers
          .filter(
            (p) =>
              p.marketsList.includes(pair.market) ||
              p.categoriesList.includes(pair.category)
          )
          .map((p) => p.companyName);

        const { providers, disqualified } = await discoverVendorsForPair({
          category: pair.category,
          market: pair.market,
          targetCount: options.targetPerPair,
          existingNames,
          websiteCache,
        });

        scanJob.disqualifiedCount += disqualified;
        if (providers.length > 0) {
          const merged = mergeDiscoveredProviders(providers, false);
          scanJob.providersAdded += merged.added;
          scanJob.providersEnriched += merged.enriched;
          scanJob.duplicatesSkipped += merged.duplicatesSkipped;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.includes("API_KEY_INVALID") ||
          msg.includes("PERMISSION_DENIED") ||
          msg.includes("GEMINI_API_KEY") ||
          msg.includes("429") ||
          msg.includes("RESOURCE_EXHAUSTED")
        ) {
          fatalAuthError =
            msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")
              ? "Gemini API quota or rate limit reached (429). Please retry shortly or check your API plan in Settings > Secrets."
              : msg;
          scanJob.lastError = fatalAuthError;
          break;
        }
        skippedPairs += 1;
      }

      scanJob.pairsChecked = idx + 1;
      scanJob.progressPct = Math.min(
        98,
        Math.round(((idx + 1) / Math.max(1, pairs.length)) * 95) + 3
      );
    }

    if (fatalAuthError) {
      scanJob.currentStep = `Scan stopped: ${fatalAuthError}`;
    } else if (!scanJob.cancelRequested) {
      mergeDiscoveredProviders([], true);
      const note = skippedPairs > 0 ? ` (${skippedPairs} pair timed out/skipped)` : "";
      scanJob.lastError = null;
      scanJob.currentStep = `Discovery complete: ${scanJob.providersAdded} new qualified vendors added, ${scanJob.providersEnriched} existing enriched, ${scanJob.disqualifiedCount} unqualified filtered out.${note}`;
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

  // 4. Start live grounded discovery scan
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

    if (categories.length === 0 || markets.length === 0) {
      res
        .status(400)
        .json({ error: "Select at least one category and market to discover." });
      return;
    }

    void runBackgroundDiscoveryScan({ categories, markets, targetPerPair });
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

  return router;
}
