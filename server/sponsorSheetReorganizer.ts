import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import * as XLSX from "xlsx";
import {
  type TrackedTechEvent,
  type VerificationMethod,
  classifyTechVendorAndPaidStatus,
  csvEscape,
  getCanonicalBrandKey,
  isValidPublicHttpUrl,
  normalizeUrl,
} from "./eventsIntelStore.ts";

const PRIMARY_MODEL = "gemini-4-hydrogen";
const FALLBACK_MODEL = "gemini-3.1-flash-lite";

export interface SheetColumnMapping {
  companyNameCol: string;
  websiteCol: string;
  roleCol: string;
  boothCol: string;
  notesCol: string;
  mappedBy: "Header Matcher" | "AI Schema Reorganizer";
  explanation: string;
}

export interface ReorganizedSponsorRow {
  companyName: string;
  companyWebsite: string;
  role: string;
  boothInfo: string;
  isTechSolutionVendor: boolean;
  isPaidSponsor: boolean;
  relevanceTier: string;
  status: "new" | "duplicate";
  source: string;
  sourceUrl: string;
  verificationMethod: VerificationMethod;
}

export interface GoogleSheetFetchResult {
  headers: string[];
  rows: Array<Record<string, string>>;
  totalRows: number;
  spreadsheetId: string;
  gid: string;
}

function normalizeHeaderKey(h: string): string {
  return h
    .replace(/^\uFEFF/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function parseJsonSafe<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  const cleaned = raw
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

export function extractGoogleSheetIds(
  rawUrl: string
): { spreadsheetId: string; gid: string } | null {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "docs.google.com") return null;

  const idMatch = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,})/);
  if (!idMatch?.[1]) return null;

  const queryGid = parsed.searchParams.get("gid") || "";
  const hashGidMatch = parsed.hash.match(/gid=(\d+)/);
  const gid = queryGid || hashGidMatch?.[1] || "0";

  return { spreadsheetId: idMatch[1], gid };
}

