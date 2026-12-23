import fs from "fs";
import path from "path";

export const NEWS_CATEGORIES = [
  "Enterprise Technology",
  "Data Centre & Cloud",
  "Cybersecurity",
  "Customer Experience & MarTech",
  "Enterprise AI & Data",
  "FinTech & Digital Economy",
] as const;

export type NewsCategory = (typeof NEWS_CATEGORIES)[number];

export const ALL_NEWS_MARKETS = [
  "India",
  "Singapore",
  "Indonesia",
  "Malaysia",
  "Philippines",
  "Vietnam",
  "Saudi Arabia",
  "UAE",
] as const;

export type NewsMarket = (typeof ALL_NEWS_MARKETS)[number];

export const EXCLUDED_BY_DEFAULT_MARKETS: NewsMarket[] = [
  "Vietnam",
  "Saudi Arabia",
  "UAE",
];

export const DEFAULT_NEWS_MARKETS: NewsMarket[] = ALL_NEWS_MARKETS.filter(
  (m) => !EXCLUDED_BY_DEFAULT_MARKETS.includes(m)
);

export const DEFAULT_RETENTION_MONTHS = 18;
export const RETENTION_MONTHS = 18;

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
  publishedAt: string; // ISO string
  signalType: NewsSignalType;
  fundingAmount?: string;
  summary: string;
  verifiedSource: "Google News RSS Verified";
}

export interface NewsSponsorProspectRecord {
  id: string;
  companyName: string;
  companyWebsite?: string;
  canonicalKey: string;
  category: NewsCategory;
  country: NewsMarket;
  isStartupFunding: boolean;
  isTechSolutionProvider?: boolean;
  vendorTypeLabel?: string;
  latestFundingAmount?: string;
  latestSignalType: NewsSignalType;
  latestArticleDate: string; // ISO string
  articles: NewsProspectArticle[];
  createdAt: string;
  updatedAt: string;
}

export interface NewsProspectsDb {
  version: number;
  lastScanAt: string | null;
  retentionMonths?: number;
  companies: NewsSponsorProspectRecord[];
}

const DB_DIR = path.resolve(process.cwd(), "data");
const DB_PATH = path.join(DB_DIR, "news-sponsor-prospects-db.json");

export function getCutoffDateForMonths(
  months = DEFAULT_RETENTION_MONTHS,
  now = new Date()
): Date {
  const safeMonths = Math.min(24, Math.max(1, Math.round(Number(months) || DEFAULT_RETENTION_MONTHS)));
  const cutoff = new Date(now.getTime());
  cutoff.setUTCMonth(cutoff.getUTCMonth() - safeMonths);
  cutoff.setUTCHours(0, 0, 0, 0);
  return cutoff;
}

export function getEighteenMonthCutoffDate(now = new Date()): Date {
  return getCutoffDateForMonths(DEFAULT_RETENTION_MONTHS, now);
}

// Strict blocklist of media companies, publishers, news outlets & wire services
const EXCLUDED_MEDIA_PATTERNS: RegExp[] = [
  /\b(newsweek|nytimes|new york times|nyt|washington post|wall street journal|wsj|financial times|reuters|bloomberg|forbes|fortune|cnbc|bbc|cnn|nbc|cbs news|abc news|fox news|associated press|the guardian|guardian|wired|the verge|engadget|techcrunch|mashable|zdnet|cnet|techradar|crn|venturebeat|inc42|yourstory|tech in asia|techinasia|dealstreetasia|entrackr|vccircle|moneycontrol|economic times|times of india|business standard|livemint|hindustan times|ndtv|indian express|press gazette|nikkei|straits times|channel newsasia|al jazeera|gulf news|khaleej times|arab news|zawya|wamda)\b/i,
  /\b(pr newswire|business wire|globenewswire|accesswire|ein presswire|newswire|w\.?\s?media|analytics india magazine|express computer|dqindia|dataquest|computerworld|techrepublic|infoworld|dark reading|bleepingcomputer|hacker news|securityweek|sc magazine|yahoo finance|yahoo news|google news|axios|politico|the economist|business insider|insider|quartz|fast company|the information|semafor|rest of world|technode|fintech news|fintech futures|crowdfund insider|pymnts|finextra|marketwatch|barrons|seeking alpha|motley fool|benzinga|tipranks|investing\.com|substack|medium|broadcasting|newsroom|newspaper|gazette|magazine)\b/i,
];

