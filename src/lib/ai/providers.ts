// Central multi-provider AI registry, local storage, and unified streaming/completion adapters.
// Supports OpenAI (ChatGPT), Google Gemini, Anthropic Claude, Groq, DeepSeek, Mistral, xAI, OpenRouter,
// and Custom OpenAI-compatible APIs. Two choices are kept: the AI that answers (defaultId; 'server' = built-in) and the one that
// turns the voice from the microphone into text (micId; 'browser' = the browser's own, see speechToText.ts).

import { supabase } from '@/lib/supabase';
import { API_BASE } from '@/retail/api';
import { isTauri } from '@/lib/desktop/isTauri';

export type ProviderKind =
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'groq'
  | 'deepseek'
  | 'mistral'
  | 'xai'
  | 'openrouter'
  | 'argus'
  | 'custom';

export type ProviderProtocol = 'openai' | 'gemini' | 'anthropic';

export interface ProviderPreset {
  id: ProviderKind;
  name: string;
  shortName: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  keyPlaceholder: string;
  docsHint: string;
}

export const AI_PROVIDERS: ProviderPreset[] = [
  {
    id: 'openai',
    name: 'ChatGPT (OpenAI)',
    shortName: 'ChatGPT',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1', 'o4-mini'],
    keyPlaceholder: 'sk-proj-...',
    docsHint: 'platform.openai.com',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    // Google stopped giving the 2.x models to new keys (404 "no longer available to new users")
    defaultModel: 'gemini-3.5-flash-lite',
    models: ['gemini-3.5-flash-lite', 'gemini-3.5-flash'],
    keyPlaceholder: 'AIzaSy...',
    docsHint: 'aistudio.google.com',
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    shortName: 'Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-sonnet-4-20250514',
    models: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
    keyPlaceholder: 'sk-ant-...',
    docsHint: 'console.anthropic.com',
  },
  {
    id: 'groq',
    name: 'Groq',
    shortName: 'Groq',
    protocol: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    // Llama / Mixtral moved to Groq's Enterprise plan (404 "does not exist or you do not have access"); GPT-OSS is on Free and Developer
    defaultModel: 'openai/gpt-oss-120b',
    models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
    keyPlaceholder: 'gsk_...',
    docsHint: 'console.groq.com',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    shortName: 'DeepSeek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1/chat/completions',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    keyPlaceholder: 'sk-...',
    docsHint: 'platform.deepseek.com',
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    shortName: 'Mistral',
    protocol: 'openai',
    baseUrl: 'https://api.mistral.ai/v1/chat/completions',
    defaultModel: 'mistral-small-latest',
    models: ['mistral-small-latest', 'mistral-large-latest', 'codestral-latest'],
    keyPlaceholder: 'Mistral API key...',
    docsHint: 'console.mistral.ai',
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    shortName: 'Grok',
    protocol: 'openai',
    baseUrl: 'https://api.x.ai/v1/chat/completions',
    defaultModel: 'grok-3-mini',
    models: ['grok-3-mini', 'grok-3', 'grok-2-latest'],
    keyPlaceholder: 'xai-...',
    docsHint: 'console.x.ai',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    shortName: 'OpenRouter',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'openai/gpt-4o-mini',
    models: ['openai/gpt-4o-mini', 'anthropic/claude-sonnet-4', 'google/gemini-2.5-flash', 'meta-llama/llama-3.3-70b-instruct'],
    keyPlaceholder: 'sk-or-...',
    docsHint: 'openrouter.ai',
  },
  {
    // our own service (folder argus-ai): runs on this computer or our server, no outside company
    id: 'argus',
    name: 'Argus AI (own, free)',
    shortName: 'Argus AI',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:8765/v1',
    defaultModel: 'argus-text',
    models: ['argus-text'],
    keyPlaceholder: 'argus-...',
    docsHint: 'argus-ai/start-argus-ai.bat',
  },
  {
    id: 'custom',
    name: 'Custom API (OpenAI-Compatible)',
    shortName: 'Custom',
    protocol: 'openai',
    baseUrl: '',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'llama3.2', 'qwen2.5'],
    keyPlaceholder: 'API key (if required)...',
    docsHint: 'Any /v1/chat/completions URL',
  },
];

export interface LinkedAiProvider {
  id: string;
  provider: ProviderKind;
  label: string;
  apiKey: string;
  model: string;
  baseUrl?: string;
  createdAt: string;
  /** Linked for the whole company (Link AI APIs by a company admin): the key stays on the server, calls go through it. */
  shared?: boolean;
  /** The first and last characters of a shared key, to tell links apart. */
  masked?: string;
}

