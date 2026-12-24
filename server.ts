import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import {
  createEventsIntelRouter,
  startSundayRefreshScheduler,
} from "./server/eventsIntelRouter.ts";
import { createNewsProspectsRouter } from "./server/newsProspectsRouter.ts";
import { createAllSolutionProvidersRouter } from "./server/allSolutionProvidersRouter.ts";
import { mergeSourcesIntoMasterDb } from "./server/allSolutionProvidersStore.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: "25mb" }));
app.use("/api/events-intel", createEventsIntelRouter());
app.use("/api/news-prospects", createNewsProspectsRouter());
app.use("/api/solution-providers", createAllSolutionProvidersRouter());

const PRIMARY_MODEL = "gemini-4-hydrogen";
const FALLBACK_MODEL = "gemini-3.1-flash-lite";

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

async function generateStructuredJson(
  prompt: string,
  responseSchema: Record<string, unknown>
): Promise<string | undefined> {
  const ai = getAiClient();
  const attempts = [
    {
      model: PRIMARY_MODEL,
      timeoutMs: 22000,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: "application/json",
        responseSchema,
      },
    },
    {
      model: FALLBACK_MODEL,
      timeoutMs: 22000,
      config: {
        responseMimeType: "application/json",
        responseSchema,
      },
    },
  ];

  let lastError: unknown;
  for (const attempt of attempts) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: attempt.model,
          contents: prompt,
          config: attempt.config,
        }),
        attempt.timeoutMs
      );
      return response.text;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      // Do not fail over on auth errors
      if (
        msg.includes("403") ||
        msg.includes("API_KEY_INVALID") ||
        msg.includes("PERMISSION_DENIED")
      ) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw lastError;
}

async function generateGroundedJson(
  prompt: string
): Promise<{ text: string | undefined; groundingUrls: string[] }> {
  const ai = getAiClient();
  const attempts = [
    {
      model: PRIMARY_MODEL,
      timeoutMs: 30000,
      config: {
        tools: [{ googleSearch: {} }],
      },
    },
    {
      model: FALLBACK_MODEL,
      timeoutMs: 25000,
      config: {
        tools: [{ googleSearch: {} }],
      },
    },
  ];

  let lastError: unknown;
  for (const attempt of attempts) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: attempt.model,
          contents: prompt,
          config: attempt.config,
        }),
        attempt.timeoutMs
      );
      const chunks =
        response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const groundingUrls = chunks
        .map((c) => c.web?.uri)
        .filter((u): u is string => Boolean(u && /^https?:\/\//i.test(u)));
      return { text: response.text, groundingUrls };
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes("403") ||
        msg.includes("API_KEY_INVALID") ||
        msg.includes("PERMISSION_DENIED")
      ) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw lastError;
}

function formatApiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg.includes("403") ||
    msg.includes("PERMISSION_DENIED") ||
    msg.includes("API_KEY_INVALID")
  ) {
    return {
      status: 400,
      message:
        "Gemini API key error. Please verify your API key in Settings > Secrets.",
    };
  }
  if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
    return {
      status: 429,
      message:
        "API rate limit reached. Please wait a few seconds and retry, or select a billing-enabled key in Settings > Secrets.",
    };
  }
  if (msg.includes("503") || msg.includes("UNAVAILABLE")) {
    return {
      status: 503,
      message:
        "Gemini service is experiencing a brief traffic spike. Please retry in a few seconds.",
    };
  }
  return { status: 500, message: msg || "Failed to process AI request." };
}

function safeParseJson<T>(text: string | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text.trim()) as T;
  } catch {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, model: PRIMARY_MODEL, fallbackModel: FALLBACK_MODEL });
});

