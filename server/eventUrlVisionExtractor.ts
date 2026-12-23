import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import {
  type BrandRelevance,
  EVENT_CATEGORIES,
  type EventCategory,
  type EventTypeFormat,
  TARGET_COUNTRIES,
  type TargetCountry,
  type VerificationMethod,
  isValidPublicHttpUrl,
  normalizeUrl,
} from "./eventsIntelStore.ts";

const PRIMARY_VISION_MODEL = "gemini-4-hydrogen";
const FALLBACK_VISION_MODEL = "gemini-3.1-flash-lite";

export interface CandidateImageAsset {
  imageUrl: string;
  pageUrl: string;
  alt: string;
  contextHint: string;
  score: number;
}

export interface DownloadedImagePart {
  imageUrl: string;
  pageUrl: string;
  alt: string;
  contextHint: string;
  mimeType: string;
  base64: string;
}

export interface VisionExtractedSponsor {
  companyName: string;
  companyWebsite: string;
  role: string;
  source: string;
  sourceUrl: string;
  verificationMethod: VerificationMethod;
}

export interface VisionExtractedSpeaker {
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
}

export interface ExtractedEventProfile {
  name: string;
  country: TargetCountry;
  city: string;
  dates: string;
  organizer: string;
  category: EventCategory;
  format: EventTypeFormat;
  brandFit: BrandRelevance;
  estimatedScale: string;
  website: string;
  discoveredSponsorsUrl?: string;
  discoveredSpeakersUrl?: string;
}

const IMAGE_SKIP_PATTERN =
  /(favicon|sprite|pixel|spacer|blank|transparent|1x1|loading|spinner|loader|arrow|chevron|caret|close|menu|hamburger|search-icon|whatsapp|facebook|fb-icon|twitter|x-icon|linkedin|instagram|youtube|tiktok|pinterest|share|cookie|gdpr|captcha|recaptcha|flag-|flags\/|play-btn|play-icon|video-play|calendar-icon|clock-icon|map-pin|location-icon|phone-icon|mail-icon|email-icon|quote-icon|star-icon|check-icon|tick-icon|placeholder|no-image|default-avatar|avatar-default|gravatar)/i;

