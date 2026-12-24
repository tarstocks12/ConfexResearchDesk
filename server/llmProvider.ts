import { GoogleGenAI } from "@google/genai";

export type LlmProviderId = "gemini" | "nvidia-lightning" | "nvidia-ultra";

export interface LlmCallOptions {
  prompt: string;
  systemPrompt?: string;
  geminiThinkingLevel?: "minimal" | "low";
  geminiJsonSchema?: Record<string, unknown>;
  preferNvidia?: boolean;
  temperature?: number;
  maxTokens?: number;
}

export interface LlmCallResult {
  provider: LlmProviderId;
  model: string;
  text: string;
  failovers: number;
  retries: number;
  ttftMs?: number | null;
  latencyMs?: number;
}

export interface LlmProviderHealth {
  configured: boolean;
  keyPrefixValid: boolean;
  cooldownRemainingSec: number;
  cooldownUntil: string | null;
  lastError: string | null;
  lastSuccessAt: string | null;
  lastModel: string | null;
}

export interface LlmStatusResponse {
  geminiConfigured: boolean;
  nvidiaConfigured: boolean;
  nvidiaUltraConfigured: boolean;
  activeProvider: LlmProviderId | null;
  activeModel: string | null;
  providers: Record<LlmProviderId, LlmProviderHealth>;
  cooldowns: {
    geminiUntil: string | null;
    nvidiaLightningUntil: string | null;
    nvidiaUltraUntil: string | null;
  };
  stats: {
    lastProvider: LlmProviderId | null;
    lastModel: string | null;
    totalCalls: number;
    totalFailovers: number;
    totalRetries: number;
    lastError: string | null;
  };
}

export interface LlmTestResultItem {
  provider: LlmProviderId;
  configured: boolean;
  keyFormatOk: boolean;
  modelTested: string | null;
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  ttftMs: number | null;
  error: string | null;
  sampleModels: string[];
}

export interface LlmTestResponse {
  modelsEndpointOk: boolean;
  modelsLatencyMs: number;
  modelsCount: number;
  modelsError: string | null;
  results: LlmTestResultItem[];
}

const NVIDIA_CHAT_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const NVIDIA_MODELS_URL = "https://integrate.api.nvidia.com/v1/models";
const REQUEST_TIMEOUT_MS = 75_000;
const MODELS_FETCH_TIMEOUT_MS = 8_000;
const GEMINI_TIMEOUT_MS = 40_000;
const DIAGNOSTIC_TIMEOUT_MS = 25_000;
const GEMINI_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes ONLY on 429/503
const NVIDIA_COOLDOWN_MS = 60 * 1000; // 60 seconds ONLY on 429/503
const NVIDIA_MIN_SPACING_MS = 1_500;
const NVIDIA_RETRY_BACKOFFS_MS = [1_500, 3_000];
const NVIDIA_MODELS_CACHE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_MAX_TOKENS = 1600;
const MAX_ERROR_LEN = 200;

const GEMINI_MODELS: Array<{
  model: string;
  thinkingLevel: "minimal" | "low";
}> = [
  { model: "gemini-helium", thinkingLevel: "minimal" },
  { model: "gemini-3.5-flash-lite", thinkingLevel: "minimal" },
  { model: "gemini-4-hydrogen", thinkingLevel: "low" },
];

// Fast, text-only model priority lists (never uses VL models or nemotron-3.5-decision-8b)
const NVIDIA_LIGHTNING_PRIORITY = [
  "nvidia/nemotron-3.5-lightning-30b-a3b",
  "deepseek-ai/deepseek-v4.1-flash",
  "meta/llama-3.3-70b-instruct",
  "meta/llama-3.1-8b-instruct",
];

const NVIDIA_ULTRA_PRIORITY = [
  "meta/llama-3.3-70b-instruct",
  "deepseek-ai/deepseek-v4.1-flash",
  "nvidia/nemotron-3-ultra-550b-a55b",
];

const EXCLUDED_MODEL_RE =
  /(-vl-|-vl$|vision|decision-8b|embed|rerank|reward|guard|parse|ocr|clip|vila|cosmos|sdxl|flux|audio|speech|whisper|tts)/i;

const PROVIDER_ORDER: LlmProviderId[] = [
  "gemini",
  "nvidia-lightning",
  "nvidia-ultra",
];

// In-memory circuit breakers & diagnostics (never persists or exposes secrets)
const cooldownUntil: Record<LlmProviderId, number> = {
  gemini: 0,
  "nvidia-lightning": 0,
  "nvidia-ultra": 0,
};

const lastErrorByProvider: Record<LlmProviderId, string | null> = {
  gemini: null,
  "nvidia-lightning": null,
  "nvidia-ultra": null,
};

const lastSuccessAtByProvider: Record<LlmProviderId, number> = {
  gemini: 0,
  "nvidia-lightning": 0,
  "nvidia-ultra": 0,
};

