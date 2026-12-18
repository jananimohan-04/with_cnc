// Customer portal (Phase 3): private links for leads and what customers sent through them. The public page is
// server/crm/customerPortal.cjs; tables crm_portal_links / crm_portal_requests
// (supabase/migrations/20270101000000_crm_customer_portal.sql). Only a hash of each link is stored: the link itself
// is made here in the browser and shown once.
//
//   POST /leads/:id/portal-link          -> { url, expires_at }        a new link (older ones keep working)
//   GET  /leads/:id/portal               -> { ready, active_links, open_count, last_opened_at, requests }
//   POST /leads/:id/portal/revoke        -> { revoked }                every link of this lead stops working
//   GET  /portal-requests?status&kind    -> { ready, data, summary }
//   POST /portal-requests/:id/done | /reopen
import { dbError, fail, type Ctx, type Route } from './core';
import { publicBase } from './webForms';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const SETUP = 'The customer portal is not set up in the database yet. Please ask your administrator to run the SQL file 20270101000000_crm_customer_portal.sql, then refresh this page.';
const KINDS = ['message', 'callback', 'service', 'feedback', 'referral'];

let probe: Promise<boolean> | null = null;
function ready(ctx: Ctx): Promise<boolean> {
  if (!probe) {
    const p: Promise<boolean> = Promise.resolve(ctx.db.from('crm_portal_requests').select('id').limit(1)).then(({ error }) => !error, () => false);
    probe = p;
    void p.then((ok) => { if (!ok) setTimeout(() => { if (probe === p) probe = null; }, 60_000); });
  }
  return probe;
}
async function gate(ctx: Ctx) {
  if (!(await ready(ctx))) fail(503, 'setup_needed', SETUP);
}

async function leadOf(ctx: Ctx, id: string): Promise<Row> {
  const res = await ctx.db.from('crm_leads').select('id, full_name, phone, email, assigned_to, created_by, deleted_at').eq('company_id', ctx.companyId).eq('id', id).maybeSingle();
  if (res.error) dbError(res.error);
  if (!res.data || res.data.deleted_at) fail(404, 'not_found', 'Lead not found.');
  return res.data as Row;
}