function isSafePublicUrl(url: string): boolean {
  if (!isValidPublicHttpUrl(url)) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(
        host
      )
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Vision operation timed out after ${ms}ms`)),
      ms
    );
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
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

function pickBestSrcFromImgTag(tag: string): string {
  const attrs = [
    "data-lazy-src",
    "data-original",
    "data-src",
    "src",
    "data-srcset",
    "srcset",
  ];
  for (const attr of attrs) {
    const rx = new RegExp(`\\b${attr}=["']([^"']+)["']`, "i");
    const match = tag.match(rx);
    if (!match?.[1]) continue;
    let val = match[1].trim();
    if (!val || val.startsWith("data:")) continue;
    if (attr.includes("srcset")) {
      // Pick the highest resolution entry in srcset
      const parts = val
        .split(",")
        .map((p) => p.trim().split(/\s+/)[0])
        .filter(Boolean);
      val = parts[parts.length - 1] || "";
    }
    if (val && !val.startsWith("data:")) return val;
  }
  return "";
}

function extractAttr(tag: string, name: string): string {
  const rx = new RegExp(`\\b${name}=["']([^"']*)["']`, "i");
  const match = tag.match(rx);
  return (match?.[1] || "").replace(/\s+/g, " ").trim();
}

export function extractCandidateImagesFromHtml(
  html: string,
  pageUrl: string,
  kind: "sponsors" | "speakers"
): CandidateImageAsset[] {
  if (!html || !pageUrl) return [];

  const candidates = new Map<string, CandidateImageAsset>();
  const pageLower = pageUrl.toLowerCase();
  const isDedicatedSponsorPage = /(sponsor|exhibitor|partner|directory)/i.test(
    pageLower
  );
  const isDedicatedSpeakerPage = /(speaker|keynote|agenda|faculty|lineup)/i.test(
    pageLower
  );

  // Strip scripts/styles so regex runs fast on real DOM markup
  const cleanMarkup = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");

  const imgRegex = /<img\b[^>]*>/gi;
  let match: RegExpExecArray | null;

  while ((match = imgRegex.exec(cleanMarkup)) !== null) {
    const tag = match[0];
    const rawSrc = pickBestSrcFromImgTag(tag);
    if (!rawSrc || rawSrc.startsWith("data:")) continue;

    let resolvedUrl = "";
    try {
      const u = new URL(rawSrc, pageUrl);
      u.hash = "";
      resolvedUrl = u.href;
    } catch {
      continue;
    }

    if (!isSafePublicUrl(resolvedUrl)) continue;
    const urlLower = resolvedUrl.toLowerCase();

    // Skip non-image assets, SVGs (handled separately or usually UI icons), and junk icons
    if (
      /\.(ico|svg|mp4|webm|pdf|js|css)(\?|$)/i.test(urlLower) ||
      IMAGE_SKIP_PATTERN.test(urlLower)
    ) {
      continue;
    }

    const widthNum = Number(extractAttr(tag, "width").replace(/[^0-9]/g, ""));
    const heightNum = Number(extractAttr(tag, "height").replace(/[^0-9]/g, ""));
    if (
      (widthNum > 0 && widthNum < 44) ||
      (heightNum > 0 && heightNum < 24)
    ) {
      continue;
    }

    const alt = extractAttr(tag, "alt");
    const title = extractAttr(tag, "title");
    const cls = extractAttr(tag, "class");

    // Capture nearby surrounding text to understand section (Platinum Sponsor, Keynote Speaker, etc.)
    const idx = match.index;
    const beforeRaw = cleanMarkup.slice(Math.max(0, idx - 420), idx);
    const afterRaw = cleanMarkup.slice(
      idx + tag.length,
      Math.min(cleanMarkup.length, idx + tag.length + 220)
    );
    const contextHint = `${beforeRaw} ${afterRaw}`
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(-260);

    const combinedSignal = `${urlLower} ${alt} ${title} ${cls} ${contextHint}`.toLowerCase();
    if (IMAGE_SKIP_PATTERN.test(`${alt} ${cls}`)) continue;

    let score = 0;

    if (kind === "sponsors") {
      if (isDedicatedSponsorPage) score += 4;
      if (
        /(sponsor|exhibitor|partner|platinum|gold|silver|diamond|title|patron|pavilion|supporter|powered)/i.test(
          combinedSignal
        )
      ) {
        score += 6;
      }
      if (/(logo|brand|client|vendor|company|booth)/i.test(combinedSignal)) {
        score += 3;
      }
      if (/(speaker|headshot|portrait|avatar|photo-of)/i.test(urlLower)) {
        score -= 5;
      }
      if (/(banner|wall|grid|sponsors-all|partner-wall)/i.test(urlLower)) {
        score += 4;
      }
    } else {
      // speakers
      if (isDedicatedSpeakerPage) score += 4;
      if (
        /(speaker|keynote|panel|faculty|lineup|agenda|moderator|fireside|guest|vip|leadership|board|advisory)/i.test(
          combinedSignal
        )
      ) {
        score += 6;
      }
      if (
        /(card|poster|banner|promo|flyer|spotlight|announce|graphic|schedule|session|speaker-card|line-up)/i.test(
          combinedSignal
        )
      ) {
        score += 5;
      }
      if (/(sponsor|exhibitor|partner|logo-wall)/i.test(urlLower)) {
        score -= 5;
      }
    }

    if (widthNum >= 160 || heightNum >= 120) score += 2;
    if (alt.length >= 2 && alt.length <= 80) score += 1;

    if (score >= 4) {
      const existing = candidates.get(resolvedUrl);
      if (!existing || score > existing.score) {
        candidates.set(resolvedUrl, {
          imageUrl: resolvedUrl,
          pageUrl,
          alt: alt || title,
          contextHint,
          score,
        });
      }
    }
  }

  // Also scan inline style background-image: url(...) on speaker/sponsor cards
  const bgRegex = /background-image\s*:\s*url\(["']?([^"')]+)["']?\)/gi;
  while ((match = bgRegex.exec(cleanMarkup)) !== null) {
    const rawBg = (match[1] || "").trim();
    if (!rawBg || rawBg.startsWith("data:")) continue;
    let resolvedUrl = "";
    try {
      const u = new URL(rawBg, pageUrl);
      u.hash = "";
      resolvedUrl = u.href;
    } catch {
      continue;
    }
    if (!isSafePublicUrl(resolvedUrl)) continue;
    const urlLower = resolvedUrl.toLowerCase();
    if (
      /\.(ico|svg|mp4|webm|pdf|js|css)(\?|$)/i.test(urlLower) ||
      IMAGE_SKIP_PATTERN.test(urlLower)
    ) {
      continue;
    }
    const idx = match.index;
    const snippet = cleanMarkup
      .slice(Math.max(0, idx - 220), Math.min(cleanMarkup.length, idx + 220))
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const signal = `${urlLower} ${snippet}`.toLowerCase();
    const matchesKind =
      kind === "sponsors"
        ? isDedicatedSponsorPage || /(sponsor|exhibitor|partner|logo)/i.test(signal)
        : isDedicatedSpeakerPage ||
          /(speaker|keynote|agenda|lineup|card|poster|banner)/i.test(signal);
    if (matchesKind && !candidates.has(resolvedUrl)) {
      candidates.set(resolvedUrl, {
        imageUrl: resolvedUrl,
        pageUrl,
        alt: "",
        contextHint: snippet.slice(0, 200),
        score: 6,
      });
    }
  }

  return Array.from(candidates.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 18);
}

export async function downloadCandidateImages(
  candidates: CandidateImageAsset[],
  maxImages = 14
): Promise<DownloadedImagePart[]> {
  const chosen = candidates.slice(0, maxImages);
  const results = await Promise.all(
    chosen.map(async (item): Promise<DownloadedImagePart | null> => {
      if (!isSafePublicUrl(item.imageUrl)) return null;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5500);
        const resp = await fetch(item.imageUrl, {
          signal: controller.signal,
          redirect: "follow",
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            Accept: "image/webp,image/png,image/jpeg,image/gif,*/*;q=0.8",
            Referer: item.pageUrl,
          },
        });
        clearTimeout(timer);
        if (!resp.ok) return null;

        const rawCt = (resp.headers.get("content-type") || "")
          .split(";")[0]
          .trim()
          .toLowerCase();
        let mimeType = "";
        if (rawCt === "image/png") mimeType = "image/png";
        else if (rawCt === "image/jpeg" || rawCt === "image/jpg")
          mimeType = "image/jpeg";
        else if (rawCt === "image/webp") mimeType = "image/webp";
        else if (rawCt === "image/gif") mimeType = "image/gif";
        else {
          // Infer from extension if server returned octet-stream
          const uLow = item.imageUrl.toLowerCase();
          if (uLow.includes(".png")) mimeType = "image/png";
          else if (uLow.includes(".jpg") || uLow.includes(".jpeg"))
            mimeType = "image/jpeg";
          else if (uLow.includes(".webp")) mimeType = "image/webp";
          else return null;
        }

        const arrayBuf = await resp.arrayBuffer();
        const byteLength = arrayBuf.byteLength;
        // Skip tiny icons (<1.4KB) and oversized files (>2.4MB)
        if (byteLength < 1400 || byteLength > 2_400_000) return null;

        const base64 = Buffer.from(arrayBuf).toString("base64");
        return {
          imageUrl: item.imageUrl,
          pageUrl: item.pageUrl,
          alt: item.alt,
          contextHint: item.contextHint,
          mimeType,
          base64,
        };
      } catch {
        return null;
      }
    })
  );

  return results.filter((x): x is DownloadedImagePart => x !== null);
}

async function callGeminiVisionJson(
  ai: GoogleGenAI,
  prompt: string,
  images: DownloadedImagePart[],
  timeoutMs = 28000
): Promise<string | undefined> {
  if (images.length === 0) return undefined;

  const parts: Array<
    | { inlineData: { mimeType: string; data: string } }
    | { text: string }
  > = [];

  images.forEach((img, idx) => {
    parts.push({
      text: `[Image #${idx + 1}] Source Page: ${img.pageUrl} | Alt: "${img.alt || "none"}" | Nearby Section Text: "${img.contextHint.slice(0, 140)}"`,
    });
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.base64,
      },
    });
  });
  parts.push({ text: prompt });

  const models = [PRIMARY_VISION_MODEL, FALLBACK_VISION_MODEL];
  let lastErr: unknown = null;

  for (const modelName of models) {
    try {
      const resp = await withTimeout(
        ai.models.generateContent({
          model: modelName,
          contents: { parts },
          config:
            modelName === PRIMARY_VISION_MODEL
              ? {
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                  responseMimeType: "application/json",
                }
              : {
                  responseMimeType: "application/json",
                },
        }),
        timeoutMs
      );
      return resp.text;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("Gemini Vision extraction failed.");
}

export async function extractSponsorsFromImages(
  ai: GoogleGenAI,
  eventName: string,
  eventWebsite: string,
  candidates: CandidateImageAsset[],
  existingLowerSet: Set<string>
): Promise<{
  items: VisionExtractedSponsor[];
  imagesAnalyzed: number;
}> {
  if (candidates.length === 0) return { items: [], imagesAnalyzed: 0 };

  const downloaded = await downloadCandidateImages(candidates, 16);
  if (downloaded.length === 0) return { items: [], imagesAnalyzed: 0 };

  const collected: VisionExtractedSponsor[] = [];
  const batchSize = 8;

  for (let i = 0; i < downloaded.length; i += batchSize) {
    const batch = downloaded.slice(i, i + batchSize);
    const excludeStr = Array.from(existingLowerSet).slice(0, 120).join(", ");
    const prompt = `You are a STRICT Visual OCR & Sponsor Logo Reader for the technology event "${eventName}" (${eventWebsite}).
Carefully inspect EVERY attached image above (including individual sponsor/exhibitor logos AND multi-logo sponsor walls/banners/grids).

STRICT ZERO-HALLUCINATION RULES:
1. Extract ONLY real company / brand names that are VISIBLY DEPICTED as a logo or printed text inside the attached images above.
2. NEVER invent, assume, or add tech companies that are NOT visibly shown in the attached images!
3. Do NOT extract the event's own logo ("${eventName}") or generic UI badges, social media icons, or registration buttons.
4. For each visibly confirmed sponsor/exhibitor brand:
   - "companyName": exact brand/company name shown on the logo or image text.
   - "companyWebsite": the company's real official corporate domain (https://...) ONLY if you are certain of its real website; otherwise use "${eventWebsite}".
   - "role": sponsorship tier visibly written in the image or its nearby section text (e.g. "Title Sponsor", "Platinum Sponsor", "Gold Sponsor", "Silver Sponsor", "Exhibitor", "Sponsor & Exhibitor", "Partner").
   - "imageIndex": 1-based index of the image where you saw the brand.
5. Exclude companies already captured: ${excludeStr || "None"}.
6. If the attached images contain NO recognizable sponsor/exhibitor logos or brand names, return {"sponsors":[]}.

Return ONLY valid JSON:
{"sponsors":[{"companyName":"...","companyWebsite":"https://...","role":"...","imageIndex":1}]}`;

    try {
      const raw = await callGeminiVisionJson(ai, prompt, batch, 28000);
      const parsed = parseJsonSafe<{
        sponsors?: Array<{
          companyName?: string;
          companyWebsite?: string;
          role?: string;
          imageIndex?: number;
        }>;
      }>(raw, { sponsors: [] });

      for (const s of parsed.sponsors || []) {
        const companyName = String(s.companyName || "").trim();
        if (!companyName || companyName.length < 2) continue;
        const lower = companyName.toLowerCase();
        if (existingLowerSet.has(lower)) continue;
        if (lower === eventName.toLowerCase()) continue;
        if (
          /\b(register|download|brochure|contact us|read more|home|about|sponsor now|become a sponsor)\b/i.test(
            lower
          )
        ) {
          continue;
        }

        const idx =
          typeof s.imageIndex === "number" &&
          s.imageIndex >= 1 &&
          s.imageIndex <= batch.length
            ? s.imageIndex - 1
            : 0;
        const matchedImg = batch[idx] || batch[0];
        const rawWeb = normalizeUrl(String(s.companyWebsite || ""));
        const companyWebsite = isSafePublicUrl(rawWeb) ? rawWeb : eventWebsite;

        existingLowerSet.add(lower);
        collected.push({
          companyName,
          companyWebsite,
          role: String(s.role || "Sponsor & Exhibitor").trim(),
          source: "Official Page Visual OCR (Image)",
          sourceUrl: matchedImg.pageUrl || eventWebsite,
          verificationMethod: "Official Event Page Crawl",
        });
      }
    } catch {
      // Continue remaining batches if one batch times out
    }
  }

  return { items: collected, imagesAnalyzed: downloaded.length };
}

export async function extractSpeakersFromImages(
  ai: GoogleGenAI,
  eventName: string,
  eventWebsite: string,
  candidates: CandidateImageAsset[],
  existingLowerSet: Set<string>
): Promise<{
  items: VisionExtractedSpeaker[];
  imagesAnalyzed: number;
}> {
  if (candidates.length === 0) return { items: [], imagesAnalyzed: 0 };

  const downloaded = await downloadCandidateImages(candidates, 16);
  if (downloaded.length === 0) return { items: [], imagesAnalyzed: 0 };

  const collected: VisionExtractedSpeaker[] = [];
  const batchSize = 8;

  for (let i = 0; i < downloaded.length; i += batchSize) {
    const batch = downloaded.slice(i, i + batchSize);
    const excludeStr = Array.from(existingLowerSet).slice(0, 120).join(", ");
    const prompt = `You are a STRICT Visual OCR Reader for conference speaker graphics at "${eventName}" (${eventWebsite}).
Inspect EVERY attached image above (speaker cards, speaker announcement posters, agenda banners, keynote graphics, or speaker wall images).

CRITICAL ANTI-HALLUCINATION RULES (MUST FOLLOW 100%):
1. ONLY extract a speaker if their FULL HUMAN NAME is VISIBLY PRINTED AS READABLE TEXT inside the image itself (e.g., on a speaker card graphic, poster, banner, or agenda image)!
2. If an image is ONLY a plain headshot/portrait photograph with NO name printed on the image, DO NOT guess who the person is and DO NOT extract them!
3. Read verbatim from the image:
   - "speakerName": exact full human name visibly printed on the image.
   - "jobTitle": exact job title/designation printed on the image (or "Confirmed Speaker" if only name & company are printed).
   - "company": exact company/organization name or logo visibly printed on the speaker card image.
   - "companyWebsite": real official domain (https://...) of the speaker's company if certain, else "${eventWebsite}".
   - "speakerRole": e.g. "Keynote Speaker", "Panelist", "Moderator", "Fireside Chat", or "Speaker".
   - "sessionTopic": exact talk/panel topic printed on the image if shown, else "Confirmed Speaker — ${eventName}".
   - "imageIndex": 1-based index of the image where you visibly read the text.
4. Exclude already captured speakers: ${excludeStr || "None"}.
5. NEVER invent placeholder names, generic names, or companies not visibly printed on the image. If NO speaker names are visibly printed inside the images, return {"speakers":[]}.

Return ONLY valid JSON:
{"speakers":[{"speakerName":"...","jobTitle":"...","company":"...","companyWebsite":"https://...","speakerRole":"...","sessionTopic":"...","imageIndex":1}]}`;

    try {
      const raw = await callGeminiVisionJson(ai, prompt, batch, 28000);
      const parsed = parseJsonSafe<{
        speakers?: Array<{
          speakerName?: string;
          jobTitle?: string;
          company?: string;
          companyWebsite?: string;
          speakerRole?: string;
          sessionTopic?: string;
          imageIndex?: number;
        }>;
      }>(raw, { speakers: [] });

      for (const spk of parsed.speakers || []) {
        const speakerName = String(spk.speakerName || "").trim();
        const company = String(spk.company || "").trim();
        if (!speakerName || speakerName.length < 3 || !company) continue;
        if (
          /\b(john doe|jane doe|tbd|speaker \d+|placeholder|example|unknown|n\/a|view profile|read more|coming soon|to be announced)\b/i.test(
            speakerName
          )
        ) {
          continue;
        }
        // Must have at least 2 words (first + last name) unless it has a title like Dr./Prof.
        if (speakerName.split(/\s+/).length < 2) continue;

        const lower = speakerName.toLowerCase();
        if (existingLowerSet.has(lower)) continue;

        const idx =
          typeof spk.imageIndex === "number" &&
          spk.imageIndex >= 1 &&
          spk.imageIndex <= batch.length
            ? spk.imageIndex - 1
            : 0;
        const matchedImg = batch[idx] || batch[0];
        const rawWeb = normalizeUrl(String(spk.companyWebsite || ""));
        const companyWebsite = isSafePublicUrl(rawWeb) ? rawWeb : eventWebsite;

        existingLowerSet.add(lower);
        collected.push({
          speakerName,
          jobTitle: String(spk.jobTitle || "Confirmed Speaker").trim(),
          company,
          companyWebsite,
          linkedinOrProfileUrl: matchedImg.pageUrl || eventWebsite,
          sessionTopic: String(
            spk.sessionTopic || `Confirmed Speaker — ${eventName}`
          ).trim(),
          speakerRole: String(spk.speakerRole || "Speaker").trim(),
          source: "Official Page Visual OCR (Image)",
          sourceUrl: matchedImg.pageUrl || eventWebsite,
          verificationMethod: "Official Event Page Crawl",
        });
      }
    } catch {
      // Continue remaining batches
    }
  }

  return { items: collected, imagesAnalyzed: downloaded.length };
}

function mapDetectedCountry(
  raw: string,
  override?: string
): TargetCountry {
  if (override && TARGET_COUNTRIES.includes(override as TargetCountry)) {
    return override as TargetCountry;
  }
  const clean = (raw || "").trim().toLowerCase();
  const exact = TARGET_COUNTRIES.find((c) => c.toLowerCase() === clean);
  if (exact) return exact;
  if (/(india|bengaluru|bangalore|mumbai|delhi|hyderabad|chennai|pune|goa|noida|gurugram|kolkata)/i.test(clean))
    return "India";
  if (/(singapore|marina bay|suntec|expo singapore)/i.test(clean))
    return "Singapore";
  if (/(indonesia|jakarta|bali|surabaya)/i.test(clean)) return "Indonesia";
  if (/(malaysia|kuala lumpur|penang|selangor|putrajaya)/i.test(clean))
    return "Malaysia";
  if (/(philippines|manila|makati|cebu|bgc|pasay)/i.test(clean))
    return "Philippines";
  if (/(vietnam|hanoi|ho chi minh|saigon|da nang)/i.test(clean))
    return "Vietnam";
  if (/(saudi|riyadh|jeddah|ksa|dammam|neom)/i.test(clean))
    return "Saudi Arabia";
  if (/(uae|united arab emirates|dubai|abu dhabi|sharjah|dwtc)/i.test(clean))
    return "UAE";
  return "India";
}

function mapDetectedCategory(
  raw: string,
  override?: string
): EventCategory {
  if (override && EVENT_CATEGORIES.includes(override as EventCategory)) {
    return override as EventCategory;
  }
  const clean = (raw || "").trim().toLowerCase();
  const exact = EVENT_CATEGORIES.find((c) => c.toLowerCase() === clean);
  if (exact) return exact;
  if (/cyber|sec|ciso|infosec|hack|defence|defense/.test(clean))
    return "Cybersecurity";
  if (/data cent|cloud|infra|devops|kubernetes|colocation/.test(clean))
    return "Data Centre & Cloud";
  if (/\bai\b|artificial|machine learning|analytics|big data|genai|llm/.test(clean))
    return "Enterprise AI & Data";
  if (/martech|adtech|cx|customer|marketing|ecommerce|commerce|retail/.test(clean))
    return "Customer Experience & MarTech";
  if (/fintech|bank|payment|bfsi|finance|insurtech|wealth/.test(clean))
    return "FinTech & Digital Economy";
  if (/telecom|5g|connectivity|network|mobile|carrier|subsea|satellite/.test(clean))
    return "Telecom & Digital Infrastructure";
  return "Enterprise Technology";
}

function mapDetectedFormat(raw: string): EventTypeFormat {
  const clean = (raw || "").trim().toLowerCase();
  if (clean.includes("summit")) return "Summit";
  if (clean.includes("expo") || clean.includes("exhibition")) return "Expo";
  if (clean.includes("convention")) return "Convention";
  if (clean.includes("forum")) return "Forum";
  if (clean.includes("festival") || clean.includes("fest")) return "Festival";
  return "Conference";
}

const LEAF_SECTION_SEGMENTS = new Set([
  "sponsors",
  "sponsor",
  "exhibitors",
  "exhibitor",
  "exhibitor-list",
  "sponsor-list",
  "partners",
  "partner",
  "speakers",
  "speaker",
  "agenda",
  "schedule",
  "briefings",
  "keynotes",
  "lineup",
  "program",
  "programme",
  "directory",
  "about",
  "register",
  "passes",
  "tickets",
  "index.html",
  "index.php",
  "sponsors.html",
  "exhibitors.html",
  "partners.html",
  "speakers.html",
  "briefings.html",
  "agenda.html",
]);

export function deriveEditionBaseUrl(rawUrl: string): {
  canonicalUrl: string;
  editionPathPrefix: string;
} {
  try {
    const u = new URL(rawUrl);
    const segments = u.pathname
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean);

    // Strip trailing leaf section segments like /sponsors, /speakers.html, /exhibitors
    while (segments.length > 0) {
      const lastLower = segments[segments.length - 1].toLowerCase();
      if (
        LEAF_SECTION_SEGMENTS.has(lastLower) ||
        /\.(html?|php|aspx?)$/i.test(lastLower)
      ) {
        segments.pop();
      } else {
        break;
      }
    }

    if (segments.length > 0) {
      const editionPathPrefix = `/${segments.join("/")}/`;
      return {
        canonicalUrl: `${u.origin}${editionPathPrefix}`,
        editionPathPrefix: editionPathPrefix.toLowerCase(),
      };
    }

    return {
      canonicalUrl: u.origin,
      editionPathPrefix: "/",
    };
  } catch {
    return { canonicalUrl: rawUrl, editionPathPrefix: "/" };
  }
}