const lastModelByProvider: Record<LlmProviderId, string | null> = {
  gemini: null,
  "nvidia-lightning": null,
  "nvidia-ultra": null,
};

const nvidiaModelsCache: Partial<
  Record<
    "nvidia-lightning" | "nvidia-ultra",
    { fetchedAt: number; ids: string[] }
  >
> = {};

let lastNvidiaCallAt = 0;
let lastUsedProvider: LlmProviderId | null = null;
let lastUsedModel: string | null = null;
let totalCalls = 0;
let totalFailovers = 0;
let totalRetries = 0;
let lastGlobalError: string | null = null;

function cleanEnvKey(raw: string | undefined): string {
  if (!raw) return "";
  let key = raw.trim();
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    key = key.slice(1, -1).trim();
  }
  return key;
}

function getApiKey(provider: LlmProviderId): string {
  if (provider === "gemini") return cleanEnvKey(process.env.GEMINI_API_KEY);
  if (provider === "nvidia-lightning")
    return cleanEnvKey(process.env.NVIDIA_API_KEY);
  return cleanEnvKey(process.env.NVIDIA_ULTRA_API_KEY);
}

function isKeyPrefixValid(provider: LlmProviderId): boolean {
  const key = getApiKey(provider);
  if (!key) return false;
  if (provider === "nvidia-lightning" || provider === "nvidia-ultra") {
    return key.startsWith("nvapi-") && key.length > 12;
  }
  return key.length > 12 && !/\s/.test(key);
}

function sanitizeErrorMessage(raw: unknown, maxLen = MAX_ERROR_LEN): string {
  const msg = raw instanceof Error ? raw.message : String(raw ?? "Unknown error");
  return msg
    .replace(/nvapi-[A-Za-z0-9_\-]{4,}/gi, "[REDACTED_KEY]")
    .replace(/AIza[A-Za-z0-9_\-]{6,}/gi, "[REDACTED_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._\-]{6,}/gi, "Bearer [REDACTED]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function extractHttpStatus(err: unknown): number | null {
  if (err && typeof err === "object" && "status" in err) {
    const s = Number((err as { status?: unknown }).status);
    if (Number.isFinite(s) && s >= 100 && s < 600) return s;
  }
  if (err && typeof err === "object" && "httpStatus" in err) {
    const s = Number((err as { httpStatus?: unknown }).httpStatus);
    if (Number.isFinite(s) && s >= 100 && s < 600) return s;
  }
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const m = msg.match(/\bHTTP\s+(\d{3})\b/i) || msg.match(/"code"\s*:\s*(\d{3})/);
  if (m) {
    const n = Number(m[1]);
    if (n >= 100 && n < 600) return n;
  }
  return null;
}

function isCooldownWorthyStatus(status: number | null, msg: string): boolean {
  if (status === 429 || status === 503) return true;
  return /\b(429|503|RESOURCE_EXHAUSTED|UNAVAILABLE|rate[\s_-]?limit|quota)\b/i.test(
    msg
  );
}

function isQuotaOrAvailabilityError(msg: string, status?: number | null): boolean {
  if (status === 429 || status === 503 || status === 502 || status === 504) {
    return true;
  }
  return /\b(429|503|RESOURCE_EXHAUSTED|UNAVAILABLE|rate[\s_-]?limit|quota)\b/i.test(
    msg
  );
}

function isAuthError(msg: string, status?: number | null): boolean {
  if (status === 401 || status === 403) return true;
  return /\b(API_KEY_INVALID|PERMISSION_DENIED|Unauthorized|invalid[\s_-]?api[\s_-]?key)\b/i.test(
    msg
  );
}

function isOnCooldown(provider: LlmProviderId): boolean {
  return Date.now() < cooldownUntil[provider];
}

function getCooldownRemainingSec(provider: LlmProviderId): number {
  const diff = cooldownUntil[provider] - Date.now();
  return diff > 0 ? Math.ceil(diff / 1000) : 0;
}

function setCooldown(provider: LlmProviderId, ms: number): void {
  cooldownUntil[provider] = Date.now() + ms;
}

function recordProviderError(provider: LlmProviderId, msg: string): void {
  const clean = sanitizeErrorMessage(msg, MAX_ERROR_LEN);
  lastErrorByProvider[provider] = clean;
  lastGlobalError = `${provider}: ${clean}`;
}

function recordProviderSuccess(provider: LlmProviderId, model: string): void {
  lastSuccessAtByProvider[provider] = Date.now();
  lastModelByProvider[provider] = model;
  lastErrorByProvider[provider] = null;
  lastUsedProvider = provider;
  lastUsedModel = model;
  lastGlobalError = null;
  cooldownUntil[provider] = 0;
}

function getProviderConfigured(provider: LlmProviderId): boolean {
  return Boolean(getApiKey(provider));
}

function getDefaultModelForProvider(provider: LlmProviderId): string {
  if (provider === "gemini") return GEMINI_MODELS[0].model;
  if (provider === "nvidia-lightning") return NVIDIA_LIGHTNING_PRIORITY[0];
  return NVIDIA_ULTRA_PRIORITY[0];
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

async function waitNvidiaSpacing(): Promise<void> {
  const now = Date.now();
  const elapsed = now - lastNvidiaCallAt;
  if (lastNvidiaCallAt > 0 && elapsed < NVIDIA_MIN_SPACING_MS) {
    await new Promise((r) => setTimeout(r, NVIDIA_MIN_SPACING_MS - elapsed));
  }
  lastNvidiaCallAt = Date.now();
}

export function resetAllLlmCooldowns(): { ok: true; resetAt: string } {
  for (const p of PROVIDER_ORDER) {
    cooldownUntil[p] = 0;
  }
  return { ok: true, resetAt: new Date().toISOString() };
}

export function parseLlmJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        // continue to brace scan
      }
    }
    const startIdx = trimmed.indexOf("{");
    if (startIdx >= 0) {
      let depth = 0;
      let inStr = false;
      let escaped = false;
      for (let i = startIdx; i < trimmed.length; i += 1) {
        const ch = trimmed[i];
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === "\\" && inStr) {
          escaped = true;
          continue;
        }
        if (ch === '"') {
          inStr = !inStr;
          continue;
        }
        if (!inStr) {
          if (ch === "{") depth += 1;
          else if (ch === "}") {
            depth -= 1;
            if (depth === 0) {
              try {
                return JSON.parse(trimmed.slice(startIdx, i + 1)) as T;
              } catch {
                break;
              }
            }
          }
        }
      }
    }
    return fallback;
  }
}