// Strict blocklist of mega-cap giants, hyperscalers, Big 4, telecom titans & unlikely-to-sponsor enterprises
const EXCLUDED_GIANT_KEYS = new Set<string>([
  // Explicitly named by user
  "openai",
  "open-ai",
  "anthropic",
  "amd",
  "advanced-micro-devices",
  "ibm",
  "oracle",
  "google",
  "alphabet",
  "amazon",
  "aws",
  "amazon-web-services",
  "accenture",
  "jio",
  "reliance-jio",
  "paytm",
  "one97",
  "one97-communications",
  "phonepe",
  "razorpay",
  "razorpe",
  // Same-tier mega-cap / unlikely-to-sponsor peers
  "microsoft",
  "azure",
  "apple",
  "meta",
  "meta-platforms",
  "facebook",
  "instagram",
  "whatsapp",
  "nvidia",
  "intel",
  "qualcomm",
  "broadcom",
  "tsmc",
  "cisco",
  "dell",
  "hp",
  "hpe",
  "hewlett-packard",
  "hewlett-packard-enterprise",
  "sap",
  "salesforce",
  "adobe",
  "tesla",
  "spacex",
  "spacexsi",
  "xai",
  "deepmind",
  "google-deepmind",
  "reliance",
  "reliance-industries",
  "tata",
  "tcs",
  "tata-consultancy",
  "infosys",
  "wipro",
  "hcl",
  "hcltech",
  "mahindra",
  "cognizant",
  "capgemini",
  "dxc",
  "deloitte",
  "pwc",
  "pricewaterhousecoopers",
  "ey",
  "ernst-young",
  "ernst-and-young",
  "kpmg",
  "mckinsey",
  "bcg",
  "boston-consulting",
  "bain",
  "softbank",
  "alibaba",
  "tencent",
  "bytedance",
  "tiktok",
  "baidu",
  "huawei",
  "samsung",
  "sony",
  "visa",
  "mastercard",
  "american-express",
  "amex",
  "paypal",
  "stripe",
  "jpmorgan",
  "jp-morgan",
  "goldman-sachs",
  "morgan-stanley",
  "citibank",
  "citi",
  "hsbc",
  "barclays",
  "blackrock",
  "blackstone",
  "swiggy",
  "zomato",
  "flipkart",
  "uber",
  "grab",
  "goto",
  "gojek",
  "tokopedia",
  "shopee",
  "sea",
  "vodafone",
  "airtel",
  "bharti-airtel",
  "singtel",
  "telstra",
  "verizon",
  "att",
  "t-mobile",
  "netflix",
  "spotify",
  "airbnb",
  "booking",
  "disney",
  "walmart",
  "target",
  "elon-musk",
  // Additional exact media keys
  "newsweek",
  "nytimes",
  "nyt",
  "press-gazette",
  "reuters",
  "bloomberg",
  "forbes",
  "cnbc",
  "techcrunch",
  "bbc",
  "cnn",
]);

const EXCLUDED_GIANT_SUBSTRING_RE =
  /\b(open\s?ai|anthropic|amazon web services|\baws\b|\bgoogle\b|\balphabet\b|\bmicrosoft\b|\bazure\b|\bapple\b|\bmeta platforms\b|\bnvidia\b|\bamd\b|\bintel\b|\bibm\b|\boracle\b|\baccenture\b|\bpaytm\b|\bphonepe\b|\brazorpay\b|\brazorpe\b|\breliance jio\b|\bjio\b|\bdeloitte\b|\bpwc\b|\bkpmg\b|\bernst\s*&\s*young\b|\btata consultancy\b|\btcs\b|\binfosys\b|\bwipro\b|\bhcltech\b|\bcognizant\b|\bcapgemini\b|\bcisco\b|\bsalesforce\b|\badobe\b|\bspacex\w*\b|\bnetflix\b|\bflipkart\b|\bswiggy\b|\bzomato\b|\buber\b|\bgrab\b|\bshopee\b)\b/i;

export function isNonSponsorNewsHeadline(title: string): boolean {
  const t = String(title || "");
  return /\b(lawsuit|class[\s-]+action|suing|sues|sued|litigation|indict(?:ed|ment)|antitrust|court ruling|subpoena|copyright suit|defamation|stock price|shares (?:rise|fall|drop|surge|plunge|slip|gain)|quarterly earnings|q[1-4]\s+earnings|earnings call|dividend|top\s+\d+\s+(?:startups|companies|tools))\b/i.test(
    t
  );
}

export function isExcludedMediaOrGiantCompany(companyName: string): {
  excluded: boolean;
  reason: string;
} {
  const raw = String(companyName || "").trim();
  if (!raw) return { excluded: true, reason: "Empty company name." };

  const key = getCanonicalCompanyKey(raw);
  if (EXCLUDED_GIANT_KEYS.has(key)) {
    return {
      excluded: true,
      reason: `Excluded giant/media entity (${raw}).`,
    };
  }
  if (EXCLUDED_MEDIA_PATTERNS.some((re) => re.test(raw))) {
    return {
      excluded: true,
      reason: `Excluded media/publisher (${raw}).`,
    };
  }
  if (EXCLUDED_GIANT_SUBSTRING_RE.test(raw)) {
    return {
      excluded: true,
      reason: `Excluded mega-cap/unlikely sponsor (${raw}).`,
    };
  }
  return { excluded: false, reason: "" };
}

