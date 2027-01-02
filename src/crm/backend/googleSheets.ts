// Leads CRM: linked Google Sheets. A sheet shared as "Anyone with the link can view" is read as CSV (Google serves it to
// the browser directly), mapped exactly like Import CSV (Meta lead-ads sheets included) and its new rows become leads.
// A row already brought in is skipped (its id column, or a fixed fingerprint of name + e-mail + phone + its date cells,
// kept in external_id). A new row for someone already in (same e-mail or phone) does not make a second lead: that
// lead is tagged "came again" with a note.
//
// A sheet can be switched Off: its leads then show nowhere in BI until it is On again. Each sync tells the database which
// leads are the sheet's (crm_tag_sheet_leads); the hiding is done there (20270120000000_crm_sheet_switch.sql).
//
// The links live in crm_settings under the key 'google_sheets' (only CRM admins may change settings). Syncing needs the
// import permission only; the last-sync note is saved when the person may write settings (best effort).

import { can, PERMISSIONS } from '../lib/permissions';
import { fail, must, nowIso, requirePerm, T, type Ctx, type Route } from './core';
import { xlsxToTabs, type XlsxTab } from '../../lib/xlsxRead';
import { parseCsv, parseTabs, isSalesPerson, phoneKey, syncSheetRows, type ParsedFile } from './leads';

const KEY = 'google_sheets';
/** how old a sheet's last sync must be before the automatic sync reads it again */
export const AUTO_SYNC_MS = 5 * 60_000;

export interface SheetLink {
  id: string;
  name: string;
  url: string;
  /** spreadsheet id, or the 2PACX… id of a "Publish to web" link */
  sheet_id: string;
  published: boolean;
  gid: string;
  auto: boolean;
  /** every tab of the spreadsheet comes in, not only the linked one (sheets connected before this have it off) */
  all_tabs?: boolean;
  /** switched off: not read, and its leads show nowhere */
  off?: boolean;
  /** how many leads that hides */
  off_leads?: number;
  created_at: string;
  created_by: string;
  last_synced_at: string | null;
  last_result: { created: number; came_again?: number; skipped: number; failed: number; total: number; error?: string; tabs?: { name: string; rows: number }[]; left_out?: string[]; only_linked?: boolean } | null;
}

async function loadLinks(ctx: Ctx): Promise<SheetLink[]> {
  const rows = must(await ctx.db.from(T.settings).select('value').eq('company_id', ctx.companyId).eq('key', KEY).limit(1)) as { value: { sheets?: SheetLink[] } }[];
  const list = rows[0]?.value?.sheets;
  return Array.isArray(list) ? list : [];
}

async function saveLinks(ctx: Ctx, sheets: SheetLink[]): Promise<void> {
  must(await ctx.db.from(T.settings)
    .upsert({ company_id: ctx.companyId, key: KEY, value: { sheets }, updated_by: ctx.userId }, { onConflict: 'company_id,key' })
    .select('key'));
}

/** Read the spreadsheet id and tab (gid) from any Google Sheets link. */
export function parseSheetUrl(url: string): { sheet_id: string; published: boolean; gid: string } | null {
  const u = url.trim();
  const pub = u.match(/\/spreadsheets\/d\/e\/([a-zA-Z0-9_-]+)/);
  const plain = u.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/);
  const gid = (u.match(/[#&?]gid=(\d+)/) || [])[1] || '0';
  if (pub) return { sheet_id: pub[1], published: true, gid };
  if (plain) return { sheet_id: plain[1], published: false, gid };
  return null;
}

function csvUrl(l: Pick<SheetLink, 'sheet_id' | 'published' | 'gid'>): string {
  return l.published
    ? `https://docs.google.com/spreadsheets/d/e/${l.sheet_id}/pub?output=csv&gid=${encodeURIComponent(l.gid)}`
    : `https://docs.google.com/spreadsheets/d/${l.sheet_id}/export?format=csv&gid=${encodeURIComponent(l.gid)}`;
}

const NOT_SHARED = 'Google did not give the sheet out. In the sheet click Share → General access → "Anyone with the link" (Viewer), then try again.';

/** The sheet's rows as CSV bytes (throws a clear message when the sheet is private or the link is wrong). */
async function fetchSheet(l: Pick<SheetLink, 'sheet_id' | 'published' | 'gid'>): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await fetch(csvUrl(l), { cache: 'no-store', credentials: 'omit' });
  } catch {
    // a private sheet answers with a redirect to the Google sign-in page, which the browser blocks
    fail(422, 'validation_error', NOT_SHARED);
  }
  if (res.status === 404) fail(422, 'validation_error', 'That sheet or tab was not found. Check the link (open the sheet, pick the tab, copy the address bar).');
  if (!res.ok) fail(422, 'validation_error', `${NOT_SHARED} (Google answered ${res.status}.)`);
  if (/text\/html/i.test(res.headers.get('content-type') || '')) fail(422, 'validation_error', NOT_SHARED);
  return new Uint8Array(await res.arrayBuffer());
}

