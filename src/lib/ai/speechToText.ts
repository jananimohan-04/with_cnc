// The Microphone AI: turns what is said into text with a linked API (Link AI APIs), separately from the AI that answers.
// ApiSpeechRecognition has the same methods and events as the browser's own SpeechRecognition, so the Adviser and the
// Co-worker use either one the same way. Sound is cut into phrases at the pauses, and only phrases with a voice are sent.

import { supabase } from '@/lib/supabase';
import { API_BASE } from '@/retail/api';
import { isTauri } from '@/lib/desktop/isTauri';
import { argusHear } from '@/lib/ai/argusAi';
import { BROWSER_MIC_ID, WEB_ORIGIN, getAiConfig, getMicProvider, hearingModel, netFetch, presetFor, type LinkedAiProvider } from '@/lib/ai/providers';

/** What the microphone is doing, for the screen: '' | 'hearing' (a voice is heard) | 'writing' (it is being turned into text). */
export const VOICE_STATE_EVENT = 'argus:voice-state';
/** The linked microphone API failed and the browser's own microphone takes over for a while (detail: the reason). */
export const MIC_FALLBACK_EVENT = 'argus:mic-fallback';
/** Why the chosen microphone API gave up: a short kind for the message, the full reason for the tooltip. */
export interface MicTrouble { name: string; kind: 'busy' | 'limit' | 'key' | 'offline' | 'other'; why: string }
/** A try-out needs the microphone alone: the always-on listeners (Co-worker "Raaju", Adviser) step aside (detail: { on }). */
export const MIC_HOLD_EVENT = 'argus:mic-hold';

// a plain word list: a sentence here is what speech models write back when they only hear noise
const HINT = 'Quotation, sales order, delivery challan, invoice, stock, job card, Raaju';
const RATE = 16000;

/* ---------- one phrase -> text ---------- */

/** 16-bit mono WAV at 16 kHz: every provider takes it, and it is small. */
function wav(parts: Float32Array[], from: number): Blob {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const all = new Float32Array(total);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  const step = Math.max(1, from / RATE);
  const n = Math.floor(total / step);
  const view = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (o: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  const rate = Math.round(from / step);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * step), b = Math.max(a + 1, Math.min(total, Math.floor((i + 1) * step)));
    let sum = 0;
    for (let k = a; k < b; k++) sum += all[k];
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sum / (b - a))) * 32767, true);
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

const base64 = (b: Blob) => new Promise<string>((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1] || '');
  r.onerror = () => no(new Error('The recording could not be read.'));
  r.readAsDataURL(b);
});

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

/** Speech models write these for noise or silence; they were not said. */
const NOT_SAID = /^(you|thank you|thank you very much|thanks for watching|thank you for watching|please subscribe|subtitles by.*|நன்றி|வணக்கம் நன்றி)$/;
/** What speech models write for noise: times like 00:00, the old hint sentence, and one phrase said over and over. */
export function dropEchoes(raw: string): string {
  let t = raw.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
    .replace(/\bargus\s*(?:erp|bi)?\s*for\s*(?:a\s*)?cnc\s*factory\b[.,]?/gi, ' ')
    .replace(/(?:\bargus\s*(?:erp|bi)\b[\s.,]*){2,}/gi, ' ');
  // the same 1-6 words three or more times in a row: keep them once
  for (let n = 6; n >= 1; n--) t = t.replace(new RegExp(`((?:\\S+\\s+){${n - 1}}\\S+)(?:[\\s.,]+\\1){2,}`, 'giu'), '$1');
  return t.replace(/\s+/g, ' ').replace(/^[\s.,]+/, '').trim();
}

/** The words of the spelling hint. On noise or silence the models like to write just these ("quotation Quotation sales order"). */
const HINT_WORDS = new Set(plain(HINT).split(' ').concat(['quotations', 'orders', 'invoices', 'challans', 'cards', 'and', 'the', 'a']));
/** Only hint words, nothing else: the hint read back, not something said. */
export const onlyHintWords = (p: string) => { const w = p.split(' ').filter(Boolean); return w.length > 0 && w.every((x) => HINT_WORDS.has(x)); };

