import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useClickAway } from '@/lib/useClickAway';
import { useLocation, useNavigate } from 'react-router-dom';
import { askAnything } from '@/lib/adviser/openAnswer';
import { serverAiReady } from '@/lib/adviser/serverAi';
import {
  Bot, CheckCircle2, Loader2, Mic, MicOff, Send, Volume2, VolumeX, X,
  Key, Sparkles, Search, ChevronDown, ChevronUp, Edit3, Trash2, PlusCircle, RefreshCw,
  ArrowRight, Check, HelpCircle,
  MoreHorizontal,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useResizable, ResizeGrip } from '@/lib/useResizable';
import { isHardRequired, missingHard, namedDetails, parseAnswer, parseCommand, prefillFor, questionFor, stageFromSpeech } from '@/lib/copilot/wizard';
import { useAuth } from '@/contexts/AuthContext';
import { getBreadcrumbs } from '@/config/navigation';
import { say, stopSpeaking, offlineAnswer, voiceBusy, takeFloor, releaseFloor, useAiVoice } from '@/components/HelpAssistant';
import {
  findRecords, previewAction, runAction, fetchPipelineSummary, explainRecordStage,
  saveStageRecord, moveStageRecord, type ActionCtx, type Preview, type PipelineItem
} from '@/lib/copilot/actions';
import { extractStageFieldsLocal, BLANK_WORD } from '@/lib/copilot/stageExtract';
import { adviserVoiceCommand, sendAdviserCommand } from '@/lib/adviser/voiceCommands';
import {
  ACTION_INTENTS, FIELD_QUESTION, missingOf, resolvePage, understandLocal,
  type Intent, type Params, type Pending, type Understood,
} from '@/lib/copilot/understand';
import {
  analyzeWithChatGPT, getOpenAIApiKey, setOpenAIApiKey, extractStageFieldsWithChatGPT,
  type PipelineCardSummary
} from '@/lib/copilot/openai';
import { AI_PROVIDERS_EVENT, OPEN_AI_APIS_EVENT, getActiveProvider } from '@/lib/ai/providers';
import { MIC_HOLD_EVENT, micRecognizer } from '@/lib/ai/speechToText';