type Result = NonNullable<SheetLink['last_result']>;

/** The whole spreadsheet as an Excel file: the only way Google gives all tabs at once. */
async function fetchTabs(l: Pick<SheetLink, 'sheet_id' | 'published'>): Promise<XlsxTab[]> {
  const url = l.published
    ? `https://docs.google.com/spreadsheets/d/e/${l.sheet_id}/pub?output=xlsx`
    : `https://docs.google.com/spreadsheets/d/${l.sheet_id}/export?format=xlsx`;
  const res = await fetch(url, { cache: 'no-store', credentials: 'omit' });
  if (!res.ok) throw new Error(`Google answered ${res.status}.`);
  return xlsxToTabs(await res.arrayBuffer());
}

type ReadSheet = ParsedFile & { tabs?: { name: string; rows: number }[]; left_out?: string[]; only_linked?: boolean };
async function readSheet(l: Pick<SheetLink, 'sheet_id' | 'published' | 'gid' | 'name' | 'all_tabs'>): Promise<ReadSheet> {
  const name = `Google Sheet: ${l.name}`.slice(0, 300);
  const opts = { fingerprintPrefix: 'gs-' };
  const linked = await fetchSheet(l);
  if (!l.all_tabs) return parseCsv(linked, name, opts);
  let tabs: XlsxTab[];
  try { tabs = await fetchTabs(l); } catch { return { ...parseCsv(linked, name, opts), only_linked: true }; }
  return parseTabs(linked, tabs, name, opts);
}

/** The leads of this sheet: those that came in from its rows, or (everyone) also every lead of a person who is in it, by
    e-mail or phone, wherever the lead came from first. All leads are read once, 1000 at a time: a long sheet asked row
    by row took minutes. */
async function leadsOfSheet(ctx: Ctx, parsed: ParsedFile, everyone = false): Promise<string[]> {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const rows = new Map<string, { email: string; phone: string }>();
  const emails = new Set<string>();
  const phones = new Set<string>();
  for (const r of parsed.rows) {
    const who = { email: text(r.values.email).toLowerCase(), phone: phoneKey(r.values.phone) };
    if (who.email) emails.add(who.email);
    if (who.phone) phones.add(who.phone);
    for (const id of [text(r.values.external_id), ...(r.alt_ids ?? [])]) if (id) rows.set(id, who);
  }
  const found: string[] = [];
  for (let at = 0; ; at += 1000) {
    const data = must(await ctx.db.from(T.leads).select('id, external_id, email, phone').eq('company_id', ctx.companyId).is('deleted_at', null)
      .order('id').range(at, at + 999)) as { id: string; external_id: string | null; email: string | null; phone: string | null }[];
    for (const l of data) {
      const ext = text(l.external_id), email = text(l.email).toLowerCase(), phone = phoneKey(l.phone);
      const who = ext ? rows.get(ext) : undefined;
      // a short id (1, 2, 3 ...) can also be another list's: then the e-mail or phone must agree
      const fromRow = who && (ext.length >= 10 || (who.email && who.email === email) || (who.phone && who.phone === phone));
      if (fromRow || (everyone && (emails.has(email) || phones.has(phone)))) found.push(l.id);
    }
    if (data.length < 1000) return found;
  }
}

const NEEDS_UPDATE = 'Switching a sheet off needs its database update first (supabase/migrations/20270120000000_crm_sheet_switch.sql).';

/** Tell the database which leads are this sheet's. */
async function tagLeads(ctx: Ctx, l: SheetLink, leads: string[]): Promise<void> {
  if (!leads.length) return;
  const { error } = await ctx.db.rpc('crm_tag_sheet_leads', { p_company: ctx.companyId, p_link: l.id, p_leads: leads });
  if (error) fail(422, 'validation_error', /crm_tag_sheet_leads/.test(error.message || '') ? NEEDS_UPDATE : error.message);
}