function clean(raw: string): string {
  const t = dropEchoes(raw);
  const p = plain(t);
  if (!p || NOT_SAID.test(p) || (p.length > 12 && plain(HINT).includes(p)) || onlyHintWords(p)) return '';
  return t;
}

interface WhisperReply { text?: string; segments?: { text?: string; no_speech_prob?: number; avg_logprob?: number; compression_ratio?: number }[]; error?: { message?: string } }

async function direct(p: LinkedAiProvider, sound: Blob, lang: string, hint: string): Promise<string> {
  if (p.provider === 'argus') return argusHear(p, sound, lang, hint);
  if (p.shared) return viaServer(p, sound, lang);   // the company's key stays on the server
  const label = presetFor(p.provider).shortName;
  const bad = (status: number, msg: string) => new Error(
    status === 401 || status === 403 || /api.?key/i.test(msg) ? `${label} rejected the API key`
      : status === 429 ? `${label} limit reached (HTTP 429). ${msg}` : `${label} error (HTTP ${status}) ${msg}`.slice(0, 220));
  if (p.provider === 'gemini') {
    const r = await netFetch(`${presetFor('gemini').baseUrl}/models/gemini-3.5-flash-lite:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': p.apiKey, 'content-type': 'application/json' }, body: JSON.stringify(geminiBody(await base64(sound), lang)),
    });
    const j = await r.json().catch(() => ({})) as { candidates?: { content?: { parts?: { text?: string }[] } }[]; error?: { message?: string } };
    if (!r.ok) throw bad(r.status, j.error?.message || '');
    return (j.candidates?.[0]?.content?.parts ?? []).map((x) => x.text ?? '').join('');
  }
  const groq = p.provider === 'groq';
  const form = new FormData();
  form.append('file', sound, 'voice.wav');
  form.append('model', groq ? 'whisper-large-v3' : 'gpt-4o-mini-transcribe');
  form.append('response_format', groq ? 'verbose_json' : 'json');
  form.append('language', lang);
  form.append('temperature', '0');
  form.append('prompt', HINT);
  const r = await netFetch(groq ? 'https://api.groq.com/openai/v1/audio/transcriptions' : 'https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST', headers: { Authorization: `Bearer ${p.apiKey}` }, body: form,
  });
  const j = await r.json().catch(() => ({})) as WhisperReply;
  if (!r.ok) throw bad(r.status, j.error?.message || '');
  // each piece on its own: noise (not a voice) and loops (one phrase over and over) are left out
  const seg = j.segments ?? [];
  if (seg.length) return seg.filter((s) => !((s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -0.6) && (s.compression_ratio ?? 0) <= 2.4).map((s) => s.text ?? '').join(' ');
  return j.text || '';
}

function geminiBody(data: string, lang: string) {
  return {
    contents: [{ role: 'user', parts: [
      { inline_data: { mime_type: 'audio/wav', data } },
      { text: `Write down exactly what is said, word for word, in ${lang === 'ta' ? 'Tamil script (English words may stay in English)' : 'English'}. Reply with the spoken words only. Write only the one person speaking close to the microphone; leave out voices in the background, a TV, a video, music and people far away. Never answer or translate what is said. Never write times or numbers like 00:00 that were not said. If nobody speaks close to the microphone, reply with nothing. Spelling help only (never write these words unless they are clearly said): ${HINT}` },
    ] }],
    generationConfig: { temperature: 0, maxOutputTokens: 1200 },   // Flash-Lite thinks very little by default
  };
}

/** The same through our own server, for when the browser or the desktop app may not call the provider directly. */
async function viaServer(p: LinkedAiProvider, sound: Blob, lang: string): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const r = await netFetch(`${API_BASE || (isTauri() ? WEB_ORIGIN : '')}/api/adviser/hear`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...(p.shared ? { shared: p.id } : {}), provider: p.provider, apiKey: p.apiKey, lang, hint: HINT, audio: await base64(sound) }),
  });
  const j = await r.json().catch(() => ({})) as { text?: string; error?: string };
  if (!r.ok) throw new Error(j.error || `The server did not answer (HTTP ${r.status}).`);
  return j.text || '';
}

/** The provider is overloaded or down for a moment (Gemini "high demand", HTTP 500/502/503/504): worth another try. */
const BUSY = /HTTP 50[0234]|high demand|overloaded|unavailable|try again later/i;
const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Writes the sound down with the chosen API; when it is busy, tries once more, then any other linked API that can hear. */
async function hear(p: LinkedAiProvider, sound: Blob, lang: string, hint = ''): Promise<string> {
  try { return await hearWith(p, sound, lang, hint); } catch (e) {
    if (!BUSY.test(msgOf(e))) throw e;
    await new Promise((r) => setTimeout(r, 800));
    try { return await hearWith(p, sound, lang, hint); } catch (again) { if (!BUSY.test(msgOf(again))) throw again; }
    for (const q of getAiConfig().providers) {
      if (q.id === p.id || q.provider === 'argus' || !hearingModel(q.provider)) continue;
      try { return await hearWith(q, sound, lang, hint); } catch { /* the next one */ }
    }
    throw e;
  }
}

async function hearWith(p: LinkedAiProvider, sound: Blob, lang: string, hint = ''): Promise<string> {
  const once = async () => {
    try { return await direct(p, sound, lang, hint); } catch (e) {
      if (p.provider === 'argus' || !/failed to fetch|networkerror|load failed/i.test(e instanceof Error ? e.message : String(e))) throw e;
      return viaServer(p, sound, lang);
    }
  };
  try { return clean(await once()); } catch (e) {
    // the per-minute limit: wait if the provider says it is short
    const m = /try again in\s*(\d+(?:\.\d+)?)(ms|s)/i.exec(e instanceof Error ? e.message : '');
    const ms = m ? Number(m[1]) * (m[2] === 'ms' ? 1 : 1000) : Infinity;
    if (ms > 8000) throw e;
    await new Promise((r) => setTimeout(r, ms + 300));
    return clean(await once());
  }
}

/* ---------- the microphone ---------- */

const PAUSE_MS = 550;         // this much silence ends a phrase
const LONGEST_MS = 8000;      // a phrase without any pause is cut here
const SOON_MS = 2500;         // after this long, a short breath already ends the phrase, so the words appear while talking
const BREATH_MS = 200;
const VOICE_MS = 300;         // less voice than this is a click, a knock or a breath
const NEAR_LEVEL = 0.012;     // a phrase never louder than this is far from the microphone (no volume boost: a normal voice is quieter)
const NEAR_RATIO = 4;         // ... or never this many times louder than the room's own noise

const tell = (state: '' | 'hearing' | 'writing') => window.dispatchEvent(new CustomEvent(VOICE_STATE_EVENT, { detail: state }));

type Handler = ((e: any) => void) | null;

export class ApiSpeechRecognition {
  lang = 'en-IN';
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  /** Names that are likely to be said (only our own Argus AI uses them). */
  hint = '';
  /** A try-out from Link AI APIs: a failure is only reported, the browser's microphone does not take over. */
  trial = false;
  onstart: Handler = null;
  onresult: Handler = null;
  onerror: Handler = null;
  onend: Handler = null;

  private state: 'new' | 'on' | 'closing' | 'over' = 'new';
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private results: any[] = [];
  private work: Promise<void> = Promise.resolve();
  private waiting = 0;
  private recent: string[] = [];   // the last phrases written, to catch the model repeating itself
  private flush: () => void = () => {};
  /** The last phrase as a sound file (used by the training screen). */
  lastSound: Blob | null = null;

  start() {
    if (this.state !== 'new') throw new DOMException('recognition has already started', 'InvalidStateError');
    this.state = 'on';
    void this.open();
  }

  /** Ends after what is being said now; after a result was given (e.g. "over"), it ends at once. */
  stop() {
    if (this.state !== 'on') return;
    this.state = 'closing';
    if (!this.results.length) this.flush();
    this.release();
    if (this.results.length) this.end(); else void this.work.then(() => this.end());
  }

  abort() {
    if (this.state === 'over') return;
    this.release();
    this.end();
  }

  private end() {
    if (this.state === 'over') return;
    this.state = 'over';
    this.release();
    tell('');
    setTimeout(() => this.onend?.({}), 0);
  }

  private fail(error: string, message: string) {
    if (this.state === 'over') return;
    this.onerror?.({ error, message });
    this.end();
  }

  private release() {
    this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    this.stream = null;
    const c = this.ctx; this.ctx = null;
    if (c && c.state !== 'closed') void c.close().catch(() => undefined);
  }

  private async open() {
    const provider = getMicProvider();
    if (!provider) { this.fail('service-not-allowed', 'No microphone API is chosen.'); return; }
    let stream: MediaStream;
    try {
      // no automatic volume boost: it makes a silent room and voices far away as loud as the person at the microphone
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 } });
    } catch (e) {
      const name = (e as DOMException)?.name;
      this.fail(name === 'NotAllowedError' || name === 'SecurityError' ? 'not-allowed' : 'audio-capture', 'The microphone could not be opened.');
      return;
    }
    if (this.state !== 'on') { stream.getTracks().forEach((t) => t.stop()); return; }
    this.stream = stream;
    stream.getTracks().forEach((t) => { t.onended = () => this.fail('audio-capture', 'The microphone was disconnected.'); });
    const ctx = new AudioContext();
    this.ctx = ctx;
    void ctx.resume().catch(() => undefined);
    const tap = ctx.createScriptProcessor(4096, 1, 1);
    ctx.createMediaStreamSource(stream).connect(tap);
    tap.connect(ctx.destination);   // it plays nothing; without this the browser does not run it
    const blockMs = (4096 / ctx.sampleRate) * 1000;

    let phrase: Float32Array[] = [];     // while nobody speaks: only the last 400 ms, so a phrase keeps its first sound
    let talking = false, loud = 0, voiceMs = 0, quietMs = 0, idleMs = 0, peak = 0, top = 0;   // top: the loudest moment of the phrase
    const levels: number[] = [];         // the last 3 seconds: the quietest moment in it is the noise of the room
    const lang = this.lang.toLowerCase().startsWith('ta') ? 'ta' : 'en';

    const finish = () => {
      const parts = phrase, spoke = voiceMs, tail = quietMs;
      const loudest = top, room = levels.length ? Math.min(...levels) : 0;
      phrase = []; talking = false; loud = 0; voiceMs = 0; quietMs = 0; idleMs = 0; peak = 0; top = 0;
      // too little voice, or too quiet to be the person at the microphone (a TV, a video, people across the room)
      // and a phrase that is mostly quiet (a few clicks in a silent room that the microphone's volume boost made loud)
      // (the pause that ended it and the bit kept from before it do not count: a short word would never pass)
      const span = Math.max(blockMs, parts.length * blockMs - tail - 400);
      const share = parts.length ? spoke / span : 0;
      if (spoke < VOICE_MS || share < 0.3 || loudest < Math.max(NEAR_LEVEL, room * NEAR_RATIO)) { if (!this.waiting) tell(''); return; }
      this.waiting += 1;
      tell('writing');
      const sound = wav(parts, ctx.sampleRate);
      this.lastSound = sound;
      // phrases are written down one after the other, so they stay in the order they were said
      this.work = this.work.then(async () => {
        if (this.state === 'over') return;
        try {
          const text = await hear(provider, sound, lang, this.hint);
          this.waiting -= 1;
          if (this.state as string === 'over') return;
          if (!this.waiting && !talking) tell('');
          if (!text) return;
          // more words than anyone can say in the time the voice was heard: the model made them up from noise
          const words = text.split(/\s+/).filter(Boolean).length;
          if (words > Math.ceil((spoke / 1000) * 6) + 5) return;
          // the same words again as one of the last phrases: an echo of the model, not something said again
          const said = plain(text);
          if (said.length > 8 && this.recent.includes(said)) return;
          this.recent = [...this.recent.slice(-2), said];
          this.results.push(Object.assign([{ transcript: this.results.length ? ` ${text}` : text, confidence: 1 }], { isFinal: true }));
          this.onresult?.({ resultIndex: this.results.length - 1, results: this.results });
          if (!this.continuous) this.end();
        } catch (e) {
          this.waiting -= 1;
          const why = e instanceof Error ? e.message : String(e);
          if (this.state as string !== 'over' && !this.trial) useBrowserFor(provider, why);
          this.fail('network', why);
        }
      });
    };
    this.flush = () => { if (talking) finish(); };

    tap.onaudioprocess = (ev) => {
      if (this.state !== 'on') return;
      const block = new Float32Array(ev.inputBuffer.getChannelData(0));
      let sum = 0;
      for (let i = 0; i < block.length; i++) sum += block[i] * block[i];
      const level = Math.sqrt(sum / block.length);
      levels.push(level);
      while (levels.length * blockMs > 3000) levels.shift();
      // at least half a second is needed to know the room; a fan or a machine raises the bar, also in the middle of a phrase
      const room = levels.length * blockMs > 500 ? Math.min(...levels) : 0;
      const isVoice = level > Math.max(0.006, room * 2.5);
      phrase.push(block);
      if (!talking) {
        loud = isVoice ? loud + 1 : 0;
        idleMs += blockMs;
        while (phrase.length * blockMs > 400 + loud * blockMs) phrase.shift();
        if (loud >= 2) { talking = true; voiceMs = loud * blockMs; quietMs = 0; tell('hearing'); }
        else if (idleMs > (this.continuous ? 20000 : 8000) && !this.waiting) this.fail('no-speech', 'Nothing was heard.');
        return;
      }
      // inside a phrase, a sound far below the voice's own loudness is the room (a fan, a TV, people far away), not
      // more words: otherwise steady noise keeps the phrase open and nothing is written down
      peak = Math.max(peak * 0.995, level);
      top = Math.max(top, level);
      const still = level > Math.max(0.006, room * 2.5, peak * 0.18);
      if (still) { voiceMs += blockMs; quietMs = 0; } else quietMs += blockMs;
      const long = phrase.length * blockMs;
      if (quietMs >= PAUSE_MS || long >= LONGEST_MS || (long >= SOON_MS && quietMs >= BREATH_MS)) finish();
    };
    this.onstart?.({});
  }
}

/* ---------- a loudness meter for the browser's own microphone ---------- */

/**
 * The browser's own speech recogniser writes down every voice it hears, also people in the next room or a video.
 * This meter listens alongside it (without volume boost) and tells whether someone spoke close to the microphone
 * lately; words that came while nobody was close are not typed. If the meter cannot open, everything is let through.
 */
export function nearVoiceMeter(): { stop: () => void; nearWithin: (ms: number) => boolean } {
  let lastNear = 0, open = false, stopped = false;
  let stream: MediaStream | null = null, ctx: AudioContext | null = null, timer = 0;
  const levels: number[] = [];
  void (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 } });
      if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
      ctx = new AudioContext();
      const an = ctx.createAnalyser();
      an.fftSize = 2048;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Float32Array(an.fftSize);
      open = true;
      timer = window.setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const level = Math.sqrt(sum / buf.length);
        levels.push(level);
        if (levels.length > 60) levels.shift();          // the last 3 seconds (every 50 ms)
        const room = levels.length > 10 ? Math.min(...levels) : 0;
        if (level > Math.max(NEAR_LEVEL, room * NEAR_RATIO)) lastNear = Date.now();
      }, 50);
    } catch { open = false; }
  })();
  return {
    stop: () => { stopped = true; window.clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); void ctx?.close().catch(() => undefined); },
    nearWithin: (ms) => !open || Date.now() - lastNear <= ms,
  };
}

/* ---------- which microphone to use now ---------- */

const browserMic = (): any => (typeof window === 'undefined' ? null : (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null);

let downUntil = 0;
function useBrowserFor(p: LinkedAiProvider, why: string) {
  if (!browserMic()) return;
  downUntil = Date.now() + 2 * 60000;
  const kind: MicTrouble['kind'] = BUSY.test(why) ? 'busy' : /HTTP 429|limit/i.test(why) ? 'limit' : /api key/i.test(why) ? 'key'
    : /fetch|network|reach|load failed/i.test(why) ? 'offline' : 'other';
  window.dispatchEvent(new CustomEvent<MicTrouble>(MIC_FALLBACK_EVENT, { detail: { name: presetFor(p.provider).shortName, kind, why } }));
}
/** After the choice was changed or tried out with success: do not wait for the two minutes. */
export const micIsBack = () => { downUntil = 0; };

/** The recogniser class for spoken questions: the chosen API, or the browser's own one (null when there is neither). */
export function micRecognizer(): any {
  const api = getAiConfig().micId !== BROWSER_MIC_ID && !!getMicProvider() && !!navigator.mediaDevices?.getUserMedia;
  return api && (Date.now() >= downUntil || !browserMic()) ? ApiSpeechRecognition : browserMic();
}

/** Listens for one sentence with the chosen microphone and gives back what was heard. */
export function tryMic(lang: string, hint = ''): Promise<{ text?: string; error?: string; sound?: Blob | null }> {
  micIsBack();
  const Rec = micRecognizer();
  if (!Rec) return Promise.resolve({ error: 'This browser has no microphone of its own. Choose a linked API, or use Chrome or Edge.' });
  const hold = (on: boolean) => window.dispatchEvent(new CustomEvent(MIC_HOLD_EVENT, { detail: { on } }));
  window.dispatchEvent(new Event('argus:voice-pause'));
  hold(true);
  // Chrome lets one listener use its microphone at a time: a listener that was still running ends the try-out with
  // "aborted". So it waits a moment for the others to step aside, and tries once more if that still happened.
  const once = () => new Promise<{ text?: string; error?: string; sound?: Blob | null; aborted?: boolean }>((resolve) => {
    const r = new Rec();
    r.lang = lang; r.continuous = false; r.interimResults = false; r.trial = true; r.hint = hint;
    let text = '', error = '', aborted = false;
    r.onresult = (e: any) => { text = String(e.results[e.results.length - 1][0]?.transcript || '').trim(); };
    r.onerror = (e: any) => {
      aborted = e.error === 'aborted';
      error = e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'The microphone is blocked. Allow it in the browser address bar.'
        : e.error === 'audio-capture' ? 'No microphone was found.'
        : e.error === 'aborted' ? 'Another program or tab is using the microphone. Close it and try again.'
        : e.error === 'network' && !e.message ? 'The browser microphone needs the internet. Check the connection.'
        : e.error === 'no-speech' ? '' : e.message || `The microphone failed (${e.error}).`;
    };
    r.onend = () => resolve(text ? { text, sound: r.lastSound ?? null } : { error: error || 'Nothing was heard. Press Try it and speak a sentence.', aborted });
    try { r.start(); } catch { resolve({ error: 'The microphone is busy. Please try again.', aborted: true }); }
  });
  const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
  return (async () => {
    try {
      await wait(350);
      let r = await once();
      if (r.aborted) { await wait(700); r = await once(); }
      const { aborted: _a, ...out } = r;
      return out;
    } finally { hold(false); }
  })();
}