const ENDPOINT = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/help-assistant`;
type Lang = 'ta' | 'tanglish' | 'en';
const ls = {
  get: (k: string, d = '') => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};
const readLang = (): Lang => {
  const v = ls.get('argus.copilot.lang') || ls.get('help.vlang');
  return v === 'ta' || v === 'tanglish' ? v : 'en';
};

export const STAGE_ALIASES: Record<string, RegExp> = {
  enquiry: /\b(?:enquiry|enquiries|inquiry|inquiries|new enquiry|lead|leads|என்குயரி)\b/i,
  quotation: /\b(?:quotation|quotations|quote|quotes|கொட்டேஷன்)\b/i,
  sales_order: /\b(?:sales\s*order|order|orders|sales|so|சேல்ஸ்\s*ஆர்டர்|ஆர்டர்)\b/i,
  inward: /\b(?:inward|inwards|inwarding|இன்வார்ட்)\b/i,
  finished_goods: /\b(?:finished\s*goods|finish\s*goods|finished\s*good|finish\s*good|fg|finishing\s*goods|finshed\s*goods|பினிஷ்ட்\s*கூட்ஸ்)\b/i,
  rejected: /\b(?:rejected|reject|rejections?|ரிஜெக்ட்)\b/i,
  dc: /\b(?:delivery\s*challan|challan|dc|டெலிவரி\s*சலான்|சலான்)\b/i,
  invoice: /\b(?:invoice|invoices|bill|billing|inv|இன்வாய்ஸ்|பில்)\b/i,
};

export interface PipelineBox {
  id: string;
  name: string;
  nameTa: string;
  icon: string;
  color: string;
  bg: string;
  border: string;
  isNewOnly?: boolean;
  sourceStageId: string | null;
  sourceStageName: string | null;
  sourceStageNameTa: string | null;
  fields: Array<{
    key: string;
    label: string;
    labelTa: string;
    icon: string;
    required: boolean;
    example: string;
    /** the answers the real form offers in a drop-down */
    options?: string[];
  }>;
}

export const PIPELINE_8_BOXES: PipelineBox[] = [
  {
    id: 'enquiry',
    name: 'Enquiry',
    nameTa: 'என்குயரி',
    icon: '📥',
    color: 'text-blue-700',
    bg: 'bg-blue-50/90 hover:bg-blue-100',
    border: 'border-blue-200',
    isNewOnly: true,
    sourceStageId: null,
    sourceStageName: null,
    sourceStageNameTa: null,
    // the Enquiry form: Company, Product Name, Qty, Remarks
    fields: [
      { key: 'customer', label: 'Company', labelTa: 'கம்பெனி', icon: '🏢', required: true, example: 'Apple Tech' },
      { key: 'part_name', label: 'Product Name', labelTa: 'பாகம் பெயர்', icon: '⚙️', required: true, example: 'Flicker' },
      { key: 'quantity', label: 'Qty', labelTa: 'அளவு', icon: '🔢', required: true, example: '50' },
      { key: 'remarks', label: 'Remarks', labelTa: 'குறிப்பு', icon: '📝', required: false, example: 'Tolerance +/-0.02' },
    ],
  },
  {
    id: 'quotation',
    name: 'Quotation',
    nameTa: 'கொட்டேஷன்',
    icon: '📜',
    color: 'text-slate-700',
    bg: 'bg-slate-50/90 hover:bg-slate-100',
    border: 'border-slate-200',
    isNewOnly: false,
    sourceStageId: 'enquiry',
    sourceStageName: 'Enquiry',
    sourceStageNameTa: 'என்குயரி',
    // the quotation's product line (qty, unit price, discount, GST), its validity and terms, and the additional notes
    fields: [
      { key: 'quantity', label: 'Qty', labelTa: 'அளவு', icon: '🔢', required: false, example: '50' },
      { key: 'price', label: 'Unit Price', labelTa: 'யூனிட் விலை', icon: '💵', required: true, example: '₹120 / piece' },
      { key: 'discount', label: 'Discount %', labelTa: 'தள்ளுபடி %', icon: '🏷️', required: false, example: '0' },
      { key: 'gst', label: 'GST %', labelTa: 'GST %', icon: '🧾', required: false, example: '18' },
      { key: 'validity', label: 'Valid For', labelTa: 'செல்லுபடியாகும் காலம்', icon: '📅', required: false, example: '30 Days' },
      { key: 'payment_terms', label: 'Payment Terms', labelTa: 'கட்டண விதிமுறைகள்', icon: '📝', required: false, example: '30 Days Net' },
      { key: 'remarks', label: 'Additional Notes', labelTa: 'குறிப்பு', icon: '📋', required: false, example: 'Delivery in 10 days' },
    ],
  },
  {
    id: 'sales_order',
    name: 'Sales Order',
    nameTa: 'சேல்ஸ் ஆர்டர்',
    icon: '📦',
    color: 'text-emerald-700',
    bg: 'bg-emerald-50/90 hover:bg-emerald-100',
    border: 'border-emerald-200',
    isNewOnly: false,
    sourceStageId: 'quotation',
    sourceStageName: 'Quotation',
    sourceStageNameTa: 'கொட்டேஷன்',
    // the Sales Order form: Order Date, Delivery Date, PO No, and the product's Qty, Unit Price (Rs) and GST %
    fields: [
      { key: 'po_no', label: 'PO No', labelTa: 'PO எண்', icon: '📄', required: false, example: 'PO-2026-88' },
      { key: 'order_date', label: 'Order Date', labelTa: 'ஆர்டர் தேதி', icon: '📆', required: false, example: 'today' },
      { key: 'delivery_date', label: 'Delivery Date', labelTa: 'டெலிவரி தேதி', icon: '📅', required: false, example: '15 Nov 2026' },
      { key: 'quantity', label: 'Qty', labelTa: 'அளவு', icon: '🔢', required: false, example: '50' },
      { key: 'price', label: 'Unit Price (₹)', labelTa: 'யூனிட் விலை', icon: '💰', required: false, example: '₹120' },
      { key: 'gst', label: 'GST %', labelTa: 'GST %', icon: '🧾', required: false, example: '18' },
    ],
  },
  {
    id: 'inward',
    name: 'Inward',
    nameTa: 'இன்வார்ட்',
    icon: '🏭',
    color: 'text-amber-700',
    bg: 'bg-amber-50/90 hover:bg-amber-100',
    border: 'border-amber-200',
    isNewOnly: false,
    sourceStageId: 'sales_order',
    sourceStageName: 'Sales Order',
    sourceStageNameTa: 'சேல்ஸ் ஆர்டர்',
    // the Inward form: Category, Company, Inward Date, Reference No., and the part's Qty, Price, Disc %, GST %, Remarks
    fields: [
      { key: 'category', label: 'Category', labelTa: 'வகை', icon: '🗂️', required: true, example: 'CUSTOMER DC', options: ['CUSTOMER DC', 'NO DC', 'NEW PART', 'GOODS PURCHASE', 'SERVICE PURCHASE', 'EXPENSES'] },
      { key: 'inward_date', label: 'Inward Date', labelTa: 'இன்வார்ட் தேதி', icon: '📆', required: true, example: 'today' },
      { key: 'reference_no', label: 'Reference No.', labelTa: 'ரெஃபரன்ஸ் எண்', icon: '📄', required: false, example: 'DC-5021' },
      { key: 'quantity', label: 'Qty', labelTa: 'அளவு', icon: '🔢', required: true, example: '50' },
      { key: 'price', label: 'Price', labelTa: 'விலை', icon: '💰', required: true, example: '₹120' },
      { key: 'discount', label: 'Disc %', labelTa: 'தள்ளுபடி %', icon: '🏷️', required: false, example: '0' },
      { key: 'gst', label: 'GST %', labelTa: 'GST %', icon: '🧾', required: false, example: '18' },
      { key: 'remarks', label: 'Remarks', labelTa: 'குறிப்பு', icon: '📝', required: false, example: 'Aluminium 6061' },
    ],
  },
  {
    id: 'finished_goods',
    name: 'Finished Goods',
    nameTa: 'ஃபினிஷ்ட் கூட்ஸ்',
    icon: '✅',
    color: 'text-teal-700',
    bg: 'bg-teal-50/90 hover:bg-teal-100',
    border: 'border-teal-200',
    isNewOnly: false,
    sourceStageId: 'inward',
    sourceStageName: 'Inward',
    sourceStageNameTa: 'இன்வார்ட்',
    // the Finished Goods form: how many finished, which warehouse, batch, QC
    fields: [
      { key: 'quantity', label: 'Finished Qty', labelTa: 'முடிக்கப்பட்ட அளவு', icon: '🔢', required: true, example: '50' },
      { key: 'location', label: 'Warehouse / Bin', labelTa: 'வேர்ஹவுஸ் / இடம்', icon: '📍', required: false, example: 'Main Store, Rack 2' },
      { key: 'batch_no', label: 'Batch / Lot No', labelTa: 'பேட்ச் எண்', icon: '🏷️', required: false, example: 'BATCH-01' },
      { key: 'remarks', label: 'QC Status', labelTa: 'QC தரம்', icon: '📝', required: false, example: 'Passed 100%' },
    ],
  },
  {
    id: 'rejected',
    name: 'Rejected',
    nameTa: 'ரிஜெக்டட்',
    icon: '⚠️',
    color: 'text-rose-700',
    bg: 'bg-rose-50/90 hover:bg-rose-100',
    border: 'border-rose-200',
    isNewOnly: false,
    sourceStageId: 'inward',
    sourceStageName: 'Inward / Production',
    sourceStageNameTa: 'இன்வார்ட் / தயாரிப்பு',
    fields: [
      { key: 'quantity', label: 'Rejected Quantity', labelTa: 'ரிஜெக்ட் அளவு', icon: '🔢', required: true, example: '2' },
      { key: 'reason', label: 'Defect Reason', labelTa: 'காரணம்', icon: '❌', required: true, example: 'Dimension oversize' },
      { key: 'disposition', label: 'Action / Disposition', labelTa: 'நடவடிக்கை', icon: '🛠️', required: false, example: 'Scrap', options: ['Scrap', 'Rework', 'Return to vendor', 'Use as is'] },
    ],
  },
  {
    id: 'dc',
    name: 'Delivery Challan',
    nameTa: 'டெலிவரி சலான்',
    icon: '🚚',
    color: 'text-slate-700',
    bg: 'bg-slate-50/90 hover:bg-slate-100',
    border: 'border-slate-200',
    isNewOnly: false,
    sourceStageId: 'finished_goods',
    sourceStageName: 'Finished Goods',
    sourceStageNameTa: 'ஃபினிஷ்ட் கூட்ஸ்',
    // the Delivery Challan form: Qty, Vehicle No, E-way bill, PO number, Place of supply, Packaging details, Notes
    fields: [
      { key: 'quantity', label: 'Qty', labelTa: 'அளவு', icon: '🔢', required: true, example: '50' },
      { key: 'vehicle_no', label: 'Vehicle No', labelTa: 'வாகன எண்', icon: '🚛', required: false, example: 'TN-37-AB-1234' },
      { key: 'eway_bill', label: 'E-way bill', labelTa: 'இ-வே பில்', icon: '📃', required: false, example: '3412 0000 1234' },
      { key: 'po_no', label: 'PO number', labelTa: 'PO எண்', icon: '📄', required: false, example: 'PO-2026-88' },
      { key: 'place_of_supply', label: 'Place of supply', labelTa: 'சப்ளை இடம்', icon: '📍', required: false, example: 'Tamil Nadu' },
      { key: 'packaging', label: 'Packaging details', labelTa: 'பேக்கிங்', icon: '📦', required: false, example: '2 boxes' },
      { key: 'remarks', label: 'Notes', labelTa: 'குறிப்பு', icon: '📝', required: false, example: 'By direct tempo' },
    ],
  },
  {
    id: 'invoice',
    name: 'Invoice',
    nameTa: 'இன்வாய்ஸ்',
    icon: '🧾',
    color: 'text-cyan-700',
    bg: 'bg-cyan-50/90 hover:bg-cyan-100',
    border: 'border-cyan-200',
    isNewOnly: false,
    sourceStageId: 'dc',
    sourceStageName: 'Delivery Challan',
    sourceStageNameTa: 'டெலிவரி சலான்',
    // the Invoice form: Document type, invoice date, and the billed Qty, rate and GST % (the system works out the tax and the total)
    fields: [
      { key: 'doc_type', label: 'Document type', labelTa: 'ஆவண வகை', icon: '🧾', required: false, example: 'Sales Invoice', options: ['Sales Invoice', 'Proforma Invoice', 'Credit Note'] },
      { key: 'invoice_date', label: 'Invoice Date', labelTa: 'இன்வாய்ஸ் தேதி', icon: '📆', required: false, example: 'today' },
      { key: 'quantity', label: 'Qty', labelTa: 'அளவு', icon: '🔢', required: false, example: '50' },
      { key: 'price', label: 'Rate (₹ per piece)', labelTa: 'விலை (ஒரு பீஸ்)', icon: '💰', required: true, example: '₹120' },
      { key: 'gst', label: 'GST %', labelTa: 'GST %', icon: '🧾', required: false, example: '18' },
      { key: 'due_date', label: 'Payment Due Date', labelTa: 'செலுத்த வேண்டிய தேதி', icon: '📅', required: false, example: '30 days' },
    ],
  },
];

/**
 * Wake word: "Hi Raaju", "Hey Raaju", "Ey Raaju" (or "Hello CNC"), "Hi C N C", "வணக்கம் சிஎன்சி" ... The speech engine often writes CNC as "see and see",
 * "science", "C N C" or "cmc", so those are accepted too. Returns what was said after the wake word.
 * (No \b here: it does not work next to Tamil letters, so spaces / end of text are used instead.)
 */
const WAKE_GREET = '(?:hello|hallo|helo|hullo|hey|hi|hai|ey|ay|aye|eh|yo|ok|okay|ஹலோ|ஹாய்|ஹெலோ|வணக்கம்)';
const WAKE_NAME = '(?:c\\s*n\\s*c|cnc|c\\s*and\\s*c|see\\s*and\\s*see|see\\s*n\\s*see|seen\\s*see|sin\\s*see|sien\\s*see|sience|science|sienci|cmc|cfc|snc|cnn|csc|சி\\s*என்\\s*சி|சிஎன்சி|சிஎன்ஸி|சீ\\s*என்\\s*சீ|r\\s*a+\\s*j+\\s*[ou]+|r\\s*a+\\s*j+\\s*a+|r\\s*a+\\s*z+\\s*h*\\s*[ou]+|ராஜு|ராஜூ|ராஜா|ராசு)';
const WAKE_ONLY = '(?:r\\s*a+\\s*j+\\s*[ou]+|ராஜு|ராஜூ|ராசு|c\\s*n\\s*c|cnc|சி\\s*என்\\s*சி|சிஎன்சி|சிஎன்ஸி)';
const WAKE_AFTER_GREET = new RegExp(`(?:^|\\s)${WAKE_GREET}\\s+${WAKE_NAME}(?=\\s|$)\\s*(.*)$`, 'iu');
const WAKE_ALONE = new RegExp(`^${WAKE_ONLY}(?=\\s|$)\\s*(.*)$`, 'iu');
export function checkWakeWord(raw: string): { matched: boolean; trailing: string } {
  if (!raw) return { matched: false, trailing: '' };
  const clean = raw
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[.,/#!$%^*;:{}=\-_'"()?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const m = WAKE_AFTER_GREET.exec(clean) || WAKE_ALONE.exec(clean);
  if (!m) {
    // Last resort: a greeting followed by up to three sounds that read like "C-N-C" however the engine spelled them
    // ("seen see", "sen sea", "see and see", "sin si").
    const toks = clean.split(' ');
    const greet = new RegExp(`^${WAKE_GREET}$`, 'iu');
    const phon = /^(?:c|s|se+|sea|si+|ci)(?:n|and|en|in|an|nd|end)(?:c|s|se+|sea|si+|ci|ck|k)$/;
    for (let i = 0; i < toks.length - 1; i++) {
      if (!greet.test(toks[i])) continue;
      for (let n = 1; n <= 3 && i + n < toks.length; n++) {
        if (phon.test(toks.slice(i + 1, i + 1 + n).join(''))) return { matched: true, trailing: toks.slice(i + 1 + n).join(' ') };
      }
    }
    return { matched: false, trailing: '' };
  }
  // The command after the wake word is taken from what was really said, so capitals and punctuation
  // ("A-1 Tools Pvt. Ltd") survive: find the shortest run of words that already contains the wake phrase.
  const words = raw.trim().split(/\s+/);
  for (let k = 1; k <= Math.min(words.length, 8); k++) {
    const head = words.slice(0, k).join(' ').toLowerCase().replace(/&/g, ' and ').replace(/[.,/#!$%^*;:{}=\-_'"()?]/g, ' ').replace(/\s+/g, ' ').trim();
    if (WAKE_AFTER_GREET.test(head) || WAKE_ALONE.test(head)) return { matched: true, trailing: words.slice(k).join(' ').replace(/^[\s,.!?;:-]+/, '').trim() };
  }
  return { matched: true, trailing: (m[1] || '').trim() };
}

/** Requests microphone permission via getUserMedia */
async function requestMicPermission(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      return true;
    }
  } catch (err) {
    console.warn('Microphone permission request:', err);
  }
  return false;
}

/** Plays a two-tone synth chime when wake word is detected */
function playWakeChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(587.33, now); // D5
    gain1.gain.setValueAtTime(0.2, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.15);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(880, now + 0.12); // A5
    gain2.gain.setValueAtTime(0.25, now + 0.12);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.12);
    osc2.stop(now + 0.35);
  } catch {
    // Ignore audio autoplay errors
  }
}

interface Msg {
  id: number;
  role: 'user' | 'ai';
  text: string;
  rows?: string[];
  /** A stage picked by voice or click: the records that can move into it and the details to fill. */
  guide?: { box: PipelineBox; cards: PipelineItem[] };
  go?: { path: string; label: string };
  error?: boolean;
}
interface Wizard {
  box: PipelineBox;
  /** the record being moved (null for a new enquiry) */
  source: PipelineItem | null;
  index: number;
  answers: Record<string, string | number>;
  /** values that came with the record (for example its quantity): "same" keeps them */
  prefill: Record<string, string | number>;
  /** details already answered or skipped */
  done: string[];
  phase: 'ask' | 'review';
}
interface Awaiting {
  intent: Intent;
  params: Params;
  preview: Preview;
}
let seq = 0;

async function authHeaders() {
  const { data } = await supabase.auth.getSession();
  return {
    Authorization: `Bearer ${data.session?.access_token ?? ''}`,
    apikey: String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? ''),
    'content-type': 'application/json',
  };
}

/** Fallback to edge function if deployed */
async function understandRemote(
  message: string,
  lang: Lang,
  page: string,
  pending: Pending | null,
  history: Msg[]
): Promise<Understood | null> {
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify({
        copilot: {
          message,
          lang,
          page,
          pending,
          today: new Date().toISOString().slice(0, 10),
          history: history.slice(-6).map((m) => ({ role: m.role === 'ai' ? 'assistant' : 'user', text: m.text })),
        },
      }),
    });
    if (!res.ok) return null;
    const j = await res.json();
    const intent = String(j.intent ?? 'unknown') as Intent;
    const params = (j.params && typeof j.params === 'object' ? j.params : {}) as Params;
    return { intent, params, missing: missingOf(intent, params), reply: String(j.reply ?? '') };
  } catch {
    return null;
  }
}

// Set once the server function turns out not to be deployed, so every spoken detail does not wait on a request that cannot work.
let remoteExtractUnavailable = false;

/** Uses the OpenAI key kept in Supabase (through the help-assistant function) to sort spoken details into a stage's fields. */
async function extractStageRemote(
  stageId: string,
  stageName: string,
  message: string,
  fields: Array<{ key: string; label: string }>
): Promise<Record<string, any> | null> {
  if (remoteExtractUnavailable) return null;
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify({ extract: { stage: stageId, stageName, message, fields, today: new Date().toISOString().slice(0, 10) } }),
    });
    if (res.status === 404) { remoteExtractUnavailable = true; return null; }
    if (!res.ok) return null;
    const j = await res.json();
    return j && typeof j.fields === 'object' && j.fields ? j.fields : null;
  } catch {
    return null;
  }
}

async function askHelp(question: string, page: string, pageTitle: string, lang: Lang): Promise<string> {
  try {
    const res = await fetch(ENDPOINT, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ question, page, pageTitle, lang, history: [] }) });
    if (res.ok && res.body) {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let text = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() ?? '';
        for (const p of parts) {
          const line = p.replace(/^data:\s*/, '');
          try {
            const o = JSON.parse(line);
            if (o.t) text += o.t;
          } catch { /* partial */ }
        }
      }
      if (text.trim()) return text.trim();
    }
  } catch { /* use notes */ }
  return offlineAnswer(question, page, lang);
}

const YES = /^(yes|y|ok|okay|confirm|sure|go ahead|do it|aamam|aama|seri|sari|சரி|ஆம்|ஆமாம்)\b/i;
const NO = /^(no|n|cancel|stop|don'?t|venam|vendam|illa|இல்லை|வேண்டாம்)\b/i;

export interface CopilotProps {
  /** Render inline inside Adviser instead of as a floating popup. */
  embedded?: boolean;
  /** Synced language from Adviser when embedded. */
  externalLang?: Lang;
  /** Synced voice-reply toggle from Adviser when embedded. */
  externalSpeak?: boolean;
  /** Optional command handed off from Adviser's Ask tab to execute immediately. */
  initialCommand?: string | null;
  onCommandConsumed?: () => void;
}

export function Copilot({
  embedded = false,
  externalLang,
  externalSpeak,
  initialCommand,
  onCommandConsumed,
}: CopilotProps = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { company, canDo } = useAuth();
  const [open, setOpen] = useState(embedded);
  // The standby pill can be dragged anywhere on the screen; the place is remembered in this browser.
  const [pillPos, setPillPos] = useState<{ x: number; y: number } | null>(() => {
    try { const v = JSON.parse(localStorage.getItem('coworker-pill-pos') || 'null'); return v && typeof v.x === 'number' && typeof v.y === 'number' ? v : null; } catch { return null; }
  });
  const pillDrag = useRef<{ dx: number; dy: number; sx: number; sy: number; moved: boolean } | null>(null);
  // The Co-worker panel can be dragged bigger or smaller by its top-right corner (a little bigger than before by default).
  const panelSize = useResizable('coworker-panel-size', { w: 496, h: 640 }, { w: 340, h: 380 });
  const pillMoved = useRef(false);
  const wakeRef = useRef<() => Promise<void>>(async () => {});
  const pillPosRef = useRef(pillPos); pillPosRef.current = pillPos;
  const [lang, setLang] = useState<Lang>(() => externalLang ?? readLang());
  const [speak, setSpeak] = useAiVoice('coworker');   // off until switched on
  useEffect(() => {
    if (embedded && externalLang) setLang(externalLang);
  }, [embedded, externalLang]);
  useEffect(() => {
    if (embedded && typeof externalSpeak === 'boolean') setSpeak(externalSpeak);
  }, [embedded, externalSpeak, setSpeak]);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [awaiting, setAwaiting] = useState<Awaiting | null>(null);

  // Active 8-Box Stage Selection (Enquiry, Sales Order, Inward, etc.)
  const [activeAddStage, setActiveAddStage] = useState<string | null>(null);
  const activeAddStageRef = useRef<string | null>(null);
  activeAddStageRef.current = activeAddStage;

  // Selected Card from Previous Stage for Stage Transition (e.g. Quotation to advance to Sales Order)
  const [selectedSourceCard, setSelectedSourceCard] = useState<PipelineItem | null>(null);
  const selectedSourceCardRef = useRef<PipelineItem | null>(null);
  // What has been said so far for the stage being filled: several sentences add up until every required detail is in.
  const stageDraftRef = useRef<Record<string, any>>({});
  selectedSourceCardRef.current = selectedSourceCard;

  // The guided entry: one question at a time for the chosen stage, then a check of everything before it is saved.
  const [wizard, setWizardState] = useState<Wizard | null>(null);
  const wizardRef = useRef<Wizard | null>(null);
  const setWizard = useCallback((w: Wizard | null) => { wizardRef.current = w; setWizardState(w); }, []);

  // Transition Preview before Confirmation (Source Card + Target Stage + Extra Fields)
  const [transitionPreview, setTransitionPreview] = useState<{
    sourceCard: PipelineItem;
    targetBox: PipelineBox;
    extraFields: Record<string, any>;
  } | null>(null);

  // Last extracted stage preview before save (for new enquiry)
  const [extractedPreview, setExtractedPreview] = useState<{
    stage: PipelineBox;
    fields: Record<string, any>;
  } | null>(null);

  // Microphones and listening state
  const recRef = useRef<any>(null);
  const [speechLang, setSpeechLang] = useState<'en-IN' | 'ta-IN'>(() => {
    try {
      const saved = localStorage.getItem('argus.copilot.speechLang');
      if (saved === 'ta-IN' || saved === 'en-IN') return saved;
    } catch {}
    return 'en-IN'; // Default Indian English: recognizes English BI stage names and numbers accurately
  });
  const speechLangRef = useRef<'en-IN' | 'ta-IN'>('en-IN');
  speechLangRef.current = speechLang;
  const [micMuted, setMicMuted] = useState(false);
  const micMutedRef = useRef(false);
  micMutedRef.current = micMuted;
  const [micError, setMicError] = useState<string | null>(null);
  const [speechStatusText, setSpeechStatusText] = useState<string>('Ready');
  const [showMicTester, setShowMicTester] = useState(false);
  const [micTestRunning, setMicTestRunning] = useState(false);
  const [micTestVol, setMicTestVol] = useState(0);
  const [micTestDevice, setMicTestDevice] = useState<string>('');
  const [micTestResult, setMicTestResult] = useState<{ hwOk: boolean; peakVol: number; speechHeard: string; error?: string } | null>(null);
  const speakingRef = useRef(false);
  const otherModeActiveRef = useRef(false);
  const autoSubmitTimerRef = useRef<any>(null);
  const openRef = useRef(open);
  openRef.current = open;

  // OpenAI / linked AI settings state
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState(() => getOpenAIApiKey());
  const [hasApiKey, setHasApiKey] = useState(() => Boolean(getActiveProvider() || getOpenAIApiKey()));
  useEffect(() => {
    const sync = () => {
      setApiKeyInput(getOpenAIApiKey());
      if (getActiveProvider() || getOpenAIApiKey()) setHasApiKey(true);
      else void serverAiReady().then(setHasApiKey);
    };
    window.addEventListener(AI_PROVIDERS_EVENT, sync);
    // Built-in AI as the Default: online understanding works too when the server's AI is switched on
    if (!getActiveProvider() && !getOpenAIApiKey()) void serverAiReady().then((ok) => { if (ok) setHasApiKey(true); });
    return () => window.removeEventListener(AI_PROVIDERS_EVENT, sync);
  }, []);

  // Pipeline summary list
  const [pipelineCards, setPipelineCards] = useState<PipelineItem[]>([]);
  const pipelineCardsRef = useRef<PipelineItem[]>([]);
  pipelineCardsRef.current = pipelineCards;
  const [loadingPipeline, setLoadingPipeline] = useState(false);
  const [showCardsDrawer, setShowCardsDrawer] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);   // the ⋯ menu: languages, voice, pipeline cards, mic test, AI key
  const menuRef = useClickAway<HTMLDivElement>(menuOpen, () => setMenuOpen(false));
  const [cardFilter, setCardFilter] = useState<string>('all');
  const [cardSearch, setCardSearch] = useState('');

  const endRef = useRef<HTMLDivElement>(null);
  const SR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;
  const ta = lang === 'ta';
  const L = useCallback((en: string, tm: string) => (ta ? tm : en), [ta]);

  // Toggle speech recognition language between Indian English and Tamil
  const toggleSpeechLang = useCallback(() => {
    const next = speechLang === 'en-IN' ? 'ta-IN' : 'en-IN';
    setSpeechLang(next);
    speechLangRef.current = next;
    try { localStorage.setItem('argus.copilot.speechLang', next); } catch {}
    { const old = recRef.current; recRef.current = null; if (old) { try { old.onend = null; old.abort(); } catch {} } }
    setListening(false);
    setTimeout(() => {
      startRecognitionRef.current();
    }, 200);
  }, [speechLang]);

  // Request browser microphone permission without holding conflicting hardware audio stream
  const requestMicPermission = useCallback(async (): Promise<boolean> => {
    try {
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        // Release hardware track immediately so webkitSpeechRecognition has exclusive access
        stream.getTracks().forEach((t) => t.stop());
        setMicError(null);
        return true;
      }
    } catch (err: any) {
      console.warn('Microphone permission request error:', err);
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setMicError(L(
          'Microphone permission blocked. Please allow mic in browser address bar (lock icon).',
          'மைக் அனுமதி தடுக்கப்பட்டுள்ளது. உலாவி முகவரிப் பட்டியில் அனுமதிக்கவும்.'
        ));
      }
    }
    return false;
  }, [L]);

  // Interactive Microphone Hardware & Speech Diagnostics Tool
  const runMicTest = useCallback(async () => {
    setShowMicTester(true);
    setMicTestRunning(true);
    setMicTestResult(null);
    setMicTestVol(0);
    setMicTestDevice('Checking audio device...');

    if (recRef.current) {
      try { recRef.current.abort(); } catch {}
      recRef.current = null;
    }
    setListening(false);

    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let animId: number | null = null;
    let peak = 0;
    let heardText = '';
    let speechErr = '';

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone API not supported in this browser.');
      }

      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const tracks = stream.getAudioTracks();
      const devName = tracks[0]?.label || 'Default Windows Microphone';
      setMicTestDevice(devName);

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
        if (audioCtx.state === 'suspended') void audioCtx.resume();
        const src = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);

        const poll = () => {
          analyser.getByteFrequencyData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i];
          const avg = sum / buf.length;
          const cur = Math.min(100, Math.round((avg / 128) * 100));
          if (cur > peak) peak = cur;
          setMicTestVol(cur);
          animId = requestAnimationFrame(poll);
        };
        animId = requestAnimationFrame(poll);
      }

      // Test Speech Recognition simultaneously
      if (SR) {
        try {
          const testRec = new SR();
          testRec.lang = speechLangRef.current;
          testRec.interimResults = true;
          testRec.continuous = false;
          testRec.onresult = (ev: any) => {
            const tr = ev.results[0]?.[0]?.transcript || '';
            if (tr) heardText = tr;
          };
          testRec.onerror = (ev: any) => {
            speechErr = ev.error || 'speech error';
          };
          testRec.start();
          setTimeout(() => {
            try { testRec.stop(); } catch {}
          }, 3500);
        } catch (e: any) {
          speechErr = e.message || 'speech init failed';
        }
      }

      // 4-second test duration
      await new Promise((resolve) => setTimeout(resolve, 4000));
    } catch (err: any) {
      speechErr = err.message || 'Permission denied';
    } finally {
      if (animId) cancelAnimationFrame(animId);
      if (audioCtx) {
        try { audioCtx.close(); } catch {}
      }
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      setMicTestRunning(false);
      setMicTestVol(0);
      setMicTestResult({
        hwOk: peak > 4,
        peakVol: peak,
        speechHeard: heardText,
        error: speechErr,
      });

      // Resume regular recognition loop after diagnostic
      setTimeout(() => {
        if (!micMutedRef.current) {
          startRecognitionRef.current();
        }
      }, 300);
    }
  }, [SR]);

  const page = location.pathname;
  const pageTitle = useMemo(() => {
    try {
      const b = getBreadcrumbs(page.replace(/^\//, ''));
      return b[b.length - 1]?.label ?? '';
    } catch {
      return '';
    }
  }, [page]);

  const ctx: ActionCtx = useMemo(() => ({
    companyId: company?.id ?? null,
    canDo: canDo as ActionCtx['canDo'],
  }), [company?.id, canDo]);

  // Load pipeline cards
  const loadPipeline = useCallback(async () => {
    setLoadingPipeline(true);
    try {
      const cards = await fetchPipelineSummary(company?.id ?? null);
      setPipelineCards(cards);
    } catch (e) {
      console.warn('Failed to load pipeline cards:', e);
    } finally {
      setLoadingPipeline(false);
    }
  }, [company?.id]);

  useEffect(() => {
    if (open) {
      void loadPipeline();
    }
  }, [open, loadPipeline]);

  // Listen to open events (standalone mode only)
  useEffect(() => {
    if (embedded) return;
    const on = (e: Event) => {
      const want = (e as CustomEvent<{ on?: boolean }>).detail?.on;
      if (want === true) { void wakeRef.current(); return; }
      setOpen((o) => (typeof want === 'boolean' ? want : !o));
    };
    window.addEventListener('argus:copilot', on);
    return () => window.removeEventListener('argus:copilot', on);
  }, [embedded]);

  useEffect(() => {
    if (embedded) return;
    if (open) takeFloor('coworker'); else releaseFloor('coworker');
  }, [open, embedded]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs, awaiting, busy, extractedPreview, activeAddStage]);

  // ---- Microphone state shared by the listener below. ONE recogniser may run at a time.
  const startRecognitionRef = useRef<() => void>(() => {});
  const restartTimerRef = useRef<any>(null);
  const pausedByRef = useRef<Set<string>>(new Set());   // other assistant modes that need the microphone
  const startedOnceRef = useRef(false);                 // the first click has happened, listening may start
  const haltedRef = useRef(false);                      // stopped on purpose after repeated errors (a click restarts it)
  const netFailRef = useRef(0);
  const lastSpokenRef = useRef('');
  const busyRef = useRef(false);

  const abortRec = useCallback(() => {
    clearTimeout(restartTimerRef.current);
    const r = recRef.current;
    recRef.current = null;
    if (r) { try { r.onend = null; r.onresult = null; r.onerror = null; r.abort(); } catch { /* ignore */ } }
  }, []);
  const scheduleRestart = useCallback((ms: number) => {
    clearTimeout(restartTimerRef.current);
    restartTimerRef.current = setTimeout(() => startRecognitionRef.current(), ms);
  }, []);

  // Adviser and Teaching use the microphone / speakers too: Co-worker steps aside while they run, then resumes.
  useEffect(() => {
    if (embedded) return;
    const handleMode = (e: Event) => {
      const d = (e as CustomEvent<{ mode: string; on: boolean }>).detail;
      if (!d || d.mode === 'coworker') return;
      if (d.on) {
        pausedByRef.current.add(d.mode);
        abortRec();
        setListening(false);
        setOpen(false);   // one AI at a time: Co-worker stops working while another AI runs
      } else if (pausedByRef.current.delete(d.mode) && pausedByRef.current.size === 0 && startedOnceRef.current) {
        scheduleRestart(500);
      }
    };
    // a microphone try-out (Link AI APIs, Train, Speak to fill) needs the microphone alone for a moment
    const handleHold = (e: Event) => {
      const on = !!(e as CustomEvent<{ on: boolean }>).detail?.on;
      if (on) { pausedByRef.current.add('mic-test'); abortRec(); setListening(false); }
      else if (pausedByRef.current.delete('mic-test') && pausedByRef.current.size === 0 && startedOnceRef.current) scheduleRestart(500);
    };
    window.addEventListener('argus:mode', handleMode);
    window.addEventListener(MIC_HOLD_EVENT, handleHold);
    return () => { window.removeEventListener('argus:mode', handleMode); window.removeEventListener(MIC_HOLD_EVENT, handleHold); };
  }, [abortRec, scheduleRestart, embedded]);

  // Forward refs for closures
  const submitRef = useRef<(raw: string) => Promise<void>>(async () => {});
  const handleWakeActivationRef = useRef<(trailing?: string) => void>(() => {});

  const currentSpeakingTextRef = useRef<string>('');

  // Safe voice output without destroying continuous recognition
  const speakText = useCallback((text: string, onDone?: () => void) => {
    if (!speak || !text) {
      onDone?.();
      return;
    }
    speakingRef.current = true;
    currentSpeakingTextRef.current = text.toLowerCase();
    lastSpokenRef.current = text.toLowerCase();

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      // 400ms acoustic echo cooldown so speaker output dies down before mic unblocks
      setTimeout(() => {
        speakingRef.current = false;
        currentSpeakingTextRef.current = '';
        onDone?.();
      }, 400);
    };

    // Safety timeout in case speech engine hangs
    // (say() always ends; this only guards a hang. The natural voice fetches each sentence before speaking, so it needs room.)
    const safetyMs = Math.min(90000, Math.max(12000, text.length * 160));
    const safetyTimer = setTimeout(cleanup, safetyMs);

    say(
      text,
      () => {
        clearTimeout(safetyTimer);
        cleanup();
      },
      undefined,
      'coworker'
    );
  }, [speak]);

  const add = useCallback((m: Omit<Msg, 'id'>, speakIt = true, onDoneSpeaking?: () => void) => {
    setMsgs((x) => [...x, { ...m, id: ++seq }]);
    if (speakIt && speak && m.role === 'ai' && m.text) {
      speakText(m.text, onDoneSpeaking);
    } else {
      onDoneSpeaking?.();
    }
  }, [speak, speakText]);

  // The records that can move into a stage: exactly what is in the previous stage on the board (nothing unrelated is shown).
  const getSourceCardsForStage = useCallback((box: PipelineBox, cards: PipelineItem[]): PipelineItem[] => {
    if (box.isNewOnly || !box.sourceStageId) return [];
    const FROM: Record<string, PipelineItem['type'][]> = {
      enquiry: ['enquiry'],
      quotation: ['quotation'],
      sales_order: ['sales_order'],
      inward: ['inward', 'sales_order'],
      finished_goods: ['sales_order', 'inward'],
      dc: ['dc'],
    };
    const types = FROM[box.sourceStageId.toLowerCase()] ?? [];
    return cards.filter((c) => types.includes(c.type));
  }, []);

  // What the assistant shows and says when a stage is picked: the records that can move into it (numbered, clickable)
  // and the details to speak, so the person never has to guess what to say next.
  const stageGuideMessage = useCallback((box: PipelineBox): Omit<Msg, 'id'> => {
    const cards = getSourceCardsForStage(box, pipelineCardsRef.current);
    const need = box.fields.filter((f) => f.required).map((f) => (ta ? f.labelTa : f.label)).join(', ');
    let text: string;
    if (box.isNewOnly) {
      text = L(
        `${box.name} - a new entry. Tell me these details in your voice and I will save them:`,
        `${box.nameTa} - புதிய பதிவு. இந்த விவரங்களை குரலில் சொல்லுங்கள், நான் சேமிக்கிறேன்:`
      );
    } else if (cards.length === 0) {
      text = L(
        `${box.name}: there is no ${box.sourceStageName} record on the board to move yet. New records are only added in Enquiry; add one there, move it up, and come back.`,
        `${box.nameTa}: நகர்த்த ${box.sourceStageNameTa} பதிவு இல்லை. புதிய பதிவு Enquiry-ல் மட்டுமே சேர்க்கப்படும்; அங்கே சேர்த்து, நகர்த்திவிட்டு வாருங்கள்.`
      );
    } else {
      text = L(
        `${box.name}: ${cards.length} ${box.sourceStageName} record${cards.length === 1 ? '' : 's'} on the board. Click one or say its number, and I will ask a few short questions. (New records are only added in Enquiry.)`,
        `${box.nameTa}: ${cards.length} ${box.sourceStageNameTa} பதிவுகள் உள்ளன. ஒன்றை கிளிக் செய்யவும் அல்லது எண்ணைச் சொல்லுங்கள், பிறகு சில சிறு கேள்விகள் கேட்கிறேன். (புதிய பதிவு Enquiry-ல் மட்டுமே.)`
      );
    }
    return { role: 'ai', text, guide: { box, cards } };
  }, [L, ta, getSourceCardsForStage]);

  // ---------------------------------------------------------------- guided entry
  const fieldLabel = useCallback((f: { label: string; labelTa: string }) => (ta ? f.labelTa : f.label), [ta]);
  const askField = useCallback((w: Wizard, i: number, lead?: string) => {
    const next: Wizard = { ...w, index: i, phase: 'ask' };
    setWizard(next);
    const f = next.box.fields[i];
    let q = questionFor(f, next.box.id, ta ? 'ta' : 'en');
    const pre = next.prefill[f.key];
    if (pre !== undefined && String(pre) !== '') q += L(` It is ${pre} now; say "same" to keep it.`, ` இப்போது ${pre}; அதே என்றால் "same" என்று சொல்லுங்கள்.`);
    add({ role: 'ai', text: `${lead ? `${lead} ` : ''}${q}` }, true);
  }, [add, L, ta, setWizard]);

  const showReview = useCallback((w: Wizard) => {
    const miss = missingHard(w.box.id, w.answers);
    if (miss.length) {
      const i = w.box.fields.findIndex((f) => f.key === miss[0]);
      askField(w, Math.max(0, i), L('This one cannot be left empty.', 'இதை காலியாக விட முடியாது.'));
      return;
    }
    setWizard({ ...w, phase: 'review' });
    add({ role: 'ai', text: L(
      'Please check the details on the screen. Say "yes" to save, or say "change" and the detail, for example "change quantity".',
      'திரையில் உள்ள விவரங்களைச் சரிபார்க்கவும். சேமிக்க "yes" என்று சொல்லுங்கள், மாற்ற "change quantity" போல் சொல்லுங்கள்.') }, true);
  }, [add, askField, L, setWizard]);

  const startWizard = useCallback((box: PipelineBox, source: PipelineItem | null) => {
    // what the form already knows: the record's quantity, rate, PO number, and today's date for the date boxes
    const today = new Date(); const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const prefill: Record<string, string | number> = prefillFor(box.id, source, todayIso);
    const w: Wizard = { box, source, index: 0, answers: { ...prefill }, prefill, done: [], phase: 'ask' };
    const n = box.fields.length;
    const intro = source
      ? L(`Selected #${source.refNo} for ${source.customer}. I will ask ${n} short questions; say "skip" for any you want to leave.`,
          `#${source.refNo} (${source.customer}) தேர்ந்தெடுக்கப்பட்டது. ${n} சிறு கேள்விகள் கேட்கிறேன்; வேண்டாததற்கு "skip" என்று சொல்லுங்கள்.`)
      : L(`New ${box.name}. I will ask ${n} short questions; say "skip" for any you want to leave.`,
          `புதிய ${box.nameTa}. ${n} சிறு கேள்விகள் கேட்கிறேன்; வேண்டாததற்கு "skip" என்று சொல்லுங்கள்.`);
    askField(w, 0, intro);
  }, [askField, L]);

  const finishWizard = useCallback(async () => {
    const w = wizardRef.current;
    if (!w) return;
    const miss = missingHard(w.box.id, w.answers);
    if (miss.length) { showReview(w); return; }
    setBusy(true);
    try {
      const res = w.box.isNewOnly || !w.source
        ? await saveStageRecord(w.box.id, w.answers, ctx)
        : await moveStageRecord(w.source, w.box.id, w.answers, ctx);
      if (res.ok) {
        setWizard(null);
        setSelectedSourceCard(null); selectedSourceCardRef.current = null;
        setActiveAddStage(null); activeAddStageRef.current = null;
        stageDraftRef.current = {};
        add({ role: 'ai', text: `✓ ${res.message}`, go: res.where }, true, () => {
          add({ role: 'ai', text: L('Which stage next?', 'அடுத்து எந்த stage?') }, true);
        });
        window.dispatchEvent(new CustomEvent('argus:data-changed'));
        void loadPipeline();
      } else {
        // it stays on the check screen so the detail can be corrected and saved again
        add({ role: 'ai', text: `⚠ ${res.message}`, error: true }, true);
      }
    } catch (err: any) {
      add({ role: 'ai', text: `⚠ ${err?.message ?? err}`, error: true });
    } finally {
      setBusy(false);
    }
  }, [ctx, add, L, loadPipeline, setWizard, showReview]);

  const cancelWizard = useCallback((quiet = false) => {
    setWizard(null);
    setSelectedSourceCard(null); selectedSourceCardRef.current = null;
    setActiveAddStage(null); activeAddStageRef.current = null;
    stageDraftRef.current = {};
    if (!quiet) add({ role: 'ai', text: L('Cancelled. Nothing was saved. Which stage would you like?', 'ரத்து செய்யப்பட்டது. எதுவும் சேமிக்கப்படவில்லை. எந்த stage வேண்டும்?') }, true);
  }, [add, L, setWizard]);

  /** Goes to the next detail that has not been answered yet (or to the check screen). */
  const advance = useCallback((w: Wizard) => {
    const fields = w.box.fields;
    for (let i = w.index + 1; i < fields.length; i++) if (!w.done.includes(fields[i].key)) { askField(w, i); return; }
    for (let i = 0; i < fields.length; i++) if (!w.done.includes(fields[i].key)) { askField(w, i); return; }
    showReview(w);
  }, [askField, showReview]);

  /** What the person said while a guided entry is open. Returns false when it is not for the guided entry. */
  const handleWizardInput = useCallback(async (text: string): Promise<boolean> => {
    const w = wizardRef.current;
    if (!w) return false;
    if (/^(?:change stage|switch stage|different stage|மாற்று)$/i.test(text.trim())) { cancelWizard(true); return false; }
    const fields = w.box.fields;
    const cmd = parseCommand(text, fields);
    const keyOf = (c: { edit: string }) => fields.findIndex((f) => f.key === c.edit);

    if (cmd === 'cancel') { cancelWizard(); return true; }

    if (w.phase === 'review') {
      if (cmd === 'save' || YES.test(text)) { await finishWizard(); return true; }
      if (NO.test(text)) { cancelWizard(); return true; }
      if (cmd === 'back') { askField(w, fields.length - 1); return true; }
      if (cmd && typeof cmd === 'object') { askField(w, keyOf(cmd)); return true; }
      const named = namedDetails(text, fields.map((f) => f.key));
      if (Object.keys(named).length) {
        const next = { ...w, answers: { ...w.answers, ...named }, done: Array.from(new Set([...w.done, ...Object.keys(named)])) };
        setWizard(next);
        add({ role: 'ai', text: L(`Updated: ${Object.entries(named).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(', ')}. Say "yes" to save.`, `மாற்றப்பட்டது. சேமிக்க "yes" என்று சொல்லுங்கள்.`) }, true);
        return true;
      }
      add({ role: 'ai', text: L('Say "yes" to save, "change" and a detail to correct something, or "cancel".', 'சேமிக்க "yes", திருத்த "change quantity" போல், அல்லது "cancel" என்று சொல்லுங்கள்.') }, true);
      return true;
    }

    if (cmd === 'back') { askField(w, w.index > 0 ? w.index - 1 : 0); return true; }
    if (cmd === 'save') { showReview(w); return true; }
    if (cmd && typeof cmd === 'object') { askField(w, keyOf(cmd)); return true; }

    const f = fields[w.index];
    // details named in the sentence ("quantity 50 and price 120") are taken for their own questions
    const named = namedDetails(text, fields.map((x) => x.key));
    if (Object.keys(named).length) {
      const next: Wizard = { ...w, answers: { ...w.answers, ...named }, done: Array.from(new Set([...w.done, ...Object.keys(named)])) };
      const said = Object.entries(named).map(([k, v]) => { const ff = fields.find((x) => x.key === k); return `${ff ? fieldLabel(ff) : k}: ${v}`; }).join(' · ');
      add({ role: 'ai', text: `✓ ${said}` }, false);
      if (next.done.includes(f.key)) advance(next); else askField(next, w.index);
      return true;
    }

    const ans = parseAnswer(f, text, w.prefill[f.key]);
    if (ans.kind === 'invalid') {
      add({ role: 'ai', text: ta ? ans.hintTa : ans.hint }, true);
      return true;
    }
    const answers = { ...w.answers };
    if (ans.kind === 'value') answers[f.key] = ans.value;
    else if (w.prefill[f.key] !== undefined) answers[f.key] = w.prefill[f.key];
    else delete answers[f.key];
    const next: Wizard = { ...w, answers, done: Array.from(new Set([...w.done, f.key])) };
    add({ role: 'ai', text: ans.kind === 'value' ? `✓ ${fieldLabel(f)}: ${ans.value}` : `➜ ${fieldLabel(f)}: ${ans.kind === 'keep' ? L('kept', 'அப்படியே') : L('skipped', 'தவிர்க்கப்பட்டது')}` }, false);
    advance(next);
    return true;
  }, [add, advance, askField, cancelWizard, fieldLabel, finishWizard, L, setWizard, showReview, ta]);

  // Handle stage selection (Step 1 -> Step 2)
  const selectStage = useCallback((stageId: string) => {
    const box = PIPELINE_8_BOXES.find((b) => b.id === stageId) || PIPELINE_8_BOXES[0];
    setActiveAddStage(box.id);
    activeAddStageRef.current = box.id;
    setSelectedSourceCard(null);
    selectedSourceCardRef.current = null;
    stageDraftRef.current = {};
    setTransitionPreview(null);
    setExtractedPreview(null);
    setWizard(null);

    // Only an enquiry is a new entry: its questions start at once. Every other stage moves a record that is already on the board.
    if (box.isNewOnly) { startWizard(box, null); return; }
    add(stageGuideMessage(box), true);
  }, [add, stageGuideMessage, startWizard, setWizard]);

  // Handle source card selection (Step 2A -> Step 2B): the questions for the chosen record start
  const selectSourceCard = useCallback((card: PipelineItem) => {
    setSelectedSourceCard(card);
    selectedSourceCardRef.current = card;
    stageDraftRef.current = {};
    setTransitionPreview(null);
    const targetBox = PIPELINE_8_BOXES.find((b) => b.id === activeAddStageRef.current);
    if (!targetBox) return;
    startWizard(targetBox, card);
  }, [startWizard]);

  // Execute stage move transition after confirmation
  const executeMoveTransition = useCallback(async () => {
    if (!transitionPreview) return;
    const { sourceCard, targetBox, extraFields } = transitionPreview;
    setBusy(true);
    try {
      const res = await moveStageRecord(sourceCard, targetBox.id, extraFields, ctx);
      setTransitionPreview(null);
      if (res.ok) {
        setSelectedSourceCard(null);
        selectedSourceCardRef.current = null;
        stageDraftRef.current = {};
        setActiveAddStage(null);
        activeAddStageRef.current = null;
      }
      // When it did not save, the stage and the chosen record stay: say the corrected detail and confirm again.

      add({
        role: 'ai',
        text: res.ok ? `✓ ${res.message}` : `⚠ ${res.message}`,
        go: res.where,
        error: !res.ok,
      }, true);

      window.dispatchEvent(new CustomEvent('argus:data-changed'));
      void loadPipeline();
    } catch (err: any) {
      add({ role: 'ai', text: `⚠ Error: ${err.message}`, error: true });
    } finally {
      setBusy(false);
    }
  }, [transitionPreview, ctx, add, loadPipeline]);

  // Opens the panel for the wake word (without speaking yet: the person may still be saying the command).
  const wakeOpen = useCallback(() => {
    playWakeChime();
    setMicMuted(false);
    micMutedRef.current = false;
    haltedRef.current = false;
    setMicError(null);
    greetedRef.current = true;
    if (!embedded) takeFloor('coworker');
    setOpen(true);
  }, [embedded]);

  // One recognition run = one utterance. Every handler checks `mine()`, so a late event from an old, aborted run can never
  // clear or restart the current one (that cross-talk is what used to stop the microphone hearing anything).
  const startRecognition = useCallback(() => {
    if (!SR || micMutedRef.current || haltedRef.current || pausedByRef.current.size > 0) return;
    if (recRef.current) return;   // already listening: never start a second recogniser

    // Waiting for "Raaju" all day stays with the browser's own recogniser; the microphone chosen in Link AI APIs listens
    // only while the panel is open, so nothing said around the computer is sent to a linked API.
    const Rec = (openRef.current && micRecognizer()) || SR;
    const r = new Rec();
    r.lang = speechLangRef.current;
    r.continuous = false;
    r.interimResults = true;
    r.maxAlternatives = 3;

    const startedAt = Date.now();
    let finalText = '';
    let interimText = '';
    let errored = '';
    let woke = false;
    let tainted = false;   // some of what was heard came while the assistant was talking: that is its own voice, not a command
    let wakeAlt: { matched: boolean; trailing: string } | null = null;
    let advCmd: 'open' | 'close' | 'fullscreen' | 'minimize' | 'mic_on' | 'mic_off' | null = null;   // "open Raju" / "close Raju" heard: for the Adviser
    let advQuery: string | undefined = undefined;
    const mine = () => recRef.current === r;
    const langName = () => (speechLangRef.current === 'ta-IN' ? 'Tamil' : 'English');

    r.onstart = () => {
      if (!mine()) return;
      startedOnceRef.current = true;
      setListening(true);
      setMicError(null);
      setSpeechStatusText(`Listening (${langName()})... say "Raaju" or "Raaju open"`);
    };

    r.onresult = (e: any) => {
      if (!mine() || pausedByRef.current.size > 0) return;
      netFailRef.current = 0;
      let fin = '';
      let inter = '';
      for (let i = 0; i < e.results.length; i++) {
        const item = e.results[i];
        const t = String(item[0]?.transcript || '');
        if (item.isFinal) fin += t; else inter += t;
      }
      finalText = fin;
      interimText = inter;
      const spoken = `${fin} ${inter}`.trim();
      if (!spoken) return;

      // 0. "Open Raju" / "Raaju open" / "Raaju" / "Close Raju" / "Close" / "Full screen"
      const adv = adviserVoiceCommand(spoken);
      if (adv === 'open' || adv === 'close' || adv === 'fullscreen' || adv === 'minimize' || adv === 'mic_on' || adv === 'mic_off') {
        advCmd = adv;
        return;
      }
      advCmd = null;

      // 1. Wake word: "Hi Raaju", "Raaju" -> opens the Adviser
      let wake = checkWakeWord(spoken);
      let wakeSpoken = spoken;
      if (!wake.matched) {
        // The engine often writes CNC wrongly in its first guess; its other guesses for the same words are tried too.
        const last = e.results[e.results.length - 1];
        for (let j = 1; last && j < last.length; j++) {
          const alt = String(last[j]?.transcript || '');
          const w = alt ? checkWakeWord(alt) : null;
          if (w?.matched) { wake = w; wakeSpoken = alt; break; }
        }
      }
      if (wake.matched) {
        wakeAlt = wake;
        advCmd = 'open';
        advQuery = wake.trailing;
        if (!woke) {
          woke = true;
          stopSpeaking();
          speakingRef.current = false;
          sendAdviserCommand('open', wake.trailing);
          setSpeechStatusText(`Heard "${wakeSpoken}" → Opening Adviser…`);
          return;
        }
        return;
      }

      // 2. The assistant's own voice coming back through the speakers is not a command.
      if (speakingRef.current || voiceBusy()) { tainted = true; return; }

      // 3. Live typing into the box while the panel is open.
      if (openRef.current) {
        setInput(spoken);
        setSpeechStatusText(`Heard: "${spoken}"`);
      }
    };

    r.onerror = (e: any) => {
      if (!mine()) return;
      errored = String(e?.error || 'error');
      if (errored === 'not-allowed' || errored === 'service-not-allowed') {
        setListening(false);
        setMicMuted(true);
        micMutedRef.current = true;
        setMicError('Microphone blocked. Click the lock icon in the address bar, allow the microphone, then press Retry.');
        setSpeechStatusText('Microphone permission blocked');
      } else if (errored === 'audio-capture') {
        haltedRef.current = true;
        setMicError('No microphone was found. Plug one in or choose it in Windows Sound settings, then press Retry.');
        setSpeechStatusText('No microphone found');
      } else if (errored === 'network') {
        setSpeechStatusText('Speech service not reachable (needs internet)…');
      } else if (errored !== 'no-speech' && errored !== 'aborted') {
        setSpeechStatusText(`Speech error: ${errored}`);
      }
    };

    r.onend = () => {
      if (!mine()) return;
      recRef.current = null;
      setListening(false);

      // What was said: the final text (or, if the engine stopped early, the last interim text).
      const said = (finalText || interimText).trim();
      const own = checkWakeWord(said);
      const wake = own.matched ? own : (wakeAlt ?? own);
      const norm = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
      const echo = (tainted && !wake.matched) || (norm(said).length > 6 && norm(lastSpokenRef.current).includes(norm(said)));
      const advFinal = advCmd ?? (() => {
        const c = adviserVoiceCommand(said);
        return c === 'open' || c === 'close' || c === 'fullscreen' || c === 'minimize' || c === 'mic_on' || c === 'mic_off' ? c : null;
      })();
      if (advFinal) {
        stopSpeaking();
        setOpen(false);
        setSpeechStatusText(
          advFinal === 'fullscreen' ? 'Opening Adviser in full screen…' :
          advFinal === 'open' ? 'Opening the Adviser…' :
          advFinal === 'minimize' ? 'Minimizing the Adviser…' :
          advFinal === 'mic_on' ? 'Opening the Adviser with the mic on…' :
          advFinal === 'mic_off' ? 'Adviser mic off' :
          'Closing the Adviser…'
        );
        sendAdviserCommand(advFinal, advQuery);
      } else if (!echo && (said.length >= 2 || wake.matched || (wizardRef.current && said.length >= 1))) {
        if (wake.matched) {
          stopSpeaking();
          setOpen(false);
          const trailingCmd = adviserVoiceCommand(wake.trailing);
          if (trailingCmd === 'fullscreen' || trailingCmd === 'close' || trailingCmd === 'minimize' || trailingCmd === 'mic_on' || trailingCmd === 'mic_off') {
            sendAdviserCommand(trailingCmd);
          } else {
            setSpeechStatusText('Opening the Adviser…');
            sendAdviserCommand('open', wake.trailing);
          }
        } else if (openRef.current) {
          const send = (text: string) => {
            const go = () => void submitRef.current(text);
            if (busyRef.current) window.setTimeout(go, 1200); else go();
          };
          setSpeechStatusText(`Submitted: "${said}"`);
          send(said);
        } else {
          setSpeechStatusText(`Heard "${said}" - say "Raaju" or "Raaju open" (${langName()})`);
        }
      } else {
        setSpeechStatusText(`Ready (${langName()})`);
      }

      if (micMutedRef.current || haltedRef.current || pausedByRef.current.size > 0) return;

      // Restart for the next utterance. Silence is normal and restarts quickly; errors back off so a broken
      // connection is not hammered; a run that died instantly waits a second.
      let delay = 250;
      if (errored === 'network') {
        netFailRef.current += 1;
        if (netFailRef.current >= 6) {
          haltedRef.current = true;
          setMicError('The speech service cannot be reached. Check the internet connection, then press Retry.');
          setSpeechStatusText('Speech service unreachable');
          return;
        }
        delay = Math.min(8000, 800 * 2 ** (netFailRef.current - 1));
      } else if (Date.now() - startedAt < 400 && !errored) {
        delay = 1000;
      }
      scheduleRestart(delay);
    };

    recRef.current = r;
    try {
      r.start();
    } catch (err) {
      console.warn('r.start() error:', err);
      recRef.current = null;
      setListening(false);
      scheduleRestart(800);
    }
  }, [SR, wakeOpen, scheduleRestart]);

  startRecognitionRef.current = startRecognition;

  // Mic button: mute / unmute. A click is also what lets the browser start listening and what clears a "stopped" state.
  const toggleMicMute = useCallback(async () => {
    if (micMutedRef.current || haltedRef.current) {
      setMicMuted(false);
      micMutedRef.current = false;
      haltedRef.current = false;
      netFailRef.current = 0;
      setMicError(null);
      playWakeChime();
      await requestMicPermission();
      startRecognition();
    } else {
      setMicMuted(true);
      micMutedRef.current = true;
      abortRec();
      setListening(false);
    }
  }, [requestMicPermission, startRecognition, abortRec]);

  // The browser only allows the microphone after the person has used the page: start on the first click or key press.
  useEffect(() => {
    if (!SR) return;
    const onUserGesture = () => {
      if (startedOnceRef.current) { cleanup(); return; }
      if (micMutedRef.current || haltedRef.current) return;
      startRecognitionRef.current();
    };
    const cleanup = () => {
      window.removeEventListener('pointerdown', onUserGesture, true);
      window.removeEventListener('keydown', onUserGesture, true);
    };
    window.addEventListener('pointerdown', onUserGesture, true);
    window.addEventListener('keydown', onUserGesture, true);
    return cleanup;
  }, [SR]);

  // Watchdog: if the listener has died (the browser ended it silently, the tab slept, a restart failed) bring it back;
  // a run that has been "listening" far too long without ending is stuck, so it is restarted too.
  useEffect(() => {
    if (!SR) return;
    const id = window.setInterval(() => {
      if (!startedOnceRef.current || micMutedRef.current || haltedRef.current || pausedByRef.current.size > 0) return;
      if (!recRef.current) startRecognitionRef.current();
    }, 4000);
    return () => window.clearInterval(id);
  }, [SR]);

  // Opening the panel (button, shortcut or wake word) also makes sure the microphone is on.
  useEffect(() => {
    if (open && SR) { startedOnceRef.current = true; startRecognitionRef.current(); }
  }, [open, SR]);

  useEffect(() => { busyRef.current = busy; }, [busy]);

  // Cleanup on unmount
  useEffect(() => () => {
    micMutedRef.current = true;
    stopSpeaking();
    clearTimeout(autoSubmitTimerRef.current);
    abortRec();
  }, [abortRec]);

  const confirm = useCallback(async () => {
    if (!awaiting) return;
    const a = awaiting;
    setAwaiting(null);
    setBusy(true);
    const r = await runAction(a.intent, a.params, ctx);
    setBusy(false);
    add({
      role: 'ai',
      text: r.ok ? `✓ ${r.message}` : `${L('Not saved: ', 'சேமிக்கவில்லை: ')}${r.message}`,
      go: r.ok ? r.where : undefined,
      error: !r.ok,
    });
    window.dispatchEvent(new CustomEvent('argus:data-changed'));
    void loadPipeline();
  }, [awaiting, ctx, add, L, loadPipeline]);

  const cancel = useCallback(() => {
    setAwaiting(null);
    setPending(null);
    setExtractedPreview(null);
    add({ role: 'ai', text: L('Cancelled. Nothing was saved.', 'ரத்து செய்யப்பட்டது. எதுவும் சேமிக்கப்படவில்லை.') });
  }, [add, L]);

  // Primary submit handler: Processes voice commands or stage extractions
  const submit = useCallback(async (raw: string) => {
    clearTimeout(autoSubmitTimerRef.current);
    const text = raw.trim();
    if (!text || busy) return;
    setInput('');

    // Check for Wake word triggers typed or spoken directly
    const wake = checkWakeWord(text);
    if (wake.matched) {
      playWakeChime();
      const welcomeMsg = L(
        'Welcome to Argus BI! Which stage would you like to add data to? (8 stages available)',
        'Welcome to Argus BI! எந்த stage-ல் தரவைச் சேர்க்க வேண்டும்? (8 நிலைகள் உள்ளன)'
      );
      if (!wake.trailing) {
        add({ role: 'ai', text: welcomeMsg }, true);
        return;
      } else {
        add({ role: 'ai', text: L('Welcome to Argus BI!', 'Welcome to Argus BI!') }, true, () => {
          void submitRef.current(wake.trailing);
        });
        return;
      }
    }

    add({ role: 'user', text }, false);

    // A guided entry is open: what is said is the answer to its question (or one of its commands).
    if (wizardRef.current) {
      if (await handleWizardInput(text)) return;
    }

    // If awaiting transition preview confirmation
    if (transitionPreview && YES.test(text)) {
      await executeMoveTransition();
      return;
    }
    if (transitionPreview && NO.test(text)) {
      setTransitionPreview(null);
      add({ role: 'ai', text: L('Stage transition cancelled.', 'நிலை மாற்றம் ரத்து செய்யப்பட்டது.') });
      return;
    }

    // If awaiting preview confirmation
    if (awaiting && YES.test(text)) {
      await confirm();
      return;
    }
    if (awaiting && NO.test(text)) {
      cancel();
      return;
    }
    if (awaiting) setAwaiting(null);

    // Allow user to clear or switch stage by voice
    if (activeAddStageRef.current && /^(?:change stage|switch stage|different stage|back|மாற்று)$/i.test(text)) {
      setActiveAddStage(null);
      activeAddStageRef.current = null;
      setSelectedSourceCard(null);
      selectedSourceCardRef.current = null;
      setTransitionPreview(null);
      setExtractedPreview(null);
      add({
        role: 'ai',
        text: L('Stage cleared. Which of the 8 stages would you like to add to?', 'Stage நீக்கப்பட்டது. மேலே உள்ள 8 பெட்டிகளில் ஒன்றைத் தேர்ந்தெடுக்கவும்.'),
      }, true);
      return;
    }

    // Check if user is asking to select or switch to one of the 8 stages (supports all synonyms and voice typos)
    const stageId = stageFromSpeech(text, PIPELINE_8_BOXES, STAGE_ALIASES)
      ?? PIPELINE_8_BOXES.find((b) => new RegExp(`\\b(?:add|create|open|select|choose|சேர்க்க|போட)\\s+${b.id}\\b`, 'i').test(text))?.id
      ?? null;
    const stageMatch = stageId ? PIPELINE_8_BOXES.find((b) => b.id === stageId) : undefined;

    if (stageMatch && (!activeAddStageRef.current || stageMatch.id !== activeAddStageRef.current
      || (!stageMatch.isNewOnly && !selectedSourceCardRef.current))) {
      selectStage(stageMatch.id);
      return;
    }

    setBusy(true);
    try {
      // -------------------------------------------------------------
      // STAGE FILLING & ADVANCING FLOW: Voice -> ChatGPT Analysis -> DB
      // -------------------------------------------------------------
      if (activeAddStageRef.current) {
        const currentStageBox = PIPELINE_8_BOXES.find((b) => b.id === activeAddStageRef.current) || PIPELINE_8_BOXES[0];

        // 1. If this stage advances from a previous stage, and no card is selected yet:
        if (!currentStageBox.isNewOnly && !selectedSourceCardRef.current) {
          const candidateCards = getSourceCardsForStage(currentStageBox, pipelineCards);

          // Check if user spoke a card index or number e.g. "card 1", "number 2", "1"
          const idxMatch = /(?:card|number|item|option|ஒன்று|இரண்டு|முதல்)?\s*(\d+)/i.exec(text);
          if (idxMatch) {
            const idx = parseInt(idxMatch[1], 10) - 1;
            if (idx >= 0 && idx < candidateCards.length) {
              selectSourceCard(candidateCards[idx]);
              return;
            }
          }

          // Check if user spoke refNo, customer, or part name
          const textLow = text.toLowerCase().trim();
          const matchedCard = candidateCards.find((c) =>
            (c.refNo && textLow.includes(c.refNo.toLowerCase())) ||
            (c.customer && textLow.includes(c.customer.toLowerCase())) ||
            (c.part && textLow.includes(c.part.toLowerCase()))
          );

          if (matchedCard) {
            selectSourceCard(matchedCard);
            return;
          }

          // Prompt user to pick a card: show the list again
          add(stageGuideMessage(currentStageBox), true);
          return;
        }

        // 2. User has spoken details: ChatGPT (or the offline reader when there is no key) sorts them into the stage's fields.
        const skipping = BLANK_WORD.test(text.trim());
        let extracted: Record<string, any> | null = null;
        if (!skipping && hasApiKey) {
          extracted = await extractStageFieldsWithChatGPT(
            currentStageBox.id,
            currentStageBox.name,
            text,
            currentStageBox.fields.map((f) => ({ key: f.key, label: f.label }))
          );
        }
        if (!skipping && (!extracted || Object.keys(extracted).length === 0)) {
          // no key in this browser: use the one kept safely in Supabase
          extracted = await extractStageRemote(
            currentStageBox.id, currentStageBox.name, text,
            currentStageBox.fields.map((f) => ({ key: f.key, label: f.label }))
          );
        }
        if (!skipping && (!extracted || Object.keys(extracted).length === 0)) {
          extracted = extractStageFieldsLocal(text);
        }
        const heard = Object.fromEntries(
          Object.entries(extracted ?? {}).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
        );
        const draft: Record<string, any> = { ...stageDraftRef.current, ...heard };
        stageDraftRef.current = draft;
        extracted = draft;

        const labelOf = (k: string) => {
          const f = currentStageBox.fields.find((x) => x.key === k);
          return f ? (ta ? f.labelTa : f.label) : k.replace(/_/g, ' ');
        };
        const summary = Object.entries(draft).map(([k, v]) => `${labelOf(k)}: ${v}`).join(' · ');
        const cardQty = Number(selectedSourceCardRef.current?.qty) || 0;
        const missingReq = currentStageBox.fields.filter(
          (f) => f.required && draft[f.key] === undefined && !(f.key === 'quantity' && cardQty > 0 && currentStageBox.id !== 'rejected')
        );
        if (missingReq.length && !skipping) {
          const need = missingReq.map((f) => (ta ? f.labelTa : f.label)).join(', ');
          add({
            role: 'ai',
            text: L(
              `${summary ? `Got it - ${summary}.
` : ''}I still need: ${need}. For example: ${missingReq[0].example}. (Say "skip" to continue without.)`,
              `${summary ? `சரி - ${summary}.
` : ''}இன்னும் தேவை: ${need}. எ.கா: ${missingReq[0].example}. ("skip" என்று சொன்னால் இல்லாமல் தொடரலாம்.)`
            ),
          }, true);
          return;
        }

        // A) If brand new Enquiry: Save directly to database!
        if (currentStageBox.isNewOnly) {
          const saveRes = await saveStageRecord(currentStageBox.id, extracted, ctx);

          if (saveRes.ok) {
            stageDraftRef.current = {};
            setExtractedPreview({
              stage: currentStageBox,
              fields: extracted,
            });

            add({
              role: 'ai',
              text: `✓ ${saveRes.message}`,
              go: saveRes.where,
            }, true);

            window.dispatchEvent(new CustomEvent('argus:data-changed'));
            void loadPipeline();
            return;
          } else {
            add({
              role: 'ai',
              text: `⚠ ${saveRes.message}`,
              error: true,
            }, true);
            return;
          }
        }

        // B) If advancing to next stage with selected card: Show Transition Preview Confirmation!
        if (selectedSourceCardRef.current) {
          setTransitionPreview({
            sourceCard: selectedSourceCardRef.current,
            targetBox: currentStageBox,
            extraFields: extracted,
          });

          const previewMsg = L(
            `${summary ? `${summary}
` : ''}Please confirm (say "yes") to move #${selectedSourceCardRef.current.refNo} (${selectedSourceCardRef.current.customer}) to ${currentStageBox.name}, or say "no" to cancel.`,
            `${summary ? `${summary}
` : ''}#${selectedSourceCardRef.current.refNo} (${selectedSourceCardRef.current.customer}) ஐ ${currentStageBox.nameTa}-க்கு மாற்றவா? "yes" என்று உறுதிப்படுத்தவும்.`
          );
          add({ role: 'ai', text: previewMsg }, true);
          return;
        }
      }

      // -------------------------------------------------------------
      // General Natural Language Understanding for other commands
      // -------------------------------------------------------------
      let u: Understood | null = null;

      // Check if user is typing or sending an OpenAI API key (sk-...)
      const keyM = /\b(sk-[A-Za-z0-9_-]{20,})\b/i.exec(text);
      if (keyM) {
        setOpenAIApiKey(keyM[1]);
        setApiKeyInput(keyM[1]);
        setHasApiKey(true);
        add({
          role: 'ai',
          text: L(
            '✓ AI key saved! AI voice understanding is now active.',
            '✓ AI key சேமிக்கப்பட்டது! இனி குரல் கட்டளைகள் AI மூலம் ஆராயப்படும்.'
          ),
        });
        return;
      }

      // Analyze with ChatGPT
      if (hasApiKey) {
        const summaries: PipelineCardSummary[] = pipelineCards.map((c) => ({
          refNo: c.refNo,
          customer: c.customer,
          part: c.part,
          qty: c.qty,
          stage: c.stage,
        }));
        const chatRes = await analyzeWithChatGPT(
          text,
          lang,
          summaries,
          msgs.map((m) => ({ role: m.role === 'ai' ? 'assistant' : 'user', text: m.text }))
        );
        if (chatRes) {
          u = {
            intent: chatRes.intent,
            params: chatRes.params,
            missing: missingOf(chatRes.intent, chatRes.params),
            reply: chatRes.reply,
          };
        }
      }

      if (!u) {
        u = await understandRemote(text, lang, page, pending, msgs);
      }

      if (!u) {
        u = understandLocal(text, pending, new Date(), pipelineCards);
      }

      u.missing = missingOf(u.intent, u.params);

      if (u.intent === 'guide') {
        setPending(null);
        window.dispatchEvent(new CustomEvent('argus:guide'));
        add({ role: 'ai', text: L('Starting the walkthrough for this screen.', 'இந்தத் திரைக்கான வழிகாட்டியைத் தொடங்குகிறேன்.') });
        return;
      }

      if (u.intent === 'help') {
        setPending(null);
        if (u.params.identifier) {
          const ans = await explainRecordStage(String(u.params.identifier), ctx.companyId);
          window.dispatchEvent(new CustomEvent('argus:data-changed'));
          void loadPipeline();
          add({ role: 'ai', text: ans });
          return;
        }
        const q = String(u.params.question ?? text);
        const open = await askAnything(q, lang === 'ta' ? 'ta' : 'en', msgs.slice(-6).map((m) => ({ role: m.role === 'ai' ? 'assistant' : 'user', text: m.text })), `The person is on the "${pageTitle || page}" page of Argus BI.`);
        add({ role: 'ai', text: open ?? await askHelp(q, page, pageTitle, lang) });
        return;
      }

      if (u.intent === 'list_pipeline') {
        setPending(null);
        setShowCardsDrawer(true);
        void loadPipeline();
        add({
          role: 'ai',
          text: L(
            `Here is the active Sales Pipeline (${pipelineCards.length} records). You can click ✏️ to edit or 🗑️ to delete any record.`,
            `இதோ Sales Pipeline பட்டியல் (${pipelineCards.length} பதிவுகள்). மாற்ற ✏️ அல்லது நீக்க 🗑️ அழுத்தவும்.`
          ),
        });
        return;
      }

      if (u.intent === 'unknown') {
        setPending(null);
        // not a command: answer it like a normal question (any topic)
        const open = await askAnything(text, lang === 'ta' ? 'ta' : 'en', msgs.slice(-6).map((m) => ({ role: m.role === 'ai' ? 'assistant' : 'user', text: m.text })), `The person is on the "${pageTitle || page}" page of Argus BI. If what they said looks like an unfinished command for the app, answer briefly and say they can say it as a command, for example "add enquiry for ABC".`);
        if (open) { add({ role: 'ai', text: open }); return; }
        add({
          role: 'ai',
          text: u.reply || L(
            'Which stage would you like to add data to? Choose one of the 8 boxes above or say what to add.',
            'எந்த stage-ல் தரவைச் சேர்க்க வேண்டும்? மேலே உள்ள 8 பெட்டிகளில் ஒன்றைத் தேர்ந்தெடுக்கவும்.'
          ),
        });
        return;
      }

      if (u.intent === 'open_page') {
        const hit = resolvePage(String(u.params.page || u.params.label || ''));
        if (!hit) {
          add({ role: 'ai', text: L('Which page? For example: pipeline, invoices, inventory, bank entry.', 'எந்தப் பக்கம்? எ.கா: pipeline, invoices, inventory, bank entry.') });
          setPending({ intent: 'open_page', params: {} });
          return;
        }
        setPending(null);
        navigate(`/${hit.page}`);
        add({ role: 'ai', text: L(`Opening ${hit.label}.`, `${hit.label} பக்கத்தைத் திறக்கிறேன்.`) });
        return;
      }

      if (u.intent === 'find_records') {
        if (u.missing.length) {
          setPending({ intent: u.intent, params: u.params });
          add({ role: 'ai', text: askFor(u) });
          return;
        }
        setPending(null);
        const r = await findRecords(String(u.params.kind), String(u.params.query ?? ''), ctx);
        add({ role: 'ai', text: r.title, rows: r.rows });
        return;
      }

      if (ACTION_INTENTS.includes(u.intent)) {
        if (u.missing.length) {
          setPending({ intent: u.intent, params: u.params });
          add({ role: 'ai', text: askFor(u) });
          return;
        }
        setPending(null);
        const pv = await previewAction(u.intent, u.params, ctx);
        if (pv.blocked) {
          add({ role: 'ai', text: pv.blocked, error: true });
          return;
        }
        setAwaiting({ intent: u.intent, params: u.params, preview: pv });
        add({
          role: 'ai',
          text: u.reply || L('Please review and confirm this action.', 'இதைச் சரிபார்த்து உறுதிப்படுத்துங்கள்.'),
        });
      }
    } catch (e) {
      add({ role: 'ai', text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setBusy(false);
    }
  }, [busy, awaiting, pending, msgs, lang, page, pageTitle, ctx, hasApiKey, pipelineCards, add, confirm, cancel, navigate, L, loadPipeline, selectStage, stageGuideMessage, getSourceCardsForStage]);

  submitRef.current = submit;

  const askFor = (u: Understood) => {
    const field = u.missing[0];
    const q = FIELD_QUESTION[field];
    return u.reply || (q ? L(q[0], q[1]) : L('Tell me a little more.', 'இன்னும் கொஞ்சம் சொல்லுங்கள்.'));
  };

  const greetedRef = useRef(false);

  // Wake Word Handler: Activates, chimes, unmutes if muted, welcomes user and asks which stage
  const handleWakeActivation = useCallback((trailingCmd = '') => {
    playWakeChime();
    setMicMuted(false);
    micMutedRef.current = false;
    setMicError(null);
    if (!embedded) takeFloor('coworker');
    setOpen(true);
    greetedRef.current = true;
    const welcome = L(
      'Welcome to Argus BI! Which stage would you like to add data to? (8 stages available)',
      'Welcome to Argus BI! எந்த stage-ல் தரவைச் சேர்க்க வேண்டும்? (8 நிலைகள் உள்ளன)'
    );
    const clean = trailingCmd.trim();
    if (!clean) {
      add({ role: 'ai', text: welcome }, true);
    } else {
      add({ role: 'ai', text: L('Welcome to Argus BI!', 'Welcome to Argus BI!') }, true, () => {
        void submitRef.current(clean);
      });
    }
  }, [add, L]);

  handleWakeActivationRef.current = handleWakeActivation;

  // Proactive greeting on open
  useEffect(() => {
    if (open && !greetedRef.current && msgs.length === 0) {
      greetedRef.current = true;
      const welcome = L(
        'Welcome to Argus BI! Which stage would you like to add data to? (8 stages available)',
        'Welcome to Argus BI! எந்த stage-ல் தரவைச் சேர்க்க வேண்டும்? (8 நிலைகள் உள்ளன)'
      );
      add({ role: 'ai', text: welcome }, true);
    }
  }, [open, msgs.length, add, L]);

  const toggleLang = () => {
    const n: Lang = lang === 'ta' ? 'en' : 'ta';
    setLang(n);
    ls.set('help.vlang', n);
  };

  const toggleSpeak = () => {
    const n = !speak;
    setSpeak(n);
    if (!n) stopSpeaking();
  };

  const saveApiKey = () => {
    const cleanKey = apiKeyInput.trim();
    setOpenAIApiKey(cleanKey);
    setHasApiKey(!!cleanKey);
    setShowKeyModal(false);
    add({
      role: 'ai',
      text: cleanKey
        ? L('✓ AI key saved! Voice commands will now be understood by the AI.', '✓ AI key சேமிக்கப்பட்டது! இனி குரல் கட்டளைகள் AI மூலம் ஆராயப்படும்.')
        : L('AI key removed. Using the built-in understanding.', 'AI key நீக்கப்பட்டது. உள்ளமைக்கப்பட்ட முறை பயன்படுத்தப்படும்.'),
    });
  };

  // Active Stage object for filling boxes card
  const activeBox = useMemo(() => {
    if (!activeAddStage) return null;
    return PIPELINE_8_BOXES.find((b) => b.id === activeAddStage) || null;
  }, [activeAddStage]);

  // Filtered pipeline cards for drawer
  const filteredCards = useMemo(() => {
    return pipelineCards.filter((c) => {
      if (cardFilter !== 'all') {
        if (cardFilter === 'enquiry' && c.type !== 'enquiry') return false;
        if (cardFilter === 'order' && c.type !== 'sales_order') return false;
        if (cardFilter === 'dc' && c.type !== 'dc') return false;
        if (cardFilter === 'quotation' && c.type !== 'quotation') return false;
      }
      if (cardSearch.trim()) {
        const q = cardSearch.toLowerCase();
        return (
          c.refNo.toLowerCase().includes(q) ||
          c.customer.toLowerCase().includes(q) ||
          c.part.toLowerCase().includes(q) ||
          c.stage.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [pipelineCards, cardFilter, cardSearch]);

  // Wake the Co-worker (start the mic and open it): used when it is picked in the AI menu.
  const wake = async () => {
    setMicMuted(false);
    micMutedRef.current = false;
    haltedRef.current = false;
    netFailRef.current = 0;
    startedOnceRef.current = true;
    setMicError(null);
    await requestMicPermission();
    startRecognition();
    playWakeChime();
    if (!embedded) takeFloor('coworker');
    setOpen(true);
  };
  wakeRef.current = wake;
  // Clean up mic & speech when an embedded Co-worker unmounts (e.g. user switches Adviser tabs)
  useEffect(() => () => {
    if (embedded) {
      abortRec();
      stopSpeaking('coworker');
    }
  }, [embedded, abortRec]);
  // Run any data-entry command handed off from Adviser's Ask tab immediately
  const lastConsumedCmdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!embedded || !initialCommand || initialCommand === lastConsumedCmdRef.current) return;
    lastConsumedCmdRef.current = initialCommand;
    const cmd = initialCommand;
    const timer = window.setTimeout(() => {
      void submitRef.current(cmd);
      onCommandConsumed?.();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [embedded, initialCommand, onCommandConsumed]);
  // The AI button shows whether the Co-worker is listening for "Hi Raaju" (standalone only).
  const cwState = micMuted ? 'muted' : listening ? 'listening' : micError ? 'error' : 'start';
  useEffect(() => {
    if (embedded) return;
    (window as unknown as { __coworkerState?: string }).__coworkerState = cwState;
    window.dispatchEvent(new CustomEvent('argus:coworker-status', { detail: { state: cwState, note: micError ?? '' } }));
  }, [cwState, micError, embedded]);
  useEffect(() => () => {
    if (embedded) return;
    (window as unknown as { __coworkerState?: string }).__coworkerState = 'off';
    window.dispatchEvent(new CustomEvent('argus:coworker-status', { detail: { state: 'off', note: '' } }));
  }, [embedded]);

  // No separate pill: the Co-worker lives in the AI button (its menu shows this status; the button gets a small dot).
  if (!embedded && !open) return null;

  return (
    <div
      role={embedded ? 'region' : 'dialog'}
      aria-label="Co-worker"
      data-voice-ignore
      className={
        embedded
          ? 'flex min-h-0 flex-1 flex-col overflow-hidden bg-white font-sans'
          : 'fixed bottom-[4.5rem] left-[5.5rem] z-[75] flex flex-col rounded-2xl border border-slate-200 bg-white font-sans shadow-2xl max-lg:bottom-[8.5rem] max-lg:left-2 overflow-hidden'
      }
      style={embedded ? undefined : panelSize.style}
    >
      {!embedded && <ResizeGrip corner="right" onPointerDown={panelSize.begin(1)} onDoubleClick={panelSize.reset} />}
      {/* Header: name, one status line, quiet icon buttons */}
      <div className={
        embedded
          ? 'flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-slate-800 shrink-0'
          : 'flex items-center gap-2.5 border-b border-slate-100 bg-white px-3.5 py-2.5 text-slate-900 shrink-0'
      }>
        {!embedded && (
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
            <Bot size={16} />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className={embedded ? 'text-xs font-semibold leading-tight text-slate-800' : 'text-[13px] font-semibold leading-tight'}>
            {embedded ? 'Oral Data Entry (Co-worker)' : 'Co-worker'}
          </p>
          <button
            type="button"
            onClick={toggleMicMute}
            title={`${micMuted ? 'The microphone is off. Click to listen again.' : 'Listening all the time. Click to turn the microphone off.'} · ${hasApiKey ? 'Online AI' : 'Built-in understanding'}`}
            className="mt-0.5 flex max-w-full items-center gap-1.5 truncate text-[11px] text-slate-500 hover:text-slate-800"
          >
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${micMuted ? 'bg-slate-300' : 'bg-emerald-500'}`} />
            <span className="truncate">{micMuted ? L('Microphone off', 'மைக் அணைந்துள்ளது') : L('Listening · say "Raaju"', 'கேட்கிறது · "ராஜு" சொல்லுங்கள்')}</span>
          </button>
        </div>

        {embedded ? (
          <button
            type="button"
            aria-label="AI settings"
            title="Set the AI key"
            onClick={() => setShowKeyModal((v) => !v)}
            className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${showKeyModal ? 'bg-slate-100 text-slate-900' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'}`}
          >
            <Key size={14} />
          </button>
        ) : (
          <div className="relative" ref={menuRef}>
            <button type="button" aria-label="Settings" aria-expanded={menuOpen} title={L('Language, voice, cards, microphone test, AI key', 'மொழி, குரல், கார்டுகள், மைக் சோதனை')} data-testid="coworker-menu"
              onClick={() => setMenuOpen((v) => !v)} className={`flex h-7 w-7 items-center justify-center rounded-lg hover:bg-slate-100 hover:text-slate-700 ${menuOpen ? 'bg-slate-100 text-slate-900' : 'text-slate-400'}`}>
              <MoreHorizontal size={17} />
            </button>
            {menuOpen && (
              <>
                <div role="menu" className="absolute right-0 top-8 z-40 w-64 space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 text-[12px] text-slate-700 shadow-xl">
                  <div className="flex items-center justify-between gap-2">{L('Replies in', 'பதில் மொழி')}
                    <div className="flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                      <button type="button" onClick={() => { if (ta) toggleLang(); }} className={`rounded-md px-2 py-0.5 ${!ta ? 'bg-white shadow-sm' : 'text-slate-500'}`}>English</button>
                      <button type="button" onClick={() => { if (!ta) toggleLang(); }} className={`rounded-md px-2 py-0.5 ${ta ? 'bg-white shadow-sm' : 'text-slate-500'}`}>தமிழ்</button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">{L('Listens in', 'கேட்கும் மொழி')}
                    <div className="flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                      <button type="button" onClick={() => { if (speechLang !== 'en-IN') toggleSpeechLang(); }} className={`rounded-md px-2 py-0.5 ${speechLang === 'en-IN' ? 'bg-white shadow-sm' : 'text-slate-500'}`}>English</button>
                      <button type="button" onClick={() => { if (speechLang === 'en-IN') toggleSpeechLang(); }} className={`rounded-md px-2 py-0.5 ${speechLang !== 'en-IN' ? 'bg-white shadow-sm' : 'text-slate-500'}`}>தமிழ்</button>
                    </div>
                  </div>
                  <div className="border-t border-slate-100" />
                  <button type="button" role="menuitemcheckbox" aria-checked={speak} onClick={toggleSpeak} className="flex w-full items-center justify-between gap-2 text-left">
                    <span className="flex items-center gap-2">{speak ? <Volume2 size={14} /> : <VolumeX size={14} />}{L('Speak replies', 'பதிலைப் பேசு')}</span>
                    <span className={`h-4 w-7 shrink-0 rounded-full p-0.5 transition-colors ${speak ? 'bg-slate-900' : 'bg-slate-200'}`}><span className={`block h-3 w-3 rounded-full bg-white transition-transform ${speak ? 'translate-x-3' : ''}`} /></span>
                  </button>
                  <button type="button" role="menuitemcheckbox" aria-checked={showCardsDrawer} onClick={() => { setShowCardsDrawer((v) => !v); setMenuOpen(false); }} className="flex w-full items-center justify-between gap-2 text-left">
                    <span>{L('Pipeline cards', 'பைப்லைன் கார்டுகள்')} <span className="text-slate-400">({loadingPipeline ? '…' : pipelineCards.length})</span></span>
                    <span className={`h-4 w-7 shrink-0 rounded-full p-0.5 transition-colors ${showCardsDrawer ? 'bg-slate-900' : 'bg-slate-200'}`}><span className={`block h-3 w-3 rounded-full bg-white transition-transform ${showCardsDrawer ? 'translate-x-3' : ''}`} /></span>
                  </button>
                  <div className="border-t border-slate-100" />
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); void runMicTest(); }} className="block w-full text-left hover:text-slate-900">{L('Test the microphone', 'மைக் சோதனை')}</button>
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setShowKeyModal(true); }} className="block w-full text-left hover:text-slate-900">{L('AI key', 'AI கீ')}</button>
                </div>
              </>
            )}
          </div>
        )}

        {embedded && (
          <button
            type="button"
            onClick={runMicTest}
            title="Test your microphone hardware & speech engine"
            className="flex h-7 items-center rounded-lg border border-slate-200 bg-white px-2 text-[10px] font-semibold text-slate-600 hover:bg-slate-100"
          >
            {L('Test Mic', 'மைக் டெஸ்ட்')}
          </button>
        )}

        {!embedded && (
          <button
            type="button"
            aria-label="Close Co-worker"
            onClick={() => setOpen(false)}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {/* OpenAI API Key Popover */}
      {showKeyModal && (
        <div className="border-b border-slate-100 bg-slate-50/90 p-3 text-xs shrink-0 transition-all">
          <div className="flex items-center justify-between font-bold text-slate-900 mb-1.5">
            <span className="flex items-center gap-1.5">
              <Key size={13} className="text-slate-600" />
              AI key
            </span>
            <button
              type="button"
              onClick={() => setShowKeyModal(false)}
              className="text-slate-400 hover:text-slate-600"
            >
              ✕
            </button>
          </div>
          <p className="text-[11px] text-slate-600 mb-2">
            Paste an OpenAI key (<code>sk-...</code>) or manage all providers (ChatGPT, Gemini, Claude, Groq, DeepSeek…) in Link AI APIs.
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="sk-proj-..."
              className="h-8 flex-1 rounded border border-slate-200 bg-white px-2.5 text-xs font-mono text-slate-800 focus:border-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-400"
            />
            <button
              type="button"
              onClick={saveApiKey}
              className="h-8 rounded bg-slate-900 px-3 text-xs font-bold text-white hover:bg-slate-800"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                setShowKeyModal(false);
                window.dispatchEvent(new CustomEvent(OPEN_AI_APIS_EVENT));
              }}
              className="h-8 rounded border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Link AI APIs…
            </button>
            {hasApiKey && (
              <button
                type="button"
                onClick={() => {
                  setApiKeyInput('');
                  setOpenAIApiKey('');
                  setHasApiKey(false);
                  setShowKeyModal(false);
                }}
                className="h-8 rounded border border-rose-300 bg-white px-2 text-xs font-semibold text-rose-600 hover:bg-rose-50"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {/* Pipeline Quick Bar & Drawer Toggle */}
      <div className={`border-b border-slate-100 bg-slate-50/80 px-3 py-1.5 text-xs shrink-0 ${!embedded && !showCardsDrawer ? 'hidden' : ''}`}>
        <div className={`flex items-center justify-between gap-1 ${embedded ? '' : 'hidden'}`}>
          <button
            type="button"
            onClick={() => setShowCardsDrawer((v) => !v)}
            className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:text-slate-700"
          >
            <span>Pipeline</span>
            <span className="rounded-full bg-slate-100 px-1.5 py-0.2 text-[10px] font-bold text-slate-800">
              {loadingPipeline ? '...' : `${pipelineCards.length} Cards`}
            </span>
            {showCardsDrawer ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
          <div className="flex items-center gap-1 text-[11px]">
            <button
              type="button"
              onClick={() => void loadPipeline()}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-slate-500 hover:bg-slate-200/60"
              title="Refresh Pipeline Cards"
            >
              <RefreshCw size={11} className={loadingPipeline ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Collapsible Pipeline Cards List */}
        {showCardsDrawer && (
          <div className="mt-2 rounded-xl border border-slate-200 bg-white p-2 shadow-xs">
            <div className="mb-2 flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search size={12} className="absolute left-2 top-2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Filter cards..."
                  value={cardSearch}
                  onChange={(e) => setCardSearch(e.target.value)}
                  className="h-7 w-full rounded-md border border-slate-200 bg-slate-50 pl-6 pr-2 text-[11px] focus:border-slate-300 focus:outline-none"
                />
              </div>
              <div className="flex gap-0.5">
                {(['all', 'enquiry', 'order', 'dc'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setCardFilter(k)}
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold capitalize ${
                      cardFilter === k ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-36 overflow-y-auto space-y-1 pr-0.5 text-[11px]">
              {filteredCards.length === 0 ? (
                <p className="text-center py-2 text-[11px] text-slate-400 italic">No pipeline records match</p>
              ) : (
                filteredCards.map((c) => (
                  <div
                    key={`${c.type}-${c.id}`}
                    className="flex items-center justify-between gap-1.5 rounded-lg border border-slate-100 bg-slate-50/50 p-1.5 hover:bg-slate-100/70 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded border px-1 py-0.2 text-[9px] font-bold bg-slate-50 text-slate-700 border-slate-200">
                          {c.stage}
                        </span>
                        <span className="font-bold text-slate-800 truncate">{c.refNo}</span>
                        <span className="text-slate-500 truncate text-[10px]">({c.customer})</span>
                      </div>
                      <p className="truncate text-[10px] text-slate-600">
                        {c.part} {c.qty > 0 ? `· Qty ${c.qty}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        title={`Edit ${c.refNo}`}
                        onClick={() => {
                          const cmd = c.type === 'sales_order'
                            ? `edit sales order ${c.refNo} qty `
                            : `edit enquiry ${c.refNo} qty `;
                          setInput(cmd);
                        }}
                        className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <Edit3 size={12} />
                      </button>
                      <button
                        type="button"
                        title={`Delete ${c.refNo}`}
                        onClick={() => {
                          const cmd = c.type === 'sales_order'
                            ? `delete sales order ${c.refNo}`
                            : `delete enquiry ${c.refNo}`;
                          void submit(cmd);
                        }}
                        className="rounded p-1 text-slate-400 hover:bg-rose-100 hover:text-rose-600"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Messages area */}
      <div className="flex-1 space-y-2.5 overflow-y-auto px-3 py-3 text-[13px]">
        {/* STEP 1: Ask which of the 8 boxes to add to */}
        <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5 shadow-2xs">
          <div className="flex items-center justify-between mb-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-900 flex items-center gap-1">
              <span>📋</span> {L('Step 1: Choose which stage to add to (8 Boxes):', 'படி 1: எந்த stage-ல் சேர்க்க வேண்டும்? (8 பெட்டிகள்):')}
            </p>
            {activeAddStage && (
              <button
                type="button"
                onClick={() => {
                  setActiveAddStage(null);
                  activeAddStageRef.current = null;
                  setSelectedSourceCard(null);
                  selectedSourceCardRef.current = null;
                  setTransitionPreview(null);
                  setExtractedPreview(null);
                }}
                className="text-[10px] text-slate-700 hover:underline font-semibold cursor-pointer"
              >
                {L('Change Stage', 'மாற்று')}
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {PIPELINE_8_BOXES.map((box) => {
              const isSelected = activeAddStage === box.id;
              return (
                <button
                  key={box.id}
                  type="button"
                  onClick={() => selectStage(box.id)}
                  className={`flex items-center gap-1.5 p-1.5 rounded-lg border text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'border-slate-900 bg-slate-900 text-white shadow-xs font-bold'
                      : 'border-slate-200 bg-white/90 text-slate-800 hover:border-slate-300 hover:bg-slate-50/50'
                  }`}
                >
                  <span className="text-sm shrink-0">{box.icon}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <p className={`text-[11px] leading-tight font-semibold truncate ${isSelected ? 'text-white' : 'text-slate-800'}`}>
                        {box.name}
                      </p>
                      <span className={`text-[8px] font-bold px-1 rounded-sm ${
                        box.isNewOnly
                          ? isSelected ? 'bg-emerald-500 text-white' : 'bg-emerald-100 text-emerald-800'
                          : isSelected ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600'
                      }`}>
                        {box.isNewOnly ? L('New', 'புதிய') : L('Advance', 'நகர்த்து')}
                      </span>
                    </div>
                    <p className={`text-[9px] truncate mt-0.5 ${isSelected ? 'text-slate-100' : 'text-slate-400'}`}>
                      {box.nameTa}
                    </p>
                  </div>
                  {isSelected && <Check size={12} className="text-white shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* STEP 2: Selected Stage Flow */}
        {activeBox && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 shadow-xs animate-in fade-in duration-200 space-y-2.5">
            {/* Stage Title and Flow Badge */}
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <span className="text-base">{activeBox.icon}</span>
                <span>
                  {activeBox.name} —{' '}
                  {activeBox.isNewOnly
                    ? L('New Entry (Filling Boxes):', 'புதிய பதிவு (பூர்த்தி செய்ய வேண்டிய பெட்டிகள்):')
                    : L(`Advance from ${activeBox.sourceStageName}:`, `${activeBox.sourceStageNameTa}-லிருந்து அடுத்த நிலைக்கு நகர்த்தவும்:`)}
                </span>
              </span>
              <span className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${
                activeBox.isNewOnly ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-800'
              }`}>
                {activeBox.isNewOnly ? L('✨ Add New', '✨ புதியது') : L(`➡️ From ${activeBox.sourceStageName}`, `➡️ ${activeBox.sourceStageNameTa}`)}
              </span>
            </div>

            {/* SUBCASE 1: If advancing from previous stage and no card selected yet -> SHOW PREVIOUS STAGE CARDS */}
            {!activeBox.isNewOnly && !selectedSourceCard && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-700 font-semibold">
                  <span>
                    {L(
                      `Step 2: Choose which ${activeBox.sourceStageName} to advance:`,
                      `படி 2: எந்த ${activeBox.sourceStageNameTa}-ஐ நகர்த்த வேண்டும்? தேர்ந்தெடுக்கவும்:`
                    )}
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {getSourceCardsForStage(activeBox, pipelineCards).length} {L('Available', 'உள்ளன')}
                  </span>
                </div>

                <div className="max-h-48 overflow-y-auto space-y-1.5 pr-0.5">
                  {getSourceCardsForStage(activeBox, pipelineCards).length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-200 bg-white p-3 text-center text-xs text-slate-500">
                      <p className="font-semibold text-slate-700">
                        {L(`No ${activeBox.sourceStageName} records found in pipeline.`, `பதிவுகள் எதுவும் கிடைக்கவில்லை.`)}
                      </p>
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        {L(`Add an Enquiry first or speak/type a card reference below.`, `முதலில் ஒரு Enquiry சேர்க்கவும் அல்லது கார்டு எண் சொல்லவும்.`)}
                      </p>
                    </div>
                  ) : (
                    getSourceCardsForStage(activeBox, pipelineCards).map((card, idx) => (
                      <div
                        key={`${card.type}-${card.id}-${idx}`}
                        onClick={() => selectSourceCard(card)}
                        className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-100 bg-white hover:border-slate-300 hover:bg-slate-50/70 transition-all cursor-pointer shadow-2xs group"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded bg-slate-100 px-1.5 py-0.2 text-[9px] font-bold text-slate-800">
                              #{idx + 1}
                            </span>
                            <span className="font-bold text-slate-800 text-[11px] truncate">
                              {card.refNo}
                            </span>
                            <span className="text-slate-600 text-[11px] font-semibold truncate">
                              · {card.customer}
                            </span>
                          </div>
                          <p className="text-[10px] text-slate-500 truncate mt-0.5">
                            {card.part} {card.qty > 0 ? `· Qty: ${card.qty}` : ''} {card.value > 0 ? `· ₹${card.value.toLocaleString('en-IN')}` : ''}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            selectSourceCard(card);
                          }}
                          className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[10px] font-bold text-white shadow-xs group-hover:bg-slate-800 shrink-0 cursor-pointer"
                        >
                          <span>{L('Select', 'தேர்ந்தெடு')}</span>
                          <ArrowRight size={11} />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <p className="text-[10px] text-slate-500 italic">
                  {L('🎙️ Speak "card 1" or the Customer name into mic, or click a card above.', '🎙️ மைக் மூலம் "card 1" அல்லது கஸ்டமர் பெயர் சொல்லலாம், அல்லது மேலே கிளிக் செய்யலாம்.')}
                </p>
              </div>
            )}

            {/* SUBCASE 2: Source card IS selected (or brand new Enquiry) -> Show Base info + Extra Filling Boxes */}
            {(activeBox.isNewOnly || selectedSourceCard) && (
              <div className="space-y-2">
                {/* Selected card banner */}
                {!activeBox.isNewOnly && selectedSourceCard && (
                  <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white/95 p-2 shadow-2xs">
                    <div className="min-w-0 flex-1">
                      <span className="text-[9px] uppercase font-bold text-slate-700 tracking-wider">
                        {L('Selected Record to Advance:', 'நகர்த்தப்படும் பதிவு:')}
                      </span>
                      <p className="font-bold text-slate-800 text-xs truncate">
                        {selectedSourceCard.refNo} · {selectedSourceCard.customer}
                      </p>
                      <p className="text-[10px] text-slate-500 truncate">
                        {selectedSourceCard.part} · Qty: {selectedSourceCard.qty}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSourceCard(null);
                        selectedSourceCardRef.current = null;
                        setTransitionPreview(null);
                      }}
                      className="text-[10px] text-slate-700 font-semibold underline hover:text-slate-900 shrink-0 ml-2 cursor-pointer"
                    >
                      {L('Change Card', 'மாற்று')}
                    </button>
                  </div>
                )}

              </div>
            )}
          </div>
        )}

        {/* STEP 3 Move Stage Transition Confirmation Card */}
        {transitionPreview && (
          <div className="rounded-2xl border-2 border-emerald-400 bg-emerald-50/95 p-3 shadow-md animate-in fade-in duration-200">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5 text-emerald-900 font-bold text-xs uppercase tracking-wider">
                <Sparkles size={14} className="text-emerald-600" />
                <span>{L('Move Stage Confirmation', 'நிலை மாற்ற உறுதிப்படுத்தல்')}</span>
              </div>
              <span className="rounded bg-emerald-200 px-1.5 py-0.2 text-[9px] font-bold text-emerald-900">
                {transitionPreview.sourceCard.stage || transitionPreview.targetBox.sourceStageName} ➡️ {transitionPreview.targetBox.name}
              </span>
            </div>

            {/* Base Record Details */}
            <div className="rounded-lg bg-white/95 border border-emerald-200 p-2 mb-2 text-xs">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                {L('Record to Advance:', 'நகர்த்தப்படும் பதிவு:')}
              </p>
              <div className="flex items-center justify-between mt-0.5">
                <span className="font-bold text-slate-900">{transitionPreview.sourceCard.refNo}</span>
                <span className="font-semibold text-slate-700">{transitionPreview.sourceCard.customer}</span>
              </div>
              <p className="text-[11px] text-slate-600 mt-0.5">
                {transitionPreview.sourceCard.part} · Qty: {transitionPreview.sourceCard.qty}
              </p>
            </div>

            {/* Extra Information Extracted */}
            <div className="rounded-lg bg-white/95 border border-emerald-200 p-2 mb-2.5 text-xs">
              <p className="text-[10px] font-bold text-emerald-800 uppercase tracking-wider mb-1">
                {L('Extra Information to Save:', 'சேமிக்கப்பட வேண்டிய கூடுதல் விவரங்கள்:')}
              </p>
              <div className="grid grid-cols-2 gap-1 text-[11px]">
                {Object.entries(transitionPreview.extraFields)
                  .filter(([_, v]) => v != null && v !== '')
                  .map(([k, v]) => (
                    <div key={k} className="flex items-center gap-1">
                      <span className="text-slate-400 text-[10px] capitalize">{k.replace('_', ' ')}:</span>
                      <span className="font-bold text-slate-800 truncate">{String(v)}</span>
                    </div>
                  ))}
              </div>
            </div>

            {/* Confirm / Cancel Buttons */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void executeMoveTransition()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 size={14} />
                <span>{L(`Confirm & Move to ${transitionPreview.targetBox.name}`, `உறுதி செய்து ${transitionPreview.targetBox.nameTa}-க்கு நகர்த்து`)}</span>
              </button>
              <button
                type="button"
                onClick={() => setTransitionPreview(null)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                {L('Cancel', 'ரத்து')}
              </button>
            </div>
          </div>
        )}

        {/* STEP 3 Extracted Summary Result Card for Brand New Entry */}
        {extractedPreview && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50/90 p-3 shadow-xs">
            <div className="flex items-center gap-1.5 text-emerald-900 font-bold text-xs mb-1.5">
              <CheckCircle2 size={14} className="text-emerald-600" />
              <span>{L('Extracted & Saved to Database:', 'டேட்டாபேஸில் சேமிக்கப்பட்டது:')}</span>
              <span className="rounded bg-emerald-200/80 px-1.5 py-0.2 text-[9px] font-bold text-emerald-900">
                {extractedPreview.stage.name}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1 bg-white/90 rounded-lg border border-emerald-100 p-2 text-[11px]">
              {Object.entries(extractedPreview.fields)
                .filter(([_, v]) => v != null && v !== '')
                .map(([k, v]) => (
                  <div key={k} className="flex items-center gap-1">
                    <span className="text-slate-400 text-[10px] capitalize">{k.replace('_', ' ')}:</span>
                    <span className="font-bold text-slate-800 truncate">{String(v)}</span>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* Message bubble stream */}
        {msgs.map((m) => (
          <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : 'flex'}>
            <div
              className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-3 py-2 ${
                m.role === 'user'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : m.error
                  ? 'border border-red-200 bg-red-50 text-red-800'
                  : 'border border-slate-100 bg-slate-100 text-slate-800'
              }`}
            >
              {m.text}
              {m.rows && m.rows.length > 0 && (
                <ul className="mt-1.5 space-y-1 border-t border-slate-200 pt-1.5 text-xs">
                  {m.rows.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              )}
              {m.guide && (
                <div className="mt-2 space-y-2 border-t border-slate-200 pt-2 text-xs">
                  {m.guide.cards.length > 0 && (
                    <div className="space-y-1">
                      {m.guide.cards.map((c, i) => (
                        <button
                          key={`${c.type}-${c.id}-${i}`}
                          type="button"
                          onClick={() => selectSourceCard(c)}
                          className="flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-left hover:border-slate-300 hover:bg-slate-50"
                        >
                          <span className="rounded bg-slate-100 px-1.5 text-[10px] font-bold text-slate-800">#{i + 1}</span>
                          <span className="min-w-0 flex-1 truncate">
                            <b>{c.refNo}</b> · {c.customer}
                            <span className="text-slate-500"> · {c.part}{c.qty > 0 ? ` · Qty ${c.qty}` : ''}{c.value > 0 ? ` · ₹${c.value.toLocaleString('en-IN')}` : ''}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  <div>
                    <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      {L('Details to tell me', 'சொல்ல வேண்டிய விவரங்கள்')}
                    </p>
                    <ul className="space-y-0.5">
                      {m.guide.box.fields.map((f) => (
                        <li key={f.key}>
                          {f.icon} <b>{ta ? f.labelTa : f.label}</b>{f.required && <span className="text-red-500"> *</span>}
                          <span className="text-slate-500"> - {L('e.g.', 'எ.கா.')} {f.example}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
              {m.go && (
                <button
                  type="button"
                  onClick={() => navigate(m.go!.path)}
                  className="mt-2 block rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-slate-700 shadow-xs hover:bg-slate-50"
                >
                  {L('Show me', 'காட்டு')}: {m.go.label}
                </button>
              )}
            </div>
          </div>
        ))}

        {/* Action Confirmation Card */}
        {awaiting && (
          <div className="rounded-2xl border-2 border-slate-300 bg-slate-50 p-3 shadow-md">
            <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs uppercase tracking-wider mb-1">
              <Sparkles size={14} className="text-slate-600" />
              <span>{awaiting.preview.title}</span>
            </div>
            <ul className="mt-1.5 space-y-1 text-[13px] text-slate-800 font-medium">
              {awaiting.preview.lines.map((l, i) => (
                <li key={i} className="flex items-start gap-1">
                  <span>{l}</span>
                </li>
              ))}
            </ul>
            {awaiting.preview.warnings.map((w, i) => (
              <p key={i} className="mt-1.5 text-xs text-amber-700 font-medium">
                ⚠ {w}
              </p>
            ))}
            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                onClick={() => void confirm()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-slate-800 disabled:opacity-50"
              >
                <CheckCircle2 size={14} />
                {L('Confirm & Save', 'உறுதி செய்')}
              </button>
              <button
                type="button"
                onClick={cancel}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                {L('Cancel', 'ரத்து')}
              </button>
            </div>
          </div>
        )}

        {busy && (
          <div className="flex items-center gap-2 text-xs text-slate-500 py-1">
            <Loader2 size={14} className="animate-spin text-slate-600" />
            <span>{hasApiKey ? L('Understanding your voice & saving…', 'AI மூலம் குரலை ஆராய்ந்து சேமிக்கிறேன்…') : L('Working…', 'செய்கிறேன்…')}</span>
          </div>
        )}
        {/* The guided entry: one question at a time, then a check before saving (below the conversation, so it is always in view) */}
        {wizard && (() => {
          const fields = wizard.box.fields;
          const f = fields[wizard.index];
          const answered = fields.filter((x) => wizard.answers[x.key] !== undefined && String(wizard.answers[x.key]) !== '').length;
          const pre = f ? wizard.prefill[f.key] : undefined;
          const jump = (i: number) => { const w = wizardRef.current; if (w) askField(w, i); };
          return (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 shadow-xs" data-testid="co-wizard">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-800">
                <span>
                  {wizard.phase === 'review'
                    ? L('Check the details, then save', 'விவரங்களைச் சரிபார்த்து சேமிக்கவும்')
                    : L(`Question ${wizard.index + 1} of ${fields.length}`, `கேள்வி ${wizard.index + 1} / ${fields.length}`)}
                </span>
                <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[9px] font-bold text-slate-800">{answered}/{fields.length} {L('filled', 'நிரப்பப்பட்டது')}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-slate-900 transition-all" style={{ width: `${wizard.phase === 'review' ? 100 : (wizard.index / fields.length) * 100}%` }} />
              </div>

              {wizard.phase === 'ask' && f && (
                <div className="rounded-xl border-2 border-slate-300 bg-white p-3 shadow-xs">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-700">{f.icon} {fieldLabel(f)}{isHardRequired(wizard.box.id, f.key) && <span className="text-red-500"> *</span>}</p>
                  <p className="mt-1 text-sm font-bold leading-snug text-slate-900">{questionFor(f, wizard.box.id, ta ? 'ta' : 'en')}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">{L('e.g.', 'எ.கா.')} {f.example}</p>
                  {f.options && (
                    <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={fieldLabel(f)}>
                      {f.options.map((o) => (
                        <button key={o} type="button" onClick={() => void submitRef.current(o)}
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${String(wizard.answers[f.key] ?? '') === o ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'}`}>{o}</button>
                      ))}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {pre !== undefined && String(pre) !== '' && (
                      <button type="button" onClick={() => void submitRef.current('same')} className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-slate-800">{L(`Keep ${pre}`, `${pre} அப்படியே`)}</button>
                    )}
                    <button type="button" onClick={() => void submitRef.current('skip')} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">{L('Skip', 'தவிர்')}</button>
                    {wizard.index > 0 && <button type="button" onClick={() => void submitRef.current('back')} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">{L('Back', 'பின்')}</button>}
                    <button type="button" onClick={() => cancelWizard()} className="ml-auto text-[11px] font-semibold text-slate-400 underline hover:text-red-600">{L('Cancel', 'ரத்து')}</button>
                  </div>
                </div>
              )}

              {/* everything entered so far; click one to change it */}
              <div className="rounded-lg border border-slate-100 bg-white/95 p-1.5">
                {fields.map((x, i) => {
                  const v = wizard.answers[x.key];
                  const has = v !== undefined && String(v) !== '';
                  const current = wizard.phase === 'ask' && i === wizard.index;
                  const needed = wizard.phase === 'review' && !has && isHardRequired(wizard.box.id, x.key);
                  return (
                    <button key={x.key} type="button" onClick={() => jump(i)} title={L('Click to change', 'மாற்ற கிளிக் செய்யவும்')}
                      className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[11px] hover:bg-slate-50 ${current ? 'bg-slate-50 ring-1 ring-slate-300' : ''}`}>
                      <span className="w-4 shrink-0 text-center">{x.icon}</span>
                      <span className="w-28 shrink-0 truncate font-semibold text-slate-600">{fieldLabel(x)}</span>
                      <span className={`min-w-0 flex-1 truncate ${has ? 'font-bold text-slate-900' : needed ? 'font-bold text-red-600' : 'text-slate-400'}`}>
                        {has ? String(v) : needed ? L('needed', 'தேவை') : wizard.done.includes(x.key) ? L('skipped', 'தவிர்க்கப்பட்டது') : '—'}
                      </span>
                      {wizard.phase === 'review' && <Edit3 size={11} className="shrink-0 text-slate-300" />}
                    </button>
                  );
                })}
              </div>

              {wizard.phase === 'review' && (
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => void finishWizard()} disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50">
                    <CheckCircle2 size={14} />
                    <span>{wizard.box.isNewOnly ? L('Save enquiry', 'Enquiry சேமி') : L(`Save & move to ${wizard.box.name}`, `சேமித்து ${wizard.box.nameTa}-க்கு நகர்த்து`)}</span>
                  </button>
                  <button type="button" onClick={() => cancelWizard()} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">{L('Cancel', 'ரத்து')}</button>
                </div>
              )}
            </div>
          );
        })()}
        <div ref={endRef} />
      </div>

      {/* Microphone error / permission banner */}
      {micError && (
        <div className="flex items-center justify-between gap-1.5 bg-amber-50 border-t border-amber-200 px-3 py-1 text-[11px] text-amber-800 shrink-0">
          <span className="truncate">⚠ {micError}</span>
          <button
            type="button"
            onClick={toggleMicMute}
            className="underline font-bold text-amber-900 shrink-0 hover:text-black cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Mic Test Modal / Diagnostic Overlay */}
      {showMicTester && (
        <div className="border-t border-slate-200 bg-slate-50 p-3 shadow-md animate-in fade-in duration-200 shrink-0">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <span>🎙️</span>
              <span>{L('Microphone Hardware & Speech Diagnostic', 'மைக் வன்பொருள் & பேச்சு சோதனை')}</span>
            </span>
            <button
              type="button"
              onClick={() => setShowMicTester(false)}
              className="rounded p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between text-[11px] text-slate-600">
              <span className="font-semibold">{L('Active Device:', 'செயலில் உள்ள மைக்:')}</span>
              <span className="font-mono text-slate-800 truncate max-w-[200px]">{micTestDevice || 'Detecting...'}</span>
            </div>

            {/* Live Volume Bar during test */}
            <div>
              <div className="flex items-center justify-between text-[10px] text-slate-500 mb-0.5">
                <span>{L('Mic Sound Level:', 'ஒலி அளவு:')} {micTestVol}%</span>
                <span>{micTestRunning ? L('Speak now (e.g. "Finished Goods")...', 'இப்போது பேசுங்கள்...') : ''}</span>
              </div>
              <div className="h-3 w-full rounded-full bg-slate-200 overflow-hidden border border-slate-300">
                <div
                  className={`h-full transition-all duration-75 ${
                    micTestVol > 5 ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                  style={{ width: `${Math.max(2, micTestVol)}%` }}
                />
              </div>
            </div>

            {/* Test Results */}
            {micTestResult && (
              <div className={`p-2 rounded-lg border text-[11px] space-y-1 ${
                micTestResult.hwOk
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}>
                <p className="font-bold flex items-center gap-1">
                  {micTestResult.hwOk ? (
                    <>
                      <CheckCircle2 size={13} className="text-emerald-600" />
                      <span>{L('Microphone Hardware is WORKING! (Peak volume: ', 'மைக் சரியாக வேலை செய்கிறது! (அளவு: ')}{micTestResult.peakVol}%)</span>
                    </>
                  ) : (
                    <>
                      <span>⚠️</span>
                      <span>{L('Microphone Input is 0% (Silent)!', 'மைக் ஒலி அளவு 0% (சத்தம் கேட்கவில்லை)!')}</span>
                    </>
                  )}
                </p>

                {!micTestResult.hwOk && (
                  <p className="text-[10px] text-amber-800 leading-relaxed">
                    {L(
                      'Windows received 0 sound from your microphone. Please check: 1) Windows Settings > Sound > Input: verify correct mic is selected and volume is > 80. 2) Headset hardware mute switch.',
                      'விண்டோஸ் மைக் அமைப்புகளை சரிபார்க்கவும்: ஒலி அளவு > 80 ஆக உள்ளதா மற்றும் மைக் மியூட் செய்யப்படவில்லை என்பதை உறுதிப்படுத்தவும்.'
                    )}
                  </p>
                )}

                {micTestResult.speechHeard ? (
                  <p className="text-[10px] text-slate-700">
                    <span className="font-semibold">{L('Speech Recognized: ', 'கேட்கப்பட்ட வார்த்தை: ')}</span>
                    <span className="font-bold text-slate-800">"{micTestResult.speechHeard}"</span>
                  </p>
                ) : micTestResult.error ? (
                  <p className="text-[10px] text-amber-800">
                    <span className="font-semibold">{L('Speech Engine Note: ', 'பேச்சு என்ஜின் குறிப்பு: ')}</span>
                    <span>{micTestResult.error}</span>
                  </p>
                ) : (
                  <p className="text-[10px] text-slate-500 italic">
                    {L('No words transcribed during 4s test.', '4 வினாடிகளில் வார்த்தைகள் எதுவும் பதிவு செய்யப்படவில்லை.')}
                  </p>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={micTestRunning}
                onClick={runMicTest}
                className="px-3 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] disabled:opacity-50 cursor-pointer"
              >
                {micTestRunning ? L('Listening (4s)...', 'கேட்கிறது (4s)...') : L('Retest Mic', 'மீண்டும் சோதிக்க')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live Speech Recognition Diagnostic Status Bar */}
      <div className="flex items-center justify-between border-t border-slate-100 bg-white px-3.5 py-1.5 text-[11px] text-slate-500 select-none">
        <div className="flex items-center gap-1.5 truncate">
          <span className={`h-2 w-2 rounded-full shrink-0 ${listening ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
          <span className="truncate">{speechStatusText}</span>
        </div>
      </div>

      {/* Input & Continuous Microphone form */}
      <form
        className="flex items-center gap-1.5 bg-white px-2.5 pb-2.5 pt-1 shrink-0"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(input);
        }}
      >
        <button
          type="button"
          onClick={toggleMicMute}
          aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
          title={micMuted ? 'Microphone Muted. Click to listen.' : 'Microphone Listening. Click to mute.'}
          className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white shadow-sm transition-all cursor-pointer ${
            micMuted
              ? 'bg-slate-400 hover:bg-slate-500 text-slate-100'
              : listening
              ? 'bg-emerald-600 hover:bg-emerald-700'
              : 'bg-slate-900 hover:bg-slate-800'
          }`}
        >
          {micMuted ? <MicOff size={18} /> : <Mic size={18} />}
        </button>

<input
          aria-label="Message to Co-worker"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            micMuted
              ? L('Mic is muted. Type command or click mic...', 'மைக் அணைக்கப்பட்டுள்ளது. தட்டச்சு செய்யுங்கள்...')
              : activeBox && !activeBox.isNewOnly && !selectedSourceCard
              ? L(`🎙️ Choose a ${activeBox.sourceStageName} card above or speak name/number...`, `🎙️ மேலே உள்ள கார்டைத் தேர்ந்தெடுக்கவும்...`)
              : wizard
              ? (wizard.phase === 'review'
                ? L('🎙️ Say "yes" to save, "change quantity", or "cancel"...', '🎙️ சேமிக்க "yes", மாற்ற "change quantity", அல்லது "cancel"...')
                : L('🎙️ Say or type the answer (or "skip")...', '🎙️ பதிலைச் சொல்லுங்கள் அல்லது தட்டச்சு செய்யுங்கள் (அல்லது "skip")...'))
              : activeBox && selectedSourceCard
              ? L(`🎙️ Say extra details for #${selectedSourceCard.refNo} (e.g. ${activeBox.fields.map(f => f.label).join(', ')})...`, `🎙️ கூடுதல் விவரங்களைச் சொல்லுங்கள்...`)
              : activeBox && activeBox.isNewOnly
              ? L(`🎙️ Say details for Enquiry (Customer, Part, Qty)...`, `🎙️ விவரங்களைச் சொல்லுங்கள்...`)
              : listening
              ? L('🎙️ Listening… Choose a stage or speak command…', '🎙️ கேட்கிறேன்… ஒரு நிலையைத் தேர்ந்தெடுக்கவும்…')
              : L('Speak or type command…', 'கட்டளை சொல்லுங்கள்…')
          }
          className="h-10 min-w-0 flex-1 rounded-full border border-slate-200 bg-slate-50 px-4 text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:border-slate-300 focus:outline-none focus:ring-2 focus:ring-slate-400/20"
        />

        <button
          type="submit"
          aria-label="Send"
          disabled={busy || !input.trim()}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white shadow-sm transition-all hover:bg-black disabled:opacity-40"
        >
          <Send size={15} />
        </button>
      </form>
    </div>
  );
}

// Alias export for backward compatibility
export const Coworker = Copilot;