export interface AiProviderConfig {
  providers: LinkedAiProvider[];
  /** 'server' uses the built-in server ChatGPT key; any other value matches a LinkedAiProvider.id. */
  defaultId: string;
  /** The microphone: 'browser' uses the browser's own speech recognition; any other value matches a LinkedAiProvider.id. */
  micId: string;
}

const STORAGE_KEY = 'argus.ai.providers.v1';
const LEGACY_OPENAI_KEY = 'argus.coworker.openai_key';
export const SERVER_DEFAULT_ID = 'server';
export const BROWSER_MIC_ID = 'browser';
export const AI_PROVIDERS_EVENT = 'argus:ai-providers-changed';
export const OPEN_AI_APIS_EVENT = 'argus:open-ai-apis';

export const presetFor = (kind: ProviderKind): ProviderPreset =>
  AI_PROVIDERS.find((p) => p.id === kind) ?? AI_PROVIDERS[0];

/** The providers that can turn a voice into text, and the model they use for it. The others can only read and write. */
const HEARING: Partial<Record<ProviderKind, string>> = { groq: 'Whisper', openai: 'GPT-4o Transcribe', gemini: 'Gemini Flash', argus: 'own voice model' };
export const hearingModel = (kind: ProviderKind): string | null => HEARING[kind] ?? null;

const uid = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function emitChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AI_PROVIDERS_EVENT));
  }
}

function syncLegacyKey(cfg: AiProviderConfig) {
  try {
    const active = cfg.defaultId !== SERVER_DEFAULT_ID
      ? cfg.providers.find((p) => p.id === cfg.defaultId)
      : null;
    if (active && active.provider === 'openai' && active.apiKey) {
      localStorage.setItem(LEGACY_OPENAI_KEY, active.apiKey);
    } else if (cfg.defaultId === SERVER_DEFAULT_ID) {
      const firstOpenAi = cfg.providers.find((p) => p.provider === 'openai' && p.apiKey);
      if (firstOpenAi) localStorage.setItem(LEGACY_OPENAI_KEY, firstOpenAi.apiKey);
      else localStorage.removeItem(LEGACY_OPENAI_KEY);
    }
  } catch { /* ignore */ }
}

function saveConfig(cfg: Omit<AiProviderConfig, 'micId'> & { micId?: string }): AiProviderConfig {
  const validIds = new Set(cfg.providers.map((p) => p.id));
  const micId = cfg.micId ?? getLocalAiConfig().micId;
  const clean: AiProviderConfig = {
    providers: cfg.providers,
    defaultId: cfg.defaultId !== SERVER_DEFAULT_ID && validIds.has(cfg.defaultId) ? cfg.defaultId : SERVER_DEFAULT_ID,
    micId: cfg.providers.some((p) => p.id === micId && hearingModel(p.provider)) ? micId : BROWSER_MIC_ID,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  } catch { /* ignore */ }
  syncLegacyKey(clean);
  emitChanged();
  return clean;
}

const GROQ_RETIRED = /^(llama-3|llama3-|mixtral|gemma)/i;
/** Gemini models Google no longer gives to new keys: links saved with them use the current default. */
export const GEMINI_RETIRED = /^gemini-(1\.|2\.0|2\.5)/i;
const current = (p: LinkedAiProvider): LinkedAiProvider =>
  p.provider === 'groq' && GROQ_RETIRED.test(p.model || '') ? { ...p, model: 'openai/gpt-oss-120b' }
    : p.provider === 'gemini' && GEMINI_RETIRED.test(p.model || '') ? { ...p, model: 'gemini-3.5-flash-lite' } : p;

/** The AI setup in use: the company's (when a company admin shared one) or the one linked in this browser. */
export function getAiConfig(): AiProviderConfig {
  const c = companyAi.setup;
  if (c) return { providers: c.providers.map((p) => current({ ...p, apiKey: p.apiKey || '', shared: true })), defaultId: c.defaultId, micId: c.micId };
  return getLocalAiConfig();
}

/** Only what was linked in this browser (a person's own keys). */
export function getLocalAiConfig(): AiProviderConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AiProviderConfig>;
      const list = Array.isArray(parsed.providers)
        ? parsed.providers.filter((p): p is LinkedAiProvider => Boolean(p && typeof p.id === 'string' && typeof p.provider === 'string' && typeof p.apiKey === 'string'))
            // a link saved with a model its provider no longer offers on normal plans uses the current default instead
            .map(current)
        : [];
      const defaultId = typeof parsed.defaultId === 'string' && (parsed.defaultId === SERVER_DEFAULT_ID || list.some((p) => p.id === parsed.defaultId))
        ? parsed.defaultId
        : SERVER_DEFAULT_ID;
      const micId = list.some((p) => p.id === parsed.micId && hearingModel(p.provider)) ? (parsed.micId as string) : BROWSER_MIC_ID;
      return { providers: list, defaultId, micId };
    }
    // Migrate legacy browser OpenAI key once if present
    const legacy = (localStorage.getItem(LEGACY_OPENAI_KEY) || '').trim();
    if (legacy) {
      const migrated: LinkedAiProvider = {
        id: 'legacy-openai',
        provider: 'openai',
        label: 'ChatGPT (OpenAI)',
        apiKey: legacy,
        model: 'gpt-4o-mini',
        createdAt: new Date().toISOString(),
      };
      const cfg: AiProviderConfig = { providers: [migrated], defaultId: migrated.id, micId: BROWSER_MIC_ID };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
      return cfg;
    }
  } catch { /* ignore */ }
  return { providers: [], defaultId: SERVER_DEFAULT_ID, micId: BROWSER_MIC_ID };
}