// Strict classifier: identifies genuine B2B Technology Solution Providers
// offering software, SaaS, cloud, data centre, cybersecurity, AI, MarTech, or
// enterprise FinTech infrastructure solutions to other enterprises.
const NON_TECH_NAME_RULES: Array<{ re: RegExp; label: string }> = [
  {
    re: /\b(exito media|media concepts|events?\s+(?:group|media|concepts))\b/i,
    label: "Event Organizer / Media",
  },
  {
    re: /\b(sitara capital|kaya founders|unbound|vynn capital|ventures?|vc fund|capital partners|private equity)\b/i,
    label: "VC / Investment Fund",
  },
  {
    re: /\b(sans institute|arc singapore|sidec|mitsubishi research institute|university|polytechnic|foundation|association|council|ministry|department of)\b/i,
    label: "Institute / Gov / Association",
  },
  {
    re: /\b(moneyboxx|atome|finnable|perasure|salmon|fingular|neogrowth|crediblex|agibank|ab bank|inbank|du pay|akulaku|julo|tala|tabby|barq|salary hero|uangcermat|wasabicard|sapi|fina|7x|boost|comfi|longport)\b/i,
    label: "Bank / Lender / Consumer Finance",
  },
  {
    re: /\b(viettel|vnpt|altel|indosat|etisalat|globe business|alorica|telus digital|asticom|ericsson|agility|sembcorp|sk group|esr|abb|medtronic|philcare|aitrics|alibaba\.com|agencia comercial|cx lavender|caramelo studio|aya|maalexi|myca|30 sundays|bongda\.?dev|bongdata|carbonscape|etaily|axelspace|acti|thriwe|openlearning|igloo|genie health|supportninja|startale|populix|stryv)\b/i,
    label: "Non-B2B-Tech / Conglomerate / Vertical",
  },
  {
    re: /^du$/i,
    label: "Telco / Non-Vendor",
  },
];

const KNOWN_B2B_TECH_VENDOR_RE =
  /\b(fractal|qualysec|qbit|khazna|cpx|quantumgate|black box|vertiv|tencent cloud|nexusguard|workday|aikido|infomina|xpower|ripik|matters\.?ai|ensign|noma|invoiceq|deep source|sentinelone|palo alto|veefin|visionx|corma|flexxon|equinix|crowdstrike|omniops|snowflake|fab erp|ntt data|meiro|ahnlab|shamrock|sygnia|semperis|dayone|onebyzero|8x8|maven lab|metisjean|zaperon|thales|core42|innov8tif|bdx|gupshup|nice cognigy|cognigy|appistoki|infrakey|group-ib|mantic|kaspersky|etfbook|yokogawa|tarabut|solvfast|toku|qnu labs|gaia|quantum heaps|fileai|empyrion|stellaria|jmr infotech|excelscale|tax star|stt gdc|itsec|zoho|onet solutions|coreweave|temenos|superleap|knitt|impress\.?ai|impress ai|mbanq|nextbank|straitsmicro|acrab|cloudmile|pqcee|tookitaki|srkk|simpleai|avelin|firmus|doo|data hits|synvo|flagright|airtrunk|digital realty|clink|finbox|tanium|amperity|pdg|princeton digital|clevertap|datalec|featherless|unifonic|rilian|matte|nava|axe finance|foxai|airwallex|circles|dtcpay|metacomp|aliro|confluent|endl|level\s?3ai|phaidra|fibr|mysa|torq|emudhra|trusting social|nitro commerce|knight fintech|wiz\.?ai|cercli|phablo|intella|iptp|vox ai|humain|sophos|vrtx|minitab|pine labs|ailytics|check point|xebo|lentra|peakflo|bonat|connect money|kavi global|alliex|1001|cmc|vega it)\b/i;

const NON_TECH_CONTEXT_RULES: Array<{ re: RegExp; label: string }> = [
  {
    re: /\b(debut fund to invest|lead series [a-z] (?:and [a-z] )?investments|to support startups between|new sme financing fund|vc firm|venture capital firm)\b/i,
    label: "VC / Investment Fund",
  },
  {
    re: /\b(on-demand fashion|fashion business model|agrifoodtech|agribusiness|ai travel startup|football data platform|health care services|digital health care|patient deterioration prediction|medical device|rewards application|all-in-one rewards|ai-powered keyboard|personal context|consumer research engine|consumer financing volume|underbanked|digital credit access|instant credit access|loan product|working-capital facility|credit facility|installment option|financial health platform|subscription banking model|digital lending service|e-loan|sme financing|microfinance|bnpl|buy now pay later|mep equipment supply)\b/i,
    label: "Non-B2B-Tech / Consumer / Finance",
  },
  {
    re: /\b(telecommunications provider|global delivery network|workforce development initiatives|establish chapters across|it and ot training tracks|announced the \d+(?:st|nd|rd|th) .* summit|industrial transformation.*customer experience center|fuel stations|power manufacturing|cybersecurity and ai academy|cybersecurity students yearly)\b/i,
    label: "Telco / BPO / Training / Event",
  },
];