function mayShare(ctx: Ctx, lead: Row) {
  // the same rule as the table's row security
  const ok = ['owner', 'admin', 'manager'].includes(ctx.role) || (ctx.role === 'salesperson' && lead.assigned_to === ctx.userId);
  if (!ok) fail(403, 'forbidden', 'Portal links are made by owners, admins, managers and the lead\'s own salesperson.');
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function makeLink(ctx: Ctx, leadId: string) {
  await gate(ctx);
  const lead = await leadOf(ctx, leadId);
  mayShare(ctx, lead);
  const token = newToken();
  const res = await ctx.db.from('crm_portal_links')
    .insert({ company_id: ctx.companyId, lead_id: leadId, token_hash: await sha256(token), created_by: ctx.userId })
    .select('expires_at').single();
  if (res.error) dbError(res.error);
  return { url: `${publicBase()}/api/crm/p/${token}`, expires_at: res.data?.expires_at };
}

async function leadPortal(ctx: Ctx, leadId: string) {
  if (!(await ready(ctx))) return { ready: false, message: SETUP, active_links: 0, open_count: 0, last_opened_at: null, requests: [] };
  const now = new Date().toISOString();
  const [links, reqs] = await Promise.all([
    ctx.db.from('crm_portal_links').select('open_count, last_opened_at, expires_at, revoked_at').eq('company_id', ctx.companyId).eq('lead_id', leadId),
    ctx.db.from('crm_portal_requests').select('*').eq('company_id', ctx.companyId).eq('lead_id', leadId).order('created_at', { ascending: false }).limit(50),
  ]);
  if (links.error) dbError(links.error);
  if (reqs.error) dbError(reqs.error);
  const rows = (links.data ?? []) as Row[];
  const active = rows.filter((l) => !l.revoked_at && l.expires_at > now);
  const last = rows.map((l) => l.last_opened_at).filter(Boolean).sort().pop() ?? null;
  return {
    ready: true,
    active_links: active.length,
    open_count: rows.reduce((t, l) => t + (l.open_count ?? 0), 0),
    last_opened_at: last,
    requests: reqs.data ?? [],
  };
}

async function revoke(ctx: Ctx, leadId: string) {
  await gate(ctx);
  const lead = await leadOf(ctx, leadId);
  mayShare(ctx, lead);
  const res = await ctx.db.from('crm_portal_links').update({ revoked_at: new Date().toISOString() })
    .eq('company_id', ctx.companyId).eq('lead_id', leadId).is('revoked_at', null).select('id');
  if (res.error) dbError(res.error);
  return { revoked: (res.data ?? []).length };
}

async function listRequests(ctx: Ctx, q: URLSearchParams) {
  if (!(await ready(ctx))) return { ready: false, message: SETUP, data: [], summary: null };
  const status = q.get('status') ?? 'open';
  const kind = q.get('kind') ?? '';
  let qb = ctx.db.from('crm_portal_requests').select('*').eq('company_id', ctx.companyId).order('created_at', { ascending: false }).limit(300);
  if (status === 'open' || status === 'done') qb = qb.eq('status', status);
  if (KINDS.includes(kind)) qb = qb.eq('kind', kind);
  if (q.get('mine') === 'true') {
    const mine = await ctx.db.from('crm_leads').select('id').eq('company_id', ctx.companyId).eq('assigned_to', ctx.userId).limit(5000);
    if (mine.error) dbError(mine.error);
    const ids = ((mine.data ?? []) as Row[]).map((l) => l.id);
    if (!ids.length) return { ready: true, data: [], summary: await summary(ctx) };
    qb = qb.in('lead_id', ids.slice(0, 1000));
  }
  const res = await qb;
  if (res.error) dbError(res.error);
  const data = (res.data ?? []) as Row[];
  const ids = [...new Set(data.flatMap((r) => [r.lead_id, r.referral_lead_id]).filter(Boolean))];
  const leads = ids.length
    ? await ctx.db.from('crm_leads').select('id, full_name, phone, status, assigned_to').eq('company_id', ctx.companyId).in('id', ids)
    : { data: [], error: null };
  if (leads.error) dbError(leads.error);
  const byId = new Map(((leads.data ?? []) as Row[]).map((l) => [l.id, l]));
  return {
    ready: true,
    data: data.map((r) => ({ ...r, lead: byId.get(r.lead_id) ?? null, referral_lead: r.referral_lead_id ? byId.get(r.referral_lead_id) ?? null : null })),
    summary: await summary(ctx),
  };
}

/** Open requests, open service requests, feedback over the last 90 days, referrals and how many of them were won. */
async function summary(ctx: Ctx) {
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const [open, fb, refs] = await Promise.all([
    ctx.db.from('crm_portal_requests').select('kind').eq('company_id', ctx.companyId).eq('status', 'open').limit(5000),
    ctx.db.from('crm_portal_requests').select('rating').eq('company_id', ctx.companyId).eq('kind', 'feedback').gte('created_at', since).limit(5000),
    ctx.db.from('crm_portal_requests').select('referral_lead_id').eq('company_id', ctx.companyId).eq('kind', 'referral').limit(5000),
  ]);
  const openRows = (open.data ?? []) as Row[];
  const ratings = ((fb.data ?? []) as Row[]).map((r) => Number(r.rating)).filter((n) => n >= 1);
  const refIds = ((refs.data ?? []) as Row[]).map((r) => r.referral_lead_id).filter(Boolean);
  let refWon = 0;
  if (refIds.length) {
    const won = await ctx.db.from('crm_leads').select('id', { count: 'exact', head: true }).eq('company_id', ctx.companyId).in('id', refIds.slice(0, 1000)).eq('status', 'converted');
    refWon = won.count ?? 0;
  }
  return {
    open: openRows.length,
    open_service: openRows.filter((r) => r.kind === 'service').length,
    rating_avg: ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : null,
    rating_count: ratings.length,
    referrals: (refs.data ?? []).length,
    referrals_won: refWon,
  };
}

async function setStatus(ctx: Ctx, id: string, status: 'open' | 'done') {
  await gate(ctx);
  const res = await ctx.db.from('crm_portal_requests')
    .update(status === 'done' ? { status, handled_by: ctx.userId, handled_at: new Date().toISOString() } : { status, handled_by: null, handled_at: null })
    .eq('company_id', ctx.companyId).eq('id', id).select('id');
  if (res.error) dbError(res.error);
  if (!(res.data ?? []).length) fail(403, 'forbidden', 'Requests are closed by owners, admins, managers and the lead\'s own salesperson.');
  return { id, status };
}

export const customerPortalRoutes: Route[] = [
  { method: 'POST', path: '/leads/:id/portal-link', handler: (ctx, req) => makeLink(ctx, req.params.id) },
  { method: 'GET', path: '/leads/:id/portal', handler: (ctx, req) => leadPortal(ctx, req.params.id) },
  { method: 'POST', path: '/leads/:id/portal/revoke', handler: (ctx, req) => revoke(ctx, req.params.id) },
  { method: 'GET', path: '/portal-requests', handler: (ctx, req) => listRequests(ctx, req.query) },
  { method: 'POST', path: '/portal-requests/:id/done', handler: (ctx, req) => setStatus(ctx, req.params.id, 'done') },
  { method: 'POST', path: '/portal-requests/:id/reopen', handler: (ctx, req) => setStatus(ctx, req.params.id, 'open') },
];