export function getActiveProvider(): LinkedAiProvider | null {
  const cfg = getAiConfig();
  if (cfg.defaultId === SERVER_DEFAULT_ID) return null;
  return cfg.providers.find((p) => p.id === cfg.defaultId) ?? null;
}

/** The linked API that listens, or null for the browser's own microphone. */
export function getMicProvider(): LinkedAiProvider | null {
  const cfg = getAiConfig();
  return cfg.providers.find((p) => p.id === cfg.micId) ?? null;
}

export function getMicLabel(): string {
  const p = getMicProvider();
  return p ? `${presetFor(p.provider).shortName} ${hearingModel(p.provider)}` : 'Browser';
}

export function setMicProvider(id: string): AiProviderConfig {
  return saveConfig({ ...getLocalAiConfig(), micId: id });
}

export function getActiveProviderLabel(): string {
  const active = getActiveProvider();
  if (!active) return 'Built-in ChatGPT';
  const preset = presetFor(active.provider);
  return active.label.trim() || preset.shortName;
}

export function maskKey(key: string): string {
  const k = key.trim();
  if (k.length <= 8) return '••••••••';
  return `${k.slice(0, 5)}••••${k.slice(-4)}`;
}

export function addLinkedProvider(
  input: { provider: ProviderKind; label?: string; apiKey: string; model?: string; baseUrl?: string },
  makeDefault = true,
  useForMic = false,
): AiProviderConfig {
  const cfg = getLocalAiConfig();
  const preset = presetFor(input.provider);
  const entry: LinkedAiProvider = {
    id: uid(),
    provider: input.provider,
    label: (input.label || '').trim() || preset.name,
    apiKey: input.apiKey.trim(),
    model: (input.model || '').trim() || preset.defaultModel,
    ...(input.baseUrl?.trim() ? { baseUrl: input.baseUrl.trim() } : {}),
    createdAt: new Date().toISOString(),
  };
  return saveConfig({
    providers: [entry, ...cfg.providers],
    defaultId: makeDefault ? entry.id : cfg.defaultId,
    micId: useForMic ? entry.id : cfg.micId,
  });
}

export function updateLinkedProvider(id: string, patch: Partial<Omit<LinkedAiProvider, 'id' | 'createdAt'>>): AiProviderConfig {
  const cfg = getLocalAiConfig();
  return saveConfig({
    ...cfg,
    providers: cfg.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)),
  });
}

export function removeLinkedProvider(id: string): AiProviderConfig {
  const cfg = getLocalAiConfig();
  const remaining = cfg.providers.filter((p) => p.id !== id);
  return saveConfig({
    providers: remaining,
    defaultId: cfg.defaultId === id ? SERVER_DEFAULT_ID : cfg.defaultId,
  });
}

export function setDefaultProvider(id: string): AiProviderConfig {
  const cfg = getLocalAiConfig();
  return saveConfig({
    ...cfg,
    defaultId: id === SERVER_DEFAULT_ID || cfg.providers.some((p) => p.id === id) ? id : SERVER_DEFAULT_ID,
  });
}

export function upsertOpenAiProviderFromKey(key: string): void {
  const clean = key.trim();
  if (!clean) {
    const cfg = getLocalAiConfig();
    const first = cfg.providers.find((p) => p.provider === 'openai');
    if (first) removeLinkedProvider(first.id);
    return;
  }
  const cfg = getLocalAiConfig();
  const existing = cfg.providers.find((p) => p.provider === 'openai');
  if (existing) {
    saveConfig({
      providers: cfg.providers.map((p) => (p.id === existing.id ? { ...p, apiKey: clean } : p)),
      defaultId: existing.id,
    });
  } else {
    addLinkedProvider({ provider: 'openai', apiKey: clean }, true);
  }
}

/* ---------- Network adapters for OpenAI-compatible, Gemini, and Anthropic ---------- */