const POSITIVE_B2B_TECH_CONTEXT_RE =
  /\b(b2b saas|enterprise software|enterprise ai|enterprise tech|saas platform|cloud platform|cloud infrastructure|cloud hosting|private cloud|sovereign cloud|sovereign ai|data cent(?:er|re)|cybersecurity|cyber security|agentic soc|\bsoc\b|\biam\b|\bedr\b|zero trust|pqc|post-quantum|devsecops|network security|threat intelligence|ransomware|crm platform|ai crm|cdp|marketing automation|martech|customer engagement|conversational ai|ai agents|multilingual ai|erp|hcm|observability|embedded finance infrastructure|embedded finance capabilities|payment infrastructure|payment platform|banking technology|ekyc|tax compliance|compliance platform|compliance framework|financial crime|data platform|analytics|speech intelligence|memory capabilities|ai infrastructure|ai cloud|ai gateway|ai-native|digital transformation solutions|automation solutions|software distribution|ai security|geospatial ai|industrial ai|agentic ai)\b/i;

export function classifyNewsTechSolutionProvider(
  record: Pick<
    NewsSponsorProspectRecord,
    | "companyName"
    | "companyWebsite"
    | "category"
    | "articles"
    | "isTechSolutionProvider"
    | "vendorTypeLabel"
  >
): { isTechSolutionProvider: boolean; vendorTypeLabel: string } {
  const name = String(record.companyName || "").trim();
  const contextText = [
    name,
    ...(record.articles || []).map((a) => `${a.title || ""} ${a.summary || ""}`),
  ].join(" ");

  // 1. Hard deterministic exclusions first (always authoritative)
  for (const rule of NON_TECH_NAME_RULES) {
    if (rule.re.test(name)) {
      return { isTechSolutionProvider: false, vendorTypeLabel: rule.label };
    }
  }

  // Known pure B2B enterprise tech / cloud / data centre / cyber / AI / MarTech / fintech-infra vendors
  if (KNOWN_B2B_TECH_VENDOR_RE.test(name)) {
    return {
      isTechSolutionProvider: true,
      vendorTypeLabel: "B2B Tech Solution Provider",
    };
  }

  // Check article context for clearly non-B2B-tech businesses (unless explicitly excluded above)
  for (const rule of NON_TECH_CONTEXT_RULES) {
    if (rule.re.test(contextText)) {
      return { isTechSolutionProvider: false, vendorTypeLabel: rule.label };
    }
  }

  // 2. Respect explicit AI classification if saved on the record
  if (typeof record.isTechSolutionProvider === "boolean") {
    return {
      isTechSolutionProvider: record.isTechSolutionProvider,
      vendorTypeLabel:
        record.vendorTypeLabel?.trim() ||
        (record.isTechSolutionProvider
          ? "B2B Tech Solution Provider"
          : "Non-B2B-Tech / Other"),
    };
  }

  // 3. Fallback context classification for legacy/hydrated records
  if (POSITIVE_B2B_TECH_CONTEXT_RE.test(contextText)) {
    return {
      isTechSolutionProvider: true,
      vendorTypeLabel: "B2B Tech Solution Provider",
    };
  }

  return {
    isTechSolutionProvider: false,
    vendorTypeLabel: "Non-B2B-Tech / Unclassified",
  };
}

export function enrichNewsProspectRecord(
  record: NewsSponsorProspectRecord
): NewsSponsorProspectRecord {
  const cls = classifyNewsTechSolutionProvider(record);
  return {
    ...record,
    isTechSolutionProvider: cls.isTechSolutionProvider,
    vendorTypeLabel: cls.vendorTypeLabel,
  };
}

export const BLOCKED_COMPANY_WEBSITE_HOSTS = [
  "news.google.com",
  "linkedin.com",
  "twitter.com",
  "x.com",
  "facebook.com",
  "instagram.com",
  "youtube.com",
  "wikipedia.org",
  "crunchbase.com",
  "bloomberg.com",
  "reuters.com",
  "forbes.com",
  "fortune.com",
  "cnbc.com",
  "bbc.com",
  "cnn.com",
  "techcrunch.com",
  "newsweek.com",
  "nytimes.com",
  "wsj.com",
  "ft.com",
  "washingtonpost.com",
  "pressgazette.co.uk",
  "economictimes.indiatimes.com",
  "timesofindia.indiatimes.com",
  "business-standard.com",
  "livemint.com",
  "moneycontrol.com",
  "inc42.com",
  "yourstory.com",
  "techinasia.com",
  "dealstreetasia.com",
  "entrackr.com",
  "vccircle.com",
  "prnewswire.com",
  "businesswire.com",
  "globenewswire.com",
  "yahoo.com",
  "msn.com",
  "medium.com",
  "substack.com",
  "github.com",
  "reddit.com",
];

export function isValidCompanyWebsiteUrl(rawUrl?: string): boolean {
  if (!rawUrl || !isValidVerifiedHttpUrl(rawUrl)) return false;
  try {
    const host = new URL(rawUrl).hostname.replace(/^www\./i, "").toLowerCase();
    if (
      BLOCKED_COMPANY_WEBSITE_HOSTS.some(
        (b) => host === b || host.endsWith(`.${b}`)
      )
    ) {
      return false;
    }
    return host.includes(".");
  } catch {
    return false;
  }
}

