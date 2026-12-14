// Argus AI: our own service (folder argus-ai, Python) on this computer or our server. It hears, fills in forms and is taught
// by the people who use it. This file is its only client; any screen can use extractFields (see components/SpeakToFill.tsx).

import { AI_PROVIDERS_EVENT, getAiConfig, netFetch, presetFor, type LinkedAiProvider } from '@/lib/ai/providers';

export interface SpeakField {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'list';
  /** Names that exist already (companies, products): what was heard is matched to the one that sounds the same. */
  options?: string[];
  /** Only a value from `options` is allowed. */
  known_only?: boolean;
  /** For a list: the fields of one line. */
  fields?: SpeakField[];
}
export type SpeakValues = Record<string, any>;
export interface Training {
  words: string[];
  corrections: { id: string; heard: string; right: string }[];
  examples: { id: string; form: string; text: string; values: SpeakValues }[];
  keepRecordings: boolean;
  recordings: number;
}

/** The company whose words and examples are used; set at sign-in by the screens that use Argus AI. */
let company = '';
export const setArgusCompany = (id: string | null | undefined) => { company = id || ''; };

/** The linked Argus AI (the one chosen as microphone or for answers first), or null. */
export function getArgusAi(): LinkedAiProvider | null {
  const c = getAiConfig();
  const own = c.providers.filter((p) => p.provider === 'argus');
  return own.find((p) => p.id === c.micId || p.id === c.defaultId) ?? own[0] ?? null;
}
export { AI_PROVIDERS_EVENT };

async function call<T>(p: LinkedAiProvider, path: string, init: { method?: string; json?: unknown; form?: FormData } = {}): Promise<T> {
  const base = (p.baseUrl || presetFor('argus').baseUrl).trim().replace(/\/+$/, '');
  let r: Response;
  try {
    r = await netFetch(`${base}${path}`, {
      method: init.method || (init.json || init.form ? 'POST' : 'GET'),
      headers: { Authorization: `Bearer ${p.apiKey}`, 'x-company': company, ...(init.json ? { 'content-type': 'application/json' } : {}) },
      body: init.form ?? (init.json ? JSON.stringify(init.json) : undefined),
    });
  } catch {
    throw new Error('Argus AI does not answer. Start it on the computer and keep its window open.');
  }
  const j = await r.json().catch(() => null) as (T & { error?: { message?: string }; detail?: unknown }) | null;
  if (!r.ok || !j) throw new Error(j?.error?.message || `Argus AI could not do this (HTTP ${r.status}).`);
  return j;
}

function linked(): LinkedAiProvider {
  const p = getArgusAi();
  if (!p) throw new Error('Argus AI is not linked. Open Link AI APIs to link it.');
  return p;
}

export async function argusHear(p: LinkedAiProvider, sound: Blob, lang: string, hint = ''): Promise<string> {
  const form = new FormData();
  form.append('file', sound, 'voice.wav');
  form.append('language', lang);
  if (hint) form.append('prompt', hint);
  return (await call<{ text: string }>(p, '/audio/transcriptions', { form })).text || '';
}

/** Loads the models before the first sentence; a failure shows up at the sentence itself. */
export const warmArgusAi = () => { void call(linked(), '/warm', { method: 'POST' }).catch(() => undefined); };

/** One spoken sentence -> the fields of a form. `unsure` names what the person should look at, e.g. "items.0.quantity". */
export function extractFields(form: string, fields: SpeakField[], text: string): Promise<{ text: string; values: SpeakValues; unsure: string[] }> {
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return call(linked(), '/extract', { json: { form, fields, text, today } });
}

export const training = {
  get: () => call<Training>(linked(), '/training'),
  addWords: (words: string[]) => call<Training>(linked(), '/training/words', { json: { words } }),
  addCorrection: (heard: string, right: string) => call<Training>(linked(), '/training/corrections', { json: { heard, right } }),
  addExample: (form: string, text: string, values: SpeakValues) => call<Training>(linked(), '/training/examples', { json: { form, text, values } }),
  remove: (kind: 'words' | 'corrections' | 'examples', item: string) => call<Training>(linked(), `/training/${kind}?item=${encodeURIComponent(item)}`, { method: 'DELETE' }),
  keepRecordings: (on: boolean) => call<Training>(linked(), '/training/keep-recordings', { json: { on } }),
  deleteRecordings: () => call<Training>(linked(), '/training/recordings', { method: 'DELETE' }),
  /** What was heard and what was really said: the wrong parts are remembered as corrections. */
  sentence(heard: string, right: string, lang: string, sound: Blob | null) {
    const form = new FormData();
    form.append('heard', heard); form.append('right', right); form.append('language', lang);
    if (sound) form.append('file', sound, 'voice.wav');
    return call<Training & { learned: { heard: string; right: string }[]; kept: boolean }>(linked(), '/training/sentence', { form });
  },
};