export async function fetchPublicGoogleSheet(
  rawUrl: string
): Promise<GoogleSheetFetchResult> {
  const ids = extractGoogleSheetIds(rawUrl);
  if (!ids) {
    throw new Error(
      "Please paste a valid Google Sheets URL (e.g. https://docs.google.com/spreadsheets/d/.../edit#gid=0)."
    );
  }

  const exportUrl = `https://docs.google.com/spreadsheets/d/${ids.spreadsheetId}/export?format=csv&gid=${ids.gid}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  let resp: Response;
  try {
    resp = await fetch(exportUrl, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        Accept: "text/csv,text/plain,*/*",
      },
    });
  } finally {
    clearTimeout(timer);
  }

  if (!resp.ok) {
    if (resp.status === 401 || resp.status === 403) {
      throw new Error(
        "This Google Sheet is private. In Google Sheets click Share -> 'Anyone with the link (Viewer)', or download as CSV/Excel and upload the file directly."
      );
    }
    throw new Error(
      `Could not download Google Sheet (HTTP ${resp.status}). Make sure sharing is set to 'Anyone with the link (Viewer)'.`
    );
  }

  const text = await resp.text();
  const trimmedHead = text.trim().slice(0, 400).toLowerCase();
  if (
    trimmedHead.startsWith("<!doctype html") ||
    trimmedHead.startsWith("<html") ||
    trimmedHead.includes("accounts.google.com") ||
    trimmedHead.includes("servicelogin")
  ) {
    throw new Error(
      "This Google Sheet requires sign-in. Set Google Sheet sharing to 'Anyone with the link (Viewer)', or download as .xlsx/.csv and upload it here."
    );
  }

  const wb = XLSX.read(text, { type: "string", raw: false });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    throw new Error("The Google Sheet appears to be empty.");
  }
  const sheet = wb.Sheets[firstSheetName];
  const rawObjects = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: "",
    raw: false,
  });

  const rows: Array<Record<string, string>> = rawObjects
    .map((r) => {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(r)) {
        const cleanKey = String(k).replace(/^\uFEFF/, "").trim();
        if (!cleanKey) continue;
        out[cleanKey] = String(v ?? "").trim();
      }
      return out;
    })
    .filter((r) => Object.values(r).some((v) => v.length > 0));

  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  if (rows.length === 0 || headers.length === 0) {
    throw new Error("No data rows found in this Google Sheet tab.");
  }

  return {
    headers,
    rows,
    totalRows: rows.length,
    spreadsheetId: ids.spreadsheetId,
    gid: ids.gid,
  };
}

function deterministicHeaderDetect(
  headers: string[],
  sampleRows: Array<Record<string, string>>
): SheetColumnMapping | null {
  const byNorm = headers.map((h) => ({ raw: h, norm: normalizeHeaderKey(h) }));

  const findExactOrIncludes = (
    exactList: string[],
    partialList: string[],
    excludeList: string[] = []
  ): string => {
    for (const target of exactList) {
      const hit = byNorm.find((h) => h.norm === target);
      if (hit) return hit.raw;
    }
    for (const part of partialList) {
      const hit = byNorm.find(
        (h) =>
          h.norm.includes(part) &&
          !excludeList.some((ex) => h.norm.includes(ex))
      );
      if (hit) return hit.raw;
    }
    return "";
  };

  const companyNameCol = findExactOrIncludes(
    [
      "companyname",
      "exhibitorname",
      "sponsorname",
      "company",
      "exhibitor",
      "sponsor",
      "brand",
      "brandname",
      "organization",
      "organisation",
      "vendor",
      "vendorname",
      "accountname",
      "name",
    ],
    ["company", "exhibitor", "sponsor", "brand", "organis", "organiz", "vendor", "account"],
    ["website", "url", "domain", "link", "role", "tier", "type", "level", "event", "booth", "stand", "country"]
  );

  const websiteCol = findExactOrIncludes(
    [
      "companywebsite",
      "sponsorwebsite",
      "exhibitorwebsite",
      "website",
      "websiteurl",
      "url",
      "domain",
      "homepage",
      "web",
      "link",
      "site",
    ],
    ["website", "domain", "url", "homepage", "web"],
    ["eventwebsite", "sourceurl", "eventurl", "linkedin", "twitter", "facebook", "logo", "image"]
  );

  const roleCol = findExactOrIncludes(
    [
      "sponsorrole",
      "role",
      "tier",
      "sponsortier",
      "sponsorshiplevel",
      "sponsorship",
      "package",
      "participationtype",
      "exhibitortype",
      "type",
      "category",
      "level",
      "status",
    ],
    ["tier", "role", "sponsor", "package", "level", "type", "particip"],
    ["company", "name", "website", "url", "event"]
  );

  const boothCol = findExactOrIncludes(
    ["booth", "boothno", "boothnumber", "stand", "standno", "standnumber", "hall", "location", "pavilion"],
    ["booth", "stand", "hall", "pavilion", "stall"]
  );

  const notesCol = findExactOrIncludes(
    ["description", "about", "sector", "industry", "solution", "solutions", "products", "vertical", "notes", "country"],
    ["desc", "sector", "industr", "solution", "product", "vertical", "note"]
  );

  // Also check if websiteCol is missing, whether any column's values look strongly like domains/URLs
  let inferredWebsiteCol = websiteCol;
  if (!inferredWebsiteCol && sampleRows.length > 0) {
    for (const h of headers) {
      if (h === companyNameCol) continue;
      const urlHits = sampleRows.filter((r) => {
        const val = (r[h] || "").trim();
        return /^(https?:\/\/|www\.)/i.test(val) || /^[a-z0-9-]+\.(com|io|ai|net|org|co|in|sg|ae|sa|my|id|ph|vn|tech|cloud|dev)$/i.test(val);
      }).length;
      if (urlHits >= Math.max(2, Math.ceil(sampleRows.length * 0.4))) {
        inferredWebsiteCol = h;
        break;
      }
    }
  }

  if (!companyNameCol) return null;

  return {
    companyNameCol,
    websiteCol: inferredWebsiteCol,
    roleCol,
    boothCol,
    notesCol,
    mappedBy: "Header Matcher",
    explanation: `Matched "${companyNameCol}" as Company/Exhibitor${
      inferredWebsiteCol ? `, "${inferredWebsiteCol}" as Website` : ""
    }${roleCol ? `, "${roleCol}" as Tier/Role` : ""}${
      boothCol ? `, "${boothCol}" as Booth/Stand` : ""
    }.`,
  };
}

export async function inferSheetColumnMapping(
  ai: GoogleGenAI,
  headers: string[],
  sampleRows: Array<Record<string, string>>
): Promise<SheetColumnMapping> {
  const deterministic = deterministicHeaderDetect(headers, sampleRows);
  // If deterministic found BOTH a clear company column AND (either a website/role/booth column or only 1-2 columns exist), use it immediately (instant!)
  if (
    deterministic &&
    (deterministic.websiteCol ||
      deterministic.roleCol ||
      deterministic.boothCol ||
      headers.length <= 2)
  ) {
    return deterministic;
  }

  // Otherwise ask Gemini to inspect the headers + first 10 sample rows to reorganize messy/unusual columns cleanly!
  const preview = sampleRows.slice(0, 10);
  const prompt = `You are a Spreadsheet Column Schema Detector for B2B event exhibitor & sponsor lists.
Given the column headers and sample rows below, identify which EXACT header string corresponds to each field.

HEADERS:
${JSON.stringify(headers)}

SAMPLE ROWS (first ${preview.length}):
${JSON.stringify(preview, null, 2)}

RULES:
1. Every returned column name MUST be an EXACT string from HEADERS above, or "" if no column matches.
2. "companyNameCol": the column containing the exhibitor / sponsor / vendor company name (REQUIRED — choose the best column containing company/brand names).
3. "websiteCol": the column containing the company's website URL or domain (NOT social media links, NOT event URLs). Return "" if none.
4. "roleCol": the column containing sponsorship tier, partner type, or exhibitor classification (e.g., Platinum, Gold, Exhibitor, Partner). Return "" if none.
5. "boothCol": the column containing booth number, stand number, hall, or pavilion. Return "" if none.
6. "notesCol": optional column with industry/sector/description. Return "" if none.
7. "explanation": one concise sentence explaining the column mapping.

Return ONLY valid JSON:
{"companyNameCol":"...","websiteCol":"...","roleCol":"...","boothCol":"...","notesCol":"...","explanation":"..."}`;

  const models = [PRIMARY_MODEL, FALLBACK_MODEL];
  for (const model of models) {
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: prompt,
        config:
          model === PRIMARY_MODEL
            ? {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                responseMimeType: "application/json",
              }
            : {
                responseMimeType: "application/json",
              },
      });
      const parsed = parseJsonSafe<Record<string, string>>(resp.text, {});
      const validCol = (val: string | undefined): string =>
        val && headers.includes(val) ? val : "";

      const companyCol =
        validCol(parsed.companyNameCol) ||
        deterministic?.companyNameCol ||
        headers[0] ||
        "";
      return {
        companyNameCol: companyCol,
        websiteCol: validCol(parsed.websiteCol) || deterministic?.websiteCol || "",
        roleCol: validCol(parsed.roleCol) || deterministic?.roleCol || "",
        boothCol: validCol(parsed.boothCol) || deterministic?.boothCol || "",
        notesCol: validCol(parsed.notesCol) || deterministic?.notesCol || "",
        mappedBy: "AI Schema Reorganizer",
        explanation:
          parsed.explanation ||
          `Reorganized spreadsheet using "${companyCol}" as Company/Exhibitor.`,
      };
    } catch {
      // try fallback
    }
  }

  return (
    deterministic || {
      companyNameCol: headers[0] || "",
      websiteCol: headers[1] || "",
      roleCol: headers[2] || "",
      boothCol: "",
      notesCol: "",
      mappedBy: "Header Matcher",
      explanation: `Mapped first column "${headers[0] || ""}" as Company/Exhibitor.`,
    }
  );
}

function cleanCompanyNameAndExtractBooth(rawName: string): {
  cleanName: string;
  inlineBooth: string;
} {
  let name = rawName
    .replace(/^\uFEFF/, "")
    .replace(/^[\s•\-*·▪►]+/, "")
    .replace(/\s+/g, " ")
    .trim();

  let inlineBooth = "";
  const boothMatch = name.match(
    /\s*[\(\[|–—-]\s*((?:booth|stand|stall|hall|pavilion)\s*[#:]?\s*[a-z0-9\-/.\s]{1,20})[\)\]]?\s*$/i
  );
  if (boothMatch?.[1]) {
    inlineBooth = boothMatch[1].trim();
    name = name.slice(0, boothMatch.index).trim();
  }

  // Strip trailing punctuation artifacts
  name = name.replace(/[,;|]+$/, "").trim();
  return { cleanName: name, inlineBooth };
}

function extractCleanWebsite(rawVal: string, fallbackUrl: string): string {
  const trimmed = (rawVal || "").trim();
  if (!trimmed || /^(-|n\/a|na|none|nil|tbd|null)$/i.test(trimmed)) {
    return fallbackUrl;
  }

  // If cell contains an embedded URL inside text, extract it
  const urlInText = trimmed.match(/https?:\/\/[^\s,;)>"']+/i);
  const candidate = urlInText ? urlInText[0] : trimmed.split(/[\s,;]+/)[0];
  const normalized = normalizeUrl(candidate);
  if (isValidPublicHttpUrl(normalized)) {
    try {
      const u = new URL(normalized);
      const host = u.hostname.toLowerCase();
      // Ignore pure social links as corporate websites — fallback cleanly to event website
      if (
        /(linkedin\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|youtube\.com)/i.test(
          host
        )
      ) {
        return fallbackUrl;
      }
      return `${u.protocol}//${u.hostname}${u.pathname === "/" ? "" : u.pathname}`.replace(
        /\/$/,
        ""
      );
    } catch {
      return fallbackUrl;
    }
  }
  return fallbackUrl;
}