export interface AiChatMessage { role: 'user' | 'assistant'; text: string }
export interface AiRequestOpts {
  maxTokens?: number; temperature?: number; jsonMode?: boolean;
  /** Progress for the user, e.g. "Groq is at its per-minute limit, waiting 20 s" (never sent to the provider). */
  onStatus?: (message: string) => void;
}

export const WEB_ORIGIN = 'https://with-cnc.vercel.app';

/* ---------- the company's AI setup (server/companyAi.cjs) ---------- */

export interface CompanyAiSetup {
  providers: (Omit<LinkedAiProvider, 'apiKey'> & { apiKey?: string })[];
  defaultId: string;
  micId: string;
  updatedAt?: string;
  updatedBy?: string;
}
export interface CompanyAiState { companyId: string; loaded: boolean; editable: boolean; setup: CompanyAiSetup | null; needsUpdate?: string }
const COMPANY_CACHE = 'argus.ai.company.v1';
const companyAi: CompanyAiState = { companyId: '', loaded: false, editable: false, setup: null };
export const getCompanyAi = (): CompanyAiState => ({ ...companyAi });

async function companyCall(init?: { body: unknown }): Promise<CompanyAiState> {
  const { data } = await supabase.auth.getSession();
  const res = await netFetch(`${API_BASE || (isTauri() ? WEB_ORIGIN : '')}/api/adviser/ai-settings`, {
    method: init ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}`, ...(init ? { 'content-type': 'application/json' } : {}) },
    ...(init ? { body: JSON.stringify(init.body) } : {}),
  });
  const j = await res.json().catch(() => null) as { ok?: boolean; error?: string; editable?: boolean; setup?: CompanyAiSetup | null; needsUpdate?: string; companyId?: string } | null;
  if (!res.ok || !j?.ok) throw new Error(j?.error || `The company AI setup could not be reached (HTTP ${res.status}).`);
  Object.assign(companyAi, { loaded: true, editable: !!j.editable, setup: j.setup ?? null, needsUpdate: j.needsUpdate });
  try { localStorage.setItem(COMPANY_CACHE, JSON.stringify(companyAi)); } catch { /* storage blocked */ }
  emitChanged();
  return getCompanyAi();
}

/** Loads the company's setup at sign-in and when the company changes (the last one known is used meanwhile). */
export async function loadCompanyAi(companyId: string | null | undefined): Promise<void> {
  if (!companyId) { Object.assign(companyAi, { companyId: '', loaded: false, editable: false, setup: null }); emitChanged(); return; }
  if (companyAi.companyId !== companyId) {
    let cached: CompanyAiState | null = null;
    try { cached = JSON.parse(localStorage.getItem(COMPANY_CACHE) || 'null'); } catch { /* broken */ }
    Object.assign(companyAi, cached?.companyId === companyId ? { ...cached, loaded: false } : { companyId, loaded: false, editable: false, setup: null });
    companyAi.companyId = companyId;
    emitChanged();
  }
  try { await companyCall(); } catch { /* offline or an old server: the browser's own links keep working */ }
}

/** A company admin's change; the result is used at once by everyone (by others from their next page load). */
export const changeCompanyAi = (body: { action: 'add' | 'remove' | 'choose' | 'import' | 'clear' } & Record<string, unknown>) => companyCall({ body });

export async function netFetch(input: string, init?: RequestInit): Promise<Response> {
  if (isTauri()) {
    const { fetch: desktopFetch } = await import('@tauri-apps/plugin-http');
    try {
      return await desktopFetch(input, init);
    } catch (e) {
      // the desktop app may only reach its own server: a blocked or failed call comes back as a bare string, so make it
      // a network error, which sends the request through the Argus server instead
      throw new Error(`Failed to fetch: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return window.fetch(input, init);
}

/** A picture made with the linked Default API, as a data: URL. Null when that API cannot make pictures
 *  (only ChatGPT / OpenAI and Gemini can), so the caller uses the server instead. Throws a readable error otherwise. */
export async function linkedImage(prompt: string, size = '1024x1024'): Promise<string | null> {
  const p = getActiveProvider();
  if (!p?.apiKey || p.shared) return null;   // a company link: the server makes the picture
  const label = p.label || presetFor(p.provider).shortName;
  if (p.provider === 'openai') {
    const res = await netFetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${p.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-image-1', prompt, size, n: 1, quality: 'medium' }),
    });
    const t = await res.text();
    if (!res.ok) throw new Error(formatHttpError(label, res.status, t));
    const d = (JSON.parse(t) as { data?: { b64_json?: string; url?: string }[] }).data?.[0];
    if (d?.b64_json) return `data:image/png;base64,${d.b64_json}`;
    if (d?.url) return d.url;
    throw new Error(`${label} sent no picture.`);
  }
  if (p.provider === 'gemini') {
    const base = (p.baseUrl || presetFor('gemini').baseUrl).trim().replace(/\/+$/, '');
    const shape = size === '1536x1024' ? 'Wide landscape picture. ' : size === '1024x1536' ? 'Tall portrait picture. ' : '';
    const res = await netFetch(`${base}/models/gemini-2.5-flash-image:generateContent?key=${encodeURIComponent(p.apiKey)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: shape + prompt }] }], generationConfig: { responseModalities: ['IMAGE', 'TEXT'] } }),
    });
    const t = await res.text();
    if (!res.ok) throw new Error(formatHttpError(label, res.status, t));
    const parts = (JSON.parse(t) as { candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[] })
      .candidates?.[0]?.content?.parts ?? [];
    const img = parts.find((x) => x.inlineData?.data)?.inlineData;
    if (img?.data) return `data:${img.mimeType || 'image/png'};base64,${img.data}`;
    throw new Error(`${label} sent no picture (the picture model may not be on this key's plan).`);
  }
  return null;
}

function resolveOpenAiEndpoint(provider: LinkedAiProvider): string {
  const preset = presetFor(provider.provider);
  const raw = (provider.baseUrl || preset.baseUrl).trim().replace(/\/+$/, '');
  if (!raw) throw new Error('Custom provider URL is missing.');
  if (/\/chat\/completions$/i.test(raw)) return raw;
  return `${raw}/chat/completions`;
}

function formatHttpError(label: string, status: number, bodyText: string): string {
  let msg = '';
  try {
    const j = JSON.parse(bodyText);
    msg = j?.error?.message || j?.message || (typeof j?.error === 'string' ? j.error : '');
  } catch { /* raw text */ }
  if (status === 401 || status === 403 || (status === 400 && /api.?key/i.test(msg || bodyText))) {
    return `${label} rejected the API key (${msg || `HTTP ${status}`}). Check your key in Link AI APIs.`;
  }
  if (status === 429) return `${label} rate/quota limit reached (${msg || 'HTTP 429'}). Try another linked API or wait a moment.`;
  return `${label} error (HTTP ${status}): ${msg || bodyText.slice(0, 140)}`;
}

/** Gemini 2.5 Flash models think before answering and that thinking uses the reply budget: switch it off (Pro cannot). */
export function geminiThinking(model: string): { thinkingConfig?: { thinkingBudget: number } } {
  return /2.5-flash/i.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {};
}

async function* parseSseLines(body: ReadableStream<Uint8Array>, extract: (raw: string, parsed: unknown) => string): AsyncGenerator<string> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const parsed = JSON.parse(data);
        const piece = extract(data, parsed);
        if (piece) yield piece;
      } catch { /* partial line */ }
    }
  }
}