export function isValidVerifiedHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || host === "localhost" || host === "127.0.0.1") return false;
    if (/example\.(com|org|net)$/i.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

export function canonicalizeArticleUrl(rawUrl: string): string {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    parsed.hash = "";
    const dropParams = [
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_term",
      "utm_content",
      "fbclid",
      "gclid",
      "oc",
    ];
    for (const p of dropParams) {
      parsed.searchParams.delete(p);
    }
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    const search = parsed.searchParams.toString();
    return `${parsed.protocol}//${host}${pathname}${search ? `?${search}` : ""}`;
  } catch {
    return String(rawUrl || "").trim().toLowerCase();
  }
}

const COMPANY_SUFFIXES = new Set([
  "inc",
  "incorporated",
  "corp",
  "corporation",
  "co",
  "company",
  "ltd",
  "limited",
  "llc",
  "llp",
  "plc",
  "pte",
  "pvt",
  "private",
  "sdn",
  "bhd",
  "tbk",
  "pt",
  "jsc",
  "gmbh",
  "technologies",
  "technology",
  "tech",
  "systems",
  "solutions",
  "networks",
  "software",
  "services",
  "group",
  "holdings",
  "global",
  "india",
  "singapore",
  "indonesia",
  "malaysia",
  "philippines",
  "vietnam",
  "arabia",
  "saudi",
  "uae",
  "asia",
  "apac",
  "the",
]);

export function getCanonicalCompanyKey(companyName: string): string {
  const cleaned = String(companyName || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !COMPANY_SUFFIXES.has(tok));
  if (cleaned.length > 0) return cleaned.join("-");
  return String(companyName || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const HEADLINE_STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "that",
  "this",
  "over",
  "under",
  "after",
  "amid",
  "says",
  "said",
  "will",
  "has",
  "have",
  "are",
  "its",
  "new",
  "more",
  "most",
  "than",
  "about",
  "news",
  "press",
  "release",
  "report",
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
  "riyadh",
  "asia",
  "apac",
  "southeast",
  "middle",
  "east",
]);

function normalizeHeadlineTokens(title: string): Set<string> {
  const base = String(title || "").replace(/\s+[-–|]\s+[^-–|]{2,45}$/, "");
  const tokens = base
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !HEADLINE_STOP_WORDS.has(t));
  return new Set(tokens);
}

export function isRepetitiveArticle(
  existingArticles: NewsProspectArticle[],
  candidateTitle: string,
  candidateUrl: string,
  candidatePublisher?: string
): boolean {
  const canonUrl = canonicalizeArticleUrl(candidateUrl);
  const candTokens = normalizeHeadlineTokens(candidateTitle);
  const candClean = String(candidateTitle || "")
    .replace(/\s+[-–|]\s+[^-–|]{2,45}$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  for (const ex of existingArticles) {
    if (canonicalizeArticleUrl(ex.url) === canonUrl) return true;

    const exClean = String(ex.title || "")
      .replace(/\s+[-–|]\s+[^-–|]{2,45}$/, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    if (candClean && exClean && candClean === exClean) return true;

    const exTokens = normalizeHeadlineTokens(ex.title);
    if (candTokens.size >= 3 && exTokens.size >= 3) {
      let overlap = 0;
      for (const tok of candTokens) {
        if (exTokens.has(tok)) overlap += 1;
      }
      const union = candTokens.size + exTokens.size - overlap;
      const jaccard = union > 0 ? overlap / union : 0;
      const minSize = Math.min(candTokens.size, exTokens.size);
      const containment = minSize > 0 ? overlap / minSize : 0;
      if (jaccard >= 0.52 || containment >= 0.72) return true;
      if (
        candidatePublisher &&
        ex.publisher &&
        candidatePublisher.toLowerCase() === ex.publisher.toLowerCase() &&
        jaccard >= 0.42
      ) {
        return true;
      }
    }
  }
  return false;
}

function pruneDbToRetention(db: NewsProspectsDb): boolean {
  const retentionMonths = Math.min(
    24,
    Math.max(DEFAULT_RETENTION_MONTHS, db.retentionMonths || DEFAULT_RETENTION_MONTHS)
  );
  const cutoffMs = getCutoffDateForMonths(retentionMonths).getTime();
  let changed = false;
  const keptCompanies: NewsSponsorProspectRecord[] = [];

  for (const comp of db.companies) {
    // Auto-purge media companies and mega-cap giants from existing saved data
    if (isExcludedMediaOrGiantCompany(comp.companyName).excluded) {
      changed = true;
      continue;
    }

    const validArticles = (comp.articles || [])
      .filter((a) => {
        if (!isValidVerifiedHttpUrl(a.url)) return false;
        if (isNonSponsorNewsHeadline(a.title)) return false;
        const ts = Date.parse(a.publishedAt);
        return !Number.isNaN(ts) && ts >= cutoffMs;
      })
      .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));

    if (validArticles.length !== (comp.articles || []).length) {
      changed = true;
    }
    if (validArticles.length === 0) {
      changed = true;
      continue;
    }
    const latest = validArticles[0];
    const hasFunding = validArticles.some(
      (a) => a.signalType === "Startup Funding"
    );
    const fundingArticle = validArticles.find(
      (a) => a.signalType === "Startup Funding" && a.fundingAmount
    );
    keptCompanies.push({
      ...comp,
      companyWebsite: isValidCompanyWebsiteUrl(comp.companyWebsite)
        ? comp.companyWebsite
        : undefined,
      isStartupFunding: hasFunding,
      latestFundingAmount: fundingArticle?.fundingAmount || comp.latestFundingAmount,
      latestSignalType: latest.signalType,
      latestArticleDate: latest.publishedAt,
      articles: validArticles,
    });
  }

  if (keptCompanies.length !== db.companies.length) {
    changed = true;
  }
  db.companies = keptCompanies.sort(
    (a, b) => Date.parse(b.latestArticleDate) - Date.parse(a.latestArticleDate)
  );
  return changed;
}

