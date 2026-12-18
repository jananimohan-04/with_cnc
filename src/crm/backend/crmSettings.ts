// CRM settings (Phase 2): the company's own names for stages and sources and which ones it does not use, how new
// leads get a salesperson, and each person's notification choices. Stored in crm_settings (company, owners / admins
// change it) and crm_notification_prefs (per person, migration 20261230000000_crm_settings_prefs.sql).
// Lead assignment is not a second engine: it keeps one automation rule up to date, and that rule runs in the
// database for every new lead, however it arrives.
import { PERMISSIONS } from '../lib/permissions';
import { LEAD_SOURCES, LEAD_STATUSES } from '../lib/types';
import { T, fail, must, people, requirePerm, socialHubReady, type Ctx, type Route } from './core';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const KEY_STAGES = 'lead_stages';
const KEY_SOURCES = 'lead_sources';
const KEY_ASSIGNMENT = 'lead_assignment';
/** stages every company keeps: new leads start in New; Customer and Lost are what reports count */
const STAGES_ALWAYS_SHOWN = ['new', 'converted', 'lost'];
export const NOTIFICATION_KINDS = ['lead_assigned', 'follow_ups', 'follow_up_reminders', 'daily_digest', 'automations', 'integrations'] as const;
const SQL_FILE = '20261230000000_crm_settings_prefs.sql';
const RULE_NAME = 'New lead assignment (set in Settings)';

let prefsProbe: Promise<boolean> | null = null;
function prefsReady(ctx: Ctx): Promise<boolean> {
  if (!prefsProbe) {
    prefsProbe = Promise.resolve(ctx.db.from('crm_notification_prefs').select('user_id').limit(1)).then(({ error }) => !error, () => false);
    void prefsProbe.then((ok) => { if (!ok) setTimeout(() => { prefsProbe = null; }, 60_000); });
  }
  return prefsProbe;
}