/** Off: find everyone who is in the sheet (also leads that were in BI before it) and hide them. On: show them again. */
async function switchSheet(ctx: Ctx, l: SheetLink, off: boolean): Promise<{ leads: number; unread: boolean }> {
  let parsed: ParsedFile | null = null;
  if (off) { try { parsed = await readSheet(l); } catch { /* no longer shared: the leads known so far are hidden */ } }
  if (parsed) await tagLeads(ctx, l, await leadsOfSheet(ctx, parsed, true));
  const { data, error } = await ctx.db.rpc('crm_switch_sheet', { p_company: ctx.companyId, p_link: l.id, p_off: off });
  if (error) fail(422, 'validation_error', /crm_switch_sheet/.test(error.message || '') ? NEEDS_UPDATE : error.message);
  return { leads: Number(data) || 0, unread: off && !parsed };
}

/** What a running sync is doing now, for the Google Sheets window. */
export const SHEET_PROGRESS = 'crm:sheet-progress';
function tell(id: string, text: string): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SHEET_PROGRESS, { detail: { id, text } }));
}

/** The syncs running now. The automatic sync must not start a sheet that is still being connected or synced: the two
    would save the same rows and get in each other's way. Whoever asks second gets the running one's answer. */
const running = new Map<string, Promise<Result>>();
function syncOne(ctx: Ctx, l: SheetLink, already?: ReadSheet): Promise<Result> {
  const key = `${ctx.companyId}:${l.id}:${l.all_tabs ? 'all' : 'one'}`;
  const now = running.get(key);
  if (now) return now;
  const work = syncNow(ctx, l, already).finally(() => { running.delete(key); tell(l.id, ''); });
  running.set(key, work);
  return work;
}

/** Bring the sheet's new rows in as leads (a person already in is marked "came again" instead of added twice). */
async function syncNow(ctx: Ctx, l: SheetLink, already?: ReadSheet): Promise<Result> {
  try {
    if (!already) tell(l.id, 'Reading the sheet…');
    const parsed = already ?? await readSheet(l);
    tell(l.id, `Checking ${parsed.rows.length.toLocaleString('en-IN')} rows…`);
    const out = await syncSheetRows(ctx, parsed, `Google Sheet "${l.name}"`, (text) => tell(l.id, text));
    try { await tagLeads(ctx, l, await leadsOfSheet(ctx, parsed)); } catch { /* the leads are in; the next sync tells it again */ }
    return { created: out.created, came_again: out.came_again, skipped: out.skipped + out.invalid, failed: out.failed.length, total: out.total,
      ...(parsed.tabs ? { tabs: parsed.tabs, left_out: parsed.left_out } : {}), ...(parsed.only_linked ? { only_linked: true } : {}) };
  } catch (e) {
    return { created: 0, came_again: 0, skipped: 0, failed: 0, total: 0, error: (e as Error)?.message || 'The sheet could not be read.' };
  }
}

/** Save the last-sync note on the links (only people who may write settings can; others just skip it). */
async function noteResults(ctx: Ctx, results: Map<string, Result>): Promise<void> {
  if (!results.size || !can(ctx.role, PERMISSIONS.SETTINGS_MANAGE)) return;
  try {
    const links = await loadLinks(ctx);
    const at = nowIso();
    await saveLinks(ctx, links.map((l) => (results.has(l.id) ? { ...l, last_synced_at: at, last_result: results.get(l.id) as Result } : l)));
  } catch { /* best effort */ }
}

/** A Sales person sees only their own leads, so their computer cannot tell which rows of a sheet are already in. */
const notForSales = () => fail(403, 'forbidden', 'Google Sheets are synced by a CRM admin or manager. New leads then come to you by themselves.');