export function getLlmProviderStatus(): LlmStatusResponse {
  const geminiConfigured = getProviderConfigured("gemini");
  const nvidiaConfigured = getProviderConfigured("nvidia-lightning");
  const nvidiaUltraConfigured = getProviderConfigured("nvidia-ultra");

  let activeProvider: LlmProviderId | null = null;
  for (const p of PROVIDER_ORDER) {
    if (getProviderConfigured(p) && !isOnCooldown(p)) {
      activeProvider = p;
      break;
    }
  }

  const activeModel =
    activeProvider && lastModelByProvider[activeProvider]
      ? lastModelByProvider[activeProvider]
      : activeProvider
        ? getDefaultModelForProvider(activeProvider)
        : null;

  const isoOrNull = (ts: number) =>
    ts > Date.now() ? new Date(ts).toISOString() : null;
  const buildHealth = (p: LlmProviderId): LlmProviderHealth => ({
    configured: getProviderConfigured(p),
    keyPrefixValid: isKeyPrefixValid(p),
    cooldownRemainingSec: getCooldownRemainingSec(p),
    cooldownUntil: isoOrNull(cooldownUntil[p]),
    lastError: lastErrorByProvider[p],
    lastSuccessAt:
      lastSuccessAtByProvider[p] > 0
        ? new Date(lastSuccessAtByProvider[p]).toISOString()
        : null,
    lastModel: lastModelByProvider[p],
  });

  return {
    geminiConfigured,
    nvidiaConfigured,
    nvidiaUltraConfigured,
    activeProvider,
    activeModel,
    providers: {
      gemini: buildHealth("gemini"),
      "nvidia-lightning": buildHealth("nvidia-lightning"),
      "nvidia-ultra": buildHealth("nvidia-ultra"),
    },
    cooldowns: {
      geminiUntil: isoOrNull(cooldownUntil.gemini),
      nvidiaLightningUntil: isoOrNull(cooldownUntil["nvidia-lightning"]),
      nvidiaUltraUntil: isoOrNull(cooldownUntil["nvidia-ultra"]),
    },
    stats: {
      lastProvider: lastUsedProvider,
      lastModel: lastUsedModel,
      totalCalls,
      totalFailovers,
      totalRetries,
      lastError: lastGlobalError,
    },
  };
}

function filterSampleModels(ids: string[]): string[] {
  return ids
    .filter(
      (id) =>
        /nemotron|llama|deepseek|qwen|mistral/i.test(id) &&
        !EXCLUDED_MODEL_RE.test(id)
    )
    .slice(0, 15);
}