function emptyDb(): NewsProspectsDb {
  return {
    version: 1,
    lastScanAt: null,
    retentionMonths: DEFAULT_RETENTION_MONTHS,
    companies: [],
  };
}

let cachedDb: NewsProspectsDb | null = null;

export function loadNewsProspectsDb(): NewsProspectsDb {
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
    const raw = fs.readFileSync(DB_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<NewsProspectsDb>;
    const db: NewsProspectsDb = {
      version: 1,
      lastScanAt: typeof parsed.lastScanAt === "string" ? parsed.lastScanAt : null,
      retentionMonths:
        typeof parsed.retentionMonths === "number"
          ? parsed.retentionMonths
          : DEFAULT_RETENTION_MONTHS,
      companies: Array.isArray(parsed.companies) ? parsed.companies : [],
    };
    const pruned = pruneDbToRetention(db);
    if (pruned) {
      saveNewsProspectsDb(db);
    }
    cachedDb = db;
    return db;
  } catch {
    const fresh = emptyDb();
    cachedDb = fresh;
    return fresh;
  }
}

export function saveNewsProspectsDb(db: NewsProspectsDb): void {
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }
  pruneDbToRetention(db);
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), "utf8");
  cachedDb = db;
}

export function updateRetentionMonths(months: number): void {
  const db = loadNewsProspectsDb();
  const next = Math.min(24, Math.max(DEFAULT_RETENTION_MONTHS, Math.round(months)));
  if (next !== (db.retentionMonths || DEFAULT_RETENTION_MONTHS)) {
    db.retentionMonths = next;
    saveNewsProspectsDb(db);
  }
}

export interface IncomingVerifiedNewsEntry {
  companyName: string;
  companyWebsite?: string;
  category: NewsCategory;
  country: NewsMarket;
  title: string;
  url: string;
  publisher: string;
  publisherUrl?: string;
  publishedAt: string;
  signalType: NewsSignalType;
  fundingAmount?: string;
  summary: string;
  isTechSolutionProvider?: boolean;
  vendorTypeLabel?: string;
}