export const googleSheetRoutes: Route[] = [
  {
    method: 'GET', path: '/google-sheets',
    handler: async (ctx) => ({ data: await loadLinks(ctx) }),
  },
  {
    // connect: check the sheet can be read and looks like leads, save it, then bring its rows in
    method: 'POST', path: '/google-sheets',
    handler: async (ctx, req) => {
      requirePerm(ctx, PERMISSIONS.SETTINGS_MANAGE, 'Only a CRM admin can connect a Google Sheet.');
      requirePerm(ctx, PERMISSIONS.LEAD_IMPORT, 'Your role cannot import leads.');
      const url = String(req.body?.url ?? '').trim();
      const where = parseSheetUrl(url);
      if (!where) fail(422, 'validation_error', 'Paste the Google Sheet link (it looks like https://docs.google.com/spreadsheets/d/…).');
      const loc = where as NonNullable<typeof where>;
      const links = await loadLinks(ctx);
      if (links.some((l) => l.sheet_id === loc.sheet_id)) fail(409, 'conflict', 'This spreadsheet is already connected. Tick "All tabs" on it below to bring in its other tabs too.');
      const name = String(req.body?.name ?? '').trim().slice(0, 120) || `Sheet ${links.length + 1}`;
      const id = crypto.randomUUID();
      tell(id, 'Reading the sheet…');
      const parsed = await readSheet({ ...loc, name, all_tabs: true }); // throws a clear message when no tab has a name / company / e-mail column
      const link: SheetLink = {
        id, name,
        url, ...loc,
        auto: req.body?.auto !== false, all_tabs: true,
        created_at: nowIso(), created_by: ctx.userId,
        last_synced_at: null, last_result: null,
      };
      await saveLinks(ctx, [...links, link]);
      const result = await syncOne(ctx, link, parsed);
      await noteResults(ctx, new Map([[link.id, result]]));
      return { link, result };
    },
  },
  {
    // sync every connected sheet. ?auto=1: only those with automatic sync on and not read in the last few minutes
    method: 'POST', path: '/google-sheets/sync',
    handler: async (ctx, req) => {
      requirePerm(ctx, PERMISSIONS.LEAD_IMPORT, 'Your role cannot import leads.');
      const auto = req.query.get('auto') === '1';
      if (await isSalesPerson(ctx)) { if (auto) return { data: [] }; notForSales(); }
      const links = (await loadLinks(ctx)).filter((l) => !l.off && (!auto || (l.auto && (!l.last_synced_at || Date.now() - Date.parse(l.last_synced_at) >= AUTO_SYNC_MS - 15_000))));
      const results = new Map<string, Result>();
      for (const l of links) results.set(l.id, await syncOne(ctx, l));
      await noteResults(ctx, results);
      return { data: links.map((l) => ({ id: l.id, name: l.name, ...(results.get(l.id) as Result) })) };
    },
  },
  {
    method: 'POST', path: '/google-sheets/:id/sync',
    handler: async (ctx, req) => {
      requirePerm(ctx, PERMISSIONS.LEAD_IMPORT, 'Your role cannot import leads.');
      const link = (await loadLinks(ctx)).find((l) => l.id === req.params.id);
      if (!link) fail(404, 'not_found', 'That sheet is no longer connected.');
      if ((link as SheetLink).off) fail(409, 'conflict', 'This sheet is off. Turn it on first.');
      if (await isSalesPerson(ctx)) notForSales();
      const result = await syncOne(ctx, link as SheetLink);
      await noteResults(ctx, new Map([[(link as SheetLink).id, result]]));
      return { result };
    },
  },
  {
    method: 'PATCH', path: '/google-sheets/:id',
    handler: async (ctx, req) => {
      requirePerm(ctx, PERMISSIONS.SETTINGS_MANAGE, 'Only a CRM admin can change connected sheets.');
      const links = await loadLinks(ctx);
      const i = links.findIndex((l) => l.id === req.params.id);
      if (i < 0) fail(404, 'not_found', 'That sheet is no longer connected.');
      if (typeof req.body?.off === 'boolean') {
        const done = await switchSheet(ctx, links[i], req.body.off);
        return { ...links[i], off: req.body.off, off_leads: req.body.off ? done.leads : 0, ...done };
      }
      const next = { ...links[i] };
      if (typeof req.body?.auto === 'boolean') next.auto = req.body.auto;
      if (typeof req.body?.all_tabs === 'boolean') {
        if (req.body.all_tabs && links.some((l) => l.id !== next.id && l.sheet_id === next.sheet_id)) {
          fail(409, 'conflict', 'Another tab of this spreadsheet is connected separately. Disconnect that one first, then tick "All tabs".');
        }
        next.all_tabs = req.body.all_tabs;
      }
      if (typeof req.body?.name === 'string' && req.body.name.trim()) next.name = req.body.name.trim().slice(0, 120);
      links[i] = next;
      await saveLinks(ctx, links);
      return next;
    },
  },
  {
    // disconnect only: leads already brought in stay
    method: 'DELETE', path: '/google-sheets/:id',
    handler: async (ctx, req) => {
      requirePerm(ctx, PERMISSIONS.SETTINGS_MANAGE, 'Only a CRM admin can disconnect a sheet.');
      const links = await loadLinks(ctx);
      const link = links.find((l) => l.id === req.params.id);
      if (!link) fail(404, 'not_found', 'That sheet is no longer connected.');
      // otherwise its leads would stay hidden with no switch left to bring them back
      if (link?.off) fail(409, 'conflict', 'This sheet is off, so its leads are hidden. Turn it on first, then disconnect it.');
      await saveLinks(ctx, links.filter((l) => l.id !== req.params.id));
      return { id: req.params.id, deleted: true };
    },
  },
];