export function discoverSubpageLinksFromHtml(
  html: string,
  pageUrl: string
): { sponsorsUrl?: string; speakersUrl?: string } {
  let baseHost = "";
  const { editionPathPrefix } = deriveEditionBaseUrl(pageUrl);
  try {
    baseHost = new URL(pageUrl).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return {};
  }

  let bestSponsorUrl = "";
  let bestSponsorScore = 0;
  let bestSpeakerUrl = "";
  let bestSpeakerScore = 0;

  const hrefRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRegex.exec(html)) !== null) {
    const rawHref = (match[1] || "").trim();
    const label = (match[2] || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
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
      const resolved = new URL(rawHref, pageUrl);
      resolved.hash = "";
      const h = resolved.hostname.replace(/^www\./, "").toLowerCase();
      if (h !== baseHost && !h.endsWith(`.${baseHost}`)) continue;
      // Strict multi-event host scoping: if pasted URL is under /india-26/, never follow links to /asia-26/ or /us-26/!
      if (
        editionPathPrefix !== "/" &&
        !resolved.pathname.toLowerCase().startsWith(editionPathPrefix)
      ) {
        continue;
      }
      const fullLower = `${resolved.href.toLowerCase()} ${label}`;

      if (
        /(sponsor|exhibitor|partner|directory)/i.test(fullLower) &&
        !/(enquir|apply|become|brochure|package|why-exhibit|why-sponsor|book-a-stand|media-partner)/i.test(
          fullLower
        )
      ) {
        let sc = 1;
        if (/(sponsor|exhibitor)/i.test(resolved.pathname.toLowerCase())) sc += 4;
        if (/(sponsor|exhibitor)/i.test(label)) sc += 3;
        if (/list|directory|2025|2026|2027/i.test(fullLower)) sc += 2;
        if (sc > bestSponsorScore) {
          bestSponsorScore = sc;
          bestSponsorUrl = resolved.href;
        }
      }

      if (
        /(speaker|keynote|faculty|lineup|agenda)/i.test(fullLower) &&
        !/(apply|interest|enquir|form|nominat|call-for|become|why-speak|register|ticket)/i.test(
          fullLower
        )
      ) {
        let sc = 1;
        if (/(speaker|keynote|lineup)/i.test(resolved.pathname.toLowerCase()))
          sc += 5;
        if (/(speaker|keynote)/i.test(label)) sc += 3;
        if (/agenda|program/i.test(resolved.pathname.toLowerCase())) sc += 2;
        if (sc > bestSpeakerScore) {
          bestSpeakerScore = sc;
          bestSpeakerUrl = resolved.href;
        }
      }
    } catch {
      // ignore invalid href
    }
  }

  return {
    sponsorsUrl: bestSponsorUrl || undefined,
    speakersUrl: bestSpeakerUrl || undefined,
  };
}

