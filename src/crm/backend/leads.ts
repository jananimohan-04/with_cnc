// Leads CRM inside BI: lead CRUD, kanban moves, bulk actions, CSV import/export, notes and activity
// (originally backend/app/routers/leads.py with services/lead_query.py, services/csv_import.py and services/related.py).
//
// Every query runs with the signed-in person's session, so row security (crm_* policies) is the real guard; the role
// checks below give the same early messages the FastAPI routes gave. Activity rows for created / status / assignment /
// archive changes are written by database triggers, exactly as in the original.

import { leadsOfSheets, sheetFiles, type ImportLine, type SheetFile, type SheetLead } from '../lib/sheetFiles';
import { categoryOf } from '../lib/category';
import { can, PERMISSIONS, type Permission } from '../lib/permissions';
import {
  clearPeople, dbError, fail, nowIso, pageResult, personMap, isMember, people, T, SOCIAL_LEAD_COLUMNS, socialHubReady, leadInterestReady,
  type Ctx, type Req, type Route,
} from './core';
import { nudgeConversions } from './conversions';
import { memo } from './memo';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** A database row (crm_* tables are not in a generated Database type). */
type Row = Record<string, any>;
/* eslint-enable @typescript-eslint/no-explicit-any */

// ====================================================================== constants (lead_query.py / csv_import.py)
const LEAD_COLUMNS =
  'id, company_id, full_name, email, phone, organization, job_title, website, ' +
  'source, campaign, external_id, status, priority, assigned_to, created_by, ' +
  'tags, notes, sort_order, next_follow_up_at, archived_at, deleted_at, ' +
  'created_at, updated_at';
const SOCIAL_COLUMNS = LEAD_COLUMNS + ', ' + SOCIAL_LEAD_COLUMNS.join(', ');
/** The columns to read: the SocialHub ones too once its SQL has been run. */
const leadCols = async (ctx: Ctx) =>
  ((await socialHubReady(ctx)) ? SOCIAL_COLUMNS : LEAD_COLUMNS) + ((await leadInterestReady(ctx)) ? ', interested_in' : '');

const SORTABLE = [
  'created_at', 'updated_at', 'full_name', 'status', 'priority',
  'next_follow_up_at', 'sort_order', 'organization', 'email',
];

const LEAD_SOURCES = [
  'facebook', 'instagram', 'linkedin', 'google_ads', 'youtube', 'website_form', 'csv_import',
  'manual', 'referral', 'email', 'phone', 'event', 'other',
  // Additional Channels (allowed by the source check in 20261220000000_crm_additional_channels.sql)
  'x', 'google_business', 'pinterest', 'threads', 'bluesky', 'mastodon', 'whatsapp', 'telegram', 'snapchat', 'arattai',
] as const;
const LEAD_STATUSES = ['new', 'assigned', 'contacted', 'interested', 'follow_up', 'qualified', 'demo', 'quotation', 'proforma', 'proposal', 'negotiation', 'paid', 'converted', 'lost'] as const;
const LEAD_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
const BULK_ACTIONS = ['status', 'assign', 'unassign', 'priority', 'archive', 'unarchive', 'delete', 'tag', 'untag'] as const;

const MAX_PAGE_SIZE = 200;          // settings.max_page_size
const CSV_MAX_ROWS = 20_000;        // settings.csv_max_rows
const CSV_UPLOAD_MAX_BYTES = 20 * 1024 * 1024; // the import screen allows 20 MB (parsed in the browser; rows are capped at CSV_MAX_ROWS)

const NOTE_COLUMNS = 'id, lead_id, company_id, author_id, body, is_pinned, created_at, updated_at';

// ====================================================================== errors (errors.py / rbac.py)
interface FieldError { field: string; message: string }

/** Collects pydantic-style field errors; throws the same 422 envelope as RequestValidationError. */
class Check {
  errors: FieldError[] = [];
  add(field: string, message: string) { this.errors.push({ field, message }); }
  get ok() { return this.errors.length === 0; }
  done(): void {
    if (this.errors.length) fail(422, 'validation_error', 'Some of the submitted values are invalid.', { fields: this.errors });
  }
}

/** ctx.require(...) in deps.py: passes when the role holds any of the permissions. */
function need(ctx: Ctx, ...perms: Permission[]): void {
  if (perms.some((p) => can(ctx.role, p))) return;
  fail(403, 'forbidden', `Your role (${ctx.role || 'none'}) does not allow this action.`, {
    required_permissions: perms, role: ctx.role,
  });
}

/** rbac.may_touch_lead */
function mayTouchLead(ctx: Ctx, lead: Row): boolean {
  if (can(ctx.role, PERMISSIONS.LEAD_UPDATE_ANY)) return true;
  if (!can(ctx.role, PERMISSIONS.LEAD_UPDATE_OWN)) return false;
  return lead.assigned_to === ctx.userId || lead.created_by === ctx.userId;
}

function checkCanTouch(ctx: Ctx, lead: Row): void {
  if (!mayTouchLead(ctx, lead)) {
    fail(403, 'forbidden', `As a ${ctx.role} you can only change leads assigned to you or that you created.`, {
      lead_id: lead.id, role: ctx.role,
    });
  }
}

/** translate_supabase_error, for the cases where it worded things differently from core.dbError. */
function dbFail(error: { code?: string; message?: string; details?: string } | null | undefined): never {
  const code = error?.code ?? '';
  const message = error?.message ?? '';
  if (code === '23505' || /duplicate key|already exists/i.test(message)) {
    const lower = message.toLowerCase();
    const friendly = lower.includes('external_id')
      ? 'This lead has already been imported from that source (duplicate external id).'
      : lower.includes('email') ? 'That e-mail address is already in use.' : 'That record already exists.';
    fail(409, 'conflict', friendly, { database_code: code });
  }
  if (code === '23503') fail(422, 'validation_error', 'The referenced record does not exist or is not available.', { database_code: code });
  if (code === '23514' && message.includes('crm_leads_status_check')) {
    fail(422, 'validation_error', 'This stage needs a database update first: run supabase/migrations/20261224000000_crm_pipeline_stages.sql in Supabase.', { database_code: code });
  }
  if (code === '23514') fail(422, 'validation_error', 'The submitted values are not allowed by the database schema.', { database_code: code });
  return dbError(error);
}

function run<D>(res: { data: D | null; error: unknown }): D {
  if (res.error) dbFail(res.error as { code?: string; message?: string });
  return res.data as D;
}

// ====================================================================== pydantic-like value checks
const strLen = (s: string) => [...s].length;
const isObj = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (o: Row, k: string) => Object.prototype.hasOwnProperty.call(o, k);

function literalMessage(values: readonly string[]): string {
  const q = values.map((v) => `'${v}'`);
  return `Input should be ${q.slice(0, -1).join(', ')} or ${q[q.length - 1]}`;
}

function bodyObject(c: Check, body: unknown): Row {
  if (body === undefined || body === null) { c.add('body', 'Field required'); c.done(); }
  if (!isObj(body)) { c.add('body', 'Input should be a valid dictionary or object to extract fields from'); c.done(); }
  return body as Row;
}

function vStr(c: Check, field: string, v: unknown, o: { min?: number; max?: number; nullable?: boolean } = {}): string | null | undefined {
  if (v === null && o.nullable) return null;
  if (typeof v !== 'string') { c.add(field, 'Input should be a valid string'); return undefined; }
  const n = strLen(v);
  if (o.min !== undefined && n < o.min) c.add(field, `String should have at least ${o.min} character${o.min === 1 ? '' : 's'}`);
  if (o.max !== undefined && n > o.max) c.add(field, `String should have at most ${o.max} characters`);
  return v;
}

function vLiteral<L extends string>(c: Check, field: string, v: unknown, allowed: readonly L[], nullable = false): L | null | undefined {
  if (v === null && nullable) return null;
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) { c.add(field, literalMessage(allowed)); return undefined; }
  return v as L;
}

function vBool(c: Check, field: string, v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (v === 0 || v === 1) return v === 1;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (['1', 'true', 't', 'yes', 'y', 'on'].includes(s)) return true;
    if (['0', 'false', 'f', 'no', 'n', 'off'].includes(s)) return false;
  }
  c.add(field, 'Input should be a valid boolean');
  return undefined;
}

function vNumber(c: Check, field: string, v: unknown, o: { ge?: number; le?: number } = {}): number | undefined {
  let n: number | undefined;
  if (typeof v === 'number' && Number.isFinite(v)) n = v;
  else if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) n = Number(v);
  if (n === undefined) { c.add(field, 'Input should be a valid number'); return undefined; }
  if (o.ge !== undefined && n < o.ge) c.add(field, `Input should be greater than or equal to ${o.ge}`);
  if (o.le !== undefined && n > o.le) c.add(field, `Input should be less than or equal to ${o.le}`);
  return n;
}

/** EmailStr | None with the "blank string -> None" before-validator. Returns the normalised address. */
function vEmail(c: Check, field: string, v: unknown): string | null | undefined {
  if (v === null) return null;
  if (typeof v !== 'string') { c.add(field, 'Input should be a valid string'); return undefined; }
  if (!v.trim()) return null;
  const text = v.trim();
  const reason = (() => {
    const at = text.split('@');
    if (at.length < 2) return 'An email address must have an @-sign.';
    if (at.length > 2 || /\s/.test(text) || !at[0]) return 'The email address is not valid.';
    if (!at[1].includes('.') || at[1].startsWith('.') || at[1].endsWith('.')) return 'The part after the @-sign is not valid. It should have a period.';
    return null;
  })();
  if (reason) { c.add(field, `value is not a valid email address: ${reason}`); return undefined; }
  const [local, domain] = text.split('@');
  return `${local}@${domain.toLowerCase()}`;
}

const ISO_DT = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/i;

/** datetime | None. Returns an ISO string the database accepts. */
function vDateTime(c: Check, field: string, v: unknown): string | null | undefined {
  if (v === null) return null;
  if (typeof v === 'number' && Number.isFinite(v)) {
    // pydantic: unix seconds, or milliseconds when the number is very large
    const ms = Math.abs(v) > 2e10 ? v : v * 1000;
    return new Date(ms).toISOString();
  }
  if (typeof v === 'string' && ISO_DT.test(v.trim()) && !Number.isNaN(Date.parse(v.trim().replace(' ', 'T').replace(',', '.')))) {
    return v.trim();
  }
  c.add(field, 'Input should be a valid datetime');
  return undefined;
}

/** LeadBase._normalise_tags */
function vTags(c: Check, field: string, v: unknown): string[] | undefined {
  if (v === null || v === undefined) return [];
  let list: unknown[];
  if (typeof v === 'string') list = v.replace(/;/g, ',').split(',');
  else if (Array.isArray(v)) list = v;
  else { c.add(field, 'Value error, tags must be a list of strings'); return undefined; }
  const seen: string[] = [];
  for (const item of list) {
    const tag = String(item).trim().toLowerCase();
    if (!tag) continue;
    if (strLen(tag) > 60) { c.add(field, 'Value error, tags must be 60 characters or fewer'); return undefined; }
    if (!seen.includes(tag)) seen.push(tag);
  }
  if (seen.length > 50) { c.add(field, 'Value error, at most 50 tags are allowed'); return undefined; }
  return seen;
}

/** full_name with the strip / not-blank before-validator. */
function vFullName(c: Check, v: unknown, nullable: boolean): string | null | undefined {
  if (v === null && nullable) return null;
  if (typeof v === 'string') {
    const text = v.trim();
    if (!text) { c.add('full_name', 'Value error, full_name must not be blank'); return undefined; }
    return vStr(c, 'full_name', text, { min: nullable ? undefined : 1, max: 200 });
  }
  c.add('full_name', 'Input should be a valid string');
  return undefined;
}

// ---- query parameters (FastAPI coercion; loc "query.<name>")
function qInt(c: Check, q: URLSearchParams, name: string, def: number, o: { ge?: number; le?: number } = {}): number {
  const raw = q.get(name);
  if (raw === null || raw === '') return def;
  if (!/^\s*[+-]?\d+\s*$/.test(raw)) { c.add(`query.${name}`, 'Input should be a valid integer, unable to parse string as an integer'); return def; }
  const n = parseInt(raw, 10);
  if (o.ge !== undefined && n < o.ge) c.add(`query.${name}`, `Input should be greater than or equal to ${o.ge}`);
  if (o.le !== undefined && n > o.le) c.add(`query.${name}`, `Input should be less than or equal to ${o.le}`);
  return n;
}

function qBool(c: Check, q: URLSearchParams, name: string): boolean | undefined {
  const raw = q.get(name);
  if (raw === null || raw === '') return undefined;
  const s = raw.trim().toLowerCase();
  if (['1', 'true', 't', 'yes', 'y', 'on'].includes(s)) return true;
  if (['0', 'false', 'f', 'no', 'n', 'off'].includes(s)) return false;
  c.add(`query.${name}`, 'Input should be a valid boolean, unable to interpret input');
  return undefined;
}

const qList = (q: URLSearchParams, name: string) => q.getAll(name).filter((v) => v);
const qStr = (q: URLSearchParams, name: string) => q.get(name) ?? undefined;

// ====================================================================== lead query (lead_query.py)
interface LeadFilters {
  search?: string;
  status: string[];
  priority: string[];
  source: string[];
  /** campaign names; '__none' = leads without a campaign */
  campaign?: string[];
  assigned_to: string[];
  created_by?: string;
  tags: string[];
  view: string;
  follow_up?: string;
  created_from?: string;
  created_to?: string;
  unassigned?: boolean;
}

function emptyFilters(view = 'active'): LeadFilters {
  return { status: [], priority: [], source: [], assigned_to: [], tags: [], view };
}

