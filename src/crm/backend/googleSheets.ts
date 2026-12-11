// Leads CRM: linked Google Sheets. A sheet shared as "Anyone with the link can view" is read as CSV (Google serves it to
// the browser directly), mapped exactly like Import CSV (Meta lead-ads sheets included) and its new rows become leads.
// Rows already brought in are skipped: by e-mail, by the sheet's own id column, or by a fixed fingerprint of
// name + e-mail + phone (kept in external_id), so a sheet can be synced again and again.
//
// The links live in crm_settings under the key 'google_sheets' (only CRM admins may change settings). Syncing needs the
// import permission only; the last-sync note is saved when the person may write settings (best effort).

import { can, PERMISSIONS } from '../lib/permissions';
import { fail, must, nowIso, requirePerm, T, type Ctx, type Route } from './core';
import { importLeads, parseCsv } from './leads';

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
  created_at: string;
  created_by: string;
  last_synced_at: string | null;
  last_result: { created: number; skipped: number; failed: number; total: number; error?: string } | null;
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

/** Bring the sheet's new rows in as leads. */
async function syncOne(ctx: Ctx, l: SheetLink): Promise<Result & { report?: unknown }> {
  try {
    const bytes = await fetchSheet(l);
    const parsed = parseCsv(bytes, `Google Sheet: ${l.name}`.slice(0, 300), { fingerprintPrefix: 'gs-' });
    const out = await importLeads(ctx, { params: {}, query: new URLSearchParams('dry_run=false&skip_duplicates=true'), body: null }, parsed) as Record<string, unknown>;
    const failedList = (out.failed as { message: string }[] | undefined) ?? [];
    // a lead someone else already brought in (two people syncing at once) is caught by the database: not a failure
    const dupes = failedList.filter((f) => /duplicate key|already/i.test(f.message)).length;
    return {
      created: Number(out.created) || 0,
      skipped: (Number(out.skipped) || 0) + dupes,
      failed: failedList.length - dupes,
      total: Number(out.total_rows) || 0,
      report: { ...out, failed: failedList.filter((f) => !/duplicate key|already/i.test(f.message)) },
    };
  } catch (e) {
    return { created: 0, skipped: 0, failed: 0, total: 0, error: (e as Error)?.message || 'The sheet could not be read.' };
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

const strip = (r: Result & { report?: unknown }): Result => {
  const { report: _r, ...rest } = r; // eslint-disable-line @typescript-eslint/no-unused-vars
  return rest;
};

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
      parseCsv(await fetchSheet(loc), 'sheet'); // throws a clear message when there is no name / e-mail column
      const links = await loadLinks(ctx);
      if (links.some((l) => l.sheet_id === loc.sheet_id && l.gid === loc.gid)) fail(409, 'conflict', 'This sheet (and tab) is already connected.');
      const link: SheetLink = {
        id: crypto.randomUUID(),
        name: String(req.body?.name ?? '').trim().slice(0, 120) || `Sheet ${links.length + 1}`,
        url, ...loc,
        auto: req.body?.auto !== false,
        created_at: nowIso(), created_by: ctx.userId,
        last_synced_at: null, last_result: null,
      };
      await saveLinks(ctx, [...links, link]);
      const result = await syncOne(ctx, link);
      await noteResults(ctx, new Map([[link.id, strip(result)]]));
      return { link, result };
    },
  },
  {
    // sync every connected sheet. ?auto=1: only those with automatic sync on and not read in the last few minutes
    method: 'POST', path: '/google-sheets/sync',
    handler: async (ctx, req) => {
      requirePerm(ctx, PERMISSIONS.LEAD_IMPORT, 'Your role cannot import leads.');
      const auto = req.query.get('auto') === '1';
      const links = (await loadLinks(ctx)).filter((l) => !auto || (l.auto && (!l.last_synced_at || Date.now() - Date.parse(l.last_synced_at) >= AUTO_SYNC_MS - 15_000)));
      const results = new Map<string, Result>();
      for (const l of links) results.set(l.id, strip(await syncOne(ctx, l)));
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
      const result = await syncOne(ctx, link as SheetLink);
      await noteResults(ctx, new Map([[(link as SheetLink).id, strip(result)]]));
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
      const next = { ...links[i] };
      if (typeof req.body?.auto === 'boolean') next.auto = req.body.auto;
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
      if (!links.some((l) => l.id === req.params.id)) fail(404, 'not_found', 'That sheet is no longer connected.');
      await saveLinks(ctx, links.filter((l) => l.id !== req.params.id));
      return { id: req.params.id, deleted: true };
    },
  },
];