function standardizeSponsorRole(
  rawRole: string,
  boothInfo: string,
  defaultRole: string
): string {
  const clean = (rawRole || "").trim();
  let baseRole = defaultRole || "Exhibitor";

  if (clean && !/^(-|n\/a|na|none)$/i.test(clean)) {
    const low = clean.toLowerCase();
    if (/title|presenting|headline|principal/.test(low)) baseRole = "Title Sponsor";
    else if (/diamond/.test(low)) baseRole = "Diamond Sponsor";
    else if (/platinum/.test(low)) baseRole = "Platinum Sponsor";
    else if (/gold/.test(low)) baseRole = "Gold Sponsor";
    else if (/silver/.test(low)) baseRole = "Silver Sponsor";
    else if (/bronze/.test(low)) baseRole = "Bronze Sponsor";
    else if (/lead|strategic|founding|premier/.test(low) && /sponsor/.test(low))
      baseRole = "Lead Sponsor";
    else if (/sponsor/.test(low) && /exhibitor/.test(low))
      baseRole = "Sponsor & Exhibitor";
    else if (/exhibitor|booth|stand|pavilion|showcase|startup pod/.test(low))
      baseRole = "Exhibitor";
    else if (/media|press|publication/.test(low)) baseRole = "Media Partner";
    else if (/community|ecosystem|association|academic|university|knowledge/.test(low))
      baseRole = clean.length <= 40 ? clean : "Community Partner";
    else if (/partner/.test(low))
      baseRole = clean.length <= 40 ? clean : "Strategic Partner";
    else if (/sponsor/.test(low))
      baseRole = clean.length <= 40 ? clean : "Sponsor";
    else {
      baseRole = clean.length <= 42 ? clean : defaultRole || "Exhibitor";
    }
  }

  const cleanBooth = (boothInfo || "").trim();
  if (cleanBooth && !/^(-|n\/a|na|none)$/i.test(cleanBooth)) {
    const boothTag = /^(booth|stand|hall|stall|pavilion)/i.test(cleanBooth)
      ? cleanBooth
      : `Booth ${cleanBooth}`;
    return `${baseRole} (${boothTag})`;
  }
  return baseRole;
}