export function mergeVerifiedNewsProspects(
  entries: IncomingVerifiedNewsEntry[],
  markScanComplete = false,
  customLookbackMonths?: number
): {
  companiesAdded: number;
  articlesAdded: number;
  duplicatesSkipped: number;
  totalCompanies: number;
  totalUniqueArticles: number;
} {
  const db = loadNewsProspectsDb();
  if (customLookbackMonths && customLookbackMonths > (db.retentionMonths || DEFAULT_RETENTION_MONTHS)) {
    db.retentionMonths = Math.min(24, Math.round(customLookbackMonths));
  }
  const retentionMonths = Math.min(
    24,
    Math.max(DEFAULT_RETENTION_MONTHS, db.retentionMonths || DEFAULT_RETENTION_MONTHS)
  );
  const cutoffMs = getCutoffDateForMonths(retentionMonths).getTime();
  const nowIso = new Date().toISOString();

  const byKey = new Map<string, NewsSponsorProspectRecord>();
  for (const c of db.companies) {
    byKey.set(c.canonicalKey, c);
  }

  let companiesAdded = 0;
  let articlesAdded = 0;
  let duplicatesSkipped = 0;

  for (const item of entries) {
    const companyName = String(item.companyName || "").trim();
    const title = String(item.title || "").trim();
    const url = String(item.url || "").trim();
    if (!companyName || !title || !isValidVerifiedHttpUrl(url)) {
      duplicatesSkipped += 1;
      continue;
    }
    if (isExcludedMediaOrGiantCompany(companyName).excluded) {
      duplicatesSkipped += 1;
      continue;
    }
    if (isNonSponsorNewsHeadline(title)) {
      duplicatesSkipped += 1;
      continue;
    }
    if (!NEWS_CATEGORIES.includes(item.category)) {
      duplicatesSkipped += 1;
      continue;
    }
    if (!ALL_NEWS_MARKETS.includes(item.country)) {
      duplicatesSkipped += 1;
      continue;
    }
    const pubMs = Date.parse(item.publishedAt);
    if (Number.isNaN(pubMs) || pubMs < cutoffMs) {
      duplicatesSkipped += 1;
      continue;
    }

    const canonicalKey = getCanonicalCompanyKey(companyName);
    if (!canonicalKey || canonicalKey.length < 2) {
      duplicatesSkipped += 1;
      continue;
    }

    const cleanCompanyWebsite = isValidCompanyWebsiteUrl(item.companyWebsite)
      ? item.companyWebsite
      : undefined;

    const articleObj: NewsProspectArticle = {
      id: `art-${canonicalKey.slice(0, 20)}-${pubMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: title.replace(/\s+[-–|]\s+[^-–|]{2,45}$/, "").trim() || title,
      url,
      publisher: String(item.publisher || "Verified News Source").trim(),
      ...(item.publisherUrl && isValidVerifiedHttpUrl(item.publisherUrl)
        ? { publisherUrl: item.publisherUrl }
        : {}),
      publishedAt: new Date(pubMs).toISOString(),
      signalType: item.signalType,
      ...(item.fundingAmount?.trim()
        ? { fundingAmount: item.fundingAmount.trim() }
        : {}),
      summary: String(item.summary || title).trim().slice(0, 320),
      verifiedSource: "Google News RSS Verified",
    };

    const existing = byKey.get(canonicalKey);
    const provisionalClassification = classifyNewsTechSolutionProvider({
      companyName,
      companyWebsite: cleanCompanyWebsite,
      category: item.category,
      articles: [articleObj],
      isTechSolutionProvider: item.isTechSolutionProvider,
      vendorTypeLabel: item.vendorTypeLabel,
    });
    if (!existing) {
      const record: NewsSponsorProspectRecord = {
        id: `nwp-${canonicalKey.slice(0, 32)}-${Date.now().toString(36).slice(-4)}`,
        companyName,
        ...(cleanCompanyWebsite ? { companyWebsite: cleanCompanyWebsite } : {}),
        canonicalKey,
        category: item.category,
        country: item.country,
        isStartupFunding: item.signalType === "Startup Funding",
        isTechSolutionProvider: provisionalClassification.isTechSolutionProvider,
        vendorTypeLabel: provisionalClassification.vendorTypeLabel,
        ...(item.fundingAmount?.trim()
          ? { latestFundingAmount: item.fundingAmount.trim() }
          : {}),
        latestSignalType: item.signalType,
        latestArticleDate: articleObj.publishedAt,
        articles: [articleObj],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.companies.push(record);
      byKey.set(canonicalKey, record);
      companiesAdded += 1;
      articlesAdded += 1;
    } else {
      if (!existing.companyWebsite && cleanCompanyWebsite) {
        existing.companyWebsite = cleanCompanyWebsite;
      }
      if (
        isRepetitiveArticle(
          existing.articles,
          articleObj.title,
          articleObj.url,
          articleObj.publisher
        )
      ) {
        duplicatesSkipped += 1;
        continue;
      }
      existing.articles.push(articleObj);
      existing.articles.sort(
        (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
      );
      if (articleObj.signalType === "Startup Funding") {
        existing.isStartupFunding = true;
        if (articleObj.fundingAmount) {
          existing.latestFundingAmount = articleObj.fundingAmount;
        }
      }
      existing.latestSignalType = existing.articles[0].signalType;
      existing.latestArticleDate = existing.articles[0].publishedAt;
      existing.updatedAt = nowIso;
      articlesAdded += 1;
    }
  }

  if (markScanComplete) {
    db.lastScanAt = nowIso;
  }

  saveNewsProspectsDb(db);
  const totalUniqueArticles = db.companies.reduce(
    (sum, c) => sum + c.articles.length,
    0
  );
  return {
    companiesAdded,
    articlesAdded,
    duplicatesSkipped,
    totalCompanies: db.companies.length,
    totalUniqueArticles,
  };
}

export function deleteNewsProspectById(id: string): boolean {
  const db = loadNewsProspectsDb();
  const idx = db.companies.findIndex((c) => c.id === id);
  if (idx === -1) return false;
  db.companies.splice(idx, 1);
  saveNewsProspectsDb(db);
  return true;
}

export const MAX_ARTICLES_PER_PROSPECT = 25;

export function exportNewsProspectsForSync(): {
  retentionMonths: number;
  lastScanAt: string | null;
  companies: NewsSponsorProspectRecord[];
} {
  const db = loadNewsProspectsDb();
  const retentionMonths = Math.min(
    24,
    Math.max(DEFAULT_RETENTION_MONTHS, db.retentionMonths || DEFAULT_RETENTION_MONTHS)
  );
  return {
    retentionMonths,
    lastScanAt: db.lastScanAt,
    companies: db.companies.map((c) => ({
      ...c,
      articles: (c.articles || []).slice(0, MAX_ARTICLES_PER_PROSPECT),
    })),
  };
}

export function hydrateNewsProspectsFromCloud(
  cloudCompanies: Partial<NewsSponsorProspectRecord>[]
): {
  companiesRestored: number;
  articlesRestored: number;
  totalCompanies: number;
} {
  const db = loadNewsProspectsDb();
  const byKey = new Map<string, NewsSponsorProspectRecord>();
  for (const c of db.companies) {
    byKey.set(c.canonicalKey, c);
  }

  let companiesRestored = 0;
  let articlesRestored = 0;
  const nowIso = new Date().toISOString();

  for (const raw of cloudCompanies || []) {
    const companyName = String(raw.companyName || "").trim();
    if (!companyName) continue;
    if (isExcludedMediaOrGiantCompany(companyName).excluded) continue;

    const category = NEWS_CATEGORIES.includes(raw.category as NewsCategory)
      ? (raw.category as NewsCategory)
      : null;
    const country = ALL_NEWS_MARKETS.includes(raw.country as NewsMarket)
      ? (raw.country as NewsMarket)
      : null;
    if (!category || !country) continue;

    const canonicalKey =
      String(raw.canonicalKey || "").trim() || getCanonicalCompanyKey(companyName);
    if (!canonicalKey || canonicalKey.length < 2) continue;

    const incomingArticles: NewsProspectArticle[] = [];
    for (const a of Array.isArray(raw.articles) ? raw.articles : []) {
      const title = String(a?.title || "").trim();
      const url = String(a?.url || "").trim();
      const publishedAt = String(a?.publishedAt || "").trim();
      if (!title || !isValidVerifiedHttpUrl(url)) continue;
      if (isNonSponsorNewsHeadline(title)) continue;
      const pubMs = Date.parse(publishedAt);
      if (Number.isNaN(pubMs)) continue;
      incomingArticles.push({
        id:
          String(a?.id || "").trim() ||
          `art-${canonicalKey.slice(0, 20)}-${pubMs.toString(36)}`,
        title,
        url,
        publisher: String(a?.publisher || "Verified News Source").trim(),
        ...(a?.publisherUrl && isValidVerifiedHttpUrl(String(a.publisherUrl))
          ? { publisherUrl: String(a.publisherUrl) }
          : {}),
        publishedAt: new Date(pubMs).toISOString(),
        signalType: (a?.signalType || "Enterprise News") as NewsSignalType,
        ...(a?.fundingAmount ? { fundingAmount: String(a.fundingAmount).trim() } : {}),
        summary: String(a?.summary || title).trim().slice(0, 320),
        verifiedSource: "Google News RSS Verified",
      });
    }

    if (incomingArticles.length === 0) continue;
    incomingArticles.sort(
      (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
    );

    const cleanCompanyWebsite = isValidCompanyWebsiteUrl(raw.companyWebsite)
      ? String(raw.companyWebsite)
      : undefined;

    const existing = byKey.get(canonicalKey);
    if (!existing) {
      const capped = incomingArticles.slice(0, MAX_ARTICLES_PER_PROSPECT);
      const latest = capped[0];
      const hasFunding = capped.some((a) => a.signalType === "Startup Funding");
      const fundingArt = capped.find(
        (a) => a.signalType === "Startup Funding" && a.fundingAmount
      );
      const record: NewsSponsorProspectRecord = {
        id:
          String(raw.id || "").trim() ||
          `nwp-${canonicalKey.slice(0, 32)}-${Date.now().toString(36).slice(-4)}`,
        companyName,
        ...(cleanCompanyWebsite ? { companyWebsite: cleanCompanyWebsite } : {}),
        canonicalKey,
        category,
        country,
        isStartupFunding: hasFunding || Boolean(raw.isStartupFunding),
        ...(fundingArt?.fundingAmount || raw.latestFundingAmount
          ? {
              latestFundingAmount: String(
                fundingArt?.fundingAmount || raw.latestFundingAmount
              ).trim(),
            }
          : {}),
        latestSignalType: latest.signalType,
        latestArticleDate: latest.publishedAt,
        articles: capped,
        createdAt:
          typeof raw.createdAt === "string" && raw.createdAt
            ? raw.createdAt
            : nowIso,
        updatedAt:
          typeof raw.updatedAt === "string" && raw.updatedAt
            ? raw.updatedAt
            : nowIso,
      };
      db.companies.push(record);
      byKey.set(canonicalKey, record);
      companiesRestored += 1;
      articlesRestored += capped.length;
    } else {
      let addedForCompany = 0;
      if (!existing.companyWebsite && cleanCompanyWebsite) {
        existing.companyWebsite = cleanCompanyWebsite;
      }
      for (const art of incomingArticles) {
        if (existing.articles.length >= MAX_ARTICLES_PER_PROSPECT) break;
        if (
          isRepetitiveArticle(existing.articles, art.title, art.url, art.publisher)
        ) {
          continue;
        }
        existing.articles.push(art);
        addedForCompany += 1;
      }
      if (addedForCompany > 0) {
        existing.articles.sort(
          (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
        );
        existing.latestSignalType = existing.articles[0].signalType;
        existing.latestArticleDate = existing.articles[0].publishedAt;
        existing.isStartupFunding = existing.articles.some(
          (a) => a.signalType === "Startup Funding"
        );
        const fundingArt = existing.articles.find(
          (a) => a.signalType === "Startup Funding" && a.fundingAmount
        );
        if (fundingArt?.fundingAmount) {
          existing.latestFundingAmount = fundingArt.fundingAmount;
        }
        existing.updatedAt = nowIso;
        articlesRestored += addedForCompany;
      }
    }
  }

  saveNewsProspectsDb(db);
  return {
    companiesRestored,
    articlesRestored,
    totalCompanies: db.companies.length,
  };
}

export function csvEscapeNews(value: string): string {
  const str = String(value ?? "");
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