/** sanitise_search */
function sanitiseSearch(term: string): string {
  return term.replace(/["\\,()%]|\s+/g, ' ').trim().slice(0, 120);
}

/** quote(): a double-quoted PostgREST literal. */
const pgQuote = (value: unknown) => `"${String(value).replace(/"/g, '').replace(/\\/g, '')}"`;

function leadSelect(ctx: Ctx, columns: string, count: boolean) {
  return ctx.db.from(T.leads).select(columns, count ? { count: 'exact' } : undefined);
}
type LeadQuery = ReturnType<typeof leadSelect>;

/** _apply_follow_up: date windows in UTC, as the API computed them. */
function applyFollowUp(q: LeadQuery, window: string | undefined): LeadQuery {
  if (!window) return q;
  const now = new Date();
  // today in the user's own time zone (as Follow-ups counts it)
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const w = window.toLowerCase();
  if (w === 'overdue') return q.not('next_follow_up_at', 'is', null).lt('next_follow_up_at', startToday.toISOString());
  if (w === 'today') return q.gte('next_follow_up_at', startToday.toISOString()).lt('next_follow_up_at', endToday.toISOString());
  if (w === 'upcoming') return q.gte('next_follow_up_at', endToday.toISOString());
  if (w === 'none') return q.is('next_follow_up_at', null);
  return fail(422, 'validation_error', 'follow_up must be one of: overdue, today, upcoming, none.', { value: w });
}

/** build_lead_query */
function applyLeadFilters(ctx: Ctx, q: LeadQuery, f: LeadFilters): LeadQuery {
  q = q.eq('company_id', ctx.companyId);
  const view = (f.view || 'active').toLowerCase();
  if (view === 'archived') q = q.not('archived_at', 'is', null);
  else if (view !== 'all') q = q.is('archived_at', null).is('deleted_at', null);

  if (f.search) {
    const term = sanitiseSearch(f.search);
    if (term) {
      const pattern = `*${term}*`;
      q = q.or(['full_name', 'email', 'phone', 'organization', 'job_title', 'campaign'].map((col) => `${col}.ilike.${pattern}`).join(','));
    }
  }
  if (f.status.length) q = q.in('status', f.status);
  if (f.priority.length) q = q.in('priority', f.priority);
  if (f.source.length) q = q.in('source', f.source);
  if (f.campaign?.length) {
    const names = f.campaign.filter((c) => c !== '__none');
    const none = f.campaign.includes('__none');
    if (none && names.length) q = q.or(`campaign.is.null,campaign.eq."",campaign.in.(${names.map(pgQuote).join(',')})`);
    else if (none) q = q.or('campaign.is.null,campaign.eq.""');
    else q = q.in('campaign', names);
  }
  if (f.created_by) q = q.eq('created_by', f.created_by);
  // employees: chosen people, "unassigned", or both together
  if (f.assigned_to.length && f.unassigned === true) {
    q = q.or(`assigned_to.is.null,assigned_to.in.(${f.assigned_to.map(pgQuote).join(',')})`);
  } else {
    if (f.assigned_to.length) q = q.in('assigned_to', f.assigned_to);
    if (f.unassigned === true) q = q.is('assigned_to', null);
    else if (f.unassigned === false) q = q.not('assigned_to', 'is', null);
  }
  if (f.tags.length) q = q.contains('tags', f.tags);
  if (f.view !== 'archived') q = applyFollowUp(q, f.follow_up);
  if (f.created_from) q = q.gte('created_at', f.created_from);
  if (f.created_to) q = q.lte('created_at', f.created_to);
  return q;
}

interface Paging { page: number; page_size: number; sort: string; order: 'asc' | 'desc' }

/** make_pagination */
function makePagination(page: number, pageSize: number, sort: string, order: string): Paging {
  if (page < 1) fail(422, 'validation_error', 'page must be >= 1.', { page });
  if (pageSize < 1) fail(422, 'validation_error', 'page_size must be >= 1.', { page_size: pageSize });
  const orderNorm = order.trim().toLowerCase();
  if (orderNorm !== 'asc' && orderNorm !== 'desc') fail(422, 'validation_error', "order must be 'asc' or 'desc'.", { order });
  const sortNorm = (sort || 'created_at').trim();
  if (!SORTABLE.includes(sortNorm)) fail(422, 'validation_error', `Cannot sort by '${sortNorm}'.`, { allowed: [...SORTABLE].sort() });
  return { page, page_size: Math.min(pageSize, MAX_PAGE_SIZE), sort: sortNorm, order: orderNorm as 'asc' | 'desc' };
}

/** fetch_leads */
async function fetchLeads(ctx: Ctx, f: LeadFilters, p: Paging): Promise<{ rows: Row[]; total: number }> {
  const from = (p.page - 1) * p.page_size;
  const res = await applyLeadFilters(ctx, leadSelect(ctx, await leadCols(ctx), true), f)
    .order(p.sort, { ascending: p.order === 'asc' })
    .order('id', { ascending: true }) // deterministic tie-breaker so paging never skips or repeats a row
    .range(from, Math.max(from + p.page_size - 1, 0));
  if (res.error) dbFail(res.error);
  return { rows: ((res.data ?? []) as unknown as Row[]).filter(isObj), total: res.count ?? 0 };
}

/** The Excel / CSV files and Google Sheets leads came from, each with its leads (GET /leads/sheets and the Sheet filter). */
async function listSheets(ctx: Ctx): Promise<SheetFile[]> {
  need(ctx, PERMISSIONS.LEAD_READ);
  return memo(`sheets:${ctx.companyId}:${ctx.userId}`, 60_000, async () => {
    const all = async (table: string, columns: string, live: boolean) => {
      const out: Row[] = [];
      for (let from = 0; ; from += 1000) {
        let q = ctx.db.from(table).select(columns).eq('company_id', ctx.companyId);
        if (live) q = q.is('deleted_at', null);
        const res = await q.order('id').range(from, from + 999);
        if (res.error) dbFail(res.error);
        const rows = (res.data ?? []) as unknown as Row[];
        out.push(...rows);
        if (rows.length < 1000) return out;
      }
    };
    const [imports, leads] = await Promise.all([
      all(T.imports, 'filename, created_by, created_at, imported_rows', false),
      all(T.leads, 'id, created_by, created_at, source, external_id, archived_at', true),
    ]);
    return sheetFiles(imports as ImportLine[], leads as SheetLead[]);
  });
}

/** One page of the leads that came from the chosen sheets: the other filters and the order are the database's. */
async function fetchSheetLeads(ctx: Ctx, f: LeadFilters, p: Paging, ids: Set<string>): Promise<{ rows: Row[]; total: number }> {
  const found: Row[] = [];
  for (let page = 1; ; page++) {
    const { rows } = await fetchLeads(ctx, f, { ...p, page, page_size: 1000 });
    found.push(...rows.filter((r) => ids.has(String(r.id))));
    if (rows.length < 1000) break;
  }
  return { rows: found.slice((p.page - 1) * p.page_size, p.page * p.page_size), total: found.length };
}

/** fetch_all_leads (CSV export) */
async function fetchAllLeads(ctx: Ctx, f: LeadFilters, limit: number): Promise<Row[]> {
  const out: Row[] = [];
  const batch = 500;
  let offset = 0;
  while (out.length < Math.min(limit, CSV_MAX_ROWS)) {
    const res = await applyLeadFilters(ctx, leadSelect(ctx, await leadCols(ctx), false), f)
      .order('created_at', { ascending: true })
      .range(offset, offset + batch - 1);
    if (res.error) dbFail(res.error);
    const chunk = (res.data ?? []) as unknown as Row[];
    if (!chunk.length) break;
    out.push(...chunk);
    if (chunk.length < batch) break;
    offset += batch;
  }
  return out.slice(0, limit);
}

/** find_existing_duplicates */
async function findExistingDuplicates(
  ctx: Ctx,
  o: { email?: string | null; phone?: string | null; full_name?: string | null; external_id?: string | null; exclude_lead_id?: string },
): Promise<Row[]> {
  const conditions: string[] = [];
  if (o.email) conditions.push(`email.eq.${pgQuote(o.email.toLowerCase())}`);
  if (o.external_id) conditions.push(`external_id.eq.${pgQuote(o.external_id)}`);
  if (o.phone && o.full_name) conditions.push(`and(full_name.ilike.${pgQuote(o.full_name)},phone.eq.${pgQuote(o.phone)})`);
  if (!conditions.length) return [];
  let q = ctx.db.from(T.leads).select(await leadCols(ctx)).eq('company_id', ctx.companyId).is('deleted_at', null);
  if (o.exclude_lead_id) q = q.neq('id', o.exclude_lead_id);
  const res = await q.or(conditions.join(',')).limit(50);
  if (res.error) dbFail(res.error);
  return ((res.data ?? []) as unknown as Row[]).filter(isObj);
}

/** match_on */
function matchOn(existing: Row, o: { email?: string | null; phone?: string | null; full_name?: string | null; external_id?: string | null }): string[] {
  const hits: string[] = [];
  if (o.email && existing.email && String(existing.email).toLowerCase() === String(o.email).toLowerCase()) hits.push('email');
  if (o.external_id && existing.external_id && String(existing.external_id) === String(o.external_id)) hits.push('external_id');
  if (o.phone && o.full_name
      && existing.phone && String(existing.phone).toLowerCase() === String(o.phone).toLowerCase()
      && existing.full_name && String(existing.full_name).toLowerCase() === String(o.full_name).toLowerCase()) hits.push('name+phone');
  return hits;
}

/** next_sort_order: place a lead at the end of its kanban column. */
async function nextSortOrder(ctx: Ctx, status: string): Promise<number> {
  try {
    const res = await ctx.db.from(T.leads).select('sort_order')
      .eq('company_id', ctx.companyId).eq('status', status)
      .order('sort_order', { ascending: false }).limit(1);
    const top = (res.data ?? []) as Row[];
    if (!res.error && top.length && top[0].sort_order !== null && top[0].sort_order !== undefined) return Number(top[0].sort_order) + 1;
  } catch { /* a missing value just means "start at zero" */ }
  return 0;
}

// ====================================================================== shared helpers (router)
type PersonOut = { id: string; email: string | null; full_name: string; avatar_url: null };

async function safePersonMap(ctx: Ctx): Promise<Map<string, PersonOut>> {
  try { return await personMap(ctx); } catch { return new Map(); } // never fail a list view because a name is missing
}

/** _enrich: attach assignee / creator person refs. */
async function enrich(ctx: Ctx, records: Row[]): Promise<Row[]> {
  if (!records.length) return records;
  const map = await safePersonMap(ctx);
  for (const r of records) {
    r.assignee = r.assigned_to ? map.get(String(r.assigned_to)) ?? null : null;
    r.creator = r.created_by ? map.get(String(r.created_by)) ?? null : null;
  }
  return records;
}

/** LeadOut: the row with its person refs (missing optional fields default as pydantic did). */
function leadOut(r: Row): Row {
  return { ...r, tags: r.tags ?? [], sort_order: r.sort_order ?? 0, assignee: r.assignee ?? null, creator: r.creator ?? null };
}

/** _get_lead: RLS decides visibility. */
async function getLead(ctx: Ctx, leadId: string, includeDeleted = false): Promise<Row> {
  let q = ctx.db.from(T.leads).select(await leadCols(ctx)).eq('company_id', ctx.companyId).eq('id', leadId);
  if (!includeDeleted) q = q.is('deleted_at', null);
  const rows = run(await q.limit(1)) as unknown as Row[] | null;
  const lead = rows?.[0];
  if (!lead) return fail(404, 'not_found', 'Lead not found.', { lead_id: leadId });
  return lead;
}

/** _validate_assigned_to: the assignee must be a CRM member of this company. */
/**
 * An import's "assigned to" cell, as people type it (an e-mail, a name, or a user id), to the user id of an active
 * CRM member of this company; undefined when no member matches (the lead is then left unassigned).
 */
async function assigneeResolver(ctx: Ctx): Promise<(raw: string) => string | undefined> {
  const members = (await people(ctx)).filter((p) => !!p.role);
  const byKey = new Map<string, string>();
  for (const m of members) {
    byKey.set(m.id.toLowerCase(), m.id);
    if (m.email) byKey.set(m.email.trim().toLowerCase(), m.id);
  }
  // a name only when it is unique among the members
  const names = new Map<string, string | null>();
  for (const m of members) {
    const n = (m.full_name || '').trim().toLowerCase();
    if (n) names.set(n, names.has(n) ? null : m.id);
  }
  return (raw: string) => {
    const k = raw.trim().toLowerCase();
    if (!k) return undefined;
    return byKey.get(k) ?? names.get(k) ?? undefined;
  };
}

/** Only the CRM owner / admin (BI Super Admin and Company Admin are CRM owners) give leads to other people. */
const mayAssignOthers = (ctx: Ctx) => ctx.role === 'owner' || ctx.role === 'admin';

/**
 * Who may set this assignee: an admin anyone (a BI user without CRM access yet is given the tele-caller role first);
 * anyone else only themselves, which is done as a claim (an unowned lead becomes theirs). 'self' = claim instead.
 */
async function assignGate(ctx: Ctx, userId: string | null | undefined): Promise<'admin' | 'self'> {
  if (mayAssignOthers(ctx)) {
    if (userId && !(await isMember(ctx, userId))) {
      const { error } = await ctx.db.rpc('crm_set_role', { p_company_id: ctx.companyId, p_user: userId, p_role: 'salesperson' });
      if (error) fail(422, 'validation_error', `Could not give this person CRM access: ${error.message}`, { assigned_to: userId });
      clearPeople(ctx.companyId);
    }
    await validateAssignedTo(ctx, userId);
    return 'admin';
  }
  if (userId && userId === ctx.userId) return 'self';
  return fail(403, 'forbidden', 'Only an admin can assign leads to other people. You can take a lead for yourself.', { role: ctx.role });
}

/** An unowned lead becomes this person's (crm_claim_lead); true when it is theirs afterwards. */
async function claimFor(ctx: Ctx, leadId: string): Promise<boolean> {
  const { data, error } = await ctx.db.rpc('crm_claim_lead', { p_lead: leadId });
  if (error) {
    if (/crm_claim_lead/.test(error.message || '')) fail(422, 'validation_error', 'Taking leads needs its database update first (supabase/migrations/20270107000000_crm_lead_ownership.sql).');
    fail(403, 'forbidden', error.message);
  }
  const d = (data ?? {}) as Row;
  return d.claimed === true || d.owner === ctx.userId || d.assigned_to === ctx.userId;
}

async function validateAssignedTo(ctx: Ctx, userId: string | null | undefined): Promise<void> {
  if (!userId) return;
  if (!(await isMember(ctx, userId))) {
    fail(422, 'validation_error', 'That person is not an active member of this company.', { assigned_to: userId });
  }
}

/** update ... returning the lead row (or undefined when RLS / filters matched nothing). */
async function updateLead(ctx: Ctx, leadId: string, values: Row): Promise<Row | undefined> {
  const rows = run(await ctx.db.from(T.leads).update(values).eq('id', leadId).eq('company_id', ctx.companyId).select(await leadCols(ctx))) as unknown as Row[] | null;
  if (values.status && rows?.length) nudgeConversions(ctx); // a stage change may have queued a conversion
  return rows?.[0];
}

async function leadResponse(ctx: Ctx, row: Row | undefined, leadId: string): Promise<Row> {
  if (!row) return fail(404, 'not_found', 'Lead not found.', { lead_id: leadId });
  return leadOut((await enrich(ctx, [row]))[0]);
}

const ok = (message: string) => ({ ok: true, message });

// ====================================================================== body schemas (schemas/lead.py)
/** LeadCreate -> insert payload (company_id and notes excluded) plus the free-text notes. */
function parseLeadCreate(raw: unknown): { body: Row; notes: string | null } {
  const c = new Check();
  const b = bodyObject(c, raw);
  const clean = (v: unknown) => (typeof v === 'string' ? (v.trim() || null) : v); // _strip_optional

  const full_name = has(b, 'full_name') ? vFullName(c, b.full_name, false) : (c.add('full_name', 'Field required'), undefined);
  const email = has(b, 'email') ? vEmail(c, 'email', b.email) : null;
  const opt = (key: string, max: number) => (has(b, key) ? vStr(c, key, clean(b[key]), { max, nullable: true }) : null);
  const phone = opt('phone', 50);
  const organization = opt('organization', 200);
  const interested_in = opt('interested_in', 200);
  const job_title = opt('job_title', 200);
  const website = opt('website', 500);
  const campaign = opt('campaign', 200);
  const external_id = opt('external_id', 255);
  const notes = opt('notes', 20_000);
  const source = has(b, 'source') ? vLiteral(c, 'source', b.source, LEAD_SOURCES) : 'manual';
  const status = has(b, 'status') ? vLiteral(c, 'status', b.status, LEAD_STATUSES) : 'new';
  const priority = has(b, 'priority') ? vLiteral(c, 'priority', b.priority, LEAD_PRIORITIES) : 'medium';
  const assigned_to = has(b, 'assigned_to') ? vStr(c, 'assigned_to', b.assigned_to, { nullable: true }) : null;
  const tags = has(b, 'tags') ? vTags(c, 'tags', b.tags) : [];
  const next_follow_up_at = has(b, 'next_follow_up_at') ? vDateTime(c, 'next_follow_up_at', b.next_follow_up_at) : null;
  c.done();

  return {
    body: {
      full_name, email, phone, organization, job_title, website, source, campaign, external_id,
      status, priority, assigned_to, tags, next_follow_up_at,
      ...(interested_in ? { interested_in } : {}),
    },
    notes: notes ?? null,
  };
}

const UPDATE_FIELDS = [
  'full_name', 'email', 'phone', 'organization', 'job_title', 'website', 'source', 'campaign',
  'external_id', 'status', 'priority', 'assigned_to', 'tags', 'notes', 'next_follow_up_at',
  // SocialHub (saved once its SQL has been run)
  'location', 'expected_value', 'won_value', 'lost_reason', 'campaign_id', 'ad_set_name', 'ad_name', 'form_name',
  // saved once 20261227000000_crm_lead_interest.sql has been run
  'interested_in',
];

/** LeadUpdate (exclude_unset): only supplied fields; extra fields are rejected. */
function parseLeadUpdate(raw: unknown): Row {
  const c = new Check();
  const b = bodyObject(c, raw);
  const out: Row = {};
  for (const key of Object.keys(b)) {
    if (!UPDATE_FIELDS.includes(key)) { c.add(key, 'Extra inputs are not permitted'); continue; }
    const v = b[key];
    switch (key) {
      case 'full_name': out[key] = vFullName(c, v, true); break;
      case 'email': out[key] = vEmail(c, key, v); break;
      case 'phone': out[key] = vStr(c, key, v, { max: 50, nullable: true }); break;
      case 'organization': case 'job_title': case 'campaign': case 'interested_in': out[key] = vStr(c, key, v, { max: 200, nullable: true }); break;
      case 'website': out[key] = vStr(c, key, v, { max: 500, nullable: true }); break;
      case 'external_id': out[key] = vStr(c, key, v, { max: 255, nullable: true }); break;
      case 'notes': out[key] = vStr(c, key, v, { max: 20_000, nullable: true }); break;
      case 'source': out[key] = vLiteral(c, key, v, LEAD_SOURCES, true); break;
      case 'status': out[key] = vLiteral(c, key, v, LEAD_STATUSES, true); break;
      case 'priority': out[key] = vLiteral(c, key, v, LEAD_PRIORITIES, true); break;
      case 'assigned_to': out[key] = vStr(c, key, v, { nullable: true }); break;
      case 'tags': out[key] = v === null ? null : vTags(c, key, v); break;
      case 'next_follow_up_at': out[key] = vDateTime(c, key, v); break;
      case 'location': case 'ad_set_name': case 'ad_name': case 'form_name': out[key] = vStr(c, key, v, { max: 200, nullable: true }); break;
      case 'campaign_id': out[key] = vStr(c, key, v, { max: 255, nullable: true }); break;
      case 'lost_reason': out[key] = vStr(c, key, v, { max: 500, nullable: true }); break;
      case 'expected_value': case 'won_value': {
        if (v === null || v === '') { out[key] = null; break; }
        const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s₹]/g, ''));
        if (!Number.isFinite(n) || n < 0) c.add(key, 'Enter an amount of 0 or more');
        else out[key] = Math.round(n * 100) / 100;
        break;
      }
    }
  }
  c.done();
  if (!Object.keys(out).length) { c.add('body', 'Value error, at least one field must be supplied'); c.done(); }
  return out;
}

