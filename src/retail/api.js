/* API client — same Express endpoints, same payloads/shapes as the legacy frontend. */
import { isTauri } from '@/lib/desktop/isTauri';
import { Capacitor } from '@capacitor/core';

/** The Android app shows its pages from the phone itself (https://localhost), so "/api/..." must go to the website. */
const isPhoneApp = () => { try { return Capacitor.isNativePlatform(); } catch { return false; } };

const SES_KEY = 'cncforge_session';
const CART_KEY = 'cncforge_cart';
const TOKEN_KEY = 'cncforge_gtoken';

export const WEB_ORIGIN = 'https://with-cnc.vercel.app';

export function getApiBase() {
  const envUrl = (typeof import.meta !== 'undefined' && (import.meta?.env?.VITE_API_URL || import.meta?.env?.VITE_API_BASE_URL));
  if (envUrl) return String(envUrl).replace(/\/$/, '');
  if (isTauri() || isPhoneApp()) return WEB_ORIGIN;
  return '';
}

export const API_BASE = getApiBase();

export function resolveUrl(u) {
  if (!u) return u;
  if (/^https?:\/\//i.test(u)) return u;
  const base = API_BASE || (isTauri() ? WEB_ORIGIN : '');
  if (base && u.startsWith('/')) return `${base}${u}`;
  return u;
}

export async function universalFetch(input, init) {
  if (isTauri()) {
    try {
      const { fetch: desktopFetch } = await import('@tauri-apps/plugin-http');
      return await desktopFetch(input, init);
    } catch (e) {
      console.warn('desktopFetch error, falling back to window.fetch:', e);
    }
  }
  return window.fetch(input, init);
}

export function getSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SES_KEY) || 'null');
    if (s && s.role) return s;
  } catch { /* noop */ }
  // No stored session: nobody is signed in. (This used to default to a hard-coded Super Admin, which is why every
  // BI user who opened the Retail Store landed in the Super Admin account.)
  return null;
}
export function setSession(s) {
  if (s) localStorage.setItem(SES_KEY, JSON.stringify(s));
  else localStorage.removeItem(SES_KEY);
}
export function getCart() {
  try { return JSON.parse(localStorage.getItem(CART_KEY) || '[]'); } catch { return []; }
}
export function setCart(c) { localStorage.setItem(CART_KEY, JSON.stringify(c)); }

export function googleToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || null;
  } catch {
    return null;
  }
}
export function setGoogleToken(t) {
  try {
    if (t) {
      sessionStorage.setItem(TOKEN_KEY, t);
      localStorage.setItem(TOKEN_KEY, t);
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch { /* noop */ }
}

export async function getAuthToken() {
  // The live sign-in first: Supabase refreshes it by itself. The saved copy is only refreshed while the Retail Store app is
  // open, so on BI pages (Access Management...) it went stale after an hour and the server answered "Account pending approval".
  try {
    const { supabase } = await import('@/lib/supabase');
    const { data: { session } } = await supabase.auth.getSession();
    const live = session?.access_token || null;
    if (live) {
      if (live !== googleToken()) setGoogleToken(live);
      return live;
    }
  } catch {
    // no Supabase session here: use the saved token below
  }
  return googleToken();
}

export function headers() {
  const s = getSession() || { role: 'sales_user', companyId: 'C-ARGUS', name: 'Argus User' };
  const t = googleToken();
  const cid = s.role === 'super_admin' ? (s.companyId || '') : (s.companyId || 'C-ARGUS');
  return {
    'Content-Type': 'application/json',
    'x-role': s.role || 'sales_user',
    'x-company-id': cid,
    'x-user-name': s.name || '',
    'x-user-email': s.email || '',
    'x-user-id': s.id || '',
    ...(t ? { Authorization: 'Bearer ' + t } : {})
  };
}

export async function headersAsync() {
  const s = getSession() || { role: 'sales_user', companyId: 'C-ARGUS', name: 'Argus User' };
  const t = await getAuthToken();
  const cid = s.role === 'super_admin' ? (s.companyId || '') : (s.companyId || 'C-ARGUS');
  return {
    'Content-Type': 'application/json',
    'x-role': s.role || 'sales_user',
    'x-company-id': cid,
    'x-user-name': s.name || '',
    'x-user-email': s.email || '',
    'x-user-id': s.id || '',
    ...(t ? { Authorization: 'Bearer ' + t } : {})
  };
}

async function req(method, url, body) {
  const fullUrl = resolveUrl(url);
  const h = await headersAsync();
  const r = await universalFetch(fullUrl, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j && j.error) || ('HTTP ' + r.status));
  return j.data;
}

export const api = {
  get: (u) => req('GET', u),
  post: (u, b) => req('POST', u, b),
  put: (u, b) => req('PUT', u, b),
  patch: (u, b) => req('PATCH', u, b),
  del: (u) => req('DELETE', u)
};

export async function uploadFiles(files) {
  const s = getSession() || { role: 'sales_user', companyId: 'C-ARGUS', name: 'Argus User' };
  const t = await getAuthToken();
  const cid = s.role === 'super_admin' ? (s.companyId || '') : (s.companyId || 'C-ARGUS');
  const fd = new FormData();
  [...files].forEach((f) => fd.append('files', f));
  const fullUrl = resolveUrl('/api/uploads');
  const r = await universalFetch(fullUrl, {
    method: 'POST',
    headers: {
      'x-role': s.role || 'sales_user',
      'x-company-id': cid,
      'x-user-name': s.name || '',
      ...(t ? { Authorization: 'Bearer ' + t } : {})
    },
    body: fd
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j && j.error) || ('HTTP ' + r.status));
  return j.data;
}

export const fmt = (n) => (n == null ? 'On request' : '₹' + Number(n).toLocaleString('en-IN'));
export const imgFallback = (seed, w = 700, h = 525) =>
  `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 24 24" fill="none" stroke="%2394a3b8" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="background-color:%23f1f5f9"><rect width="24" height="24" fill="%23f1f5f9"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>`;
