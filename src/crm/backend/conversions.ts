// Conversion tracking (Phase 4): when a lead reaches a chosen stage, the CRM reports it to the ad platform it came
// from, so Meta and Google Ads learn which ads bring customers. The database queues the events
// (supabase/migrations/20270102000000_crm_conversion_tracking.sql); the BI server sends them
// (server/crm/conversions.cjs). Owners and admins switch it on; managers and Marketing Managers can look.
//
//   GET  /conversions                     -> { ready, can_manage, connected, settings, events, counts }
//   POST /conversions/settings/:provider  -> the saved settings row
//   GET  /conversions/meta/datasets       -> { datasets }      (server)
//   GET  /conversions/google/actions      -> { actions }       (server)
//   POST /conversions/run                 -> { sent, failed, skipped, retry }   (server)
//   POST /conversions/events/:id/retry    -> same                               (server)
import { PERMISSIONS } from '../lib/permissions';
import {
  CONVERSION_PROVIDERS, CONVERSION_STAGES, OLD_CONVERSION_STAGES,
  type ConversionEvent, type ConversionProvider, type ConversionSetting,
} from '../lib/conversions';
import { dbError, fail, requirePerm, type Ctx, type Route } from './core';
import { server } from './integrations';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const SETUP = 'Conversion tracking is not set up in the database yet. Please ask your administrator to run the SQL file 20270102000000_crm_conversion_tracking.sql, then refresh this page.';
const MANAGERS = ['owner', 'admin'];

let probe: Promise<boolean> | null = null;
function ready(ctx: Ctx): Promise<boolean> {
  if (!probe) {
    const p: Promise<boolean> = Promise.resolve(ctx.db.from('crm_conversion_settings').select('provider').limit(1)).then(({ error }) => !error, () => false);
    probe = p;
    void p.then((ok) => { if (!ok) setTimeout(() => { if (probe === p) probe = null; }, 60_000); });
  }
  return probe;
}
async function gate(ctx: Ctx) {
  if (!(await ready(ctx))) fail(503, 'setup_needed', SETUP);
}

const read = (ctx: Ctx) => requirePerm(ctx, PERMISSIONS.INTEGRATION_READ, 'Conversion tracking is looked after by owners, admins, managers and Marketing Managers.');
const manage = (ctx: Ctx) => {
  if (!MANAGERS.includes(String(ctx.role))) fail(403, 'forbidden', 'Only owners and admins can change what is sent to the ad platforms.');
};
const provider = (v: string): ConversionProvider => {
  if (!(CONVERSION_PROVIDERS as readonly string[]).includes(v)) fail(404, 'not_found', 'Unknown platform.');
  return v as ConversionProvider;
};
const text = (v: unknown, n: number) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, n) : '');

// ---------------------------------------------------------------- after a lead changes stage
// Asks the server to send what the database just queued. Quiet and best-effort: the daily run sends anything missed.
let enabledCache: { company: string; at: number; on: boolean } | null = null;
let nudgeTimer: ReturnType<typeof setTimeout> | null = null;
export function nudgeConversions(ctx: Ctx): void {
  const company = ctx.companyId;
  const go = async () => {
    try {
      // people who may read the settings check first that tracking is on; a salesperson cannot read them, so asks
      // the server, which only sends what the database queued
      if (['owner', 'admin', 'manager', 'marketing'].includes(String(ctx.role))) {
        if (!enabledCache || enabledCache.company !== company || Date.now() - enabledCache.at > 5 * 60_000) {
          const { data, error } = await ctx.db.from('crm_conversion_settings').select('provider').eq('company_id', company).eq('is_enabled', true).limit(1);
          enabledCache = { company, at: Date.now(), on: !error && !!(data && data.length) };
        }
        if (!enabledCache.on) return;
      }
      await server(ctx, 'POST', '/conversions/run', {});
    } catch { /* the daily run sends it */ }
  };
  if (nudgeTimer) clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(() => { nudgeTimer = null; void go(); }, 2500);
}

