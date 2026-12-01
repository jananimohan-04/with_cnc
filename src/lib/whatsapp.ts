// WhatsApp menu: calls to our server's /api/whatsapp routes (which talk to the OpenWA gateway).

import { supabase } from '@/lib/supabase';
import { API_BASE } from '@/retail/api';

// same address as the rest of the app: this site's own /api (the local server when run locally), the website from the phone app
const BASE = String(API_BASE || '').replace(/\/+$/, '');

export interface WaSession { status: string; phone: string; name: string; error?: string }
export interface WaNumber extends WaSession { line: string }
export interface WaChat { id: string; name: string; phone?: string; isGroup: boolean; unreadCount: number; timestamp: number; lastMessage?: string; lastMessageType?: string; pinned?: boolean; archived?: boolean; muted?: boolean }
export interface WaMessage {
  id: string; fromMe: boolean; body: string; type: string; timestamp: number; author: string; senderPhone?: string; isForwarded?: boolean;
  hasMedia: boolean; mimetype: string; filename: string; mediaData: string;
  quoted: { id: string; body: string } | null;
  location: { latitude: number; longitude: number; description?: string; address?: string; url?: string } | null;
  poll: { name: string; options: string[]; allowMultipleAnswers?: boolean } | null;
  contact: unknown;
  status: '' | 'pending' | 'sent' | 'delivered' | 'read' | 'failed';
}
export interface WaTemplate { id: string; name: string; body: string; createdAt?: string; updatedAt?: string }
export type WaPerm = 'view' | 'create' | 'edit' | 'approve';

// the company number in use ('' = the main number), kept per browser
let currentLine = (() => { try { return localStorage.getItem('wa-line') || ''; } catch { return ''; } })();
export const getWaLine = () => currentLine;
export function setWaLine(line: string) { currentLine = line; try { localStorage.setItem('wa-line', line); } catch { /* not kept */ } }

async function token() {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? '';
}

export async function waApi<T = any>(companyId: string | null | undefined, path: string, opts: { method?: string; body?: Record<string, unknown>; query?: Record<string, string>; line?: string } = {}): Promise<T> {
  if (!companyId) throw new Error('Choose a company first.');
  const method = opts.method || 'GET';
  const line = opts.line ?? currentLine;
  const q = new URLSearchParams({ ...(method === 'GET' ? { companyId, line } : {}), ...(opts.query || {}) }).toString();
  const r = await fetch(`${BASE}/api/whatsapp/${path}${q ? `?${q}` : ''}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token()}` },
    body: method === 'GET' ? undefined : JSON.stringify({ companyId, line, ...(opts.body || {}) }),
  });
  const j = await r.json().catch(() => ({})) as { ok?: boolean; error?: string } & T;
  if (!r.ok || !j.ok) throw new Error(j.error || `WhatsApp request failed (${r.status}).`);
  return j;
}

/** One allow-listed gateway action (see ACTIONS in server/whatsapp/routes.cjs). */
export async function waDo<T = any>(companyId: string | null | undefined, perm: WaPerm, action: string, params: Record<string, unknown> = {}): Promise<T> {
  const j = await waApi<{ data: T }>(companyId, `do/${perm}`, { method: 'POST', body: { action, params } });
  return j.data;
}

/** The file of a message as a local URL (the caller revokes it). */
export async function waMediaUrl(companyId: string | null | undefined, chatId: string, messageId: string): Promise<string> {
  const q = new URLSearchParams({ companyId: companyId || '', line: currentLine, chatId, messageId }).toString();
  const r = await fetch(`${BASE}/api/whatsapp/media?${q}`, { headers: { Authorization: `Bearer ${await token()}` } });
  if (!r.ok) {
    const j = await r.json().catch(() => ({})) as { error?: string };
    throw new Error(j.error || 'The file could not be loaded.');
  }
  return URL.createObjectURL(await r.blob());
}

/** A Blob as base64 (without the data: prefix). */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]+,/, ''));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

/** Sends a PDF (or any file) to a WhatsApp number from the company's linked number. */
export async function sendWhatsAppDocument(companyId: string | null | undefined, to: string, blob: Blob, filename: string, caption = '') {
  const base64 = await blobToBase64(blob);
  return waApi(companyId, 'send-document', { method: 'POST', body: { to, base64, filename, caption, mimetype: blob.type || 'application/pdf' } });
}

/** Sends any file as the right kind of WhatsApp message (photo, video, voice note, document). */
export async function sendWhatsAppFile(companyId: string | null | undefined, chatId: string, file: File, caption = '', asVoiceNote = false) {
  const base64 = await blobToBase64(file);
  const mimetype = file.type || 'application/octet-stream';
  const common = { chatId, base64, mimetype, filename: file.name, caption };
  if (/^image\/(webp)$/.test(mimetype) && /sticker/i.test(file.name)) return waDo(companyId, 'create', 'send.sticker', common);
  if (/^image\//.test(mimetype)) return waDo(companyId, 'create', 'send.image', common);
  if (/^video\//.test(mimetype)) return waDo(companyId, 'create', 'send.video', common);
  if (/^audio\//.test(mimetype)) return waDo(companyId, 'create', 'send.audio', { ...common, ptt: asVoiceNote });
  return waApi(companyId, 'send-document', { method: 'POST', body: { to: chatId, base64, filename: file.name, caption, mimetype } });
}

/** Display form of a WhatsApp chat id: "919876543210@c.us" -> "+91 98765 43210". */
export function waPhone(chatId: string): string {
  if (/@g\.us$/.test(String(chatId))) return 'Group';
  const d = String(chatId || '').split('@')[0].replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) return `+91 ${d.slice(2, 7)} ${d.slice(7)}`;
  return d ? `+${d}` : chatId;
}

/** "98765 43210" -> "919876543210@c.us" (for opening a chat in the app). */
export function waChatId(number: string): string {
  const t = String(number || '').trim();
  if (t.includes('@')) return t;
  let d = t.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = '91' + d;
  return `${d}@c.us`;
}