export async function extractEventProfileFromHtml(
  ai: GoogleGenAI,
  inputUrl: string,
  homepageHtml: string,
  homepageFinalUrl: string,
  options?: {
    countryOverride?: string;
    categoryOverride?: string;
    explicitSponsorsUrl?: string;
    explicitSpeakersUrl?: string;
  }
): Promise<ExtractedEventProfile> {
  const titleMatch = homepageHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitleMatch = homepageHtml.match(
    /<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i
  );
  const metaDescMatch = homepageHtml.match(
    /<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i
  );
  const ogSiteMatch = homepageHtml.match(
    /<meta[^>]*property=["']og:site_name["'][^>]*content=["']([^"']+)["']/i
  );

  // Extract any JSON-LD Event blocks
  const jsonLdSnippets: string[] = [];
  const ldRegex =
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldMatch: RegExpExecArray | null;
  while ((ldMatch = ldRegex.exec(homepageHtml)) !== null) {
    const raw = (ldMatch[1] || "").trim();
    if (raw.length > 10 && raw.length < 6000) {
      jsonLdSnippets.push(raw);
    }
  }

  const visibleText = homepageHtml
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 14000);

  const discovered = discoverSubpageLinksFromHtml(
    homepageHtml,
    homepageFinalUrl || inputUrl
  );

  let fallbackName = (ogTitleMatch?.[1] || titleMatch?.[1] || "")
    .replace(/\s*[|\-–—]\s*.*$/, "")
    .trim();
  const { canonicalUrl: canonicalWebsite } = deriveEditionBaseUrl(
    homepageFinalUrl || inputUrl
  );
  try {
    const u = new URL(canonicalWebsite);
    if (!fallbackName) {
      fallbackName = u.hostname
        .replace(/^www\./, "")
        .split(".")[0]
        .replace(/[-_]/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase());
    }
  } catch {
    // keep input
  }

  const prompt = `You are a STRICT Official Event Metadata Extractor.
Read ONLY the live crawled website metadata and visible page text below to extract the verified details of this real-world technology event.

URL: ${homepageFinalUrl || inputUrl}
HTML Title: ${titleMatch?.[1] || ""}
OG Title: ${ogTitleMatch?.[1] || ""}
OG Site Name: ${ogSiteMatch?.[1] || ""}
Meta Description: ${metaDescMatch?.[1] || ""}
JSON-LD Blocks: ${jsonLdSnippets.slice(0, 2).join("\n").slice(0, 3000)}

VISIBLE PAGE TEXT:
${visibleText}

RULES:
1. Extract ONLY factual details actually printed on the website above. NEVER fabricate dates, venues, or organizers.
2. "name": clean official event name (without marketing slogans like "Register Now").
3. "country": exact country where the event takes place (prefer one of: ${TARGET_COUNTRIES.join(", ")} if applicable).
4. "city": exact venue city printed on the page (e.g. Bengaluru, Mumbai, Singapore, Dubai, Riyadh, Jakarta, Kuala Lumpur, Manila, Ho Chi Minh City).
5. "dates": exact event dates printed on the page (e.g. "18–20 Nov 2026" or "May 2026"). If not printed, return "2026 / 2027".
6. "organizer": organizing company or association stated on the page/footer.
7. "category": choose the single best fit from: ${EVENT_CATEGORIES.join(" | ")}.
8. "format": one of Conference | Summit | Expo | Convention | Forum | Festival.
9. "brandFit": "GTN & CTE" (both enterprise tech & executive exchange), "GTN", or "CTE".
10. "estimatedScale": concise scale string if printed on page (e.g. "5,000+ Attendees · 200+ Speakers"), else "Enterprise Tech Event".

Return ONLY valid JSON:
{"name":"...","country":"...","city":"...","dates":"...","organizer":"...","category":"...","format":"...","brandFit":"GTN & CTE","estimatedScale":"..."}`;

  let parsed: Record<string, string> = {};
  try {
    const resp = await withTimeout(
      ai.models.generateContent({
        model: PRIMARY_VISION_MODEL,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
        },
      }),
      20000
    );
    parsed = parseJsonSafe<Record<string, string>>(resp.text, {});
  } catch {
    try {
      const resp = await withTimeout(
        ai.models.generateContent({
          model: FALLBACK_VISION_MODEL,
          contents: prompt,
          config: { responseMimeType: "application/json" },
        }),
        20000
      );
      parsed = parseJsonSafe<Record<string, string>>(resp.text, {});
    } catch {
      parsed = {};
    }
  }

  const country = mapDetectedCountry(
    `${parsed.country || ""} ${parsed.city || ""} ${visibleText.slice(0, 1500)}`,
    options?.countryOverride
  );
  const category = mapDetectedCategory(
    `${parsed.category || ""} ${parsed.name || ""} ${titleMatch?.[1] || ""}`,
    options?.categoryOverride
  );

  // If the pasted link itself was a /speakers or /sponsors page, preserve it!
  const pastedLower = inputUrl.toLowerCase();
  const pastedIsSpeakers = /(speaker|keynote|faculty|lineup|agenda)/i.test(
    pastedLower
  );
  const pastedIsSponsors = /(sponsor|exhibitor|partner|directory)/i.test(
    pastedLower
  );

  return {
    name: (parsed.name || fallbackName || "Official Tech Event").trim(),
    country,
    city: (parsed.city || country).trim(),
    dates: (parsed.dates || "2026 / 2027").trim(),
    organizer: (parsed.organizer || "Official Organizer").trim(),
    category,
    format: mapDetectedFormat(parsed.format || parsed.name || "Conference"),
    brandFit:
      parsed.brandFit === "GTN" || parsed.brandFit === "CTE"
        ? parsed.brandFit
        : "GTN & CTE",
    estimatedScale: (parsed.estimatedScale || "Enterprise Tech Event").trim(),
    website: canonicalWebsite,
    discoveredSponsorsUrl:
      options?.explicitSponsorsUrl ||
      (pastedIsSponsors ? inputUrl : undefined) ||
      discovered.sponsorsUrl,
    discoveredSpeakersUrl:
      options?.explicitSpeakersUrl ||
      (pastedIsSpeakers ? inputUrl : undefined) ||
      discovered.speakersUrl,
  };
}