export function reorganizeSponsorRows(
  rows: Array<Record<string, string>>,
  mapping: SheetColumnMapping,
  targetEvent: TrackedTechEvent,
  existingBrandKeysForEvent: Set<string>,
  options?: {
    defaultRole?: string;
    sourceLabel?: string;
  }
): {
  reorganized: ReorganizedSponsorRow[];
  skippedCount: number;
  skipReasons: string[];
  uniqueInSheet: number;
  alreadyInDbCount: number;
  paidTechVendorCount: number;
  nonTechOrPartnerCount: number;
  cleanCsv: string;
} {
  const defaultRole = options?.defaultRole || "Exhibitor";
  const sourceLabel = options?.sourceLabel || "Uploaded Exhibitor Sheet";
  const seenInSheet = new Set<string>();
  const reorganized: ReorganizedSponsorRow[] = [];
  let skippedCount = 0;
  let alreadyInDbCount = 0;
  let paidTechVendorCount = 0;
  let nonTechOrPartnerCount = 0;
  let blankCompanyCount = 0;
  let sheetInternalDuplicates = 0;

  for (const row of rows) {
    const rawName = String(row[mapping.companyNameCol] || "").trim();
    const { cleanName, inlineBooth } = cleanCompanyNameAndExtractBooth(rawName);
    if (
      !cleanName ||
      cleanName.length < 2 ||
      /^(company|company name|exhibitor|exhibitor name|sponsor|sponsor name|s\.?no\.?|#|total|subtotal|page \d+)$/i.test(
        cleanName
      )
    ) {
      skippedCount++;
      blankCompanyCount++;
      continue;
    }

    const rawWebsite = mapping.websiteCol
      ? String(row[mapping.websiteCol] || "").trim()
      : "";
    const companyWebsite = extractCleanWebsite(rawWebsite, targetEvent.website);

    const brandKey = getCanonicalBrandKey(cleanName, companyWebsite);
    if (!brandKey) {
      skippedCount++;
      continue;
    }
    if (seenInSheet.has(brandKey)) {
      sheetInternalDuplicates++;
      continue;
    }
    seenInSheet.add(brandKey);

    const rawRole = mapping.roleCol
      ? String(row[mapping.roleCol] || "").trim()
      : "";
    const rawBooth = mapping.boothCol
      ? String(row[mapping.boothCol] || "").trim()
      : "";
    const combinedBooth = rawBooth || inlineBooth;
    const standardizedRole = standardizeSponsorRole(
      rawRole,
      combinedBooth,
      defaultRole
    );

    const classified = classifyTechVendorAndPaidStatus(
      cleanName,
      companyWebsite,
      standardizedRole,
      targetEvent.category
    );

    if (classified.isTechSolutionVendor && classified.isPaidSponsor) {
      paidTechVendorCount++;
    } else {
      nonTechOrPartnerCount++;
    }

    const isDuplicateInDb = existingBrandKeysForEvent.has(brandKey);
    if (isDuplicateInDb) {
      alreadyInDbCount++;
    }

    reorganized.push({
      companyName: cleanName,
      companyWebsite,
      role: standardizedRole,
      boothInfo: combinedBooth,
      isTechSolutionVendor: classified.isTechSolutionVendor,
      isPaidSponsor: classified.isPaidSponsor,
      relevanceTier: classified.vendorClassification,
      status: isDuplicateInDb ? "duplicate" : "new",
      source: `${sourceLabel} (Reorganized)`,
      sourceUrl: targetEvent.sponsorsUrl || targetEvent.website,
      verificationMethod: "Manual Entry / CSV",
    });
  }

  const skipReasons: string[] = [];
  if (blankCompanyCount > 0) {
    skipReasons.push(
      `${blankCompanyCount} blank/header row(s) ignored`
    );
  }
  if (sheetInternalDuplicates > 0) {
    skipReasons.push(
      `${sheetInternalDuplicates} duplicate brand row(s) consolidated within sheet`
    );
  }
  if (alreadyInDbCount > 0) {
    skipReasons.push(
      `${alreadyInDbCount} brand(s) already exist for ${targetEvent.name}`
    );
  }

  // Generate downloadable clean reorganized CSV
  const csvHeader = [
    "Event Name",
    "Country",
    "Category",
    "Company Name",
    "Company Website",
    "Sponsor / Exhibitor Role",
    "Booth / Stand",
    "Tech Solution Vendor",
    "Paid Sponsor / Exhibitor",
    "GTN / CTE Relevance Tier",
  ].join(",");

  const csvLines = reorganized.map((item) =>
    [
      csvEscape(targetEvent.name),
      csvEscape(targetEvent.country),
      csvEscape(targetEvent.category),
      csvEscape(item.companyName),
      csvEscape(item.companyWebsite),
      csvEscape(item.role),
      csvEscape(item.boothInfo),
      csvEscape(item.isTechSolutionVendor ? "Yes" : "No"),
      csvEscape(item.isPaidSponsor ? "Yes" : "No"),
      csvEscape(item.relevanceTier),
    ].join(",")
  );

  return {
    reorganized,
    skippedCount,
    skipReasons,
    uniqueInSheet: reorganized.length,
    alreadyInDbCount,
    paidTechVendorCount,
    nonTechOrPartnerCount,
    cleanCsv: [csvHeader, ...csvLines].join("\n"),
  };
}