function buildOrderedNvidiaCandidates(
  provider: "nvidia-lightning" | "nvidia-ultra",
  availableIds: string[]
): string[] {
  const priority =
    provider === "nvidia-lightning"
      ? NVIDIA_LIGHTNING_PRIORITY
      : NVIDIA_ULTRA_PRIORITY;

  if (availableIds.length === 0) {
    return [...priority];
  }

  const availableSet = new Set(availableIds);
  const picked: string[] = [];

  for (const exact of priority) {
    if (availableSet.has(exact) && !EXCLUDED_MODEL_RE.test(exact)) {
      picked.push(exact);
    }
  }

  // Fallback text-only instruct/chat models if priority slugs aren't in live catalog
  const textUsable = availableIds.filter(
    (id) => !picked.includes(id) && !EXCLUDED_MODEL_RE.test(id)
  );

  const fallbackPatterns =
    provider === "nvidia-ultra"
      ? [
          /meta\/llama-3\.3-70b/i,
          /deepseek.*flash|deepseek.*v[34]/i,
          /nvidia\/nemotron-3-ultra/i,
          /llama.*70b.*instruct/i,
          /mistral.*instruct/i,
          /nemotron.*lightning|nemotron.*bolt|nemotron.*nano/i,
          /qwen.*(32b|35b|72b)/i,
        ]
      : [
          /nemotron.*lightning/i,
          /deepseek.*flash|deepseek.*chat/i,
          /meta\/llama-3\.3-70b/i,
          /meta\/llama-3\.1-8b/i,
          /nemotron.*bolt|nemotron.*nano/i,
          /qwen.*(32b|35b|7b|14b)/i,
          /instruct/i,
        ];

  for (const re of fallbackPatterns) {
    const match = textUsable.find((id) => re.test(id) && !picked.includes(id));
    if (match) picked.push(match);
  }

  // Always return at least one candidate (fallback to priority list if catalog filtered empty)
  return picked.length > 0 ? picked : [...priority];
}

async function fetchNvidiaModels(
  provider: "nvidia-lightning" | "nvidia-ultra",
  apiKey: string,
  forceRefresh = false
): Promise<{
  ids: string[];
  httpStatus: number | null;
  latencyMs: number;
  error: string | null;
}> {
  const cached = nvidiaModelsCache[provider];
  if (
    !forceRefresh &&
    cached &&
    Date.now() - cached.fetchedAt < NVIDIA_MODELS_CACHE_TTL_MS &&
    cached.ids.length > 0
  ) {
    return { ids: cached.ids, httpStatus: 200, latencyMs: 0, error: null };
  }

  const t0 = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODELS_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(NVIDIA_MODELS_URL, {
      method: "GET",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      return {
        ids: [],
        httpStatus: res.status,
        latencyMs,
        error: `HTTP ${res.status} ${sanitizeErrorMessage(bodyText, 160)}`.trim(),
      };
    }
    const json = (await res.json()) as {
      data?: Array<{ id?: string }>;
    };
    const ids = (json.data || [])
      .map((item) => String(item?.id || "").trim())
      .filter(Boolean);
    nvidiaModelsCache[provider] = { fetchedAt: Date.now(), ids };
    return { ids, httpStatus: res.status, latencyMs, error: null };
  } catch (err) {
    clearTimeout(timer);
    const latencyMs = Date.now() - t0;
    const isAbort =
      err instanceof Error &&
      (err.name === "AbortError" || /abort|timed out/i.test(err.message));
    return {
      ids: [],
      httpStatus: null,
      latencyMs,
      error: isAbort
        ? `Timed out after ${MODELS_FETCH_TIMEOUT_MS}ms`
        : sanitizeErrorMessage(err, 160),
    };
  }
}

async function callGeminiProvider(
  options: LlmCallOptions,
  timeoutMs = GEMINI_TIMEOUT_MS
): Promise<{
  text: string;
  model: string;
  retries: number;
  httpStatus: number | null;
  ttftMs: number | null;
  latencyMs: number;
}> {
  const apiKey = getApiKey("gemini");
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const combinedInput = options.systemPrompt
    ? `${options.systemPrompt}\n\n${options.prompt}`
    : options.prompt;

  let retries = 0;
  let lastErrMsg = "Gemini request failed";
  let lastStatus: number | null = null;
  const startedAt = Date.now();

  for (let i = 0; i < GEMINI_MODELS.length; i += 1) {
    const candidate = GEMINI_MODELS[i];
    try {
      const requestPayload: Parameters<typeof ai.interactions.create>[0] = {
        model: candidate.model,
        input: combinedInput,
        store: false,
        generation_config: {
          thinking_level:
            i === 0 && options.geminiThinkingLevel
              ? options.geminiThinkingLevel
              : candidate.thinkingLevel,
        },
        ...(options.geminiJsonSchema
          ? {
              response_format: {
                type: "text" as const,
                mime_type: "application/json" as const,
                schema: options.geminiJsonSchema,
              },
            }
          : {}),
      };

      const interaction = await withTimeout(
        ai.interactions.create(requestPayload),
        timeoutMs
      );
      const latencyMs = Date.now() - startedAt;
      const rawText =
        interaction && "output_text" in interaction
          ? String(interaction.output_text || "").trim()
          : "";
      if (rawText.length > 0) {
        return {
          text: rawText,
          model: candidate.model,
          retries,
          httpStatus: 200,
          ttftMs: latencyMs,
          latencyMs,
        };
      }
      lastErrMsg = `Empty response from ${candidate.model}`;
      lastStatus = 200;
    } catch (err) {
      const msg = sanitizeErrorMessage(err, MAX_ERROR_LEN);
      const status = extractHttpStatus(err);
      lastErrMsg =
        status && !/\bHTTP\s+\d{3}\b/i.test(msg)
          ? `HTTP ${status} ${msg}`
          : msg;
      lastStatus = status;

      // Cooldown Gemini (5 min) ONLY on 429 / 503 / quota
      if (isCooldownWorthyStatus(status, msg)) {
        setCooldown("gemini", GEMINI_COOLDOWN_MS);
        const formatted = status ? `HTTP ${status} ${msg}` : msg;
        throw Object.assign(
          new Error(sanitizeErrorMessage(formatted, MAX_ERROR_LEN)),
          { httpStatus: status }
        );
      }
      if (/timed out/i.test(msg) || isAuthError(msg, status)) {
        const formatted = status ? `HTTP ${status} ${msg}` : msg;
        throw Object.assign(
          new Error(sanitizeErrorMessage(formatted, MAX_ERROR_LEN)),
          { httpStatus: status }
        );
      }
      if (i < GEMINI_MODELS.length - 1) {
        retries += 1;
        await new Promise((r) => setTimeout(r, 800 * (i + 1)));
      }
    }
  }

  throw Object.assign(
    new Error(sanitizeErrorMessage(lastErrMsg, MAX_ERROR_LEN)),
    { httpStatus: lastStatus }
  );
}