// ====================================================================== CSV (services/csv_import.py)
const CANONICAL_COLUMNS = [
  'full_name', 'email', 'phone', 'organization', 'job_title', 'website',
  'source', 'campaign', 'external_id', 'status', 'priority',
  'assigned_to', 'tags', 'notes', 'next_follow_up_at',
];

const HEADER_ALIASES: Record<string, string[]> = {
  full_name: ['full_name', 'fullname', 'name', 'lead_name', 'contact_name', 'contact name', 'contact person', 'contact',
    'full name', 'lead name', 'customer name', 'first name', 'contact persons'],
  email: ['email', 'e-mail', 'email address', 'mail', 'email_address', 'primary email', 'email id', 'email ids', 'emails', 'e-mail id'],
  phone: ['phone', 'phone number', 'mobile', 'telephone', 'tel', 'phone_no', 'cell', 'mobile number', 'mobile numbers', 'mobile no', 'phone numbers', 'contact number'],
  organization: ['organization', 'organisation', 'company', 'account', 'business', 'org', 'company name', 'account name', 'business name'],
  job_title: ['job_title', 'job title', 'title', 'designation', 'position', 'role'],
  website: ['website', 'web', 'url', 'site', 'company website', 'web site', 'websites'],
  source: ['source', 'lead source', 'channel', 'origin', 'lead_source', 'platform'],
  campaign: ['campaign', 'campaign name', 'utm_campaign', 'ad campaign', 'sheet tab'],
  external_id: ['external_id', 'external id', 'id', 'lead id', 'leadgen_id', 'external id ', 'source id', 'reference', 'ref'],
  status: ['status', 'lead status', 'stage', 'pipeline stage'],
  priority: ['priority', 'lead priority', 'urgency'],
  assigned_to: ['assigned_to', 'assigned to', 'owner', 'assignee', 'salesperson', 'assigned_owner', 'rep'],
  tags: ['tags', 'tag', 'labels', 'segments'],
  notes: ['notes', 'note', 'comments', 'comment', 'description', 'remark'],
  next_follow_up_at: ['next_follow_up_at', 'next follow up', 'follow up date', 'follow_up_date', 'due date', 'next_followup', 'followup'],
};

const VALID_SOURCES = new Set<string>(LEAD_SOURCES);
const SOURCE_ALIASES: Record<string, string> = {
  fb: 'facebook', meta: 'facebook', 'facebook lead ads': 'facebook',
  ig: 'instagram', 'meta instagram': 'instagram',
  li: 'linkedin', 'linkedin ads': 'linkedin',
  google: 'google_ads', 'google ads': 'google_ads', adwords: 'google_ads', yt: 'youtube', 'youtube ads': 'youtube',
  web: 'website_form', website: 'website_form', webform: 'website_form',
  'website form': 'website_form', form: 'website_form', 'landing page': 'website_form',
  csv: 'csv_import', import: 'csv_import',
  'word of mouth': 'referral', ref: 'referral',
  outbound: 'phone', 'cold call': 'phone',
};
const VALID_STATUSES = new Set<string>(LEAD_STATUSES);
const STATUS_ALIASES: Record<string, string> = {
  contacted: 'contacted', contact: 'contacted',
  assigned: 'assigned',
  'follow up': 'interested', 'follow-up': 'interested', followup: 'interested',
  follow_up: 'interested', 'in progress': 'interested', interested: 'interested', warm: 'interested',
  qualified: 'qualified', qualify: 'qualified',
  proposal: 'proposal', proposed: 'proposal', 'proposal sent': 'proposal',
  'demo scheduled': 'demo', 'demo scheduling': 'demo', quote: 'quotation', 'quotation sent': 'quotation',
  'proforma invoice': 'proforma', 'sales invoice': 'proforma', 'payment done': 'paid', 'payment received': 'paid',
  negotiation: 'negotiation', negotiating: 'negotiation',
  converted: 'converted', won: 'converted', closed: 'converted',
  'closed won': 'converted', customer: 'converted',
  lost: 'lost', dead: 'lost', unqualified: 'lost', 'closed lost': 'lost',
  new: 'new', open: 'new', inbox: 'new', created: 'new',
};
const VALID_PRIORITIES = new Set<string>(LEAD_PRIORITIES);
const PRIORITY_ALIASES: Record<string, string> = {
  low: 'low', med: 'medium', medium: 'medium', normal: 'medium',
  high: 'high', hot: 'urgent', urgent: 'urgent', critical: 'urgent',
};

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

type CsvValue = string | string[] | null;
interface ParsedRow {
  index: number; values: Record<string, CsvValue>; errors: string[]; duplicate_of: string | null;
  /** Google Sheet sync: the row's earlier fingerprint (name+e-mail+phone only) and its date / time cells */
  alt_ids?: string[]; stamp?: string;
  /** name | e-mail | phone */
  who?: string;
}
export interface ParsedFile {
  filename: string; headers: string[]; mapping: Record<string, string>; rows: ParsedRow[];
  unmapped: string[]; suggestions: string[];
  /** a few values of each column, for the column-mapping step */
  samples?: Record<string, string[]>;
  /** columns copied into each lead's notes ("Column: value") */
  notes_columns?: string[];
  /** set when no column holds the name or e-mail (only on a lenient read) */
  mapping_problem?: string;
}

/** A company directory list (Company name, Mobile Numbers, Email IDs, GST number, Products ...) instead of a list of people. */
const DIRECTORY_HEADERS = ['business category', 'business type', 'products / services', 'gst number', 'source urls', 'other phone numbers', 'pin code'];
function isDirectoryList(headers: string[], mapping: Record<string, string>): boolean {
  const have = new Set(headers.map(normHeader));
  return Object.values(mapping).includes('organization') && DIRECTORY_HEADERS.filter((h) => have.has(h)).length >= 2;
}

/** "9677078856; 9840222338" -> both numbers; one number, however it is written, stays as it is. */
function splitPhones(text: string): string[] {
  const parts = text.split(/[;,|\n]+|\s\/\s/).map((p) => p.trim()).filter((p) => p.replace(/\D/g, '').length >= 7);
  return parts.length > 1 ? [...new Set(parts)] : text ? [text] : [];
}
function splitEmails(text: string): string[] {
  if (!text || EMAIL_RE.test(text) && !/[;,|]/.test(text)) return text ? [text] : [];
  const parts = text.split(/[;,|\s]+/).filter((p) => EMAIL_RE.test(p));
  return parts.length ? [...new Set(parts)] : [text];
}

/** In a chosen mapping: copy this column into the lead's notes. */
export const MAP_TO_NOTES = '__notes';

/** A mapping the person chose (header -> field, MAP_TO_NOTES or ''), checked against the file's headers. */
function chosenMapping(headers: string[], chosen: Record<string, string>): { mapping: Record<string, string>; unmapped: string[]; notes: string[] } {
  const mapping: Record<string, string> = {};
  const unmapped: string[] = [];
  const notes: string[] = [];
  const taken = new Set<string>();
  for (const header of headers) {
    const field = String(chosen[header] ?? '').trim();
    if (field === MAP_TO_NOTES) notes.push(header);
    else if (field && CANONICAL_COLUMNS.includes(field)) {
      if (taken.has(field)) importInvalid(`Two columns are set to the same field (${field}). Choose it for one column only.`, { field });
      mapping[header] = field;
      taken.add(field);
    } else unmapped.push(header);
  }
  return { mapping, unmapped, notes };
}

function normHeader(header: string): string {
  return header.trim().toLowerCase().replace(/^\uFEFF+/, '').replace(/\s+/g, ' ');
}

/** detect_mapping */
function detectMapping(headers: string[]): { mapping: Record<string, string>; unmapped: string[] } {
  const normToCanonical = new Map<string, string>();
  for (const [canonical, aliases] of Object.entries(HEADER_ALIASES)) {
    for (const alias of aliases) { const n = normHeader(alias); if (!normToCanonical.has(n)) normToCanonical.set(n, canonical); }
  }
  const mapping: Record<string, string> = {};
  const unmapped: string[] = [];
  const taken = new Set<string>();
  for (const header of headers) {
    // Meta / Google exports write headers with underscores (phone_number, campaign_name, lead_status)
    let canonical = normToCanonical.get(normHeader(header)) ?? normToCanonical.get(normHeader(header).replace(/_/g, ' '));
    if (canonical === undefined && CANONICAL_COLUMNS.includes(header.trim())) canonical = header.trim();
    if (canonical && !taken.has(canonical)) { mapping[header] = canonical; taken.add(canonical); }
    else unmapped.push(header);
  }
  return { mapping, unmapped };
}