// 1. Front 1: Net-New Sponsor Prospect Discovery
app.post("/api/ai/discover-sponsors", async (req, res) => {
  try {
    const {
      vertical = "Cybersecurity & Cloud",
      region = "APAC & MEA",
      eventFormat = "Round Table",
      count = 5,
      focusNotes = "",
    } = req.body ?? {};

    const prompt = `You are the Front 1 Sponsor Intelligence Analyst for Global Tech Nexus (GTN) and CxO Tech Exchange (CTE).
Use live Google Search to verify ${count} REAL, publicly operating enterprise B2B technology vendor companies in "${vertical}" that actively sell to enterprise accounts in "${region}" and are high-fit sponsor prospects for a "${eventFormat}".
${focusNotes ? `Additional targeting notes: ${focusNotes}` : ""}

Brand Distinction:
- CTE runs strictly intimate executive formats (Round Tables, Masterclasses, Webinars, Executive Dinners, Digital Boardrooms, 1-on-1 meetings) with NO exhibition booths.
- GTN runs Flagship Conferences, Summits, Regional Tours, Awards, and Turnkey Curation featuring Exhibitor Booths, Sponsor Booths, Keynotes, and Panels.

STRICT REAL-WORLD ACCURACY GUARDRAIL:
- ZERO invented or fake companies, ZERO fabricated personal names.
- Every company MUST be verified via live Google Search.
- For "decisionMaker", ONLY provide a real publicly verified executive name if confirmed in live search results; otherwise strictly use the target functional role title (e.g. "VP Field Marketing APAC Desk") — NEVER guess or fabricate a person's name.
- Provide the real corporate email domain pattern and a concrete 1-sentence factual buying signal.

Return ONLY valid JSON in this exact structure:
{"prospects":[{"company":"...","vertical":"...","region":"...","decisionMaker":"...","role":"...","emailPattern":"...","buyingSignal":"...","recommendedBrand":"GTN or CTE","recommendedFormat":"...","fitTier":"High Fit or Medium Fit","sourceUrl":"https://..."}]}`;

    const { text, groundingUrls } = await generateGroundedJson(prompt);
    const parsed = safeParseJson<{ prospects: Array<Record<string, unknown>> }>(
      text,
      { prospects: [] }
    );
    const verified = (parsed.prospects || []).map((p, idx) => ({
      ...p,
      sourceUrl:
        (typeof p.sourceUrl === "string" && /^https?:\/\//i.test(p.sourceUrl)
          ? p.sourceUrl
          : groundingUrls[idx] || groundingUrls[0]) || "",
    }));
    res.json({ prospects: verified, groundingUrls });
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// 2. Step 2: Customized Pitch Deck Generator
app.post("/api/ai/generate-pitch", async (req, res) => {
  try {
    const {
      sponsorName,
      vertical,
      region,
      brand = "CTE",
      eventFormat = "Round Table",
      targetPersonas = "CIO, CISO, CTO, VP IT",
      commercialNotes = "",
    } = req.body ?? {};

    const prompt = `You are the Proposal & Pitch Architect for Global Tech Nexus (GTN) and CxO Tech Exchange (CTE).
Create a crisp, executive 6-slide sponsorship pitch deck for "${sponsorName || "Prospective Enterprise Vendor"}" (${vertical || "Enterprise Tech"}) targeting ${region || "APAC & MEA"}.

Brand Context:
- Selected Brand: ${brand}
- Event Format: ${eventFormat}
- Target Executive Audience: ${targetPersonas}
${
  brand === "CTE"
    ? "- Commercial Model: CxO Tech Exchange (CTE) has NO exhibition booths. It deploys intimate, invite-only direct formats (Round Tables, Masterclasses, Webinars, Dinners, Digital Boardrooms, 1-on-1 meetings) on an outcome-guaranteed model: 200+ MQLs/year (70+ every 4 months), 60+ curated 1-on-1 SQLs, 3 milestone-linked installments."
    : "- Commercial Model: Global Tech Nexus (GTN) Flagship Conference & Summit sponsorships featuring Exhibitor Booths, Sponsor Booths, Keynote/Panel placements, Awards, or Turnkey Conference Program Development & Speaker Acquisition (Black Hat India / Informa Markets blueprint)."
}
${commercialNotes ? `- Client Requirements: ${commercialNotes}` : ""}

Keep slide copy concise, commercial, and high-trust (3–4 short bullets per slide).`;

    const text = await generateStructuredJson(prompt, {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        slides: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              heading: { type: Type.STRING },
              bullets: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              commercialNote: { type: Type.STRING },
            },
            required: ["heading", "bullets"],
          },
        },
      },
      required: ["title", "slides"],
    });

    res.json(safeParseJson(text, { title: "", slides: [] }));
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// 3. Front 2: Net-New TAL Executive Discovery
app.post("/api/ai/discover-tal", async (req, res) => {
  try {
    const {
      accounts = [],
      personas = ["CIO", "CISO", "CTO", "VP Engineering"],
      region = "India & Middle East",
      eventTopic = "Enterprise AI & Cyber Resilience",
    } = req.body ?? {};

    const accountList = Array.isArray(accounts)
      ? accounts.join(", ")
      : String(accounts);
    const personaList = Array.isArray(personas)
      ? personas.join(", ")
      : String(personas);

    const prompt = `You are the Front 2 TAL Research Specialist for CxO Tech Exchange (CTE) & Global Tech Nexus (GTN).
Use live Google Search to verify up to 6 REAL executive buyer target records mapped directly to these Target Accounts:
Target Accounts: ${accountList || "HDFC Bank, Infosys, Reliance Jio, Emirates NBD, STC, DBS Bank"}
Target Personas: ${personaList}
Region: ${region}
Vendor-Neutral Peer Exchange Theme: ${eventTopic}

STRICT REAL-WORLD ACCURACY GUARDRAIL:
- ZERO made-up names or guessed titles.
- ONLY include a person's name if you have directly verified in live Google Search that they CURRENTLY hold that exact executive title at that exact company, AND include the live verification sourceUrl.
- If a specific person cannot be verified via live Google Search for a target account, DO NOT invent a name — instead set "name" to the executive office target (e.g. "CISO Office — Enterprise Security") and leave no fabricated personal details.
- Provide the real corporate email domain pattern and a sharp 1-sentence VENDOR-NEUTRAL peer discussion hook.

Return ONLY valid JSON in this exact structure:
{"executives":[{"name":"...","title":"...","company":"...","region":"...","emailPattern":"...","topicHook":"...","sourceUrl":"https://..."}]}`;

    const { text, groundingUrls } = await generateGroundedJson(prompt);
    const parsed = safeParseJson<{
      executives: Array<Record<string, unknown>>;
    }>(text, { executives: [] });
    const verified = (parsed.executives || []).map((ex, idx) => ({
      ...ex,
      sourceUrl:
        (typeof ex.sourceUrl === "string" && /^https?:\/\//i.test(ex.sourceUrl)
          ? ex.sourceUrl
          : groundingUrls[idx] || groundingUrls[0]) || "",
    }));
    res.json({ executives: verified, groundingUrls });
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// 4. Outreach Sequence Drafting (Strict Front 1 vs Front 2 Separation)
app.post("/api/ai/generate-outreach", async (req, res) => {
  try {
    const {
      front = "Front 2",
      recipientName,
      recipientRole,
      company,
      eventFormat,
      topicOrSignal,
      brand = "CTE",
    } = req.body ?? {};

    const isFront1 = front === "Front 1";

    const prompt = isFront1
      ? `Write a concise, high-trust 3-touch B2B sponsorship outreach sequence (Email 1, LinkedIn Note, Follow-Up Email) from ${brand} to ${recipientName || "Marketing Leader"} (${recipientRole || "Field Marketing / ABM Lead"}) at ${company}.
Event format opportunity: ${eventFormat || "Executive Round Table"}.
Buying signal: ${topicOrSignal || "APAC/MEA enterprise growth"}.
${
  brand === "CTE"
    ? "Highlight intimate executive access (NO exhibition booths) and outcome-guaranteed pipeline (70+ MQLs / 20+ 1-on-1s per 4-month milestone)."
    : "Highlight GTN flagship conference authority, Exhibitor & Sponsor Booths, Keynote placements, or Turnkey Conference Curation."
}`
      : `Write a concise, strictly VENDOR-NEUTRAL 3-touch executive peer invitation sequence (Invite Email, LinkedIn Peer Note, Concierge Reminder) from ${brand} to ${recipientName || "Executive"} (${recipientRole || "CIO/CISO"}) at ${company}.
Event format: ${eventFormat || "Invite-Only Executive Round Table"}.
Peer discussion hook: ${topicOrSignal || "Enterprise resilience & AI governance"}.
CRITICAL RULE: Zero vendor names, zero sales pitch, Chatham House Rule peer-only tone.`;

    const text = await generateStructuredJson(prompt, {
      type: Type.OBJECT,
      properties: {
        touch1Subject: { type: Type.STRING },
        touch1Body: { type: Type.STRING },
        linkedinNote: { type: Type.STRING },
        followUpSubject: { type: Type.STRING },
        followUpBody: { type: Type.STRING },
      },
      required: [
        "touch1Subject",
        "touch1Body",
        "linkedinNote",
        "followUpSubject",
        "followUpBody",
      ],
    });

    res.json(safeParseJson(text, {}));
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// 5. Step 4: Event Logistics & Matchmaking Generator
app.post("/api/ai/generate-logistics", async (req, res) => {
  try {
    const { eventFormat, city, sponsorName, targetCount = 20 } = req.body ?? {};

    const prompt = `Create an actionable 8-item end-to-end logistics checklist for a ${eventFormat || "Round Table"} in ${city || "Bengaluru"} for sponsor ${sponsorName || "Enterprise Client"} hosting ${targetCount} C-suite executives.
Include exactly 2 items in each of these four phases: "Pre-Event", "Vendor-Neutral Guardrail", "On-Site / Live", and "1-on-1 Matchmaking". Keep each task short and operational.`;

    const text = await generateStructuredJson(prompt, {
      type: Type.OBJECT,
      properties: {
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              phase: { type: Type.STRING },
              task: { type: Type.STRING },
              owner: { type: Type.STRING },
              dueOffset: { type: Type.STRING },
            },
            required: ["phase", "task", "owner", "dueOffset"],
          },
        },
      },
      required: ["items"],
    });

    res.json(safeParseJson(text, { items: [] }));
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// 6. Step 5: Post-Event ROI Analysis Generator
app.post("/api/ai/analyze-post-event", async (req, res) => {
  try {
    const {
      projectName,
      sponsorName,
      eventFormat,
      city,
      metrics,
      qualitativeNotes = "",
    } = req.body ?? {};

    const prompt = `Analyze post-event commercial and community performance for GTN & CTE.
Project: ${projectName}
Sponsor: ${sponsorName}
Format: ${eventFormat} · City: ${city}
Funnel Metrics: ${JSON.stringify(metrics)}
Host / Attendee Notes: ${qualitativeNotes || "Strong C-level engagement on AI governance and zero-trust implementation."}

Produce a concise executive summary, a milestone installment verification verdict, 3 concrete performance insights, 3 operational optimizations for next cycle, and 2 renewal/upsell angles for Front 1.`;

    const text = await generateStructuredJson(prompt, {
      type: Type.OBJECT,
      properties: {
        executiveSummary: { type: Type.STRING },
        milestoneVerdict: { type: Type.STRING },
        keyInsights: { type: Type.ARRAY, items: { type: Type.STRING } },
        optimizations: { type: Type.ARRAY, items: { type: Type.STRING } },
        upsellAngles: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        "executiveSummary",
        "milestoneVerdict",
        "keyInsights",
        "optimizations",
        "upsellAngles",
      ],
    });

    res.json(safeParseJson(text, {}));
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// 7. 2-Front GTM & Performance Marketing Generator
app.post("/api/ai/generate-gtm", async (req, res) => {
  try {
    const {
      front = "Front 1",
      brand = "CTE",
      vertical = "Cybersecurity & AI",
      region = "APAC & MEA",
      channel = "LinkedIn ABM",
    } = req.body ?? {};

    const brandRules =
      brand === "CTE"
        ? "CxO Tech Exchange (CTE) NEVER uses exhibition booths or trade show floors. CTE strictly runs intimate, invite-only direct formats: Executive Round Tables (15-30 vetted leaders), Webinars, Masterclasses, Executive Breakfasts/Dinners, Digital Boardrooms, and curated 1-on-1 meetings, sold on an outcome-guaranteed model (200+ MQLs/year, 70+ per 4-month milestone, 60+ 1-on-1 SQLs)."
        : "Global Tech Nexus (GTN) runs owned Flagship Conferences, Summits, Regional Tours, Awards, and Turnkey Conference Curation (e.g. Black Hat India / Informa Markets blueprint) — featuring Exhibitor Booths, Sponsor Booths, Keynote Slots, Panel Placements, and Senior Speaker Acquisition.";

    const prompt = `Generate a practical, high-conversion B2B performance marketing campaign brief for ${brand}.
Brand Business Model Rule: ${brandRules}
Audience Front: ${
      String(front).startsWith("Front 1")
        ? "Front 1 — Targeting Paying Enterprise Tech Sponsors & Partners (CMOs, Field Marketing Directors, ABM Leads, VP Demand Gen, Exhibition Organizers)"
        : "Front 2 — Targeting Non-Paying Enterprise Executive Buyers / TAL Prospects (CIOs, CISOs, CTOs, CDOs, VPs IT/Engineering, Regulators) with strictly vendor-neutral peer messaging"
    }
Vertical: ${vertical}
Region: ${region}
Channel: ${channel}

Return concise, ready-to-launch campaign messaging with exact pain points, core hook, ad headline, ad body copy, and primary KPI.`;

    const text = await generateStructuredJson(prompt, {
      type: Type.OBJECT,
      properties: {
        campaignName: { type: Type.STRING },
        targetPersona: { type: Type.STRING },
        painPoint: { type: Type.STRING },
        messagingHook: { type: Type.STRING },
        adHeadline: { type: Type.STRING },
        adCopy: { type: Type.STRING },
        primaryKpi: { type: Type.STRING },
      },
      required: [
        "campaignName",
        "targetPersona",
        "painPoint",
        "messagingHook",
        "adHeadline",
        "adCopy",
        "primaryKpi",
      ],
    });

    res.json(safeParseJson(text, {}));
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// 8. Synchronized 16-Week Front 1 <-> Front 2 GTM Roadmap Generator
app.post("/api/ai/generate-gtm-roadmap", async (req, res) => {
  try {
    const {
      projectName = "Enterprise Pipeline Program",
      brand = "CTE",
      eventFormat = "Round Table",
      vertical = "Cybersecurity & AI",
      region = "APAC & MEA",
      city = "Bengaluru",
      sponsorName = "Enterprise Tech Sponsor",
    } = req.body ?? {};

    const brandContext =
      brand === "CTE"
        ? "CxO Tech Exchange (CTE): Intimate executive formats ONLY (Round Tables, Masterclasses, Webinars, Digital Boardrooms, Dinners, 1-on-1 meetings). NO exhibitor booths. Monetized via 4-month milestone installments delivering 70+ vetted MQLs and 20+ curated 1-on-1 SQLs per cycle."
        : "Global Tech Nexus (GTN): Large-scale Conferences, Flagship Summits, Regional Tours, Awards, and Turnkey Curation featuring Exhibitor Booths, Sponsor Booths, Keynotes, Panels, and high-authority C-suite/regulator speaker acquisition.";

    const prompt = `Build a synchronized 4-phase (16-week) two-front GTM Roadmap aligning Front 1 (Sponsor Acquisition & Commercial Revenue) with Front 2 (Executive TAL Engagement & Event Delivery).

Project: ${projectName}
Sponsor: ${sponsorName}
Brand Rule: ${brandContext}
Format: ${eventFormat} · Vertical: ${vertical} · Location: ${city}, ${region}

Create exactly 4 phases:
- Phase 1 · Weeks 1–4: Market Intelligence, Positioning & Net-New Database Build
- Phase 2 · Weeks 5–8: Demand Generation, Editorial Drops & Sponsor Pitch / Early TAL Seating
- Phase 3 · Weeks 9–12: Intensive Conversion, Peer Amplification & Live Execution
- Phase 4 · Weeks 13–16: Post-Event Attribution, Case-Study Flywheel & Next-Milestone Expansion

For EACH phase, keep every field crisp (max 16 words per field).`;

    const text = await generateStructuredJson(prompt, {
      type: Type.OBJECT,
      properties: {
        phases: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              phaseLabel: { type: Type.STRING },
              phaseTitle: { type: Type.STRING },
              alignmentBridge: { type: Type.STRING },
              f1Milestone: { type: Type.STRING },
              f1Content: { type: Type.STRING },
              f1Outreach: { type: Type.STRING },
              f1Kpi: { type: Type.STRING },
              f2Milestone: { type: Type.STRING },
              f2Content: { type: Type.STRING },
              f2Outreach: { type: Type.STRING },
              f2Kpi: { type: Type.STRING },
            },
            required: [
              "phaseLabel",
              "phaseTitle",
              "alignmentBridge",
              "f1Milestone",
              "f1Content",
              "f1Outreach",
              "f1Kpi",
              "f2Milestone",
              "f2Content",
              "f2Outreach",
              "f2Kpi",
            ],
          },
        },
      },
      required: ["phases"],
    });

    interface FlatPhase {
      phaseLabel?: string;
      phaseTitle?: string;
      alignmentBridge?: string;
      f1Milestone?: string;
      f1Content?: string;
      f1Outreach?: string;
      f1Kpi?: string;
      f2Milestone?: string;
      f2Content?: string;
      f2Outreach?: string;
      f2Kpi?: string;
    }

    const parsed = safeParseJson<{ phases: FlatPhase[] }>(text, { phases: [] });
    const mapped = (parsed.phases || []).map((p) => ({
      phaseLabel: p.phaseLabel || "",
      phaseTitle: p.phaseTitle || "",
      alignmentBridge: p.alignmentBridge || "",
      front1: {
        marketingMilestone: p.f1Milestone || "",
        contentRelease: p.f1Content || "",
        outreachSequence: p.f1Outreach || "",
        kpiTarget: p.f1Kpi || "",
      },
      front2: {
        marketingMilestone: p.f2Milestone || "",
        contentRelease: p.f2Content || "",
        outreachSequence: p.f2Outreach || "",
        kpiTarget: p.f2Kpi || "",
      },
    }));
    res.json({ phases: mapped });
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === "production";

  startSundayRefreshScheduler();
  try {
    mergeSourcesIntoMasterDb();
  } catch (err) {
    console.warn(
      "Initial All Solution Providers merge skipped:",
      err instanceof Error ? err.message : String(err)
    );
  }

  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`NexusOps server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