function isChatTemplateKwargsError(status: number, bodyText: string): boolean {
  return (
    status === 400 &&
    /chat_template_kwargs|enable_thinking|extra_forbidden|unrecognized|unknown.*field|not permitted/i.test(
      bodyText
    )
  );
}

async function readSseStream(
  res: Response,
  startedAt: number
): Promise<{
  content: string;
  sawAnyChunk: boolean;
  ttftMs: number | null;
  parseError?: string;
}> {
  if (!res.body) {
    return {
      content: "",
      sawAnyChunk: false,
      ttftMs: null,
      parseError: "No stream body",
    };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let sawAnyChunk = false;
  let ttftMs: number | null = null;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (ttftMs === null && value && value.byteLength > 0) {
        ttftMs = Date.now() - startedAt;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{
              delta?: {
                content?: string | null;
                reasoning_content?: string | null;
                reasoning?: string | null;
              };
            }>;
          };
          const delta = parsed.choices?.[0]?.delta;
          if (delta) {
            sawAnyChunk = true;
            if (typeof delta.content === "string" && delta.content.length > 0) {
              if (ttftMs === null) ttftMs = Date.now() - startedAt;
              content += delta.content;
            }
            // Intentionally ignore delta.reasoning_content / delta.reasoning
          }
        } catch {
          // Ignore malformed keep-alive chunk
        }
      }
    }
    return { content: content.trim(), sawAnyChunk, ttftMs };
  } catch (err) {
    return {
      content: content.trim(),
      sawAnyChunk,
      ttftMs,
      parseError: sanitizeErrorMessage(err, 120),
    };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

async function callNvidiaSingleModel(params: {
  apiKey: string;
  model: string;
  prompt: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  retryOnQuota?: boolean;
  isDiagnostic?: boolean;
}): Promise<{
  text: string;
  retries: number;
  httpStatus: number | null;
  ttftMs: number | null;
  latencyMs: number;
  tryAlternateModel?: boolean;
  error?: string;
}> {
  let retries = 0;
  let includeThinkingToggle = true;
  let useStreaming = true;
  const maxAttempts =
    params.retryOnQuota === false ? 2 : NVIDIA_RETRY_BACKOFFS_MS.length + 2;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    await waitNvidiaSpacing();
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), params.timeoutMs);

    try {
      const payload: Record<string, unknown> = {
        model: params.model,
        messages: [{ role: "user", content: params.prompt }],
        temperature: params.temperature,
        max_tokens: params.maxTokens,
        stream: useStreaming,
      };
      if (includeThinkingToggle) {
        // TOP-LEVEL chat_template_kwargs (raw fetch, NOT nested inside extra_body)
        payload.chat_template_kwargs = { enable_thinking: false };
      }

      const res = await fetch(NVIDIA_CHAT_URL, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${params.apiKey}`,
          ...(useStreaming ? { Accept: "text/event-stream" } : {}),
        },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        const contentType = res.headers.get("content-type") || "";
        if (useStreaming && /event-stream|text\/plain/i.test(contentType)) {
          const streamRes = await readSseStream(res, startedAt);
          clearTimeout(timer);
          const latencyMs = Date.now() - startedAt;

          if (streamRes.content) {
            return {
              text: streamRes.content,
              retries,
              httpStatus: res.status,
              ttftMs: streamRes.ttftMs,
              latencyMs,
            };
          }

          // Fall back to stream: false once if streaming returned no content / failed to parse
          if (attempt + 1 < maxAttempts) {
            useStreaming = false;
            retries += 1;
            continue;
          }
          return {
            text: "",
            retries,
            httpStatus: res.status,
            ttftMs: streamRes.ttftMs,
            latencyMs,
            error: `HTTP ${res.status} Empty streamed content from ${params.model}${streamRes.parseError ? ` (${streamRes.parseError})` : ""}`,
          };
        }

        const json = (await res.json()) as {
          choices?: Array<{
            message?: {
              content?: string | null;
              reasoning_content?: string | null;
              reasoning?: string | null;
            };
          }>;
        };
        clearTimeout(timer);
        const latencyMs = Date.now() - startedAt;
        const msg = json.choices?.[0]?.message;
        const content = String(msg?.content || "").trim();
        const reasoning = String(
          msg?.reasoning_content || msg?.reasoning || ""
        ).trim();

        if (content) {
          return {
            text: content,
            retries,
            httpStatus: res.status,
            ttftMs: latencyMs,
            latencyMs,
          };
        }
        if (reasoning && (params.isDiagnostic || reasoning.includes("{"))) {
          return {
            text: reasoning,
            retries,
            httpStatus: res.status,
            ttftMs: latencyMs,
            latencyMs,
          };
        }
        return {
          text: "",
          retries,
          httpStatus: res.status,
          ttftMs: latencyMs,
          latencyMs,
          error: `HTTP ${res.status} Empty response from ${params.model}`,
        };
      }

      clearTimeout(timer);
      const latencyMs = Date.now() - startedAt;
      const bodyText = await res.text().catch(() => "");
      const cleanBody = sanitizeErrorMessage(bodyText, 160);
      const formatted = `HTTP ${res.status}${cleanBody ? ` ${cleanBody}` : ""}`;
      console.warn(`[llmProvider] NVIDIA ${params.model} -> ${formatted}`);

      // Retry once WITHOUT chat_template_kwargs if the model rejects it with HTTP 400
      if (
        includeThinkingToggle &&
        isChatTemplateKwargsError(res.status, cleanBody) &&
        attempt + 1 < maxAttempts
      ) {
        includeThinkingToggle = false;
        retries += 1;
        continue;
      }

      if (res.status === 404 || res.status === 400) {
        return {
          text: "",
          retries,
          httpStatus: res.status,
          ttftMs: null,
          latencyMs,
          tryAlternateModel: true,
          error: formatted,
        };
      }

      if (isAuthError(cleanBody, res.status)) {
        return {
          text: "",
          retries,
          httpStatus: res.status,
          ttftMs: null,
          latencyMs,
          error: formatted,
        };
      }

      const retryable = res.status === 429 || res.status >= 500;
      if (
        params.retryOnQuota !== false &&
        retryable &&
        attempt + 1 < maxAttempts
      ) {
        retries += 1;
        const waitMs =
          NVIDIA_RETRY_BACKOFFS_MS[
            Math.min(attempt, NVIDIA_RETRY_BACKOFFS_MS.length - 1)
          ];
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      return {
        text: "",
        retries,
        httpStatus: res.status,
        ttftMs: null,
        latencyMs,
        error: formatted,
      };
    } catch (err) {
      clearTimeout(timer);
      const latencyMs = Date.now() - startedAt;
      const isAbort =
        err instanceof Error &&
        (err.name === "AbortError" || /abort|timed out/i.test(err.message));
      const msg = isAbort
        ? `Timed out after ${params.timeoutMs}ms (${params.model})`
        : sanitizeErrorMessage(err, 160);
      if (
        params.retryOnQuota !== false &&
        !isAbort &&
        isQuotaOrAvailabilityError(msg) &&
        attempt + 1 < maxAttempts
      ) {
        retries += 1;
        const waitMs =
          NVIDIA_RETRY_BACKOFFS_MS[
            Math.min(attempt, NVIDIA_RETRY_BACKOFFS_MS.length - 1)
          ];
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      return {
        text: "",
        retries,
        httpStatus: null,
        ttftMs: null,
        latencyMs,
        error: msg,
      };
    }
  }

  return {
    text: "",
    retries,
    httpStatus: null,
    ttftMs: null,
    latencyMs: 0,
    error: `Exhausted retries (${params.model})`,
  };
}

async function callNvidiaProvider(
  provider: "nvidia-lightning" | "nvidia-ultra",
  options: LlmCallOptions,
  cfg?: {
    timeoutMs?: number;
    retryOnQuota?: boolean;
    isDiagnostic?: boolean;
    preloadedModelIds?: string[];
  }
): Promise<{
  text: string;
  model: string;
  retries: number;
  httpStatus: number | null;
  ttftMs: number | null;
  latencyMs: number;
  sampleModels?: string[];
}> {
  const apiKey = getApiKey(provider);
  if (!apiKey) {
    const envName =
      provider === "nvidia-lightning"
        ? "NVIDIA_API_KEY"
        : "NVIDIA_ULTRA_API_KEY";
    throw Object.assign(new Error(`${envName} is not configured.`), {
      httpStatus: null,
    });
  }

  const combinedPrompt = options.systemPrompt
    ? `${options.systemPrompt}\n\n${options.prompt}`
    : options.prompt;
  const temperature = options.temperature ?? 0.1;
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const timeoutMs = cfg?.timeoutMs ?? REQUEST_TIMEOUT_MS;

  // Query cached GET /v1/models (8s timeout) to pick available text-only priority models
  let availableIds = cfg?.preloadedModelIds ?? [];
  let sampleModels = availableIds.length > 0 ? filterSampleModels(availableIds) : [];
  if (availableIds.length === 0) {
    const modelsRes = await fetchNvidiaModels(provider, apiKey);
    if (modelsRes.ids.length > 0) {
      availableIds = modelsRes.ids;
      sampleModels = filterSampleModels(availableIds);
    }
  }

  const candidates = buildOrderedNvidiaCandidates(provider, availableIds);
  const tried = new Set<string>();
  let accumulatedRetries = 0;
  let lastError = `${provider} request failed`;
  let lastStatus: number | null = null;
  let lastTtftMs: number | null = null;
  let lastLatencyMs = 0;

  for (const model of candidates) {
    if (tried.has(model)) continue;
    tried.add(model);

    const res = await callNvidiaSingleModel({
      apiKey,
      model,
      prompt: combinedPrompt,
      temperature,
      maxTokens,
      timeoutMs,
      retryOnQuota: cfg?.retryOnQuota,
      isDiagnostic: cfg?.isDiagnostic,
    });
    accumulatedRetries += res.retries;
    lastStatus = res.httpStatus;
    lastTtftMs = res.ttftMs;
    lastLatencyMs = res.latencyMs;

    if (res.text) {
      return {
        text: res.text,
        model,
        retries: accumulatedRetries,
        httpStatus: res.httpStatus,
        ttftMs: res.ttftMs,
        latencyMs: res.latencyMs,
        sampleModels,
      };
    }

    lastError = res.error || `${provider} failed (${model})`;
    if (!res.tryAlternateModel) {
      break;
    }
  }

  // Cooldown (60s) ONLY on 429 or 503 — NEVER on 400/404/timeout/single transient error
  if (isCooldownWorthyStatus(lastStatus, lastError)) {
    setCooldown(provider, NVIDIA_COOLDOWN_MS);
  }

  throw Object.assign(
    new Error(sanitizeErrorMessage(lastError, MAX_ERROR_LEN)),
    {
      httpStatus: lastStatus,
      ttftMs: lastTtftMs,
      latencyMs: lastLatencyMs,
      sampleModels,
      lastTriedModel: Array.from(tried).pop() || candidates[0] || null,
    }
  );
}

export async function runLlmDiagnostics(): Promise<LlmTestResponse> {
  resetAllLlmCooldowns();

  // Step 1: Probe GET /v1/models (8s timeout) to distinguish network block vs model latency
  const probeKey =
    getApiKey("nvidia-lightning") || getApiKey("nvidia-ultra") || "";
  let modelsEndpointOk = false;
  let modelsLatencyMs = 0;
  let modelsCount = 0;
  let modelsError: string | null = null;
  let sharedModelIds: string[] = [];

  if (probeKey) {
    const probeRes = await fetchNvidiaModels(
      getApiKey("nvidia-lightning") ? "nvidia-lightning" : "nvidia-ultra",
      probeKey,
      true
    );
    modelsEndpointOk = probeRes.ids.length > 0;
    modelsLatencyMs = probeRes.latencyMs;
    modelsCount = probeRes.ids.length;
    modelsError = probeRes.error;
    sharedModelIds = probeRes.ids;
    if (sharedModelIds.length > 0) {
      nvidiaModelsCache["nvidia-lightning"] = {
        fetchedAt: Date.now(),
        ids: sharedModelIds,
      };
      nvidiaModelsCache["nvidia-ultra"] = {
        fetchedAt: Date.now(),
        ids: sharedModelIds,
      };
    }
  } else {
    modelsError = "No NVIDIA_API_KEY or NVIDIA_ULTRA_API_KEY configured";
  }

  const order: LlmProviderId[] = [
    "nvidia-lightning",
    "nvidia-ultra",
    "gemini",
  ];
  const results: LlmTestResultItem[] = [];

  for (const provider of order) {
    const configured = getProviderConfigured(provider);
    const keyFormatOk = isKeyPrefixValid(provider);

    if (!configured) {
      results.push({
        provider,
        configured: false,
        keyFormatOk: false,
        modelTested: null,
        ok: false,
        httpStatus: null,
        latencyMs: 0,
        ttftMs: null,
        error: "Not configured in environment secrets",
        sampleModels: [],
      });
      continue;
    }

    const startedAt = Date.now();
    const sampleModels =
      provider === "gemini" ? [] : filterSampleModels(sharedModelIds);

    try {
      const out =
        provider === "gemini"
          ? await callGeminiProvider(
              {
                prompt: "Reply OK",
                maxTokens: 16,
                temperature: 0,
                geminiThinkingLevel: "minimal",
              },
              DIAGNOSTIC_TIMEOUT_MS
            )
          : await callNvidiaProvider(
              provider,
              {
                prompt: "Reply OK",
                maxTokens: 16,
                temperature: 0,
              },
              {
                timeoutMs: DIAGNOSTIC_TIMEOUT_MS,
                retryOnQuota: false,
                isDiagnostic: true,
                preloadedModelIds: sharedModelIds,
              }
            );

      const latencyMs = Date.now() - startedAt;
      recordProviderSuccess(provider, out.model);
      results.push({
        provider,
        configured: true,
        keyFormatOk,
        modelTested: out.model,
        ok: true,
        httpStatus: out.httpStatus ?? 200,
        latencyMs,
        ttftMs: out.ttftMs ?? latencyMs,
        error: null,
        sampleModels:
          sampleModels.length > 0
            ? sampleModels
            : "sampleModels" in out && Array.isArray(out.sampleModels)
              ? out.sampleModels
              : [],
      });
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const errMsg = sanitizeErrorMessage(err, MAX_ERROR_LEN);
      const httpStatus = extractHttpStatus(err);
      const ttftMs =
        err && typeof err === "object" && "ttftMs" in err
          ? ((err as { ttftMs?: number | null }).ttftMs ?? null)
          : null;
      const errSamples =
        err && typeof err === "object" && "sampleModels" in err
          ? ((err as { sampleModels?: string[] }).sampleModels ?? [])
          : [];
      const errModel =
        err && typeof err === "object" && "lastTriedModel" in err
          ? ((err as { lastTriedModel?: string | null }).lastTriedModel ?? null)
          : null;
      recordProviderError(provider, errMsg);
      results.push({
        provider,
        configured: true,
        keyFormatOk,
        modelTested: errModel || getDefaultModelForProvider(provider),
        ok: false,
        httpStatus,
        latencyMs,
        ttftMs,
        error: errMsg,
        sampleModels: sampleModels.length > 0 ? sampleModels : errSamples,
      });
    }
  }

  return {
    modelsEndpointOk,
    modelsLatencyMs,
    modelsCount,
    modelsError,
    results,
  };
}

export async function generateJsonWithFailover(
  options: LlmCallOptions
): Promise<LlmCallResult> {
  const order: LlmProviderId[] = options.preferNvidia
    ? ["nvidia-lightning", "nvidia-ultra", "gemini"]
    : ["gemini", "nvidia-lightning", "nvidia-ultra"];

  const errors: string[] = [];
  let failovers = 0;
  let retries = 0;

  for (const provider of order) {
    if (!getProviderConfigured(provider)) {
      errors.push(`${provider}: not configured`);
      continue;
    }
    if (isOnCooldown(provider)) {
      const rem = getCooldownRemainingSec(provider);
      const prevErr = lastErrorByProvider[provider];
      errors.push(
        prevErr
          ? `${provider}: ${prevErr} (cooldown ${rem}s)`
          : `${provider}: on cooldown (${rem}s)`
      );
      continue;
    }

    try {
      const out =
        provider === "gemini"
          ? await callGeminiProvider(options)
          : await callNvidiaProvider(provider, options);

      retries += out.retries;
      totalCalls += 1;
      totalRetries += retries;
      totalFailovers += failovers;
      recordProviderSuccess(provider, out.model);

      return {
        provider,
        model: out.model,
        text: out.text,
        failovers,
        retries,
        ttftMs: out.ttftMs,
        latencyMs: out.latencyMs,
      };
    } catch (err) {
      failovers += 1;
      const safeErr = sanitizeErrorMessage(err, MAX_ERROR_LEN);
      recordProviderError(provider, safeErr);
      console.warn(`[llmProvider] Failover from ${provider}: ${safeErr}`);
      errors.push(`${provider}: ${safeErr}`);
    }
  }

  totalFailovers += failovers;
  totalRetries += retries;

  const anyConfigured = order.some((p) => getProviderConfigured(p));
  if (!anyConfigured) {
    throw new Error(
      "No AI provider API key is configured. Set GEMINI_API_KEY, NVIDIA_API_KEY, or NVIDIA_ULTRA_API_KEY in Settings > Secrets."
    );
  }
  throw new Error(
    `All configured AI providers are temporarily unavailable (${errors.join(" | ")})`
  );
}