/** Python str.title() */
function pyTitle(s: string): string {
  let out = '';
  let prevCased = false;
  for (const ch of s) {
    const lower = ch.toLowerCase();
    const upper = ch.toUpperCase();
    const cased = lower !== upper;
    out += cased ? (prevCased ? lower : upper) : ch;
    prevCased = cased;
  }
  return out;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const monthAbbr = (name: string) => MONTHS.findIndex((m) => m.slice(0, 3) === name.toLowerCase()) + 1;
const monthFull = (name: string) => MONTHS.indexOf(name.toLowerCase()) + 1;
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** A UTC datetime as Python's isoformat() writes it, or null when the parts are not a real date. */
function utcIso(y: number, m: number, d: number, H = 0, M = 0, S = 0): string | null {
  if (m < 1 || m > 12 || d < 1 || H > 23 || M > 59 || S > 59) return null;
  const dt = new Date(Date.UTC(y, m - 1, d, H, M, S));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}T${pad(H)}:${pad(M)}:${pad(S)}+00:00`;
}

/** _parse_when: the strptime formats in order, then ISO 8601. */
function parseWhen(value: string): string | null {
  const text = value.trim();
  if (!text) return null;
  const n = Number;
  const tries: (() => string | null)[] = [
    () => { const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text); return m ? utcIso(n(m[1]), n(m[2]), n(m[3])) : null; },          // %Y-%m-%d
    () => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text); return m ? utcIso(n(m[3]), n(m[2]), n(m[1])) : null; },        // %d/%m/%Y
    () => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text); return m ? utcIso(n(m[3]), n(m[1]), n(m[2])) : null; },        // %m/%d/%Y
    () => { const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(text); return m ? utcIso(n(m[1]), n(m[2]), n(m[3])) : null; },        // %Y/%m/%d
    () => { const m = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(text); return m ? utcIso(n(m[3]), n(m[2]), n(m[1])) : null; },          // %d-%m-%Y
    () => { const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(text); return m ? utcIso(n(m[3]), n(m[2]), n(m[1]), n(m[4]), n(m[5]), n(m[6] ?? 0)) : null; }, // %d-%m-%Y %H:%M (Excel dates)
    () => { const m = /^(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{1,2})$/.exec(text); return m ? utcIso(n(m[1]), n(m[2]), n(m[3]), n(m[4]), n(m[5])) : null; }, // %Y-%m-%d %H:%M
    () => { const m = /^(\d{4})-(\d{1,2})-(\d{1,2})T(\d{1,2}):(\d{1,2}):(\d{1,2})$/.exec(text); return m ? utcIso(n(m[1]), n(m[2]), n(m[3]), n(m[4]), n(m[5]), n(m[6])) : null; }, // %Y-%m-%dT%H:%M:%S
    () => { const m = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(text); return m && monthAbbr(m[2]) && m[2].length === 3 ? utcIso(n(m[3]), monthAbbr(m[2]), n(m[1])) : null; }, // %d %b %Y
    () => { const m = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/.exec(text); return m && m[1].length === 3 && monthAbbr(m[1]) ? utcIso(n(m[3]), monthAbbr(m[1]), n(m[2])) : null; }, // %b %d, %Y
    () => { const m = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(text); return m && monthFull(m[2]) ? utcIso(n(m[3]), monthFull(m[2]), n(m[1])) : null; }, // %d %B %Y
  ];
  for (const t of tries) { const r = t(); if (r) return r; }
  // ISO 8601, with or without an offset (naive -> UTC)
  if (ISO_DT.test(text)) {
    const hasZone = /(Z|[+-]\d{2}(:?\d{2})?)$/i.test(text) && text.length > 10;
    const ms = Date.parse(text.replace(' ', 'T').replace(',', '.') + (hasZone || text.length === 10 ? '' : 'Z'));
    if (!Number.isNaN(ms)) return new Date(ms).toISOString().replace(/\.000Z$/, '+00:00').replace(/Z$/, '+00:00');
  }
  return null;
}

/** normalise_row: one raw CSV record -> a validated crm_leads payload. */
function normaliseRow(mapping: Record<string, string>, raw: Record<string, string | null>, extraNotes: string[] = [], directory = false): { values: Record<string, CsvValue>; errors: string[]; oldWho: string } {
  const values: Record<string, CsvValue> = {};
  const errors: string[] = [];
  // text that does not fit a field (a free-text Priority such as "High Intent", form answers) is kept in the notes
  const keep: string[] = [];
  const get = (column: string): string => {
    const header = Object.keys(mapping).find((h) => mapping[h] === column);
    return header ? (raw[header] ?? '').trim() : '';
  };

  const emails = splitEmails(get('email'));
  const phones = splitPhones(get('phone').replace(/^p:\s*/i, '')); // Meta lead exports write phones as p:+91...
  if (!phones.length && directory) {
    const other = Object.keys(raw).find((h) => normHeader(h) === 'other phone numbers');
    phones.push(...splitPhones((other && raw[other]?.trim()) || ''));
  }
  if (phones.length > 1) keep.push(`Other phones: ${phones.slice(1).join(', ')}`);
  if (emails.length > 1) keep.push(`Other e-mails: ${emails.slice(1).join(', ')}`);

  let name = get('full_name');
  // how the row was read before lists of companies were understood: its fingerprint must still be known
  const emailName = (em: string) => (em ? pyTitle(em.split('@')[0].replace(/\./g, ' ').replace(/_/g, ' ')) : '');
  const oldWho = [(name || emailName(get('email'))).slice(0, 200), get('email').slice(0, 320), get('phone').replace(/^p:\s*/i, '').slice(0, 50)].map((v) => v.trim().toLowerCase()).join('|');
  // no contact person: the lead is the company
  if (!name) name = get('organization').slice(0, 200);
  if (!name) {
    const em = emails[0] ?? '';
    name = em ? pyTitle(em.split('@')[0].replace(/\./g, ' ').replace(/_/g, ' ')) : '';
  }
  if (!name) errors.push('full_name is required (no name or e-mail supplied)');
  else if (strLen(name) > 200) errors.push('full_name must be 200 characters or fewer');
  values.full_name = name ? name.slice(0, 200) : null;

  let email = emails[0] ?? '';
  if (directory && email && !EMAIL_RE.test(email)) { keep.push(`E-mail: ${email}`); email = ''; }
  if (email && !EMAIL_RE.test(email)) errors.push(`invalid e-mail address: ${email}`);
  values.email = email ? email.slice(0, 320) : null;

  const phone = phones[0] ?? '';
  if (strLen(phone) > 50) errors.push('phone must be 50 characters or fewer');
  values.phone = phone ? phone.slice(0, 50) : null;

  for (const [column, limit] of [['organization', 200], ['job_title', 200], ['website', 500], ['campaign', 200], ['external_id', 255]] as const) {
    let text = get(column);
    if (directory && column === 'website') text = text.split(/[;,\s]+/)[0];
    else if (directory) text = text.slice(0, limit);
    if (strLen(text) > limit) errors.push(`${column} must be ${limit} characters or fewer`);
    values[column] = text ? text.slice(0, limit) : null;
  }


  const sourceRaw = get('source');
  const sourceKey = normHeader(sourceRaw);
  if (!sourceRaw) values.source = 'csv_import';
  else if (VALID_SOURCES.has(sourceKey)) values.source = sourceKey;
  else if (sourceKey in SOURCE_ALIASES) values.source = SOURCE_ALIASES[sourceKey];
  else values.source = 'other';

  const statusRaw = get('status');
  if (!statusRaw) values.status = 'new';
  else {
    const key = normHeader(statusRaw).replace(/_/g, ' ');
    if (VALID_STATUSES.has(key)) values.status = key;
    else if (key in STATUS_ALIASES) values.status = STATUS_ALIASES[key];
    else { values.status = 'new'; keep.push(`Status: ${statusRaw}`); }
  }

  const priorityRaw = get('priority');
  if (!priorityRaw) values.priority = 'medium';
  else {
    const key = normHeader(priorityRaw);
    if (VALID_PRIORITIES.has(key)) values.priority = key;
    else if (key in PRIORITY_ALIASES) values.priority = PRIORITY_ALIASES[key];
    else { values.priority = 'medium'; keep.push(`Priority: ${priorityRaw}`); }
  }

  const notes = [get('notes'), ...keep, ...extraNotes].filter((x) => x && x.trim()).join('\n');
  if (strLen(notes) > 20_000) errors.push('notes must be 20000 characters or fewer');
  values.notes = notes ? notes.slice(0, 20_000) : null;

  const tagsRaw = get('tags');
  const tags: string[] = [];
  if (tagsRaw) {
    for (const part of tagsRaw.split(/[;,|]/)) {
      const tag = part.trim().toLowerCase();
      if (tag && strLen(tag) <= 60 && !tags.includes(tag)) tags.push(tag);
    }
    if (tags.length > 50) errors.push('at most 50 tags are allowed');
  }
  values.tags = tags.slice(0, 50);

  const whenRaw = get('next_follow_up_at');
  if (whenRaw) {
    const iso = parseWhen(whenRaw);
    if (iso === null) errors.push(`could not read follow-up date: ${whenRaw}`);
    values.next_follow_up_at = iso;
  } else values.next_follow_up_at = null;

  return { values, errors, oldWho };
}

/** Decode like the API: utf-8 (BOM stripped), falling back to cp1252. */
function decodeCsv(bytes: Uint8Array): string | null {
  // Meta (Facebook / Instagram) lead downloads are UTF-16 text: by the byte-order mark, or by the zero bytes of plain ASCII
  const le = bytes[0] === 0xff && bytes[1] === 0xfe;
  const be = bytes[0] === 0xfe && bytes[1] === 0xff;
  const zeros = (start: number) => { let z = 0; let n = 0; for (let i = start; i < Math.min(bytes.length, 400); i += 2) { n++; if (bytes[i] === 0) z++; } return n ? z / n : 0; };
  if (le || be || zeros(1) > 0.6 || zeros(0) > 0.6) {
    try { return new TextDecoder(be || (!le && zeros(0) > 0.6) ? 'utf-16be' : 'utf-16le').decode(bytes).replace(/^\uFEFF/, ''); } catch { /* fall through */ }
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return text.replace(/^\uFEFF/, '');
  } catch { /* not UTF-8 */ }
  try { return new TextDecoder('windows-1252').decode(bytes); } catch { return null; }
}

/** csv.Sniffer (delimiters ",;\t|"), simplified: the delimiter that splits the first lines most consistently. */
function sniffDelimiter(sample: string): string {
  const lines = sample.split(/\r\n|\n|\r/).filter((l) => l.trim()).slice(0, 20);
  if (sample.length >= 4096 && lines.length > 1) lines.pop(); // the last line of a cut sample is partial
  let best = ',';
  let bestScore = 0;
  for (const d of [',', '\t', ';', '|']) {
    const counts = lines.map((line) => {
      let inQ = false;
      let n = 0;
      for (const ch of line) {
        if (ch === '"') inQ = !inQ;
        else if (ch === d && !inQ) n++;
      }
      return n;
    });
    if (!counts.length || counts[0] === 0) continue;
    const consistent = counts.filter((n) => n === counts[0]).length / counts.length;
    const score = consistent * 1000 + counts[0];
    if (score > bestScore) { best = d; bestScore = score; }
  }
  return best;
}

/** Python's csv reader (excel dialect, given delimiter). A blank line yields []. */
function readCsv(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let quotedField = false;
  let lineHasData = false;
  const endField = () => { row.push(field); field = ''; quotedField = false; };
  const endRow = () => {
    if (lineHasData) { endField(); rows.push(row); } else rows.push([]);
    row = []; field = ''; quotedField = false; lineHasData = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '' && !quotedField) { inQuotes = true; quotedField = true; lineHasData = true; continue; }
    if (ch === delim) { lineHasData = true; endField(); continue; }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
      continue;
    }
    lineHasData = true;
    field += ch;
  }
  if (lineHasData || inQuotes) { endField(); rows.push(row); }
  return rows;
}

function importInvalid(message: string, details?: Record<string, unknown>): never {
  return fail(422, 'validation_error', message, details);
}

/** Meta lead-ads columns that are only ids / flags: not copied into the notes. */
const META_SKIP = new Set(['ad_id', 'adset_id', 'campaign_id', 'form_id', 'is_organic']);
/** A Meta column heading as a readable label: created_time -> Lead created, form question_with_underscores -> words. */
function metaLabel(h: string): string {
  const named: Record<string, string> = { created_time: 'Lead created', ad_name: 'Ad', adset_name: 'Ad set', form_name: 'Form' };
  if (named[h.toLowerCase()]) return named[h.toLowerCase()];
  const t = h.replace(/_/g, ' ').replace(/["]+/g, '').replace(/\s+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** A short fixed fingerprint of a row (FNV-1a, 2 x 32 bit): the same person in a linked Google Sheet always gets the
    same id, so a sheet synced again and again never brings a lead in twice. */
function rowFingerprint(text: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    a = Math.imul(a ^ ch, 0x01000193) >>> 0;
    b = Math.imul(b ^ ch, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** parse_csv. fingerprintPrefix (Google Sheet sync): a row with no id column gets external_id prefix+fingerprint. */
export function parseCsv(
  bytes: Uint8Array,
  filename: string,
  opts: { fingerprintPrefix?: string; mapping?: Record<string, string> | null; lenient?: boolean } = {},
): ParsedFile {
  if (bytes.length > CSV_UPLOAD_MAX_BYTES) {
    importInvalid(`File is larger than ${Math.floor(CSV_UPLOAD_MAX_BYTES / (1024 * 1024))} MB.`, { limit_bytes: CSV_UPLOAD_MAX_BYTES });
  }
  const text = decodeCsv(bytes);
  if (text === null) importInvalid('The file could not be decoded as text. Save it as UTF-8 CSV.');
  return parseRecords(readCsv(text as string, sniffDelimiter((text as string).slice(0, 4096))), filename, opts);
}

/** The rows of a list (the first one holds the headings) as leads. */
function parseRecords(
  records: string[][],
  filename: string,
  opts: { fingerprintPrefix?: string; mapping?: Record<string, string> | null; lenient?: boolean } = {},
): ParsedFile {
  const fieldnames = records.shift() ?? [];
  const headers = [...new Set(fieldnames.map((h) => h.trim()).filter((h) => h))];
  if (!headers.length) importInvalid('The file has no header row.');

  const chosen = opts.mapping ? chosenMapping(headers, opts.mapping) : null;
  const { mapping, unmapped } = chosen ?? detectMapping(headers);
  const notesColumns = chosen?.notes ?? [];
  const mapped = Object.values(mapping);
  // A Facebook / Instagram lead-ads download (Meta Leads Center / Ads Manager): read as is (unless columns were chosen)
  const lower = new Set(headers.map((h) => h.toLowerCase()));
  const isMeta = !chosen && lower.has('ad_id') && lower.has('form_id');
  // a list of companies: the company is the lead, and every other column is kept in the notes
  const isDirectory = !chosen && !isMeta && isDirectoryList(headers, mapping);
  if (isDirectory) notesColumns.push(...unmapped);
  let mappingProblem: string | undefined;
  if (!mapped.includes('full_name') && !mapped.includes('email') && !mapped.includes('organization')) {
    mappingProblem = chosen
      ? 'Choose which column holds the name (or the company, or the e-mail address).'
      : "Could not find a name, company or e-mail column. Choose the columns below, or use headers such as 'name', 'email', 'phone'.";
    if (!opts.lenient) importInvalid(mappingProblem, { headers, detected: mapping });
  }
  const samples: Record<string, string[]> = Object.fromEntries(headers.map((h) => [h, [] as string[]]));

  const rows: ParsedRow[] = [];
  let index = 1; // row 1 is the header
  for (const rec of records) {
    if (!rec.length) continue; // csv.DictReader skips empty lines without counting them
    index++;
    if (rows.length >= CSV_MAX_ROWS) importInvalid(`Too many rows. The limit is ${CSV_MAX_ROWS}.`, { limit: CSV_MAX_ROWS });
    const raw: Record<string, string | null> = {};
    fieldnames.forEach((h, i) => { const key = h.trim(); if (key && !raw[key]?.trim()) raw[key] = i < rec.length ? rec[i] : null; });
    if (!Object.values(raw).some((v) => v !== null && v.trim())) continue; // skip blank lines
    const extra: string[] = [];
    for (const h of headers) {
      const v = (raw[h] ?? '').trim();
      if (v && samples[h].length < 3 && !samples[h].includes(v)) samples[h].push(v.slice(0, 80));
    }
    for (const h of notesColumns) {
      const v = (raw[h] ?? '').trim();
      if (v) extra.push(`${h}: ${v}`);
    }
    if (isMeta) {
      // the lead form's own questions (and the lead time, ad, form) go into the notes, one line each
      for (const h of unmapped) {
        if (META_SKIP.has(h.toLowerCase())) continue;
        const v = (raw[h] ?? '').trim();
        if (v) extra.push(`${metaLabel(h)}: ${v}`);
      }
      // remarks typed into columns with no heading, after the last named column
      const loose = rec.filter((v, i) => !(fieldnames[i] ?? '').trim() && v && v.trim()).map((v) => v.trim());
      if (loose.length) extra.push(`Remarks: ${loose.join(' | ')}`);
    }
    const { values, errors, oldWho } = normaliseRow(mapping, raw, extra, isDirectory || (!!chosen && isDirectoryList(headers, mapping)));
    // the row's date / time cells (Lead created, Timestamp ...): a later form fill by the same person is a new row
    const stamp = fieldnames
      .map((h, i) => (/time|date|created|submitted/i.test(h) && mapping[h.trim()] !== 'next_follow_up_at' ? (rec[i] ?? '').trim() : ''))
      .filter(Boolean).join(' ');
    let altIds: string[] | undefined;
    const who = [values.full_name, values.email, values.phone].map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : '')).join('|');
    if (opts.fingerprintPrefix && !(typeof values.external_id === 'string' && values.external_id.trim())) {
      if (who.replace(/\|/g, '')) {
        values.external_id = opts.fingerprintPrefix + rowFingerprint(stamp ? `${who}|${stamp}` : who);
        const alt = stamp ? [who] : []; // rows synced before the time was part of it
        if (oldWho !== who && oldWho.replace(/\|/g, '')) alt.push(oldWho, ...(stamp ? [`${oldWho}|${stamp}`] : []));
        if (alt.length) altIds = alt.map((x) => opts.fingerprintPrefix + rowFingerprint(x));
      }
    }
    rows.push({ index, values, errors, duplicate_of: null, alt_ids: altIds, stamp: stamp || undefined, who });
  }
  if (!rows.length) importInvalid('The file contains no data rows.');

  const suggestions: string[] = [];
  if (isMeta) suggestions.push('Facebook / Instagram lead-ads file: the form answers, lead time, ad and form names and any remarks are kept in each lead\'s notes.');
  else if (unmapped.length && !isDirectory) suggestions.push('Ignored columns: ' + unmapped.join(', '));
  if (notesColumns.length) suggestions.push('Kept in each lead\'s notes: ' + notesColumns.join(', '));
  if (mapped.includes('assigned_to')) suggestions.push("'assigned_to' is applied by e-mail or user id lookup on import.");
  // a lead-ads file keeps its form answers in the notes automatically: show those columns that way in the mapping step
  const shownNotes = chosen || isDirectory ? notesColumns : isMeta ? unmapped.filter((h) => !META_SKIP.has(h.toLowerCase())) : [];
  return { filename, headers, mapping, rows, unmapped, suggestions, samples, notes_columns: shownNotes, mapping_problem: mappingProblem };
}

/**
 * A linked Google Sheet with all its tabs: the linked tab as always, then the rows of every other tab that is a list of
 * leads. The tab's name becomes the campaign where the row has none. Tabs that are no list (no name, company or e-mail
 * column, or no rows) are left out and named.
 */
export function parseTabs(linked: Uint8Array | null, tabs: { name: string; rows: string[][] }[], filename: string, opts: { fingerprintPrefix?: string } = {}):
  ParsedFile & { tabs: { name: string; rows: number }[]; left_out: string[] } {
  let first: ParsedFile | null = null;
  let problem: unknown = null;
  if (linked) { try { first = parseCsv(linked, filename, opts); } catch (e) { problem = e; } }
  const known = new Set((first?.rows ?? []).map((r) => r.who));
  const read: { name: string; file: ParsedFile; same: number }[] = [];
  const left: string[] = [];
  for (const t of tabs) {
    try {
      const file = parseRecords([...t.rows], filename, opts);
      read.push({ name: t.name, file, same: file.rows.filter((r) => known.has(r.who)).length });
    } catch { left.push(t.name); }
  }
  // the linked tab is also one of the tabs: the one most of whose rows are already there
  const own = first ? read.filter((t) => t.same * 2 > t.file.rows.length).sort((a, b) => Math.abs(a.file.rows.length - known.size) - Math.abs(b.file.rows.length - known.size) || b.same - a.same)[0] : undefined;
  const parts = [...(first ? [{ name: own?.name ?? 'Linked tab', file: first }] : []), ...read.filter((t) => t !== own)];
  if (!parts.length) { if (problem) throw problem; importInvalid('No tab of this sheet has a name, company or e-mail column.'); }
  const rows: ParsedRow[] = [];
  const counts: { name: string; rows: number }[] = [];
  for (const p of parts) {
    // the same person in the linked tab and in another tab is one row (the two are read in different ways)
    const mine = p.file === first ? p.file.rows : p.file.rows.filter((r) => !known.has(r.who));
    for (const r of mine) if (!r.values.campaign) r.values.campaign = p.name.slice(0, 200);
    rows.push(...mine);
    counts.push({ name: p.name, rows: mine.length });
  }
  return { ...parts[0].file, rows, tabs: counts, left_out: left };
}

/** Whether a heading row is that of a list of leads (a name, company or e-mail column). */
export function isLeadHeader(headers: string[]): boolean {
  const found = Object.values(detectMapping(headers.map((h) => h.trim()).filter(Boolean)).mapping);
  return ['full_name', 'email', 'organization'].some((f) => found.includes(f));
}

/** duplicate_key: spots duplicates within the uploaded file. */
function duplicateKey(row: ParsedRow): string | null {
  const s = (k: string) => (typeof row.values[k] === 'string' ? (row.values[k] as string) : '').toLowerCase();
  const email = s('email');
  if (email) return `email:${email}`;
  const external = s('external_id');
  if (external) return `external:${external}`;
  const name = s('full_name');
  const phone = s('phone');
  if (name && phone) return `person:${name}|${phone}`;
  if (name) return `name:${name}`;
  return null;
}

/** to_csv: csv.writer (QUOTE_MINIMAL, "\n" line endings). */
function toCsv(records: Row[]): string {
  const cols = [
    'full_name', 'email', 'phone', 'organization', 'job_title', 'website',
    'source', 'campaign', 'external_id', 'status', 'priority',
    'assigned_to_email', 'tags', 'notes', 'next_follow_up_at',
    'created_at', 'updated_at',
  ];
  const cell = (value: unknown): string => {
    const s = value === null || value === undefined ? '' : String(value);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.join(',')];
  for (const record of records) {
    lines.push(cols.map((col) => {
      const value = record[col];
      if (col === 'tags' && Array.isArray(value)) return cell(value.join(', '));
      return cell(value);
    }).join(','));
  }
  return lines.join('\n') + '\n';
}

// ====================================================================== handlers
async function listLeads(ctx: Ctx, req: Req) {
  const q = req.query;
  const c = new Check();
  const page = qInt(c, q, 'page', 1);
  const pageSize = qInt(c, q, 'page_size', 25);
  const unassigned = qBool(c, q, 'unassigned');
  c.done();
  need(ctx, PERMISSIONS.LEAD_READ);
  const paging = makePagination(page, pageSize, qStr(q, 'sort') ?? 'created_at', qStr(q, 'order') ?? 'desc');
  const filters = filtersFromQuery(q, unassigned);
  if (!['active', 'archived', 'all'].includes(filters.view)) {
    fail(422, 'validation_error', 'view must be one of: active, archived, all.', { value: filters.view });
  }
  const sheets = qList(q, 'sheet');
  const { rows, total } = sheets.length
    ? await fetchSheetLeads(ctx, filters, paging, leadsOfSheets(await listSheets(ctx), sheets))
    : await fetchLeads(ctx, filters, paging);
  await enrich(ctx, rows);
  return pageResult(rows, total, paging.page, paging.page_size);
}

/** What the Sales Pipeline draws and searches. Without the notes and the ad details a lead is a tenth of its size, so the
    board can hold every lead and its counts and totals are the real ones. */
const BOARD_COLUMNS =
  'id, company_id, full_name, email, phone, organization, job_title, source, campaign, status, priority, assigned_to, created_by, ' +
  'tags, sort_order, next_follow_up_at, created_at, updated_at';
const BOARD_PAGE = 1000;
const BOARD_MAX = 50_000;

/** Role "Sales" in Employees & Users, working as a Sales Executive: sees only their own leads and gets new ones every day
    (20270123000000_sales_daily_leads.sql; before it has run: nobody). */
export async function isSalesPerson(ctx: Ctx): Promise<boolean> {
  if (ctx.role !== 'salesperson') return false;
  const res = await ctx.db.rpc('crm_is_sales');
  return !res.error && res.data === true;
}

interface DailyLeads { day: string; per_day: number; ids: string[] }
/** The leads a Sales person is given today: picked at random from those nobody owns, the first time they look on a day. */
async function dailyLeads(ctx: Ctx): Promise<{ today: DailyLeads | null; today_problem?: string }> {
  if (ctx.role !== 'salesperson') return { today: null };
  const res = await ctx.db.rpc('crm_take_daily_leads', { p_company: ctx.companyId });
  if (res.error) {
    const missing = res.error.code === 'PGRST202' || /could not find the function/i.test(res.error.message);
    return missing ? { today: null } : { today: null, today_problem: res.error.message };
  }
  const out = res.data as (Partial<DailyLeads> & { sales?: boolean }) | null;
  if (out?.sales !== true) return { today: null };
  return { today: { day: String(out.day), per_day: Number(out.per_day), ids: (out.ids ?? []).map(String) } };
}

/** GET /leads/board: every active lead this person may see (up to 50,000), with the columns above. */
async function boardLeads(ctx: Ctx) {
  need(ctx, PERMISSIONS.LEAD_READ);
  const daily = await dailyLeads(ctx); // first: the leads of today must be theirs before the list is read
  const [social, interest] = await Promise.all([socialHubReady(ctx), leadInterestReady(ctx)]);
  const columns = BOARD_COLUMNS + (social ? ', location, expected_value, won_value' : '') + (interest ? ', interested_in' : '');
  const pages: Row[][] = [];
  const read = async (page: number) => {
    const res = await applyLeadFilters(ctx, leadSelect(ctx, columns, page === 0), emptyFilters())
      .order('id').range(page * BOARD_PAGE, (page + 1) * BOARD_PAGE - 1);
    if (res.error) dbFail(res.error);
    pages[page] = (res.data ?? []) as unknown as Row[];
    return res.count ?? 0;
  };
  const total = await read(0);
  const more = Array.from({ length: Math.ceil(Math.min(total, BOARD_MAX) / BOARD_PAGE) - 1 }, (_, i) => i + 1);
  await inBatches(more, 1, async ([page]) => { await read(page); });
  // a lead saved while the pages were read can move others to the next page: each one counts once
  const rows = [...new Map(pages.flat().map((r) => [String(r.id), r])).values()];
  await enrich(ctx, rows);
  return { data: rows.map(leadOut), total: Math.max(total, rows.length), ...daily };
}

/** POST /leads/categories { ids } -> { categories: { id: "Precision Components" } }: for the cards on screen (the board
    itself comes without the notes). Leads without a category are left out. */
async function leadCategories(ctx: Ctx, body: unknown) {
  need(ctx, PERMISSIONS.LEAD_READ);
  const list = (body as { ids?: unknown } | null)?.ids;
  const ids = Array.isArray(list) ? [...new Set(list.map(String))].slice(0, 2000) : [];
  const categories: Record<string, string> = {};
  await inBatches(ids, 100, async (chunk) => {
    const res = await ctx.db.from(T.leads).select('id, notes').eq('company_id', ctx.companyId).in('id', chunk);
    if (res.error) dbFail(res.error);
    for (const r of (res.data ?? []) as Row[]) { const c = categoryOf(r.notes); if (c) categories[String(r.id)] = c; }
  });
  return { categories };
}

const ISO_FILTER_DATE = /^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

/** The lead filters a list / export request carries (Leads page URL -> API query). */
function filtersFromQuery(q: URLSearchParams, unassigned: boolean | undefined): LeadFilters {
  const date = (name: string) => {
    const v = qStr(q, name);
    if (!v) return undefined;
    if (!ISO_FILTER_DATE.test(v.trim()) || Number.isNaN(Date.parse(v))) fail(422, 'validation_error', `${name} must be a date.`, { value: v });
    return v.trim();
  };
  return {
    search: qStr(q, 'search'),
    status: qList(q, 'status'), priority: qList(q, 'priority'), source: qList(q, 'source'),
    campaign: qList(q, 'campaign'), assigned_to: qList(q, 'assigned_to'), created_by: qStr(q, 'created_by'),
    tags: qList(q, 'tags'), view: (qStr(q, 'view') || 'active').toLowerCase(), follow_up: qStr(q, 'follow_up'),
    created_from: date('created_from'), created_to: date('created_to'), unassigned,
  };
}

/** GET /leads/campaign-names: the campaign names on this company's leads, for the Leads campaign filter. */
async function campaignNames(ctx: Ctx) {
  need(ctx, PERMISSIONS.LEAD_READ);
  return memo(`campaigns:${ctx.companyId}:${ctx.userId}`, 60_000, () => readCampaignNames(ctx));
}

async function readCampaignNames(ctx: Ctx) {
  const counts = new Map<string, number>();
  let blank = 0;
  for (let from = 0; from < 100_000; from += 1000) {
    const res = await ctx.db.from(T.leads).select('campaign').eq('company_id', ctx.companyId).is('deleted_at', null)
      .order('id').range(from, from + 999);
    if (res.error) break;
    const rows = (res.data ?? []) as Row[];
    for (const r of rows) {
      const name = String(r.campaign ?? '').trim();
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
      else blank += 1;
    }
    if (rows.length < 1000) break;
  }
  return {
    campaigns: [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count })),
    without_campaign: blank,
  };
}

/** GET /leads/export -> the CSV text (Leads.tsx turns the string into a Blob download). */
async function exportLeads(ctx: Ctx, req: Req): Promise<string> {
  const q = req.query;
  const c = new Check();
  const limit = qInt(c, q, 'limit', 50_000, { ge: 1, le: 200_000 });
  const unassigned = qBool(c, q, 'unassigned');
  c.done();
  need(ctx, PERMISSIONS.LEAD_EXPORT);
  // the same filters as the list, so the file holds exactly the leads on screen
  const filters = filtersFromQuery(q, unassigned);
  const sheets = qList(q, 'sheet');
  const records = sheets.length
    ? (await fetchSheetLeads(ctx, filters, { page: 1, page_size: limit, sort: 'created_at', order: 'asc' }, leadsOfSheets(await listSheets(ctx), sheets))).rows
    : await fetchAllLeads(ctx, filters, limit);
  const map = await safePersonMap(ctx);
  return toCsv(records.map((r) => ({
    ...r,
    assigned_to_email: (r.assigned_to ? map.get(String(r.assigned_to))?.email : '') || '',
  })));
}

// ====================================================================== same person (duplicates / came again)
/** A phone as its last 10 digits (+91 98765 43210, 098765-43210 and 9876543210 are the same), '' when too short. */
export function phoneKey(v: unknown): string {
  const d = String(v ?? '').replace(/\D/g, '');
  if (d.length >= 10) return d.slice(-10);
  return d.length >= 7 ? d : '';
}

/** The tag a lead gets when the same person comes in again (Leads shows it in amber). */
export const CAME_AGAIN_TAG = 'came again';

interface LeadKeys {
  byExternal: Map<string, string>;
  byEmail: Map<string, string>;
  byPhone: Map<string, string>;
  tags: Map<string, string[]>;
  /** leads (not deleted) that share an e-mail or phone with another lead */
  duplicateIds: Set<string>;
}

/** Every lead of the company this person can see (id, e-mail, phone, external id), read in pages. */
async function loadLeadKeys(ctx: Ctx): Promise<LeadKeys> {
  const keys: LeadKeys = { byExternal: new Map(), byEmail: new Map(), byPhone: new Map(), tags: new Map(), duplicateIds: new Set() };
  const groups = new Map<string, string[]>();
  const add = (k: string, id: string) => { const g = groups.get(k); if (g) g.push(id); else groups.set(k, [id]); };
  for (let from = 0; from < 100_000; from += 1000) {
    const res = await ctx.db.from(T.leads).select('id, email, phone, external_id, tags, deleted_at, created_at')
      .eq('company_id', ctx.companyId).order('created_at', { ascending: true }).order('id').range(from, from + 999);
    if (res.error) break;
    const rows = (res.data ?? []) as Row[];
    for (const l of rows) {
      const id = String(l.id);
      const ext = String(l.external_id ?? '').trim();
      if (ext) keys.byExternal.set(ext, id); // deleted ones too: a row someone deleted does not come back
      if (l.deleted_at) continue;
      keys.tags.set(id, Array.isArray(l.tags) ? l.tags : []);
      const email = String(l.email ?? '').trim().toLowerCase();
      const phone = phoneKey(l.phone);
      // the oldest lead of a person is the one later matches point to
      if (email) { if (!keys.byEmail.has(email)) keys.byEmail.set(email, id); add(`e:${email}`, id); }
      if (phone) { if (!keys.byPhone.has(phone)) keys.byPhone.set(phone, id); add(`p:${phone}`, id); }
    }
    if (rows.length < 1000) break;
  }
  for (const ids of groups.values()) if (new Set(ids).size > 1) ids.forEach((id) => keys.duplicateIds.add(id));
  return keys;
}

/** The sheet rows already recorded as "came again" (their [ref …] in the lead notes), so a row is noted only once. */
async function loadCameAgainRefs(ctx: Ctx): Promise<Set<string>> {
  const refs = new Set<string>();
  for (let from = 0; from < 50_000; from += 1000) {
    const res = await ctx.db.from(T.notes).select('body').eq('company_id', ctx.companyId).ilike('body', '%[ref %').order('id').range(from, from + 999);
    if (res.error) break;
    const rows = (res.data ?? []) as Row[];
    for (const n of rows) for (const m of String(n.body ?? '').matchAll(/\[ref ([^\]\s]+)\]/g)) refs.add(m[1]);
    if (rows.length < 1000) break;
  }
  return refs;
}

/** GET /leads/duplicate-ids: the leads that share an e-mail or phone with another lead (Leads shows them in rose). */
async function duplicateIds(ctx: Ctx) {
  need(ctx, PERMISSIONS.LEAD_READ);
  // the same for every filter and page of the Leads list, so it is read once and shared for a minute
  return memo(`dup-ids:${ctx.companyId}:${ctx.userId}`, 60_000, () => readDuplicateIds(ctx));
}

/** Only what the pink "possible duplicate" mark needs: id, e-mail, phone of the live leads. */
async function readDuplicateIds(ctx: Ctx): Promise<{ ids: string[] }> {
  const groups = new Map<string, string[]>();
  const add = (k: string, id: string) => { const g = groups.get(k); if (g) g.push(id); else groups.set(k, [id]); };
  for (let from = 0; from < 100_000; from += 1000) {
    const res = await ctx.db.from(T.leads).select('id, email, phone')
      .eq('company_id', ctx.companyId).is('deleted_at', null).order('id').range(from, from + 999);
    if (res.error) break;
    const rows = (res.data ?? []) as Row[];
    for (const l of rows) {
      const email = String(l.email ?? '').trim().toLowerCase();
      const phone = phoneKey(l.phone);
      if (email) add(`e:${email}`, String(l.id));
      if (phone) add(`p:${phone}`, String(l.id));
    }
    if (rows.length < 1000) break;
  }
  const ids = new Set<string>();
  for (const list of groups.values()) if (new Set(list).size > 1) list.forEach((id) => ids.add(id));
  return { ids: [...ids] };
}

const SAVE_AT_ONCE = 200;
const SAVES_TOGETHER = 3;

/** Do the work for lists of up to `size` items, a few lists at the same time. */
async function inBatches<X>(items: X[], size: number, work: (chunk: X[]) => Promise<void>): Promise<void> {
  const chunks: X[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(SAVES_TOGETHER, chunks.length) }, async () => {
    while (next < chunks.length) await work(chunks[next++]);
  }));
}

/** No answer from the database at all: trying the same rows in smaller lists would not help. */
function stopIfOffline(error: { code?: string; message?: string }): void {
  if (!error.code && /fetch|network|load failed/i.test(error.message || '')) {
    fail(503, 'offline', 'The internet connection was lost. What is saved so far stays; sync again to bring in the rest.');
  }
}

/** Save many new leads. A list that is refused is made smaller until only the bad rows are left out, and rows someone else
    brought in a moment ago are skipped. */
async function insertLeads(ctx: Ctx, rows: Row[], onProgress?: (done: number) => void) {
  const out = { created: 0, skipped: 0, failed: [] as { row: string; message: string }[], ids: new Map<string, string>() };
  const keep = (list: Row[] | null | undefined) => { for (const x of list ?? []) if (x.external_id) out.ids.set(String(x.external_id), String(x.id)); };
  const save = async (chunk: Row[]): Promise<void> => {
    if (!chunk.length) return;
    const res = await ctx.db.from(T.leads).insert(chunk).select('id, external_id');
    if (!res.error) { out.created += chunk.length; keep(res.data as Row[]); return; }
    stopIfOffline(res.error);
    const twice = /duplicate key/i.test(res.error.message);
    if (chunk.length === 1) {
      if (twice) out.skipped += 1;
      else out.failed.push({ row: String(chunk[0].full_name ?? ''), message: res.error.message });
      return;
    }
    if (twice) {
      const ids = chunk.map((x) => String(x.external_id ?? '')).filter(Boolean);
      const there = await ctx.db.from(T.leads).select('id, external_id').eq('company_id', ctx.companyId).in('external_id', ids);
      const found = new Set(((there.data ?? []) as Row[]).map((x) => String(x.external_id)));
      const rest = chunk.filter((x) => !found.has(String(x.external_id ?? '')));
      if (rest.length < chunk.length) { keep(there.data as Row[]); out.skipped += chunk.length - rest.length; return save(rest); }
    }
    const half = Math.ceil(chunk.length / 2);
    await save(chunk.slice(0, half));
    await save(chunk.slice(half));
  };
  let done = 0;
  await inBatches(rows, SAVE_AT_ONCE, async (chunk) => { await save(chunk); done += chunk.length; onProgress?.(done); });
  return out;
}

/**
 * Google Sheet sync: bring the sheet's rows in without ever making a second lead for the same person.
 *  - the same row again (its id / fingerprint is known)             -> skipped
 *  - a new row for a person already in (same e-mail or phone)        -> no new lead: that lead is tagged "came again"
 *    and gets a note with the time and the form answers (once per row)
 *  - anyone else                                                     -> a new lead
 */
export async function syncSheetRows(ctx: Ctx, parsed: ParsedFile, label: string, onProgress?: (text: string) => void) {
  need(ctx, PERMISSIONS.LEAD_IMPORT);
  const [keys, refs, resolveAssignee] = await Promise.all([loadLeadKeys(ctx), loadCameAgainRefs(ctx), assigneeResolver(ctx)]);
  const str = (v: CsvValue | undefined) => (typeof v === 'string' ? v.trim() : '');

  const toCreate: Row[] = [];
  const pendingEmail = new Map<string, number>();
  const pendingPhone = new Map<string, number>();
  const seenRefs = new Set<string>();
  const repeats: { leadId?: string; createIdx?: number; ref: string; when: string; notes: string }[] = [];
  const sortCursor = new Map<string, number>();
  let skipped = 0;
  let invalid = 0;

  for (const row of parsed.rows) {
    if (row.errors.length) { invalid++; continue; }
    const ext = str(row.values.external_id);
    const ids = [ext, ...(row.alt_ids ?? [])].filter(Boolean);
    if (ids.some((x) => keys.byExternal.has(x) || refs.has(x) || seenRefs.has(x))) { skipped++; continue; }
    ids.forEach((x) => seenRefs.add(x));

    const email = str(row.values.email).toLowerCase();
    const phone = phoneKey(row.values.phone);
    const existing = (email && keys.byEmail.get(email)) || (phone && keys.byPhone.get(phone)) || '';
    const pending = (email ? pendingEmail.get(email) : undefined) ?? (phone ? pendingPhone.get(phone) : undefined);
    if (existing || pending !== undefined) {
      repeats.push({ leadId: existing || undefined, createIdx: existing ? undefined : pending, ref: ext, when: row.stamp ?? '', notes: str(row.values.notes as CsvValue) });
      continue;
    }

    const payload: Row = {};
    for (const [k, v] of Object.entries(row.values)) if (v !== null || k === 'next_follow_up_at') payload[k] = v;
    const rawAssignee = String(payload.assigned_to ?? '').trim();
    delete payload.assigned_to;
    const assignee = rawAssignee ? resolveAssignee(rawAssignee) : undefined;
    if (assignee) payload.assigned_to = assignee;
    const status = String(payload.status ?? 'new');
    if (!sortCursor.has(status)) sortCursor.set(status, await nextSortOrder(ctx, status));
    const sortOrder = sortCursor.get(status) as number;
    sortCursor.set(status, sortOrder + 1);
    const idx = toCreate.length;
    toCreate.push({ ...payload, company_id: ctx.companyId, created_by: ctx.userId, source: payload.source || 'csv_import', sort_order: sortOrder });
    if (email) pendingEmail.set(email, idx);
    if (phone) pendingPhone.set(phone, idx);
  }

  // ---------------------------------------------------------------- new leads
  const count = (n: number) => n.toLocaleString('en-IN');
  if (toCreate.length) onProgress?.(`Saving leads: 0 of ${count(toCreate.length)}`);
  const saved = await insertLeads(ctx, toCreate, (n) => onProgress?.(`Saving leads: ${count(n)} of ${count(toCreate.length)}`));
  const { created, failed, ids: newIdByExternal } = saved;
  skipped += saved.skipped;

  // ---------------------------------------------------------------- came again
  const notes: Row[] = [];
  for (const rp of repeats) {
    const leadId = rp.leadId ?? (rp.createIdx !== undefined ? newIdByExternal.get(String(toCreate[rp.createIdx]?.external_id ?? '')) : undefined);
    if (!leadId) continue;
    const body = [
      `Came again${rp.when ? ` (${rp.when})` : ''} through ${label}.`,
      rp.notes,
      rp.ref ? `[ref ${rp.ref}]` : '',
    ].filter(Boolean);
    // the ref at the end must survive, or the row would be noted again at every sync
    const last = body.length > 1 && rp.ref ? `\n${body.pop()}` : '';
    notes.push({ company_id: ctx.companyId, lead_id: leadId, author_id: ctx.userId, body: body.join('\n').slice(0, 9000 - last.length) + last });
  }
  let cameAgain = 0;
  let noted = 0;
  const again = new Set<string>();
  const saveNotes = async (chunk: Row[]): Promise<void> => {
    const res = await ctx.db.from(T.notes).insert(chunk);
    if (!res.error) { cameAgain += chunk.length; chunk.forEach((n) => again.add(String(n.lead_id))); return; }
    stopIfOffline(res.error);
    if (chunk.length === 1) { failed.push({ row: String(chunk[0].lead_id), message: res.error.message }); return; }
    const half = Math.ceil(chunk.length / 2);
    await saveNotes(chunk.slice(0, half));
    await saveNotes(chunk.slice(half));
  };
  await inBatches(notes, SAVE_AT_ONCE, async (chunk) => {
    await saveNotes(chunk);
    noted += chunk.length;
    onProgress?.(`Marking people who came again: ${count(noted)} of ${count(notes.length)}`);
  });
  // the tag, for all leads with the same tags in one go
  const newTags = new Map<string, string[]>();
  for (const t of toCreate) { const id = newIdByExternal.get(String(t.external_id ?? '')); if (id) newTags.set(id, (t.tags as string[] | undefined) ?? []); }
  const byTags = new Map<string, { tags: string[]; ids: string[] }>();
  for (const id of again) {
    const tags = keys.tags.get(id) ?? newTags.get(id) ?? [];
    if (tags.includes(CAME_AGAIN_TAG)) continue;
    const key = JSON.stringify(tags);
    const g = byTags.get(key);
    if (g) g.ids.push(id); else byTags.set(key, { tags: [...tags, CAME_AGAIN_TAG].slice(-50), ids: [id] });
  }
  const tagWork: { tags: string[]; ids: string[] }[] = [];
  for (const g of byTags.values()) for (let i = 0; i < g.ids.length; i += 100) tagWork.push({ tags: g.tags, ids: g.ids.slice(i, i + 100) });
  await inBatches(tagWork, 1, async ([g]) => { await ctx.db.from(T.leads).update({ tags: g.tags }).in('id', g.ids).eq('company_id', ctx.companyId); });

  try {
    await ctx.db.from(T.imports).insert({
      company_id: ctx.companyId, filename: (parsed.filename || label).slice(0, 300), status: 'completed',
      total_rows: parsed.rows.length, imported_rows: created,
      duplicate_rows: Math.max(0, Math.min(parsed.rows.length - created - invalid, skipped + cameAgain)),
      error_rows: invalid, mapping: parsed.mapping, errors: failed.slice(0, 100), created_by: ctx.userId, completed_at: nowIso(),
    });
  } catch { /* logging only */ }

  return { created, came_again: cameAgain, skipped, invalid, failed: failed.slice(0, 100), total: parsed.rows.length };
}

/** POST /leads/import. pre: an already-parsed file (a linked Google Sheet) instead of an uploaded one. */
export async function importLeads(ctx: Ctx, req: Req, pre?: ParsedFile) {
  const c = new Check();
  const dryRun = qBool(c, req.query, 'dry_run') ?? true;
  const skipDuplicates = qBool(c, req.query, 'skip_duplicates') ?? true;
  const updateExisting = qBool(c, req.query, 'update_existing') ?? false;
  const file = pre ? null : req.formData?.get('file');
  if (!pre && !(file instanceof Blob)) c.add('file', 'Field required');
  c.done();
  need(ctx, PERMISSIONS.LEAD_IMPORT);
  // they see only their own leads, so a list could not be checked for leads that are already in
  if (await isSalesPerson(ctx)) fail(403, 'forbidden', 'Lists are imported by a CRM admin or manager. The leads then come to the Sales people by themselves, some every day.');
  const upload = file as File;
  // the columns the person chose on the import page (header -> field), when they changed the automatic match
  let chosen: Record<string, string> | null = null;
  const rawMapping = pre ? null : req.formData?.get('mapping');
  if (typeof rawMapping === 'string' && rawMapping.trim()) {
    try {
      const m = JSON.parse(rawMapping);
      if (m && typeof m === 'object' && !Array.isArray(m)) chosen = Object.fromEntries(Object.entries(m).map(([k, v]) => [String(k), String(v ?? '')]));
    } catch { importInvalid('The column mapping could not be read.'); }
  }
  const parsed = pre ?? parseCsv(new Uint8Array(await upload.arrayBuffer()), upload.name || 'upload.csv', { mapping: chosen, lenient: dryRun });

  // duplicates inside the file
  const seen = new Map<string, number>();
  for (const row of parsed.rows) {
    const key = duplicateKey(row);
    if (!key) continue;
    if (seen.has(key)) row.duplicate_of = `row ${seen.get(key)}`;
    else seen.set(key, row.index);
  }

  // cross-check against leads that already exist in this company
  const str = (v: CsvValue | undefined) => (typeof v === 'string' ? v : '');
  const existingByEmail = new Map<string, string>();
  const existingByExternal = new Map<string, string>();
  const emails = [...new Set(parsed.rows.filter((r) => str(r.values.email)).map((r) => str(r.values.email).toLowerCase()))];
  const externals = [...new Set(parsed.rows.filter((r) => str(r.values.external_id)).map((r) => str(r.values.external_id)))];
  for (const [column, bucket, values] of [['email', existingByEmail, emails], ['external_id', existingByExternal, externals]] as const) {
    for (let start = 0; start < values.length; start += 100) {
      const chunk = values.slice(start, start + 100);
      let found: Row[] = [];
      try {
        const res = await ctx.db.from(T.leads).select(`id, ${column}`).eq('company_id', ctx.companyId).in(column, chunk);
        if (!res.error) found = (res.data ?? []) as unknown as Row[];
      } catch { found = []; }
      for (const f of found) bucket.set(String(f[column] ?? '').toLowerCase(), String(f.id));
    }
  }
  const phoneKeys = await loadLeadKeys(ctx).then((k) => k.byPhone, () => new Map<string, string>());
  const filePhones = new Map<string, number>();
  for (const row of parsed.rows) {
    const email = str(row.values.email).toLowerCase();
    const external = str(row.values.external_id);
    const phone = phoneKey(row.values.phone);
    if (row.duplicate_of) continue;
    if (email && existingByEmail.has(email)) row.duplicate_of = existingByEmail.get(email) as string;
    else if (external && existingByExternal.has(external)) row.duplicate_of = existingByExternal.get(external) as string;
    else if (phone && phoneKeys.has(phone)) row.duplicate_of = phoneKeys.get(phone) as string; // same phone, written differently
    else if (phone && filePhones.has(phone)) row.duplicate_of = `row ${filePhones.get(phone)}`;
    if (phone && !filePhones.has(phone)) filePhones.set(phone, row.index);
  }

  const validRows = parsed.rows.filter((r) => !r.errors.length);
  const errorRows = parsed.rows.filter((r) => r.errors.length);
  const duplicateOfExisting = parsed.rows.filter((r) => r.duplicate_of && !r.errors.length && !r.duplicate_of.startsWith('row '));

  const report: Row = {
    filename: parsed.filename,
    dry_run: dryRun,
    headers: parsed.headers,
    detected_mapping: parsed.mapping,
    ignored_columns: parsed.unmapped,
    notes_columns: parsed.notes_columns ?? [],
    samples: parsed.samples ?? {},
    mapping_problem: parsed.mapping_problem ?? null,
    suggestions: parsed.suggestions,
    total_rows: parsed.rows.length,
    valid_rows: validRows.length,
    invalid_rows: errorRows.length,
    duplicates_in_file: parsed.rows.filter((r) => r.duplicate_of && !r.errors.length).length,
    duplicates_of_existing: duplicateOfExisting.length,
    errors: errorRows.slice(0, 200).map((r) => ({ row: r.index, messages: r.errors })),
    preview: parsed.rows.slice(0, 20).map((r) => ({ row: r.index, values: r.values, errors: r.errors, duplicate_of: r.duplicate_of })),
  };
  if (dryRun) return report;

  // ---------------------------------------------------------------- commit
  const resolveAssignee = await assigneeResolver(ctx);
  const toCreate: Row[] = [];
  const toUpdate: { id: string; values: Row }[] = [];
  const skipped: number[] = [];
  const sortCursor = new Map<string, number>(); // end of each kanban column, advanced per imported row

  for (const row of parsed.rows) {
    if (row.errors.length) { skipped.push(row.index); continue; }
    if (row.duplicate_of && skipDuplicates && !updateExisting) { skipped.push(row.index); continue; }

    const payload: Row = {};
    for (const [k, v] of Object.entries(row.values)) if (v !== null || k === 'next_follow_up_at') payload[k] = v;
    const rawAssignee = String(payload.assigned_to ?? '').trim();
    delete payload.assigned_to;
    const assignee = rawAssignee ? resolveAssignee(rawAssignee) : undefined;
    if (assignee) payload.assigned_to = assignee;

    if (updateExisting && row.duplicate_of && !row.duplicate_of.startsWith('row ')) {
      payload.source = payload.source || 'csv_import';
      delete payload.external_id; // keep the original source link
      toUpdate.push({ id: row.duplicate_of, values: payload });
    } else {
      const status = String(payload.status ?? 'new');
      if (!sortCursor.has(status)) sortCursor.set(status, await nextSortOrder(ctx, status));
      const sortOrder = sortCursor.get(status) as number;
      sortCursor.set(status, sortOrder + 1);
      toCreate.push({
        ...payload,
        company_id: ctx.companyId,
        created_by: ctx.userId,
        source: payload.source || 'csv_import',
        sort_order: sortOrder,
      });
    }
  }

  let updated = 0;
  const saved = await insertLeads(ctx, toCreate);
  const { created, failed } = saved;

  for (const item of toUpdate) {
    const res = await ctx.db.from(T.leads).update(item.values).eq('id', item.id).eq('company_id', ctx.companyId).select('id');
    if (res.error) failed.push({ row: item.id, message: res.error.message });
    else if ((res.data ?? []).length) updated += 1;
    else failed.push({ row: item.id, message: 'not found' });
  }

  // record the run (best effort: logging must never fail the request)
  try {
    const imported = created + updated;
    await ctx.db.from(T.imports).insert({
      company_id: ctx.companyId,
      filename: (parsed.filename || 'upload.csv').slice(0, 300),
      status: 'completed',
      total_rows: parsed.rows.length,
      imported_rows: imported,
      duplicate_rows: Math.max(0, skipped.length + saved.skipped - errorRows.length),
      error_rows: errorRows.length,
      mapping: parsed.mapping,
      errors: failed.slice(0, 100),
      created_by: ctx.userId,
      completed_at: nowIso(),
    });
  } catch { /* ignore */ }

  return { ...report, dry_run: false, created, updated, skipped: skipped.length + saved.skipped, failed: failed.slice(0, 100) };
}

/** GET /leads/duplicates: company duplicate report: leads joined into one group when they share an e-mail or a phone
 *  (any way of writing it), the same rule the Leads list uses to mark duplicates. */
async function duplicateGroups(ctx: Ctx) {
  need(ctx, PERMISSIONS.LEAD_READ);
  // make_pagination(page_size=5000) is capped at the API's max page size, as it was in the original
  const { rows: records } = await fetchLeads(ctx, emptyFilters('active'), makePagination(1, 5000, 'created_at', 'desc'));

  const parent = new Map<string, string>();
  const find = (x: string): string => { let r = x; while (parent.get(r) !== r) r = parent.get(r) as string; parent.set(x, r); return r; };
  const join = (x: string, y: string) => { const a = find(x); const b = find(y); if (a !== b) parent.set(a, b); };
  const firstBy = new Map<string, string>();
  for (const r of records) parent.set(String(r.id), String(r.id));
  for (const r of records) {
    const id = String(r.id);
    const email = String(r.email ?? '').trim().toLowerCase();
    const phone = phoneKey(r.phone);
    for (const k of [email ? `e:${email}` : '', phone ? `p:${phone}` : '']) {
      if (!k) continue;
      const other = firstBy.get(k);
      if (other) join(id, other);
      else firstBy.set(k, id);
    }
  }
  const byRoot = new Map<string, Row[]>();
  for (const r of records) { const root = find(String(r.id)); (byRoot.get(root) ?? byRoot.set(root, []).get(root) as Row[]).push(r); }

  const result: { match_on: string; value: string; leads: Row[] }[] = [];
  for (const group of byRoot.values()) {
    if (group.length < 2) continue;
    const emails = new Set(group.map((r) => String(r.email ?? '').trim().toLowerCase()).filter(Boolean));
    const phones = new Set(group.map((r) => phoneKey(r.phone)).filter(Boolean));
    const sharedEmail = [...emails].find((e) => group.filter((r) => String(r.email ?? '').trim().toLowerCase() === e).length > 1);
    const sharedPhone = [...phones].find((p) => group.filter((r) => phoneKey(r.phone) === p).length > 1);
    group.sort((x, y) => String(x.created_at).localeCompare(String(y.created_at))); // oldest first: the usual one to keep
    result.push({
      match_on: sharedEmail && sharedPhone ? 'email+phone' : sharedEmail ? 'email' : 'phone',
      value: sharedEmail ?? sharedPhone ?? '',
      leads: await enrich(ctx, group),
    });
  }
  result.sort((a, b) => b.leads.length - a.leads.length);
  return { groups: result, total_leads: records.length, duplicate_leads: result.reduce((s, g) => s + g.leads.length, 0) };
}

async function leadDuplicates(ctx: Ctx, req: Req) {
  need(ctx, PERMISSIONS.LEAD_READ);
  const leadId = req.params.lead_id;
  const lead = await getLead(ctx, leadId);
  const probe = { email: lead.email, phone: lead.phone, full_name: lead.full_name, external_id: lead.external_id };
  const found = await findExistingDuplicates(ctx, { ...probe, exclude_lead_id: leadId });
  // the same phone written differently (+91 98765 43210 / 09876543210), as the Leads list marks duplicates
  const key = phoneKey(lead.phone);
  if (key) {
    const res = await ctx.db.from(T.leads).select(await leadCols(ctx)).eq('company_id', ctx.companyId).is('deleted_at', null)
      .neq('id', leadId).ilike('phone', `%${key.slice(-4)}%`).limit(200);
    const seen = new Set(found.map((r) => String(r.id)));
    if (!res.error) for (const r of (res.data ?? []) as unknown as Row[]) if (!seen.has(String(r.id)) && phoneKey(r.phone) === key) found.push(r);
  }
  const out: Row[] = [];
  for (const r of found) {
    const hits = matchOn(r, probe);
    if (key && phoneKey(r.phone) === key && !hits.includes('name+phone')) hits.push('phone');
    if (hits.length) {
      out.push({
        id: r.id, full_name: r.full_name, email: r.email ?? null, phone: r.phone ?? null,
        organization: r.organization ?? null, status: r.status, source: r.source, created_at: r.created_at, match_on: hits,
      });
    }
  }
  return out;
}

async function bulkUpdate(ctx: Ctx, req: Req) {
  // BulkUpdateRequest
  const c = new Check();
  const b = bodyObject(c, req.body);
  for (const key of Object.keys(b)) {
    if (!['lead_ids', 'action', 'status', 'priority', 'assigned_to', 'tag'].includes(key)) c.add(key, 'Extra inputs are not permitted');
  }
  let leadIds: string[] = [];
  if (!has(b, 'lead_ids')) c.add('lead_ids', 'Field required');
  else if (!Array.isArray(b.lead_ids)) c.add('lead_ids', 'Input should be a valid list');
  else {
    const list = b.lead_ids as unknown[];
    list.forEach((v, i) => { if (typeof v !== 'string') c.add(`lead_ids.${i}`, 'Input should be a valid string'); });
    if (list.length < 1) c.add('lead_ids', `List should have at least 1 item after validation, not ${list.length}`);
    if (list.length > 500) c.add('lead_ids', `List should have at most 500 items after validation, not ${list.length}`);
    leadIds = list.filter((v): v is string => typeof v === 'string');
  }
  const action = has(b, 'action') ? vLiteral(c, 'action', b.action, BULK_ACTIONS) : (c.add('action', 'Field required'), undefined);
  const status = b.status === undefined ? null : vLiteral(c, 'status', b.status, LEAD_STATUSES, true);
  const priority = b.priority === undefined ? null : vLiteral(c, 'priority', b.priority, LEAD_PRIORITIES, true);
  const assignedTo = b.assigned_to === undefined ? null : vStr(c, 'assigned_to', b.assigned_to, { nullable: true });
  const tagIn = b.tag === undefined ? null : vStr(c, 'tag', b.tag, { max: 60, nullable: true });
  c.done();
  const required: Partial<Record<string, unknown>> = { status, priority, assign: assignedTo, tag: tagIn, untag: tagIn };
  if (action && action in required && (required[action] === null || required[action] === undefined)) {
    c.add('body', `Value error, action '${action}' requires its matching field`);
    c.done();
  }
  const act = action as (typeof BULK_ACTIONS)[number];
  need(ctx, PERMISSIONS.LEAD_BULK);

  // per-action permission: "any", or the salesperson's "own" variant (narrowed per row below and by RLS)
  const UPDATE: [Permission, Permission | null] = [PERMISSIONS.LEAD_UPDATE_ANY, PERMISSIONS.LEAD_UPDATE_OWN];
  const actionPermission: Record<(typeof BULK_ACTIONS)[number], [Permission, Permission | null]> = {
    status: UPDATE, assign: UPDATE, unassign: UPDATE, priority: UPDATE, tag: UPDATE, untag: UPDATE,
    archive: [PERMISSIONS.LEAD_ARCHIVE, null],
    unarchive: [PERMISSIONS.LEAD_ARCHIVE, null],
    delete: [PERMISSIONS.LEAD_DELETE, null],
  };
  const [anyPerm, ownPerm] = actionPermission[act];
  if (!can(ctx.role, anyPerm) && (ownPerm === null || !can(ctx.role, ownPerm))) need(ctx, anyPerm);

  if (act === 'unassign' && !mayAssignOthers(ctx)) fail(403, 'forbidden', 'Only an admin can unassign leads.', { role: ctx.role });
  if (act === 'assign' && (await assignGate(ctx, assignedTo)) === 'self') {
    // "assign to me" by a tele-caller: each lead nobody owns becomes theirs; owned ones are skipped
    let claimed = 0;
    const missed: string[] = [];
    for (const id of leadIds) {
      if (await claimFor(ctx, id)) claimed++;
      else missed.push(id);
    }
    return { requested: leadIds.length, updated: claimed, skipped: missed, errors: [] };
  }

  const targets = run(await ctx.db.from(T.leads).select('id, assigned_to, created_by, status, tags')
    .eq('company_id', ctx.companyId).in('id', leadIds).is('deleted_at', null)) as unknown as Row[] | null ?? [];
  if (!targets.length) fail(404, 'not_found', 'None of those leads were found.');

  const allowedIds: string[] = [];
  const skipped: string[] = [];
  for (const t of targets) (mayTouchLead(ctx, t) ? allowedIds : skipped).push(String(t.id));
  if (!allowedIds.length) {
    fail(403, 'forbidden', 'You may only change leads assigned to you or that you created.', { role: ctx.role });
  }

  const now = nowIso();
  const values: Row = {};
  if (act === 'status') values.status = status;
  else if (act === 'assign') values.assigned_to = assignedTo;
  else if (act === 'unassign') values.assigned_to = null;
  else if (act === 'priority') values.priority = priority;
  else if (act === 'archive') values.archived_at = now;
  else if (act === 'unarchive') values.archived_at = null;

  let updated = 0;
  if (act === 'delete') {
    // soft delete; crm_leads_not_archived_and_deleted forbids archived_at and deleted_at both being set
    run(await ctx.db.from(T.leads).update({ deleted_at: now, archived_at: null }).eq('company_id', ctx.companyId).in('id', allowedIds));
    updated = allowedIds.length;
  } else if (act === 'tag' || act === 'untag') {
    const tag = (tagIn ?? '').trim().toLowerCase();
    for (const t of targets) {
      if (!allowedIds.includes(String(t.id))) continue;
      const current: string[] = Array.isArray(t.tags) ? [...t.tags] : [];
      if (act === 'tag' && !current.includes(tag)) current.push(tag);
      else if (act === 'untag' && current.includes(tag)) current.splice(current.indexOf(tag), 1);
      else continue;
      run(await ctx.db.from(T.leads).update({ tags: current }).eq('id', t.id).eq('company_id', ctx.companyId));
      updated += 1;
    }
  } else {
    run(await ctx.db.from(T.leads).update(values).eq('company_id', ctx.companyId).in('id', allowedIds));
    updated = allowedIds.length;
    if (values.status && updated) nudgeConversions(ctx);
  }

  return { requested: leadIds.length, updated, skipped, errors: [] };
}

async function createLead(ctx: Ctx, req: Req) {
  const parsed = parseLeadCreate(req.body);
  const { body } = parsed;
  let { notes } = parsed;
  need(ctx, PERMISSIONS.LEAD_CREATE);
  // before 20261227000000_crm_lead_interest.sql is run, the product asked about is kept in the first note
  if (body.interested_in && !(await leadInterestReady(ctx))) {
    notes = `Interested in: ${body.interested_in}` + (notes ? `\n\n${notes}` : '');
    delete body.interested_in;
  }
  if (body.assigned_to) await assignGate(ctx, body.assigned_to as string); // a tele-caller may only put themselves


  body.company_id = ctx.companyId;
  body.created_by = ctx.userId;
  body.sort_order = await nextSortOrder(ctx, String(body.status ?? 'new'));

  const rows = run(await ctx.db.from(T.leads).insert(body).select(await leadCols(ctx))) as unknown as Row[] | null;
  const lead = rows?.[0];
  if (!lead) return fail(409, 'conflict', 'The lead could not be saved.');

  // the free-text `notes` of the create form becomes the lead's first note
  if (notes) {
    run(await ctx.db.from(T.notes).insert({
      lead_id: lead.id, company_id: ctx.companyId, author_id: ctx.userId, body: [...notes].slice(0, 10_000).join(''),
    }));
  }
  // a "Next follow-up" date on the create form also schedules that follow-up (as the form promises), so it shows on
  // Follow-ups and counts as overdue there. The lead is already saved: a failure here must not lose it.
  if (body.next_follow_up_at) {
    try {
      run(await ctx.db.from(T.followUps).insert({
        lead_id: lead.id, company_id: ctx.companyId, created_by: ctx.userId,
        assigned_to: (lead.assigned_to as string | null) || ctx.userId,
        type: 'call', title: `Follow up with ${String(lead.full_name ?? 'lead').slice(0, 280)}`,
        scheduled_at: body.next_follow_up_at,
      }));
    } catch { /* the lead keeps its next follow-up date even if the task could not be made */ }
  }
  return leadOut((await enrich(ctx, [lead]))[0]);
}

async function getLeadRoute(ctx: Ctx, req: Req) {
  need(ctx, PERMISSIONS.LEAD_READ);
  const lead = await getLead(ctx, req.params.lead_id);
  return leadOut((await enrich(ctx, [lead]))[0]);
}

async function patchLead(ctx: Ctx, req: Req) {
  const leadId = req.params.lead_id;
  const body = parseLeadUpdate(req.body);
  if (!(await socialHubReady(ctx)) && Object.keys(body).some((k) => (SOCIAL_LEAD_COLUMNS as readonly string[]).includes(k))) {
    fail(422, 'validation_error', 'These fields need the SocialHub database update first (supabase/migrations/20261216000000_crm_socialhub.sql).');
  }
  if ('interested_in' in body && !(await leadInterestReady(ctx))) {
    fail(422, 'validation_error', 'Interested product / service needs its database update first (supabase/migrations/20261227000000_crm_lead_interest.sql).', { interested_in: 'Run the database update first.' });
  }
  const existing = await getLead(ctx, leadId);
  if ('assigned_to' in body && (body.assigned_to ?? null) !== (existing.assigned_to ?? null)) {
    if (!body.assigned_to) { if (!mayAssignOthers(ctx)) fail(403, 'forbidden', 'Only an admin can unassign a lead.', { role: ctx.role }); }
    else if ((await assignGate(ctx, body.assigned_to as string)) === 'self') {
      if (!(await claimFor(ctx, leadId))) fail(409, 'conflict', 'Someone else already has this lead.', { lead_id: leadId });
      delete body.assigned_to;
      if (!Object.keys(body).length) return leadResponse(ctx, await getLead(ctx, leadId), leadId);
    }
  } else delete body.assigned_to;
  checkCanTouch(ctx, await getLead(ctx, leadId));

  // keep the kanban column ordering sane when a lead changes status by edit
  if (body.status && body.status !== existing.status) body.sort_order = await nextSortOrder(ctx, body.status as string);

  return leadResponse(ctx, await updateLead(ctx, leadId, body), leadId);
}

async function deleteLead(ctx: Ctx, req: Req) {
  const leadId = req.params.lead_id;
  const c = new Check();
  const hard = qBool(c, req.query, 'hard') ?? false;
  c.done();
  need(ctx, PERMISSIONS.LEAD_DELETE);
  await getLead(ctx, leadId);
  if (hard && ctx.role !== 'owner') {
    fail(403, 'forbidden', 'Only the company owner can permanently delete a lead.', { lead_id: leadId });
  }
  if (hard) {
    run(await ctx.db.from(T.leads).delete().eq('id', leadId).eq('company_id', ctx.companyId));
    return ok('Lead permanently deleted.');
  }
  // soft delete; crm_leads_not_archived_and_deleted forbids archived_at and deleted_at both being set
  run(await ctx.db.from(T.leads).update({ deleted_at: nowIso(), archived_at: null }).eq('id', leadId).eq('company_id', ctx.companyId));
  return ok('Lead deleted. It is kept out of every view but retained for reporting.');
}

async function archiveLead(ctx: Ctx, req: Req) {
  need(ctx, PERMISSIONS.LEAD_ARCHIVE);
  const leadId = req.params.lead_id;
  checkCanTouch(ctx, await getLead(ctx, leadId));
  return leadResponse(ctx, await updateLead(ctx, leadId, { archived_at: nowIso() }), leadId);
}

async function restoreLead(ctx: Ctx, req: Req) {
  need(ctx, PERMISSIONS.LEAD_ARCHIVE);
  const leadId = req.params.lead_id;
  checkCanTouch(ctx, await getLead(ctx, leadId, true));
  return leadResponse(ctx, await updateLead(ctx, leadId, { archived_at: null, deleted_at: null }), leadId);
}

/** Kanban drag-and-drop: persists status and column position. */
async function moveLead(ctx: Ctx, req: Req) {
  const leadId = req.params.lead_id;

  // LeadMove
  const c = new Check();
  const b = bodyObject(c, req.body);
  const status = has(b, 'status') ? vLiteral(c, 'status', b.status, LEAD_STATUSES) : (c.add('status', 'Field required'), undefined);
  const sortOrder = b.sort_order === undefined || b.sort_order === null ? null : vNumber(c, 'sort_order', b.sort_order, { ge: 0, le: 1_000_000_000 });
  c.done();
  need(ctx, PERMISSIONS.LEAD_UPDATE_ANY, PERMISSIONS.LEAD_UPDATE_OWN);

  const lead = await getLead(ctx, leadId);
  checkCanTouch(ctx, lead);

  const body: Row = { status };
  if (sortOrder !== null && sortOrder !== undefined) body.sort_order = sortOrder;
  else if (status !== lead.status) body.sort_order = await nextSortOrder(ctx, status as string);

  return leadResponse(ctx, await updateLead(ctx, leadId, body), leadId);
}

async function listActivities(ctx: Ctx, req: Req) {
  const leadId = req.params.lead_id;
  const c = new Check();
  const limit = qInt(c, req.query, 'limit', 100, { ge: 1, le: 500 });
  c.done();
  need(ctx, PERMISSIONS.ACTIVITY_READ);
  await getLead(ctx, leadId);
  const records = (run(await ctx.db.from(T.activities)
    .select('id, lead_id, actor_id, action, field, old_value, new_value, metadata, created_at')
    .eq('company_id', ctx.companyId).eq('lead_id', leadId)
    .order('created_at', { ascending: false }).limit(limit)) as unknown as Row[] | null) ?? [];
  const map = records.some((r) => r.actor_id) ? await safePersonMap(ctx) : new Map<string, PersonOut>();
  return records.map((r) => {
    const actor = r.actor_id ? map.get(String(r.actor_id)) : undefined;
    return {
      id: r.id, lead_id: r.lead_id, actor_id: r.actor_id ?? null, action: r.action, field: r.field ?? null,
      old_value: r.old_value ?? null, new_value: r.new_value ?? null, created_at: r.created_at,
      metadata: r.metadata || {},
      actor: actor ? { id: actor.id, full_name: actor.full_name || '', email: actor.email, avatar_url: actor.avatar_url } : null,
    };
  });
}

async function listNotes(ctx: Ctx, req: Req) {
  need(ctx, PERMISSIONS.LEAD_READ);
  const leadId = req.params.lead_id;
  await getLead(ctx, leadId);
  const records = (run(await ctx.db.from(T.notes).select(NOTE_COLUMNS)
    .eq('company_id', ctx.companyId).eq('lead_id', leadId)
    .order('is_pinned', { ascending: false }).order('created_at', { ascending: false })) as unknown as Row[] | null) ?? [];
  const map = records.some((r) => r.author_id) ? await safePersonMap(ctx) : new Map<string, PersonOut>();
  return records.map((r) => {
    const p = r.author_id ? map.get(String(r.author_id)) : undefined;
    return {
      id: r.id, lead_id: r.lead_id, company_id: r.company_id, author_id: r.author_id ?? null, body: r.body,
      is_pinned: r.is_pinned, created_at: r.created_at, updated_at: r.updated_at,
      author: p ? { id: p.id, full_name: p.full_name || '', email: p.email, avatar_url: p.avatar_url } : null,
    };
  });
}

async function createNote(ctx: Ctx, req: Req) {
  const leadId = req.params.lead_id;

  // NoteCreate
  const c = new Check();
  const b = bodyObject(c, req.body);
  let body = has(b, 'body') ? vStr(c, 'body', b.body, { min: 1, max: 10_000 }) : (c.add('body', 'Field required'), undefined);
  if (typeof body === 'string' && c.ok) {
    body = body.trim();
    if (!body) c.add('body', 'Value error, note body must not be blank');
  }
  const isPinned = has(b, 'is_pinned') ? vBool(c, 'is_pinned', b.is_pinned) : false;
  c.done();
  need(ctx, PERMISSIONS.NOTE_CREATE);

  await getLead(ctx, leadId);
  const rows = run(await ctx.db.from(T.notes)
    .insert({ lead_id: leadId, company_id: ctx.companyId, author_id: ctx.userId, body, is_pinned: isPinned })
    .select(NOTE_COLUMNS)) as unknown as Row[] | null;
  const record = rows?.[0];
  if (!record) return fail(409, 'conflict', 'The note could not be saved.');

  // the author is the signed-in user, described from the session as the API did
  const { data } = await ctx.db.auth.getSession();
  const user = data.session?.user;
  const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
  const fullName = (typeof meta.full_name === 'string' && meta.full_name) || (typeof meta.name === 'string' && meta.name) || '';
  return { ...record, author: { id: ctx.userId, full_name: fullName, email: user?.email ?? null, avatar_url: null } };
}

async function updateNote(ctx: Ctx, req: Req) {
  const noteId = req.params.note_id;

  // NoteUpdate
  const c = new Check();
  const b = bodyObject(c, req.body);
  // body is optional when only pinning / unpinning (the pin button sends just { is_pinned })
  const isPinned = b.is_pinned === undefined || b.is_pinned === null ? null : vBool(c, 'is_pinned', b.is_pinned);
  const body = has(b, 'body') ? vStr(c, 'body', b.body, { min: 1, max: 10_000 })
    : isPinned === null ? (c.add('body', 'Field required'), undefined) : undefined;
  c.done();

  const found = run(await ctx.db.from(T.notes).select('id, lead_id, company_id, author_id, body, is_pinned')
    .eq('id', noteId).eq('company_id', ctx.companyId).limit(1)) as unknown as Row[] | null;
  const existing = found?.[0];
  if (!existing) return fail(404, 'not_found', 'Note not found.', { note_id: noteId });
  if (existing.author_id !== ctx.userId && !can(ctx.role, PERMISSIONS.NOTE_UPDATE_ANY)) {
    fail(403, 'forbidden', 'Only the author can edit this note.', { note_id: noteId });
  }

  const values: Row = body === undefined ? {} : { body };
  if (isPinned !== null && isPinned !== undefined) values.is_pinned = isPinned;
  const rows = run(await ctx.db.from(T.notes).update(values).eq('id', noteId).eq('company_id', ctx.companyId).select(NOTE_COLUMNS)) as unknown as Row[] | null;
  return { ...(rows?.[0] ?? existing), author: null };
}

async function deleteNote(ctx: Ctx, req: Req) {
  const noteId = req.params.note_id;
  const found = run(await ctx.db.from(T.notes).select('id, author_id').eq('id', noteId).eq('company_id', ctx.companyId).limit(1)) as unknown as Row[] | null;
  const existing = found?.[0];
  if (!existing) return fail(404, 'not_found', 'Note not found.', { note_id: noteId });
  if (existing.author_id !== ctx.userId && !can(ctx.role, PERMISSIONS.NOTE_DELETE)) {
    fail(403, 'forbidden', 'You cannot delete this note.', { note_id: noteId });
  }
  run(await ctx.db.from(T.notes).delete().eq('id', noteId).eq('company_id', ctx.companyId));
  return ok('Note deleted.');
}

// ====================================================================== contact log (lead page Call / WhatsApp / E-mail)
const CONTACT_CHANNELS = ['call', 'whatsapp', 'email'] as const;
type ContactChannel = (typeof CONTACT_CHANNELS)[number];
const CALL_OUTCOMES = ['reached', 'no_answer', 'busy', 'call_back', 'wrong_number', 'not_interested'] as const;
const CONTACT_ACTION: Record<ContactChannel, string> = { call: 'call_logged', whatsapp: 'whatsapp_sent', email: 'email_sent' };
const CONTACT_LABEL: Record<ContactChannel, string> = { call: 'Call', whatsapp: 'WhatsApp', email: 'E-mail' };
const OUTCOME_LABEL: Record<string, string> = {
  reached: 'Reached', no_answer: 'No answer', busy: 'Busy', call_back: 'Asked to call back',
  wrong_number: 'Wrong number', not_interested: 'Not interested',
};

/** Records a call, WhatsApp message or e-mail on the lead timeline, and optionally books the next follow-up. */
async function logContact(ctx: Ctx, req: Req) {
  const leadId = req.params.lead_id;
  const c = new Check();
  const b = bodyObject(c, req.body);
  const channel = has(b, 'channel') ? vLiteral(c, 'channel', b.channel, CONTACT_CHANNELS) : (c.add('channel', 'Field required'), undefined);
  const outcome = has(b, 'outcome') && b.outcome !== null && b.outcome !== '' ? vLiteral(c, 'outcome', b.outcome, CALL_OUTCOMES) : null;
  const rawNote = has(b, 'note') && b.note !== null ? vStr(c, 'note', b.note, { max: 2000 }) : null;
  const nextAt = has(b, 'next_follow_up_at') && b.next_follow_up_at !== null && b.next_follow_up_at !== ''
    ? vDateTime(c, 'next_follow_up_at', b.next_follow_up_at) : null;
  c.done();
  need(ctx, PERMISSIONS.NOTE_CREATE);
  let lead = await getLead(ctx, leadId);
  const ch = channel as ContactChannel;
  // a tele-caller logging a call on a lead nobody owns takes it
  if (ch === 'call' && !lead.assigned_to && ctx.role === 'salesperson') {
    const { error: claimError } = await ctx.db.rpc('crm_claim_lead', { p_lead: leadId });
    if (!claimError) lead = await getLead(ctx, leadId);
  }
  const note = typeof rawNote === 'string' ? rawNote.trim() : '';
  const metadata: Row = { channel: ch };
  if (outcome) metadata.outcome = outcome;
  if (note) metadata.note = note;
  if (nextAt) metadata.next_follow_up_at = nextAt;

  // the timeline entry; before the 20261228000000 database update the action is not allowed yet, so keep it as a note
  let recordedAs: 'activity' | 'note' = 'activity';
  const { error } = await ctx.db.from(T.activities).insert({
    company_id: ctx.companyId, lead_id: leadId, actor_id: ctx.userId, action: CONTACT_ACTION[ch], metadata,
  });
  if (error) {
    if (error.code !== '23514') dbFail(error);
    recordedAs = 'note';
    const parts = [CONTACT_LABEL[ch] + (outcome ? ` — ${OUTCOME_LABEL[outcome]}` : '')];
    if (note) parts.push(note);
    run(await ctx.db.from(T.notes).insert({
      lead_id: leadId, company_id: ctx.companyId, author_id: ctx.userId, body: parts.join(': '), is_pinned: false,
    }));
  }

  // next follow-up: a follow-up row (its trigger writes follow_up_created) and the lead's next follow-up date
  let followUpBooked = false;
  if (nextAt) {
    const name = String(lead.full_name || lead.organization || 'lead');
    run(await ctx.db.from(T.followUps).insert({
      lead_id: leadId, company_id: ctx.companyId, created_by: ctx.userId,
      assigned_to: (lead.assigned_to as string | null) ?? ctx.userId,
      type: 'call', title: `Follow up with ${name}`.slice(0, 300),
      description: note || (outcome ? OUTCOME_LABEL[outcome] : null), scheduled_at: nextAt, status: 'pending',
    }));
    followUpBooked = true;
    if (mayTouchLead(ctx, lead)) {
      try { await updateLead(ctx, leadId, { next_follow_up_at: nextAt }); } catch { /* the follow-up itself is saved */ }
    }
  }
  return { ok: true, recorded_as: recordedAs, follow_up_booked: followUpBooked };
}

/**
 * POST /leads/:lead_id/claim: a Sales Executive (tele-caller) who calls a lead nobody owns takes it, and from then on
 * the other tele-callers no longer see it (20270107000000_crm_lead_ownership.sql). Other roles never claim by calling.
 * Before that database update the call simply goes ahead without claiming.
 */
async function claimLead(ctx: Ctx, req: Req) {
  need(ctx, PERMISSIONS.LEAD_UPDATE_ANY, PERMISSIONS.LEAD_UPDATE_OWN);
  if (ctx.role !== 'salesperson') return { claimed: false, reason: 'role' };
  const { data, error } = await ctx.db.rpc('crm_claim_lead', { p_lead: req.params.lead_id });
  if (error) return { claimed: false, reason: /crm_claim_lead/.test(error.message || '') ? 'not_set_up' : error.message };
  return data as Row;
}

/** Calls from the BI SIM Calls module for this lead's number (last 10 digits). Read-only; empty when SIM Calls is
 *  not set up or the user may not see those calls (its own row security decides). */
async function leadSimCalls(ctx: Ctx, req: Req) {
  need(ctx, PERMISSIONS.LEAD_READ);
  const lead = await getLead(ctx, req.params.lead_id);
  const digits = String(lead.phone ?? '').replace(/\D/g, '');
  if (digits.length < 6) return [];
  // with the recording / transcript columns when those SIM Calls updates are in; the plain call list otherwise
  const base = 'id, number, contact_name, direction, started_at, duration_sec, user_id';
  for (const cols of [`${base}, recording_path, transcript_at`, `${base}, recording_path`, base]) {
    const { data, error } = await ctx.db.from('sim_calls').select(cols)
      .eq('company_id', ctx.companyId).eq('number_key', digits.slice(-10))
      .order('started_at', { ascending: false }).limit(10);
    if (!error) return (data as unknown as Row[] | null) ?? [];
  }
  return [];
}

// ====================================================================== merge duplicates
/** Fields the merge screen lets you pick from either lead (source, campaign and external id always stay as they are). */
const MERGE_FIELDS = [
  'full_name', 'email', 'phone', 'organization', 'interested_in', 'job_title', 'website',
  'status', 'priority', 'assigned_to', 'location', 'expected_value', 'next_follow_up_at',
] as const;
const blankValue = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && !v.trim());

/**
 * POST /leads/:lead_id/merge { duplicate_id, take: [field…] }: folds a duplicate into this lead.
 *  - fields named in `take` come from the duplicate; any other field this lead has empty is filled from it
 *  - tags are joined, the notes text is appended, an empty campaign is filled
 *  - the duplicate's notes, follow-ups and inbox conversations move to this lead
 *  - the duplicate is hidden (soft-deleted, duplicate_of = this lead), never erased: its source, campaign,
 *    external id, ad / form ids and activity history stay on it, so campaign reports and lead imports are unchanged
 */
async function mergeLead(ctx: Ctx, req: Req) {
  const leadId = req.params.lead_id;
  const c = new Check();
  const b = bodyObject(c, req.body);
  const dupId = has(b, 'duplicate_id') ? vStr(c, 'duplicate_id', b.duplicate_id, { min: 1, max: 64 }) : (c.add('duplicate_id', 'Field required'), undefined);
  const take = new Set<string>();
  if (has(b, 'take') && b.take !== null) {
    if (!Array.isArray(b.take)) c.add('take', 'Input should be a valid list');
    else for (const f of b.take) {
      if (typeof f === 'string' && (MERGE_FIELDS as readonly string[]).includes(f)) take.add(f);
      else c.add('take', `Unknown field: ${String(f)}`);
    }
  }
  c.done();
  need(ctx, PERMISSIONS.LEAD_UPDATE_ANY);
  if (dupId === leadId) fail(422, 'validation_error', 'A lead cannot be merged into itself.');

  const primary = await getLead(ctx, leadId);
  const dup = await getLead(ctx, String(dupId));

  // the values the kept lead ends up with
  const values: Row = {};
  const taken: string[] = [];
  for (const f of MERGE_FIELDS) {
    if (!(f in primary) || !(f in dup) || blankValue(dup[f])) continue;
    if (take.has(f) && dup[f] !== primary[f]) { values[f] = dup[f]; taken.push(f); }
    else if (blankValue(primary[f]) && f !== 'status' && f !== 'priority') { values[f] = dup[f]; taken.push(f); }
  }
  if (blankValue(primary.campaign) && !blankValue(dup.campaign)) values.campaign = dup.campaign;
  const tags = [...new Set([...(Array.isArray(primary.tags) ? primary.tags : []), ...(Array.isArray(dup.tags) ? dup.tags : [])])];
  if (tags.length !== (Array.isArray(primary.tags) ? primary.tags.length : 0)) values.tags = tags.slice(0, 50);
  if (!blankValue(dup.notes) && dup.notes !== primary.notes) {
    const dupName = String(dup.full_name || 'merged lead');
    values.notes = (blankValue(primary.notes) ? String(dup.notes) : `${primary.notes}\n\n— From ${dupName} (merged) —\n${dup.notes}`).slice(0, 20_000);
  }
  if (values.assigned_to) await validateAssignedTo(ctx, String(values.assigned_to));

  // move what belongs to the person
  const moved = { notes: 0, follow_ups: 0, conversations: 0 };
  const movedNotes = run(await ctx.db.from(T.notes).update({ lead_id: leadId })
    .eq('company_id', ctx.companyId).eq('lead_id', dup.id).select('id')) as unknown as Row[] | null;
  moved.notes = movedNotes?.length ?? 0;
  const movedFollowUps = run(await ctx.db.from(T.followUps).update({ lead_id: leadId })
    .eq('company_id', ctx.companyId).eq('lead_id', dup.id).select('id')) as unknown as Row[] | null;
  moved.follow_ups = movedFollowUps?.length ?? 0;
  try {
    // SocialHub inbox threads (the table exists once its SQL has been run)
    const res = await ctx.db.from('crm_conversations').update({ lead_id: leadId })
      .eq('company_id', ctx.companyId).eq('lead_id', dup.id).select('id');
    if (!res.error) moved.conversations = (res.data as Row[] | null)?.length ?? 0;
  } catch { /* no inbox yet */ }

  // hide the duplicate, keeping its row
  const hide: Row = { deleted_at: nowIso(), archived_at: null };
  if ('duplicate_of' in dup) hide.duplicate_of = leadId;
  run(await ctx.db.from(T.leads).update(hide).eq('id', dup.id).eq('company_id', ctx.companyId));

  const updated = Object.keys(values).length ? await updateLead(ctx, leadId, values) : primary;

  // history on the kept lead
  const dupLabel = [dup.full_name, dup.phone, dup.email].filter((x) => !blankValue(x)).join(' · ');
  await ctx.db.from(T.activities).insert({
    company_id: ctx.companyId, lead_id: leadId, actor_id: ctx.userId, action: 'updated', field: 'merged',
    new_value: String(dupLabel).slice(0, 500),
    metadata: { merged_lead_id: dup.id, source: dup.source ?? null, fields: taken, moved },
  });
  const lines = [
    `Merged duplicate lead: ${dupLabel || dup.id}`,
    `Its source: ${dup.source ?? '—'}${dup.campaign ? ` · campaign ${dup.campaign}` : ''} · added ${String(dup.created_at ?? '').slice(0, 10)}`,
    taken.length ? `Values taken from it: ${taken.join(', ')}` : 'No values taken from it.',
    `Moved here: ${moved.notes} note(s), ${moved.follow_ups} follow-up(s)${moved.conversations ? `, ${moved.conversations} conversation(s)` : ''}.`,
  ];
  await ctx.db.from(T.notes).insert({ lead_id: leadId, company_id: ctx.companyId, author_id: ctx.userId, body: lines.join('\n'), is_pinned: false });

  return { lead: await leadResponse(ctx, updated, leadId), merged_lead_id: dup.id, fields_taken: taken, moved };
}

// ====================================================================== routes (specific paths before /leads/:lead_id)
export const leadRoutes: Route[] = [
  { method: 'GET', path: '/leads', handler: listLeads },
  { method: 'POST', path: '/leads', handler: createLead },
  { method: 'GET', path: '/leads/export', handler: exportLeads },
  { method: 'GET', path: '/leads/campaign-names', handler: (ctx) => campaignNames(ctx) },
  { method: 'GET', path: '/leads/sheets', handler: async (ctx) => ({ files: await listSheets(ctx) }) },
  { method: 'GET', path: '/leads/board', handler: (ctx) => boardLeads(ctx) },
  { method: 'POST', path: '/leads/categories', handler: (ctx, req) => leadCategories(ctx, req.body) },
  { method: 'POST', path: '/leads/import', handler: (ctx, req) => importLeads(ctx, req) },
  { method: 'GET', path: '/leads/duplicates', handler: (ctx) => duplicateGroups(ctx) },
  { method: 'GET', path: '/leads/duplicate-ids', handler: (ctx) => duplicateIds(ctx) },
  { method: 'POST', path: '/leads/bulk', handler: bulkUpdate },
  { method: 'PATCH', path: '/leads/notes/:note_id', handler: updateNote },
  { method: 'DELETE', path: '/leads/notes/:note_id', handler: deleteNote },
  { method: 'GET', path: '/leads/:lead_id/duplicates', handler: leadDuplicates },
  { method: 'GET', path: '/leads/:lead_id/activities', handler: listActivities },
  { method: 'GET', path: '/leads/:lead_id/notes', handler: listNotes },
  { method: 'POST', path: '/leads/:lead_id/notes', handler: createNote },
  { method: 'POST', path: '/leads/:lead_id/contact', handler: logContact },
  { method: 'POST', path: '/leads/:lead_id/claim', handler: claimLead },
  { method: 'GET', path: '/leads/:lead_id/sim-calls', handler: leadSimCalls },
  { method: 'POST', path: '/leads/:lead_id/merge', handler: mergeLead },
  { method: 'PATCH', path: '/leads/:lead_id/notes/:note_id', handler: updateNote },
  { method: 'DELETE', path: '/leads/:lead_id/notes/:note_id', handler: deleteNote },
  { method: 'POST', path: '/leads/:lead_id/archive', handler: archiveLead },
  { method: 'POST', path: '/leads/:lead_id/restore', handler: restoreLead },
  { method: 'POST', path: '/leads/:lead_id/move', handler: moveLead },
  { method: 'GET', path: '/leads/:lead_id', handler: getLeadRoute },
  { method: 'PATCH', path: '/leads/:lead_id', handler: patchLead },
  { method: 'DELETE', path: '/leads/:lead_id', handler: deleteLead },
];