// ---------------------------------------------------------------- routes
async function overview(ctx: Ctx) {
  read(ctx);
  if (!(await ready(ctx))) return { ready: false, can_manage: MANAGERS.includes(String(ctx.role)), connected: {}, settings: {}, events: [], counts: {} };

  const [set, ev, conn] = await Promise.all([
    ctx.db.from('crm_conversion_settings').select('provider, is_enabled, stages, settings, updated_at').eq('company_id', ctx.companyId),
    ctx.db.from('crm_conversion_events').select('id, lead_id, provider, stage, status, attempts, last_error, sent_at, created_at, response')
      .eq('company_id', ctx.companyId).order('created_at', { ascending: false }).limit(100),
    ctx.db.from('crm_social_connections').select('provider, status').eq('company_id', ctx.companyId).in('provider', [...CONVERSION_PROVIDERS]),
  ]);
  if (set.error) dbError(set.error);
  if (ev.error) dbError(ev.error);

  const settings: Partial<Record<ConversionProvider, ConversionSetting>> = {};
  for (const r of (set.data ?? []) as Row[]) settings[r.provider as ConversionProvider] = r as ConversionSetting;

  const events = (ev.data ?? []) as Row[];
  const ids = [...new Set(events.map((e) => e.lead_id))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data } = await ctx.db.from('crm_leads').select('id, full_name').eq('company_id', ctx.companyId).in('id', ids);
    for (const l of (data ?? []) as Row[]) names.set(l.id, l.full_name);
  }
  const counts: Record<string, number> = { queued: 0, sent: 0, failed: 0, skipped: 0 };
  for (const e of events) counts[e.status] = (counts[e.status] ?? 0) + 1;

  const connected: Partial<Record<ConversionProvider, boolean>> = {};
  for (const c of (conn.data ?? []) as Row[]) connected[c.provider as ConversionProvider] = c.status === 'connected';

  return {
    ready: true,
    can_manage: MANAGERS.includes(String(ctx.role)),
    connected,
    settings,
    events: events.map((e): ConversionEvent => ({ ...(e as ConversionEvent), lead_name: names.get(e.lead_id) ?? null })),
    counts,
  };
}

async function saveSettings(ctx: Ctx, p: ConversionProvider, body: Row) {
  manage(ctx);
  await gate(ctx);
  const stages = Array.isArray(body.stages)
    ? [...new Set((body.stages as unknown[]).map(String).filter((s) => ([...CONVERSION_STAGES, ...OLD_CONVERSION_STAGES] as readonly string[]).includes(s)))]
    : ['converted'];
  if (!stages.length) fail(422, 'validation_error', 'Choose at least one stage to send.');
  const s = (body.settings && typeof body.settings === 'object' ? body.settings : {}) as Row;
  const out: Row = {};
  const currency = text(s.currency, 3).toUpperCase();
  if (currency) {
    if (!/^[A-Z]{3}$/.test(currency)) fail(422, 'validation_error', 'Currency is a 3-letter code such as INR.');
    out.currency = currency;
  }
  if (p === 'facebook') {
    const id = text(s.dataset_id, 30);
    if (id && !/^\d{5,30}$/.test(id)) fail(422, 'validation_error', 'Choose a Meta dataset from the list.');
    if (id) { out.dataset_id = id; out.dataset_name = text(s.dataset_name, 200) || null; }
    const test = text(s.test_event_code, 40);
    if (test) {
      if (!/^[A-Za-z0-9_-]+$/.test(test)) fail(422, 'validation_error', 'The test event code is the short code from Events Manager → Test events.');
      out.test_event_code = test;
    }
    const cc = text(s.country_code, 4).replace(/\D/g, '');
    out.country_code = cc || '91';
    if (body.is_enabled && !id) fail(422, 'validation_error', 'Choose the Meta dataset to send to before switching it on.');
  } else {
    const actions: Row = {};
    const given = (s.actions && typeof s.actions === 'object' ? s.actions : {}) as Row;
    for (const st of stages) {
      const a = given[st] as Row | undefined;
      const id = text(a?.id, 30);
      if (id) {
        if (!/^\d+$/.test(id)) fail(422, 'validation_error', 'Choose a Google Ads conversion action from the list.');
        actions[st] = { id, name: text(a?.name, 200) || null };
      } else if (body.is_enabled) {
        fail(422, 'validation_error', 'Choose a Google Ads conversion action for every stage you send.');
      }
    }
    out.actions = actions;
  }
  const row = {
    company_id: ctx.companyId, provider: p, is_enabled: !!body.is_enabled, stages, settings: out,
    updated_by: ctx.userId, updated_at: new Date().toISOString(),
  };
  const { data, error } = await ctx.db.from('crm_conversion_settings').upsert(row, { onConflict: 'company_id,provider' })
    .select('provider, is_enabled, stages, settings, updated_at');
  if (error) dbError(error);
  enabledCache = null;
  return (data as Row[])[0];
}

export const conversionRoutes: Route[] = [
  { method: 'GET', path: '/conversions', handler: (ctx) => overview(ctx) },
  { method: 'POST', path: '/conversions/settings/:provider', handler: (ctx, req) => saveSettings(ctx, provider(req.params.provider), (req.body ?? {}) as Row) },
  { method: 'GET', path: '/conversions/meta/datasets', handler: async (ctx) => { manage(ctx); return server(ctx, 'GET', '/conversions/meta/datasets'); } },
  { method: 'GET', path: '/conversions/google/actions', handler: async (ctx) => { manage(ctx); return server(ctx, 'GET', '/conversions/google/actions'); } },
  { method: 'POST', path: '/conversions/run', handler: async (ctx) => { read(ctx); await gate(ctx); return server(ctx, 'POST', '/conversions/run', {}); } },
  {
    method: 'POST', path: '/conversions/events/:id/retry',
    handler: async (ctx, req) => { manage(ctx); return server(ctx, 'POST', `/conversions/events/${encodeURIComponent(req.params.id)}/retry`, {}); },
  },
];