async function* streamDirectProvider(
  provider: LinkedAiProvider,
  system: string,
  messages: AiChatMessage[],
  opts: AiRequestOpts,
): AsyncGenerator<string> {
  const preset = presetFor(provider.provider);
  const label = provider.label || preset.shortName;
  const maxTokens = opts.maxTokens ?? 1800;
  const temperature = opts.temperature ?? 0.3;

  if (preset.protocol === 'gemini') {
    const model = provider.model || preset.defaultModel;
    const base = (provider.baseUrl || preset.baseUrl).replace(/\/+$/, '');
    const endpoint = `${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] })),
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens,
        ...geminiThinking(model),
        ...(opts.jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    };
    const res = await netFetch(endpoint, {
      method: 'POST',
      headers: { 'x-goog-api-key': provider.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.body) throw new Error(formatHttpError(label, res.status, await res.text().catch(() => '')));
    yield* parseSseLines(res.body, (_r, j) => {
      const g = j as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      return (g?.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
    });
    return;
  }

  if (preset.protocol === 'anthropic') {
    const endpoint = (provider.baseUrl || preset.baseUrl).trim();
    const res = await netFetch(endpoint, {
      method: 'POST',
      headers: {
        'x-api-key': provider.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: provider.model || preset.defaultModel,
        max_tokens: maxTokens,
        temperature,
        system: opts.jsonMode ? `${system}\n\nRespond with a valid JSON object only.` : system,
        messages: messages.map((m) => ({ role: m.role, content: m.text })),
        stream: true,
      }),
    });
    if (!res.ok || !res.body) throw new Error(formatHttpError(label, res.status, await res.text().catch(() => '')));
    yield* parseSseLines(res.body, (_r, j) => {
      const a = j as { type?: string; delta?: { type?: string; text?: string } };
      if (a?.type === 'content_block_delta' && a?.delta?.type === 'text_delta') return String(a.delta.text || '');
      return '';
    });
    return;
  }

  // OpenAI-compatible protocol (OpenAI, Groq, DeepSeek, Mistral, xAI, OpenRouter, Custom)
  const endpoint = resolveOpenAiEndpoint(provider);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  if (provider.provider === 'openrouter' && typeof window !== 'undefined') {
    headers['HTTP-Referer'] = window.location.origin;
    headers['X-Title'] = 'Argus BI';
  }
  const modelName = provider.model || preset.defaultModel;
  const reasoning = provider.provider === 'openai' && /^(od|gpt-5)/i.test(modelName);
  const makeBody = (useJsonFormat: boolean) => ({
    model: modelName,
    messages: [{ role: 'system', content: system }, ...messages.map((m) => ({ role: m.role, content: m.text }))],
    ...(reasoning ? { max_completion_tokens: maxTokens } : { temperature, max_tokens: maxTokens }),
    // GPT-OSS thinks before answering: keep that short so replies are quick and fit the token budget
    ...(/gpt-oss/i.test(modelName) ? { reasoning_effort: 'low' } : {}),
    stream: true,
    ...(useJsonFormat ? { response_format: { type: 'json_object' } } : {}),
  });
  let res = await netFetch(endpoint, { method: 'POST', headers, body: JSON.stringify(makeBody(Boolean(opts.jsonMode && provider.provider !== 'custom'))) });
  if (!res.ok && opts.jsonMode && res.status === 400) {
    res = await netFetch(endpoint, { method: 'POST', headers, body: JSON.stringify(makeBody(false)) });
  }
  if (!res.ok || !res.body) throw new Error(formatHttpError(label, res.status, await res.text().catch(() => '')));
  yield* parseSseLines(res.body, (_r, j) => {
    const o = j as { choices?: { delta?: { content?: string } }[] };
    return String(o?.choices?.[0]?.delta?.content ?? '');
  });
}

async function* streamViaServerProxy(
  provider: LinkedAiProvider,
  system: string,
  messages: AiChatMessage[],
  opts: AiRequestOpts,
): AsyncGenerator<string> {
  const { data } = await supabase.auth.getSession();
  const base = API_BASE || (isTauri() ? WEB_ORIGIN : '');
  const res = await netFetch(`${base}/api/adviser/proxy`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${data.session?.access_token ?? ''}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      ...(provider.shared ? { shared: provider.id } : {}),
      provider: provider.provider,
      apiKey: provider.apiKey,
      model: provider.model,
      baseUrl: provider.baseUrl || presetFor(provider.provider).baseUrl,
      system,
      messages,
      maxTokens: opts.maxTokens ?? 1800,
      temperature: opts.temperature ?? 0.3,
      jsonMode: !!opts.jsonMode,
    }),
  });
  if (!res.ok || !res.body || /text\/html/i.test(res.headers.get('content-type') || '')) {
    const j = await res.json().catch(() => ({} as { error?: string }));
    throw new Error(j?.error || `Could not reach ${provider.label || provider.provider} (HTTP ${res.status}).`);
  }
  yield* parseSseLines(res.body, (_r, j) => {
    const p = j as { t?: string; error?: string };
    if (p?.error) throw new Error(String(p.error));
    return String(p?.t ?? '');
  });
}

/** "Request too large" / context or per-minute token limit: the request can be sent again in a smaller form. */
const TOO_LARGE_RE = /HTTP 413|request too large|too many tokens|context.?length|context window|maximum context|tokens per minute|TPM|prompt is too long|input.{0,20}too long|reduce the length/i;

function cutMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.65);
  const tail = Math.max(0, max - head - 60);
  return `${text.slice(0, head)}

[... shortened to fit the linked AI's size limit ...]

${tail ? text.slice(-tail) : ''}`;
}

/** A smaller copy of the request: shorter instructions/data, fewer earlier messages, shorter reply budget. */
function shrinkRequest(system: string, messages: AiChatMessage[], opts: AiRequestOpts, errMsg: string, level: number) {
  // Groq and others say "Limit 8000, Requested 12345": size the request to the stated limit (the reply counts too)
  const limit = Number((errMsg.match(/limit\D{0,12}(\d{3,7})/i) || [])[1]) || (level === 1 ? 12000 : 6000);
  const small = limit <= 12000;
  const factor = level === 1 ? (small ? 0.6 : 0.8) : (small ? 0.45 : 0.55);
  const maxTokens = Math.max(300, Math.min(opts.maxTokens ?? 1800, Math.floor(limit * (small ? 0.18 : 0.3))));
  const inputChars = Math.max(2000, Math.floor((limit * factor - maxTokens) * 2.5));   // ~2.5 characters a token (Tamil uses more tokens)
  const keep = level === 1 ? 4 : 2;
  const last = messages.slice(-keep).map((m, i, a) => ({ ...m, text: i === a.length - 1 ? cutMiddle(m.text, 3000) : cutMiddle(m.text, 600) }));
  const used = last.reduce((n, m) => n + m.text.length, 0);
  const question = [...last].reverse().find((m) => m.role === 'user')?.text ?? '';
  return { system: shrinkSystem(system, Math.max(1200, inputChars - used), question), messages: last, opts: { ...opts, maxTokens } };
}

/** Where the company's live figures start in the Adviser's instructions (see adviser/dataContext.ts). */
const FACTS_MARK = 'LIVE DATABASE SNAPSHOT';

/** Shortens the instructions without losing the live figures: cutting the middle would drop the whole database
 *  snapshot (it comes after the long rules), and the AI would then say it cannot see the stock, invoices... */
function shrinkSystem(system: string, max: number, question: string): string {
  if (system.length <= max) return system;
  const at = system.indexOf(FACTS_MARK);
  if (at < 0) return cutMiddle(system, max);
  const rules = system.slice(0, at);
  const facts = system.slice(at);
  const factBudget = Math.min(facts.length, Math.floor(max * 0.55));
  return `${cutMiddle(rules, Math.max(600, max - factBudget))}\n${fitLines(facts, factBudget, question)}`;
}

/** Keeps every line (one per module) but shortens each: each line opens with its totals, so the headline figures stay.
 *  Lines about what was asked (e.g. "stock" → INVENTORY) may stay longer. */
function fitLines(text: string, max: number, question: string): string {
  const lines = text.split('\n');
  const words = (question.toLowerCase().match(/[a-z]{4,}/g) || []).map((w) => w.replace(/(es|s)$/, ''));
  const asked = (l: string) => { const head = l.slice(0, 60).toLowerCase(); return words.some((w) => head.includes(w)); };
  const sizeAt = (cap: number) => lines.reduce((n, l) => n + Math.min(l.length, asked(l) ? cap * 4 : cap) + 1, 0);
  let lo = 40, hi = Math.max(40, ...lines.map((l) => l.length));
  if (sizeAt(lo) > max) return text.slice(0, max);
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (sizeAt(mid) <= max) lo = mid; else hi = mid - 1; }
  return lines.map((l) => { const c = asked(l) ? lo * 4 : lo; return l.length > c ? `${l.slice(0, c - 1)}…` : l; }).join('\n');
}

/** Streams text pieces from a LinkedAiProvider. If the provider says the request is too large (e.g. Groq's free
 *  per-minute token limit), it is sent again in a smaller form, up to two times, before giving up. */
export async function* streamProviderChat(
  provider: LinkedAiProvider,
  system: string,
  messages: AiChatMessage[],
  opts: AiRequestOpts = {},
): AsyncGenerator<string> {
  const limitKey = `${provider.id}:${provider.model || presetFor(provider.provider).defaultModel}`;
  // a limit this provider stated before: send the right size straight away instead of spending the minute's tokens on a refusal
  const known = learnedLimit(limitKey);
  let req = known ? shrinkRequest(system, messages, opts, `limit ${known}`, 1) : { system, messages, opts };
  let waited = false;
  for (let level = known ? 1 : 0; ; ) {
    let yielded = false;
    try {
      for await (const piece of streamProviderChatOnce(provider, req.system, req.messages, req.opts)) { yielded = true; yield piece; }
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (yielded) throw err;
      const stated = Number((msg.match(/limit\D{0,12}(\d{3,7})/i) || [])[1]);
      if (stated && TOO_LARGE_RE.test(msg)) rememberLimit(limitKey, stated);
      // per-minute limit used up: wait the time the provider names (up to 25 s) and send a smaller request once
      const wait = retryAfterMs(msg);
      if (/HTTP 429|rate.?limit/i.test(msg) && wait !== null && wait <= 65000 && !waited) {
        waited = true;
        const name = provider.label || presetFor(provider.provider).shortName;
        opts.onStatus?.(`${name} is at its per-minute limit (free plan). Waiting ${Math.ceil(wait / 1000)} s, then it answers...`);
        await new Promise((r) => setTimeout(r, wait + 400));
        opts.onStatus?.('');
        if (level < 2) { level += 1; req = shrinkRequest(system, messages, opts, msg, level); }
        continue;
      }
      if (level >= 2 || !TOO_LARGE_RE.test(msg)) throw err;
      level += 1;
      req = shrinkRequest(system, messages, opts, msg, level);
    }
  }
}

/** "Please try again in 7.5s" / "in 1m2.3s" / "in 450ms" → milliseconds (null when not stated). */
function retryAfterMs(msg: string): number | null {
  const m = msg.match(/try again in\s*(?:(\d+)m(?!s))?\s*(?:(\d+(?:\.\d+)?)(ms|s))?/i);
  if (!m || (!m[1] && !m[2])) return null;
  return (Number(m[1] || 0) * 60000) + (m[2] ? Number(m[2]) * (m[3] === 'ms' ? 1 : 1000) : 0);
}

const LIMITS_KEY = 'argus-ai-token-limits';
function learnedLimit(key: string): number | null {
  try { const v = Number((JSON.parse(localStorage.getItem(LIMITS_KEY) || '{}') as Record<string, number>)[key]); return v > 0 ? v : null; } catch { return null; }
}
function rememberLimit(key: string, limit: number) {
  try { const all = JSON.parse(localStorage.getItem(LIMITS_KEY) || '{}') as Record<string, number>; all[key] = limit; localStorage.setItem(LIMITS_KEY, JSON.stringify(all)); } catch { /* storage blocked */ }
}

/** Streams text pieces from a LinkedAiProvider; falls back to /api/adviser/proxy if browser CORS blocks direct access. */
async function* streamProviderChatOnce(
  provider: LinkedAiProvider,
  system: string,
  messages: AiChatMessage[],
  opts: AiRequestOpts = {},
): AsyncGenerator<string> {
  if (provider.shared && provider.provider !== 'argus') { yield* streamViaServerProxy(provider, system, messages, opts); return; }
  let yielded = false;
  try {
    for await (const piece of streamDirectProvider(provider, system, messages, opts)) {
      yielded = true;
      yield piece;
    }
    return;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isNetworkOrCors = !yielded && /failed to fetch|networkerror|load failed|cors/i.test(msg);
    const url = provider.baseUrl || presetFor(provider.provider).baseUrl;
    if (!isNetworkOrCors || /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(url)) throw err;
  }
  yield* streamViaServerProxy(provider, system, messages, opts);
}

/** Collects full response text from a LinkedAiProvider. */
export async function completeProviderChat(
  provider: LinkedAiProvider,
  system: string,
  messages: AiChatMessage[],
  opts: AiRequestOpts = {},
): Promise<string> {
  let out = '';
  for await (const piece of streamProviderChat(provider, system, messages, opts)) {
    out += piece;
  }
  return out.trim();
}

/** Safely extracts a JSON object even when an LLM wraps JSON in markdown code fences or prose. */
export function parseAiJson<T = Record<string, unknown>>(raw: string): T | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/** Argus AI: only the key and the models are checked; a real answer would first load the model (up to half a minute). */
async function checkArgus(p: LinkedAiProvider): Promise<{ ok: boolean; reply?: string; error?: string }> {
  const base = (p.baseUrl || presetFor('argus').baseUrl).trim().replace(/\/+$/, '');
  let r: Response;
  try { r = await netFetch(`${base}/models`, { headers: { Authorization: `Bearer ${p.apiKey}` } }); } catch {
    return { ok: false, error: 'Argus AI does not answer. Start "start-argus-ai.bat" and keep its window open. If the browser asks to reach this device or your local network, choose Allow.' };
  }
  if (r.status === 401) return { ok: false, error: 'This is not the key shown in the Argus AI window.' };
  const j = await r.json().catch(() => null) as { data?: { id: string; ready: boolean }[] } | null;
  if (!r.ok || !j?.data) return { ok: false, error: `No Argus AI at this address (HTTP ${r.status}).` };
  const missing = j.data.filter((m) => !m.ready).map((m) => (m.id === 'argus-voice' ? 'voice' : 'text'));
  return missing.length ? { ok: false, error: `Argus AI runs, but its ${missing.join(' and ')} model is not downloaded yet.` } : { ok: true, reply: 'Ready' };
}

/** Sends a minimal ping to verify the selected API key + model + endpoint work right now. */
export async function testProviderConnection(input: {
  provider: ProviderKind;
  apiKey: string;
  model?: string;
  baseUrl?: string;
}): Promise<{ ok: boolean; reply?: string; error?: string }> {
  const preset = presetFor(input.provider);
  const probe: LinkedAiProvider = {
    id: 'test-probe',
    provider: input.provider,
    label: preset.shortName,
    apiKey: input.apiKey.trim(),
    model: (input.model || '').trim() || preset.defaultModel,
    ...(input.baseUrl?.trim() ? { baseUrl: input.baseUrl.trim() } : {}),
    createdAt: '',
  };
  try {
    if (input.provider === 'argus') return await checkArgus(probe);
    const reply = await completeProviderChat(
      probe,
      'Reply with just OK.',
      [{ role: 'user', text: 'Reply with OK' }],
      { maxTokens: 256, temperature: 0 },
    );
    if (!reply) return { ok: false, error: 'Provider connected but returned an empty response.' };
    return { ok: true, reply };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e ?? '');
    return { ok: false, error: msg.trim() || 'Connection failed.' };
  }
}