async function readSetting(ctx: Ctx, key: string): Promise<Row | null> {
  const rows = must(await ctx.db.from(T.settings).select('value').eq('company_id', ctx.companyId).eq('key', key).limit(1)) as Row[];
  const v = rows[0]?.value;
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

async function writeSetting(ctx: Ctx, key: string, value: Row) {
  requirePerm(ctx, PERMISSIONS.SETTINGS_MANAGE, 'Only owners and admins change the CRM settings.');
  must(await ctx.db.from(T.settings).upsert({ company_id: ctx.companyId, key, value, updated_by: ctx.userId }, { onConflict: 'company_id,key' }));
}

/** { labels: {key: name}, hidden: [key] } limited to known keys. */
function cleanNames(body: Row, known: readonly string[], keepShown: string[] = []) {
  const labels: Record<string, string> = {};
  for (const [k, v] of Object.entries((body?.labels ?? {}) as Row)) {
    const name = String(v ?? '').trim();
    if (!known.includes(k) || !name) continue;
    if (name.length > 40) fail(422, 'validation_error', `"${name.slice(0, 20)}…" is too long: at most 40 letters.`);
    labels[k] = name;
  }
  const hidden = [...new Set((Array.isArray(body?.hidden) ? body.hidden : []).map(String))].filter((k) => known.includes(k) && !keepShown.includes(k));
  return { labels, hidden };
}

async function getAll(ctx: Ctx) {
  requirePerm(ctx, PERMISSIONS.SETTINGS_READ);
  const [stages, sources, assignment, ready] = await Promise.all([
    readSetting(ctx, KEY_STAGES), readSetting(ctx, KEY_SOURCES), readSetting(ctx, KEY_ASSIGNMENT), prefsReady(ctx),
  ]);
  return {
    stages: { labels: stages?.labels ?? {}, hidden: stages?.hidden ?? [] },
    sources: { labels: sources?.labels ?? {}, hidden: sources?.hidden ?? [] },
    assignment: assignment ?? { mode: 'off' },
    stages_always_shown: STAGES_ALWAYS_SHOWN,
    prefs_ready: ready,
  };
}

async function putNames(ctx: Ctx, key: string, body: Row) {
  const known = key === KEY_STAGES ? LEAD_STATUSES : LEAD_SOURCES;
  const value = cleanNames(body, known, key === KEY_STAGES ? STAGES_ALWAYS_SHOWN : []);
  await writeSetting(ctx, key, value);
  return value;
}

// ------------------------------------------------------------------ lead assignment
async function putAssignment(ctx: Ctx, body: Row) {
  requirePerm(ctx, PERMISSIONS.SETTINGS_MANAGE, 'Only owners and admins change the CRM settings.');
  const mode = ['off', 'one', 'round_robin'].includes(body?.mode) ? body.mode : fail(422, 'validation_error', 'Choose how new leads are assigned.');
  const members = new Set((await people(ctx)).filter((p) => p.role && p.role !== 'viewer').map((p) => p.id));
  const userIds = [...new Set((Array.isArray(body?.user_ids) ? body.user_ids : []).map(String))].filter((id) => members.has(id));
  const userId = String(body?.user_id ?? '');
  const sources = [...new Set((Array.isArray(body?.sources) ? body.sources : []).map(String))].filter((s) => (LEAD_SOURCES as readonly string[]).includes(s));
  if (mode === 'one' && !members.has(userId)) fail(422, 'validation_error', 'Choose the salesperson who gets every new lead.');
  if (mode === 'round_robin' && userIds.length < 1) fail(422, 'validation_error', 'Choose the salespeople who take new leads in turn.');

  const old = await readSetting(ctx, KEY_ASSIGNMENT);
  let ruleId: string | null = old?.rule_id ?? null;
  if (mode !== 'off') {
    if (!(await socialHubReady(ctx))) fail(409, 'setup_needed', 'Lead assignment needs the SocialHub SQL (20261216000000_crm_socialhub.sql) first.');
    // without the "only leads without a salesperson" condition the rule would move leads someone already assigned
    if (!(await prefsReady(ctx))) fail(409, 'setup_needed', `Run the SQL file ${SQL_FILE} in Supabase first.`);
  }
  if (ruleId || mode !== 'off') {
    const rule: Row = {
      name: RULE_NAME,
      trigger_type: 'lead_created',
      conditions: { sources, only_unassigned: true },
      action_type: mode === 'one' ? 'assign_to' : 'assign_round_robin',
      action_config: mode === 'one' ? { user_id: userId } : { user_ids: userIds },
      is_active: mode !== 'off',
      sort_order: -100, // before every other rule, so later rules see the salesperson
    };
    if (mode === 'off') {
      if (ruleId) await ctx.db.from(T.rules).update({ is_active: false }).eq('id', ruleId).eq('company_id', ctx.companyId);
    } else {
      const upd = ruleId ? must(await ctx.db.from(T.rules).update(rule).eq('id', ruleId).eq('company_id', ctx.companyId).select('id')) as Row[] : [];
      if (!upd.length) {
        const ins = must(await ctx.db.from(T.rules).insert({ ...rule, company_id: ctx.companyId, created_by: ctx.userId }).select('id').single()) as Row;
        ruleId = String(ins.id);
      }
    }
  }
  const value = { mode, user_id: mode === 'one' ? userId : null, user_ids: mode === 'round_robin' ? userIds : [], sources, rule_id: ruleId };
  await writeSetting(ctx, KEY_ASSIGNMENT, value);
  return value;
}

// ------------------------------------------------------------------ my notifications
async function getPrefs(ctx: Ctx) {
  if (!(await prefsReady(ctx))) return { ready: false, muted: [] };
  const rows = must(await ctx.db.from('crm_notification_prefs').select('muted').eq('company_id', ctx.companyId).eq('user_id', ctx.userId).limit(1)) as Row[];
  return { ready: true, muted: (rows[0]?.muted ?? []) as string[] };
}

async function putPrefs(ctx: Ctx, body: Row) {
  if (!(await prefsReady(ctx))) fail(409, 'setup_needed', `Ask your administrator to run the SQL file ${SQL_FILE} in Supabase first.`);
  const muted = [...new Set((Array.isArray(body?.muted) ? body.muted : []).map(String))]
    .filter((k) => (NOTIFICATION_KINDS as readonly string[]).includes(k));
  must(await ctx.db.from('crm_notification_prefs').upsert(
    { company_id: ctx.companyId, user_id: ctx.userId, muted, updated_at: new Date().toISOString() },
    { onConflict: 'company_id,user_id' },
  ));
  return { ready: true, muted };
}

export const crmSettingsRoutes: Route[] = [
  { method: 'GET', path: '/crm-settings', handler: (ctx) => getAll(ctx) },
  { method: 'PUT', path: '/crm-settings/stages', handler: (ctx, req) => putNames(ctx, KEY_STAGES, req.body ?? {}) },
  { method: 'PUT', path: '/crm-settings/sources', handler: (ctx, req) => putNames(ctx, KEY_SOURCES, req.body ?? {}) },
  { method: 'PUT', path: '/crm-settings/assignment', handler: (ctx, req) => putAssignment(ctx, req.body ?? {}) },
  { method: 'GET', path: '/notification-prefs', handler: (ctx) => getPrefs(ctx) },
  { method: 'PUT', path: '/notification-prefs', handler: (ctx, req) => putPrefs(ctx, req.body ?? {}) },
];
